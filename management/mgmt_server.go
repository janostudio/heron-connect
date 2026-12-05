package management

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/janostudio/heron-connect/api"
	"github.com/janostudio/heron-connect/bridge"
	"github.com/janostudio/heron-connect/core"
)

// ProjectSettingsUpdate is passed to SetSaveProjectSettings to persist management API PATCH fields.
// The implementation (typically in cmd/heron-connect) maps this to config.ProjectSettingsUpdate.
type ProjectSettingsUpdate struct {
	Language             *string
	AdminFrom            *string
	DisabledCommands     []string
	WorkDir              *string
	Mode                 *string
	AgentType            *string
	ShowContextIndicator *bool
	ReplyFooter          *bool
	InjectSender         *bool
	PlatformAllowFrom    map[string]string
}

// ManagementServer provides an HTTP REST API for external management tools
// (web dashboards, TUI clients, GUI desktop apps, Mac tray apps, etc.).
type ManagementServer struct {
	port        int
	token       string
	corsOrigins []string
	server      *http.Server
	startedAt   time.Time

	mu      sync.RWMutex
	engines map[string]*core.Engine // project name → engine
	// projectWorkDirs maps a project name to the root directory whose files are
	// exposed through the /api/v1/files/<project>/... endpoint. Populated from
	// the effective agent work_dir at startup so the web UI can preview/download
	// files the agent generated on disk.
	projectWorkDirs map[string]string

	// shareStore holds public file-share links. nil = sharing disabled; the
	// share endpoints then report 503. Injected at startup.
	shareStore *ShareStore

	// promptStore holds project-level quick prompts. nil = feature disabled;
	// the prompt endpoints then report 503. Injected at startup.
	promptStore *PromptStore

	cronScheduler      *core.CronScheduler
	heartbeatScheduler *core.HeartbeatScheduler
	bridgeServer       *bridge.BridgeServer
	// dashboard carries the [dashboard] config for the dashboard/report
	// endpoints; nil = feature disabled. Injected once at startup.
	dashboard *DashboardSettings

	setupFeishuSave      func(req FeishuSetupSaveRequest) error
	setupWeixinSave      func(req WeixinSetupSaveRequest) error
	addPlatformToProject func(projectName, platType string, opts map[string]any, workDir, agentType string) error
	removeProject        func(projectName string) error
	saveProjectSettings  func(projectName string, update ProjectSettingsUpdate) error
	getProjectConfig     func(projectName string) map[string]any
	saveProviderRefs     func(projectName string, refs []string) error
	configFilePath       string
	getGlobalSettings    func() map[string]any
	saveGlobalSettings   func(map[string]any) error

	// Global provider callbacks (set by cmd/heron-connect)
	listGlobalProviders  func() ([]GlobalProviderInfo, error)
	addGlobalProvider    func(GlobalProviderInfo) error
	updateGlobalProvider func(name string, info GlobalProviderInfo) error
	removeGlobalProvider func(name string) error
	fetchPresets         func() (*core.ProviderPresetsResponse, error)
	fetchSkillPresets    func() (*core.SkillPresetsResponse, error)

	// cc-switch migration callback
	listCCSwitchProviders func() ([]CCSwitchProviderInfo, error)
}

// NewManagementServer creates a new management API server.
func NewManagementServer(port int, token string, corsOrigins []string) *ManagementServer {
	return &ManagementServer{
		port:        port,
		token:       token,
		corsOrigins: corsOrigins,
		engines:     make(map[string]*core.Engine),
		startedAt:   time.Now(),
	}
}

func (m *ManagementServer) RegisterEngine(name string, e *core.Engine) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.engines[name] = e
}

// RegisterProjectWorkDir records the root directory whose files are served to
// the web UI for a given project via /api/v1/files/<project>/...
func (m *ManagementServer) RegisterProjectWorkDir(name, workDir string) {
	if strings.TrimSpace(name) == "" || strings.TrimSpace(workDir) == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.projectWorkDirs == nil {
		m.projectWorkDirs = make(map[string]string)
	}
	m.projectWorkDirs[name] = workDir
}

func (m *ManagementServer) SetCronScheduler(cs *core.CronScheduler)           { m.cronScheduler = cs }
func (m *ManagementServer) SetHeartbeatScheduler(hs *core.HeartbeatScheduler) { m.heartbeatScheduler = hs }
func (m *ManagementServer) SetBridgeServer(bs *bridge.BridgeServer)             { m.bridgeServer = bs }

// SetShareStore enables public file sharing. Without it the share endpoints
// return 503 rather than silently accepting links that could never be served.
func (m *ManagementServer) SetShareStore(s *ShareStore) { m.shareStore = s }

// SetPromptStore enables project-level quick prompts. Without it the prompt
// endpoints return 503 instead of pretending to save into nowhere.
func (m *ManagementServer) SetPromptStore(s *PromptStore) { m.promptStore = s }

func (m *ManagementServer) SetSetupFeishuSave(fn func(FeishuSetupSaveRequest) error) {
	m.setupFeishuSave = fn
}
func (m *ManagementServer) SetSetupWeixinSave(fn func(WeixinSetupSaveRequest) error) {
	m.setupWeixinSave = fn
}

func (m *ManagementServer) SetAddPlatformToProject(fn func(string, string, map[string]any, string, string) error) {
	m.addPlatformToProject = fn
}

func (m *ManagementServer) SetRemoveProject(fn func(string) error) {
	m.removeProject = fn
}

func (m *ManagementServer) SetConfigFilePath(path string) {
	m.configFilePath = path
}

func (m *ManagementServer) SetSaveProjectSettings(fn func(string, ProjectSettingsUpdate) error) {
	m.saveProjectSettings = fn
}

func (m *ManagementServer) SetGetProjectConfig(fn func(string) map[string]any) {
	m.getProjectConfig = fn
}

func (m *ManagementServer) SetSaveProviderRefs(fn func(string, []string) error) {
	m.saveProviderRefs = fn
}

func (m *ManagementServer) SetGetGlobalSettings(fn func() map[string]any) {
	m.getGlobalSettings = fn
}

func (m *ManagementServer) SetSaveGlobalSettings(fn func(map[string]any) error) {
	m.saveGlobalSettings = fn
}

// GlobalProviderInfo is the wire type for global provider CRUD in the management API.
type GlobalProviderInfo struct {
	Name       string            `json:"name"`
	APIKey     string            `json:"api_key,omitempty"`
	BaseURL    string            `json:"base_url,omitempty"`
	Model      string            `json:"model,omitempty"`
	Thinking   string            `json:"thinking,omitempty"`
	Env        map[string]string `json:"env,omitempty"`
	AgentTypes []string          `json:"agent_types,omitempty"`
	Models     []struct {
		Model string `json:"model"`
		Alias string `json:"alias,omitempty"`
	} `json:"models,omitempty"`
	Endpoints       map[string]string              `json:"endpoints,omitempty"`
	AgentModels     map[string]string              `json:"agent_models,omitempty"`
	AgentModelLists map[string][]GlobalModelEntry  `json:"agent_model_lists,omitempty"`
	Codex           *GlobalCodexConfig             `json:"codex,omitempty"`
}

// GlobalModelEntry is a model entry inside AgentModelLists.
type GlobalModelEntry struct {
	Model string `json:"model"`
	Alias string `json:"alias,omitempty"`
}

// GlobalCodexConfig holds Codex-specific provider settings for the management API.
type GlobalCodexConfig struct {
	WireAPI     string            `json:"wire_api,omitempty"`
	HTTPHeaders map[string]string `json:"http_headers,omitempty"`
}

func (m *ManagementServer) SetListGlobalProviders(fn func() ([]GlobalProviderInfo, error)) {
	m.listGlobalProviders = fn
}
func (m *ManagementServer) SetAddGlobalProvider(fn func(GlobalProviderInfo) error) {
	m.addGlobalProvider = fn
}
func (m *ManagementServer) SetUpdateGlobalProvider(fn func(string, GlobalProviderInfo) error) {
	m.updateGlobalProvider = fn
}
func (m *ManagementServer) SetRemoveGlobalProvider(fn func(string) error) {
	m.removeGlobalProvider = fn
}
func (m *ManagementServer) SetFetchPresets(fn func() (*core.ProviderPresetsResponse, error)) {
	m.fetchPresets = fn
}
func (m *ManagementServer) SetFetchSkillPresets(fn func() (*core.SkillPresetsResponse, error)) {
	m.fetchSkillPresets = fn
}
func (m *ManagementServer) SetListCCSwitchProviders(fn func() ([]CCSwitchProviderInfo, error)) {
	m.listCCSwitchProviders = fn
}

// CCSwitchProviderInfo represents a provider read from the cc-switch database.
type CCSwitchProviderInfo struct {
	Name      string `json:"name"`
	AppType   string `json:"app_type"`
	APIKey    string `json:"api_key,omitempty"`
	BaseURL   string `json:"base_url,omitempty"`
	Model     string `json:"model,omitempty"`
	IsCurrent bool   `json:"is_current"`
}

func (m *ManagementServer) Start() {
	mux := http.NewServeMux()
	handler := m.buildHandler(mux)

	m.server = &http.Server{
		Addr:    fmt.Sprintf(":%d", m.port),
		Handler: handler,
	}
	go func() {
		if err := m.server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("management api server error", "error", err)
		}
	}()
	slog.Info("management api started", "port", m.port)
}

func (m *ManagementServer) buildHandler(mux *http.ServeMux) http.Handler {
	prefix := "/api/v1"

	// Session cookie endpoints. Deliberately NOT wrapped: /login exchanges the
	// configured token for a cookie, so it cannot require that cookie already.
	// /logout only clears it.
	mux.HandleFunc(prefix+"/login", m.handleLogin)
	mux.HandleFunc(prefix+"/logout", m.handleLogout)

	// System
	mux.HandleFunc(prefix+"/status", m.wrap(m.handleStatus))
	mux.HandleFunc(prefix+"/restart", m.wrap(m.handleRestart))
	mux.HandleFunc(prefix+"/reload", m.wrap(m.handleReload))
	mux.HandleFunc(prefix+"/config", m.wrap(m.handleConfig))
	mux.HandleFunc(prefix+"/settings", m.wrap(m.handleGlobalSettings))

	// Agents & Platforms (registry)
	mux.HandleFunc(prefix+"/agents", m.wrap(m.handleAgents))

	// Projects
	mux.HandleFunc(prefix+"/projects", m.wrap(m.handleProjects))
	mux.HandleFunc(prefix+"/projects/", m.wrap(m.handleProjectRoutes))

	// Local file serving for the web UI (agent-generated files in the project
	// work dir). Auth-protected + path-traversal guarded. Serves bytes inline
	// for preview by default; ?download=1 forces attachment download.
	mux.HandleFunc(prefix+"/files/", m.wrap(m.handleFile))

	// Public share links. Deliberately NOT wrapped in m.wrap: possessing the
	// token IS the authorization, and a recipient has no management token.
	// It stays under /api/ so withStaticFallback hands it to this mux —
	// anything outside /api/ that is not an embedded asset falls through to
	// the SPA index.html, which would serve HTML instead of the file.
	// handleShareRoutes authenticates the management operations itself.
	mux.HandleFunc(prefix+"/share", m.handleShareRoutes)
	mux.HandleFunc(prefix+"/share/", m.handleShareRoutes)

	// Cron (global)
	mux.HandleFunc(prefix+"/cron", m.wrap(m.handleCron))
	mux.HandleFunc(prefix+"/cron/", m.wrap(m.handleCronByID))

	// Dashboard (usage statistics + business report index)
	mux.HandleFunc(prefix+"/dashboard", m.wrap(m.handleDashboard))
	mux.HandleFunc(prefix+"/dashboard/", m.wrap(m.handleDashboardRoutes))
	mux.HandleFunc(prefix+"/reports", m.wrap(m.handleReports))

	// Setup (QR onboarding for feishu/weixin)
	mux.HandleFunc(prefix+"/setup/feishu/begin", m.wrap(m.handleSetupFeishuBegin))
	mux.HandleFunc(prefix+"/setup/feishu/poll", m.wrap(m.handleSetupFeishuPoll))
	mux.HandleFunc(prefix+"/setup/feishu/save", m.wrap(m.handleSetupFeishuSave))
	mux.HandleFunc(prefix+"/setup/weixin/begin", m.wrap(m.handleSetupWeixinBegin))
	mux.HandleFunc(prefix+"/setup/weixin/poll", m.wrap(m.handleSetupWeixinPoll))
	mux.HandleFunc(prefix+"/setup/weixin/save", m.wrap(m.handleSetupWeixinSave))

	// Global Providers
	mux.HandleFunc(prefix+"/providers", m.wrap(m.handleGlobalProviders))
	mux.HandleFunc(prefix+"/providers/", m.wrap(m.handleGlobalProviderRoutes))

	// Skills
	mux.HandleFunc(prefix+"/skills", m.wrap(m.handleSkills))
	mux.HandleFunc(prefix+"/skills/presets", m.wrap(m.handleSkillPresets))

	// Bridge
	mux.HandleFunc(prefix+"/bridge/adapters", m.wrap(m.handleBridgeAdapters))

	// Static file serving for heron-connect-web (SPA)
	return m.withStaticFallback(mux)
}

func (m *ManagementServer) Stop() {
	if m.server != nil {
		m.server.Close()
	}
}

// withStaticFallback wraps the API mux with a file server for the web UI.
// API requests (/api/) go to the mux; everything else tries embedded static
// files, falling back to index.html for SPA routing.
func (m *ManagementServer) withStaticFallback(apiMux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			apiMux.ServeHTTP(w, r)
			return
		}
		if m.bridgeServer != nil && r.URL.Path == m.bridgeServer.Path() {
			m.bridgeServer.HandleWS(w, r)
			return
		}
		assets := core.GetWebAssets()
		if assets == nil {
			apiMux.ServeHTTP(w, r)
			return
		}
		m.setCORS(w, r)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// Try to serve the exact file from the embedded FS.
		urlPath := strings.TrimPrefix(r.URL.Path, "/")
		if urlPath == "" {
			urlPath = "index.html"
		}
		if f, err := assets.Open(urlPath); err == nil {
			f.Close()
			http.FileServer(http.FS(assets)).ServeHTTP(w, r)
			return
		}
		// SPA fallback: serve index.html for any non-file route.
		indexData, err := fs.ReadFile(assets, "index.html")
		if err != nil {
			apiMux.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(indexData)
	})
}

// ── Auth & Middleware ──────────────────────────────────────────

const (
	// sessionCookieName is the credential the browser keeps after a successful
	// login. It exists because localStorage is not durable: Safari evicts
	// script-writable storage after seven days without interaction, so someone
	// coming back "a few days later" was logged out even though the token never
	// changed. A first-party HttpOnly cookie is not subject to that eviction,
	// and page scripts cannot read it.
	sessionCookieName = "heron_admin_session"
	// sessionCookieMaxAge is one year. Nothing expires the credential on a
	// schedule — it stays valid as long as [management].token is unchanged,
	// because the cookie value is derived from that token.
	sessionCookieMaxAge = 365 * 24 * 60 * 60
)

// sessionCookieValue derives the cookie value from the configured token so the
// plaintext token never reaches the cookie store. Comparison stays constant
// time, exactly like the token itself.
func (m *ManagementServer) sessionCookieValue() string {
	if m.token == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(m.token))
	return hex.EncodeToString(sum[:])
}

// requestIsSecure reports whether the browser reached us over HTTPS. `r.TLS` is
// nil behind a TLS-terminating proxy, which is the common deployment, so the
// forwarded scheme is consulted too. A spoofed X-Forwarded-Proto can only cause
// us to *set* Secure on a plain-http connection — the cookie is then dropped by
// the browser, which breaks that attacker's own login and grants nothing.
func requestIsSecure(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
		return strings.EqualFold(proto, "https")
	}
	return false
}

// setSessionCookie writes (or, with a negative max age, clears) the cookie.
func (m *ManagementServer) setSessionCookie(w http.ResponseWriter, r *http.Request, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   requestIsSecure(r),
	})
}

// sameOriginRequest reports whether the request came from this server's own
// origin (or an explicitly allowed CORS origin). Browsers always attach Origin
// to cross-site POSTs, so requiring a match stops a third-party page from
// logging the user out or planting a session. Non-browser clients (curl) send no
// Origin and stay allowed.
func (m *ManagementServer) sameOriginRequest(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	if u, err := url.Parse(origin); err == nil && strings.EqualFold(u.Host, r.Host) {
		return true
	}
	for _, o := range m.corsOrigins {
		if o != "*" && o == origin {
			return true
		}
	}
	return false
}

// handleLogin exchanges a valid management token for the session cookie.
func (m *ManagementServer) handleLogin(w http.ResponseWriter, r *http.Request) {
	m.setCORS(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	if !m.sameOriginRequest(r) {
		mgmtError(w, http.StatusForbidden, "cross-origin login is not allowed")
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if m.token != "" && subtle.ConstantTimeCompare([]byte(body.Token), []byte(m.token)) != 1 {
		mgmtError(w, http.StatusUnauthorized, "unauthorized: missing or invalid token")
		return
	}
	if m.token != "" {
		m.setSessionCookie(w, r, m.sessionCookieValue(), sessionCookieMaxAge)
	}
	mgmtJSON(w, http.StatusOK, map[string]any{"authenticated": true})
}

// handleLogout clears the session cookie.
func (m *ManagementServer) handleLogout(w http.ResponseWriter, r *http.Request) {
	m.setCORS(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	// A cross-site logout would be a denial of service on the user's session;
	// clearing the cookie is cheap, but keep the same origin rule anyway.
	if !m.sameOriginRequest(r) {
		mgmtError(w, http.StatusForbidden, "cross-origin logout is not allowed")
		return
	}
	m.setSessionCookie(w, r, "", -1)
	mgmtJSON(w, http.StatusOK, map[string]any{"authenticated": false})
}

func (m *ManagementServer) wrap(handler http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		m.setCORS(w, r)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !m.authenticate(r) {
			mgmtError(w, http.StatusUnauthorized, "unauthorized: missing or invalid token")
			return
		}
		handler(w, r)
	}
}

func (m *ManagementServer) authenticate(r *http.Request) bool {
	if m.token == "" {
		return true
	}
	// Bearer token
	if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		return subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(auth, "Bearer ")), []byte(m.token)) == 1
	}
	// Query param
	if t := r.URL.Query().Get("token"); t != "" {
		return subtle.ConstantTimeCompare([]byte(t), []byte(m.token)) == 1
	}
	// Session cookie issued by /login. This is what keeps the Web UI logged in
	// across browser restarts and localStorage eviction; the value is derived
	// from the token, so changing [management].token invalidates it too.
	if c, err := r.Cookie(sessionCookieName); err == nil && c.Value != "" {
		if want := m.sessionCookieValue(); want != "" {
			return subtle.ConstantTimeCompare([]byte(c.Value), []byte(want)) == 1
		}
	}
	return false
}

func (m *ManagementServer) setCORS(w http.ResponseWriter, r *http.Request) {
	if len(m.corsOrigins) == 0 {
		return
	}
	origin := r.Header.Get("Origin")
	for _, o := range m.corsOrigins {
		if o == "*" || o == origin {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			// The preview reports its slicing through response headers; a
			// cross-origin caller cannot read them without this.
			w.Header().Set("Access-Control-Expose-Headers",
				"X-Preview-Total-Size, X-Preview-Offset, X-Preview-Returned, X-Preview-Truncated")
			w.Header().Set("Access-Control-Max-Age", "86400")
			// Credentials (the session cookie) are only allowed for explicitly
			// listed origins. Sending them for a wildcard entry would let any
			// site drive the admin API with the user's cookie.
			if o != "*" {
				w.Header().Set("Access-Control-Allow-Credentials", "true")
			}
			break
		}
	}
}

// ── Response helpers ──────────────────────────────────────────

func mgmtJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": data}); err != nil {
		slog.Error("management api: write JSON failed", "error", err)
	}
}

func splitSessionKey(key string) []string {
	return strings.SplitN(key, ":", 3)
}

// isolateLegacyWebSessionKey rewrites a legacy shared Web session key into a
// per-conversation key. Before per-conversation keys existed, every conversation
// in one browser tab shared `bridge:web-admin:<project>:wc-<ts>-<rand>`, so all
// of them collapsed onto a single agent session. For such legacy keys we expose
// a distinct `bridge:web-admin:<project>:conv-legacy-<sessionID>` to the API
// consumer so the frontend can treat each conversation independently. Keys that
// are already per-conversation (conv-...) or belong to other platforms are
// returned unchanged. This is a read-time projection only — storage is untouched.
func isolateLegacyWebSessionKey(sessionKey, sessionID string) string {
	if sessionKey == "" || sessionID == "" {
		return sessionKey
	}
	parts := splitSessionKey(sessionKey)
	// Expect: bridge:web-admin:<project>:<rest>
	if len(parts) < 3 || parts[0] != "bridge" || parts[1] != "web-admin" {
		return sessionKey
	}
	rest := parts[2]
	if rest == "" {
		return sessionKey
	}
	// Split project from the connection/conversation suffix.
	if i := strings.Index(rest, ":"); i >= 0 {
		project := rest[:i]
		suffix := rest[i+1:]
		// Only rewrite the legacy shared per-tab suffix (wc-...); leave
		// already-isolated conv-... keys and any non-wc suffix untouched.
		if strings.HasPrefix(suffix, "wc-") {
			return "bridge:web-admin:" + project + ":conv-legacy-" + sessionID
		}
	}
	return sessionKey
}

// normalizeSessionName maps placeholder session names to "" so API consumers
// fall back to user/chat metadata or the session ID instead of showing a
// meaningless "default" everywhere. Mirrors core.isPlaceholderSessionName.
func normalizeSessionName(name string) string {
	switch name {
	case "", "session", "default":
		return ""
	}
	return name
}

// matchSessionQuery reports whether a session matches a lowercased query, and
// returns a short snippet around the first history match when the hit came
// from message content rather than metadata.
//
// Metadata is matched first (cheap); only on miss do we scan the full history.
// The scan is linear over every entry — fine for this data model (a JSON
// snapshot, no index), but it is why the caller must keep this off the empty
// query path.
func matchSessionQuery(info map[string]any, snap core.SessionSnapshot, query string) (bool, string) {
	fields := make([]string, 0, 5)
	for _, k := range []string{"name", "user_name", "chat_name", "platform", "agent_type"} {
		if v, ok := info[k].(string); ok && v != "" {
			fields = append(fields, v)
		}
	}
	if strings.Contains(strings.ToLower(strings.Join(fields, "\n")), query) {
		return true, ""
	}

	for _, h := range snap.History {
		content := h.Content
		if content == "" {
			continue
		}
		if idx := strings.Index(strings.ToLower(content), query); idx >= 0 {
			return true, snippetAround(content, idx, len(query))
		}
	}
	return false, ""
}

// snippetAround extracts a single-line excerpt of content centered on a match
// at byte offset idx (matching a query of queryLen bytes), with an ellipsis on
// either side when truncated. Operates on runes so it never splits a multi-byte
// character (the query is ASCII/UTF-8 and Index offsets land on rune starts).
func snippetAround(content string, idx, queryLen int) string {
	const radius = 40
	runes := []rune(content)
	// Convert byte offset to rune offset, since we slice by runes below.
	runeStart := len([]rune(content[:idx]))
	runeEnd := runeStart + len([]rune(content[idx:idx+queryLen]))
	start := runeStart - radius
	if start < 0 {
		start = 0
	}
	end := runeEnd + radius
	if end > len(runes) {
		end = len(runes)
	}
	snippet := strings.ReplaceAll(string(runes[start:end]), "\n", " ")
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(runes) {
		snippet += "…"
	}
	return snippet
}

func mgmtError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": msg}); err != nil {
		slog.Error("management api: write error JSON failed", "error", err)
	}
}

func mgmtOK(w http.ResponseWriter, msg string) {
	mgmtJSON(w, http.StatusOK, map[string]string{"message": msg})
}

// ── System endpoints ──────────────────────────────────────────

func (m *ManagementServer) handleAgents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	mgmtJSON(w, http.StatusOK, map[string]any{
		"agents":    core.ListRegisteredAgents(),
		"platforms": core.ListRegisteredPlatforms(),
	})
}

// handleFile serves a file from a project's work dir to the web UI for inline
// preview or download. URL form: /api/v1/files/<project>/<relative path>.
// The path segment after the project name is URL-decoded and joined under the
// project's registered work dir root, with path-traversal protection so only
// files inside that root are reachable. ?download=1 forces an attachment.
func (m *ManagementServer) handleFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	// Path is /api/v1/files/<project>/<relpath>. relpath may be empty to list
	// the project root directory.
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1/files/")
	project, rel, ok := strings.Cut(rest, "/")
	if !ok || project == "" {
		mgmtError(w, http.StatusBadRequest, "expected /api/v1/files/<project>/<path>")
		return
	}
	decoded, err := url.PathUnescape(rel)
	if err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid path encoding")
		return
	}

	full, err := m.resolveProjectFile(project, decoded)
	if err != nil {
		mgmtError(w, resolveErrStatus(err), err.Error())
		return
	}

	f, err := os.Open(full)
	if err != nil {
		if os.IsNotExist(err) {
			mgmtError(w, http.StatusNotFound, "file not found")
		} else {
			mgmtError(w, http.StatusInternalServerError, "open file failed")
		}
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, "stat file failed")
		return
	}
	if !st.Mode().IsRegular() {
		rootAbs := filepath.Dir(full)
		// handleDirListing needs the work-dir root to compute the relative
		// path it reports; recover it from the resolved path's root segment.
		if r, err := m.projectRoot(project); err == nil {
			rootAbs = r
		}
		m.handleDirListing(w, r, rootAbs, full)
		return
	}

	name := filepath.Base(full)
	contentType := fileContentType(name)
	// ?preview=1 asks for one slice of a text file instead of the whole thing.
	// It bypasses ServeContent on purpose: the preview never wants Range or
	// conditional semantics, it wants a bounded chunk.
	if r.URL.Query().Get("preview") == "1" {
		serveFilePreview(w, r, f, st.Size(), contentType)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Disposition", "attachment; filename="+strconv.Quote(name))
	} else if contentType != "application/octet-stream" {
		// Allow inline rendering for previewable types; force download for unknown.
		w.Header().Set("Content-Disposition", "inline")
	} else {
		w.Header().Set("Content-Disposition", "attachment; filename="+strconv.Quote(name))
	}
	http.ServeContent(w, r, name, st.ModTime(), f)
}

// errProjectUnknown / errPathEscapes are sentinels letting callers map a
// resolve failure onto the right HTTP status without string matching.
var (
	errProjectUnknown = errors.New("unknown project or no work dir")
	errPathEscapes    = errors.New("path escapes work dir")
	errBadPath        = errors.New("invalid path")
)

// resolveErrStatus maps a resolveProjectFile error to an HTTP status.
func resolveErrStatus(err error) int {
	switch {
	case errors.Is(err, errPathEscapes):
		return http.StatusForbidden
	case errors.Is(err, errProjectUnknown):
		return http.StatusNotFound
	default:
		return http.StatusBadRequest
	}
}

// projectRoot returns the absolute work-dir root registered for a project.
func (m *ManagementServer) projectRoot(project string) (string, error) {
	m.mu.RLock()
	root := m.projectWorkDirs[project]
	m.mu.RUnlock()
	if root == "" {
		return "", errProjectUnknown
	}
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", fmt.Errorf("resolve work dir failed: %w", err)
	}
	return rootAbs, nil
}

// resolveProjectFile maps a project-relative path onto an absolute path inside
// that project's registered work dir, refusing anything that escapes the root.
//
// This is the single path-traversal guard for every endpoint that reads files
// out of a work dir (the authenticated files endpoint and the public share
// endpoint). It is deliberately shared rather than duplicated: a second,
// subtly different copy of this check is exactly how a traversal hole gets
// introduced, and the share endpoint serves unauthenticated callers.
func (m *ManagementServer) resolveProjectFile(project, rel string) (string, error) {
	rootAbs, err := m.projectRoot(project)
	if err != nil {
		return "", err
	}
	if rel == "" {
		return rootAbs, nil
	}
	full := filepath.Join(rootAbs, filepath.FromSlash(rel))
	if full != rootAbs && !strings.HasPrefix(full, rootAbs+string(os.PathSeparator)) {
		return "", errPathEscapes
	}
	return full, nil
}

// ── Public file shares ─────────────────────────────────────────
//
// Sharing turns one file into a capability URL that needs no management token:
//   GET    /api/v1/share/<token>   -> serve the file      (PUBLIC)
//   HEAD   /api/v1/share/<token>   -> its size and type   (PUBLIC)
//   POST   /api/v1/share           -> create a share      (auth)
//   GET    /api/v1/share?project=X -> list shares         (auth)
//   PATCH  /api/v1/share/<token>   -> pin/unpin a share   (auth)
//   DELETE /api/v1/share/<token>   -> revoke a share      (auth)
//
// Only the two token-bearing read verbs are public: HEAD exposes nothing GET
// does not already return, and the viewer page needs it to size the file. The
// handler is reached without going through m.wrap (so a share recipient needs
// no token), which means the management operations must authenticate
// themselves — see the guard in handleShareRoutes. Keep that boundary exact:
// widening it would let an anonymous caller mint or enumerate links.

func (m *ManagementServer) handleShareRoutes(w http.ResponseWriter, r *http.Request) {
	if m.shareStore == nil {
		mgmtError(w, http.StatusServiceUnavailable, "file sharing is not enabled")
		return
	}

	token := strings.TrimPrefix(r.URL.Path, "/api/v1/share")
	token = strings.TrimPrefix(token, "/")

	// The one public action. Everything else below requires the management
	// token, so authenticate before dispatching to it.
	//
	// HEAD belongs here with GET: the viewer page probes the file with a HEAD
	// request to learn its size before deciding how to render it, and
	// http.ServeContent answers HEAD with the same headers minus the body.
	// Leaving HEAD out sent that probe into the authenticated branch below, so
	// every link opened in a browser came back 401 on its first request and the
	// page could never load the file.
	if (r.Method == http.MethodGet || r.Method == http.MethodHead) && token != "" {
		m.serveShare(w, r, token)
		return
	}

	if !m.authenticate(r) {
		mgmtError(w, http.StatusUnauthorized, "unauthorized: missing or invalid token")
		return
	}

	switch {
	case r.Method == http.MethodGet && token == "":
		m.listShares(w, r)
	case r.Method == http.MethodPost && token == "":
		m.createShare(w, r)
	case r.Method == http.MethodDelete && token != "":
		m.revokeShare(w, token)
	case r.Method == http.MethodPatch && token != "":
		m.pinShare(w, r, token)
	default:
		mgmtError(w, http.StatusMethodNotAllowed, "unsupported share operation")
	}
}

// serveShare streams the shared file. Public: the token is the credential.
func (m *ManagementServer) serveShare(w http.ResponseWriter, r *http.Request, token string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	sh, ok := m.shareStore.Get(token)
	if !ok {
		// Same response for unknown and revoked tokens — don't let a prober
		// distinguish "never existed" from "was revoked".
		mgmtError(w, http.StatusNotFound, "share not found")
		return
	}

	full, err := m.resolveProjectFile(sh.Project, sh.RelPath)
	if err != nil {
		mgmtError(w, resolveErrStatus(err), "shared file is not available")
		return
	}

	f, err := os.Open(full)
	if err != nil {
		// The file was deleted or made unreadable after the link was minted.
		mgmtError(w, http.StatusNotFound, "shared file is not available")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, "stat file failed")
		return
	}
	// A share grants exactly one file. Never expose a directory listing or a
	// directory stream, even if a directory was somehow shared.
	if !st.Mode().IsRegular() {
		mgmtError(w, http.StatusNotFound, "shared file is not available")
		return
	}

	name := filepath.Base(full)
	contentType := fileContentType(name)

	// Browser navigation asks for HTML; downloaders and curl do not. Only a
	// genuine browser navigation gets the rendered share page, so every link
	// already handed out keeps serving raw bytes to anything else.
	// ?raw=1 is the page's own fetch (an explicit opt-out of the HTML branch),
	// and ?download=1 always means "give me the file".
	// If the viewer page is unavailable we fall through to the raw bytes rather
	// than answering a valid link with nothing.
	if wantsSharePage(r) && m.serveSharePage(w, r, sh, name, contentType) {
		return
	}

	// The anonymous viewer slices files the same way the admin UI does: a link
	// to a multi-megabyte file must not hand someone else's browser a document
	// it cannot lay out.
	if r.URL.Query().Get("preview") == "1" {
		serveFilePreview(w, r, f, st.Size(), contentType)
		return
	}

	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Query().Get("download") == "1" || contentType == "application/octet-stream" {
		w.Header().Set("Content-Disposition", "attachment; filename="+strconv.Quote(name))
	} else {
		w.Header().Set("Content-Disposition", "inline")
	}
	http.ServeContent(w, r, name, st.ModTime(), f)
}

// wantsSharePage reports whether the request is a browser navigation that
// should receive the rendered share page rather than the raw file.
//
// The Accept header is the discriminator: browsers send text/html on
// navigation, while curl, wget, download managers and our own fetch send
// something else (usually */*). Getting this backwards would either break
// every link already shared (if raw access started returning HTML) or leave
// the original problem in place (if nothing returned HTML).
func wantsSharePage(r *http.Request) bool {
	if r.URL.Query().Get("download") == "1" || r.URL.Query().Get("raw") == "1" {
		return false
	}
	return strings.Contains(r.Header.Get("Accept"), "text/html")
}

// serveSharePage renders the shared file inside the standalone viewer page and
// reports whether it handled the request.
//
// It returns false when the viewer page is unavailable (a -tags no_web build,
// or a frontend bundle without share.html). The caller must then fall through
// to serving the raw bytes — answering a valid link with an empty 200 would be
// worse than showing the file unrendered.
//
// The page is built from share.html (a second Vite entry point, so it does not
// drag in the admin SPA, its auth store or its websocket). The file's identity
// is passed through data attributes rather than an inline script: inline
// scripts would force a much weaker CSP on a page that renders content the
// agent produced, which is not a trade worth making for a few parameters.
func (m *ManagementServer) serveSharePage(w http.ResponseWriter, r *http.Request, sh *FileShare, name, contentType string) bool {
	assets := core.GetWebAssets()
	if assets == nil {
		return false
	}
	page, err := fs.ReadFile(assets, "share.html")
	if err != nil {
		slog.Debug("share: share.html absent from embedded assets; serving raw file", "error", err)
		return false
	}

	// The markdown/HTML being displayed is agent output, so treat it as
	// untrusted. No inline scripts or styles, no remote script origins; the
	// page only needs to talk back to its own origin for the raw fetch.
	w.Header().Set("Content-Security-Policy",
		"default-src 'none'; "+
			"script-src 'self'; "+
			"style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: blob:; "+
			"media-src 'self' data: blob:; "+
			"font-src 'self' data:; "+
			"connect-src 'self'; "+
			"frame-src 'self' blob: data:; "+
			"base-uri 'none'; "+
			"form-action 'none'")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Shares are revocable, so the viewer must not be cached indefinitely.
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")

	html := injectShareData(page, sh, name, contentType)
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return true
	}
	if _, err := w.Write(html); err != nil {
		slog.Debug("share: write page failed", "error", err)
	}
	return true
}

// injectShareData stamps the share's identity onto the root element as data
// attributes. See serveSharePage for why this is not an inline script.
func injectShareData(page []byte, sh *FileShare, name, contentType string) []byte {
	attrs := fmt.Sprintf(
		`data-share-token="%s" data-share-name="%s" data-share-type="%s"`,
		html.EscapeString(sh.Token),
		html.EscapeString(name),
		html.EscapeString(contentType),
	)
	out := strings.Replace(string(page), "<div id=\"share-root\"",
		"<div id=\"share-root\" "+attrs, 1)
	return []byte(out)
}

// createShare mints a link for an existing file. POST /api/v1/share
// body: {"project": "...", "path": "agents/x.md", "session_id": "...", "session_name": "..."}
//
// The session fields are provenance only: they let the listing show which
// conversation handed the link out and link back to it. They are optional, so
// a caller that does not know (or a script) simply omits them.
func (m *ManagementServer) createShare(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Project     string `json:"project"`
		Path        string `json:"path"`
		SessionID   string `json:"session_id"`
		SessionName string `json:"session_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	res, err := m.CreateShareFrom(req.Project, req.Path, ShareMeta{
		SessionID:   req.SessionID,
		SessionName: req.SessionName,
		Origin:      "web",
	})
	if err != nil {
		mgmtError(w, shareErrStatus(err), err.Error())
		return
	}
	mgmtJSON(w, http.StatusOK, res)
}

// CreateShare validates a project-relative path and returns its share, minting
// a link only if the file is not already shared.
//
// This is the single implementation behind both the HTTP endpoint (used by the
// Web UI) and the Unix socket endpoint (used by the CLI). Keeping one copy is
// what makes the two entry points behave identically — a second, slightly
// different validation of an attacker-influenced path is exactly how a
// traversal hole appears.
func (m *ManagementServer) CreateShare(project, path string) (*api.ShareResult, error) {
	return m.CreateShareFrom(project, path, ShareMeta{Origin: "cli"})
}

// CreateShareFrom is CreateShare with provenance attached — the Web UI passes
// the conversation the link was handed out from, so the listing can point back
// at it later.
func (m *ManagementServer) CreateShareFrom(project, path string, meta ShareMeta) (*api.ShareResult, error) {
	if m.shareStore == nil {
		return nil, fmt.Errorf("file sharing is not enabled")
	}
	project = strings.TrimSpace(project)
	if project == "" {
		return nil, fmt.Errorf("project is required")
	}
	rel := strings.TrimPrefix(strings.TrimSpace(path), "/")
	if rel == "" {
		return nil, fmt.Errorf("path is required")
	}

	full, err := m.resolveProjectFile(project, rel)
	if err != nil {
		return nil, err
	}
	// Refuse to mint a link for something that cannot be served. Sharing a
	// directory is not supported (a share is one file) and a missing path
	// would produce a link that 404s forever.
	st, err := os.Stat(full)
	if err != nil {
		return nil, fmt.Errorf("file not found")
	}
	if !st.Mode().IsRegular() {
		return nil, fmt.Errorf("only files can be shared, not directories or special files")
	}
	// A regular file can still be unreadable. Minting a link for it would
	// report success and then hand out a URL that fails for the recipient, so
	// refuse now instead. This is the same probe the listing uses.
	probe := probeShareFile(full)
	if !probe.Available {
		return nil, fmt.Errorf("file is not readable")
	}

	meta = m.resolveShareMeta(project, meta)

	sh, reused, err := m.shareStore.CreateOrReuse(project, rel, filepath.Base(full), meta)
	if err != nil {
		return nil, fmt.Errorf("failed to persist share: %w", err)
	}
	res := toAPIResult(sh, reused)
	// The file was stat'ed and opened just above, so a freshly returned share
	// is by definition available; the probe already carries its size and mtime.
	res.Available = true
	res.Size = probe.Size
	res.ModTime = probe.ModTime
	return res, nil
}

// resolveShareMeta validates the provenance a caller supplied.
//
// The session id arrives in a request body, so it cannot be trusted as-is:
// recording an arbitrary id would let one conversation claim another's link,
// which is the whole value of the field. It is checked against the project's
// own sessions and the display name is taken from the session record rather
// than from the request — so a caller can only ever omit provenance, never
// forge it.
//
// An unknown session is not an error: links outlive conversations, and
// refusing to share a file because its conversation was cleaned up would be
// worse than recording "unknown". Origin is kept either way.
func (m *ManagementServer) resolveShareMeta(project string, meta ShareMeta) ShareMeta {
	meta.SessionID = strings.TrimSpace(meta.SessionID)
	meta.SessionName = strings.TrimSpace(meta.SessionName)
	meta.Origin = strings.TrimSpace(meta.Origin)
	if meta.SessionID == "" {
		meta.SessionName = ""
		return meta
	}

	m.mu.RLock()
	engine := m.engines[project]
	m.mu.RUnlock()
	if engine == nil {
		meta.SessionID, meta.SessionName = "", ""
		return meta
	}
	s := engine.GetSessions().FindByID(meta.SessionID)
	if s == nil {
		meta.SessionID, meta.SessionName = "", ""
		return meta
	}
	// The name is whatever the server has now; a name sent by the caller is
	// discarded, because it would otherwise outlive a rename and drift from
	// the conversation it points at.
	meta.SessionName = normalizeSessionName(s.Snapshot().Name)
	return meta
}

// shareFileProbe is what the file system says about a shared path right now.
type shareFileProbe struct {
	Available bool
	Size      int64
	ModTime   int64
}

// probeShareFile answers "could serveShare stream this right now, and how big
// is it".
//
// Availability and shareability mean the same thing on purpose — a link is
// only useful if serveShare could stream it — so both the create path and the
// listing go through this one probe rather than two similar checks that could
// drift apart. The IsRegular test must come first: opening a FIFO blocks until
// a writer appears, which would hang the caller.
func probeShareFile(path string) shareFileProbe {
	st, err := os.Stat(path)
	if err != nil || !st.Mode().IsRegular() {
		return shareFileProbe{}
	}
	// Opening catches a file that exists but cannot be read (permissions
	// changed after sharing), which is the only way to tell it from a good one.
	f, err := os.Open(path)
	if err != nil {
		return shareFileProbe{}
	}
	f.Close()
	return shareFileProbe{Available: true, Size: st.Size(), ModTime: st.ModTime().Unix()}
}

// ListShares returns shares, optionally filtered to one project. Implements
// api.ShareService.
//
// The socket API is what the CLI prints, so it stays unpaginated: the CLI
// formats its own output and paging a terminal listing is the terminal's job.
func (m *ManagementServer) ListShares(project string) ([]api.ShareResult, error) {
	if m.shareStore == nil {
		return nil, fmt.Errorf("file sharing is not enabled")
	}
	return m.listShareRecords(shareListQuery{Project: strings.TrimSpace(project)}).Records, nil
}

// shareListQuery is the filter set behind the listing. Zero values mean "no
// filter"; Limit 0 means "everything".
type shareListQuery struct {
	Project   string
	Status    string // "", "available" or "missing"
	Query     string // case-insensitive substring of the file name or path
	SessionID string
	Offset    int
	Limit     int
}

// shareProjectCount is one entry of the project facet the page renders as a
// filter dropdown carrying per-project totals.
type shareProjectCount struct {
	Project string `json:"project"`
	Count   int    `json:"count"`
}

// shareCounts summarises the filtered scope by availability.
//
// Computed next to the page instead of on the client so the header keeps
// describing the same scope while the user toggles the status filter: the
// numbers must not shrink to "1" the moment "missing" is selected.
type shareCounts struct {
	Total     int `json:"total"`
	Available int `json:"available"`
	Missing   int `json:"missing"`
}

// shareListResult is one page plus the numbers the page header and the project
// dropdown render.
type shareListResult struct {
	Records  []api.ShareResult
	Total    int
	Projects []shareProjectCount
	Counts   shareCounts
}

// listShareRecords applies the listing filters and returns one page.
//
// The order is deliberate: the cheap string filters run first so the project
// facet and count summaries stay independent of the status filter, the file
// system probe runs only on records that survived them, and pagination is last
// so Total describes the filtered set rather than the whole store. A record
// whose file is gone is never dropped — it is returned with Available=false.
func (m *ManagementServer) listShareRecords(q shareListQuery) shareListResult {
	all := m.shareStore.ListByProject("")
	needle := strings.ToLower(strings.TrimSpace(q.Query))
	perProject := make(map[string]int, len(all))

	out := make([]api.ShareResult, 0, len(all))
	var counts shareCounts
	for _, sh := range all {
		if q.SessionID != "" && sh.SessionID != q.SessionID {
			continue
		}
		if needle != "" && !strings.Contains(strings.ToLower(sh.FileName+"\n"+sh.RelPath), needle) {
			continue
		}
		perProject[sh.Project]++
		if q.Project != "" && sh.Project != q.Project {
			continue
		}

		res := toAPIResult(sh, false)
		probe := m.probeShare(sh)
		res.Available = probe.Available
		res.Size = probe.Size
		res.ModTime = probe.ModTime

		counts.Total++
		if res.Available {
			counts.Available++
		} else {
			counts.Missing++
		}

		switch q.Status {
		case "available":
			if !res.Available {
				continue
			}
		case "missing":
			if res.Available {
				continue
			}
		}
		out = append(out, *res)
	}

	total := len(out)
	if q.Offset > 0 {
		if q.Offset >= len(out) {
			out = nil
		} else {
			out = out[q.Offset:]
		}
	}
	if q.Limit > 0 && len(out) > q.Limit {
		out = out[:q.Limit]
	}

	projects := make([]shareProjectCount, 0, len(perProject))
	for name, n := range perProject {
		projects = append(projects, shareProjectCount{Project: name, Count: n})
	}
	sort.Slice(projects, func(i, j int) bool { return projects[i].Project < projects[j].Project })

	return shareListResult{Records: out, Total: total, Projects: projects, Counts: counts}
}

// probeShare resolves a record's file and probes it.
//
// Every failure mode reads as "not available" rather than as an error: one
// broken record must not turn the whole listing into a 500, which would leave
// the user unable to see anything at all — including the records they need to
// clean up.
func (m *ManagementServer) probeShare(sh *FileShare) shareFileProbe {
	full, err := m.resolveProjectFile(sh.Project, sh.RelPath)
	if err != nil {
		return shareFileProbe{}
	}
	return probeShareFile(full)
}

// RevokeShare disables a link. Implements api.ShareService.
func (m *ManagementServer) RevokeShare(token string) (bool, error) {
	if m.shareStore == nil {
		return false, fmt.Errorf("file sharing is not enabled")
	}
	return m.shareStore.Revoke(strings.TrimSpace(token)), nil
}

func toAPIResult(sh *FileShare, reused bool) *api.ShareResult {
	return &api.ShareResult{
		Token:       sh.Token,
		URL:         "/api/v1/share/" + sh.Token,
		Project:     sh.Project,
		Path:        sh.RelPath,
		FileName:    sh.FileName,
		CreatedAt:   sh.CreatedAt,
		Reused:      reused,
		SessionID:   sh.SessionID,
		SessionName: sh.SessionName,
		Origin:      sh.Origin,
		PinnedAt:    sh.PinnedAt,
	}
}

// shareErrStatus maps a CreateShare failure onto an HTTP status.
func shareErrStatus(err error) int {
	// Sentinel errors first: matching them by identity is what keeps the
	// status stable if the wording ever changes.
	switch {
	case errors.Is(err, errPathEscapes):
		return http.StatusForbidden
	case errors.Is(err, errProjectUnknown):
		return http.StatusNotFound
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "not found"):
		return http.StatusNotFound
	case strings.Contains(msg, "escapes"),
		strings.Contains(msg, "not readable"):
		return http.StatusForbidden
	case strings.Contains(msg, "required"),
		strings.Contains(msg, "only files"):
		return http.StatusBadRequest
	case strings.Contains(msg, "not enabled"):
		return http.StatusServiceUnavailable
	default:
		return http.StatusInternalServerError
	}
}

// listShares returns the filtered, paginated listing plus the size of the
// filtered set and the per-project totals the page shows in its dropdown.
//
// GET /api/v1/share?project=X&status=available|missing&q=text&session_id=Y
//
//	&offset=0&limit=50
//
// Omitting limit keeps the original "return everything" behaviour, which is
// what a caller that only wants the whole list relies on.
func (m *ManagementServer) listShares(w http.ResponseWriter, r *http.Request) {
	res := m.listShareRecords(parseShareListQuery(r))
	mgmtJSON(w, http.StatusOK, map[string]any{
		"shares":   res.Records,
		"total":    res.Total,
		"projects": res.Projects,
		"counts":   res.Counts,
	})
}

// parseShareListQuery reads the listing parameters. Bad numbers fall back to
// the neutral value instead of failing the request: a mistyped ?limit= must not
// cost the user the whole page.
func parseShareListQuery(r *http.Request) shareListQuery {
	v := r.URL.Query()
	offset, err := strconv.Atoi(v.Get("offset"))
	if err != nil || offset < 0 {
		offset = 0
	}
	limit, err := strconv.Atoi(v.Get("limit"))
	if err != nil || limit < 0 {
		limit = 0
	}
	status := strings.TrimSpace(v.Get("status"))
	if status != "available" && status != "missing" {
		status = ""
	}
	return shareListQuery{
		Project:   strings.TrimSpace(v.Get("project")),
		Status:    status,
		Query:     strings.TrimSpace(v.Get("q")),
		SessionID: strings.TrimSpace(v.Get("session_id")),
		Offset:    offset,
		Limit:     limit,
	}
}

// pinShare sets or clears a link's pin. PATCH /api/v1/share/<token>
// body: {"pinned": true|false}
func (m *ManagementServer) pinShare(w http.ResponseWriter, r *http.Request, token string) {
	var body struct {
		Pinned *bool `json:"pinned"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Pinned == nil {
		mgmtError(w, http.StatusBadRequest, "pinned is required")
		return
	}
	sh, ok, err := m.shareStore.SetPinned(token, *body.Pinned)
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, "failed to persist pin")
		return
	}
	if !ok {
		mgmtError(w, http.StatusNotFound, "share not found")
		return
	}
	mgmtJSON(w, http.StatusOK, map[string]any{
		"token":     sh.Token,
		"pinned_at": sh.PinnedAt,
	})
}

// revokeShare permanently disables a link.
func (m *ManagementServer) revokeShare(w http.ResponseWriter, token string) {
	if !m.shareStore.Revoke(token) {
		mgmtError(w, http.StatusNotFound, "share not found")
		return
	}
	mgmtOK(w, "share revoked")
}

// handleDirListing writes a JSON directory listing for a project work-dir
// directory (non-recursive). Entries are sorted dirs-first, then files, each
// alphabetically. path is the slash-normalized project-relative path of the
// directory ("" = root, rendered as "/").
func (m *ManagementServer) handleDirListing(w http.ResponseWriter, r *http.Request, rootAbs, dirAbs string) {
	entries, err := os.ReadDir(dirAbs)
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, "read directory failed")
		return
	}
	type entry struct {
		Name  string `json:"name"`
		Type  string `json:"type"` // "dir" | "file"
		Size  int64  `json:"size"`
		MTime int64  `json:"mtime"`
	}
	items := make([]entry, 0, len(entries))
	for _, de := range entries {
		e := entry{Name: de.Name()}
		if de.IsDir() {
			e.Type = "dir"
		} else {
			e.Type = "file"
			if info, err := de.Info(); err == nil {
				e.Size = info.Size()
				e.MTime = info.ModTime().Unix()
			}
		}
		items = append(items, e)
	}
	// Sort: dirs first, then files; alphabetical within each group.
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Type != items[j].Type {
			return items[i].Type == "dir"
		}
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})

	rel, err := filepath.Rel(rootAbs, dirAbs)
	if err != nil {
		rel = ""
	}
	relPath := filepath.ToSlash(rel)
	if relPath == "." {
		relPath = ""
	}

	// A directory with thousands of entries used to come back in one response
	// and get rendered in one pass. Pagination is opt-in: a caller that sends
	// neither offset nor limit still gets the whole listing, because silently
	// truncating it would look like files disappearing to any existing client.
	total := len(items)
	offset, limit := 0, total
	q := r.URL.Query()
	if q.Has("offset") || q.Has("limit") {
		if parsed, err := strconv.Atoi(q.Get("offset")); err == nil && parsed > 0 {
			offset = parsed
		}
		if offset > total {
			offset = total
		}
		if parsed, err := strconv.Atoi(q.Get("limit")); err == nil && parsed > 0 {
			limit = parsed
		} else {
			limit = dirPageDefault
		}
		if limit > dirPageMax {
			limit = dirPageMax
		}
	}
	end := offset + limit
	if end > total {
		end = total
	}
	nextOffset := end
	if end >= total {
		nextOffset = 0 // 0 = no further page
	}

	mgmtJSON(w, http.StatusOK, map[string]any{
		"path":        relPath,
		"entries":     items[offset:end],
		"total":       total,
		"offset":      offset,
		"next_offset": nextOffset,
	})
}

// fileContentType resolves a content type for a file name. It consults the
// stdlib mime registry first, then falls back to a small map for common types
// (e.g. markdown) that the OS registry often omits, and then to the media
// containers browsers decode unaided.
func fileContentType(name string) string {
	ext := strings.ToLower(filepath.Ext(name))
	if ct := mime.TypeByExtension(ext); ct != "" {
		return ct
	}
	if ct, ok := mediaContentTypes[ext]; ok {
		return ct
	}
	switch ext {
	case ".md", ".markdown":
		return "text/markdown; charset=utf-8"
	case ".txt", ".text", ".log":
		return "text/plain; charset=utf-8"
	case ".json", ".map":
		return "application/json; charset=utf-8"
	case ".yaml", ".yml":
		return "text/yaml; charset=utf-8"
	case ".xml", ".svg":
		return "application/xml; charset=utf-8"
	case ".csv":
		return "text/csv; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".ts", ".tsx", ".jsx":
		return "text/typescript; charset=utf-8"
	case ".go", ".py", ".rs", ".c", ".h", ".cpp", ".hpp", ".java", ".rb", ".php", ".sh", ".sql", ".toml":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

// mediaContentTypes types the containers browsers decode on their own, for
// hosts where the runtime MIME lookup has nothing to say. Go's built-in table is
// deliberately small, so without /etc/mime.types a clip is typed
// application/octet-stream: a media element refuses to load it and the preview
// can only offer a download. The values match what a complete mime.types
// reports, so the answer does not depend on the host.
var mediaContentTypes = map[string]string{
	".mp4":  "video/mp4",
	".m4v":  "video/x-m4v",
	".mov":  "video/quicktime",
	".webm": "video/webm",
	".ogv":  "video/ogg",
	".mp3":  "audio/mpeg",
	".m4a":  "audio/mp4",
	".aac":  "audio/aac",
	".wav":  "audio/wav",
	".flac": "audio/flac",
	".opus": "audio/opus",
	".ogg":  "audio/ogg",
}

// Preview slicing limits.
//
// The Web preview never reads a whole file. A browser given a multi-megabyte
// text node either takes seconds to lay it out or dies on it, so the UI asks
// for one slice at a time and renders incrementally; these bounds are what keep
// every response predictable.
const (
	// previewDefaultChunk is the first slice the UI requests.
	previewDefaultChunk = 512 << 10 // 512 KiB
	// previewMaxChunk caps a single response so the preview endpoint cannot be
	// used to pull a whole file.
	previewMaxChunk = 1 << 20 // 1 MiB

	// Directory listing pagination.
	dirPageDefault = 500
	dirPageMax     = 2000
)

// serveFilePreview streams one slice of a text file.
//
// Slices are byte ranges, so they may split a multi-byte character or a line;
// the client is responsible for stitching them back together. The response
// carries the total size and the returned range as headers because the caller
// needs them to render progress and to know whether more is left.
func serveFilePreview(w http.ResponseWriter, r *http.Request, f *os.File, size int64, contentType string) {
	if !isTextualContentType(contentType) {
		mgmtError(w, http.StatusBadRequest, "preview is only available for text files")
		return
	}

	q := r.URL.Query()
	offset, err := strconv.ParseInt(q.Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		offset = 0
	}
	limit, err := strconv.ParseInt(q.Get("limit"), 10, 64)
	if err != nil || limit <= 0 {
		limit = previewDefaultChunk
	}
	if limit > previewMaxChunk {
		limit = previewMaxChunk
	}
	if offset > size {
		offset = size
	}
	if remaining := size - offset; limit > remaining {
		limit = remaining
	}

	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		mgmtError(w, http.StatusInternalServerError, "seek failed")
		return
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Preview-Total-Size", strconv.FormatInt(size, 10))
	w.Header().Set("X-Preview-Offset", strconv.FormatInt(offset, 10))
	w.Header().Set("X-Preview-Returned", strconv.FormatInt(limit, 10))
	if offset+limit < size {
		w.Header().Set("X-Preview-Truncated", "1")
	} else {
		w.Header().Set("X-Preview-Truncated", "0")
	}
	w.Header().Set("Content-Length", strconv.FormatInt(limit, 10))
	w.WriteHeader(http.StatusOK)
	if limit > 0 {
		if _, err := io.CopyN(w, f, limit); err != nil {
			// The client hung up mid-slice; nothing left to say to it.
			slog.Debug("file preview: copy stopped early", "error", err)
		}
	}
}

// isTextualContentType reports whether the preview can treat the bytes as text.
// It mirrors the Web UI's fileIsPreviewable: anything served as text/*, plus the
// structured formats that some platforms label as application/*.
func isTextualContentType(contentType string) bool {
	ct := strings.ToLower(contentType)
	if strings.HasPrefix(ct, "text/") {
		return true
	}
	for _, marker := range []string{"json", "xml", "yaml", "javascript", "typescript", "svg"} {
		if strings.Contains(ct, marker) {
			return true
		}
	}
	return false
}

func (m *ManagementServer) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	platformSet := make(map[string]bool)
	for _, e := range m.engines {
		for _, p := range e.Platforms() {
			platformSet[p.Name()] = true
		}
	}
	platforms := make([]string, 0, len(platformSet))
	for p := range platformSet {
		platforms = append(platforms, p)
	}

	var adapters []map[string]any
	if m.bridgeServer != nil {
		adapters = m.bridgeServer.ListAdapterInfo()
	}

	resp := map[string]any{
		"version":             core.CurrentVersion,
		"uptime_seconds":      int(time.Since(m.startedAt).Seconds()),
		"connected_platforms": platforms,
		"projects_count":      len(m.engines),
		"bridge_adapters":     adapters,
	}
	if m.bridgeServer != nil {
		resp["bridge"] = map[string]any{
			"enabled":   true,
			"port":      m.bridgeServer.Port(),
			"path":      m.bridgeServer.Path(),
			"token":     m.bridgeServer.Token(),
			"token_set": m.bridgeServer.Token() != "",
		}
	}
	mgmtJSON(w, http.StatusOK, resp)
}

func (m *ManagementServer) handleRestart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		SessionKey string `json:"session_key"`
		Platform   string `json:"platform"`
	}
	// Body is optional; ignore decode errors from empty body
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}

	select {
	case core.RestartCh <- core.RestartRequest{SessionKey: body.SessionKey, Platform: body.Platform}:
		mgmtOK(w, "restart initiated")
	default:
		mgmtError(w, http.StatusConflict, "restart already in progress")
	}
}

func (m *ManagementServer) handleReload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	var updated []string
	for name, e := range m.engines {
		if _, err := e.ReloadConfig(); err != nil {
			mgmtError(w, http.StatusInternalServerError, fmt.Sprintf("reload %s: %v", name, err))
			return
		}
		updated = append(updated, name)
	}

	mgmtJSON(w, http.StatusOK, map[string]any{
		"message":          "config reloaded",
		"projects_updated": updated,
	})
}

func (m *ManagementServer) handleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}

	if m.configFilePath == "" {
		mgmtError(w, http.StatusNotFound, "config file path not set")
		return
	}
	data, err := os.ReadFile(m.configFilePath)
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, "read config: "+err.Error())
		return
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (m *ManagementServer) handleGlobalSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if m.getGlobalSettings == nil {
			mgmtError(w, http.StatusServiceUnavailable, "global settings not available")
			return
		}
		mgmtJSON(w, http.StatusOK, m.getGlobalSettings())

	case http.MethodPatch:
		if m.saveGlobalSettings == nil {
			mgmtError(w, http.StatusServiceUnavailable, "global settings save not available")
			return
		}
		var updates map[string]any
		if err := json.NewDecoder(r.Body).Decode(&updates); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if err := m.saveGlobalSettings(updates); err != nil {
			mgmtError(w, http.StatusInternalServerError, "save: "+err.Error())
			return
		}
		if m.getGlobalSettings != nil {
			mgmtJSON(w, http.StatusOK, m.getGlobalSettings())
		} else {
			mgmtOK(w, "settings saved")
		}

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or PATCH only")
	}
}

// ── Project endpoints ─────────────────────────────────────────

func (m *ManagementServer) handleProjects(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	m.mu.RLock()
	defer m.mu.RUnlock()

	projects := make([]map[string]any, 0, len(m.engines))
	for name, e := range m.engines {
		plats := e.Platforms()
		platNames := make([]string, len(plats))
		for i, p := range plats {
			platNames[i] = p.Name()
		}

		sessCount := len(e.GetSessions().AllSessions())

		hbEnabled := false
		if m.heartbeatScheduler != nil {
			if st := m.heartbeatScheduler.Status(name); st != nil {
				hbEnabled = st.Enabled
			}
		}

		projects = append(projects, map[string]any{
			"name":              name,
			"agent_type":        e.GetAgent().Name(),
			"platforms":         platNames,
			"sessions_count":    sessCount,
			"heartbeat_enabled": hbEnabled,
		})
	}
	mgmtJSON(w, http.StatusOK, map[string]any{"projects": projects})
}

// handleProjectRoutes dispatches /api/v1/projects/{name}/...
func (m *ManagementServer) handleProjectRoutes(w http.ResponseWriter, r *http.Request) {
	// Parse: /api/v1/projects/{name}[/sub[/subsub]]
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/projects/")
	parts := strings.SplitN(path, "/", 3)
	if len(parts) == 0 || parts[0] == "" {
		mgmtError(w, http.StatusBadRequest, "project name required")
		return
	}

	projName := parts[0]

	sub := ""
	if len(parts) > 1 {
		sub = parts[1]
	}
	rest := ""
	if len(parts) > 2 {
		rest = parts[2]
	}

	// add-platform writes config only; it does not need a running engine
	// and must work for brand-new projects that have no engine yet.
	if sub == "add-platform" {
		m.handleProjectAddPlatform(w, r, projName)
		return
	}

	// Quick prompts are stored next to the config, not in the engine, so they
	// stay editable for a project whose engine is not running (a project just
	// added, or one whose agent failed to start).
	if sub == "prompts" {
		m.handleProjectPrompts(w, r, projName, rest)
		return
	}

	m.mu.RLock()
	engine, ok := m.engines[projName]
	m.mu.RUnlock()
	if !ok {
		mgmtError(w, http.StatusNotFound, fmt.Sprintf("project not found: %s", projName))
		return
	}

	switch sub {
	case "":
		m.handleProjectDetail(w, r, projName, engine)
	case "sessions":
		m.handleProjectSessions(w, r, projName, engine, rest)
	case "session-view":
		m.handleProjectSessionView(w, r, engine)
	case "send":
		m.handleProjectSend(w, r, engine)
	case "providers":
		m.handleProjectProviders(w, r, engine, rest)
	case "provider-refs":
		m.handleProjectProviderRefs(w, r, projName, engine)
	case "models":
		m.handleProjectModels(w, r, engine)
	case "model":
		m.handleProjectModel(w, r, engine)
	case "heartbeat":
		m.handleProjectHeartbeat(w, r, projName, rest)
	case "users":
		m.handleProjectUsers(w, r, engine)
	default:
		mgmtError(w, http.StatusNotFound, "not found")
	}
}

// handleProjectPrompts serves /api/v1/projects/{name}/prompts[/{id}].
//
// Prompts are project-scoped, not conversation-scoped: every conversation of a
// project sees the same list. Nothing here touches the engine, so a project
// whose engine is not running can still be edited.
func (m *ManagementServer) handleProjectPrompts(w http.ResponseWriter, r *http.Request, project, rest string) {
	if m.promptStore == nil {
		mgmtError(w, http.StatusServiceUnavailable, "quick prompts are not enabled")
		return
	}
	id := strings.TrimSpace(rest)

	if id == "" {
		switch r.Method {
		case http.MethodGet:
			mgmtJSON(w, http.StatusOK, map[string]any{
				"prompts": m.promptStore.List(project),
				// Echoed so the UI can show limits without hard-coding them.
				"max_content_length": QuickPromptMaxRunes,
				"max_per_project":    QuickPromptMaxPerProject,
			})
			return
		case http.MethodPost:
			var body struct {
				Content string `json:"content"`
			}
			if !decodePromptBody(w, r, &body) {
				return
			}
			p, err := m.promptStore.Create(project, body.Content)
			if err != nil {
				mgmtError(w, promptErrorStatus(err), err.Error())
				return
			}
			mgmtJSON(w, http.StatusOK, p)
			return
		default:
			mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
			return
		}
	}

	switch r.Method {
	case http.MethodPatch:
		var body struct {
			Content string `json:"content"`
		}
		if !decodePromptBody(w, r, &body) {
			return
		}
		p, err := m.promptStore.Update(project, id, body.Content)
		if err != nil {
			mgmtError(w, promptErrorStatus(err), err.Error())
			return
		}
		mgmtJSON(w, http.StatusOK, p)
	case http.MethodDelete:
		if err := m.promptStore.Delete(project, id); err != nil {
			mgmtError(w, promptErrorStatus(err), err.Error())
			return
		}
		mgmtOK(w, "quick prompt deleted")
	default:
		mgmtError(w, http.StatusMethodNotAllowed, "PATCH or DELETE only")
	}
}

// decodePromptBody caps the request body and decodes it into dst. It reports
// false when a response has already been written.
func decodePromptBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return false
	}
	return true
}

// promptErrorStatus maps store errors onto HTTP status codes.
func promptErrorStatus(err error) int {
	switch {
	case errors.Is(err, ErrQuickPromptNotFound):
		return http.StatusNotFound
	case errors.Is(err, ErrQuickPromptEmpty),
		errors.Is(err, ErrQuickPromptTooLong),
		errors.Is(err, ErrQuickPromptLimit):
		return http.StatusBadRequest
	default:
		return http.StatusInternalServerError
	}
}

func (m *ManagementServer) handleProjectDetail(w http.ResponseWriter, r *http.Request, name string, e *core.Engine) {
	if r.Method == http.MethodGet {
		plats := e.Platforms()
		platInfos := make([]map[string]any, len(plats))
		for i, p := range plats {
			platInfos[i] = map[string]any{
				"type":      p.Name(),
				"connected": true,
			}
		}

		allSessions := e.GetSessions().AllSessions()
		sessCount := len(allSessions)

		keys := e.AllInteractiveSessionKeys()

		data := map[string]any{
			"name":                name,
			"agent_type":          e.GetAgent().Name(),
			"platforms":           platInfos,
			"sessions_count":      sessCount,
			"active_session_keys": keys,
		}

		if m.heartbeatScheduler != nil {
			if st := m.heartbeatScheduler.Status(name); st != nil {
				data["heartbeat"] = map[string]any{
					"enabled":       st.Enabled,
					"paused":        st.Paused,
					"interval_mins": st.IntervalMins,
					"session_key":   st.SessionKey,
				}
			}
		}

		adminFrom := e.GetAdminFrom()

		data["settings"] = map[string]any{
			"language":          string(e.I18n().CurrentLang()),
			"admin_from":        adminFrom,
			"disabled_commands": e.GetDisabledCommands(),
		}

		var workDir string
		if wd, ok := e.GetAgent().(interface{ GetWorkDir() string }); ok {
			workDir = wd.GetWorkDir()
		}
		var agentMode string
		if am, ok := e.GetAgent().(interface{ GetMode() string }); ok {
			agentMode = am.GetMode()
		}
		data["work_dir"] = workDir
		data["agent_mode"] = agentMode

		if m.getProjectConfig != nil {
			if extra := m.getProjectConfig(name); extra != nil {
				for k, v := range extra {
					data[k] = v
				}
			}
		}

		mgmtJSON(w, http.StatusOK, data)
		return
	}

	if r.Method == http.MethodPatch {
		var body struct {
			Language             *string           `json:"language"`
			AdminFrom            *string           `json:"admin_from"`
			DisabledCommands     []string          `json:"disabled_commands"`
			WorkDir              *string           `json:"work_dir"`
			Mode                 *string           `json:"mode"`
			AgentType            *string           `json:"agent_type"`
			ShowContextIndicator *bool             `json:"show_context_indicator"`
			ReplyFooter          *bool             `json:"reply_footer"`
			InjectSender         *bool             `json:"inject_sender"`
			PlatformAllowFrom    map[string]string `json:"platform_allow_from"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}

		if body.Language != nil {
			switch *body.Language {
			case "en":
				e.I18n().SetLang(core.LangEnglish)
			case "zh":
				e.I18n().SetLang(core.LangChinese)
			case "zh-TW":
				e.I18n().SetLang(core.LangTraditionalChinese)
			case "ja":
				e.I18n().SetLang(core.LangJapanese)
			case "es":
				e.I18n().SetLang(core.LangSpanish)
			}
		}
		if body.AdminFrom != nil {
			e.SetAdminFrom(*body.AdminFrom)
		}
		if body.DisabledCommands != nil {
			e.SetDisabledCommands(body.DisabledCommands)
		}
		if body.WorkDir != nil {
			if switcher, ok := e.GetAgent().(core.WorkDirSwitcher); ok {
				switcher.SetWorkDir(*body.WorkDir)
			}
		}
		if body.Mode != nil {
			if switcher, ok := e.GetAgent().(core.ModeSwitcher); ok {
				switcher.SetMode(*body.Mode)
			}
		}
		if body.ShowContextIndicator != nil {
			e.SetShowContextIndicator(*body.ShowContextIndicator)
		}
		if body.ReplyFooter != nil {
			e.SetReplyFooterEnabled(*body.ReplyFooter)
		}
		if body.InjectSender != nil {
			e.SetInjectSender(*body.InjectSender)
		}

		restartRequired := false
		if body.AgentType != nil && *body.AgentType != e.GetAgent().Name() {
			registered := core.ListRegisteredAgents()
			found := false
			for _, a := range registered {
				if a == *body.AgentType {
					found = true
					break
				}
			}
			if !found {
				mgmtError(w, http.StatusBadRequest, fmt.Sprintf("unknown agent type %q", *body.AgentType))
				return
			}
			restartRequired = true
		}

		if m.saveProjectSettings != nil {
			patch := ProjectSettingsUpdate{
				Language:             body.Language,
				AdminFrom:            body.AdminFrom,
				DisabledCommands:     body.DisabledCommands,
				WorkDir:              body.WorkDir,
				Mode:                 body.Mode,
				AgentType:            body.AgentType,
				ShowContextIndicator: body.ShowContextIndicator,
				ReplyFooter:          body.ReplyFooter,
				InjectSender:         body.InjectSender,
				PlatformAllowFrom:    body.PlatformAllowFrom,
			}
			if err := m.saveProjectSettings(name, patch); err != nil {
				slog.Warn("management: failed to persist project settings", "project", name, "error", err)
			}
		}

		resp := map[string]any{"message": "settings updated"}
		if restartRequired {
			resp["restart_required"] = true
		}
		mgmtJSON(w, http.StatusOK, resp)
		return
	}

	if r.Method == http.MethodDelete {
		if m.removeProject == nil {
			mgmtError(w, http.StatusNotImplemented, "project removal not configured")
			return
		}
		if err := m.removeProject(name); err != nil {
			mgmtError(w, http.StatusInternalServerError, err.Error())
			return
		}
		mgmtJSON(w, http.StatusOK, map[string]any{
			"message":          fmt.Sprintf("project %q removed from config", name),
			"restart_required": true,
		})
		return
	}

	mgmtError(w, http.StatusMethodNotAllowed, "GET, PATCH or DELETE only")
}

// ── Users endpoints ──────────────────────────────────────────

func (m *ManagementServer) handleProjectUsers(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	switch r.Method {
	case http.MethodGet:
		urm := e.GetUserRoleManager()
		mgmtJSON(w, http.StatusOK, urm.Snapshot())

	case http.MethodPatch:
		var body struct {
			DefaultRole string                     `json:"default_role"`
			Roles       map[string]json.RawMessage `json:"roles"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}

		var roles []core.RoleInput
		for name, raw := range body.Roles {
			var rc struct {
				UserIDs          []string `json:"user_ids"`
				DisabledCommands []string `json:"disabled_commands"`
				RateLimit        *struct {
					MaxMessages int `json:"max_messages"`
					WindowSecs  int `json:"window_secs"`
				} `json:"rate_limit"`
			}
			if err := json.Unmarshal(raw, &rc); err != nil {
				mgmtError(w, http.StatusBadRequest, fmt.Sprintf("invalid role %q: %s", name, err))
				return
			}
			ri := core.RoleInput{
				Name:             name,
				UserIDs:          rc.UserIDs,
				DisabledCommands: rc.DisabledCommands,
			}
			if rc.RateLimit != nil {
				ri.RateLimit = &core.RateLimitCfg{
					MaxMessages: rc.RateLimit.MaxMessages,
					Window:      time.Duration(rc.RateLimit.WindowSecs) * time.Second,
				}
			}
			roles = append(roles, ri)
		}

		defaultRole := body.DefaultRole
		if defaultRole == "" {
			defaultRole = "member"
		}

		if err := core.ValidateRoleInputs(defaultRole, roles); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid users config: "+err.Error())
			return
		}

		urm := core.NewUserRoleManager()
		urm.Configure(defaultRole, roles)
		e.SetUserRoles(urm)

		mgmtOK(w, "users config updated")

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or PATCH only")
	}
}

// handleProjectSessionView records a web client's reading heartbeat.
//
// The browser tab that has a conversation open posts its id every few seconds.
// Scoped to the project because session ids are only unique within one
// SessionManager: two projects both have an "s3".
//
// The payload carries no client identity on purpose: the backend only needs to
// know that *someone* is still reading, and it is the absence of heartbeats —
// not a close message — that ends the "viewing" state (see core.ViewPresenceTTL).
func (m *ManagementServer) handleProjectSessionView(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		SessionID string `json:"session_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	id := strings.TrimSpace(body.SessionID)
	// A tab can outlive the session it was showing (deleted elsewhere). Drop
	// the heartbeat instead of letting the presence map collect ids that will
	// never resolve to a record.
	if id != "" && e.GetSessions().FindByID(id) == nil {
		mgmtError(w, http.StatusNotFound, "session not found")
		return
	}
	e.GetSessions().HeartbeatView(id, time.Now())
	mgmtJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ── Session endpoints ─────────────────────────────────────────

func (m *ManagementServer) handleProjectSessions(w http.ResponseWriter, r *http.Request, projName string, e *core.Engine, rest string) {
	// sub-routes like /sessions/switch
	if rest == "switch" {
		m.handleProjectSessionSwitch(w, r, e)
		return
	}
	if rest != "" {
		m.handleProjectSessionDetail(w, r, e, rest)
		return
	}

	switch r.Method {
	case http.MethodGet:
		activeKeys := e.InteractiveSessionPlatformMap()
		turnStates := e.InteractiveSessionTurnStates()
		// Project-level constant: the agent's interrupt capability does not vary
		// per session, so resolve it once instead of per iteration.
		interruptible := e.AgentInterruptible()

		// Optional full-text query. When set, only sessions whose metadata or
		// full history matches are returned. Empty query keeps the original
		// fast path untouched — the list endpoint is polled every 5s, so we
		// must never pay the history-scan cost on the hot path.
		query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))

		// Reading presence, evaluated once per response: the call also expires
		// stale heartbeats and persists their close time, so a session that
		// drops out of this set already carries its final view_closed_at below.
		viewing := e.GetSessions().ViewingIDs(time.Now())

		idToKey, activeIDs := e.GetSessions().SessionKeyMap()
		stored := e.GetSessions().AllSessions()
		sessions := make([]map[string]any, 0, len(stored))
		for _, s := range stored {
			snap := s.Snapshot()
			histCount := len(snap.History)
			var lastMsg map[string]any
			if histCount > 0 {
				last := snap.History[histCount-1]
				preview := last.Content
				if len(preview) > 200 {
					preview = preview[:200]
				}
				lastMsg = map[string]any{
					"role":      last.Role,
					"content":   preview,
					"timestamp": last.Timestamp,
				}
			}

			// firstUserMsg backs the card preview: it shows what the session is
			// ABOUT (the user's opening message) rather than the latest line,
			// which is often an assistant reply or tool output.
			// lastUserAt is the list sort key: the user's most recent message.
			// UpdatedAt is NOT usable for ordering — it is stamped when the
			// whole turn finishes (assistant + every tool call), so a long turn
			// makes a session look "newer" than it is. Falls back to UpdatedAt
			// when the session has no user message yet, so the key is never zero.
			var firstUserMsg string
			var lastUserAt time.Time
			for i := range snap.History {
				if snap.History[i].Role != "user" {
					continue
				}
				if firstUserMsg == "" {
					c := snap.History[i].Content
					if len(c) > 200 {
						c = c[:200]
					}
					firstUserMsg = c
				}
				lastUserAt = snap.History[i].Timestamp
			}
			if lastUserAt.IsZero() {
				lastUserAt = snap.UpdatedAt
			}

		info := map[string]any{
			"id":            snap.ID,
			"name":          normalizeSessionName(snap.Name),
			"pinned":        snap.Pinned,
			// origin is empty for ordinary chat sessions and "cron" for a
			// scheduled run's isolated session; the list UI filters on it.
			"origin":      snap.Origin,
			"session_key": isolateLegacyWebSessionKey(idToKey[snap.ID], snap.ID),
				"agent_type":    snap.AgentType,
				"interruptible": interruptible,
				"active":        activeIDs[snap.ID],
				"history_count": histCount,
				"created_at":    snap.CreatedAt,
				"updated_at":    snap.UpdatedAt,
				"last_message":  lastMsg,
				"first_user_message": firstUserMsg,
				"last_user_at":       lastUserAt,
			}

		sessionKey := isolateLegacyWebSessionKey(idToKey[snap.ID], snap.ID)
		_, live := activeKeys[sessionKey]
		info["live"] = live
		// Reading state: `viewing` is a client open on this conversation right
		// now; `view_closed_at` is when the last reader left (absent when the
		// session has never been read from the web). The list orders by these
		// before falling back to last_user_at.
		info["viewing"] = viewing[snap.ID]
		if !snap.ViewClosedAt.IsZero() {
			info["view_closed_at"] = snap.ViewClosedAt
		}
			if ts, ok := turnStates[sessionKey]; ok {
				info["running"] = ts.Running
				info["waiting_permission"] = ts.WaitingPermission
			} else {
				info["running"] = false
				info["waiting_permission"] = false
			}
			if p, ok := activeKeys[sessionKey]; ok {
				info["platform"] = p
			} else if len(sessionKey) > 0 {
				parts := splitSessionKey(sessionKey)
				if len(parts) > 0 {
					info["platform"] = parts[0]
				}
			}

			if meta := e.GetSessions().GetUserMeta(sessionKey); meta != nil {
				info["user_name"] = meta.UserName
				info["chat_name"] = meta.ChatName
			}

			if query != "" {
				hit, snippet := matchSessionQuery(info, snap, query)
				if !hit {
					continue
				}
				// Surface where the match came from: the list UI folds this in
				// so a hit on an old message doesn't look inexplicable when the
				// preview line shows unrelated recent text.
				if snippet != "" {
					info["match_snippet"] = snippet
				}
			}

			sessions = append(sessions, info)
		}

		mgmtJSON(w, http.StatusOK, map[string]any{
			"sessions":    sessions,
			"active_keys": activeKeys,
		})

	case http.MethodPost:
		var body struct {
			SessionKey string `json:"session_key"`
			Name       string `json:"name"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if body.SessionKey == "" {
			mgmtError(w, http.StatusBadRequest, "session_key is required")
			return
		}

		s := e.ForceNewSession(body.SessionKey, body.Name)

		snap := s.Snapshot()
		mgmtJSON(w, http.StatusOK, map[string]any{
			"id":          snap.ID,
			"session_key": body.SessionKey,
			"name":        snap.Name,
		})

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
	}
}

func (m *ManagementServer) handleProjectSessionDetail(w http.ResponseWriter, r *http.Request, e *core.Engine, sessionID string) {
	switch r.Method {
	case http.MethodGet:
		s := e.GetSessions().FindByID(sessionID)
		if s == nil {
			mgmtError(w, http.StatusNotFound, "session not found")
			return
		}
		histLimit := 50
		if v := r.URL.Query().Get("history_limit"); v != "" {
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				histLimit = n
			}
		}
		hist := s.GetHistory(histLimit)

		histJSON := make([]map[string]any, len(hist))
		for i, h := range hist {
			entry := map[string]any{
				"role":      h.Role,
				"content":   h.Content,
				"timestamp": h.Timestamp,
			}
			if len(h.Attachments) > 0 {
				entry["attachments"] = h.Attachments
			}
			histJSON[i] = entry
		}

		idToKey, activeIDs := e.GetSessions().SessionKeyMap()
		snap := s.Snapshot()
		sessionKey := isolateLegacyWebSessionKey(idToKey[snap.ID], snap.ID)

	live := e.IsSessionLive(sessionKey)
	turnStates := e.InteractiveSessionTurnStates()
	running, waitingPerm := false, false
	if ts, ok := turnStates[sessionKey]; ok {
		running, waitingPerm = ts.Running, ts.WaitingPermission
	}

	data := map[string]any{
		"id":                 snap.ID,
		"name":               normalizeSessionName(snap.Name),
		"pinned":             snap.Pinned,
		"origin":             snap.Origin,
		"session_key":        sessionKey,
		"agent_session_id":   snap.AgentSessionID,
		"agent_type":         snap.AgentType,
		"active":             activeIDs[snap.ID],
		"live":               live,
		"running":            running,
		"waiting_permission": waitingPerm,
		"interruptible":      e.AgentInterruptible(),
		"history_count":      len(snap.History),
		"pins":               snap.Pins,
		"created_at":         snap.CreatedAt,
		"updated_at":         snap.UpdatedAt,
		"history":            histJSON,
	}

	if len(sessionKey) > 0 {
		parts := splitSessionKey(sessionKey)
		if len(parts) > 0 {
			data["platform"] = parts[0]
		}
	}

	if meta := e.GetSessions().GetUserMeta(sessionKey); meta != nil {
		data["user_name"] = meta.UserName
		data["chat_name"] = meta.ChatName
	}

	mgmtJSON(w, http.StatusOK, data)

	case http.MethodDelete:
		// Same rules as the /delete command: refuse the bound conversation and
		// any session with work in flight, otherwise a turn keeps writing into a
		// record the list no longer shows.
		if err := e.DeleteSessionByID(sessionID); err != nil {
			switch {
			case errors.Is(err, core.ErrSessionBusy):
				mgmtError(w, http.StatusConflict, err.Error())
			case errors.Is(err, core.ErrSessionNotFound):
				mgmtError(w, http.StatusNotFound, "session not found")
			default:
				mgmtError(w, http.StatusInternalServerError, err.Error())
			}
			return
		}
		mgmtOK(w, "session deleted")

	case http.MethodPatch:
		var body struct {
			Name   *string            `json:"name"`
			Pinned *bool              `json:"pinned"`
			Pins   *[]core.MessagePin `json:"pins"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		if body.Name == nil && body.Pinned == nil && body.Pins == nil {
			mgmtError(w, http.StatusBadRequest, "provide name, pinned, or pins")
			return
		}
		if body.Name != nil || body.Pinned != nil {
			ok, err := e.GetSessions().SetSessionMeta(sessionID, body.Name, body.Pinned)
			if err != nil {
				mgmtError(w, http.StatusInternalServerError, "update session failed")
				return
			}
			if !ok {
				mgmtError(w, http.StatusNotFound, "session not found")
				return
			}
		}
		if body.Pins != nil {
			ok, err := e.GetSessions().SetSessionPins(sessionID, *body.Pins)
			if err != nil {
				mgmtError(w, http.StatusInternalServerError, "update session pins failed")
				return
			}
			if !ok {
				mgmtError(w, http.StatusNotFound, "session not found")
				return
			}
		}
		s := e.GetSessions().FindByID(sessionID)
		resp := map[string]any{"id": sessionID}
		if s != nil {
			resp["name"] = normalizeSessionName(s.GetName())
			resp["pinned"] = s.IsPinned()
			// Always an array, never null: the field is a list, and the client
			// reads it back as the stored truth.
			pins := s.GetPins()
			if pins == nil {
				pins = []core.MessagePin{}
			}
			resp["pins"] = pins
		}
		mgmtJSON(w, http.StatusOK, resp)

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET, PATCH, or DELETE only")
	}
}

func (m *ManagementServer) handleProjectSessionSwitch(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		SessionKey string `json:"session_key"`
		SessionID  string `json:"session_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if body.SessionKey == "" || body.SessionID == "" {
		mgmtError(w, http.StatusBadRequest, "session_key and session_id are required")
		return
	}
	s, err := e.GetSessions().SwitchSession(body.SessionKey, body.SessionID)
	if err != nil {
		mgmtError(w, http.StatusNotFound, err.Error())
		return
	}
	mgmtJSON(w, http.StatusOK, map[string]any{
		"message":           "active session switched",
		"active_session_id": s.ID,
	})
}

func (m *ManagementServer) handleProjectSend(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		SessionKey string `json:"session_key"`
		Message    string `json:"message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if body.Message == "" {
		mgmtError(w, http.StatusBadRequest, "message is required")
		return
	}
	if err := e.SendToSession(body.SessionKey, body.Message); err != nil {
		mgmtError(w, http.StatusInternalServerError, err.Error())
		return
	}
	mgmtOK(w, "message sent")
}

// ── Provider endpoints ────────────────────────────────────────

func (m *ManagementServer) handleProjectProviders(w http.ResponseWriter, r *http.Request, e *core.Engine, rest string) {
	ps, ok := e.GetAgent().(core.ProviderSwitcher)
	if !ok {
		mgmtError(w, http.StatusBadRequest, "agent does not support provider switching")
		return
	}

	// /providers/{name}/activate
	if rest != "" {
		parts := strings.SplitN(rest, "/", 2)
		provName := parts[0]
		action := ""
		if len(parts) > 1 {
			action = parts[1]
		}
		if action == "activate" && r.Method == http.MethodPost {
			if !ps.SetActiveProvider(provName) {
				mgmtError(w, http.StatusNotFound, fmt.Sprintf("provider not found: %s", provName))
				return
			}
			e.ResetAllSessions()
			_ = e.ApplyProviderSave(provName)
			mgmtJSON(w, http.StatusOK, map[string]any{
				"active_provider": provName,
				"message":         "provider activated",
			})
			return
		}
		if r.Method == http.MethodDelete {
			current := ps.GetActiveProvider()
			if current != nil && current.Name == provName {
				mgmtError(w, http.StatusBadRequest, "cannot remove active provider; switch to another first")
				return
			}
			providers := ps.ListProviders()
			var remaining []core.ProviderConfig
			found := false
			for _, p := range providers {
				if p.Name == provName {
					found = true
					continue
				}
				remaining = append(remaining, p)
			}
			if !found {
				mgmtError(w, http.StatusNotFound, fmt.Sprintf("provider not found: %s", provName))
				return
			}
			ps.SetProviders(remaining)
			_ = e.ApplyProviderRemoveSave(provName)
			mgmtOK(w, "provider removed")
			return
		}
		mgmtError(w, http.StatusNotFound, "not found")
		return
	}

	switch r.Method {
	case http.MethodGet:
		providers := ps.ListProviders()
		current := ps.GetActiveProvider()
		provList := make([]map[string]any, len(providers))
		activeName := ""
		if current != nil {
			activeName = current.Name
		}
		for i, p := range providers {
			provList[i] = map[string]any{
				"name":     p.Name,
				"active":   p.Name == activeName,
				"model":    p.Model,
				"base_url": p.BaseURL,
			}
		}
		mgmtJSON(w, http.StatusOK, map[string]any{
			"providers":       provList,
			"active_provider": activeName,
		})

	case http.MethodPost:
		var body struct {
			Name     string            `json:"name"`
			APIKey   string            `json:"api_key"`
			BaseURL  string            `json:"base_url"`
			Model    string            `json:"model"`
			Thinking string            `json:"thinking"`
			Env      map[string]string `json:"env"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if body.Name == "" {
			mgmtError(w, http.StatusBadRequest, "name is required")
			return
		}
		prov := core.ProviderConfig{
			Name:     body.Name,
			APIKey:   body.APIKey,
			BaseURL:  body.BaseURL,
			Model:    body.Model,
			Thinking: body.Thinking,
			Env:      body.Env,
		}
		providers := ps.ListProviders()
		providers = append(providers, prov)
		ps.SetProviders(providers)
		_ = e.ApplyProviderAddSave(prov)
		mgmtJSON(w, http.StatusOK, map[string]any{
			"name":    body.Name,
			"message": "provider added",
		})

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
	}
}

func (m *ManagementServer) handleProjectProviderRefs(w http.ResponseWriter, r *http.Request, projName string, e *core.Engine) {
	switch r.Method {
	case http.MethodGet:
		if m.getProjectConfig == nil {
			mgmtJSON(w, http.StatusOK, map[string]any{"provider_refs": []string{}})
			return
		}
		cfg := m.getProjectConfig(projName)
		refs, _ := cfg["provider_refs"].([]string)
		if refs == nil {
			refs = []string{}
		}
		mgmtJSON(w, http.StatusOK, map[string]any{"provider_refs": refs})

	case http.MethodPut:
		if m.saveProviderRefs == nil {
			mgmtError(w, http.StatusNotImplemented, "provider refs saving not available")
			return
		}
		var body struct {
			ProviderRefs []string `json:"provider_refs"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if err := m.saveProviderRefs(projName, body.ProviderRefs); err != nil {
			mgmtError(w, http.StatusInternalServerError, err.Error())
			return
		}
		// Reload providers into the running engine, resolving per-agent overrides
		ps, ok := e.GetAgent().(core.ProviderSwitcher)
		if ok && m.listGlobalProviders != nil {
			globals, _ := m.listGlobalProviders()
			globalMap := make(map[string]GlobalProviderInfo, len(globals))
			for _, g := range globals {
				globalMap[g.Name] = g
			}
			existing := ps.ListProviders()
			existingNames := make(map[string]bool, len(existing))
			for _, p := range existing {
				existingNames[p.Name] = true
			}
			agentType := e.GetAgent().Name()
			for _, ref := range body.ProviderRefs {
				if existingNames[ref] {
					continue
				}
				if g, ok := globalMap[ref]; ok {
					ps.SetProviders(append(ps.ListProviders(), resolveGlobalProviderForAgent(g, agentType)))
				}
			}
		}
		mgmtOK(w, "provider refs updated")

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or PUT only")
	}
}

func (m *ManagementServer) handleProjectModels(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	ms, ok := e.GetAgent().(core.ModelSwitcher)
	if !ok {
		mgmtError(w, http.StatusBadRequest, "agent does not support model switching")
		return
	}
	fetchCtx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	models := ms.AvailableModels(fetchCtx)
	names := make([]string, len(models))
	for i, mo := range models {
		names[i] = mo.Name
	}
	mgmtJSON(w, http.StatusOK, map[string]any{
		"models":  names,
		"current": ms.GetModel(),
	})
}

func (m *ManagementServer) handleProjectModel(w http.ResponseWriter, r *http.Request, e *core.Engine) {
	if r.Method != http.MethodPost {
		mgmtError(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	if _, ok := e.GetAgent().(core.ModelSwitcher); !ok {
		mgmtError(w, http.StatusBadRequest, "agent does not support model switching")
		return
	}
	var body struct {
		Model string `json:"model"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if body.Model == "" {
		mgmtError(w, http.StatusBadRequest, "model is required")
		return
	}
	model, err := e.SwitchModel(body.Model)
	if err != nil {
		mgmtError(w, http.StatusInternalServerError, err.Error())
		return
	}
	mgmtJSON(w, http.StatusOK, map[string]any{
		"model":   model,
		"message": "model updated",
	})
}

// ── Heartbeat endpoints ───────────────────────────────────────

func (m *ManagementServer) handleProjectHeartbeat(w http.ResponseWriter, r *http.Request, projName, rest string) {
	if m.heartbeatScheduler == nil {
		mgmtError(w, http.StatusServiceUnavailable, "heartbeat scheduler not available")
		return
	}

	switch rest {
	case "", "status":
		if r.Method != http.MethodGet {
			mgmtError(w, http.StatusMethodNotAllowed, "GET only")
			return
		}
		st := m.heartbeatScheduler.Status(projName)
		if st == nil {
			mgmtJSON(w, http.StatusOK, map[string]any{"enabled": false})
			return
		}
		data := map[string]any{
			"enabled":        st.Enabled,
			"paused":         st.Paused,
			"interval_mins":  st.IntervalMins,
			"only_when_idle": st.OnlyWhenIdle,
			"session_key":    st.SessionKey,
			"silent":         st.Silent,
			"run_count":      st.RunCount,
			"error_count":    st.ErrorCount,
			"skipped_busy":   st.SkippedBusy,
			"last_error":     st.LastError,
		}
		if !st.LastRun.IsZero() {
			data["last_run"] = st.LastRun.Format(time.RFC3339)
		}
		mgmtJSON(w, http.StatusOK, data)

	case "pause":
		if r.Method != http.MethodPost {
			mgmtError(w, http.StatusMethodNotAllowed, "POST only")
			return
		}
		if m.heartbeatScheduler.Pause(projName) {
			mgmtOK(w, "heartbeat paused")
		} else {
			mgmtError(w, http.StatusNotFound, "heartbeat not found for project")
		}

	case "resume":
		if r.Method != http.MethodPost {
			mgmtError(w, http.StatusMethodNotAllowed, "POST only")
			return
		}
		if m.heartbeatScheduler.Resume(projName) {
			mgmtOK(w, "heartbeat resumed")
		} else {
			mgmtError(w, http.StatusNotFound, "heartbeat not found for project")
		}

	case "run":
		if r.Method != http.MethodPost {
			mgmtError(w, http.StatusMethodNotAllowed, "POST only")
			return
		}
		if m.heartbeatScheduler.TriggerNow(projName) {
			mgmtOK(w, "heartbeat triggered")
		} else {
			mgmtError(w, http.StatusNotFound, "heartbeat not found for project")
		}

	case "interval":
		if r.Method != http.MethodPost {
			mgmtError(w, http.StatusMethodNotAllowed, "POST only")
			return
		}
		var body struct {
			Minutes int `json:"minutes"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if body.Minutes < 1 {
			mgmtError(w, http.StatusBadRequest, "minutes must be >= 1")
			return
		}
		if m.heartbeatScheduler.SetInterval(projName, body.Minutes) {
			mgmtJSON(w, http.StatusOK, map[string]any{
				"interval_mins": body.Minutes,
				"message":       "interval updated",
			})
		} else {
			mgmtError(w, http.StatusNotFound, "heartbeat not found for project")
		}

	default:
		mgmtError(w, http.StatusNotFound, "not found")
	}
}

// ── Cron endpoints ────────────────────────────────────────────

func (m *ManagementServer) handleCron(w http.ResponseWriter, r *http.Request) {
	if m.cronScheduler == nil {
		mgmtError(w, http.StatusServiceUnavailable, "cron scheduler not available")
		return
	}

	switch r.Method {
	case http.MethodGet:
		project := r.URL.Query().Get("project")
		var jobs []*core.CronJob
		if project != "" {
			jobs = m.cronScheduler.Store().ListByProject(project)
		} else {
			jobs = m.cronScheduler.Store().List()
		}
		mgmtJSON(w, http.StatusOK, map[string]any{"jobs": jobs})

	case http.MethodPost:
		var req core.CronAddRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if req.CronExpr == "" {
			mgmtError(w, http.StatusBadRequest, "cron_expr is required")
			return
		}
		if req.Prompt == "" && req.Exec == "" {
			mgmtError(w, http.StatusBadRequest, "either prompt or exec is required")
			return
		}
		if req.Prompt != "" && req.Exec != "" {
			mgmtError(w, http.StatusBadRequest, "prompt and exec are mutually exclusive")
			return
		}

		project := req.Project
		if project == "" {
			m.mu.RLock()
			if len(m.engines) == 1 {
				for name := range m.engines {
					project = name
				}
			}
			m.mu.RUnlock()
		}
		if project == "" {
			mgmtError(w, http.StatusBadRequest, "project is required (multiple projects configured)")
			return
		}

		job := &core.CronJob{
			ID:              core.GenerateCronID(),
			Project:         project,
			SessionKey:      req.SessionKey,
			CronExpr:        req.CronExpr,
			Prompt:          req.Prompt,
			Exec:            req.Exec,
			WorkDir:         req.WorkDir,
			Description:     req.Description,
			Enabled:         true,
			Silent:          req.Silent,
			SessionMode:     core.NormalizeCronSessionMode(req.SessionMode),
			Mode:            req.Mode,
			TimeoutMins:     req.TimeoutMins,
			RetryCount:      req.RetryCount,
			NotifyOnFailure: req.NotifyOnFailure,
			NoDelivery:      req.NoDelivery,
			CreatedAt:       time.Now(),
		}
		if err := m.cronScheduler.AddJob(job); err != nil {
			mgmtError(w, http.StatusBadRequest, err.Error())
			return
		}
		mgmtJSON(w, http.StatusOK, job)

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
	}
}

func (m *ManagementServer) handleCronByID(w http.ResponseWriter, r *http.Request) {
	if m.cronScheduler == nil {
		mgmtError(w, http.StatusServiceUnavailable, "cron scheduler not available")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/v1/cron/")
	if id == "" {
		mgmtError(w, http.StatusBadRequest, "cron job id required")
		return
	}

	switch r.Method {
	case http.MethodDelete:
		if m.cronScheduler.RemoveJob(id) {
			mgmtOK(w, "cron job deleted")
		} else {
			mgmtError(w, http.StatusNotFound, fmt.Sprintf("cron job not found: %s", id))
		}

	case http.MethodPatch:
		var updates map[string]any
		if err := json.NewDecoder(r.Body).Decode(&updates); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		for field, value := range updates {
			if err := m.cronScheduler.UpdateJob(id, field, value); err != nil {
				mgmtError(w, http.StatusBadRequest, fmt.Sprintf("update %s: %s", field, err.Error()))
				return
			}
		}
		job := m.cronScheduler.Store().Get(id)
		if job == nil {
			mgmtError(w, http.StatusNotFound, "cron job not found after update")
			return
		}
		mgmtJSON(w, http.StatusOK, job)

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "DELETE or PATCH only")
	}
}

// ── Bridge endpoints ──────────────────────────────────────────

func (m *ManagementServer) handleBridgeAdapters(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	var adapters []map[string]any
	if m.bridgeServer != nil {
		adapters = m.bridgeServer.ListAdapterInfo()
	}
	mgmtJSON(w, http.StatusOK, map[string]any{"adapters": adapters})
}

// ── Global provider endpoints ─────────────────────────────────

func (m *ManagementServer) handleGlobalProviders(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if m.listGlobalProviders == nil {
			mgmtJSON(w, http.StatusOK, map[string]any{"providers": []any{}})
			return
		}
		providers, err := m.listGlobalProviders()
		if err != nil {
			mgmtError(w, http.StatusInternalServerError, err.Error())
			return
		}
		mgmtJSON(w, http.StatusOK, map[string]any{"providers": providers})

	case http.MethodPost:
		if m.addGlobalProvider == nil {
			mgmtError(w, http.StatusNotImplemented, "not configured")
			return
		}
		var body GlobalProviderInfo
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if body.Name == "" {
			mgmtError(w, http.StatusBadRequest, "name is required")
			return
		}
		if err := m.addGlobalProvider(body); err != nil {
			if strings.Contains(err.Error(), "already exists") {
				mgmtError(w, http.StatusConflict, err.Error())
			} else {
				mgmtError(w, http.StatusInternalServerError, err.Error())
			}
			return
		}
		mgmtJSON(w, http.StatusOK, map[string]any{"name": body.Name, "message": "provider added"})

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
	}
}

func (m *ManagementServer) handleGlobalProviderRoutes(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1/providers/")
	if rest == "" {
		m.handleGlobalProviders(w, r)
		return
	}

	// /providers/presets
	if rest == "presets" {
		m.handleProviderPresets(w, r)
		return
	}

	// /providers/cc-switch — list providers from cc-switch database
	if rest == "cc-switch" {
		m.handleCCSwitchProviders(w, r)
		return
	}

	// /providers/{name} or /providers/{name}/...
	parts := strings.SplitN(rest, "/", 2)
	name := parts[0]

	switch r.Method {
	case http.MethodPut, http.MethodPatch:
		if m.updateGlobalProvider == nil {
			mgmtError(w, http.StatusNotImplemented, "not configured")
			return
		}
		var body GlobalProviderInfo
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if err := m.updateGlobalProvider(name, body); err != nil {
			if strings.Contains(err.Error(), "not found") {
				mgmtError(w, http.StatusNotFound, err.Error())
			} else {
				mgmtError(w, http.StatusInternalServerError, err.Error())
			}
			return
		}
		mgmtOK(w, "provider updated")

	case http.MethodDelete:
		if m.removeGlobalProvider == nil {
			mgmtError(w, http.StatusNotImplemented, "not configured")
			return
		}
		if err := m.removeGlobalProvider(name); err != nil {
			if strings.Contains(err.Error(), "not found") {
				mgmtError(w, http.StatusNotFound, err.Error())
			} else {
				mgmtError(w, http.StatusInternalServerError, err.Error())
			}
			return
		}
		m.purgeProviderFromEngines(name)
		mgmtOK(w, "provider removed")

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "PUT, PATCH or DELETE only")
	}
}

// purgeProviderFromEngines removes a deleted global provider from every
// running engine's ProviderSwitcher so the runtime stays consistent.
func (m *ManagementServer) purgeProviderFromEngines(name string) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, e := range m.engines {
		ps, ok := e.GetAgent().(core.ProviderSwitcher)
		if !ok {
			continue
		}
		providers := ps.ListProviders()
		for i, p := range providers {
			if p.Name == name {
				ps.SetProviders(append(providers[:i], providers[i+1:]...))
				break
			}
		}
	}
}

func (m *ManagementServer) handleProviderPresets(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	if m.fetchPresets == nil {
		mgmtJSON(w, http.StatusOK, &core.ProviderPresetsResponse{Version: 1})
		return
	}
	data, err := m.fetchPresets()
	if err != nil {
		mgmtError(w, http.StatusBadGateway, "fetch presets: "+err.Error())
		return
	}
	mgmtJSON(w, http.StatusOK, data)
}

func (m *ManagementServer) handleCCSwitchProviders(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if m.listCCSwitchProviders == nil {
			mgmtJSON(w, http.StatusOK, map[string]any{"providers": []any{}, "available": false})
			return
		}
		providers, err := m.listCCSwitchProviders()
		if err != nil {
			mgmtJSON(w, http.StatusOK, map[string]any{"providers": []any{}, "available": false, "error": err.Error()})
			return
		}
		mgmtJSON(w, http.StatusOK, map[string]any{"providers": providers, "available": true})

	case http.MethodPost:
		if m.listCCSwitchProviders == nil || m.addGlobalProvider == nil {
			mgmtError(w, http.StatusNotImplemented, "not configured")
			return
		}
		var body struct {
			Names []string `json:"names"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			mgmtError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}
		if len(body.Names) == 0 {
			mgmtError(w, http.StatusBadRequest, "names is required")
			return
		}

		all, err := m.listCCSwitchProviders()
		if err != nil {
			mgmtError(w, http.StatusInternalServerError, "read cc-switch: "+err.Error())
			return
		}
		byName := make(map[string]CCSwitchProviderInfo, len(all))
		for _, p := range all {
			byName[p.Name] = p
		}

		var imported, skipped []string
		for _, name := range body.Names {
			src, ok := byName[name]
			if !ok {
				skipped = append(skipped, name)
				continue
			}
			gp := GlobalProviderInfo{
				Name:    src.Name,
				APIKey:  src.APIKey,
				BaseURL: src.BaseURL,
				Model:   src.Model,
			}
			if src.AppType == "claude" {
				gp.AgentTypes = []string{"claudecode"}
			} else if src.AppType == "codex" {
				gp.AgentTypes = []string{"codex"}
			}
			if err := m.addGlobalProvider(gp); err != nil {
				skipped = append(skipped, name)
				continue
			}
			imported = append(imported, name)
		}
		mgmtJSON(w, http.StatusOK, map[string]any{
			"imported": imported,
			"skipped":  skipped,
		})

	default:
		mgmtError(w, http.StatusMethodNotAllowed, "GET or POST only")
	}
}

// resolveGlobalProviderForAgent creates a core.ProviderConfig from a GlobalProviderInfo,
// applying per-agent-type overrides for base_url, model, and models.
func resolveGlobalProviderForAgent(g GlobalProviderInfo, agentType string) core.ProviderConfig {
	pc := core.ProviderConfig{
		Name:    g.Name,
		APIKey:  g.APIKey,
		BaseURL: g.BaseURL,
		Model:   g.Model,
	}
	if ep, ok := g.Endpoints[agentType]; ok && ep != "" {
		pc.BaseURL = ep
	}
	if am, ok := g.AgentModels[agentType]; ok && am != "" {
		pc.Model = am
	}
	if aml, ok := g.AgentModelLists[agentType]; ok && len(aml) > 0 {
		pc.Models = make([]core.ModelOption, len(aml))
		for i, mo := range aml {
			pc.Models[i] = core.ModelOption{Name: mo.Model, Alias: mo.Alias}
		}
	} else if len(g.Models) > 0 {
		pc.Models = make([]core.ModelOption, len(g.Models))
		for i, mo := range g.Models {
			pc.Models[i] = core.ModelOption{Name: mo.Model, Alias: mo.Alias}
		}
	}
	return pc
}

// ── Skills API ──

type skillInfo struct {
	Name        string `json:"name"`
	DisplayName string `json:"display_name,omitempty"`
	Description string `json:"description,omitempty"`
	Source      string `json:"source"`
}

type projectSkills struct {
	Project   string      `json:"project"`
	AgentType string      `json:"agent_type"`
	Dirs      []string    `json:"dirs"`
	Skills    []skillInfo `json:"skills"`
}

func (m *ManagementServer) handleSkills(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	var result []projectSkills
	for name, e := range m.engines {
		skills := e.ListSkills()
		items := make([]skillInfo, 0, len(skills))
		for _, s := range skills {
			items = append(items, skillInfo{
				Name:        s.Name,
				DisplayName: s.DisplayName,
				Description: s.Description,
				Source:      s.Source,
			})
		}
		result = append(result, projectSkills{
			Project:   name,
			AgentType: e.AgentTypeName(),
			Dirs:      e.SkillDirs(),
			Skills:    items,
		})
	}

	mgmtJSON(w, http.StatusOK, map[string]any{"projects": result})
}

func (m *ManagementServer) handleSkillPresets(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mgmtError(w, http.StatusMethodNotAllowed, "GET only")
		return
	}
	if m.fetchSkillPresets == nil {
		mgmtJSON(w, http.StatusOK, &core.SkillPresetsResponse{Version: 1})
		return
	}
	data, err := m.fetchSkillPresets()
	if err != nil {
		mgmtError(w, http.StatusBadGateway, "fetch skill presets: "+err.Error())
		return
	}
	mgmtJSON(w, http.StatusOK, data)
}
