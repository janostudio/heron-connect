# Changelog

## v1.13.1 (2026-12-05)

### Changed

- **A shared file's page now has its own icon.** The standalone viewer that opens
  when someone follows a share link used the console's favicon, so a recipient's
  tab looked like the admin UI. It now carries the brand mark with a share badge.
  Served at 180×180 so it stays sharp where the browser asks for 32–64 physical
  pixels (high-density tab strips, display scaling); the console icon is
  unchanged.

## v1.13.0 (2026-12-05)

### Added

- **Messages in the web chat can be pinned.** A long conversation now has
  bookmarks: every message bubble carries a pin button next to copy, and a rail
  on the right lists the pinned messages by their opening characters. Clicking
  one scrolls back to that message and rings it briefly. The rail also marks the
  entry the reader is currently at while scrolling, so it doubles as a table of
  contents instead of only a jump list. Clicking the pin again removes the
  bookmark; rail entries can also be removed in place.
- **Pins are stored with the conversation.** The session record gained a `pins`
  field, so a bookmark follows the conversation across devices instead of living
  in one browser. `PATCH /api/v1/projects/{name}/sessions/{id}` — previously only
  able to change the display name and the list pin — now replaces the whole list
  (send `[]` to clear it), and the session detail returns it. The server bounds
  what it stores (100 entries per conversation, 200-character labels).

  A pin cannot key on a message id: ids rebuilt from history are positional
  (`hist-<n>`) and live rows carry a per-connection suffix, so the same message
  has a different id after a reload. Pins key on the role plus a digest of the
  text, and the rail label is the text's opening characters; when the replayed
  text drifts past those characters the opening is matched instead, and only a
  unique match is taken — a pin is dropped rather than sent to the wrong message.

### Fixed

- **The action row under a message no longer sits on top of the text.** Copy and
  pin live in a reserved band at the bubble's bottom-right; a short message (two
  characters) used to be covered by them.
- **Rail labels no longer read as markdown source.** Heading marks, list bullets
  and emphasis ticks are stripped before the label is cut.

## v1.12.2 (2026-12-04)

### Fixed

- **Images referenced by a relative path in a reply now load.** The path was
  resolved to `/api/v1/files/<project>/<path>` and then handed to a helper that
  prepends `/api/v1` itself, so the request went to
  `/api/v1/api/v1/files/...` and 404'd — every `![shot](screenshot.png)` was
  broken in v1.12.0 and v1.12.1. The prefix is now stripped once on the way into
  the request; the resolved full path is still what the link handler receives.

### Notes

- The v1.12.1 entry said the `linux-x64` package for v1.12.0 "never became
  retrievable". It did — the registry's tarball propagation took about ten
  minutes, and every package from both releases resolves now. That wording
  recorded what the registry answered at the time, not what turned out to be
  true.

## v1.12.1 (2026-12-04)

### Fixed

- **Republish of v1.12.0.** The `linux-x64` platform package never became
  retrievable for v1.12.0: the publish step reported success and printed the
  package line, but the registry kept answering "version not found" for it, so a
  Linux x64 install would have fallen back to the GitHub archive. No source
  changed — this release publishes the same content under a new version so every
  platform package resolves.

## v1.12.0 (2026-12-04)

### Added

- **A reply can reference a project file by relative path.** `![shot](screenshot.png)`
  used to resolve against the page URL — `/chat/<project>/<session>/screenshot.png`
  — and 404; only a hard-coded `/api/v1/files/...` worked, and that address goes
  stale the moment the deployment moves to another host, port or path prefix. A
  relative path is now read as "a file under this project's work directory", with
  the origin supplied by the client, so the same message keeps working wherever
  it is served from. Images are fetched with the bearer token instead of being
  handed to `<img src>` (an image element sends no Authorization header, so a
  token-only session would get a 401), and a link opens the built-in preview
  rather than navigating away. Paths that contain `..` are left untouched, so a
  message cannot reach outside the project.

### Fixed

- **The text preview remembers where you were reading, not how much had been
  read.** The bookmark was written at the end of every slice from the read
  cursor, so each reload advanced it by one slice — 128 KB, then 1 MB per scroll
  — no matter where the reader had stopped. Reloading twice could land a
  megabyte away from the line being read. It now records the byte offset of the
  first visible line when scrolling, and resumes there; reading to the end still
  clears it.

## v1.11.0 (2026-12-04)

### Added

- **Attachments and voice the agent sends now appear in the web chat.** The
  connector already pushed `image` / `file` / `audio` frames, but the chat
  reducer had no branch for them and dropped every one on the floor — an
  attachment the agent produced was simply invisible. Each frame now becomes its
  own message: images open in the zoomable viewer, files and audio offer a
  download, audio plays inline. Bytes are exposed as a blob object URL (revoked
  on unmount) rather than a `data:` URL, and a frame that carries a work-dir path
  is preferred over its inline copy, so the row does not change appearance
  between a live delivery and a history replay.
- **Conversations can be deleted from the sessions page.** The action goes
  through a confirmation that names the conversation. A session with a turn in
  flight or a pending permission prompt is refused (409) instead of being
  removed from under the running agent; otherwise the agent's own transcript is
  deleted first and the local record — including its session-key binding —
  follows.

### Fixed

- **The progress block no longer spins forever.** The web client never declared
  `delete_message`, so the engine's preview cleanup returned `ErrNotSupported`
  and the last streaming bubble stayed marked as in progress until the session
  was reset. It now finalizes at the end of each turn and keeps the thinking and
  tool steps it accumulated.
- **The copy button no longer straddles the bubble edge.** A negative bottom
  offset left it half outside the bubble, floating in the gap before the next
  message. It sits inside the bubble's bottom-right corner.
- **The "jump to latest" button no longer sits on the composer border.** It was
  anchored to the input area's top edge and offset by half its own height, which
  put it in the same band as the attachment chips that open inside the composer.
  It now floats entirely above the input area.

## v1.10.0 (2026-12-04)

### Added

- **Media plays while it downloads.** A video or audio file is handed to the
  browser as a URL and fetched as ranges, so playback starts after the first
  seconds and a seek costs one slice instead of the whole file. The previous
  path downloaded everything into a blob first, which capped playback at 512 MB
  and made a large clip unplayable until the transfer finished. Downloads now
  stream through the browser as well when the session cookie authenticates,
  instead of being buffered in the tab.
- **Remote media links play in the preview.** A public `http(s)` clip in a
  reply opens in the same player instead of navigating away. The type is judged
  from the extension, because reading a cross-origin response's headers needs
  CORS the host usually does not send.
- **Playback and reading positions are remembered.** Closing the preview,
  switching files, using the refresh button or reopening a share link resumes
  where it stopped. Text keeps its absolute line numbers across a resume and
  offers a way back to the first line.
- **Text reading options.** Font size (14px default, previously a fixed 12px),
  a wrap toggle that keeps the virtualized row height, click-to-expand for
  pathologically long lines, and find within the loaded portion. Scrolling now
  re-renders once per frame rather than once per scroll event.

### Fixed

- **Legacy-encoded text files no longer render as replacement characters.** The
  slice endpoint always labels its bytes UTF-8; the viewer now picks a decoder
  from a BOM, probes strict UTF-8 up to the last complete character, and falls
  back to GB18030 (with UTF-16LE/BE support by BOM).
- **Clips are served as media, not as binaries.** Content types came from the OS
  MIME database, which a static binary usually cannot see, so a clip arrived as
  `application/octet-stream` and a media element refused to load it. A fallback
  table now covers the containers browsers decode unaided.
- **The first text slice is 128 KiB instead of 512 KiB**, so the first screen
  appears after one short round trip.

## v1.9.7 (2026-11-26)

### Fixed

- **The quick-prompt panel no longer covers the composer.** It opened on every
  focus of the input, and a project with no saved prompts only ever saw an empty
  card ("no prompts yet" plus an add row) sitting above the input; once a message
  was being written the panel stayed on top of the text. Focus now opens it only
  when the project has prompts and the composer is empty, typing or attaching
  collapses it, and a new prompt button in the composer row is the explicit way
  in — the only one for a project that has no prompts yet.
- **Adding a prompt used to lose the editor.** The editor renders in a portal,
  so its `autoFocus` blurred the composer and the delayed close unmounted the
  panel with the editor still open. Focus inside the editor now keeps the panel
  mounted.

## v1.9.6 (2026-11-26)

### Fixed

- **Duplicated tabs no longer fight over one bridge connection.** The web client
  kept its `bridge_client_id` in `sessionStorage`, and browsers copy
  `sessionStorage` into a duplicated tab: both tabs registered the same id, the
  bridge keeps exactly one connection per `client_id`, so each reload replaced
  the other tab's connection and pushed it into "opened in another tab".
  Observed as the same id being replaced repeatedly while other tabs stayed
  stable. The id is now minted once per page load and kept in memory, so a
  duplicated tab is an independent client; reconnects inside one page still
  reuse it, and a reload no longer needs to (the old socket dies with the page
  and is reclaimed on peer-close).

## v1.9.5 (2026-11-26)

### Changed (breaking — bridge protocol 2.0.0)

- **Keepalive moves to the server; background tabs are no longer disconnected**.
  Connection liveness used to depend entirely on the adapter sending an
  application-level `ping`: the protocol asked for one every 30 seconds and the
  server closed a connection after 90 seconds without a frame. Browser tabs
  throttle — and eventually freeze — their JavaScript timers, so a page that
  was switched away from stopped pinging and the server dropped it; the client's
  reconnect was then delayed by the same throttled `setTimeout`.
  Now:
  - The server sends a WebSocket control-frame `ping` every 20 seconds and
    closes a connection after 60 seconds without any inbound frame. Browsers
    answer control pings from their protocol stack, so a hidden page stays
    connected without running any JavaScript.
  - Clients no longer need a keepalive timer. `ping`/`pong` remain as a
    foreground probe: on becoming visible the web client sends one, and treats
    8 seconds without `pong` as a dead socket.
  - A hidden page never reconnects (the server keeps the socket alive); a page
    that becomes visible reconnects immediately instead of waiting out a
    throttled timer. Everything else backs off exponentially (1s → 30s with
    jitter).
  - Protocol version in `register.metadata` is now `2.0.0`;
    `docs/bridge-protocol.md` Timeouts and Reconnection sections are updated.

### Fixed

- **Single-writer connection model.** Each connection now has a bounded frame
  queue and one write goroutine with a 10 second write deadline. Broadcasting
  used to write to every client synchronously, so a peer that stopped reading
  (a frozen background tab) could stall delivery for every other client. Such a
  peer is now disconnected as `slow-consumer`; the rest keep receiving.
- **Disconnect reasons are observable.** `adapter disconnected` now logs
  `reason` (`peer-close`, `pong-timeout`, `ping-failed`, `write-timeout`,
  `slow-consumer`, `replaced`, `server-shutdown`) and the connection's age. A
  read-deadline expiry used to be silent, so the most common disconnect could
  only be inferred from a 90-second interval with no log line.
- **Error semantics.** A broadcast that reaches zero clients (all gone or all
  queues full) returns `ErrNotConnected` so callers retry on the next event; a
  single client's write failure no longer propagates to the engine.
- **Connection teardown no longer runs under the registry lock.**
  `BridgeServer.Stop()` and the replacement path close connections outside the
  lock, and `addAdapter`/`removeAdapter` are idempotent.

### Tests

- bridge: idle client kept alive by the server ping, client reclaimed when it
  stops answering, application `ping` answered with `pong`, slow consumer
  dropped at queue depth, write timeout drops a stalled peer, same `client_id`
  leaves exactly one adapter and closes the old one with code 4001, broadcast
  after `Stop()` reports `ErrNotConnected` — all under `-race`.
- web: reconnect only when visible, no reconnect while hidden, probe timeout
  reconnects, periodic probing, close code 4001 stays closed, register frame
  carries protocol 2.0.0 and a stable client id.

## v1.3.31 (2026-10-21)

### Fixed

- **Web 聊天继续使用用户选定的会话**：请求显式指定有效 `session_id` 时，不再受 `reset_on_idle_mins` 影响而切换到新会话；缺少或无效 ID 回退到活动会话时，仍按原规则执行空闲重置。

## v1.3.30 (2026-10-20)

### Fixed

- **Heron 后台异步回合的结果现在会推送到会话，用户不再需要追问**。
  背景：用户发出一句提问后，Heron 把工作拆成多个 FlowTurn——前台轮只做路由（把活派给
  owner 等 team 后立即结束并回一句"已转给执行侧核实"），真正的执行与汇总发生在由
  mailbox 唤醒的后台轮里。后台轮的最终答复此前只写进引擎自己的
  flow_records / evidence.jsonl，连接器侧有三个断点叠加导致完全收不到：
  ① 空 reply 被当作 EventError，使会话被标记为需要重同步，回合结束后的后台事件
  reader 因此不会启动；② progress 被首个 flow_turn_id 钉死，同一回合内后续 turn
  的事件全部被静默丢弃（引擎侧已补齐 reply/origin 字段，本次一并消费）。
  - 空回复改为终止性 EventResult（占位文案"（本轮无回复）"），仍如实告知用户本轮无输出，
    但不再切断后台结果通道。
  - progress 去重改为按 flow_turn_id 分桶，并记录到达顺序以区分"用户正在等待的轮"与
    "后台轮"：用户轮沿用原有流式文本行为，后台轮则以无人等待的结果形式投递到会话。
  - 后台轮完成时按 origin/intermediate 判断是否该推送：链式回流（default → owner →
    other）中只有回到入口 team 的那一跳是给用户的答复，中途把活交给上级的中间产物不推送。
  - 后台 team 完成时额外给一行 "↳ <team> 完成" 的进度提示，避免用户以为卡住；该提示不写入
    会话历史。

## v1.3.29 (2026-10-20)

### Added

- **Heron AI 过程事件现在会透出到 Web/IM**：展示每轮模型文本、工具调用与结果，并保留调用关联；Heron 的 `waiting_approval` / `waiting_tool` 状态会明确提示并正常结束当前连接器回合，不再误报空回复错误。
  背景：Heron JSON-RPC 之前只返回整轮最终答复，执行中的 team/call/tool 信息不可见；等待状态因空 `reply` 被误判为模型失败。现在 adapter 将结构化 `progress` 帧映射到通用事件，兼容旧式 progress 文本；挂起状态保留 Heron session ID，后续输入可继续该会话。审批批准/拒绝交互仍未实现。

## v1.3.28 (2026-10-16)

### Added

- **主动发送支持显式指定投递平台**（`heron-connect send --platform` / `POST /send` 的 `platform` 字段）。
  背景：Web 管理端借用 `wecom:` 会话键后，该键的平台绑定被覆盖为 web，此后所有主动发送
  （进度推送、cron 提醒等）都落到 Web 而企业微信收不到，且此前 `platform` 字段完全不参与路由。
  现在三种取值：**不传**＝沿用绑定优先的旧行为；**`origin`**＝按 session key 自身前缀投递
  （`wecom:...` 一律走企微，无视绑定——Web 会话排查后把结论发回企微原会话即用此值）；
  **平台名**（`wecom`/`feishu`/...，`web` 是 `bridge` 别名）＝强制投递到指定平台。
  命中的是当前绑定时复用活跃 replyCtx，否则从 key 重建上下文；跨平台投递不再污染
  绑定会话的 sideText。

### Changed

- **`POST /send` 错误码细化 + 响应可对账**：指定的平台不存在返回 400、key 与平台不匹配
  返回 422、无活跃会话返回 404（此前一律 500 且 platform 字段被静默忽略、非法值也返回 200）。
  成功响应改为三字段 `{"status":"ok","platform":<实际投递平台>,"session_key":<请求键>}`，
  CLI send 成功输出同步带上这两个字段，便于调用方核对消息真实去向。平台侧发送失败
  （如企微 ack errcode=93006）仍返回非 200。
- **测试**：新增 7 个 `--platform` 全链路集成测试（真实 Engine + unix socket API）、
  core/api 单测；修正过期断言 `StaleEventsDrainedAfterAbnormalExit`（v1.3.27 起错误原文
  透传需 `user_visible_error` 元数据，测试事件已补上该标记）。

## v1.3.27 (2026-10-15)

### Changed

- **模型/网关报错改为原样透传给用户**，不再统一映射成固定文案。v1.3.26 中 429 会显示为
  「AI 服务暂时不可用：使用额度已耗尽」，与实际的限流不符，且其它错误（503、上下文超长、鉴权失败等）
  只会显示通用的「内部错误」。现在 codebuddy CLI 自己作为回答输出的错误文本（如
  `429 too many requests (<request-id>)`）会以「❌ 错误: <原文>」回给用户（截断到 500 字），
  任何报错都能直接看到真实原因并据此判断是否重试。
  通过新的事件元数据 `user_visible_error` 区分：只有 CLI 已经展示过的错误才透传，
  进程崩溃、协议错误等内部错误仍按原规则脱敏，避免泄露路径或令牌。

## v1.3.26 (2026-10-15)

### Fixed

- **模型限流（429）等错误导致 turn 一直挂到用户手动 `/stop`，用户收不到任何失败提示**。
  模型网关返回 `429 too many requests` 时，codebuddy CLI 把错误写成一条未完成的 assistant 消息，
  随后发出内容为空的 result。适配器原先只打 WARN 就丢弃：原本依赖进程随后退出、由退出路径补报错误，
  但常驻模式下进程不退出，引擎得不到任何结束信号。线上一个下午出现 7 次，每次都要靠 `/stop` 解开。
  现在常驻模式下空 result 会结束本轮：
  - 有错误文本（如 429）：发出 `EventError`，用户看到「AI 服务暂时不可用，请稍后再试」；
  - 本轮已输出正文、只是 result 为空：按正常完成处理；
  - 被打断轮次迟到的空 result：按计数识别为陈旧并丢弃，不会误结束新一轮。

### Changed

- 空 result 的 WARN 日志补充 `subtype`、`is_error`、`turn_seq`、`result_seq`、`incomplete_text`（截断的错误文本）、
  `emitted_text`，用于定位空结果来源。
- 占位消息间隔由包级变量改为 Engine 字段（消除测试间数据竞争）。

## v1.3.25 (2026-10-15)

### Fixed

- **turn 卡死后无限刷「⏳ 仍在处理中」，空闲超时永不触发**。占位消息定时分支缺少 `continue`，
  会落入「收到 agent 事件」的公共处理：每分钟重置一次事件空闲看门狗（默认 2h）和
  `lastEventTime`。于是 agent 无响应的 turn 永远不会超时，会话回收器也被骗过。
  线上实测一个 turn 卡了 3 小时 43 分钟。现在占位 tick 不再被当作 agent 事件。
- **codebuddy 常驻进程被外部杀死或崩溃后，turn 仍不结束**。常驻模式下进程退出只把 `alive` 置为 false，
  stderr 为空时不发任何事件，而事件通道要到 `Close()` 才关闭，引擎的 turn 循环因此无从得知进程已退出。
  现在进程意外退出时总会发出 `EventError`，引擎随即清理会话并告知用户；主动 `Close()` 不受影响。

## v1.3.24 (2026-10-13)

### Changed

- **收敛 v1.3.22 / v1.3.23 为排查企微频道问题而临时加的大量日志**。频道问题已定位并恢复正常，
  排查期的高频日志降级或删除，只保留真正有价值的静默降级告警：

  - `compat_info` 入站告警 Warn → **Debug**。频道是常态来源而非异常，无需每条都告警；字段解析保留，
    它仍是区分「频道回调」与「普通群回调」的唯一依据。
  - 每轮流式判定探针 Info → **改为仅在异常时告警**。原实现每轮无条件打一条（约 294 条/天），
    现改为「平台支持流式、但本轮未启用」这一意外情形才打 Warn，正常轮次完全静默。
  - 删除 `streamStateFor` / `buildStreamFrame` 两处 `reqID` 空值 Warn —— 与 `SendPreviewStart`
    同因同源（都在 `sendStreamFrameAndWaitAck` 链路上），保留最上游一处即可，下游重复。
  - 保留 `SendPreviewStart` 的 `reqID` 空值 Warn 与 `ensurePreview` 的失败分级 Warn：这两处对应
    真实的静默降级（整轮退化为非流式投递且无其它痕迹），是本次排查暴露的真实盲点。

  同时修正三处注释中对 `errcode 682003` 的错误归因 —— 实测证实频道回调 `has_req_id=true`，
  该错误与「回调缺少 req_id」无关，故移除相关推断，避免误导后续排查。

## v1.3.23 (2026-10-13)

### Added

- **每轮记录流式预览的判定结果，用于定位"某类会话静默退化为普通消息"**。`engine_turn.go` 里
  `streamPreviewToolHold = previewMode()=="tool_hold" && display.Mode=="stream"` 这个布尔量
  **静默决定整轮是否走流式**，判定为 false 时整轮退化为普通消息且**不留任何日志**，导致企微频道
  这类场景无从排查（群聊/单聊正常，仅频道异常）。现在每轮打一条 Info，输出全部输入与结论：
  `platform / preview_mode / display_mode / preview_enabled / preview_supported / tool_hold`。
  `preview_supported` 由 `canPreview()` 求得，用于区分「平台本身不支持流式」与「配置把它关了」。
  仅新增日志，不改变任何判定逻辑或发送行为。

## v1.3.22 (2026-10-13)

### Added

- **企微回调新增 `compat_info` 解析，可识别频道（channel）与智能助理调用来源**。此前
  `wsMsgCallbackBody` 未声明 `compat_info` 字段，企微频道消息的 `source=channel` 标识被直接丢弃，
  日志里只剩 `chat_type=group`，**无法区分频道与普通群**，导致频道相关问题无从定位。现在入站即打
  一条 Warn，携带 `source / user / chat_id / chat_type / has_req_id`，其中 `has_req_id` 直接回答
  「频道回调是否携带 req_id」这个关键问题。

### Fixed

- **频道/群聊下流式回复不可用导致的静默降级不再无痕**。企微消息回复走 `aibot_respond_msg`（需透传
  回调头部 `req_id`）；当 `req_id` 为空时会降级到 `aibot_send_msg` 主动推送，而该通道在群/频道场景
  要求机器人被 @ 提及，否则被服务端以 `errcode 682003 "bot not mentioned"` 拒绝——表现为**能收到
  消息但无法回复**。此前这条降级路径的日志全在 `Debug` 级别，线上无任何痕迹。现改进可观测性：
  ① 企微侧三处 `reqID` 空值检查（`SendPreviewStart`、`streamStateFor`、`buildStreamFrame`）提级为
  `Warn` 并附带 `user / chat_id / chat_type`；② 引擎侧 `streamPreview.ensurePreview` 对真实启动
  失败提级为 `Warn`（带平台名），`ErrNotSupported`（平台本就不支持预览）仍保持 `Debug` 以免刷屏。
  本次仅改日志与入站字段解析，不改变任何发送行为。

## v1.3.21 (2026-10-13)

### Removed

- **删除 `instant_reply` 特性（收到消息立即回「⏳ 处理中...」）**。该特性与既有的流式预览占位、
  工具进度（tool_hold 模式首个工具调用即建立占位）、reassurance 三条通路**高度重复**，且它走的是
  一条**生来无法被覆盖**的通路：`e.send` → 企微 `aibot_send_msg` 独立 markdown 消息，既无 stream_id
  也无句柄；而企微**不支持删除/撤回消息**（只有 `aibot_send_msg` 与 `stream` 两类指令，覆盖能力仅限
  stream 流消息）。因此这条"处理中"在请求完成后永久残留在聊天里 —— 就是用户看到的「处理中…」与
  「正在处理您的请求…」两条并列、前者永不消失的现象。删除后，用户反馈完全由流式预览承担：企微
  `tool_hold` 模式下首个工具调用（或首段文本）建立一条可更新占位，最终答复到达时**就地覆盖**；
  长静默（1 分钟无 Agent 事件）由 reassurance 更新同一条。存量配置里的 `[instant_reply]` 节会被
  **静默忽略**（BurntSushi/toml 不校验未知键），可直接删除。`MsgStarting`（「⏳ 处理中...」）文案
  保留 —— 工具进度占位仍在用。
  - 移除：配置项 `[instant_reply]`（`config/config.go`）、`core.InstantReplyCfg` 与引擎字段
    `instantReply`、`SetInstantReply` 方法、首轮与排队轮两处发送逻辑（`core/engine_turn.go`）、
    `config.example.toml` 示例节，以及 6 个相关测试与各 skill 文档提及。

### Fixed

- **IM 的「处理中」提示不再残留，且不会再出现两条并列的状态消息**。配合上述删除，另修两处：
  ① `streamPreview.ensurePreview` / `reassure` 改为返回 `bool`，让调用方在平台不支持预览
  （无 `MessageUpdater`）时能回退到直接发送，而不是静默失败；② `streamPreview.finish("")`
  —— 整轮无真实文本输出（agent 只调工具或静默）时不再什么都不做，而是在可删除的平台
  （`PreviewCleaner`）上**删掉占位**，避免"安抚的过程"持久留在会话里。

## v1.3.20 (2026-10-13)

### Added

- **Web 文件预览工具栏左侧显示当前文件名**。文件浏览器抽屉打开某个文件后，内容区顶部那行工具栏（原先只有可预览文件才出现的「效果 / 源码」切换与刷新按钮，左侧留白）现在在**左侧**显示当前文件的名称，超长省略并可悬停查看全名。此前查看文件内容时无法确认当前看的是哪个文件，只能回到顶部面包屑反推。工具栏由 `justify-end` 改为 `justify-between`，右侧原有按钮组包进 `shrink-0` 容器，避免被长文件名挤压。

## v1.3.19 (2026-10-12)

### Fixed

- **`/sessions` 页面的会话排序与卡片预览都不符预期**。① 排序键原先用 `updated_at`，而它的唯一写入点是 `Session.unlock(true)`（`core/session.go`），在**整个回合结束**（assistant 回复 + 所有工具调用跑完）时才打戳 —— 于是一个跑了两分钟的长回合会让会话看起来"刚有新消息"，实际用户早已不再发言。现列表新增 `last_user_at`（该会话**用户**最近一条消息的时间戳，`management/mgmt_server.go` 从 history 反向取；无用户消息时回退 `updated_at`，保证键非零），`sortSessions`（`web/src/api/sessions.ts`）改用它与 `updated_at`/`created_at` 逐级回退排序；置顶优先不变。② 卡片预览行原先显示**最后一条**消息，而那条常是 assistant 回复或工具输出，读起来不像"这个会话在聊什么"。现新增 `first_user_message` 字段（该会话**第一条**用户消息，截断 200 字），预览行改为 `match_snippet`（搜索命中）→ `first_user_message` → 空态，图标固定为用户。搜索命中片段的展示逻辑不变。新增回归测试：后端 `TestMgmt_SessionList_FirstUserMessage` / `NoUserMessage` / `LastUserAtTracksUserMessage`（含"`last_user_at` 不得等于 `updated_at`"的防回归断言），前端 `web/src/api/sessions.test.ts` 6 例（置顶优先、按 `last_user_at` 倒序、`last_user_at` 存在时忽略 `updated_at`、逐级回退、不改动入参）。
- **Web 点击 `/model` 每次都要等约 3 秒才弹出卡片**。`renderModelCard`（`core/engine_cards.go`）用 `3s` 超时同步调用 `AvailableModels`，而 CodeBuddy 的实现是**每次** spawn 一个 `codebuddy --acp` 子进程做完整 ACP 握手来发现模型列表（`agent/codebuddy/probe.go`，自带 15s 上限）。冷启动 node + 握手通常 >3s，于是 3s 被完整耗尽，卡片才返回 —— 日志中每次 `/model` 到 `handled` 都稳定在 3.02~3.03s 可复现。同时超时会让探测返回空、模型列表退化成内置 fallback（列表不准）。现给探测结果加 **1 天内存缓存**（`codebuddyModelsCacheTTL`，模型列表随账号登录态变化且变动极少），命中即秒回；**只缓存原始探测结果**，`models.json` 覆盖与 `availableModels` allow-list 每次重新应用，改了配置无需等 TTL 过期。探测失败**不写缓存**，只进入 30s 冷却（`codebuddyModelsFailCooldown`），避免一次抖动把 fallback 钉死一整天、也避免 CLI 不可用时每次点击都各等数秒。另将 `renderModelCard` 的首次探测超时由 `3s` 提至 `10s`，与 `cmdModel` / `handleModelCardAction` 两处调用一致。新增回归测试 4 个（缓存命中不重复探测、TTL 过期重探、失败不入缓存、缓存路径仍应用 `models.json`）。
- **所有访问本机实例的 CLI 子命令统一加上请求超时（`heron-connect send` 实测有进程存活 3 天）**。`send` / `share` / `cron` / `relay` 的 HTTP client 原先**都没有 `Timeout`、也不带 context 超时**，只 `client.Post` / `client.Get` 一把梭。一旦服务端迟迟不返回（例如平台发送阻塞在一个已死的 socket 上），该 CLI 进程就无限期阻塞 —— 而 `send` 通常由 agent 在回合内调用，于是**整个回合被拖住不结束**，实测有进程存活 3 天。现抽出共享的 `newUnixHTTPClient()`（`cmd/heron-connect/unixhttp.go`，`Timeout = 30s`），5 处 client 构造全部改走它；`send` 另加 `http.NewRequestWithContext` 双保险。30s 对本地 socket 足够宽松（正常毫秒级），又低于企微自身 30s 的 HTTP 预算。新增回归测试：`TestNewUnixHTTPClient_HasTimeout`（断言超时存在）、`TestCLISubcommandClients_HaveTimeout`（覆盖 send/share 构造路径）、`TestUnixHTTPClient_GivesUpOnHungServer`（对"只接受连接、永不响应"的 unix socket 验证客户端会放弃；已验证移除 Timeout 时前两者失败、后者挂死）。

### Changed

- **`skills/heron-connect-config` 同步至 v1.3.18 的能力面**。该 skill 内容此前停在 v1.1.36，与代码跨约 40 个版本，现补齐：文件分享（免登录只读链接及其安全边界）、引擎统计采集（metrics JSONL 路径/字段/聚合/消费方）、codebuddy `mode = "bypassPermissions"` 必须显式声明（headless 不读 `.codebuddy/settings.json`）、`interruptible`（忙时打断语义）、`work_dir` 相对路径按 config 目录锚定（v1.3.15 起，修正旧的「相对 cwd/必须绝对路径」描述）、聊天命令表与源码 `builtinCommands` 对齐（`/ps` 是 P.S. 追加输入而非进程列表；特权命令收紧为 shell/show/dir/restart/upgrade/web/diff 共 7 个；补 `/doctor`、`/delete` 批量语法）。
- **`gotchas.md` 扩写为完整「故障排查手册」**（66 → 231 行）。新增：第一步先确认部署版本（含后台脚本走 PATH 取全局二进制、导致「改了没用」的坑）；日志读法与关键关键字速查表；分场景 playbook——消息无回复（按断点定位）、**连续发消息后会话卡死**（现象/根因/为何 `/cancel`、`/stop` 救不回/只能 `/new` 或重启）、权限一直弹（mode 归一 + 版本 + `work_dir` 漂移三条支线）、Web 显示异常对照表、平台断连重连与代理变量坑。
- **skill 副本复制到使用方项目的 skill 目录**，使其会话可直接加载。源头仍在 `skills/`，后续更新需手动同步两份。

## v1.3.18 (2026-10-12)

### Fixed

- **Web 端 subagent 执行完毕后"只剩结果"，过程与工具记录消失**。后端进度卡片对 Web 走 row-merge：subagent 的 `Agent` 调用行在其完成后会被自己的 tool_result **原地替换**。前端 `buildUnits` 只把 `tool_use` 的 id 认作可嵌套的父行，于是父行变成 tool_result 后，所有子工具（Read/Bash/...）全部脱离嵌套掉回顶层，`↳ N` 子工具计数徽章随之消失——用户看到的就是「agent 内部执行时能看到有多少个工具，一执行完就只剩结果」。现在 `tool_use` 与 `tool_result` 的 id 都可作为父行，开始 / 过程 / 结果全程保留。

### Added

- **Web 端 Agent 行现在显示 subagent 名字**（如 `Agent · Explore`）。此前 codebuddy 适配器的 `extractToolPreview` 从不解析 `Agent` 工具的 input，Agent 行只有一个光秃秃的 `Agent`。现在从 input 的 `subagent_type` 提取（缺失时回退 `description` 首段，截断 40 字），并新增 `ProgressCardEntry.subagent` 字段透传到前端；row-merge 时该标签也会随行保留，不会在 subagent 完成的一刻丢失。

## v1.3.17 (2026-10-12)

### Fixed

- **连续发消息时，被打断的会话会彻底卡死、后续消息永不处理**。企微/Web 在执行中再发一条消息会打断当前轮并把它排进队列（`interruptible`），但打断后队列里的消息从未真正跑起来：`drainPendingMessages` 消费排队消息时**没有铸造新回合 epoch**，排队回合因此继承了被打断那一轮的 epoch。被打断的回合仍在异步吐事件（携带旧 epoch），新回合的 `EventResult` 反而会被 epoch 校验当成"旧回合的陈旧事件"丢弃，事件循环于是永远等一个不会到来的结果 —— 表现为「第二条消息发出后没有任何返回，之后整个会话再也不能接新消息」。现在排队回合在 `Send` 前铸造并下发新 epoch，与主回合路径一致。
- **打断路径缺少孤儿队列兜底，队列消息可能永久滞留**。普通排队分支在入队后会重试 `TryLock`、必要时自行启动 drain 协程；打断分支（front-insert 入队后直接 `return`）漏了这一步，若被打断回合的 drain 循环恰好已观察到空队列并退出，新插入的消息就再没人消费。现在打断分支复用同一兜底逻辑。

### Changed

- **heron-connect 不再自造"⏸️ (已中断)"和"📬 消息已收到，将在当前任务完成后处理。"两条提示**，打断与排队一律静默，由 agent CLI 自己产出内容。此前一条打断消息会同时收到两条引擎回复（打断提示 + 入队提示），语义重叠且会与 CLI 的输出重复。移除的 `turn_interrupted` / `message_queued` 国际化词条一并删除（队列已满的提示保留）。

## v1.3.16 (2026-10-12)

### Fixed

- **codebuddy 的 `mode = "bypassPermissions"` 一直静默失效**。`normalizeMode` 对输入做了 `ToLower`，但 switch 的 case 写的是驼峰 `"bypassPermissions"` —— 小写化之后永远不可能等于驼峰串，这个分支形同虚设。任何按 CLI 词汇写 `mode = "bypassPermissions"` 的配置都会掉进 `default`，导致 codebuddy 以 `default` 权限模式启动、每个工具调用都要人工确认。现在 `bypassPermissions` 及其小写形式都能正确归一。
- **codebuddy 的权限模式对外名称统一为 `bypassPermissions`**。原先 `PermissionModes()` 只暴露 `yolo` 这个内部叫法，与 CodeBuddy CLI 自身的词汇（以及 `config.example.toml` 的文档）不一致，用户按文档写 `bypassPermissions` 反而落空。现在对外 Key 为 `bypassPermissions`（显示名仍为 YOLO，与 claudecode 适配器对齐），`yolo`/`bypass`/`dangerously-skip-permissions` 继续作为等价别名被接受。

### Changed

- **`config.example.toml` 的 codebuddy `mode` 文档**改为推荐 `bypassPermissions`，并写明三点：headless（`-p --input-format stream-json`）路径**必须**显式声明 mode，因为 CLI 的会话初始权限模式只从 argv 取、**不会**回落读 `.codebuddy/settings.json` 的 `permissions.defaultMode`（该字段只对交互式 TUI 生效）；`yolo` 是等价别名；此设置不影响 `settings.json` 的 `permissions.deny`（deny 优先级最高）。

## v1.3.15 (2026-10-12)

### Fixed

- **相对 `work_dir` 会随启动目录漂移，导致 agent 跑错目录、项目设置丢失**。`work_dir` 写成相对路径（如 `work_dir = "../.."`）时，配置加载阶段从不把它归一化为绝对路径，而是一直以字符串形式透传到 `exec.Cmd.Dir`，由操作系统在启动 agent 时按**当前进程 cwd** 解析。于是一条"相对 config.toml 上两级"的配置，含义变成了"相对启动进程 cwd 上两级"：
  - 常驻 daemon（launchd/systemd 的 `WorkingDirectory` 恰好等于 config 目录）下看起来正常；
  - 换成其它 cwd 启动时（前台手动跑、重启、别处调用），`"../.."` 会漂到祖辈目录，agent 在错误目录里工作，`.codebuddy/settings.json` 之类的项目级配置读不到，`permissionMode` 从 `bypassPermissions` 回退为 `default`，非交互模式下审批被拒。
  现在 `config.Load()` 会把所有相对的 `projects[].agent.options.work_dir` 按 **config.toml 所在目录** 锚定为绝对路径，语义固定为「相对配置文件的目录」，与启动 cwd 无关。绝对路径原样保留；命中存量相对路径时会打一条 warn 提示建议改用绝对路径。顺带修正了 `dashboard.insights_path` / `html_path` / `reports_dir` 这些"相对于 work_dir"的配置项——它们的基准也随之稳定。

## v1.3.14 (2026-10-09)

### Changed

- **Web 聊天执行中也可以直接发送消息，不再只能点停止**。此前执行中发送键被替换成红色停止键，回车也被拦截，所以后端早已具备的「会话忙时发新消息 → 打断当前轮并优先处理」（`interruptible`，codebuddy 恒开，其他 agent 需配置）在 Web 上用不到，只有 IM 平台能这样用。现在：
  - 执行中输入框为空时只显示停止键；有内容时停止键旁出现发送键，回车同样可发。
  - 发送键悬停提示区分两种后端语义：支持打断的 agent 提示「发送并打断当前回复」，不支持的提示「发送（排队，待本轮结束后处理）」。不支持打断的 agent 发送后只会排队，要打断仍需先点停止。
  - 是否打断由后端原子完成，前端不再拼 `/stop` + 新消息，避免两条消息之间的竞态。

### Fixed

- **执行中发送消息会把正在流式输出的回答覆盖掉**。排队提示（「消息已收到」「队列已满」「上一个请求仍在处理」）和被打断轮次的「(已中断)」标记，原先与最终回答走同一个 `reply` 帧；Web 把任何 `reply` 都当作本轮最终回答，于是半截回答被提示覆盖，且「执行中」状态被提前结束。放开发送后这会必然触发。
  现在新增可选接口 `NoticeSender`：Web bridge 实现它，提示帧带 `notice: true`，前端只把它追加为独立一行，不动流式回答和执行中状态。其他平台未实现该接口，仍按普通 `Reply` 收到，行为不变。

## v1.3.13 (2026-10-09)

### Fixed

- **Web 聊天里子 Agent 的工具调用不再和 Agent 平级展示**。此前 `Agent` 工具调起子 agent 后，子 agent 内部的 Read/Bash 等调用与 `Agent` 本身排在同一层，无法分辨哪些工具属于哪个子 agent；多个并行子 agent 时更是全部混在一起。根因：CodeBuddy 的 stream-json 协议在子 agent 产生的 `assistant`/`user` 帧上带 `parent_tool_use_id`（指向父 Agent 的 tool_use id），codebuddy 适配器没有解析，ACP 适配器也只保留了 `IsSubagent` 布尔值、丢掉了父子关系。
  现在适配器把父 id 传到事件（`Event.ParentToolID`）和进度卡条目（`parent_id`），Web 按 `parent_id` 把子活动嵌套到对应 Agent 行下：每个子 agent 各自独立，行上显示 `↳ N` 徽标，展开后缩进列出其内部工具；Agent、工具各自的 `×N` 次数分别按层统计，顶部总调用数含嵌套层。支持多层嵌套；父 Agent 条目缺失时子条目回退到顶层，不会丢。
- **嵌套层展开状态互相串扰**。展开状态共用一个集合，key 由工具名+输入+结果拼成；两个并行子 agent 各有一次相同的 `Read /x` 时 key 相同，点一个另一个也会展开。现在每层 key 带父调用 id 命名空间，整棵树内唯一。

### Changed

- 结构化进度卡的条目上限（`progress_max_entries`）改为只统计顶层条目：子 agent 活动不占上限，不会把自己的父 Agent 行挤掉；顶层条目被淘汰时其嵌套子条目一并淘汰（含之后才到达的）。Web 默认不限条数，此改动主要影响声明了上限的其他结构化 payload 适配器；降级成纯文本的平台行为不变。

## v1.3.12 (2026-10-09)

### Added

- **Web 会话列表的搜索框现在能搜到消息内容，不只是会话名称**。此前搜索框只匹配会话标题、用户/群名和**最后一条**消息（且只取前 200 字），所以一条几轮前聊过的内容、或者不是最新一条的消息，怎么搜都搜不到——明明记得聊过，就是在列表里翻不出来。现在搜索会扫描会话的**完整历史消息**：输入关键词后，凡是历史里任何一条消息命中该词的会话都会被列出来。

  命中历史内容时，卡片上的预览行会换成**命中处的上下文片段**（前后各 40 字，两端带省略号），并把命中的关键词高亮标黄——否则预览行仍显示的是与关键词无关的最新消息，会让人看不懂"为什么这条会被搜出来"。命中会话名称/用户名的结果沿用原来的预览展示，关键词同样高亮。

  实现上，搜索词经 250ms 防抖后作为查询参数交给后端在服务端过滤；**空搜索词走原路径**，不扫描历史，因此列表的 5 秒轮询不受影响。输入时的一次性搜索也只在有词时才做全量历史扫描。

## v1.3.11 (2026-10-08)

### Fixed

- **每个会话各自记住自己的文件浏览位置，不再互相顶掉**。此前「项目文件」抽屉记住的目录和文件是按**项目**存的：在 A 会话打开 a 文件、再到 B 会话打开 b 文件，切回 A 会话时它已经被顶到 b 文件了——同一个项目下所有会话共用一个位置，来回切换永远是最后打开的那个。现在位置按**会话**分别记录，A 会话回到 A 会话的文件，B 会话回到 B 会话的文件。

  顺带修掉了与之相关的一个隐患：切换会话时抽屉虽然换了会话，但内容仍停在上一个会话的目录——因为抽屉组件一直挂在页面上，只认初次打开时读到的位置。现在切换会话会重建抽屉，各自从自己的记录恢复。

  注意：升级后每个会话第一次打开抽屉会从项目根目录开始（旧的共享记忆不再沿用，否则所有会话又会一起跳到同一个文件）。用过几次之后各会话就各自记住了。

## v1.3.10 (2026-10-08)

### Fixed

- **Web 对话里助手提到的本地文件路径终于变成可点击的链接了**。此前这项能力在 Web 上基本从未生效：引擎会在回复发出前把消息里的本地路径改写成指向内置文件服务的链接，但它需要一个"本次对话的工作目录"才能判断这个路径到底指向哪个真实文件——而**普通对话消息（包括 Web）从来不带这个参数**（只有多工作区路由和定时任务会带），于是每一次判断都以"找不到"告终，路径原样输出成灰色的行内代码，只能靠肉眼去文件树里翻。现在 Web 平台在缺少该参数时会回退到 Agent 当前的工作目录——它正是内置文件服务对外提供的同一个根目录，因此解析出来的链接一定指向真实文件。

  回退只作用于 Web：其他平台（企微、飞书等）的路径标记原本就不依赖这个参数，若一并回退会让它们的消息凭空多出 📄/📁 标记，属于行为突变，故保持原样。路径仍然是**存在才链接**（会检查文件是否真的在工作目录内），不存在的文件不会被误变成链接。

### Changed

- **点击文件链接改为打开右侧「项目文件」抽屉并定位到该文件**，而不是原来的独立单文件预览面板。预览面板只能看到文件本身，看完即关；抽屉则保留目录上下文：顶部面包屑显示它所在的目录层级，左右箭头可在同级文件间切换，底部还保留下载、分享免登录链接、把路径插入输入框等操作。抽屉依然会记住上次浏览的位置——只有从消息里点击文件时才跳转，用顶部文件夹按钮打开时仍回到记忆位置。

## v1.3.9 (2026-10-08)

### Fixed

- **Web 端「执行中」状态在回答结束后不再永久卡住**。此前在 Web 对话里发一条消息，助手回复已经完整到达并显示出来了，但界面上的「执行中」指示（以及停止按钮的忙碌态）一直不熄灭，只有再发下一条消息才会碰巧解除。根因是运行状态的判定口径有误：每轮回答正常结束后，引擎都会启动一个**后台事件读取协程**（用于接收 Agent 主动产出的事件，如后台任务完成通知），这个协程在空闲时会一直挂着等待——而「是否正在运行」的判定把它「协程存在」当成了「有任务在跑」。于是每轮结束后的整个空闲期里，管理接口都报告该会话 `running=true`，Web 端每 5 秒轮询一次永远拿到「运行中」，界面就此锁死。现在改为只有后台协程**确实在转发** Agent 事件时才计为运行中（首个事件到本轮结束之间的窗口），空闲挂起不再计。真正的后台任务产出（如后台任务完成通知）仍会正确点亮指示。

  修复后 Web 端在回答结束后能在一个轮询周期内回到可发送状态。注意这与 v1.3.7 修的是两个不同问题：v1.3.7 修的是协程**异常自行退出**时未清理运行标记的泄漏；本次修的是协程**正常空闲存在**也被误判为运行中的语义错误——后者每轮都会复现。

## v1.3.8 (2026-10-08)

### Fixed

- **Web 端断连重连后不再「丢失」断线期间的助手回复**。Web 端的实时消息走 WebSocket 推送，若一次回答尚未推送完就断线（关页面、切网络），这条回答的实时帧就永远收不到了——虽然它其实已完整写入会话记录，但界面不会自动回补，用户只能靠手动刷新或切走再切回才看得到。现在浏览器重连成功的那一刻，会自动重新拉取当前会话的记录并合并进聊天流（合并逻辑本身幂等，不会与已有的实时内容重复）。首次加载不受影响，不会多发请求。

- **企微长回答不再中途「卡住不动」**。企业微信的流式消息有 10 分钟硬性有效期（服务端返回 `stream message update expired`），超过后任何更新都会被拒绝，于是超过 10 分钟的长任务回答，流式预览会中途冻结、后续内容看不到了（生产日志里有 74 个超过 10 分钟的回答）。现在企微平台会在流即将过期前（7 分钟）主动把当前消息收尾，并以新消息继续承载后续内容——对用户表现为「上一段完成、下一段接着来」，长回答全程可见。收尾失败时仍按原有兜底路径把完整内容以普通消息补发，不会丢内容。

- **Web 断连期间不再误报「该平台不支持此操作」，也不再让进度卡片整轮失效**。此前 Web 端一旦断连，进度更新会报出一条误导性的 `operation not supported by this platform`（实际是「当前没有已连接客户端」，与「平台不支持」是两回事），并且这条误判会让进度卡片在**本轮剩余时间里彻底放弃原地更新**，即使客户端随后重连也不再恢复。现在「无连接」与「不支持」被区分为两种错误：无连接只会跳过本次更新、等下一个事件自动重试（重连即恢复），只有平台确实不支持时才降级。

- **日志噪声收敛**：此前每条新消息都可能刷一条 `found dead agent session on new message, cleaning up defensively` 警告（生产日志 21 天出现 157 次），其中绝大多数是「会话占位状态在预期内的重建」，并非真正的进程泄漏。现在只有确实存在一个已死但未清理的子进程时才告警，预期重建路径降为调试级别。

## v1.3.7 (2026-10-08)

### Fixed

- **Web 端发送消息后不再永远卡在「执行中」**。此前在 Web 对话里发一条消息，助手回复其实已经完整到达并写入了会话记录，但界面上的「执行中」状态一直不消失、红点停止按钮也一直亮着，除非手动刷新页面。根因是一个后台事件读取协程的所有权未清理：每次前台轮次正常结束（日志已打印 `turn complete`）后，引擎会启动一个后台协程去消费 Agent 主动产出的事件（如后台任务完成通知），而协程在**自行退出**时——即 Agent 进程退出导致事件通道关闭、或收到一条错误事件——只清理了自己的取消函数与完成信号，**没有把代表「本会话正在运行」的两个字段置空**。只有「被下一轮主动叫停」的退出路径才会清这两个字段，于是自行退出就成了一次静默泄漏。而 Web 端的运行态取自管理 API 的 `running` 字段，其定义正是「这两个字段任一非空」，泄漏之后该字段恒为真，前端每 5 秒轮询一次永远拿到「仍在运行」，界面就此锁死。典型的触发场景是 Agent 进程反复退出重建（日志里表现为每一轮都 `session spawned is_resume=true`），进程一死后台协程就跟着自行退出。现在协程退出时会主动清空这两个字段，并且只在「所有权仍属于自己」时才清，不会误清已经接替它的新协程。

  修复后 Web 端在轮次结束后能在一个轮询周期内正确回到可发送状态；IM 平台不受此问题影响（它们不读取该运行态字段，且「正在输入」指示由轮次自身的收尾逻辑关闭）。

## v1.3.6 (2026-09-24)

### Fixed

- **Web 端代码块复制恢复可用**。此前代码块右上角的复制按钮「点了没反应」——按钮正常显示、点击也有成功反馈，但剪贴板里是空的。根因是取待复制文本时写死了一个假设：`<code>` 元素的子节点必须是「裸字符串」。而代码块一旦被高亮（`rehype-highlight` 上色），子节点就变成了 `<span class="hljs-*">` 与文本片段交织的**数组**，判据不成立 → 待复制文本落到空串 → 复制了个寂寞。因此这个 bug 与语言无关，只要代码块被成功高亮就会触发（sql、js、python、bash、json、go 等皆然），只有未被高亮的块（无语言标注或语言不被识别）才侥幸正常。现在改为递归遍历子节点树拼接文本，可完整还原带换行的原始源码。同一处还修掉了语言标签显示错误：标签原样输出了整个 class 串（显示成 `HLJS LANGUAGE-SQL`），现改为从 class 中提取语言名，正确显示 `SQL`。

## v1.3.5 (2026-09-24)

### Added

- **codebuddy 支持发送图片（视觉能力打通）**。此前在 Web 端上传图片后再问「查看图片」，模型会回答找不到图片——图片实际上被适配器静默丢弃了，只有文件附件会落盘并在 prompt 里附上路径，图片则只写了一条 `images not supported, ignoring` 的日志。现在 codebuddy 走与 Claude Code 相同的多模态通道：把图片以 base64 塞进 `message.content` 内容块数组，并把该轮提问作为文本块一同发送。图片与当轮提示词必须组装在**同一条** stdin 帧内——CLI 会把同时灌入的多条用户帧当作各自独立的新会话，拆帧发送会导致追问时落在没有图片历史的会话里，模型同样答找不到图片。content 字段无图片时仍为纯字符串，文本链路行为完全不变；per-turn spawn 模式（走命令行参数、无内容块通道）会在 prompt 里明确告知「有 N 张图但本通道无法传递」，不再静默丢弃。

### Fixed

- **Web 端首次打开会话窗口不再停在半路，一定滚到最新消息**。此前打开会话（含刷新页面、从列表切进某个会话）时视图停在历史中段，要手动下滑或发一条消息才会到底。三个原因叠在一起：
  - **自动滚动效果压根没触发**。它靠 `消息数:末条长度:是否流式` 这个签名变化来驱动，而 `seedHistory` 合并历史时刻意保持 slice 引用不变（历史位置相同时不产生新对象），签名不变 → 效果不执行。
  - **滚动跑在内容撑高之前**。即使触发了，`requestAnimationFrame` 回调执行时 DOM 里还只是首屏高度：历史图片先用 120×80 的占位方块渲染，等进入视口后才去拉取并换成最大 220px 的真图；代码高亮、字体加载同理。结果滚到的是「占位高度版本的底部」。
  - **贴底状态被布局抖动误关**。内容异步撑高会触发 scroll 事件，此时 `scrollTop` 还在原位而 `scrollHeight` 已变大，距离判定直接超过阈值，被当成「用户主动上滑」把贴底关掉，之后所有自动滚动全部失效。

  现在改成三层防护：消息列表变化时滚动（原有逻辑）、用 `ResizeObserver` 观察内容高度变化时补滚（覆盖图片/高亮/字体的异步撑高）、并用程序滚动标志位把自己触发的 scroll 事件与用户主动滚动区分开。切换到新会话时会无条件重挂贴底状态——这是用户显式的「给我看这个会话」操作。用户主动上滑读历史仍然不会被拽回底部；点「跳到最新」或发送消息后恢复跟随。

## v1.3.3 (2026-09-21)

### Fixed

- **后台任务完成后不再「有去无回」**。让 Agent 把命令放到后台执行（CodeBuddy / Claude Code 的 `run_in_background`，以及后台子 Agent、Workflow）时，此前任务跑完后用户永远收不到任何回音——Agent 只回了「已启动」，然后就没了下文。根因是 **CLI 事件协议里的整个 `system/task_*` 事件族被适配器丢弃**：CodeBuddy 适配器只认 `system` 下的 `init` 子类型，其余落进默认分支打条 debug 日志扔掉；Claude Code 适配器更隐蔽，它只读 `system` 里的 `session_id`，压根不看 `subtype`。而这条通知链路其实早就就绪（引擎的 unsolicited reader 正是为「轮次之外的事件」准备的），断点全在上游适配器。现在两个适配器都会解析 `task_started` / `task_progress` / `task_updated` / `task_notification`，并在任务到达终态时把完成消息推送到平台。

  实现细节上处理了三个容易踩的坑：
  - **`task_notification` 不是唯一的终态信号**。CLI 明确说明终态有时**只**发 `task_updated` 不发 `task_notification`，因此二者都按终态处理，并按 `task_id` 去重，避免同一次完成推两条消息。
  - **终态不能在前台轮次进行中就推送**。引擎把 `EventResult` 当作「本轮结束」的信号（要收尾卡片、写历史、触发自动标题），若一个很快的任务在轮次内完成就推送，会把用户正在等的回复截断。判断依据是「启动该任务的那个轮次是否已结束」，而不是「当前是否有轮次在跑」——因此一个跑了很久、期间用户又问了几轮的任务，完成时依然会如实汇报，不会被后来的轮次压住。
  - **CLI 下发的任务描述属不可信文本**，可能含用户输入或子任务输出片段，且可能带换行。发往平台前统一折叠空白并截断，避免伪造消息行或撑爆平台长度限制。

  顺带修正了 Claude Code 适配器的一个小毛病：它此前会给**每个**带 `session_id` 的 `system` 事件发一条空的文本事件，而任务事件族恰好都带 `session_id`，于是会在回复里混入空片段。

## v1.3.2 (2026-09-21)

### Fixed

- **Web 端「发送/中断」按钮不再与真实运行状态脱节**。此前按钮只看浏览器当前的 WebSocket 流事件，不看后端状态，导致两个方向的错误：
  - **刷新页面后按钮变成「发送」，但会话其实还在跑**（`interruptible = false` 时最容易察觉）。刷新会清空浏览器侧的全部流事件，而历史记录里没有正在进行中的那一轮，于是前端认定空闲，用户可以在 Agent 正回答时又发一条。
  - **本轮结束后按钮仍是红色**（`interruptible = true` 时），因为结束事件丢失或本轮被打断，本地状态停在"运行中"。
  现在以管理接口的 `session.running` 为准，与本地流状态取**或**：刷新、丢帧、后台轮次结束、别的客户端停止轮次，都能被纠正。两条数据流各自维护互不覆盖——WebSocket 负责即时响应（<100ms），REST 轮询负责兜底。
- **区分「可打断」与「会排队」两种忙碌状态**。会话列表与详情接口新增 `interruptible` 字段（Agent 配置层面的能力，不是当前会话状态），Web 端据此显示不同的按钮提示：`interruptible = true` 时提示新消息会打断本轮，`false` 时提示新消息将排队。两种情况下按钮都可点击——排队的是新消息，`/stop` 永远应该能取消一个长任务。

### Changed

- **`interruptible` 配置现在会传递给多工作区（multi-workspace）模式的子 Agent**。此前该选项只作用于项目级 Agent，按工作区惰性创建的 Agent 会静默退回"排队"行为。
- **断线时的状态清理不再清除后端忙碌标志**。连接断开后本地流状态确实应当结算（终帧不可能再到达），但后端标志来自 REST，清掉它会让一个仍在运行的会话显示成空闲。

## v1.3.1 (2026-09-21)

### Added

- **新增 `heron-connect share` 命令，可在命令行管理分享链接**。此前分享只能在 Web 界面点按钮；现在终端里也能用：
  - `heron-connect share <project> <path>` —— 生成链接并打印（可直接接管道，如 `| pbcopy`）
  - `heron-connect share list [project]` —— 列出所有分享
  - `heron-connect share revoke <token|url>` —— 立即失效，**接受完整链接**（带尾斜杠、带 `?download=1` 也能正确识别，因为用户手上拿到的就是链接）
  - 命令通过本地 Unix socket 与运行中的实例通信，和 `send`/`relay` 一致；实例没在跑会明确报错而不是静默写入文件。
- **分享改为幂等：同一个文件重复分享会返回同一条链接，不再生成新 token**（Web 界面同样生效）。此前每次调用都会新建链接，导致同一文件出现多条互不相干的链接——撤销其中一条时另一条仍然有效，看起来像撤销失效。接口现在还会返回 `reused` 标志，调用方可以区分"刚刚分享"和"之前已分享"。

### Changed

- **分享的业务逻辑收敛为一份实现**（`ManagementServer.CreateShare/ListShares/RevokeShare`），Web 界面与 CLI 共用。此前只有 HTTP 端点内部一份逻辑，若为 CLI 另写一份，路径校验（尤其是**路径穿越防护**）就有了分叉的风险——两处略有差异的校验正是越权漏洞的常见来源。现在 CLI 通过 socket 委托到同一实现。

### Fixed

- **修正 CLI 对分享链接的解析**：`share revoke` 接受带尾斜杠的链接（浏览器和聊天工具常会自动补上），此前会因 token 多出一个 `/` 而匹配失败、报 "share not found"。

## v1.3.0 (2026-09-21)

### Added

- **分享链接现在会渲染 markdown，而不是让收件人看到源码**。v1.2.0 的文件分享能用了，但 `.md` 文件是以 `text/markdown` 原样返回的——浏览器不渲染 markdown，于是收件人看到的是带 `#`、`**`、`|` 的**原始源码**。现在用浏览器打开分享链接会得到一个**阅读页**：标题、表格、代码块都按 Web 端同一套样式渲染（复用 `react-markdown` + GFM + 代码高亮），顶部仅有文件名与「Download」按钮。
  - **URL 完全没变，已发出的分享链接全部继续有效**。服务端按 `Accept` 头区分：浏览器导航（`Accept: text/html`）得到阅读页；`curl`、`wget`、下载管理器、以及阅读页自身的取数请求一律仍拿到**原始文件字节**。这条兼容性有专门的回归测试盯着——并且验证过：把分流改成「永远返回 HTML」时该测试会失败。
  - **`?download=1` 依然强制下载**，且优先于 `Accept`；新增 `?raw=1` 作为阅读页自己的取数通道。
  - **能预览的就预览**：markdown 走渲染；其他文本（`.txt`/`.json`/`.log` 等）等宽展示；图片 / PDF / 音频 / 视频直接预览；`.html` 走**沙箱 iframe**（允许脚本但不给 `allow-same-origin`，与站内预览同一套沙箱姿态，图表等内联 JS 可运行但无法触达本站存储与接口）；其余二进制只给下载按钮。
  - **阅读页是独立入口，不加载管理端**：新增 Vite 第二入口 `share.html`，并拆出 `vendor`/`markdown` 独立 chunk。收件人是匿名的，所以这个页面**不含**路由、auth store、WebSocket 与 `cc_token`——已验证其全部依赖 chunk 中这些标识均为 0，且 SPA 业务 chunk 未被引用。分享链接因此不会把收件人踢到登录页，也不必为一个文件下载整套管理界面。
  - **安全**：页面设严格 CSP（`default-src 'none'`、`script-src 'self'`、`connect-src 'self'`、`base-uri 'none'`，不含 `unsafe-eval`），`Cache-Control: no-store`（分享可撤销，阅读页不可长期缓存）；文件名注入 HTML 属性时做转义（有针对性测试）；markdown 中的原始 HTML 依赖 `react-markdown` 的安全默认值保持**惰性文本**（不做 `rehype-raw`），有测试断言注入的 `<script>`/`onerror` 不会变成活元素。
  - **阅读页不可用时优雅降级**：`-tags no_web` 构建或前端产物缺失 `share.html` 时，回退为返回原始文件字节，而不是给一个有效的链接返回空响应。
  - 测试：Go 侧新增 9 个（Accept 分流的双向验证、`?raw=1`、`?download=1` 优先、CSP、文件名转义、撤销/未知 token 对浏览器同样 404，以及一条用**真实内嵌前端产物**跑完整 HTTP 链路的端到端测试）；前端 5 个（markdown 确实渲染成 `<h1>`/`<table>` 而非字面语法、原始 HTML 保持惰性、类型分支判定）。

## v1.2.0 (2026-09-21)

### Added

- **Web 端文件分享：生成免登录的只读链接**。文件抽屉（项目文件浏览器）底部新增「分享」按钮，对当前文件生成一条可直接访问的链接，**拿到链接的人无需登录、无需 token 即可查看/下载该文件**。链接**永久有效**，可随时点「取消分享」立即失效。
  - **公开范围被严格限定为「读取这一个文件」**：接口是 `GET /api/v1/share/<token>`，只读、只针对生成时的那一个文件。持有链接者**不能**列举目录、不能读取同目录的其他文件、不能调用任何其他 API —— 创建/列出/撤销分享这些管理操作**仍需要管理 token**，匿名调用一律 401。
  - **链接只绑单个文件，不是目录**：分享时若目标是目录会被拒绝；即使记录被篡改为指向目录，访问也返回 404 而不会泄露目录列表。文件被删除后链接返回 404。
  - **路径穿越防护与原有文件接口共用同一份实现**：为此把 `handleFile` 的工作目录解析与越权校验抽成 `resolveProjectFile`，两处共用，避免出现"第二份略有差异的校验"这种典型的越权漏洞来源。测试用真实的 `../` 记录验证防护确实生效（并且验证过：移除该校验时测试会失败）。
  - **分享记录持久化在 `<data_dir>/shares/shares.json`**（原子写），重启后链接依然有效、已撤销的保持失效；文件损坏时容错加载而非阻塞启动。
  - **token 为 128 位随机值**（`crypto/rand`），未知 token 与已撤销 token 返回相同响应，不泄露"曾经存在过"。
  - 界面在生成后立即复制链接到剪贴板，并以醒目提示说明"任何人拿到此链接都可直接读取该文件，无需登录"。已补 5 语言文案。
  - **21 个 Go 测试 + 4 个前端测试**覆盖：匿名可读、撤销失效、不影响其他分享、`?download=1` 强制下载、目录不可分享、不泄露目录列表、路径穿越、鉴权边界（管理操作无 token 必须 401）、不被 SPA fallback 吞掉，以及一条走真实 handler 链的端到端流程。

## v1.1.51 (2026-09-20)

### Fixed

- **修复 Web 端权限卡片按钮「有形状、没文字」——无法区分允许与拒绝**：v1.1.50 让 `ExitPlanMode` 等授权请求能在 Web 端弹出确认卡片后，卡片上的三个按钮渲染成了三个**无文字的纯色胶囊**，用户看不出哪个是「允许」、哪个是「拒绝」，也就无法完成授权。
  - **根因（跨语言字段大小写契约破裂）**：`core.ButtonOption` 结构体没有 JSON tag，而 bridge 是通过 `json.Marshal` **直接序列化该结构体**下发给 Web 的（`bridge.go` 的 `SendWithButtons`）。Go 于是按字段名原样输出 **`{"Text":"允许","Data":"perm:allow"}`**（首字母大写），而前端读取的是 `btn.text` / `btn.data`（小写）——取到的全是 `undefined`，`{btn.text}` 渲染为空字符串，按钮只剩背景色。修复：为 `ButtonOption` 补上 `json:"text"` / `json:"data"`。
  - **为什么只有这条路径出问题**：卡片按钮走的是 `serializeCard()` **手工构造 map**（显式写 `"text"`/`"btn_type"`），因而一直正常；只有 `InlineButtonSender`（网页版审批按钮、Telegram 内联键盘）这条直接序列化的路径中招。这也解释了为何同类卡片有的地方正常、有的地方是空白按钮。
  - **新增 Go 回归测试**：`bridge/bridge_buttons_wire_test.go` 断言线上载荷必须是**小写** `text`/`data`，并显式检查**不得**出现大写的 `Text`/`Data`。已验证该测试在回退 tag 后会失败（即真的能拦住这个回归），而不是一个恒真的断言。
  - **Web 端新增布局支持**：`layout`（`core.CardActionLayout`）此前被前端完全忽略，`equal_columns` 在 `web/src/` 里零出现。现 `equal_columns` 让同一行的按钮等宽平分（允许/拒绝并列时不会一宽一窄），`row`/未知值维持原有的自然宽度换行行为——与后端下发的语义对齐。
  - **修复 `node="[object Object]"` 泄漏到 DOM**：`react-markdown` 会给自定义组件注入 `node` 属性，而 `PreBlock`/`InlineCode` 用 `{...props}` 全量展开到了 `<pre>`/`<code>` 上，导致把内部对象字符串化后写进 DOM。现于解构时显式剔除。
  - **Web 端新增 5 个回归测试**：覆盖按钮文字必须渲染、不得出现空按钮、不同 `btn_type` 必须区分样式、`equal_columns` 需等宽、`row` 保持自然宽度。

## v1.1.50 (2026-09-20)

### Fixed

- **修复 `codebuddy` agent 执行 `ExitPlanMode` 时整轮永久卡死**：现象是 agent 一进入计划模式（或调用 `ExitPlanMode`）就再无任何响应，日志里只有一条不断增长的 `slow agent send`（实测出现过 `26m57s`、`17m40s`），既无报错也无超时，且**没有任何可定位的日志线索**——这正是它难查的原因。
  - **根因**：CodeBuddy CLI 在需要授权时会向 stdout 发一帧 `control_request`/`can_use_tool`，然后**阻塞在 stdin 上等待 `control_response`**。而适配器的 `readLoop` 只处理 `system`/`assistant`/`user`/`result`/`file-history-snapshot`，`control_request` 落进 `default` 分支被丢弃（连日志都只是 Debug 级），于是 CLI 永远等不到回应 → 不产 `result` → heron 的轮次永不收尾。计划模式下的**每一次工具调用**都会走这条路径，而 `ExitPlanMode` 是整轮的唯一出口，被挂住即整轮死锁。
  - **修复**：`readLoop` 新增 `control_request` 分支，把 `can_use_tool` 转为 `EventPermissionRequest` 交给 engine，走与 `claudecode` 完全一致的既有审批 UI（`allow`/`deny` 由用户决定，与先前行为对齐）；`RespondPermission` 由原先的空实现改为真正把 `control_response` 写回 resident 进程 stdin（`allow` 回填 `updatedInput` 以保留原始工具入参，`deny` 附带反馈消息）。未知 subtype 一律回以拒绝，确保**任何** `control_request` 都得到应答——不回就是死锁。
  - **`codebuddy` 改为始终以 resident（常驻进程）模式运行**：`control_response` 只能经由常驻进程的 stdin 回传，此前的逐轮 spawn 模型根本没有这条通道，因此该模式下遇到授权请求**结构上无法修复**。`interruptible` 配置项不再读取，强制开启。副作用是会话改为单进程跨轮复用，与 `claudecode` 行为一致。
  - **新增 7 个单测**锁定该契约：授权帧转事件、`allow`/`deny` 帧结构（含 `updatedInput` 回填）、未知 subtype 必回拒绝、非 resident 模式必须报错而非静默、以及"始终 resident"这一不变量本身。

## v1.1.49 (2026-09-20)

### Added

- **Web 附件上传支持 HTML 及完整文本后缀族**：消息输入框的「上传图片/文件」现可选中 `.html` / `.htm`，以及 `xml`、`svg`、`toml`、`ini`、`conf`、`cfg`、`env`、`gitignore`、`tsx`、`rs`、`rb`、`php`、`cpp`、`hpp` 等此前只能被预览、无法被上传的格式。

### Changed

- **附件接收列表改为从可预览列表派生，消除两份列表的漂移**：此前选文件器的 `accept` 是手写常量，而可内联预览的后缀清单是另一份 `TEXT_EXTS`，两者独立维护。结果是 `.html`/`.htm` 早已支持在聊天内安全预览（`isHtmlFile()`，带单测），却因为不在 `accept` 里而**根本选不中**——用户看得到预览能力却用不上。现新增 `attachmentAccept()` 从 `TEXT_EXTS` 派生 `accept`，二者不可能再分叉；「能预览却不能上传」或反之在测试里被双向断言拦截。
  - `.tar.gz` 保留为独立条目：浏览器按最后一个扩展名匹配，若被改成由 `.gz` 拼接会静默失效，故加专门用例盯住。

## v1.1.48 (2026-09-18)

### Added

- **Web 聊天消息新增时间戳展示**：每条消息气泡**上方**显示灰色小字时间（`text-[10px]`，等宽数字防抖动），悬停显示完整本地时间。用户消息是发送时刻；助手消息是**首个可见响应**时刻——第一段流式回复文本或第一个进度卡片到达时打点，本轮内冻结不再变化。展示按本地日历天分级：今天 `14:03`、昨天 `昨天 14:03`、今年更早 `9月12日 14:03`、跨年带年份。已补 5 语言文案（`chat.time.yesterday`）。
  - **修复了「实时消息无时间戳、刷新后才出现」的不一致**：历史条目本就由后端 `AddHistory` 打点并经 `history[].timestamp` 下发，前端 `ChatMsg.timestamp` 字段一直在但从未渲染，实时消息则完全没有该字段——导致刷新前无时间、刷新后有。现实时帧在落地时统一打点，刷新前后一致。
  - **相对判断按本地日历天比较**（年/月/日三元组），不是按时间差：23:59 的消息在 00:01 正确显示为「昨天」，夏令时切换也不会落错桶。已有专门单测覆盖（跨午夜边界、DST 春令切换、UTC 瞬时转本地）。
  - **时间戳在 `MessageRow` 内部计算**而非父组件预计算，避免给 `msg` 对象挂派生字段破坏 `React.memo` 的引用稳定性（长会话下会让整条消息列表在每次重渲时失效）。助手时间戳的打点遵循「只 backfill、绝不覆盖」：后续流式增量与最终 `reply` 都不会移动已有时间。

## v1.1.47 (2026-09-18)

### Added

- **Web 消息流新增「回到最新」悬浮按钮**：用户上滑查看历史消息后，消息区右下角（输入框正上方）出现一个圆形下箭头按钮，点击平滑滚回最新消息。仅当视图离开底部（>80px）且当前会话有消息时显示；回到 80px 内自动隐藏。图标按钮（`ArrowDown`），已补 5 语言文案。
- **`codebuddy` agent 支持 `env` 配置**：`[projects.agent.options]` 下新增 `env` 表，用于给 codebuddy 子进程注入环境变量（如 `env = { HERON_CONNECT_ENV = "cloud" }`）。配置项在会话环境注入（`SetSessionEnv`）时与运行时变量合并，运行时变量优先——合并走 `core.MergeEnv` 去重，避免同名 key 在 Linux 上因 `getenv` 取首个匹配而被静默忽略。键名含 `=` 或为空白的项会被忽略。

### Changed

- **主动消息（proactive send）必须显式指定 session_key，不再兜底猜测**：`SendToSessionWithAttachments` 此前在 `sessionKey` 为空时有三种兜底——单会话时直接用、多会话纯文本时取第一个（legacy 行为）、仅多会话带附件时报错。前两种都会把消息投给一个**任意**会话，静默发错人。现统一改为：会话 key 为空直接返回错误 `session key is required for proactive messaging`；`api` 侧 `POST /send` 同样在缺少 `session_key` 时返回 400。**这是行为破坏性变更**：依赖"不传 session 也能发"的调用方需要补上 session key。

### Fixed

- **发送消息后不再自动滚动到底部**：v1.1.39 为消除流式 delta 抖动引入了"仅在贴近底部时才跟随"的守卫（`stickToBottomRef`），但该状态一旦因用户上滑置为 `false` 就再没有复位出口 —— 结果是用户上滑后在 Agent 回复期间发消息，自己刚发出的气泡看不见。现两条发送路径（`handleSend`、命令面板 `handleCmdSelect`）在追加消息后强制复位吸附标志，由既有 auto-scroll effect 在下一帧执行实际滚动（不在 `handleSend` 内直接 `scrollIntoView`：`updateSlice` 只是登记 re-render，此刻新气泡尚未进入 DOM，直接滚会少滚一条）。

## v1.1.46 (2026-09-17)

### Added

- **忙时打断立即输入（`interruptible`，默认关闭）**：一轮任务执行到一半时再发消息，可中断当前轮并**立即**处理新消息，而不是排队等本轮结束。此前所有 agent 都只能在轮末消费排队消息（`queueMessageForBusySession` 明确不写 agent stdin，因为 per-turn spawn 的 CLI 会把 mid-turn 输入当成当前轮的一部分，导致事件循环永远等不到第二个 `EventResult`）。
  - **配置**：`[projects.agent.options]` 下 `interruptible = true`。**不配置时行为与旧版完全一致**（排队到轮末），adapter 未实现该能力时静默降级回排队，不报错。
  - **半截输出保留**：被打断轮已流式输出的内容保留在聊天记录中，末尾追加 `⏸️ (已中断)` 标记，避免用户把截断的回复误认为完整回复。
  - **新消息插队首**：打断时新消息插到 `pendingMessages` 队首优先执行，打断前已排队的消息按原顺序随后执行。
  - 支持范围：`claudecode`（原生 stream-json 双向通道，`CancelTurn` 发送 `control_request/interrupt`）与 `codebuddy`（新增常驻进程模式）。

### Fixed

- **打断后旧轮残留事件污染新轮**：`drainEvents` 只能丢弃"调用时刻已到达"的事件，而被取消轮可能在新轮开始消费**之后**才吐出收尾的 `result`/`error` —— 旧 `EventResult` 会让新轮提前结束，旧 `EventError` 会触发 `cleanupInteractiveState` 拆掉会话。现为 `Event` 增加 `TurnEpoch` 字段：引擎每轮铸造新 epoch，经新增的可选接口 `TurnEpochSetter` 在 `Send` 前告知 adapter，adapter 产出事件时打标，事件循环丢弃**非零且不匹配**当前轮的事件。**`TurnEpoch == 0` 一律放行**，因此未改造的 8 个 adapter（codex/gemini/cursor/kimi/qoder/opencode/pi/iflow 等）路径零变化。该缺口已用真实 CLI 复现验证：codebuddy 被打断轮确实在新轮开始后才发出 `result`。

### Changed

- **`agent/codebuddy` 新增常驻进程模式**（仅 `interruptible = true` 时启用）：加 `--input-format stream-json` 让 CLI 持续读 stdin，进程跨轮存活，prompt 改走 stdin 的 stream-json user 帧，`CancelTurn` 发送 `control_request/interrupt`。**`interruptible = false` 时旧的 per-turn spawn 路径逻辑一行未改**，`launchArgs` 的参数序列与位置参数 prompt 保持逐字节一致。同时修复 `osCmd` 字段的并发访问（新增 `cmdMu` 保护）。

## v1.1.45 (2026-09-17)

### Changed

- **环境变量全量统一改名 `CC_*` → `HERON_*`**：v1.1.44 只改了会话注入的两个变量，其余仍沿用前身项目 cc-connect 的 `CC_` 前缀。现一次改到位，代码与文档同步，**无兼容层**。涉及：
  - **日志与诊断**：`CC_LOG_FILE` / `CC_LOG_MAX_SIZE` / `CC_LOG_RETENTION_DAYS` → `HERON_*`，并同步改写 launchd / systemd / Windows 三平台 daemon 生成的 service 定义；`CC_CONFIG_PATH` → `HERON_CONFIG_PATH`。
  - **hook 事件上下文**：`CC_HOOK_EVENT` / `_PROJECT` / `_TIMESTAMP` / `_SESSION_KEY` / `_PLATFORM` / `_USER_ID` / `_USER_NAME` / `_CONTENT` / `_ERROR` → `HERON_HOOK_*`（注入给 `type = "command"` 的 hook shell）。
  - **隔离探测**：`CC_PROBE_WORKDIR` / `_OTHER_USERS` / `_SUPERVISOR` → `HERON_PROBE_*`（`doctor user-isolation` 的探测脚本入参）。
  - **测试开关**：`CC_SKIP_INTEGRATION` / `CC_RUN_PROVIDER_INTEGRATION` / `CC_TEST_CONFIG` → `HERON_*`。

  ⚠️ 升级注意：**已执行过 `daemon install` 的服务需重新安装**，否则 service 定义里仍是旧的 `CC_LOG_*`，新进程读不到会导致日志参数静默回退到 config `[log]` 或默认值；hook 配置里引用 `$CC_HOOK_*` 的 shell 命令需同步改名。

## v1.1.44 (2026-09-17)

### Fixed

- **`agent/opencode` 的模型缓存测试在 `go test -race` 下偶发失败**：`TestAvailableModels_BackgroundRefreshUpdatesDiskCache` 等三个测试在并行负载下会以两种形态报错——`waitForModelsInPersistentCache` / `waitForFileContent` 的 **2 秒**轮询上限被击穿，或测试通过后 `t.TempDir()` 清理报 `directory not empty`。根因是这些测试用 shell 脚本假造 `opencode models` CLI，脚本在门控文件出现前以 `sleep 0.01` 死循环等待；`-race` 并行下进程调度变慢，2 秒不够走完「起进程 → 轮询 → 写缓存」，而测试提前返回时那个假 CLI 仍在循环，它随后在临时目录里重建文件，把目录清理也一起弄失败。现把轮询上限放到 20 秒，并新增 `armGateRelease`：测试结束时统一释放门控、等待后台刷新 goroutine 归零、再等假 CLI 所在目录稳定下来，保证子进程先于清理退出。
  - 该 flake 与本次功能改动无关（`agent/opencode/` 本轮零改动，上次修改在 v1.1.30），是发布门禁顺带暴露的既有问题。

### Changed

- **会话注入的环境变量改名 `CC_PROJECT` / `CC_SESSION_KEY` → `HERON_PROJECT` / `HERON_SESSION_KEY`**：这两个变量是 Agent 反向调用 `heron-connect send` / `cron` / `relay` / `agent-sid` 以定位"发给谁"的唯一依据。原名沿用了前身项目 cc-connect 的 `CC_` 前缀，与它如今的语义不符。**无兼容层**（旧名不再读取），升级后已有的 agent 会话需重启才会拿到新变量名。其余 `CC_*` 变量（日志 / hook / 探测 / 测试开关）在本版保持原样，随后由 v1.1.45 一并改名。

### Added

- **Agent 可在执行中途主动给用户发消息**：此前系统提示词里明确写着「do NOT use heron-connect send for ordinary text replies」，把 `send` 限定为"只用来回传图片/文件"，于是 Agent 无论任务跑多久都只能在结束时回一次话——用户面对长任务时全程无反馈。现在删掉该禁令，并在提示词里新增「Proactively message the user at any time」章节，说明：调用 `heron-connect send` 会投递一条**独立的新消息**（不替换最终回复）、无需 `--project` / `--session-key`、以及使用边界（长任务确认/里程碑汇报/后台任务完成才发；不要每个工具调用都发；遵守平台频率限制如企微 30 条/分；最终答案仍走正常回复）。链路本身此前已通（env 注入 + `PATH` 注入 + socket API 都在），本次只是解开措辞上的自我限制。
  - 配套新增 skill 参考文档 `heron-connect-config/references/agent-runtime.md`：面向"会话内运行的 Agent"，完整说明注入的变量及其含义、`heron-connect send` 的用法与场景、以及一个易踩的坑——heron-connect 会记录 `send` 发出的最后一条文本用于去重，**若最终回复与它逐字相同，最终回复会被抑制**，因此最终答案不应走 `send`。
  - `INSTALL.md` 的 memory 文件模板同步补充主动通知说明。

## v1.1.43 (2026-09-16)

### Fixed

- **`type = "codebuddy"` 的 `/model` 模型列表与当前模型对不上、且无一行高亮**：根因是适配器的 `AvailableModels` 在 `models.json` 未定义任何 `models` 条目时回退到一份**写死的静态列表**（停留在 `gpt-5.4` 时代，不含 `gpt-5.6-terra` 等当前可用模型）。而 `GetModel()` 返回的是运行时真实模型，二者交集为空 → `renderModelCard` 设不出 `init_value` → Web 端 `SelectList` 匹配不到任何一行，界面表现为「当前模型: gpt-5.6-terra」下面挂着一份完全无关、无勾选的列表。现改为**从 CLI 读真实能力**：一次性 `codebuddy --acp` 握手（`initialize` + `session/new`）取 `configOptions` 里 category/model 的条目作为权威基底（实测 36 个模型，含显示名），再按 id 合并用户 `models.json` 自定义条目、应用 `availableModels` 白名单；失败时依次回退 `models.json` → 内置兜底表。`GetModel()` 同步改为优先报告 CLI 实际生效的模型（而非仅回显配置），并保证当前模型一定出现在列表里（不在则置顶），使高亮在任何情况下都能渲染。
  - 探测带 `--no-session-persistence`：`session/new` 会在后端分配真实会话并落盘（实测不加该 flag 时每次探测都会在 `~/.codebuddy/projects/<slug>/` 新增一个 `.jsonl`，污染 `/list`），加此参数后仍返回完整模型清单且不再产生任何文件。
  - 探测成本约 1s（15s 超时上限），每次 `/model` 实时探测；`GetModel()` 读取探测缓存的 O(1) 值，绝不触发探测（footer/状态卡片在热路径上调用它）。子进程走独立进程组、teardown 时 SIGKILL 兜底回收，空闲后 goroutine 数稳定。
  - 顺带修复 `core.CodeBuddyConfiguredModels` 的一个次生 bug：其空值判断只看 `len(Models)`，导致 `models.json` **只配 `availableModels` 白名单时不生效**（被整体丢弃）；现改为 `models` 与 `availableModels` 皆空才算空。

## v1.1.42 (2026-09-16)

### Changed

- **`[instant_reply]` 即时确认回复默认开启**：收到用户消息后、Agent 开始处理前立即回一条「⏳ 处理中...」，消除 CLI 启动 + 模型首 token 期间的长静默（此前默认关闭，WeCom 等平台在首帧流式输出前完全没有反馈，实测静默可达十几秒）。`content` 留空走 i18n 默认文案；显式 `enabled = false` 可退出。Web 端自动跳过（自带「正在输入」指示，常驻确认气泡是噪音）；已配置流式卡片的平台（钉钉 AI Card）维持原有自动跳过逻辑。

## v1.1.41 (2026-09-16)

### Fixed

- **Web 聊天输入框打字卡顿（每次击键 ~130ms）**：根因是**消息草稿 state 放在 ChatView 顶层**——textarea 每次 `onChange` 都 `setInput`，导致整个页面重渲染，进而让 transcript 里每一条消息的 markdown 被重新解析（react-markdown + remark-gfm + rehype-highlight）。Performance trace 显示 22 次击键全部落在 markdown 重解析上，合计 2997ms、平均 136ms/次，最长任务 625ms。现已把输入区抽为独立的 `ChatComposer`，草稿 state 由它自己持有，逐键只重渲染输入框本身；外部注入（项目文件浏览器「插入地址」）改走 `useImperativeHandle` 暴露的 `insert()`，不再把 state 抬回父级。同时把消息列表抽成模块级 `memo` 的 `Transcript`，使页面因其它 state（连接状态、抽屉、弹窗、拖拽分栏）重渲染时不再带动整个对话树。
  - 同类问题一并修复：三处 react-markdown 调用点（会话流 `RenderMarkdown`、命令结果面板 `Prose`、报告预览）都把 `[remarkGfm]` / `[rehypeHighlight]` 作为**每次渲染新建的数组字面量**传入，会破坏 react-markdown 内部 memoization 并重跑整条 unified 流水线；现统一提升为模块级常量，且 `Prose` 补上 `memo`。
  - 附带诊断结论：这次的 Heap 快照（63MB）**没有内存泄漏**，detached 节点仅 2.33MB 且全为 native；卡顿是纯 CPU/重渲染问题，不是内存问题。

- **Web 文件浏览器面包屑只能逐级返回**：目录路径（`项目 / 子目录 / docs`）原先是**一整条纯文本**、只有「上一级」一个返回入口，想回到两层以上要反复点击。现每一层拆为独立按钮，点某一层目录名直接跳到该目录；项目名（根）同样可点；当前层级用强调色高亮并加 `aria-current`；下拉箭头独立成按钮专门负责展开/收起，不再与路径点击混淆。点击后行为与原有「上一级」/子目录一致（切目录并展开下拉）。

### Added

- **前端组件级回归测试（jsdom）**：新增 `ChatComposer.test.tsx`，用真实 DOM 挂载断言「打字不会重渲染兄弟子树」——即本次卡顿修复的承重机制。该测试已验证具备捕获能力：把 bug 人为引回后测试如期失败。vitest 相应支持 `*.test.tsx` 与按文件启用的 jsdom 环境（其余纯逻辑测试仍在 node 环境运行）。测试总数 189 → 192。

## v1.1.40 (2026-09-15)

> 注：v1.1.39 的 npm 发布在服务端留下了无法覆盖的 staged 记录（`E409 Cannot publish over previously staged version`），版本号跳过，内容与本版完全相同。

### Fixed

- **Web 后台只有当前会话能收消息（切走的会话丢消息）**：bridge 会把每个帧**多播**给该平台所有 Web 客户端（`sendToAdapter` 不按会话过滤），但前端帧处理器拿"当前显示的会话"做过滤，不匹配就直接丢弃——于是切到另一个会话时，前一个会话正在进行的 turn 输出被永久丢弃；切回来又被 `getSession()` 拉到的历史**整体覆盖**，连未落库的流式进度也一起没了。现在前端按帧自带的 `session_id`（回退 `session_key`）把帧**路由到对应会话自己的 slice**，每个会话独立累积 messages/typing/命令面板/进度句柄；历史改为**合并**（`history ++ 未落库的实时尾部`）而非覆盖。效果：后台会话持续接收并累积输出，切走再切回能看到期间的完整进度卡片与最终回答。
  - 关键细节：`typing_start`/`typing_stop` 帧**只带 session_key、没有 session_id**（后端不为其打标），因此路由必须维护 session_key → id 索引作为回退；未落库的新会话同样只能靠 key 路由。
  - 终止事件只结算**自己**那个会话（原来会误清其他会话在途的 streaming 标志，导致"切走再回来卡在 running"）；只有连接断开才结算全部会话。

- **Web 后台长时间打开后卡顿**：根因不是内存泄漏，而是**渲染成本随会话长度线性增长**——每个流式增量都会让全部历史消息重渲染，并对每条 assistant 消息重跑 markdown 解析（react-markdown + remark-gfm + rehype-highlight）。现已：抽出 memo 化的 `MessageRow` 与全部叶子渲染器（并把每次渲染新建的函数 identity 提升为 `useCallback`，否则 memo 全部失效）；reducer 严格保持未变行的对象引用；滚动改为"仅在贴底时跟随 + 流式期间瞬时滚动 + rAF 合并"（原来每次增量都触发 smooth 滚动，动画排队导致掉帧）；5 秒会话轮询加签名比对（数据无变化不再 setState）。
  - 顺带修复：切换会话时 `navigate()` 与 `fetchData` 双路并发同一份 `getSession`+history 加载（谁慢谁覆盖），现统一为单路并加序号守卫丢弃过期响应；拖拽预览分栏中途卸载会泄漏 document 监听器并残留 `body` 鼠标样式；历史图片改为 blob URL + 滚动到可视区才加载（原来每张都读成 base64 常驻内存）。
  - `useBridgeSocket` 的连接 effect 原依赖配置**对象**，而配置每次重取都是新对象，会在 turn 进行中拆掉 WebSocket 重连、打断流式输出；现改为依赖 `port|path|token` 字符串键（真实变化仍会重连）。

### Added

- **Web 前端单元测试（189 个，本地开发用）**：`web/` 此前无任何测试。新增 vitest + 9 个测试文件，覆盖会话 reducer（帧路由、流式生命周期、工具进度卡片配对与分组、history 合并幂等性、命令面板、引用保持）、多会话并发/竞态、session_key 与后端 `MintWebSessionKey` 的格式契约、bridge 配置键与 URL、命令分类、文件类型判断、回复页脚剥离、auth/theme store。运行方式：`cd web && npm test`（未接入 CI）。

- **`type = "heron"` 支持 `model` 覆盖**：heron agent 新增 `model` 选项，以 `--model` 透传给 heron-ai，用于覆盖默认模型（由 heron-ai 自行在 `.agents/models.json` 中解析）；只影响默认模型，不会扰动 flow 内各 agent 的模型分配。同时提供 `SetModel` 运行时接口，下次会话生效。

### Changed

- **`config.toml` 的 provider 写回改为"外科手术式"编辑**：新增/修改/删除 provider 时不再整体重写文件，而是按行定位并只替换目标 `[[providers]]` / `[[projects.agent.providers]]` 块，保留注释、字段顺序以及未被触碰的块中的未知字段；删除 provider 时同步清理各项目的 `provider_refs`。

- **Web 报告中心：项目选择持久化到 URL**：所选项目写入 `?project=`，从报告预览返回或刷新后仍停留在同一项目，而不是重置为第一个；项目列表变化时也会校正失效的选择。

## v1.1.38 (2026-09-05)

### Fixed

- **`type = "acp"` 会话创建崩溃：`cannot unmarshal bool into ... currentValue of type string`**：新版 codebuddy 在 `session/new`/`config_option_update` 里返回 `type: "boolean"` 的配置项（如 `multitask`），其 `currentValue` 是 JSON 布尔而非字符串，heron-connect 的 ACP 解析器把 `currentValue` 固定当字符串解析，遇到布尔直接崩溃。现在 `acpConfigOption` 的 `currentValue` 解析兼容 string/bool/number/null/object/array 任意 JSON 形态并归一化为字符串，不再崩溃。

### Added

- **`type = "codebuddy"` 支持 `args` 透传**：codebuddy agent 此前只读取 `work_dir`/`model`/`mode`，配置里的 `args` 被忽略。现在 `args` 会按 `[]string`/`[]any` 解析并在 `--` 结束标记之前注入 CLI 参数（当作 codebuddy 选项而非 prompt 文本），可透传 `--system-prompt-file`、自定义 `--model` 等额外参数。

## v1.1.37 (2026-09-04)

### Fixed

- **Web 报告中心打开报告报 `file not found`**：`/api/v1/reports` 返回的 `path` 是相对 `reports/` 子目录的路径，但前端用它拼 `/api/v1/files/<project>/<path>` 时基准是项目 work_dir 根，中间少了一层 `reports/`，导致去 `<work_dir>/sandbox-analyze/` 找文件而实际在 `<work_dir>/reports/sandbox-analyze/`。根因是后端 `reportEntry.URL` 字段（注释明确指向 files API）从未被赋值、返回空字符串，前端只能拿 `path` 猜基准。现在后端填充 `URL` 并带上 `reports/` 前缀，前端预览/下载优先用 `url`（回退 `path` 兼容旧数据），报告可正常打开。

## v1.1.36 (2026-09-03)

### Fixed

- **Web 刷新页面后工具结果退化成裸 HTML**：刷新 Web 管理后台时前端重连会生成新的 `clientID`，但引擎仍在跑、progress 消息的 `replyCtx` 仍绑定旧 `clientID`，导致 bridge 的 `UpdateMessage`/`SendPreviewStart` 精确寻址失败、返回 `ErrNotSupported`，`compactProgressWriter` 置 `failed`，后续所有工具结果不再走 ProgressCard 聚合，而是 `sendRaw` 裸发成 markdown，前端渲染成原始 HTML。现在当原 client 已断开时，bridge 回退到同 platform 的任意连接 client，进度消息继续送达刷新后的新页面，工具进度保持聚合展示。

## v1.1.35 (2026-09-03)

### Changed

- **回复底部状态行用项目名替代 work_dir 路径**：footer 末尾原本固定显示 agent 的 work_dir 路径（如 `~/Documents/.../simple-qa`），现在优先显示 toml `[[projects]].name`（如 `simple-qa`）作为展示名，更短更易读；项目未设置 name 时才回退到原来的路径。逻辑在 engine 层通用，对所有 agent type（codebuddy/claudecode/codex 等）生效。

## v1.1.34 (2026-09-03)

### Fixed

- **cron 状态与定义分离（`jobs.json` 不再随运行频繁变更）**：`last_run`/`last_error` 从 `jobs.json` 拆出，单独持久化到 `crons/.state.json`（已加入 `.gitignore`）。此前每次 cron 执行都会把 `last_run` 写回 `jobs.json`，导致静态配置文件持续变更、多人协作频繁 commit 甚至冲突。现在 `jobs.json` 只保留任务定义（静态配置，可干净纳入版本控制），运行状态落到独立文件；API 返回的 `last_run`/`last_error` 不受影响（内存态仍保留，前端展示正常），旧 `jobs.json` 里的历史字段兼容读取。

### Changed

- **文档**：`heron-connect-config` skill 更新至 v1.1.34（日志 `[log]` 段按天归档+按大小轮转说明、daemon 用法重构、版本号同步）。

## v1.1.33 (2026-09-03)

### Added

- **聊天历史支持多媒体展示**：用户通过复制粘贴/上传发送的图片和文件，现在会持久化到会话历史（刷新/切换会话后仍可见）。文件显示文件名，图片显示缩略图。附件统一落盘到 `work_dir/.heron-connect/history-attachments/<sessionID>/`（按会话隔离，避开 pi agent 每轮清理 `attachments/` 的行为），历史只存元信息引用（相对路径），session.json 不膨胀。`HistoryEntry` 新增 `attachments` 可选字段（`omitempty` 向后兼容，旧历史照常加载）。
- **日志按天归档 + 按大小轮转**：日志支持「按天切分 + 单文件超限切分」双轨轮转，归档命名 `app-YYYY-MM-DD[-seq].log`，按 `retention_days` 自动清理，不再无限膨胀。日志路径/大小/保留天数可在 `config.toml` 的 `[log]` 段配置（`file`/`max_size_mb`/`retention_days`），也可用 daemon CLI 参数覆盖（`--log-file`/`--log-max-size`/`--log-retention-days`），优先级 CLI > TOML > 默认（10MB / 7 天）。前台运行若配了 `[log].file` 也写文件并同样轮转。

### Changed

- **daemon 日志参数统一**：`daemon install` 的日志参数（file/size/retention）支持从 config.toml `[log]` 段读取默认值，CLI 显式传参时覆盖。`CC_LOG_RETENTION_DAYS` 环境变量贯穿 launchd/systemd/windows 三平台。

## v1.1.32 (2026-09-03)

### Added

- **Web 聊天支持图片复制粘贴**：输入框新增 `onPaste` 处理，从剪贴板提取 `image/*` 项自动并入附件暂存队列（缩略图条可预览、可单独移除），与文字一起随消息发送；纯文本粘贴保持默认行为。补齐了此前只能通过「回形针」按钮上传图片的短板。

### Changed

- **文档**：`dashboard-contract.md` 契约泛化（去掉业务专属示例、补「报告中心 vs insights.json」边界说明），`docs/dashboard.md` 与 skill `references/dashboard.md` 同步更新。

## v1.1.31 (2026-09-02)

### Added

- **cron 无投递模式（`no_delivery`）**：`CronJob` 新增 `no_delivery` 字段，为 `true` 时 agent 正常执行并产出文件/副作用，但不向任何平台推送消息，`session_key` 留空即可（会被忽略）。用于「只产数据不推送」的定时任务（如每日复盘只写报告、不打扰群）。此前这类需求只能靠 `NEVER:SEND:TO:USER` 假 session_key 硬凑，引擎第一步按前缀找 platform 就报 `platform not found`，任务根本没执行。
- **项目大盘业务数据契约权威规范**：新增 `docs/dashboard-contract.md`，字段级、不可歧义地定义 `InsightPayload`/`InsightSession` 契约（字段类型、必填性、跳转键语义、subagent 假会话过滤要求、no_delivery 用法），供使用方项目照此实现。

### Changed

- **Skill 合并**：`heron-connect-dashboard` 合并进 `heron-connect-config`（新增 `references/dashboard.md`），避免两个分散 skill；`docs/dashboard.md` 与 skill 均指向 `dashboard-contract.md` 权威契约。

## v1.1.30 (2026-09-01)

### Fixed

- **修复空响应被静默吞掉（模型接口返回空时用户只看到"(空响应)"）**：所有 agent 适配器在模型返回空结果时，不再发出空 `EventResult`，改为发出明确的 `EventError`（携带 stderr 或诊断信息），用户看到的是具体错误而非占位符。覆盖 codebuddy/claudecode/cursor/qoder/codex（stdio+app-server）/gemini/kimi/opencode/pi/iflow/heron；acp/devin 保留已有的 `extractACPReturnError`（已覆盖模型错误主场景）。
- **engine 空响应加诊断日志**：`(空响应)` 占位符处新增 `slog.Warn`（含 session/agent/耗时/工具数上下文），空响应可追溯。
- **pendingSend 错误 Debug→Warn**：三处"已完成 turn 的异步 Send 尾音错误"从 Debug 级升级为 Warn 级，错误可查而不误导用户。

### 文档

- 新增 `docs/research/07-empty-response-analysis.md`（空响应根因分析）与 `docs/research/08-silent-error-audit.md`（静默吞错模式系统排查报告）。

## v1.1.29 (2026-09-01)

### Fixed

- **修复高并发下 queued-turn 的 nil pointer panic**：`processInteractiveEvents` 处理排队消息时，`state.agentSession` 可能被并发的会话清理（idle reaper / /new / 消息撤回）置为 nil，闭包直接解引用导致 SIGSEGV。现改为在解引用前将 `agentSession` 快照到局部变量并判空，清理后安全跳过该排队轮次。压测（200 并发会话持续收发）暴露并验证修复。

## v1.1.28 (2026-09-01)

### Changed

- **进度卡工具调用行级就地更新**（借鉴 openclaw 的 mergeChannelProgressDraftLine）：`ProgressCardEntry` 新增 `CorrelationKey` 字段，`compactProgressWriter` 按该键**就地更新已有行**而非追加新行——tool_use → tool_result 自动坍缩为一行状态流转（running→completed/failed），对所有卡片平台生效。仅当存在真实 ToolID 时才合并（不按工具名合并，避免误合并并行同名工具）。
- **cron 调度表达式扩展**：`CronExpr` 新增 `@every <dur>`（固定间隔）与 `@at <RFC3339>`（一次性定时，触发后自删）两种便捷形式，向后兼容标准 5 段 cron。
- **cron 可靠投递**：`CronJob` 新增 `retry_count`（默认 1）与 `notify_on_failure` 字段——执行失败自动重试（5s 退避），重试耗尽后可选推一条失败通知到任务目标会话。
- **入站消息显式准入决策**：新增 `MessageAdmission` 枚举（dispatch/observe_only/handled/drop/reject）与统一 `message admission` 日志，将 rate-limit/banned-word/命令/权限等早退路径的决策与观测收口（不改既有控制流，行为等价）。
- **会话绑定生命周期**：新增 `SessionBindingPolicy`（IdleTimeout + 硬上限 MaxAge），会话回收器读完整策略；IdleTimeout 按逻辑平台名解析——根治 web/bridge 会话被项目级 idle 误切的隐患（`SetBindingMaxAge` 可设硬上限，默认关闭向后兼容）。

### Fixed

- **修复 bridge 测试的 websocket 并发写 data race**：`TestBridge_WebThinkingToolPersist` 的 reader goroutine 与主 goroutine 并发写同一 `*websocket.Conn`（gorilla 不支持并发写），全量并行测试下稳定触发 race 检测。加 `connWriteMu` 互斥串行化。
- **修复 management 统计测试跨午夜 flaky**：`writeMetrics` 用 `now.Add(-1h)`，凌晨 00:00–01:00 跑测试时首条记录落昨天、文件名是今天，导致断言失败。改为 clamp 到当天。

## v1.1.27 (2026-08-31)

### Added

- **项目大盘（Web 项目统计与业务报告托管）**——回答"今天/本周干了什么"的新特性全家桶，唯一配置段 `[dashboard]`（零配置默认开启）：
  - **用量采集**：每轮对话记录一条 metrics（会话/平台/agent/用户/触发来源/时长/输入输出 token/工具调用，不含消息正文），按天落 `<data_dir>/metrics/turns-YYYY-MM-DD.jsonl`，`retention_days` 自动清理；agent 未回报 usage 时用上下文估算并标记 `tokens_estimated`。
  - **IM 命令 `/dashboard [today|yesterday|week|lastweek]`**：当前项目用量统计，卡片平台渲染交互卡片、其他平台 Markdown 文本。
  - **cron 模板变量 `{{dashboard.today|yesterday|week|last_week[:json]}}`**：cron prompt 执行时注入统计数据（Markdown 表格或原始 JSON），未识别变量原样保留；新增 `turn.complete` hook 事件。
  - **REST API**：`/api/v1/dashboard`（日/周/月/自定义窗口聚合，`collect=false` 返回 404 供前端隐藏区域）、`/dashboard/summary`、`/dashboard/sessions/<project>/<id>`（单会话逐轮明细）、`/dashboard/settings`、`/api/v1/reports`（业务报告索引 + manifest 元数据）。
  - **Web 项目大盘页**（`/projects/<name>/overview`，项目卡片新入口；右上角【进入聊天】【项目设置】，原配置台保留）：三区渐进增强——标准统计区（KPI 卡 + 活跃分布 + 会话行点击跳聊天 + 逐轮明细抽屉）、业务结构化区（`dashboards/insights.json` InsightPayload：KPI cards + 会话级 summary/metrics/tags，与引擎会话列表双键合并、标签过滤）、HTML 兜底区（固定地址 iframe，时间筛选参数透传）。三区各自按数据存在性点亮，全无数据退化为项目概览，升级零风险。
  - **报告中心**（`/reports`）：业务归档报告（`reports/<日期>/` html/md + 可选 manifest）自动收录、按类型过滤、HTML 预览/全屏、Markdown 查看。
  - **配套交付**：`skills/heron-connect-dashboard`（教业务 agent 产出 insights.json/manifest/HTML shell）、`docs/dashboard.md` 使用指南、`docs/stats-dashboard-design.zh-CN.md` 设计文档、`examples/dashboard*.toml/json/html` 三个示例。

### Changed

- **文件预览支持 HTML 渲染 + 手动刷新**：聊天页文件预览对 `.html` 文件提供双视图——沙箱 iframe 渲染效果（默认）与原始源码切换；工具栏新增手动刷新按钮（磁盘文件无推送机制，agent 重写文件后可一键拉取最新字节）。
- **文件预览绕过浏览器缓存**：files 端点不发送 Cache-Control，默认 fetch 可能命中启发式缓存导致 agent 重写文件后 UI 显示旧字节。预览请求改用 `cache: 'no-store'`。

### Fixed

- **统计文件窗口枚举边界 bug**：`MetricsFilesBetween` 原按时间戳逐天迭代，当窗口起止源自同一时钟 tick（纳秒相同，macOS 粗粒度时钟下常见）时末位当天文件被静默丢弃（单会话明细接口偶发空数据）。改为按日历天对齐枚举并补回归测试。

## v1.1.26 (2026-08-30)

### Fixed

- **进度卡工具调用按 id 聚合，不再一行行刷屏**：codebuddy 场景每个工具产生 tool_use + tool_result 两条记录逐条追加，一轮对话卡片被刷满。现在 `Event.ToolID` → `ProgressCardEntry.ID` 全链路透传（codebuddy/claudecode 适配器补齐 id），web 端将同一 id 的调用与结果**合并为一行**（带 ok/error 徽章，展开可见输入+输出两段），**连续同名工具聚合为 "Read ×N" 分组行**（组头汇总状态徽章，展开逐条查看）；无 id 的旧 payload / codex 场景退化为按工具名分组。
- **修复 /model 模型列表无法滚动**：模型选择用原生 `<select>`，移动端 webview 弹层滚不动、且滚动经过选项即触发 onChange 误切换模型。改为自定义 `SelectList` 内联列表（`max-h-64 overflow-y-auto` 自滚动、当前模型高亮勾选、点击即选），命令结果面板与消息流卡片两处统一替换。

## v1.1.25 (2026-08-28)

### Changed

- **文件浏览器目录下拉默认收起**：打开浏览器只显示面包屑 + 当前文件预览，不再自动弹出整个目录列表；点击面包屑才展开（openDir/goParent 导航时保持展开）。回退 v1.1.21 误读反馈引入的"默认展开"。
- **PC 端输入行对齐 + 底部不留空**：textarea `py-3`→`py-2`，单行高度精确等于按钮 `p-3` 的 42px，图标与输入框底对齐；删除消息区 `max-h-[calc(100dvh-…)]`（其 192px 桌面估值比实际 header+input 高 ~50px，导致 PC 输入区下方永久留空）——v1.1.24 已补全 `min-h-0` 收缩链，flex-1 自动贴底。

## v1.1.24 (2026-08-28)

### Fixed

- **【紧急】修复 PC 端聊天页高度回归（v1.1.22 引入）**：消息列表无法滚动、header/输入框被顶出视口。根因是 v1.1.22 删除消息区 `max-h` 后暴露了 Layout 包裹层（`main > div.flex-1.flex.flex-col`）缺失 `min-h-0`——其 automatic minimum size 等于全部消息内容高度，撑爆 main 的固定高度后被 `overflow-hidden` 裁剪。修复：恢复消息区 `max-h-[calc(100dvh-136px)] md:max-h-[calc(100dvh-192px)]`（dvh 基准对齐新高度体系）+ Layout 包裹层补 `min-h-0`（根因，保证 flex 收缩链完整，max-h 更宽时不再出现悬浮空隙）。
- **修复 markdown 文件预览点击即崩溃（v1.1.17 起的存量炸弹）**：预览含链接的 md 文件时整页白屏（React error #130，React 根卸载）。根因是 `RenderMarkdown` 的 `components.a` 在无 `onOpenFile` 时显式为 `undefined`——hast-util-to-jsx-runtime 会把 undefined 直接传给 `React.createElement`，markdown 一含 `<a>` 即抛 "Element type is invalid"。聊天消息不受影响（始终传 onOpenFile）；仅 md 文件预览（FileContentView）踩中。修复：fallback 从 `undefined` 改为字符串 `'a'`（渲染原生链接）。

## v1.1.23 (2026-08-28)

### Changed

- **聊天气泡 markdown 内联代码与超链接可辨识度优化**（纯前端）：
  - 内联代码（`` `code` ``）：深色模式下原 `bg-gray-800` 与气泡背景 `dark:bg-gray-800/80` 几乎同色，"框"完全看不出来。现改为 `dark:bg-black/35` + `dark:border-white/10`（比气泡明显更深）+ 更亮的 pink-300 文字；浅色模式同步微调为 slate 色系。
  - 超链接：hover 下划线加粗（`decoration-2`）并加大偏移（`underline-offset-2`）更易识别；新增 `prose-a:break-all` 让长 URL 自动换行不再溢出气泡。

## v1.1.22 (2026-08-28)

### Fixed

- **移动端输入框被 URL 栏/软键盘遮挡**。根因是全站布局高度基于 `100vh`（iOS 含 URL 栏高度），且无任何 dvh/visualViewport 适配：
  - 布局根改为 `h-screen supports-[height:100dvh]:h-[var(--app-height,100dvh)]`，并新增 `visualViewport` resize 监听（iOS 软键盘场景唯一可靠方案）把实际可视高度写入 `--app-height` CSS 变量。
  - viewport meta 补 `viewport-fit=cover, interactive-widget=resizes-content`（Android Chrome 键盘弹出时收缩布局视口，输入区自动抬到键盘上方）。
  - 所有 fixed 全屏抽屉（移动端侧边栏 / 会话抽屉 / 命令结果面板 / 文件预览 / 项目文件浏览器）`h-full` → `h-dvh`，底栏不再被 URL 栏裁掉。
  - 删除消息区魔法数 `max-h-[calc(100vh-136px)]`（flex-1 + overflow 已正确约束；魔法数反而让输入区悬浮高出真实底部 ~17px，键盘/URL 栏变化时全部失真）。
- **移动端输入行横溢与错位**（截图症状：输入框底部不对齐、右下角出现横向滚动指示器）。输入行包裹层缺 `min-w-0`，textarea 默认 20 列 intrinsic 宽 + 3 按钮在 320–360px 窄屏直接横溢；且 textarea 字号 <16px 触发 iOS 聚焦自动缩放。修复：包裹层与 textarea 加 `min-w-0`；字号 `text-base md:text-sm`（≥16px 阻止 iOS 缩放）。

## v1.1.21 (2026-08-28)

### Changed

- **移动端顶部交互简化**（纯前端）：
  - 收起态悬浮组去掉「⋯」工具按钮，只保留汉堡（三个横线）——聊天页移动端顶部状态恒定，不再有展开/收起循环；刷新/语言/主题/登出在非聊天页的展开态顶栏仍可用。
  - 聊天头部移动端隐藏「重命名」按钮（置顶/项目文件保留），右侧留白相应从 `pr-20` 调小为 `pr-12`（只需清开单个汉堡按钮）。
  - 聊天窗口移动端隐藏「已连接」bridge 状态徽章（连接异常仍通过输入区警告提示）；桌面端不变。
- **文件浏览器目录下拉默认展开**：`dropdownOpen` 初始值改为 `true`，每次打开必展开，不再依赖加载 effect 的 setState 时序。

### Fixed

- **移动端窄屏头部溢出**：会话选择按钮（自动标题取首条用户消息，可能很长）无截断导致头部被撑爆/换行。现在标题 span `truncate`、按钮 `min-w-0 max-w-full` 约束，长标题显示省略号。其余区域（消息气泡/输入区/ProgressCard/附件 chips）静态排查确认窄屏布局正常。

## v1.1.20 (2026-08-28)

### Fixed

- **修复 PC 预览右栏拖拽调宽不可用**。v1.1.19 把拖拽分隔条放在 `<Fragment>` 内、面板 div 外——`Fragment` 不产生 DOM，`absolute left-0` 分隔条失去定位父级而跑到页面最左侧，导致拖不到。现已把分隔条移入面板 div 内部，并把 `md:static` 改为 `md:relative`（保证绝对定位锚定到预览列）。鼠标移到预览面板左边缘（`cursor-col-resize`）即可拖宽。

### Changed

- **Web 左侧边栏收起时隐藏文字**。收起态（窄栏）下导航项只显示居中图标，隐藏文字（不再竖排文字与图标重叠），悬停显示 `title` tooltip 展示完整名称。

## v1.1.19 (2026-08-28)

### Changed

- **Web 文件预览三处交互优化**（纯前端）：
  - **文件浏览器记住浏览位置**：`ProjectFileBrowser` 按项目记住上次浏览的目录 + 选中文件（localStorage `cc_file_browser:<project>`），重开从上次位置继续而非项目根目录；文件名匹配恢复，文件不存在则回退到第一个。
  - **markdown 预览可滚动**：预览里的 `RenderMarkdown` 之前无 `max-h`/`overflow` 包裹导致长文档撑破容器不能滚动，现外包 `max-h-[70vh] overflow-auto`，并为预览面板 + 内部滚动容器补 `min-h-0`，修复 flex 子项被内容撑开、局部滚动失效的问题。
  - **PC 预览右栏可拖拽调宽**：FilePreview 与 ProjectFileBrowser 面板左侧新增拖拽分隔条，md(≥768px) 下可拖动改变预览列宽度（clamp 320px~70vw），宽度全局持久化（localStorage `cc_preview_width`），两个面板共享同一宽度；移动端保持全屏抽屉、不参与拖拽。新增 `lib/utils.ts` 的 `loadLS`/`saveLS`（沿用 `cc_` 前缀惯例）。

## v1.1.18 (2026-08-28)

### Fixed

- **codebuddy 适配器补齐 thinking 解析 + 修工具名回查**。此前 `handleAssistant` 只处理 `text`/`tool_use` 两类 content 块，thinking 块被静默丢弃导致 Web 端看不到思考过程；`handleUser` 处理 `tool_result` 时把 `ToolName` 错设为 `tool_use_id`（如 `tooluse_3MNyh1...`），导致工具结果显示成不可读的内部 ID。修复：assistant 阶段遇到 `tool_use` 时缓存 `id → name`，并加 `case "thinking"`（双字段防御 `Text`/`Thinking` 兼容 codebuddy 协议变体）；user 阶段 `tool_result` 从缓存反查可读名，cache miss 时 fallback 到原始 ID。新增 3 个回归用例。

### Added

- **Web 工具/思考/错误结构化展示**。Web 端 register metadata 增加 `supports_progress_card_payload: true`，bridge 透传 `__heron_connect_progress_card_v1__:` 结构化 payload（`core/progress_compact.go` 已具备），前端 `parseProgressCard` 检测前缀并用新的 `ProgressCard` 组件渲染：每个事件（thinking / tool_use / tool_result / error / info）成为独立可折叠 block，默认折叠、点击 header 展开，整体支持一键全部展开/折叠、状态徽章（success/error/pending）、末尾思考/spinner 动画。稳定 key 基于内容指纹（`kind|tool|text前32字符|idx`），后端 `maxEntries` 截断条目（丢弃最旧）时已展开的 block 不会因下标前移而错位。未升级的服务端仍 fallback 到现有 `RenderMarkdown` 渲染。

## v1.1.17 (2026-08-28)

### Fixed

- **Web 后台被项目级 `reset_on_idle_mins` 误切会话（平台级覆盖未生效）**。此前 `maybeAutoResetSessionOnIdle` 用 `p.Name()` 判定平台，而 Web 消息经 `BridgePlatform` 进入引擎时其 `Name()` 固定返回 `"bridge"`，永远匹配不上 config 里 `type = "web"` 条目配的 `reset_on_idle_mins = 0`，于是回落到项目级值（如 720 分钟）把 Web 会话误切成"新会话"。现改为按 `msg.Platform`（Web 前端注册上报 `"web"`）解析平台级覆盖；真实 IM（如 wecom）的 `p.Name()` 与 `msg.Platform` 均为 `"wecom"`，行为不变。新增回归测试 `TestHandleMessage_AutoResetOnIdle_PlatformOverrideZeroUsesMsgPlatform`（`p.Name()="bridge"` + `msg.Platform="web"` + 覆盖 `{"web":0}` 必须不旋转）。

### Changed

- **Web 文件预览：`.md`/`.markdown` 渲染为 markdown**。预览抽屉中 md 文件从纯文本 `<pre>` 改为复用 `RenderMarkdown` 排版渲染（标题/代码高亮/GFM 表格等），按扩展名与运行时 Content-Type 双重判断。
- **Web PC 端（≥768px）预览改为分栏推挤**。打开文件预览或项目文件浏览时，预览面板作为右侧内联列把聊天界面往左推，可一边看文档一边输入；移动端（<768px）保持原有全屏抽屉。

## v1.1.16 (2026-08-28)

### Fixed

- **Web 会话串号修复：每个会话独立 session_key + 显式按会话 id 路由**。此前 Web 把每次页面加载的 UUID 烘焙进 `session_key`（`bridge:web-admin:<project>:<WC_CONN_ID>`），同一标签页里所有会话共用同一个 key，叠加 12h idle auto-reset 后，点开历史会话（如 s89）发消息会跑到该 key 当前 active 的会话（如 s91）。现改为：
  - 前端：`webSessionKey.ts` 新增 `newConvKey(project)` 为每个会话铸造独立 key `bridge:web-admin:<project>:conv-<uuid>`；`ChatView` 不再回退共享 per-tab key，路由 key 永远取当前会话的 key；发送帧携带当前会话 `session_id`；回复过滤按 `session_key` 或 `session_id` 匹配（多标签页实时同步不受影响）。
  - 后端：`core.Message` 与 bridge 帧/replyCtx 透传 `SessionID`；引擎消息入口改为 `FindByID(msg.SessionID)` 优先路由，缺失才 `GetOrCreateActive(session_key)`——点开指定历史会话即落在该会话；`/new` 为 web 平台铸造全新 key（`core.MintWebSessionKey`），新会话从 key 层面独立；管理 API 对遗留共享 `wc-...` key 在返回时读时改写为 `conv-legacy-<id>`（存储不变），旧会话也立即隔离。
  - 测试：新增 `TestMintWebSessionKey_ShapeAndUniqueness`、`TestDistinctWebConversationKeysYieldDistinctSessions`。

## v1.1.15 (2026-08-28)

### Added

- **Web 聊天支持上传图片 / 文件**：聊天输入框新增「附件」按钮，可选择一张或多张图片/普通文件。图片通过 bridge `images` 帧发送（多模态 agent 如 claudecode / codex / pi / gemini 可直接视觉理解）；普通文件通过 bridge `files` 帧发送，落到 `<work_dir>/.heron-connect/attachments/` 并把绝对路径追加到 prompt（所有 agent 均可用工具读取）。支持纯附件发送（无文本仅附件）、已选附件缩略图/文件 chips 预览与移除，单个文件前端限制 10MB（超限提示并跳过）。纯前端改动，复用既有 bridge `message` 帧与后端落盘管线，无需新增配置项。补充 5 种语言（en/zh/zh-TW/es/ja）的上传相关文案。

## v1.1.14 (2026-08-27)

### Added

- **会话重命名 + 置顶/取消（聊天页 + 会话列表）**：
  - 后端：`core.Session` 新增 `Pinned` 字段并持久化到快照（同时修复 `saveLocked` deep-copy 漏拷 `NameAuto` 的潜在 bug）；新增 `SessionManager.SetSessionMeta(id, name, pinned)`（重命名会清除 `NameAuto` 标记，防止自动标题覆盖用户自定义名）；管理 API 新增 `PATCH /projects/{proj}/sessions/{id}`（body 支持 `name` / `pinned`），会话列表与详情响应均新增 `pinned` 字段。
  - 前端：`sessions.ts` 新增 `pinned` 字段与 `updateSession()` 封装，新增公共 `sortSessions()`（置顶会话排前，再按最近更新）；新增 `RenameSessionModal` 重命名弹窗；聊天页头部新增重命名 + 置顶/取消按钮；聊天页会话抽屉（`SessionDrawer`）与独立会话列表页（`SessionList`）的每行/每卡新增重命名与置顶操作；所有会话列表改用 `sortSessions` 排序，置顶会话置顶显示。

## v1.1.13 (2026-08-27)

### Added

- **文件浏览器支持把文件地址插入到输入框**：底部操作栏新增「插入地址」按钮（与 Download 并排），点击把当前预览文件的相对路径（相对项目 `work_dir`）插入到聊天输入框，方便在消息中引用 agent 生成的文件。相对路径与 agent 的工作目录一致，回复时 heron-connect 会自动链接化。

## v1.1.12 (2026-08-27)

### Fixed

- **切换预览文件时旧的文本/数据残留导致重复渲染**：`FileContentView` 的 `useEffect` 仅在开头重置 `state/error`，`text` / `dataUrl` / `contentType` 仍保留上一次的值。从 md 文件切到图片时，图片走 `dataUrl` 分支但旧 md 的 `text` 仍非空，触发 `<pre>` 与 `<img>` 同时渲染——在 `FilePreview` 抽屉中出现「图片预览 + 文件预览」两个区域。修复：在 effect 开头显式 `setText('')` / `setDataUrl('')` / `setContentType('')` 清空所有展示状态后再加载。同时修复项目文件浏览器详情视图的同源问题。

## v1.1.11 (2026-08-27)

### Fixed

- **文件浏览器 / 预览抽屉暗色亮色模式对比度优化**：暗色主题下抽屉背景由接近纯黑的半透明改为明确深灰（`#1f2228`），增强边框（`border-white/0.12`）与阴影，避免抽屉与页面背景撞色导致边界消失；下拉菜单暗色背景改为 `#2a2d34` 形成层级；代码区显式设置文字色（`text-gray-800 dark:text-gray-100`）提升可读性；图标/箭头/计数器/次要文字统一 `gray-500 dark:gray-400` 并加强 hover 反馈；空目录/不可预览/加载等提示补齐暗色文字色。

## v1.1.10 (2026-08-27)

### Added

- **项目文件浏览器**：聊天页头部新增「项目文件」入口，点开后从右侧滑出抽屉浏览整个项目 `work_dir`。主视图始终预览文件（复用文件阅读能力），顶部面包屑展示目录地址，点击弹出下拉菜单选择当前目录的文件/子目录/上一级；左右 `◀▶` 按钮仅在同目录的文件间切换（跳过目录），底部提供下载。后端 `GET /api/v1/files/<project>/<dir>` 扩展为：路径为目录时返回 JSON 目录列表（`path` + `entries`，目录在前文件在后按名排序，非递归），根目录（空路径）也可列出；复用既有 token 鉴权与路径穿越防护，仅暴露项目 workDir 内文件。

## v1.1.9 (2026-08-27)

### Added

- **Web 可点击阅读/下载 agent 生成的本地文件**：这是 Web 特有的能力——回复消息里的本地文件引用会被改写为可点击链接，点击后从右侧滑出预览抽屉：能阅读的类型就地渲染（文本/代码/markdown/json、图片、pdf、音频/视频），不能阅读的类型给出下载按钮。文件通过新增的带鉴权 + 路径穿越防护的管理路由 `GET /api/v1/files/<project>/<相对路径>` 提供（按 project 的 `work_dir` 解析根目录，`?download=1` 强制附件下载）。缺目录前缀的文件引用（如只写 `app.ts` 实际在 `src/app.ts`）会按「唯一同名文件」递归补全，歧义或不存在则不生成链接，避免死链。仅在 web/bridge 平台生效，wecom/feishu 等其它平台行为不变；无需新增配置项。

## v1.1.8 (2026-08-27)

### Added

- **平台级空闲会话切换覆盖**：`[[projects.platforms]]` 条目新增 `reset_on_idle_mins`，可仅对单个平台覆盖项目级空闲切换开关（`0` = 该平台禁用切换，其余平台沿用项目级值）。典型场景：虚拟 `type = "web"` 管理后台会话永久保留（`reset_on_idle_mins = 0`），而同一项目的企微 IM 仍保留项目级 `720` 分钟切换。keyed by 小写平台类型，与既有 `platformDisplayOverrides` 约定一致；启动与热重载均生效。新增 `config.PlatformConfig.ResetOnIdleMins`（含 `>= 0` 校验）、`Engine.SetPlatformResetOnIdleOverrides` / `resolveResetOnIdleForPlatform`，及 core/config 单测与配置示例文档。

## v1.1.7 (2026-08-26)

### Fixed

- **子 agent 会话 id 顶替父会话 id 致 resume 空转（根因修复）**：codebuddy stream-json 模式下，子 agent 派生时 CLI 会再发一条 `system/init` 事件（携带子会话 id），适配器无条件接受所有 init → 顶层会话 id 被子 id 覆盖 → turn 结束时引擎把子 id 持久化为 `agent_session_id` → 下一条消息 `--resume` 子 id，而子会话没有独立 `.jsonl`（ENOENT）→ CLI 静默退出，turn 空转结束（tools=0、tokens=0、仅 "(空响应)"）。现在 codebuddy 只接受**进程内第一条 init** 作为顶层会话 id（`shouldTrackInitSessionID`），子 agent 的 init 仅记 debug 日志；qoder 同样修复（原先任意事件的 session_id 均无条件覆盖）。ACP 路径不受影响（子事件按 parentToolCallId 标记，不改写跟踪 id）。
- **污染绑定自愈（兜底）**：适配器静默退出错误携带 `EventMetadataSessionUnrecoverable` 标记并标记会话 dead；引擎识别后 `DetachAgentSession()`（旧 id 记入 `past_agent_session_ids` 可追溯）→ 下一条消息自动从全新会话开始，不再永久卡死。存量被污染的会话升级后会失败一次随即自愈；普通瞬时错误不触发解除。回归测试以事故真实 id（顶层 `dc918b77` / 子 `d492df45`）为断言。

## v1.1.6 (2026-08-26)

### Fixed

- **codebuddy/qoder 零输出退出不再静默（诊断盲区修复）**：CLI 子进程干净退出（exit 0）且 stdout 零输出时，旧路径把 stderr 直接丢弃并发出空 EventResult——用户只看到 "(空响应)" 而 turn 看似成功，真实原因（`--resume` 失效、认证/网络静默失败等）无从排查。现在：stderr 内容记入日志；零输出退出上抛显式 `EventError`（有 stderr 时透传内容，经引擎 sanitize 后用户可见明确报错）。codebuddy 与 qoder 同构修复，新增 `exitFallbackEvent` 分支矩阵单测。

## v1.1.5 (2026-08-26)

### Fixed

- **Web 切换会话后工具进度失联**：turn 进行中切到其他会话再切回时，进度预览消息已随前端 state 被 history 覆盖，后续 `update_message` 因 `preview_handle` 失配被静默丢弃——新工具调用完全不可见，只能等 turn 结束收最终回复。现在失配时改用 `update_message` 携带的全量进度内容新建消息挂回该 handle：切回后下一个工具事件即重现完整进度（旧+新工具），并继续实时更新；turn 结束照常 finalize，已结束的进度不会被误复活。

## v1.1.4 (2026-08-26)

### Added

- **会话执行状态展示（多会话并行可见）**：管理 API 会话列表/详情新增 `running`（前台 turn 或后台 reader 活跃）与 `waiting_permission`（权限确认等待中）字段；Web 会话抽屉、聊天页头部、Sessions 页、项目对话卡片均显示「执行中 / 等待授权」状态徽标，5 秒轮询刷新。
- **Web 工具进度完整展示**：Web 注册时声明 `progress_max_entries: 0`（不限），解除后端 coalesced 进度默认 10 条截断——该上限本为 IM 平台消息尺寸所设，Web 走 WebSocket 无此限制。截断场景下可见条目按真实序号编号（带丢弃偏移），消除 "9. 🔧 工具 #18" 这类窗口序号与真实序号错位。
- **子代理工具标记**：`tool_messages` 开启时，子 agent（Agent 工具派生）的工具调用/结果显示 `↳` 前缀，与主 agent 动作一眼区分；标记嵌于工具名位置，不影响 WeCom/Feishu 的 `🔧 **` 前缀解析。

### Fixed

- **Web 消息复制在非安全上下文失效**：通过 `http://IP:端口` 访问时 `navigator.clipboard` 不可用，旧实现静默抛错、点击无任何效果。现降级为隐藏 textarea + `execCommand('copy')` 同步复制（保留用户手势），按钮改为诚实三态反馈（✓ 成功 / ✗ 失败），并常显低透明度替代 hover-only。

## v1.1.3 (2026-08-26)

### Fixed

- **codebuddy 适配器：`-` 开头的 prompt 不再被 CLI 拒绝（自定义命令修复）**：codebuddy CLI 的 `-p` 是布尔开关、prompt 为位置参数，此前 heron 把 prompt 直接拼在 `-p` 后，凡以 `-` 开头的内容（如执行 `/audit` 等自定义命令时整个 `.md` 文件的 YAML frontmatter 以 `---` 开头）都会被 CLI 解析成选项名，报 `error: unknown option '---\n...'` 后进程 exit 1，无任何 result。现在参数构造改为所有选项在前、`--`（end-of-options 分隔符）之后紧跟 prompt，任意内容（含 frontmatter、用户 `-` 开头消息）均可原样传递。附带 `launchArgs` 单元测试。

## v1.1.0 (2026-08-26)

### Added

- **会话自动标题（IM 会话在 Web 端可区分）**：企微等 IM 创建的会话此前在 Web 管理后台标题全部显示群名/用户名（chat 级共享的 UserMeta），同一群/用户的多个会话无法区分。现在首轮对话完成后自动生成会话级标题——**优先使用 agent 后端自带的会话摘要**（ACP session Title、claudecode/codex 的 summary，按 AgentSessionID 匹配），**兜底使用首条用户消息截断（30 字）**（codebuddy 等无 ListSessions 的 agent）。自动标题异步写入，不阻塞回复投递；写入前重查占位名，与用户此刻的手动命名不冲突。
- **配置项 `auto_session_title`**：按项目关闭自动标题，默认 true。用户手动命名（`/new <名称>`）永远不会被覆盖。
- **Web 会话来源标识**：会话卡片主标题显示会话名，次要 Badge 显示来源（user_name/chat_name）；标题 fallback 链统一为 name → user_name → chat_name → ID 截断（会话列表、抽屉、聊天页三处一致）。

### Fixed

- **Web 端不再显示占位会话名**：管理后台会话列表/详情接口把占位名（"default"/"session"）归一化为空，前端回退到有意义的标题；详情接口补发 `user_name`/`chat_name` 字段。
- **自动标题与自定义名索引隔离**：新增 `Session.NameAuto` 持久标记，防止 agent 切换（`InvalidateForAgent` 后 `CompareAndSet` 再次成功）时自动标题被误提升进 IM `/list` 的自定义名索引（sessionNames），该索引语义保持"仅用户手动命名"。

## v1.0.21 (2026-08-25)

### Fixed

- **`/new` 不再清空旧会话的历史与 agent_type（Web 会话列表可见性修复）**：`/new`（IM）与 Web 的强制新会话原来会同时清空旧活跃会话的 `history` 和 `agent_type`，导致旧会话在 Web 列表里变成空壳、不可见/不可追溯。改为只 `DetachAgentSession`（仅清掉可恢复的 `agent_session_id`，旧 id 记入 `past_agent_session_ids`），保留历史、类型、名称。旧会话作为"过往对话"继续可被浏览与检索。
- **Web 多浏览器/多机器同时登录会话串号修复**：多个 Web 客户端共用同一 `session_key=bridge:web-admin:<project>`，会在 `agent_session_id` 绑定上互相覆盖，触发 `interactive session mismatch → recycling → kill` 空响应。改为按连接隔离：`bridge:web-admin:<project>:<connID>`，每个浏览器/标签页/机器各自独立会话（与 IM 按用户隔离一致）。

## v1.0.20 (2026-08-25)

### Added

- **Web 聊天回复复制自动剥离运行时页脚**：最终回复气泡的复制按钮在复制时剥离末尾 `*model · usage · path*` 运行时页脚，只复制正文。

### Changed

- **Web 执行中显示红色暂停按钮**：Agent 处理中（typing 或消息 streaming）输入框保持可点击，发送按钮变为红色方块暂停按钮，点击自动发送 `/stop` 终止执行；执行中按回车不再误发新消息。
- **Web/bridge 的 tool/thinking 进度不再裁剪**：新增可选能力接口 `MessageSizeLimitProvider`。IM 平台（feishu/discord 等）声明自身单条消息长度上限（默认 4000）后保持原裁剪行为；Web（bridge，经 WebSocket 传输无单条长度限制）不实现该接口，tool/thinking 合并气泡保留全部内容，不再被 3800 字符截断。属平台能力对齐，无需为 Web 单独配置。

## v1.0.19 (2026-08-25)

### Fixed

- **Web 聊天输入法（IME）回车误发**：中文拼音等输入法组合期间按回车（选词/确认字母）会误触发发送半成品。发送分支增加 `e.nativeEvent.isComposing` 判断，组合未结束时忽略回车，组合结束后回车才真正发送；移动端/英文输入不受影响。

## v1.0.18 (2026-08-25)

### Changed

- **Web favicon 替换为 heron icon**：源 `icon.png`（1024×1024，340KB）缩放为 64×64 PNG（6.2KB），删除旧 `favicon.svg`，`index.html` 改为引用 `/favicon.png`。全仓无其他位置引用该图标（无 PWA manifest / Go embed 依赖）。

## v1.0.17 (2026-08-25)

### Fixed

- **Web 聊天窗口 PC/移动端高度分开 + 顶栏按路由自动收起**：
  - 消息历史区 `max-h` 改为响应式：移动端 `calc(100vh - 136px)`、PC 端（`md:` 及以上）`calc(100vh - 192px)`，修复 PC 端消息区被压窄的问题。
  - 顶部栏收起状态按路由默认：移动端进入 `/chat` 自动收起（聊天区占满高度），离开聊天回到其他页面自动展开，无需手动点收起/展开。桌面端收起 UI 本就 `md:hidden`，不受影响。

## v1.0.16 (2026-08-25)

### Fixed

- **Web 聊天窗口交互细节修正（用户实测反馈）**：
  - 聊天根容器去掉 `px-4 md:px-6` 水平内边距，聊天区铺满宽度不再显窄。
  - 消息历史区加 `px-2`（仅历史记录左右留白，顶部栏与输入框不加）及 `max-h-[calc(100vh-124px)]`，确保只在可视范围内滚动。
  - **横向溢出封死**：消息历史容器加 `overflow-x-hidden`，气泡加 `min-w-0 break-words`，长 URL/无空格长串自动换行；代码块与 Markdown 表格仍各自在气泡内 `overflow-x-auto` 单独横滚，不波及窗口。
  - **顶部栏收起浮层（两层）对齐**：收起后浮层簇由 `left-2` 改 `right-2`（右上角），其 `⋯` 下拉由 `left-0` 改 `right-0` 向右展开，文字不再被屏幕左缘裁掉。展开态移动端 `⋯` 下拉本就 `right-0`，保持一致。

## v1.0.15 (2026-08-25)

### Fixed

- **Web 聊天页滚动区域修正**：此前聊天页 `<main>` 自身带 `overflow-y-auto`，导致长会话时顶部栏与输入框随消息一起整体滚动，难以稳定停在顶部/底部。现在聊天路由下 `<main>` 改为 `overflow-hidden` 的固定高度列，消息列表成为**唯一滚动区**（顶部栏、输入框 `shrink-0` 固定）；ChatView 根容器补 `px-4 md:px-6` 保持原有左右边距。其他页面滚动行为不变。

## v1.0.14 (2026-08-25)

### Added

- **Web 移动端顶部栏整体收起（两层结构）**：针对移动端「顶部栏占太多垂直空间」的反馈，桌面端布局与交互完全不变。
  - 顶部栏在移动端（`<md`）新增「收起」按钮（chevron-up），点击后整栏从布局中移除，聊天窗口占据满高；聊天记录仍是唯一的滚动区域（头部 + 输入框 `shrink-0`），滚动行为符合预期。
  - 收起后在左上角保留一个**浮层按钮簇**（`fixed top-2 left-2 z-30`），保持两层入口都可达：汉堡（导航，第 1 层）+ ⋯ kebab（刷新/语言/主题/退出登录，第 2 层）；kebab 下拉底部含「展开」按钮可还原整栏。
  - 桌面端（`md:` 及以上）保持原有的内联 4 个工具按钮 + 无收起按钮，行为不变。
  - 5 个语言包补充 `common.more` / `common.theme` / `common.collapse` / `common.expand`。

## v1.0.13 (2026-08-25)

### Added

- **Web 移动端自适应（一套代码）**：针对移动端体验差的痛点做纯响应式优化，桌面端布局与折叠行为完全不变。
  - 侧边栏在桌面端（`md:` 及以上）保持原有固定栏 + 折叠逻辑；移动端改为**左滑 off-canvas 抽屉**，由 Header 汉堡按钮（`md:hidden`）打开、背景遮罩关闭，路由切换自动收起。
  - `Layout` 主区内边距 `p-6` → `p-4 md:p-6`（窄屏省空间）。
  - `ChatView` 根容器 `h-[calc(100vh-8rem)]` → `flex-1 min-h-0`（消除裁剪/双重滚动）；消息列表 `py-6` → `py-4 md:py-6`；气泡内边距与用户气泡宽度在移动端加宽（`max-w-[85%] sm:max-w-[70%]`）；头部标题 `min-w-0` + `truncate` 防止长项目名挤压状态徽标。
  - 命令面板 `w-80` 加 `max-w-[calc(100vw-1rem)]`、会话抽屉 `w-80` 加 `max-w-[90vw]`，与 `CommandResultPanel` 一致，避免 375px 屏溢出。
  - Markdown 表格加 `overflow-x-auto` 横向滚动包裹，避免窄气泡内表格溢出。
  - **对话界面（`/chat`）不再展示底部 copyright footer**，其他页面照常显示。
  - 5 个语言包补充 `common.menu`（汉堡按钮 aria-label）。

## v1.0.12 (2026-08-25)

### Fixed

- **Web 思考/工具过程执行后保留展示**：此前 Web 端在工具执行完毕（或整轮结束）后，思考过程与工具调用会「消失」。根因是后端对 `web` 平台（未声明 `delete_message` 能力）把思考/工具作为 `preview_start` + `update_message` 发送、且从不删除；而前端旧的 `reply`/`reply_stream`(done) 处理逻辑用 `findIndex(m => m.streaming && m.role === 'assistant')` 找到的第一个流式消息恰好是思考/工具进度预览，于是被最终答案「就地替换」掉。现在最终答案只会更新/追加**没有 `previewHandle` 的**答案占位消息，绝不覆盖思考/工具进度预览；并在答案到达时把仍在流式的进度预览置为完成态（停止脉冲），使其稳定保留在聊天历史中。
- **新增回归测试** `TestBridge_WebThinkingToolPersist`：用 Web 前端的真实能力集驱动整轮交互，断言思考/工具内容以 `preview_start`+`update_message` 下发、无 `delete_message`、最终答案以独立 `reply` 下发，从后端侧坐实上述修复。

## v1.0.7 (2026-08-24)

### Fixed

- **ACP agent 支持 Skills 目录识别**：`type = "acp"` 且 `command = "codebuddy"`（如 `codebuddy --acp`）的项目此前在 Web「技能」页面永远看不到任何 skill，因为通用 ACP adapter 没有实现 `SkillProvider` 接口。现在会根据 `command` 识别出底层 CLI 并扫描对应的 `.codebuddy/skills` 目录（项目级 + 用户级），与专用 `type = "codebuddy"` agent 行为一致。
- **CodeBuddy 模型列表反映 `.codebuddy/models.json`**：`type = "codebuddy"` 与 `type = "acp"`（`command = "codebuddy"`）两种接入方式的 `AvailableModels()` 此前是硬编码的静态模型列表，不反映用户在 `models.json` 里自定义的模型。现在会按 CodeBuddy Code 官方文档的优先级（项目级覆盖用户级，`availableModels` 白名单过滤）合并解析 `~/.codebuddy/models.json` 与 `<workDir>/.codebuddy/models.json`，读取失败时回退到内置列表。ACP 场景下仅当 ACP 协议握手未上报任何模型时才触发该回退，协议上报的模型列表始终优先。

## v1.0.6 (2026-08-24)

### Added

- **Web 会话列表新增搜索与创建**：`/sessions` 会话列表页新增按会话名称/用户/消息内容搜索,并支持直接创建新会话(选择项目 + 可选命名),创建后跳转到聊天窗口即可对话。
- **新增 `Engine.ForceNewSession`**：管理 API `POST /projects/{name}/sessions` 现在会真正创建一个全新会话(此前该接口只会返回已存在的活跃会话,不会新建)。

### Fixed

- **统一聊天窗口实现**：删除功能阉割的重复组件 `SessionChat.tsx`,`/chat` 与 `/sessions` 列表现在都指向同一个 `ChatView` 聊天窗口(支持斜杠命令面板、命令结果卡片),`ChatView` 新增可选会话 ID 路由参数(`/chat/:project/:id`)以支持直达指定会话。
- **品牌残留清理**：Codex RPC 的 `clientInfo.title` 与 Web 侧边栏品牌文字中残留的 "CC-Connect"/"CC" 改为 "Heron Connect"/"HC"。

### Changed

- **导航文案调整**：侧边栏"对话"改为"项目对话",以区分按项目分组的对话列表与跨项目的会话列表("会话")。

## v1.0.5 (2026-08-21)

### Added

- **恢复 Web 管理后台**：重新加入内嵌 React 前端（项目管理、会话监控、定时任务编辑、Provider 管理、聊天界面，支持中/英/繁中/日/西多语言），并恢复 `heron-connect web` 命令与聊天内 `/web setup`、`/web status` 命令。Web 后台在未使用 `no_web` 构建标签时随二进制编译（`make build` 默认包含，`make build-noweb` 不包含）。

### Fixed

- **补全命令描述**：为 `web`、`tts`、`whoami`、`workspace`、`heartbeat`、`cancel` 六个内置命令补齐 5 语言描述（此前在 bot 菜单/帮助卡片中会回退为原始命令名），并将 `/web` 加入帮助卡片的系统分组。

### Changed

- **文档补充**：在 README 与 `config.example.toml` 中补充 Web 管理后台的使用说明与 `[management]`/`[bridge]` 配置说明。

## v1.0.4 (2026-08-20)

### Changed

- **版本号占位**：v1.0.4 发布时源码未包含 Web 管理后台，相关能力顺延至 v1.0.5 一并发布。

## v1.0.3 (2026-08-17)

### Changed

- **Cron shell 任务全程静默**：shell 类型的 cron 任务不再发送「开始通知」`⏰ desc` 和「进行中」`⏰ ⏳` 进度消息，完全由脚本决定是否推送——仅在脚本有实际 stdout 输出或失败/超时时才发送结果消息。

## v1.0.2 (2026-08-17)

### Changed

- **Cron shell 任务空输出不再推送消息**：shell 类型的 cron 任务执行成功且 stdout 无输出时，不再发送 `✅ (no output)` 消息，改为静默完成；仅当脚本有实际输出或失败时才推送结果。由脚本决定是否发送消息。

## v1.0.1 (2026-08-13)

### Changed

- **品牌更名为 heron-connect**：项目从 heron-connect 更名为 heron-connect，npm 包改为 `@qinghuangniao/heron-connect`，二进制/命令、数据目录、GitHub 仓库与 Go module 路径全部同步更新。
- **移除 Web 前端**：删除内嵌 React 前端与 `heron-connect web` 命令，保留 HTTP Management API。
- **修正 CodeBuddy 安装包名**：从错误的 `@anthropic-ai/codebuddy-code` 更正为腾讯官方的 `@tencent-ai/codebuddy-code`。

## v2.0.6 (2026-08-12)

### Added

- **企微引用消息标注**：当用户引用（quote/reply）消息时，为引用原文添加 `[引用消息]` 前缀，使模型能够区分引用内容与用户当前输入；文本和语音引用均支持。

### Changed

- **ACP client 版本号**：ACP `initialize` 中的 `clientInfo.version` 不再硬编码，改为读取编译时注入的版本号，与主程序版本一致。

## v2.0.5 (2026-08-12)

### Fixed

- **ACP 子 Agent `_meta` 解析位置**：将 `parentToolCallId` / `parentToolUseId` 的解析优先级改为先读 `params.update._meta`（ACP 协议实际位置），再回退 `params._meta`，修复 `tool_messages = false` 仍展示子 Agent 内容的问题。
- **启动日志版本号**：`heron-connect is running` 日志增加 `version` 字段，便于从日志确认实际运行的版本。

## v2.0.4 (2026-08-11)

### Added

- **`cron_data_dir` 配置**：在 `[cron]` 段新增 `cron_data_dir` 字段，可显式指定 cron `jobs.json` 的存储目录；空值时回退到顶层 `data_dir`，保持向后兼容。支持相对路径（基于进程工作目录解析），方便多环境部署。

### Docs

- **IM 群聊会话隔离说明**：新增 `docs/session-isolation.zh-CN.md`，说明各平台群聊的会话隔离/共享规则、`share_session_in_channel`、`thread_isolation` 及选型建议。

## v2.0.3 (2026-08-11)

### Fixed

- **ACP 子 Agent 元数据兼容**：同时支持 CodeBuddy 实际使用的扁平字段 `_meta["codebuddy.ai/parentToolCallId"]` 与原有嵌套字段 `_meta["codebuddy.ai"]["parentToolUseId"]`；扁平字段存在时优先使用，确保实际 ACP 通知中的子 Agent 事件能被正确识别和按 `tool_messages` 控制显示。

## v2.0.2 (2026-08-10)

### Fixed

- **ACP 子 Agent 显示控制**：识别 CodeBuddy ACP `Agent` 工具调用及其关联的子 Agent 事件；`tool_messages = false` 时隐藏子 Agent 的文本、思考和工具细节，同时保留主 Agent 回复。
- **企微 WebSocket 长回复**：流式预览使用 20,480-byte 内容上限，并保留安全展示余量；超出预览预算后实时续发后续消息，不再插入“内容较长”提示。
- **企微流式格式与投递可靠性**：分段保持 UTF-8 边界和 Markdown 代码围栏完整；ACK 超时不再被视为已投递；终态帧提交后阻止旧的预览和工具进度更新覆盖最终回复。
- **企微工具进度**：工具开始或完成时可建立或复用流式预览，使工具进度与已有回复共同展示，并在最终回复中清除进度区域。

### Tests

- 增加 ACP 子 Agent 标记、嵌套关系和 `tool_messages` 显示控制的覆盖。
- 增加企微流式 UTF-8、字节上限、代码围栏续传、分段失败重试、终态屏障和工具进度的回归测试。

## v2.0.1 (2026-08-04)

**New agent + model refresh**: Adds `codebuddy` headless CLI driver, completes the `cmd/cc-connect` → `cmd/heron-connect` directory rename, refreshes stale model lists across all agents and provider presets.

### Added

- **`type = "codebuddy"` agent**: Headless stream-json CLI driver (`codebuddy -p <prompt> --output-format stream-json`), following the same per-turn spawn pattern as qoder/gemini/kimi. Supports `mode`, `model`, `SkillDirs`, `MemoryFileProvider`, and `ContextCompressor`. Includes example config (`examples/feishu-codebuddy.toml`).

### Changed

- **`cmd/cc-connect` → `cmd/heron-connect`**: Directory renamed to complete the v2.0.0 branding migration.
- **Model lists refreshed across all agents**: `gemini` adds `gemini-3.5-flash`; `kimi` adds `kimi-k3`; `opencode` updates `gpt-4o` → `gpt-5.4`; `codex` adds `gpt-5.4`/`gpt-5.4-mini`; `cursor` fallback models updated.
- **`provider-presets.json`**: All Claude presets now default to `claude-sonnet-5`; Gemini presets default to `gemini-3.1-pro-preview` with `gemini-3.5-flash`.
- **Codex docs**: Added third-party provider examples (DeepSeek, MiniMax) with `wire_api` guidance in `examples/feishu-codex.toml` and `config.example.toml`.

### Fixed

- **codebuddy model naming**: Fixed dotted (`claude-sonnet-4.6`) → dashed (`claude-sonnet-4-6`) to match rest of repo.
- **Stale model IDs in tests**: Updated `claude-opus-4-7` → `4-8`, `kimi-k2` → `k3`, `gemini-2.5-*` → `3.1-*` across test fixtures.

## v2.0.0 (2026-07-31)

**Breaking branding change**: All user-facing log/output strings renamed from `cc-connect` to `heron-connect`. Binary filename, GitHub release assets, updater APIs all switched to the fork's own identity.

### Breaking

- **Binary renamed**: Go binary output changed from `cc-connect` to `heron-connect`. Makefile `APP`, npm wrapper scripts (`run.js`, `install.js`, `release-assets.js`), and release asset naming all updated accordingly.
- **GitHub release assets renamed**: `cc-connect-v2.0.0-darwin-arm64.tar.gz` → `heron-connect-v2.0.0-darwin-arm64.tar.gz`.
- **All CLI help/output text renamed**: `Usage: cc-connect [flags]` → `Usage: heron-connect [flags]`, all examples, error messages, daemon status messages, platform setup prompts updated across ~30 Go files.
- **Log message renamed**: `"cc-connect is running"` → `"heron-connect is running"`.
- **Agent system prompt renamed**: Agent-visible context (system prompt, sender markers, instruction marker) uses `heron-connect` instead of `cc-connect`.
- **Daemon service renamed**: Systemd unit description `cc-connect` → `heron-connect`, launchd label `com.cc-connect.service` → `com.heron-connect.service`, service name const `cc-connect` → `heron-connect`.
- **ACP session names renamed**: ACP `clientInfo.name` and session titles use `heron-connect`.
- **i18n strings renamed**: All localized help/status strings across 5 languages updated.
- **Weixin channel version renamed**: `cc-connect-weixin/1.0` → `heron-connect-weixin/1.0`.
- **Windows daemon script renamed**: `cc-connect-daemon.ps1` → `heron-connect-daemon.ps1`.

### Changed

- **Updater repo URLs switched from upstream to fork**: `CheckForUpdate` and `SelfUpdate` in `core/updater.go`, plus CLI `update` command in `cmd/heron-connect/update.go`, now query `janostudio/heron-connect` instead of `chenhg5/cc-connect` / `cg33/cc-connect`.
- **npm package version sync fixed**: `syncNpmPackageVersion` now uses `strings.Contains` for scoped package `@qinghuangniao/heron-connect` name matching.

### NOT changed (preserved for compatibility)

- **Go import paths**: `github.com/chenhg5/cc-connect/...` unchanged.
- **`.heron-connect` data directory**: Already had `-qhn` suffix, unchanged.
- **npm global command**: `heron-connect` unchanged (already correct).

### Why v2.0.0

This is a semver-major bump because:
1. The `ServiceName` const and launchd label change means existing daemon installations need re-install.
2. The agent system prompt change means agents using memory files with old `cc-connect` instructions will get them refreshed on next run.
3. The updater URL change means the auto-update path switches from upstream to the fork — users on old versions won't see updates from the new repo.

### Files changed (35 files)

`agent/acp/`: list_sessions.go, session.go
`cmd/heron-connect/`: main.go, cron.go, send.go, daemon.go, provider.go, feishu.go, weixin.go, sessions.go, update.go, relay.go, session_id.go, config_cmd.go, doctor_runas.go, instance_lock.go, web.go
`core/`: engine.go, engine_bind_cmds.go, i18n.go, interfaces.go, runas_check.go, updater.go, web_manager.go
`daemon/`: manager.go, systemd.go, launchd.go, windows.go
`platform/weixin/`: client.go
`npm/`: run.js, install.js, release-assets.js
`Makefile`
Test files: update_test.go, engine_test.go

## v1.4.9 (2026-07-29)

Personal fork session idle reaper, WeCom rate-limit tracking, reassurance messages, token usage fix, and log diagnostics hardening for `@qinghuangniao/heron-connect`.

### Notes

- **Session idle reaper (360min)**: Added background goroutine `startSessionReaper` that periodically scans `interactiveStates` and kills agent processes that have received no events for longer than `resetOnIdle` (default 360 min, configurable via `reset_on_idle_mins`). This prevents zombie ACP subprocesses from accumulating. The reaper uses `lastEventTime` (updated on every agent event) with `turnStartTime` fallback. Disabled when `resetOnIdleMins = 0`.

- **WeCom per-chat rate-limit tracking**: Added `chatRateTracker` in `platform/wecom/rate_tracker.go` that counts sends per chatID with 1-min and 1-hour sliding windows. Before each `aibot_respond_msg` and `aibot_send_msg` call, the tracker checks against WeCom limits (30/min, 1000/hour per chat) with configurable buffer (5/min, 50/hour). If approaching limits, sends are throttled with a wait. After successful ack, the send is recorded.

- **WeCom 846607 retry with exponential backoff**: `writeAndWaitAck` now retries rate-limited sends (errcode=846607) up to 3 times with 3s/6s/12s backoff. Error 846608 (stream expired) is detected and not retried — returns immediately.

- **Reassurance messages during long waits**: Added a 1-minute timer in `processInteractiveEvents` that sends "⏳ 正在处理您的请求..." via stream preview when no agent output has been received. Uses WeCom's full-replacement stream semantics (`aibot_respond_msg`), so reassurance text is automatically replaced when real output arrives. No new messages are created — only existing stream content is updated.

- **Token usage extraction fix**: `maybeAbsorbUsageUpdate` now parses `_meta.usage.prompt_tokens` → `InputTokens` and `_meta.usage.completion_tokens` → `OutputTokens` from ACP `usage_update` notifications. `acpSession.Send()` reads the `usageSnapshot` and populates `EventResult.InputTokens`/`OutputTokens` before emitting, so `turn complete` logs now show actual token counts instead of always 0.

- **Graceful stop logging**: `acpSession.Close()` now logs per-phase elapsed time (stdin close, SIGTERM, SIGKILL) with `session_id`. Changed `process exited cleanly` from WARN to INFO (normal exit is not a warning).

- **Log diagnostics hardening**: Added `session_key`, `platform`, `msg_id` to 15+ error/warn logs in `engine_turn.go` (agent error, prompt send, rich card send, streaming card finalize, channelClosed). Added `session_key`, `platform`, `user`, `request_id`, `tool` to permission error logs in `engine.go`. Added `chat_type` to WeCom send errors. Standardized `"err"` → `"error"` key naming across codebase. Upgraded streaming preview degradation from Debug to Warn with platform name.

### Tests

- `agent/acp/session_test.go`: 4 new tests (`TestMaybeAbsorbUsageUpdate_*`) — parses meta usage, legacy format, non-usage update, zero total_tokens fallback.
- `core/engine_test.go`: 6 new tests (`TestReapIdleSessions_*`) — kills idle, skips active, skips dead, skips nil agent, disabled when zero, falls back to turnStartTime.
- `platform/wecom/websocket_test.go`: 10 new tests (`TestChatRateTracker_*`, `TestWriteAndWaitAck_StreamExpiredNoRetry`, `TestIsErrCode`) — rate tracking, cleanup, concurrent access, error code detection, stream expired no-retry.

### Docs

- `docs/wecom-optimization.md`: Full optimization plan with problem analysis, implementation details, test cases, and configuration.
- `.codebuddy/plans/stellar-thunder-newton-BxOjesy5.md`

## v1.4.8 (2026-07-23)

Personal fork session switch / list fix, error sanitization, and `/list` fallback hardening for `@qinghuangniao/heron-connect`.

### Notes
- **Fix `/list` and `/switch` user isolation**: `sessionsFromSessionManager` previously used `AllSessions()` (cross-user). Changed to `ListSessions(userKey)`, scoped to `msg.SessionKey`. Added the same fallback in `cmdSwitch` so `/switch` works after restart when the agent backend reports no sessions (ACP without `session/list`).
- **`/list` shows last user message as summary**: fallback path now fills `MessageCount=len(History)` and `Summary` from the last `role=="user"` entry (truncated to 30 runes), making sessions distinguishable after restart.
- **EventError desensitization**: all 4 code paths that relay agent errors to IM users (foreground EventError, unsolicited EventError, `Send` error, dropped-queue notifications) now route through `sanitizeAgentError` → `sanitizeAgentErrorMessage`. The function returns localized i18n messages for known patterns (`Session not found` → `MsgSessionNotFound`, quota/rate-limit → `MsgModelQuotaExceeded`, ACP internal errors → `MsgAgentInternalError`, process exits → `MsgAgentProcessExited`) and default-denies everything else to a generic `MsgAgentInternalError`. Raw errors remain in logs and hooks only.
- 3 new i18n keys: `MsgAgentInternalError`, `MsgAgentProcessExited`, `MsgAgentUnsupportedMethod` (5 languages each).
- **Fix pre-existing flaky `TestGetModelAndReasoningEffort_FromRuntimeConfigWhenUnset`**: shell mock pattern `*"method":"initialize"*` incorrectly matched `"initialized"` notification, spawning unnecessary `printf|sed` subprocesses under load. Changed patterns to `*"method":"initialize","*` / `*"method":"config/read","*` and moved `id` extraction inside case branches. Bumped test timeout to 5 s.

### Tests
- `TestSessionsFromSessionManager_*` updated for `userKey` parameter, plus 4 new tests: `_userIsolation`, `_fillsSummaryAndCount`, `_summaryTruncates`.
- `TestSanitizeAgentErrorMessage` (17 cases covering known-friendly, ACP-internal, stderr, stack traces, path-like, unknown).
- `tests/release_local/engine_matrix/restart_persistence_test.go` (5 restart-scenario tests with a fake ACP agent).

### Docs
- `.codebuddy/plans/toasty-vortex-einstein-liQoVUJT.md`

## v1.4.7 (2026-07-21)

Personal fork `/model` live switch, ACP refusal error surfacing, and orphaned subprocess cleanup for `@qinghuangniao/heron-connect`.

### Notes
- Fix `/model` not applying to the current session. Previously `/model` always killed the running agent subprocess and deferred the model change to the next incoming message (which respawned with `--model <new> --resume <id>`). This worked but was not "immediate" — the `/model` reply itself was sent by cc-connect, not the new model, and on ACP backends the running subprocess was torn down even though ACP supports in-process model swaps. Introduced `core.LiveModelSwitcher` interface (mirroring the existing `LiveModeSwitcher` pattern used by `/mode`). `cmdModel` now first attempts `applyLiveModelChange` on the running `state.agentSession`; on success the subprocess is kept alive and the reply appends a localized "Current session updated immediately." notice. On failure (or when the agent doesn't implement the interface) it falls back to the legacy `cleanupInteractiveState` + `--resume` respawn path — non-ACP agents (opencode/codex/claudecode/qoder/pi/kimi/cursor/gemini/iflow) keep their existing behavior since their model is a `--model` CLI flag baked at spawn time.
- Implement `LiveModelSwitcher` on `*acpSession`. The new `SetLiveModel` method reuses the existing `SetModel` RPC path (`session/set_model` with `session/set_config_option` fallback), which was previously only invoked at session spawn. ACP backends now hot-swap models without restarting the subprocess.
- Mirror the live-switch branch in both card-action entry points (`handleModelCardAction`, `performModelSwitchAsync`) so `/model` invoked via Feishu/WeCom card buttons behaves identically to the slash command.
- Fix ACP `refusal` responses being silently sent to the user as "(空响应)". CodeBuddy wraps model-side failures (quota exceeded 429, 500 internal errors) in a JSON-RPC **success** envelope with `stopReason:"refusal"` and the real error in `_meta["codebuddy.ai/errorMessage"]`. `acpSession.Send()` previously discarded the entire `result` and unconditionally emitted `EventResult{Done:true}`, so the engine's empty-response fallback kicked in and the user got "(空响应)" while the real error was buried in logs. `Send()` now parses the `result` and, on refusal/error, emits `EventError` with the parsed `payload.Message` verbatim instead of `EventResult`. The engine's existing `EventError` handler finalizes the progress card as failed and sends the error to the user. Added `MsgModelQuotaExceeded` i18n key (5 languages) wired via the `agentErrorHandlers` substring table so quota errors get a friendly localized notice; any other refusal error passes through unchanged as `"❌ 错误: <原始 message>"` (never empty). Added `extractACPReturnError` helper that returns the full error message verbatim — never an empty string — so unmatched errors always surface to the user instead of looking like a heron-connect bug.
- New i18n keys: `MsgModelChangedLive` ("✅ Current session updated immediately." in 5 languages), `MsgModelQuotaExceeded` ("⚠️ AI 服务暂时不可用：使用额度已耗尽，请稍后再试。" in 5 languages).
- **Eliminate orphaned CLI subprocesses on session end / restart.** Every `codebuddy --acp` (and other CLI) subprocess that died or was replaced was leaked because `Close()` was never called on it — stdin stayed open, no SIGKILL was sent, and on cc-connect restart via `syscall.Exec` all children became orphans (PPID=1), accumulating over weeks (34 stale `--acp` processes, ~8.9 GB RSS observed). Five root causes fixed:
  - `acpSession.Close()` never closed the events channel — the engine's `channelClosed` cleanup path (which calls `cleanupInteractiveState`) never fired for ACP sessions, leaving dead `interactiveState` entries in the map. Now closes via `sync.Once` (`closeEvents` helper) so the engine observes termination correctly; idempotent and safe against concurrent/Double `Close()`.
  - `EventError` path in `processInteractiveEvents` returned without calling `cleanupInteractiveState` when the agent session was dead, leaking the subprocess (stdin never closed, no SIGKILL). Now calls `cleanupInteractiveState` when `!Alive()`, which closes the agent session and removes the state from the map. The previous `notifyDroppedQueuedMessages` call was removed to avoid duplication (`cleanupInteractiveState` already drains queued messages internally).
  - `Engine.Stop()` called `state.agentSession.Close()` serially with no timeout — a single stuck session blocked restart, and `syscall.Exec` then orphaned all still-running children (PPID=1). Now closes all sessions in parallel with a 180 s batch timeout; each session also stops its unsolicited reader and resolves pending permissions before `closeAgentSessionWithTimeout`.
  - `getOrCreateInteractiveStateWith` silently overwrote dead sessions without calling `Close()` when a new message arrived — added defensive cleanup (`stopUnsolicitedReader` + `markStopped` + `closeAgentSessionWithTimeout` + `delete`) so a dead state is always torn down before a fresh one is created.
  - No process group isolation (except Codex) — grandchildren (shell, npm, git, …) spawned by the CLI survived restart as orphans. Added shared `core.PrepareCmdForKill` / `core.ForceKillProcessGroup` / `core.SignalProcessGroup` helpers (Unix: `Setpgid` + negative-PID kill; Windows: `CREATE_NEW_PROCESS_GROUP` + `taskkill /T /F`) and wired them into all 9 agents (ACP, Claude Code, OpenCode, Gemini, Cursor, Pi, Kimi, Qoder, iFlow) plus the ACP `probeSpawn` one-shot. iFlow uses PTY (`pty.Start` calls `setsid` internally) so `Setpgid` is intentionally skipped there to avoid `operation not permitted`; the `osCmd` reference is still saved for `ForceKillProcessGroup` on timeout.
- **Fix pre-existing flaky `TestQueuedMessagePreservesFiles`.** `Engine.Stop()` did not wait for in-flight `processInteractiveMessageWith` goroutines before returning, so a late `session.Save()` could race with `t.TempDir()` cleanup and report `directory not empty`. Added `turnWg sync.WaitGroup` to `Engine` tracking all turn goroutines; `Engine.Stop()` now waits on it (10 s bounded) before returning.
- **Fix pre-existing `go vet` warning.** `permRecordingSession` value-embedded `controllableAgentSession`, copying its `sync.Mutex` (`literal copies lock value`). Changed to pointer embedding (`*controllableAgentSession`).

### Tests
- 3 new unit tests in `core/engine_test.go` for `/model` live switch: `TestCmdModel_AppliesLiveModelWithoutReset` (live switch succeeds, subprocess kept alive, session ID & history preserved, reply mentions immediate switch), `TestCmdModel_FallsBackToRespawnWhenLiveFails` (SetLiveModel errors → falls back to cleanupInteractiveState, session ID preserved for resume, reply omits live hint), `TestCmdModel_FallsBackToRespawnWhenNoLiveSession` (no running interactive state → legacy respawn path, non-ACP behavior). Existing `TestCmdModel_KeepHistoryPreservesSessionID` still passes (verifies no regression in the respawn path).
- 1 new unit test in `agent/acp/feature_test.go`: `TestACPSession_implementsLiveModelSwitcher` (interface compliance assertion for `*acpSession` → `core.LiveModelSwitcher`).
- 8 new unit tests in `core/engine_proc_cleanup_test.go` for subprocess cleanup: `TestGetOrCreateState_DeadSessionCleanedUp` (dead session defensively closed when a new message arrives), `TestGetOrCreateState_DeadSessionWithNilAgentSession` (nil agentSession handled without panic), `TestEventError_DeadSessionTriggersCleanup` (EventError + `!Alive()` calls `cleanupInteractiveState`), `TestEventError_AliveSessionDoesNotCleanup` (per-turn errors on live sessions preserve the session), `TestEngineStop_ParallelCloseWithTimeout` (parallel close is faster than serial), `TestEngineStop_StuckSessionDoesNotBlockForever` (stuck session doesn't block quick sessions), `TestACPStyle_CloseEventsChannel` (Close closes events channel), `TestCloseAgentSessionWithTimeout_AbandonsStuckSession` (timeout protection works).
- 6 new unit tests in `agent/acp/session_cleanup_test.go` for ACP Close: `TestClose_ClosesEventsChannel` (events channel closed after Close), `TestClose_Idempotent` (multiple Close calls don't panic via `sync.Once`), `TestCloseEvents_Once` (concurrent closeEvents is safe), `TestClose_DeadSessionClosesEvents` (already-dead session still closes channel), `TestClose_AliveStateAfterClose` (alive flag cleared), `TestPrepareCmdForKill_SetsPgid` (helper smoke test).
- Full suite: 36 packages pass, 3 consecutive runs, 0 failures. (`agent/codex` has one pre-existing flaky test `TestGetModelAndReasoningEffort_FromRuntimeConfigWhenUnset` that fails intermittently due to shell-script mock timing — passes on repeat runs, unrelated to these changes.)

## v1.4.6 (2026-07-07)

Personal fork `/cancel` fix for `@qinghuangniao/heron-connect`. Fixes the bug where output kept streaming to the user after `/cancel` was issued.

### Notes
- Fix `/cancel` continuing to relay output after cancellation. Previously `cmdCancel` only sent `agentSession.CancelTurn()` (a fire-and-forget `session/cancel` notification to the agent backend) without touching any engine-local state, so the foreground event loop in `processInteractiveEvents` kept reading and relaying already-buffered chunks from the events channel (cap 128), plus any chunks the ACP server emitted between receiving the cancel and actually stopping. The loop's `select` only recognized `stopCh` (`/stop`) and `e.ctx.Done()` — there was no cancel path. A second leak: even if the loop returned, without `eventsNeedResync=true` the unsolicited reader would pick up the leftover chunks and relay them as "background" events.
- Add a per-turn `cancelCh` to `interactiveState`, created fresh at the start of each `processInteractiveEvents` call and cleared on exit (scoped to the running turn, unlike `stopCh` which tears down the whole interactive state). `cmdCancel` now closes `cancelCh` (authoritative local stop) in addition to `CancelTurn()` (best-effort server-side stop), and the event loop checks `cancelCh` with priority so cancellation is deterministic rather than racing buffered chunks. `handleCancel` finalizes the progress card, discards the streaming preview, and sets `eventsNeedResync=true` so leftover events are drained before the next turn and are not picked up by the unsolicited reader.
- `cmdCancel` now uses `cancelCh` presence (not just `agentSession != nil`) to decide whether a turn is actually in progress, and claims the channel under `state.mu` (setting it to nil) so a racing second `/cancel` sees "no turn in progress" instead of double-closing. The session stays alive after `/cancel` — the next message reuses the same `agentSession`. Bump `clientInfo.version` to `1.4.6`.

### Tests
- 2 new unit tests in `core/engine_test.go`: `TestCmdCancel_StopsTurnAndKeepsSessionAlive` (loop exits promptly, `CancelTurn` called once, `MsgTurnCancelled` sent, post-cancel events are NOT relayed, session stays alive, `eventsNeedResync` set) and `TestCmdCancel_NoTurnInProgress` (replies `MsgNoTurnInProgress` and does not call `CancelTurn` when idle; no double-close panic).
- Full suite: `core` pass (short + `-race`), cancel tests pass under `-race -count=50`.

## v1.4.5 (2026-07-01)

Personal fork streaming dedup fix for `@qinghuangniao/heron-connect`.

### Notes
- Fix `mergeStreamDisplayContent` duplicate output bug in `displayModeStream` mode. When `finalResponse` includes metadata (e.g. `*model · usage · path*`) appended after the answer text, the old comparison (`TrimSpace(streamContent) == finalResponse`) always failed, causing `streamContent + "\n\n" + finalResponse` which duplicated the answer. Added prefix-based dedup: if `finalResponse` starts with `streamContent` (the stream was just a prefix), return `finalResponse` as-is; if `streamContent` starts with `finalResponse`, return `streamContent` as-is. Bump `clientInfo.version` to `1.4.5`.

### Tests
- 11 new unit tests in `core/engine_test.go` covering: stream-is-prefix-of-final, final-is-prefix-of-stream, exact match, empty inputs, no-match concatenation, last-assistant dedup, trailing newlines/spaces, and the real-world bug scenario from production logs.

## v1.4.4 (2026-07-01)

Personal fork ACP protocol alignment for `@qinghuangniao/heron-connect`. Brings the generic ACP agent adapter in line with the latest [Agent Client Protocol](https://agentclientprotocol.com/) spec so commands like `/list` and `/model` work against ACP servers (e.g. CodeBuddy) that previously returned "未找到此项目的会话" / "当前 Agent 不支持模型切换".

### Notes
- Implement local session tracking as a fallback for `/list` when the ACP server does not advertise `sessionCapabilities.list`. Sessions started by cc-connect are recorded locally with their cwd and an auto-extracted title (first `agent_message_chunk`), and surfaced via `ListSessions` whenever the server-side probe is unsupported or fails. This makes `/list` and `/switch` usable against CodeBuddy without any server-side changes.
- Add engine-level fallback in `cmdList`: when `agent.ListSessions()` returns empty, build the list from cc-connect's own `SessionManager.AllSessions()` so previously started sessions remain visible even if the agent backend doesn't track them. This fixes the case where `/list` returns "未找到此项目的会话" on first run against an ACP server without `session/list` support.
- Implement `core.ModelSwitcher` on the ACP agent. Model lists are parsed from both the new `configOptions` (category `model`, the v2 ACP way) and the legacy `models` field returned by `session/new` / `session/load`. `SetModel` is applied on the next `StartSession` via `session/set_model`, with a fallback to `session/set_config_option` (configId `model`) when the server returns method-not-found. This unblocks `/model` and `/model switch <id>` on CodeBuddy.
- Fix legacy `models` field parsing: CodeBuddy returns `modelId` (not `id`) as the identifier in `availableModels` entries. Introduced dedicated `acpModelEntry` type with `json:"modelId"` tag so model IDs are correctly extracted.
- Add user-facing hint when `/model` is invoked before any session has started (model list is empty because it's only populated after the first `session/new` handshake). New i18n key `MsgModelListEmptyHint` in 5 languages.
- Handle `config_option_update` notifications so the cached model list stays in sync when the server changes the active model (e.g. after a rate-limit fallback).
- Handle `session_info_update` notifications so the locally tracked session title stays in sync with server-reported metadata.
- Handle `usage_update` notifications and implement `core.ContextUsageReporter` on `acpSession` so the `/usage` command can surface server-reported token usage for ACP sessions.
- Add `title` field to `clientInfo` in `initialize` requests (both handshake and probe paths) per the ACP spec recommendation, and bump the reported version to `1.4.4`.

### Tests
- 30 new unit tests in `agent/acp/feature_test.go` covering: local session tracking & ListSessions fallback, ModelSwitcher interface & GetModel precedence, parseModels from configOptions / legacy models / mixed inputs, session/set_model RPC success & fallback to session/set_config_option, config_option_update / session_info_update / usage_update notification handling, auto-extracted title truncation & no-overwrite guard, interface compliance assertions for `ModelSwitcher` / `ContextUsageReporter` / `sessionCallbacks`.
- 4 new unit tests in `core/session_test.go` covering `sessionsFromSessionManager` fallback (returns tracked sessions, filters by agent name, ignores empty/sentinel session IDs, empty manager).
- Full suite: `agent/acp` 71 pass, `core` 740 pass (short mode), 0 failures.

### Docs
- `.codebuddy/plans/acp-command-support-plan.md` — implementation plan with gap analysis against the latest ACP protocol spec, 4 phases, and file-level change matrix.

## v1.4.0 (2026-07-01)

Personal fork WeCom streaming display alignment with openclaw progress-draft design for `@qinghuangniao/heron-connect`.

### Notes
- Introduce three-region `wecomStreamAssembler` (`visibleText` / `progressLines` / `heldTool`) as the single source of truth for WeCom WebSocket stream preview state, replacing the old two-field `wsStreamAssembler` that mixed tool blocks into visible text.
- Add `ProgressAssembler` optional platform interface (`core/interfaces.go`) so the engine routes `EventToolUse`/`EventToolResult` to a UI side-channel in `tool_hold` mode instead of appending tool messages to the `textParts` buffer. This physically separates tool progress from the model-produced answer text, aligning with openclaw's progress-draft philosophy.
- Implement `WSPlatform.OnToolStart`/`OnToolComplete` (`platform/wecom/websocket_progress_assembler.go`) to route tool progress into `progressLines`, then merge with `visibleText` via `UpdateMessage` so the preview shows both together instead of alternating flicker.
- Wire `WSPlatform.UpdateMessage` to track received text in `assembler.visibleText` and send the merged render (`progressLines + separator + visibleText`), so tool progress and answer text are always displayed together.
- Wire `WSPlatform.FinalizePreviewMessage` to call `assembler.finish(finalText)`, which clears `progressLines` so the final frame contains only the answer (no residual tool progress).
- Remove `streamToolHoldNeedsAnswerSeparator` hack from `core/engine_turn.go` (4 call sites) since the assembler now owns separation via `render()`.
- Remove `shouldHoldOnlyTool`/`holdTool` guessing logic from `platform/wecom/websocket_stream_queue.go` since tool holding is now driven explicitly by the engine via `ProgressAssembler` events.
- Add `SessionIDRotator` optional interface (`core/interfaces.go`) and implement it on `acpSession` so ACP backends that rotate session IDs on spawn refresh the persisted binding unconditionally, while non-ACP sessions keep `CompareAndSetAgentSessionID` semantics (only set when empty or sentinel). Fixes `TestSessionIDWriteback_DoesNotOverwriteExisting` regression introduced by commit `6e70f87`.

### Tests
- 16 new `wecomStreamAssembler` unit tests covering invariants I1-I6 (visibleText isolation, progressLines FIFO bounding, render idempotency, finish clears progress, heldTool overwrite) and paths G1-G6 (appendText/onToolStart/onToolComplete region isolation, snapshot read-only, formatToolLine explain/raw modes, truncateMiddle).
- 2 updated engine integration tests (`StreamModeToolHoldRoutesToolProgressToAssembler`, `StreamModeMultiToolRoutesAllToAssembler`) expressing the new contract: tool progress must NOT appear in any preview message, must be routed via `ProgressAssembler`.
- 5 new WeCom integration tests (`UpdateMessage_MergesProgressAndVisibleText`, `OnToolStart_DoesNotSendStandaloneFrameWhenNoVisibleText`, `FinalizePreviewMessage_ClearsProgressAndSendsOnlyAnswer`, `UpdateMessage_TracksVisibleTextInAssembler`, `FullFlow_TextToolTextFinalize`) verifying the end-to-end打通: visible text and tool progress are merged before sending, finalize clears progress.
- Full suite: `platform/wecom` 89 pass, `core` 736 pass, `agent/acp` 34 pass (short mode), 0 failures.

### Docs
- `docs/upgradefeature/wecom-stream-align-openclaw-design.md` — technical design with 18-module alignment matrix, 4-scenario before/after comparison, 5-phase rollout plan.
- `docs/upgradefeature/wecom-stream-tdd-gap-analysis.md` — TDD gap analysis with 5 reverse-failing tests, 12 uncovered paths, 22 recommended new tests.

## v1.3.12 (2026-06-05)

Personal fork codebase modularization for `@qinghuangniao/heron-connect`.

### Notes
- Split the monolithic `core/engine.go` (~13,800 lines) into 14 focused files (`engine_admin_cmds.go`, `engine_alias_cmds.go`, `engine_bind_cmds.go`, `engine_card_actions.go`, `engine_cards.go`, `engine_cron.go`, `engine_info_cmds.go`, `engine_model_cmds.go`, `engine_provider_cmds.go`, `engine_relay.go`, `engine_reply.go`, `engine_session_cmds.go`, `engine_shell_cmds.go`, `engine_turn.go`) for improved maintainability.
- Extract six sub-systems out of `core/` into dedicated top-level packages: `relay`, `webhook`, `bridge`, `api`, `management`, `proxy`, reducing core coupling and enabling independent testing.
- Introduce `core.RelayManagerAPI` interface so `core/` references relay via interface rather than a concrete struct, breaking the circular import.
- Refactor WeCom WebSocket stream handling into three focused files: `websocket_stream_assembler.go`, `websocket_stream_queue.go`, `websocket_stream_reply.go`.
- Add public Engine accessor methods (`Commands()`, `HandleRelayRequest()`, `SendMessage()`, `ProcessInteractiveMessage()`) to expose internal functionality for the extracted packages without breaking encapsulation.

## v1.3.11 (2026-05-28)

Personal fork WeCom stream dedup regression fix for `@qinghuangniao/heron-connect`.

### Notes
- Fix WeCom WebSocket stream aggregation so a finalized answer that extends an already streamed partial line no longer repeats the partial prefix in the closing frame.
- Cover the repeated root-directory markdown reply case with a dedicated regression fixture.
- Keep the earlier long-finalize splitting protection and verify the full `platform/wecom` test suite still passes after the dedup adjustment.

## v1.3.10 (2026-05-28)

Personal fork WeCom long-finalize delivery fix for `@qinghuangniao/heron-connect`.

### Notes
- Fix WeCom WebSocket preview finalize path so terminal content over 2048 bytes is split into one closing stream frame plus ordered follow-up markdown messages instead of being forced into a single oversized frame.
- Keep the existing preview `stream_id` when finalizing long replies so the in-place closing frame still lands on the original preview message.
- Add regression coverage for the online long-finalize case and for prefix/tool aggregation edge cases derived from the captured logs.

## v1.3.9 (2026-05-27)

Personal fork WeCom stream regression hardening for `@qinghuangniao/heron-connect`.

### Notes
- Fix WeCom preview completion so the final answer closes the existing stream message in place instead of creating an additional near-duplicate message.
- Fix WeCom stream aggregation so partial text from the last acked frame is only reused when the next payload is truly incremental, avoiding repeated prefixes in long updates.
- Add log-derived regression fixtures under `platform/wecom/testdata/stream_regressions.json` so the exact online payload patterns from `a.log` remain covered by stable tests.

## v1.3.8 (2026-05-27)

Personal fork WeCom stream visibility and audit fixes for `@qinghuangniao/heron-connect`.

### Notes
- Fix WeCom `stream` mode with `tool_messages = false` so hidden tool events no longer leak into the final visible stream payload.
- Keep WeCom long-message splitting on the final answer path when tool updates are hidden, avoiding the single-preview-message fallback.
- Continue recording inbound WeCom access attempts and unauthorized users for allow-list troubleshooting.

## v1.3.7 (2026-05-27)

Personal fork WeCom delivery and audit fixes for `@qinghuangniao/heron-connect`.

### Notes
- Add WeCom access audit logging so inbound users and prompt send time are recorded to local JSONL files, including `allow_from` rejections.
- Fix WeCom WebSocket final reply delivery for long messages by splitting the terminal response into ordered follow-up messages instead of truncating the tail.
- Align WeCom message splitting with the documented 2048-byte limit and keep preview updates within that bound.

## v1.3.4 (2026-05-25)

Personal fork release for `@qinghuangniao/heron-connect`.

### Notes
- This is an unofficial personal fork intended for personal practice, experimentation, and self-use.
- Fork base: upstream `cc-connect` release `v1.3.3-beta.2`.
- Local fork import reference in this repository: commit `c099ce699e44d74a9f2018244375a4ff410cd7eb`.

## v1.3.6 (2026-05-27)

Personal fork WeCom stream/tool display fixes for `@qinghuangniao/heron-connect`.

### Notes
- Fix ACP tool result mapping so completed tool updates prefer `rawOutput` over streamed assembly fragments.
- Fix WeCom tool-hold stream aggregation so stale partial text does not collapse the final payload into a lone backtick.
- Fix WeCom final rendering to insert a blank line between tool result blocks and the following natural-language answer, avoiding markdown/render breakage in WeCom.

## v1.3.5 (2026-05-26)

Personal fork packaging fix for `@qinghuangniao/heron-connect`.

### Notes
- Fix npm installer release asset lookup so global install downloads from the fork release repository.
- Intended to resolve `npm install -g @qinghuangniao/heron-connect` failing with GitHub release asset `404`.

## v1.3.3-beta.2 (2026-05-09)

Beta release with Slack Assistant API, DingTalk improvements, MAX platform webhook mode, and numerous platform fixes. No breaking changes.

### New Features
- **Slack Assistant API**: support Slack Assistant API (Agent toggle) with natural on/off switching (#844)
- **DingTalk richText**: support richText message type for DingTalk platform (#828)
- **DingTalk image handling**: add DingTalk image message support (#828)
- **MAX webhook delivery mode**: add webhook delivery mode for MAX messenger platform with deployment docs (#818)
- **Claude Code env vars**: support project-level environment variables via `env` config section (#812)
- **display_mode enum**: add `display_mode` enum to replace boolean `quiet` config, with quiet/compact/normal/full options (#655)
- **Core reset_on_idle_mins default**: default to 30 minutes to prevent context drift (#494)
- **Claude Code custom system prompt**: add support for custom system prompt configuration via `system_prompt` option (#534)

### Fixed
- **Bridge security**: require token when Bridge is enabled to prevent unauthorized access (#408)
- **Feishu recalled messages**: handle recalled messages gracefully (#841)
- **Feishu media download failure**: notify user when media download fails instead of silent drop (#815)
- **WeChat video messages**: send video files as proper video messages in WeChat (#813)
- **WeChat incomplete delivery**: notify user on incomplete message delivery and enhance retry logging (#771)
- **Telegram private topics**: preserve private topic session keys (#804)
- **Kimi session UUID**: capture session UUID from stderr instead of stdout (#766)
- **Codex app_server config**: app_server backend should honor model/effort/provider config + add stdio sentinel (#837)
- **Codex progress rendering**: render progress in rich Card 2.0 format (#838)
- **Core ellipsis events**: suppress ellipsis-only events and handle context indicator in footer
- **Core Markdown table**: render inline formatting inside GFM table cells (#675)
- **Feishu user id resolution**: guard user id resolution against edge cases
- **Feishu thread topics**: skip quote injection in thread-isolated topics (#767)
- **Config display mode**: honor project display mode setting
- **Daemon restart**: add --force flag to daemon restart command (#736)
- **AskUserQuestion**: use question text as answers key for proper answer routing (#822)

## v1.3.3-beta.1 (2026-04-25)

Beta release with new agents, new features, and broad platform fixes. No breaking changes.

### New Features
- **Devin agent**: add Devin CLI as a first-class agent with full `/list`, `/mode`, and session management (#672)
- **`/ps` command** (replaces `/btw`): send a message to a busy session mid-turn; `/btw` kept as alias for backward compatibility (#620)
- **`!` shell shortcut**: use `!ls -la` as shorthand for `/shell ls -la`, with optional `--timeout` parameter (#658)
- **NO_REPLY suppression**: agents can return `NO_REPLY` to silently skip platform delivery, useful for cron/analysis tasks (#682)
- **Feishu shared WebSocket**: multiple projects sharing the same `app_id` now share one WebSocket connection with per-project `allow_chat` / `group_only` filtering (#613)
- **Message queue depth configurable**: new `[queue] max_depth` config option (default 5) (#690)
- **Claude Code opus[1m]**: add 1M-context Opus model option with shorthand descriptions (#660)
- **QQ Bot file send/receive**: full file attachment support with robustness checks (#685)
- **Bridge ImageSender/FileSender**: `cc-connect send --image/--file` now works through bridge protocol (#712)
- **Provider presets**: add NekoCode, VisionCoder, and AIHubMix to provider presets; add Trae CLI ACP and COCO ACP config examples (#739)

### Fixed
- **OpenCode image handling**: inbound images from WeChat/WeCom are now correctly passed to OpenCode CLI via `--file` flags (#717)
- **Slack Markdown**: convert standard Markdown to Slack mrkdwn format (bold, italic, strike, links, headings) (#680)
- **QQ Bot reconnect**: cancel stale goroutines on WebSocket reconnect to prevent race conditions (#678)
- **Gemini multiline prompt**: pass prompt via stdin to preserve newlines (#695)
- **Telegram HTML fallback**: upgrade silent HTML parse failures to Warn-level logs (#674)
- **Telegram /skills**: show Telegram-safe skill command format (#571)
- **Feishu webhook mode**: skip bot open_id fetch in webhook mode for private deployments (#696)
- **Reply footer**: suppress footer when only workdir is known (#701)
- **Web UI add-platform**: fix "project not found" error when adding a new platform to an uncreated project

### Contributors
Thanks to all contributors who made this release possible:
- @YoungShook — Devin agent integration, Telegram HTML fallback
- @Cigarrr — /ps command, NO_REPLY feature
- @vinnyxiong — Feishu shared WebSocket and allow_chat
- @happyTonakai — Shell `!` prefix and `--timeout`
- @AaronZ345 — Claude Code opus[1m] model
- @ferocknew — QQ Bot file support
- @soaringk — OpenCode image fix
- @Zx55 — Telegram /skills fix
- @zhaomoran — Feishu webhook mode fix
- @LyInfi — Reply footer suppression
- @meloalright — Trae/COCO ACP config examples

## v1.3.2 (2026-04-21)

Hotfix release: session filtering is now configurable and defaults to showing all sessions.

### Fixed
- **`/list` shows all sessions by default**: the session filter introduced in v1.3.0 (which hid sessions not created by cc-connect) was accidentally merged and caused confusion. The filter is now **off by default** — `/list`, `/switch`, and `/delete` show all agent sessions regardless of origin.

### Added
- **`filter_external_sessions` config option**: users who *do* want to hide externally-created sessions can set `filter_external_sessions = true` in `[[projects]]` to restore the old filtering behavior.
- **Comprehensive integration tests**: real-agent E2E tests for both Codex and Claude Code covering the full `/list` → `/new` → conversation → `/list` lifecycle with provider-based authentication (no env-var API keys required). Plus 9 adapter-level filter tests using real Codex/Claude Code session file fixtures.

## v1.3.1 (2026-04-20)

Patch release with critical bug fixes for session management, config preservation, and Weibo media support.

### Fixed
- **Session visibility (`/list`)**: historical Codex sessions disappeared after upgrade due to `AgentSessionID` being cleared on `/new` or provider switch without preservation. Added `PastAgentSessionIDs` tracking with legacy data migration so existing sessions remain visible.
- **Session naming (`/new xxx`)**: custom session names from `/new` were not mapped to the agent session ID for agents where the ID is established asynchronously (Codex, Qoder, Kimi, etc.). Added name mapping to all `EventResult` and `EventText` handlers across interactive, relay, and drain paths.
- **Config comment preservation**: `/provider switch`, `/model`, `/lang`, display settings, and TTS changes now use surgical text-level editing instead of full TOML re-serialization, preserving all comments, unknown fields, and formatting.
- **Codex `codex_home` path**: session listing, history, and deletion now consistently use the configured `codex_home` instead of hardcoded `~/.codex`.
- **Feishu card callback hint**: log a reminder when interactive card mode is enabled but `card.action.trigger` may not be subscribed.

### Added
- **Weibo image & file support**: send and receive images and files in Weibo DMs via base64 encoding within the WebSocket `send_message` payload. Implements `ImageSender` and `FileSender` interfaces.
- **Comprehensive session tests**: 12 new `SessionManager` unit tests covering `PastAgentSessionIDs`, legacy data migration, and version-based schema detection. 9 new `Engine` integration tests covering `/list` visibility across `/new`, provider switch, and real-world legacy data scenarios, plus end-to-end session name mapping tests for all three agent ID patterns (immediate, EventText, EventResult).
- **Config preservation tests**: 8 new tests verifying comment and field preservation for `SaveActiveProvider`, `SaveAgentModel`, `SaveProviderModel`, `SaveLanguage`, `SaveDisplayConfig`, `SaveTTSMode`, multi-project config, and global provider refs.

## v1.3.0 (2026-04-19)

First stable release of the 1.3 series. 555 commits since v1.2.1 with major new features, platform improvements, and broad community contributions.

### Highlights

- **Web Admin UI** — Full management dashboard embedded in the binary via `go:embed`. Project CRUD, session monitoring, cron editor, provider management, chat interface, and i18n (en/zh/zh-TW/ja/es). Use `cc-connect web` to open directly in the browser with auto-login.
- **Lifecycle Event Hooks** — New `[[hooks]]` config to trigger shell commands or HTTP webhooks on 7 event types: `message.received`, `message.sent`, `session.started`, `session.ended`, `cron.triggered`, `permission.requested`, `error`. Async by default, fail-open, non-blocking.
- **Skill Management** — New `/skills` page in the web UI with local skill browser (per-project, per-agent) and recommended skill presets fetched from remote.
- **Global Provider Management** — Add, edit, delete providers in the web UI; import from cc-switch config; per-agent-type provider presets with featured/star badges.

### New Features
- `cc-connect web` CLI command: auto-configure web admin, open browser with token-based login
- Feishu: auto-resolve `@name` mentions to clickable at-tags (`resolve_mentions` config)
- Feishu: multi-level reply chain recognition; done-emoji reaction after streaming
- Feishu: configurable progress display styles (compact/card)
- Claude Code: support CLI wrappers via `cli_path`; `/effort` command for reasoning effort; `auto` permission mode; `disallowed_tools` config
- Codex: runtime reply footer; preserve workspace app-server options
- Kimi CLI: new agent support
- Pi: new agent support
- Discord: preserve table formatting; proxy support; `@everyone`/`@here` broadcast
- Telegram: forum topic support; markdown table monospace rendering; command menu adaptation
- WeCom: configurable `api_base_url` for private deployments; file receiving via HTTP callback
- Weixin (ilink): personal chat platform with CDN media, QR setup, image/file/audio send
- Config: support `${ENV_VAR}` placeholders in TOML values
- Core: `/workspace init` with local directory paths; `/dir` directory history; `agent-sid` command; auto-compress context on token threshold; outgoing rate limiting
- Daemon: preserve proxy env in systemd service

### Bug Fixes
- Fix Windows cross-compilation (duplicate runas stub file)
- Fix web footer double 'v' prefix in version display
- Fix web modal overlay not covering full viewport (portal rendering)
- Fix provider preset cards: action buttons pinned to card bottom
- Fix web page content overlapping footer (global layout restructure)
- Fix Gemini image handling: save to workspace, prompt-based file references
- Fix Claude Code: unblock readLoop when child subprocesses hold stdout pipe
- Fix Codex: multiline prompt on resume; force-kill process group on stop
- Fix core: race condition during session cleanup; follow symlinked skill directories; persist agent_session_id; filter `/list` to cc-connect owned sessions
- Fix Feishu: slash commands in thread/reply context; user/chat name resolution in async goroutine
- Fix Telegram: UTF-8-safe command menu descriptions
- Fix TTS: don't send empty language_type to Qwen TTS API
- Fix config: `formatTOML` no longer strips user-set zero values
- Security: mask bridge token in `/api/v1/status`; path traversal protection for static files

### Contributors

Thanks to all contributors who made this release possible:

- [@leoliang1997](https://github.com/leoliang1997) — Feishu card rendering, auto-resolve @mentions
- [@xukp20](https://github.com/xukp20) — Provider env handling, skill discovery, Codex options
- [@boyu-zhu](https://github.com/boyu-zhu) — Telegram markdown table rendering
- [@RukawaKaede](https://github.com/RukawaKaede) — Claude Code CLI wrapper support
- [@meishaoqing](https://github.com/meishaoqing) — Feishu multi-level reply chain
- [@Zx55](https://github.com/Zx55) — Telegram command menu, symlinked skill dirs
- [@leighstillard](https://github.com/leighstillard) — Claude Code `/effort` command
- [@ht290](https://github.com/ht290) — inject_sender display name
- [@Sentixxx](https://github.com/Sentixxx) — Claude Code readLoop subprocess fix
- [@bugwz](https://github.com/bugwz) — WeCom private deployment API base URL
- [@cold2600438-lgtm](https://github.com/cold2600438-lgtm) — Kimi CLI agent
- [@MeteorSkyOne](https://github.com/MeteorSkyOne) — Discord table formatting
- [@happyTonakai](https://github.com/happyTonakai) — Feishu done-emoji reaction
- [@xxb](https://github.com/xxb) — Codex reply footer, Discord session routing
- [@q107580018](https://github.com/q107580018) — Feishu delete/model card flows
- [@Cigarrr](https://github.com/Cigarrr) — Workspace binding parsing
- [@g1f9](https://github.com/g1f9) — Local directory workspace init
- [@0xsegfaulted](https://github.com/0xsegfaulted) — agent-sid command
- [@yzlu0917](https://github.com/yzlu0917) — Env var config placeholders
- [@sidney061212-ai](https://github.com/sidney061212-ai) — Agent session ID persistence
- [@zkunzhu](https://github.com/zkunzhu) — Daemon proxy env preservation
- [@Yuri0314](https://github.com/Yuri0314) — TTS language type fix

## v1.2.2-beta.5 (2026-03-31)

Beta release with embedded web admin, Discord proxy support, multimodal fixes, and major platform improvements.

### New Features
- **Embedded Web Admin**: Web frontend is now compiled into the binary via `go:embed` — no separate `npm install` needed. Use `/web setup` to configure, or build with `no_web` tag to exclude. Binary size increases ~1MB (#356)
- **Web Admin Dashboard**: Full-featured management UI with project CRUD, session management, cron job editor, global settings, chat interface with bridge WebSocket, slash commands, and i18n (en/zh/zh-TW/ja/es) (#316)
- **Discord Proxy Support**: Discord platform now supports `proxy`, `proxy_username`, `proxy_password` options for HTTP API and WebSocket Gateway connections
- **Feishu Progress Styles**: Configurable progress display styles (compact/card) to reduce message spam
- **Claude Code Auto-Permission Mode**: New `auto` permission mode for Claude Code agent (#329)
- **WeCom File Receiving**: WeCom HTTP callback now supports receiving files and forwarding them to the agent (#330)
- **Outgoing Rate Limiting**: Per-platform outgoing message rate limiting
- **Telegram Forum Topics**: Migrated to `go-telegram/bot` library with forum topic support (#321)
- **Global Settings UI**: Expose global configurations (language, quiet, display, stream preview, rate limit, log) in the web admin

### Bug Fixes
- **Gemini Image Handling**: Save attachments to workspace directory instead of `/tmp` so Gemini CLI tools can access them; use prompt-based file references instead of unsupported `--image` flag
- **Security**: Mask bridge token in `/api/v1/status` endpoint; add path traversal protection for static file serving
- **Codex**: Fix multiline prompt preservation on resume (#341); force kill session process group on stop (#340)
- **Session Recycling**: Wait for old session to close before creating new one (#352)
- **Discord**: Harden session routing and remove implicit continue bridge (#322); execute slash commands when defer fails (#300)
- **Slack**: Pass file uploads to agent (#296)
- **Telegram**: UTF-8-safe command menu descriptions (#301)
- **WeCom**: Strip @bot mentions from inbound text (#303)
- **Daemon**: macOS launchd do not respawn on clean exit (#304)
- **Core**: Route workspace model changes through session context (#339); outgoing rate limit refinements and i18n tightening
- **Config**: `formatTOML` no longer strips user-set zero values (e.g. `quiet = false`)

### Improvements
- **CI**: Add Node.js setup for web frontend build in CI pipeline; use `no_web` tag for e2e/smoke tests
- **Tests**: Expanded coverage across agents, config, and core packages
- **Selective Compilation**: Added `no_web` build tag to exclude web assets from binary

### Contributors

Special thanks to all contributors who made this release possible:

- **cg33** — Embedded web admin, Discord proxy, Gemini fix, security hardening
- **xxb** — Discord session routing fix, codex process kill, workspace reconnect (#322, #340, #315)
- **dev-null-sec** — Codex multiline prompt fix (#341)
- **xukp20** — Workspace model routing (#339)
- **zhengbuqian** — Telegram go-telegram/bot migration and forum topics (#321)
- **huangdijia** — Claude Code auto permission mode (#329)
- **buddhism5080** — Discord file sending (#307)

## v1.2.2-beta.4 (2026-03-22)

Beta release with Weixin (ilink) personal chat support, session/continue improvements, and platform fixes.

### New Features
- **Weixin Personal (ilink)**: New platform with long-poll `getUpdates` / `sendMessage`, QR `weixin setup`, CDN decrypt for inbound media and `ImageSender`/`FileSender` outbound (#257)
- **Telegram**: Voice/audio reply support (#225) and async startup recovery
- **Discord**: `@everyone` / `@here` broadcast support (#132)
- **Cron**: Optional new session per run and per-job timeout (#236)
- **Claude Code**: `disallowed_tools` configuration option (#232)
- **Auto-Compress**: Compress context when estimated tokens exceed threshold (#231)
- **Continue / Sessions**: Fork session on `--continue` to avoid context contamination (#244); replace persisted `ContinueSession` sentinel with real agent session id; reserve CLI `--continue` bridge for real user traffic
- **Core**: `/dir` directory history; `/model` switching aligned with provider flow (#246)
- **Providers**: MiniMax M2.7 high-speed model added to example configs (#217)

### Bug Fixes
- **Weixin**: Harden send path (empty body skip, response body cap, dedup keys, multi-voice segments); treat `sendMessage` JSON `ret != 0` as failure so quota/API errors surface correctly
- **Feishu**: Always reply to the original message; dispatch message handling asynchronously (#57)
- **Codex**: Mode switch and `--json` flag position fixes (#240, #239)
- **Multi-Workspace**: Workspace command prefix missing leading slash (#135)
- **Non-Claude Agents**: Ignore `ContinueSession` sentinel where inappropriate (#244 follow-up)
- **npm / Update**: Version sync after update; pre-release version comparison normalization

### Improvements
- **Tests**: Expanded coverage across `config`, `core`, agents, and platforms
- **Logging / Errors**: Additional error logging in several code paths

### Contributors

Special thanks to all contributors who made this release possible:

- **cg33** — Weixin ilink platform, setup CLI, and CDN media (#257)
- **Shawn** — Feishu async dispatch and reply-to-original fixes (#57)
- **quabug** — Discord broadcast and non-Claude ContinueSession handling (#132, #244)
- **huluma1314** — Auto-compress when token threshold exceeded (#231)
- **Leigh Stillard** — Fork session on `--continue` (#244)
- **Deeka Wong** — Telegram audio replies and core `/model` provider flow (#225, #246)
- **q107580018** — Telegram async startup recovery
- **just4zeroq** — Codex mode and JSON flag fixes (#240)
- **术士木星** — Cron session-per-run and job timeout (#236)
- **hushicai** — Claude `disallowed_tools` (#232)
- **Octopus** — MiniMax M2.7 high-speed in examples (#217)
- **alinnb** — `/dir` directory history
- **Claude** — Continue-session bridge fixes, auto-compress/cron edge cases, Weixin send hardening and API error handling, and broad test improvements

## v1.2.2-beta.3 (2026-03-19)

Beta release with major multi-user mode, improved workspace stability, and platform enhancements.

### New Features
- **Multi-User Mode**: Per-user rate limits, role-based ACL (allow_from/admin_from), and audit logging
- **ImageSender**: Unified image sending support for 6 platforms (Feishu, Telegram, Discord, Slack, DingTalk, QQ)
- **MiniMax M2.7**: Upgraded default model from M2.5 to M2.7 for improved reasoning
- **/whoami Command**: Display user ID for allow_from/admin_from configuration
- **/btw Command**: Inject messages into busy sessions without interrupting
- **/dir Command**: Dynamic runtime work directory switching
- **Cron Muting**: Mute/unmute cron jobs with platform wrapper and UI integration
- **Interrupt Support**: Send interrupt signal to agent sessions (Ctrl+C equivalent)
- **CORS Support**: Cross-origin requests enabled for Bridge API
- **Message Queuing**: Queue messages when agent is busy instead of discarding
- **QQ Bot Markdown**: Full Markdown message support for QQ Bot

### Bug Fixes
- **Workspace Session Persistence**: Sessions now persist to disk in multi-workspace mode
- **Race Conditions**: Multiple data race fixes (adminFrom, degraded field, userRolesMu)
- **Memory Leaks**: Fixed pendingAcks leak on WeCom WebSocket disconnect, goroutine leaks
- **i18n**: Complete translation coverage for error messages
- **Relay Timeout**: Return partial text after timeout instead of error
- **QQ Bot Reconnect**: Handle nil wsConn on failed reconnect

### Improvements
- **Message Queue**: Extracted message queue handling into dedicated method
- **Cron UX**: Improved human-readable cron expressions
- **Slack**: Typing indicator, file download error handling, auth diagnostics
- **Provider Config**: `models` list for per-provider model selection via alias
- **Build**: Test infrastructure with P0/P1分层测试targets

### Contributors

Special thanks to all contributors who made this release possible:

- **sean2077** - Multi-user mode, ACL, and audit logging
- **0xsegfaulted** - Multi-workspace fixes and interrupt support
- **octo-patch** - MiniMax M2.7 upgrade
- **windli2018** - Bridge CORS support
- **jenvan** - CORS fixes

## v1.2.2-beta.2 (2026-03-16)

Beta release with significant improvements to agent stability, platform onboarding, and user experience.

### New Features
- **Feishu/Lark CLI Onboarding**: New `cc-connect feishu setup` command with QR code terminal display for quick bot configuration, supporting both new bot creation and existing bot binding
- **Pi Agent**: Added support for Pi coding agent with full session management and tool handling
- **Session TUI Browser**: New `cc-connect sessions` subcommand with terminal UI for browsing session history
- **Multi-Workspace Mode**: Channel-based workspace resolution with auto-binding by convention and interactive init flow
- **Design Documentation**: Added comprehensive design plans for multi-workspace and session resilience features
- **Slack Enhancements**: Typing indicator via emoji reactions, mrkdwn formatting guidance in system prompt
- **Session Resilience**: Automatic `--continue` on first connection, resume-failure fallback, and context usage indicators
- **Management API**: HTTP REST API endpoints for external management tools with WebSocket bridge support
- **Cron Setup Command**: `/cron setup` for easy cron job configuration with memory file integration

### Bug Fixes
- **RateLimiter Goroutine Leak**: Fixed cleanup goroutine not stopped on replacement and engine shutdown
- **DrainEvents Infinite Loop**: Fixed infinite loop when channel is closed in `drainEvents`
- **InteractiveKey Consistency**: Fixed `executeCardAction` using wrong key for `interactiveStates` lookup in multi-workspace mode
- **Workspace Command Prefix**: Fixed missing leading slash in workspace command prefix check
- **Agent Session Close**: Always close events channel on session timeout to prevent goroutine leaks
- **Pi Agent Mutex**: Move thinking field read inside mutex in `StartSession` to prevent race condition
- **Session AgentID Protection**: Protect `Session.AgentSessionID` writes with mutex to prevent data races
- **Session Routing Race**: Prevent session routing race when `/new` runs during active turn
- **Discord Duplicate Messages**: Deduplicate gateway `MessageCreate` events causing duplicate responses
- **Codex JSON Lines**: Handle large stdout JSON lines without scanner buffer overflow
- **UTF-8 Safety**: Use rune-based splitting in `splitMessage` to prevent invalid UTF-8 sequences

### Improvements
- **Gemini Display**: Enhanced tool display with diff syntax highlighting and improved Telegram markdown rendering
- **Thread Safety**: Added comprehensive thread-safe accessors for Session fields
- **Test Engine**: Thread safety improvements to test engine and fixed test assertions
- **Input Validation**: Consolidated interactive state cleanup and added input validation
- **i18n**: Updated rate limit messages to mention `/btw` command for adding context during processing

### Contributors

Special thanks to all contributors who made this release possible:

- **kevinWangSheng** - Multiple critical bug fixes (RateLimiter, drainEvents, UTF-8 safety, session routing)
- **q107580018** - Feishu CLI onboarding with QR code integration
- **sean2077** - Session TUI browser and sessions management
- **quabug** - Pi agent implementation and Discord fixes
- **AtticusZeller** - Gemini tool display and Telegram markdown enhancements
- **leighstillard** - Multi-workspace design, session resilience, and Slack improvements
- **Shawn** - Thread safety fixes and test improvements
- **zhuguanqi** - Session management and data race fixes
- **Steve-Rye** - JSON lines handling improvements
- **Xihui He** - iFlow and agent enhancements
- **Mr.QiuW** - Various platform improvements

## v1.2.2-beta.1 (2026-03-12)

Beta release with major new features and security improvements.

### New Features
- **`/usage` Command**: Add a built-in quota usage command with a generic agent usage-reporting interface; Codex now supports ChatGPT OAuth usage lookup via `~/.codex/auth.json`
- **Feishu Interactive Cards**: Beautiful card-based UI for slash commands (/help, /list, /status, etc.) with tabbed navigation and in-place updates
- **Lark Platform Support**: Added support for Lark (飞书国际版) with proper domain handling
- **Codex Reasoning Effort**: New `/reasoning` command to switch reasoning effort levels (low/medium/high)
- **Codex Model Cache Fallback**: `/model` command now falls back to local `~/.codex/models_cache.json` when API is unavailable
- **Gemini Timeout Config**: New `timeout_mins` option to configure per-turn timeout for Gemini agent
- **Batch Session Deletion**: `/delete` now supports comma lists, ranges, and mixed forms for batch deletion
- **TTS Support**: Text-to-speech with Qwen and OpenAI providers
- **Admin Privilege System**: Admin-only commands for privileged operations
- **iFlow Tool Timeout**: Configurable tool timeout and reset timer on partial completion
- **Card-based Permission Prompts**: Permission requests now use interactive cards with callback support
- **Shared Session Support**: Share sessions across all platforms with `share_session_in_channel` option

### Bug Fixes
- **Security Hardening**: Socket permissions tightened (0600), token redaction in logs, warning for open `allow_from`
- **Slack @mention Support**: Fixed AppMentionEvent handling for channel @mentions
- **Update Fallback**: Self-update now falls back to .tar.gz/.zip archive when bare binary returns 404
- **Skill Symlink**: Fixed skill directory scanning to follow symbolic links
- **QQBot Error Handling**: Added error logging for json.Unmarshal and WriteJSON calls
- **Claude Code Path**: Fixed underscore handling in findProjectDir path matching

### Improvements
- **Daemon Config Flag**: Support daemon install with config file path
- **Message Tracing**: Added message tracing and threaded replies
- **Scanner Buffer**: Optimized scanner buffer sizes for large outputs

## v1.2.1 (2026-03-09)

Patch release with bug fixes and minor enhancements.

### Bug Fixes
- **Engine: Idle Timer During Permission Wait** - Stop idle timer while waiting for user permission response to prevent session termination
- **Feishu: Nil Pointer Checks** - Add nil checks for `SenderId.OpenId` and `msg.Content` to prevent panics
- **Feishu: URL Validation** - Validate URLs before creating hyperlinks to prevent rejection of non-HTTP(S) URLs
- **Cron: Error Logging** - Log `json.Unmarshal` errors instead of silently ignoring when cron file is corrupted
- **Engine: Stale Event Prevention** - Add `drainEvents` utility to clear buffered events between turns

### New Features
- **Bind Setup Command** - `/bind setup` writes relay instructions to memory file for better bot-to-bot relay configuration

## v1.2.0 (2026-03-08)

This is the first stable release of cc-connect 1.2.0, consolidating all beta changes and adding new features.

### New Features (since beta.7)
- **Official QQ Bot Platform**: Native integration with Tencent's official QQ Bot Platform via WebSocket, supporting text, image, and document messages
- **iFlow CLI Agent**: Full support for iFlow CLI agent with interactive tool-call handling and mode switching
- **Shell Command Execution**: Custom commands can execute shell commands directly with `exec` field in config
- **Telegram Bot Menu**: Auto-register bot command menu on startup for better discoverability
- **DingTalk Reply Preprocessing**: Improved markdown content preprocessing for reply messages
- **Multi-Bot Relay Persistence**: Relay bindings now persist across restarts with improved binding messages

### Improvements
- **Quiet Mode**: `/quiet` now supports both per-session and global scope modes
- **Compression Command**: Improved `/compress` command handling and code refactoring
- **i18n**: Added new message keys and improved command formatting

### All 1.2.0 Highlights (from beta releases)
- **Bot-to-Bot Relay**: Forward messages between different messaging platforms
- **Streaming Preview**: Real-time message preview on Telegram, Discord, and Feishu
- **Typing Indicators**: Visual processing feedback on supported platforms
- **Session Search**: Search sessions by name, ID prefix, or summary
- **Custom Slash Commands**: Define reusable prompt templates
- **Agent Skills Discovery**: Auto-discover and invoke user-defined skills
- **Daemon Mode**: Run as background service with systemd/launchd support
- **Rate Limiting**: Per-session sliding-window rate limiter
- **Command Aliases**: Define shortcut aliases for commands
- **Self-Update**: In-place binary updates with auto-restart
- And many more improvements and bug fixes...

## v1.2.0-beta.7 (2026-03-07)

### New Features
- **Multi-Bot Relay Binding**: `/bind` now supports binding multiple bots in a group chat; use `/bind <project>` to add, `/bind -<project>` to remove specific project
- **System-level Systemd**: Daemon mode now supports system-level systemd (`/etc/systemd/system/`) when running as root, useful for servers and containers
- **Config Example Command**: `cc-connect config-example` prints embedded config template for quick reference
- **Interactive Command Buttons**: `/lang`, `/model`, `/mode` commands now show interactive button menus for easy selection
- **Exec Commands**: Custom commands can execute shell commands directly with `exec` field in config
- **Configurable Idle Timeout**: Agent idle timeout can be configured via `idle_timeout_mins` in config

### Improvements
- **Daemon Error Messages**: Improved systemd detection and error messages for WSL2, containers, and SSH environments
- **Codex CLI Visibility**: Patched codex session source to make CLI output visible

### Bug Fixes
- **Streaming Preview**: Fixed stale preview messages when streaming degrades

## v1.2.0-beta.6 (2026-03-06)

### New Features
- **Bot-to-Bot Relay**: Forward messages between different messaging platforms via CLI (`cc-connect relay`) and internal API; enables cross-platform bot communication
- **Session Search**: Search sessions by name, ID prefix, or summary with `/search <keyword>` command
- **List Pagination**: `/list` now supports pagination with `--page` and `--page-size` flags for large session counts
- **Per-Platform Streaming Preview Control**: Configure streaming preview per platform via `streaming_preview` setting (Telegram, Discord, Feishu)
- **Silent Cron Mode**: Suppress cron job notification messages with `silent = true` in cron job config
- **Voice Qwen Mode**: Voice function now supports Qwen audio model for speech-to-text
- **Feishu Three-Tier Rendering**: Intelligent markdown rendering strategy — simple text uses plain messages, rich markdown uses Post, code blocks/tables use Card

### Improvements
- **Status Display**: Improved `/status` command output with better formatting and Feishu message rendering fixes
- **Self-Update**: Auto-restart after update; added Gitee mirror support for Chinese users
- **Windows Self-Update**: Full Windows support for in-place binary updates
- **Message Splitting**: Improved boundary checks for cleaner message chunking
- **Platform Startup**: Better error handling and logging during platform initialization
- **Session Switch i18n**: Added translation for session switch success message

### Bug Fixes
- **Idle Session Timeout**: Added timeout for unresponsive agent sessions to prevent hangs
- **Streaming Preview**: Removed `maxChars` check that caused premature preview termination
- **Message Deduplication**: Deduplicate messages by process start time to prevent duplicate processing

## v1.2.0-beta.5 (2026-03-06)

### New Features
- **Streaming Preview**: Real-time message preview that updates in-place as the agent streams output; supported on Telegram, Discord, and Feishu with configurable interval, min delta, and max length
- **Rate Limiting**: Per-session sliding-window rate limiter to prevent message flooding; configurable `max_messages` and `window_secs`
- **Typing Indicators**: Visual processing feedback — Telegram/Discord show native typing action, Feishu adds emoji reaction (auto-removed on completion)
- **Command Aliases**: Define shortcut aliases for commands (`[[aliases]]` in config.toml or `/alias add`); e.g. map "帮助" → "/help"
- **Banned Words Filter**: Block messages containing configured sensitive words (`banned_words` in config.toml)
- **Project-level Command Disabling**: Disable specific commands per project via `disabled_commands` config
- **Session Deletion**: Delete sessions with `/del` command
- **`/switch` Fuzzy Matching**: Switch sessions by name, ID prefix, or summary substring in addition to numeric index

### Improvements
- **Streaming Preview + Tool Messages UX**: In non-quiet mode, when thinking/tool messages are sent, the streaming preview freezes and the final response is delivered as a new message at the bottom of the chat (instead of silently updating an older message above the tool messages)
- **Telegram Markdown→HTML**: Full Markdown-to-HTML conversion with proper escaping, placeholder-based tag nesting, and automatic fallback to plain text on parse errors
- **Discord Code-Fence-Aware Splitting**: Message chunking now respects code block boundaries, closing and re-opening fences across splits
- **Feishu Dual Rendering**: Simple markdown uses Post messages (normal font), code blocks/tables use Card messages (native rendering); matches Claude-to-IM's approach
- **Feishu Permission Interaction**: Confirmed WebSocket mode incompatibility with card button callbacks; uses text-based `/perm` commands (consistent with Claude-to-IM)
- **Session Creation & Naming**: Improved session naming with last user message as summary
- **Graceful Shutdown**: Improved context handling and lock release during shutdown
- **Unit Tests**: Added ~50 new test cases covering markdown conversion, message splitting, session management, and engine logic

### Bug Fixes
- **Telegram HTML Crossed Tags**: Fixed `<b><i>...</b></i>` nesting issues by using placeholder-based formatting pipeline
- **Telegram HTML Attribute Escaping**: Fixed `"` in URLs breaking `<a href>` attributes (escape to `&quot;`)
- **Telegram Duplicate Messages**: Fixed duplicate sends caused by streaming preview optimization skipping final HTML update
- **Streaming Preview Cursor**: Removed trailing `▍` cursor from final messages
- **Feishu Message Recall**: Unified preview and final message types to Card, eliminating unnecessary delete-and-resend
- **Feishu Reaction Cleanup**: Register empty handler for `im.message.reaction.deleted_v1` to suppress error logs
- **`fmt.Sprintf` Warnings**: Remove non-constant format strings flagged by `go vet`

## v1.2.0-beta.2 (2026-03-01)

### New Features
- **`/upgrade` Command**: Check for available updates (including beta) and self-update the binary in-place; queries both GitHub and Gitee releases
- **`/restart` Command**: Restart cc-connect service from chat with post-restart success notification
- **`/config reload` Command**: Hot-reload configuration (display, providers, commands) without restarting
- **`/name` Command**: Set custom display names for sessions (e.g. `/name my-feature`, `/name 3 bugfix`); names persist across restarts and show in `/list`, `/switch`, `/status`
- **Default Quiet Mode**: Configure `quiet = true` globally or per-project in config.toml to suppress thinking/tool progress by default; users can still toggle with `/quiet`
- **Command Prefix Matching**: Type shortened commands like `/pro l` for `/provider list`, `/sw 2` for `/switch 2`; works for all commands and subcommands
- **Numeric Session Switching**: `/list` shows numbered sessions; `/switch 3` switches by number instead of copying long IDs
- **Group Chat Mention Filtering**: Feishu, Discord, and Telegram bots now only respond to @mentions in group chats instead of all messages
- **Claude Code Router Support**: Integration with Claude Code Router for enhanced routing capabilities
- **Third-party Provider Proxy**: Local reverse proxy rewrites incompatible `thinking` parameters for third-party LLM providers (e.g. SiliconFlow)

### Improvements
- **Session History for Claude Code**: `/history` now works after `/switch` by reading from agent JSONL files
- **List Summary**: `/list` now shows the most recent user message as summary instead of the first
- **Session Names in UI**: Custom session names display with 📌 prefix in `/list`, `/switch`, `/status`
- **API Server Shutdown**: Clean shutdown without "use of closed network connection" error
- **Agent Session Timeouts**: 8-second graceful shutdown timeout for all agent sessions with kill fallback
- **Feishu Rich Text**: Use Post (rich text) messages instead of Interactive Cards for normal font size

### Bug Fixes
- **DingTalk Startup**: Fix false startup failure when stream client returns nil error
- **Deadlock on /new and /switch**: Release lock before async agent session close to prevent hangs
- **Provider Command**: Correctly list providers when no active provider is set
- **Unknown Command Handling**: Show i18n-friendly warning and fall through to agent for native commands

### Security & Reliability
- **Race Condition Fixes**: `sync.Once` for channel close, mutex protection for concurrent fields, non-blocking event sends
- **Atomic File Writes**: Config, session, and cron files use temp+rename pattern
- **Message Deduplication**: Platform-level dedup for Feishu and DingTalk webhooks
- **HTTP Client Timeouts**: Shared 30s-timeout HTTP client for all outbound requests
- **Path Traversal Protection**: Validate command file paths
- **Sensitive Data Redaction**: Redact API keys and tokens in logs

## v1.2.0-beta.1 (2026-03-01)

### New Features
- **Custom Slash Commands**: Define reusable prompt templates as global slash commands (`[[commands]]` in config.toml or `/commands add`); supports positional parameters (`{{1}}`), rest parameters (`{{2*}}`), default values (`{{1:default}}`), and runtime add/del/list
- **Agent Skills Discovery**: Auto-discover and invoke user-defined skills from agent directories (e.g. `.claude/skills/<name>/SKILL.md`); list with `/skills`, invoke with `/<skill-name> [args]`; supports all agents (Claude Code, Cursor, Gemini, Codex, Qoder)
- **`/config` Command**: View and modify runtime configuration (e.g. `thinking_max_len`, `tool_max_len`) from chat, with persistent save to `config.toml`
- **`/doctor` Command**: Run system diagnostics covering agent authentication, platform connectivity, system resources, dependencies, and network latency; fully i18n-supported
- **Discord Slash Commands**: Register native Discord Application Commands so typing `/` shows an autocomplete menu; supports per-guild instant registration via `guild_id` config
- **Daemon Mode**: Run cc-connect as a background service (`cc-connect daemon install/start/stop/status/logs`); supports systemd (Linux) and launchd (macOS)
- **Qoder CLI Agent**: Full support for the Qoder coding agent with streaming JSON, mode switching, and model selection
- **Telegram Proxy**: Support HTTP/SOCKS5 proxy for Telegram bot API connections
- **WeChat Work Proxy Auth**: Add `proxy_username` / `proxy_password` for authenticated forward proxies
- **i18n Expansion**: Add Traditional Chinese (zh-TW), Japanese (ja), and Spanish (es) language support
- **`--stdin` Support**: Read prompt from stdin for CLI usage (`echo "hello" | cc-connect send --stdin`)

### Improvements
- **Slow Operation Monitoring**: Warn-level logs for slow platform send (>2s), agent start (>5s), agent close (>3s), agent send (>2s), and agent first event (>15s); turn completion logs now include `turn_duration`
- **`tool_max_len=0` Fix**: Remove hardcoded 200-char truncation in all agent sessions (Claude Code, Cursor, Codex, Gemini, Qoder), making the user-configurable `tool_max_len` setting authoritative
- **Cursor `/list` Improvements**: Parse binary blob structure to show accurate message counts and first user message summary

### Bug Fixes
- **Telegram proxy**: Only override `http.Transport` when proxy is actually configured
- **Discord interaction fallback**: Gracefully fallback to channel messages when interaction token expires

## v1.1.0 (2026-03-02)

### New Features
- **`/compress` Command**: Compress/compact conversation context by forwarding native commands to agents (Claude Code `/compact`, Codex `/compact`, Gemini `/compress`); keeps long sessions manageable
- **Auto-Compress**: Added optional automatic context compression when estimated token usage exceeds a configurable threshold (`[projects.auto_compress]`).
- **Telegram Inline Buttons**: Permission prompts on Telegram now use clickable inline keyboard buttons (Allow / Deny / Allow All) instead of requiring text replies
- **`/model` Command**: View and switch AI models at runtime; supports numbered quick-select and custom model names. Fetches available models from provider API in real-time (Anthropic, OpenAI, Google), with built-in fallback list
- **`/memory` Command**: View and edit agent memory files (CLAUDE.md, AGENTS.md, GEMINI.md) directly from chat; supports both project-level and global-level (`/memory global`)
- **`/status` Command**: Display system status including project, agent, platforms, uptime, language, permission mode, session info, and cron job count

### Improvements
- **Cron list display**: Multi-line card-style formatting with human-readable schedule translations and next execution time
- **Model switch resets session**: Switching model via `/model` now starts a fresh agent session instead of resuming the old one, preventing stale context from affecting the new model
- **Permission modes docs**: README now documents permission modes for all four agents (Claude Code, Codex, Cursor Agent, Gemini CLI)
- **Natural language scheduling docs**: INSTALL.md now explains how to enable cron job creation via natural language for non-Claude agents
- **README revamp**: Redesigned project header with architecture diagram, feature highlights, and multi-agent positioning

### Bug Fixes
- **Gemini `/list` summary**: Fixed session list showing raw JSON (`{"dummy": true}`) instead of actual user message summary
- **GitHub Issue Templates**: Added structured templates for bug reports, feature requests, and platform/agent support requests

## v1.1.0-beta.7 (2026-03-02)

(see v1.1.0 above — beta.7 changes are included in the stable release)

## v1.1.0-beta.6 (2026-02-28)

### New Features
- **QQ Platform** (Beta): Support QQ messaging via OneBot v11 / NapCat WebSocket
- **Cron Scheduling**: Schedule recurring tasks via `/cron` command or CLI (`cc-connect cron add`), with JSON persistence and agent-aware session injection
- **Feishu Emoji Reaction**: Auto-add emoji reaction (default: "OnIt") on incoming messages to confirm receipt; configurable via `reaction_emoji`
- **Display Truncation Config**: New `[display]` config section to control thinking/tool message truncation (`thinking_max_len`, `tool_max_len`); set to 0 to disable truncation
- **`/version` Command**: Check current cc-connect version from within chat

### Bug Fixes
- **Windows `/list` fix**: Claude Code sessions now discoverable on Windows despite drive letter colon in project key paths
- **CLAUDECODE env filter**: Prevent nested Claude Code session crash by filtering CLAUDECODE env var from subprocesses

### Docs
- Clarified global config path `~/.heron-connect/config.toml` in INSTALL.md
- Fixed markdown image syntax in Chinese README

## v1.1.0-beta.5 (2026-03-01)

### New Features
- **Gemini CLI Agent**: Full support for `gemini` CLI with streaming JSON, mode switching, and provider management
- **Cursor Agent**: Integration with Cursor Agent CLI (`agent`) with mode and provider support

## v1.1.0-beta.4 (2026-03-01)

### Bug Fixes
- Fixed npm install: check binary version on install, replace outdated binary instead of skipping
- Added auto-reinstall logic for outdated binaries in `run.js`

## v1.1.0-beta.3 (2026-03-01)

### New Features
- **Voice Messages (STT)**: Transcribe voice messages to text via OpenAI Whisper, Groq Whisper, or SiliconFlow SenseVoice; requires `ffmpeg`
- **Image Support**: Handle image messages across platforms with multimodal content forwarding to agents
- **CLI Send**: `cc-connect send` command and internal Unix socket API for programmatic message sending
- **Message Dedup**: Prevent duplicate processing of WeChat Work messages

## v1.1.0-beta.2 (2026-03-01)

### New Features
- **Provider Management**: `/provider` command for runtime API provider switching; CLI `cc-connect provider add/list`
- **Configurable Data Dir**: Session data stored in `~/.heron-connect/` by default (configurable via `data_dir`)
- **Markdown Stripping**: Plain text fallback for platforms that don't support markdown (e.g. WeChat)

## v1.1.0-beta.1 (2026-03-01)

### New Features
- **Codex Agent**: OpenAI Codex CLI integration
- **Self-Update**: `cc-connect update` and `cc-connect check-update` commands
- **I18n**: Auto-detect language, `/lang` command to switch between English and Chinese
- **Session Persistence**: Sessions saved to disk as JSON, restored on restart

## v1.0.1 (2026-02-28)

- Bug fixes and stability improvements

## v1.0.0 (2026-02-28)

- Initial release
- Claude Code agent support
- Platforms: Feishu, DingTalk, Telegram, Slack, Discord, LINE, WeChat Work
- Commands: `/new`, `/list`, `/switch`, `/history`, `/quiet`, `/mode`, `/allow`, `/stop`, `/help`
