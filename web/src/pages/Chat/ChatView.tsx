import { useEffect, useState, useRef, useCallback, useMemo, memo, Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft, Bot, Circle, WifiOff,
  FileText, Loader2, Download, FileDown,
  ChevronDown, Clock, X, Folder, FolderOpen, ChevronLeft, ChevronRight, ArrowUp, ArrowDown,
  Pin, PinOff, Pencil, RefreshCw, Share2, Check, Link2, Trash2, MoreHorizontal, ExternalLink,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { listSessions, getSession, createSession, sessionTitle, updateSession, sortSessions, pickLatestActivity, splitByOrigin, type Session, type SessionDetail, type SessionSortMode } from '@/api/sessions';
import api from '@/api/client';
import { newConvKey } from '@/lib/webSessionKey';
import { reserveTab, openReservedTab } from '@/lib/newTab';
import { setViewedSession } from '@/lib/sessionView';
import { readSortMode, writeSortMode } from '@/lib/sessionSortMode';
import { composeTitle, pickTitleIcon, DEFAULT_TITLE } from '@/lib/pageTitle';
import {
  useBridgeSocket, fetchBridgeConfig,
  type BridgeConfig, type BridgeIncoming, type BridgeStatus,
} from '@/hooks/useBridgeSocket';
import { type SlashCommand, slashCommands } from './CommandPalette';
import SessionDrawer from './SessionDrawer';
import CommandResultPanel, { type CommandResult } from './CommandResultPanel';
import RenameSessionModal from './RenameSessionModal';
import SessionSharesModal from './SessionSharesModal';
import MessageRow from './MessageRow';
import PinnedRail from './PinnedRail';
import ChatComposer, { type ChatComposerHandle } from './ChatComposer';
import PromptList from './PromptList';
import {
  listQuickPrompts, createQuickPrompt, updateQuickPrompt, deleteQuickPrompt,
  type QuickPrompt,
} from '@/api/prompts';
import { RenderMarkdown } from './markdownBlocks';
import { useChatSessions, historyToMessages } from './useChatSessions';
import { shouldRefetchOnReconnect } from './chatSessionsCore';
import { nowStamp } from './messageTime';
import type { ChatMsg, PickItem } from './chatMessage';
import { SequenceGuard } from '@/lib/sequenceGuard';
import TextPreview from '@/components/TextPreview';
import MediaPlayer from '@/components/MediaPlayer';
import { ZoomableImage } from '@/components/ZoomableImage';
import { headFile, readPreviewChunk, canStream, mediaURL, downloadURL } from '@/api/files';
import {
  decidePreview, forcePreview, formatBytes, blobFallback, isRemoteURL, remoteMediaKind,
  PREVIEW_LIMITS,
  type PreviewPlan,
} from '@/lib/filePreview';
import {
  sessionsSignature, isMarkdown,
  CHAT_COMMANDS, classifyInput, relFromFilesHref, splitFileRel, fileBrowserKey,
} from './chatHelpers';
import { cn, loadLS, saveLS, copyText } from '@/lib/utils';
import {
  pinEntry, togglePin as togglePinEntry, resolvePins,
  pickActivePin, measurePinRows, messageKey, findMessageRow,
  type PinnedMessage, type ResolvedPin,
} from '@/lib/pinnedMessages';
import { createShare, revokeShare, absoluteShareURL, type ShareInfo } from '@/api/share';

// `chatCommands` produce output in the message stream (they change state);
// the rest are handled by their own result panel.
const chatCommands = CHAT_COMMANDS;
const knownCommands = new Set(slashCommands.map(c => c.cmd));

// Shared empty pin list, so a conversation without pins does not allocate a new
// array on every render (which would invalidate the memoized transcript).
const NO_PINS: PinnedMessage[] = [];

// ── Transcript ───────────────────────────────────────────────
//
// The message list is the expensive subtree: every row renders markdown
// (react-markdown + remark-gfm + rehype-highlight), and a long conversation
// holds hundreds of rows.
//
// It is memoized at module scope so that re-renders of ChatView itself —
// which happen for unrelated reasons (bridge status, drawers, modals, the
// resize drag) — do not walk the whole transcript. ChatView's per-conversation
// store keeps `messages` identity stable when a slice is untouched
// (see useChatSessions.updateSlice), and `onOpenFile` / `onCardAction` are
// useCallback-stabilised, so the memo actually holds.
//
// The scroll wiring (refs + onScroll) stays in the parent because the
// auto-scroll effect depends on the message list and must not be trapped here.
//
// `flex-1 overflow-y-auto` + ancestor `min-h-0` chain (Layout wrapper has
// `min-h-0` since v1.1.24) gives correct scrolling and lets the input area sit
// flush at the bottom. The earlier
// `max-h-[calc(100dvh-136px)] md:max-h-[calc(100dvh-192px)]` cap
// overestimated header+input height on PC (the 192px shadow left
// ~50px of dead space below the input on desktop).
const Transcript = memo(function Transcript({
  messages, typing, loading, projectName, onOpenFile, onCardAction,
  scrollRef, onScroll, messagesEnd, pins, flashKey, onTogglePin, canPin,
}: {
  messages: ChatMsg[];
  typing: boolean;
  loading: boolean;
  projectName: string;
  onOpenFile: (path: string, fileName: string) => void;
  onCardAction: (value: string) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  messagesEnd: React.RefObject<HTMLDivElement | null>;
  pins: ResolvedPin[];
  flashKey: string | null;
  onTogglePin: (msg: ChatMsg) => void;
  canPin: boolean;
}) {
  const { t } = useTranslation();
  // Resolve the pinned rows once per render rather than re-digesting every
  // message inside each row.
  const pinnedKeys = useMemo(() => new Set(pins.map((p) => p.msgKey)), [pins]);
  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="flex-1 overflow-y-auto overflow-x-hidden py-4 md:py-6 px-2"
    >
      {/* Single content child, so a ResizeObserver on it reports the whole
          transcript's height. Without this wrapper the scroller's
          firstElementChild is (depending on state) the empty-state block or the
          first message row, and observing it would track one row's height
          rather than the content that actually pushes the bottom down. The
          `space-y-5` that used to live on the scroller is here because the
          spacing must be inside the observed element.
          `min-h-full` keeps the empty state's `h-full` centering working: the
          scroller has a definite height (flex-1 in its column), so this wrapper
          gets at least that height and the inner percentage resolves. */}
      <div className="space-y-5 min-h-full">
        {messages.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center h-full text-center py-12">
            <div className="w-16 h-16 rounded-2xl bg-accent/10 flex items-center justify-center mb-4">
              <Bot size={32} className="text-accent" />
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">{t('chat.emptyHint')}</p>
            <p className="text-xs text-gray-400 dark:text-gray-500">{t('chat.slashHint')}</p>
          </div>
        )}
        {messages.map((msg) => {
          const key = messageKey(msg.role, msg.content);
          return (
            <MessageRow
              key={msg.id}
              msg={msg}
              projectName={projectName}
              onOpenFile={onOpenFile}
              onCardAction={onCardAction}
              pinned={pinnedKeys.has(key)}
              highlighted={flashKey === key}
              onTogglePin={onTogglePin}
              canPin={canPin}
            />
          );
        })}
        {typing && !messages.some(m => m.streaming) && (
          <div className="flex gap-3 justify-start">
            <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center shrink-0 mt-1">
              <Bot size={16} className="text-accent" />
            </div>
            <div className="rounded-2xl px-5 py-3.5 text-sm bg-white dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700/60 rounded-bl-md shadow-sm">
              <div className="flex gap-1.5">
                <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEnd} />
      </div>
    </div>
  );
});

// ── File preview (local agent-generated files, served over HTTP) ──
// Type classification and the size budget live in @/lib/filePreview, shared
// with the standalone share viewer.

function FilePreview({ filePath, fileName, onClose, previewWidth, isDesktop, onResizeStart }: {
  filePath: string;
  fileName: string;
  onClose: () => void;
  previewWidth: number;
  isDesktop: boolean;
  onResizeStart: (e: React.MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const triggerDownload = useCallback(() => { downloadFile(filePath, fileName); }, [filePath, fileName]);

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/20 dark:bg-black/40 z-40 transition-opacity md:hidden" onClick={onClose} />

      {/* Right-side drawer; on md+ it becomes an inline column that pushes the
          chat left so you can read the file and type at the same time. */}
      <div
        className={cn(
          'fixed top-0 right-0 h-dvh w-full sm:w-[min(44rem,92vw)] z-50 flex flex-col animate-slide-in-right relative',
          'md:relative md:h-full md:w-[var(--preview-w,46rem)] md:z-auto md:animate-none md:rounded-none min-h-0',
          'bg-white/95 backdrop-blur-xl border-l border-gray-200/80 shadow-2xl shadow-black/15',
          'dark:bg-[#1f2228] dark:border-white/[0.12] dark:shadow-black/70',
        )}
        style={isDesktop ? ({ '--preview-w': `${previewWidth}px` } as React.CSSProperties) : undefined}
      >
        {/* Resize handle (desktop only) — must live inside the positioned
            panel so `absolute left-0` anchors to the preview column. */}
        <div
          onMouseDown={onResizeStart}
          className="hidden md:block absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-[60] hover:bg-accent/40 active:bg-accent/60 transition-colors"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.resizePreview')}
        />
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 h-14 border-b border-gray-200/80 dark:border-white/[0.12] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText size={16} className="text-gray-500 dark:text-gray-400 shrink-0" />
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white truncate">{fileName}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors shrink-0"
            aria-label={t('chat.closePreview')}
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          <FileContentView filePath={filePath} fileName={fileName} />
        </div>

        {/* Bottom action bar */}
        <div className="flex justify-end px-4 py-3 border-t border-gray-200/80 dark:border-white/[0.12] shrink-0">
          <Button onClick={triggerDownload} className="flex items-center gap-2">
            <Download size={15} /> Download
          </Button>
        </div>
      </div>
    </>
  );
}

// downloadFile saves a file. The browser streams it itself whenever the session
// cookie is accepted, which is the only route that works for a file larger than
// the tab may hold; only a header-only session falls back to fetching it whole.
// A remote link is opened as-is: it has no byte endpoint on this server.
async function downloadFile(filePath: string, fileName: string) {
  if (isRemoteURL(filePath)) {
    window.open(filePath, '_blank', 'noopener');
    return;
  }

  const click = (href: string, revoke = false) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revoke) setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  if (await canStream(filePath)) {
    click(downloadURL(filePath));
    return;
  }

  const res = await api.file(filePath);
  if (!res.ok) return;
  click(URL.createObjectURL(res.blob), true);
}

interface FileContentViewProps {
  filePath: string;
  fileName: string;
  /**
   * Called after the preview itself refreshes. The file browser passes a
   * callback that reloads the directory listing, because refreshing used to
   * update the bytes on screen but leave the list stale — a file added or
   * deleted next to it only showed up after switching directories.
   */
  onRefreshDirectory?: () => void;
  /** Cycle to the previous/next file (touch swipe over the image). */
  onNavigate?: (direction: 'prev' | 'next') => void;
  /**
   * Which neighbours exist. Drives the overlay arrows: a trackpad cannot page
   * through images in a browser (two-finger horizontal swipe is the browser's
   * own back/forward gesture, and WebKit refuses to let a page suppress it), so
   * the arrows stay as the pointer-driven route.
   */
  nav?: { canPrev: boolean; canNext: boolean };
}

// FileContentView dispatches on where the bytes live. A project file has a byte
// endpoint on this server and can be probed, sliced and streamed; a link to
// another origin has none of that and is handed to the browser as-is.
//
// The split is a component boundary rather than a branch inside one component,
// because a conditional `return` before the hooks of a single component would
// make the hook order depend on the path.
function FileContentView(props: FileContentViewProps) {
  return isRemoteURL(props.filePath)
    ? <RemoteFilePreview {...props} />
    : <ProjectFilePreview {...props} />;
}

// RemoteFilePreview shows a file that lives on another origin.
//
// Only the extension can be judged: reading a cross-origin response's headers
// requires the host to send CORS, which public hosts usually do not. So a media
// extension is played by the element straight from the URL (a media element
// needs no CORS to play), and anything else is offered as a link.
function RemoteFilePreview({ filePath, fileName }: FileContentViewProps) {
  const { t } = useTranslation();
  const kind = remoteMediaKind(filePath);
  const openLink = () => { window.open(filePath, '_blank', 'noopener'); };

  if (kind) {
    return (
      <MediaPlayer
        kind={kind}
        src={filePath}
        scope={`remote:${filePath}`}
        labels={{
          failed: t('chat.preview.mediaFailed', 'This video or audio cannot be played in this browser.'),
          // The action for a remote file is opening it, not downloading it
          // through this server — there are no bytes here to save.
          download: t('chat.preview.openLink', 'Open link'),
        }}
        onDownload={openLink}
        className={kind === 'video'
          ? 'max-h-[70vh] max-w-full mx-auto rounded-lg'
          : 'w-full'}
      />
    );
  }

  return (
    <div className="space-y-3 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
      <p>{t('chat.preview.remoteUnsupported', 'This remote file cannot be previewed here.')}</p>
      <Button onClick={openLink} className="inline-flex items-center gap-2">
        <ExternalLink size={15} /> {t('chat.preview.openLink', 'Open link')}
      </Button>
      <p className="text-xs opacity-70 break-all">{fileName}</p>
    </div>
  );
}

// ProjectFilePreview fetches a file's bytes and renders them inline when the type
// is previewable (text/code/image/pdf/audio/video); otherwise it shows a
// "can't be previewed" message. The Download button is rendered by the caller.
//
// Files on disk are not pushed to the UI, so the toolbar carries a manual
// refresh button that re-fetches the latest bytes. HTML files additionally
// toggle between the rendered effect (sandboxed iframe, default) and the raw
// source text.
function ProjectFilePreview({ filePath, fileName, onRefreshDirectory, onNavigate, nav }: FileContentViewProps) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<'head' | 'ready' | 'error'>('head');
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<PreviewPlan | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [contentType, setContentType] = useState('');
  /** User overrode the size refusal ("preview anyway"). */
  const [forced, setForced] = useState(false);
  const [text, setText] = useState('');
  const [objectUrl, setObjectUrl] = useState('');
  /** null = still probing whether the byte URL answers without a header. */
  const [streamable, setStreamable] = useState<boolean | null>(null);
  // Bump refreshTick to re-fetch the file from the server.
  const [refreshTick, setRefreshTick] = useState(0);
  // HTML files: 'rendered' shows the page effect, 'source' shows the text.
  const [htmlView, setHtmlView] = useState<'rendered' | 'source'>('rendered');
  // Origin of an in-progress touch, used for the image swipe gesture.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Reset the HTML view mode only when switching files — a refresh keeps the
  // mode the user is currently looking at.
  useEffect(() => {
    setHtmlView('rendered');
  }, [filePath, fileName]);

  // Probe before fetching. The size decides everything else: without this the
  // page would pull a 200 MB file only to discover it cannot lay it out, which
  // is exactly what used to freeze the tab.
  useEffect(() => {
    let alive = true;
    setPhase('head');
    setError('');
    setPlan(null);
    setText('');
    setObjectUrl('');
    setStreamable(null);
    setForced(false);

    headFile(filePath)
      .then((head) => {
        if (!alive) return;
        setFileSize(head.size);
        setContentType(head.contentType);
        setPlan(decidePreview(fileName, head.contentType, head.size));
        setPhase('ready');
      })
      .catch((e) => {
        if (!alive) return;
        setPhase('error');
        setError(e instanceof Error ? e.message : String(e));
      });

    return () => { alive = false; };
  }, [filePath, fileName, refreshTick]);

  const base = useMemo(
    () => (plan && forced ? forcePreview(plan) : plan),
    [plan, forced],
  );

  // A stream needs the session cookie, because a media element cannot carry the
  // Bearer token. When the probe says the cookie is not accepted, the same file
  // is fetched whole into a blob instead — slower to start and bounded by
  // memory, but it is the only route that can authenticate with a header.
  const effective = useMemo<PreviewPlan | null>(
    () => (base && streamable === false ? blobFallback(base, fileSize) : base),
    [base, streamable, fileSize],
  );

  useEffect(() => {
    if (base?.mode !== 'stream') return;
    let alive = true;
    setStreamable(null);
    canStream(filePath).then((ok) => {
      if (alive) setStreamable(ok);
    });
    return () => { alive = false; };
  }, [base, filePath, refreshTick]);

  // Whole-document and binary paths download once; the windowed path pulls its
  // own slices, so it is deliberately excluded here.
  useEffect(() => {
    if (!effective) return;
    if (effective.mode !== 'full' && effective.mode !== 'object-url') return;

    let alive = true;
    let createdUrl = '';
    // api.file always fetches with cache: 'no-store', so a manual refresh
    // reliably pulls the latest bytes from the server.
    api.file(filePath)
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) {
          setPhase('error');
          setError(`Failed to load file (${res.status})`);
          return;
        }
        if (effective.mode === 'full') {
          const body = await res.blob.text();
          if (!alive) return;
          setText(body);
        } else {
          // A blob URL instead of a data: URL — base64 would add a second copy
          // of the bytes as a string. Media normally streams; it only reaches
          // this branch through blobFallback.
          createdUrl = URL.createObjectURL(res.blob);
          setObjectUrl(createdUrl);
        }
      })
      .catch((e) => {
        if (!alive) return;
        setPhase('error');
        setError(e instanceof Error ? e.message : String(e));
      });

    return () => {
      alive = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [effective, filePath]);

  const previewable = !!effective && effective.mode !== 'download-only' && effective.kind !== 'none';
  const isHtml = !!effective && effective.kind === 'html';
  const canForce = !!plan && forcePreview(plan).mode !== 'download-only';
  const showHtmlRendered = isHtml && htmlView === 'rendered';
  const mediaLabels = useMemo(() => ({
    failed: t('chat.preview.mediaFailed', 'This video or audio cannot be played in this browser.'),
    download: t('chat.preview.download', 'Download'),
  }), [t]);

  return (
    <div className="flex flex-col gap-3">
      {phase === 'head' && (
        <div className="flex items-center justify-center gap-2 py-10 text-gray-500 dark:text-gray-400">
          <Loader2 size={18} className="animate-spin" /> {t('common.loading')}
        </div>
      )}

      {phase === 'error' && (
        <div className="py-6 text-center text-sm text-red-500">
          {error || t('chat.preview.failed', 'Failed to load file')}
        </div>
      )}

      {phase === 'ready' && effective && (
        <>
          {/* Toolbar: current file name + HTML view toggle + manual refresh
              (files change on disk without any push — refresh re-fetches the
              latest bytes). */}
          {previewable && (
            <div className="flex items-center justify-between gap-2">
              <span
                className="min-w-0 truncate text-xs font-medium text-gray-700 dark:text-gray-200"
                title={fileName}
              >
                {fileName}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {isHtml && effective.mode === 'full' && (
                  <div className="flex items-center rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden text-xs">
                    <button type="button" onClick={() => setHtmlView('rendered')}
                      className={cn(
                        'px-2.5 py-1 transition-colors',
                        showHtmlRendered
                          ? 'bg-accent/15 text-accent font-medium'
                          : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/[0.06]',
                      )}>
                      效果
                    </button>
                    <button type="button" onClick={() => setHtmlView('source')}
                      className={cn(
                        'px-2.5 py-1 transition-colors',
                        !showHtmlRendered
                          ? 'bg-accent/15 text-accent font-medium'
                          : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/[0.06]',
                      )}>
                      源码
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRefreshTick((t) => t + 1);
                    onRefreshDirectory?.();
                  }}
                  title={t('chat.refreshFile')}
                  aria-label={t('chat.refreshFile')}
                  className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
          )}

          {effective.mode === 'download-only' && (
            <div className="space-y-3 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
              <p>
                {effective.reason === 'unsupported'
                  ? t('chat.preview.unsupported', 'This file type can’t be previewed.')
                  : t('chat.preview.tooLarge',
                      'This file is {{size}} — too large to open in the preview.',
                      { size: formatBytes(fileSize) })}
              </p>
              <div className="flex items-center justify-center gap-2">
                <Button onClick={() => void downloadFile(filePath, fileName)} className="flex items-center gap-2">
                  <Download size={15} /> {t('chat.preview.download', 'Download')}
                </Button>
                {canForce && (
                  <Button variant="secondary" onClick={() => setForced(true)}>
                    {t('chat.preview.previewAnyway', 'Preview anyway')}
                  </Button>
                )}
              </div>
            </div>
          )}

          {previewable && effective.mode === 'windowed' && (
            <div className="h-[70vh]">
              <TextPreview
                key={`${filePath}:${refreshTick}`}
                totalSize={fileSize}
                readChunk={(offset, limit, signal) => readPreviewChunk(filePath, offset, limit, signal)}
                labels={{
                  loading: t('common.loading'),
                  loadMore: t('chat.preview.loadMore', 'Load more'),
                  download: t('chat.preview.download', 'Download'),
                  failed: t('chat.preview.failed', 'Failed to load file'),
                  retry: t('chat.preview.retry', 'Retry'),
                  larger: t('chat.preview.larger', 'Larger text'),
                  smaller: t('chat.preview.smaller', 'Smaller text'),
                  wrap: t('chat.preview.wrap', 'Wrap lines'),
                  find: t('chat.preview.find', 'Find'),
                  findPlaceholder: t('chat.preview.findPlaceholder', 'Find in loaded text'),
                  noMatch: t('chat.preview.noMatch', 'No match'),
                  resumed: t('chat.preview.resumed', 'Resumed where you left off'),
                  restart: t('chat.preview.restart', 'Start over'),
                }}
                scope={`text:${filePath}`}
                onDownload={() => void downloadFile(filePath, fileName)}
              />
            </div>
          )}

          {previewable && effective.mode === 'full' && text !== '' && showHtmlRendered && (
            // Rendered mode: sandboxed iframe. allow-scripts lets the page's
            // inline JS (charts etc.) run, but WITHOUT allow-same-origin the
            // frame lives in an opaque origin — it cannot reach our cookies
            // or the management API token. srcDoc means relative sibling-file
            // references won't resolve (only inline/CDN assets render).
            // key={refreshTick} remounts the frame on refresh so scripts
            // re-run even when the bytes are identical.
            <iframe
              key={refreshTick}
              srcDoc={text}
              title={fileName}
              sandbox="allow-scripts allow-popups allow-forms"
              className="w-full h-[70vh] rounded-lg border border-gray-200 dark:border-gray-700 bg-white"
            />
          )}

          {previewable && effective.mode === 'full' && text !== '' && !showHtmlRendered && (
            isMarkdown(fileName, contentType)
              ? <div className="max-h-[70vh] overflow-auto"><RenderMarkdown content={text} /></div>
              : <pre className="max-h-[70vh] overflow-auto rounded-lg bg-[#fafafa] dark:bg-[#0d1117] border border-gray-200 dark:border-gray-700/60 p-4 text-[13px] leading-[1.6] font-mono whitespace-pre-wrap break-words text-gray-800 dark:text-gray-100">
                  {text}
                </pre>
          )}

          {previewable && effective.mode === 'stream' && streamable === true && (
            // The element fetches its own ranges, so playback starts after the
            // first buffered seconds and a seek costs one slice instead of
            // waiting for the whole file. key={refreshTick} remounts it on
            // refresh, because a changed src on the same element keeps the old
            // buffered ranges — the position survives that remount.
            <MediaPlayer
              key={refreshTick}
              kind={effective.kind === 'video' ? 'video' : 'audio'}
              src={mediaURL(filePath, refreshTick)}
              scope={`file:${filePath}`}
              labels={mediaLabels}
              onDownload={() => void downloadFile(filePath, fileName)}
              className={effective.kind === 'video'
                ? 'max-h-[70vh] max-w-full mx-auto rounded-lg'
                : 'w-full'}
            />
          )}

          {previewable && effective.mode === 'stream' && streamable !== true && (
            <div className="flex items-center justify-center py-10 text-gray-500 dark:text-gray-400">
              <Loader2 size={18} className="animate-spin" />
            </div>
          )}

          {effective.mode === 'object-url' && objectUrl && (() => {
            // Same sandbox stance for HTML served from a blob URL as for srcDoc.
            if (effective.kind === 'html') {
              return <iframe src={objectUrl} title={fileName} sandbox="allow-scripts allow-popups allow-forms" className="w-full h-[70vh] rounded-lg border border-gray-200 dark:border-gray-700 bg-white" />;
            }
            if (effective.kind === 'image') {
              // Swiping is how people page through images on a phone. A
              // mostly-vertical drag is left alone: that is a scroll.
              return (
                <div
                  className="relative flex items-center justify-center"
                  onTouchStart={(e) => {
                    const touch = e.touches[0];
                    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
                  }}
                  onTouchEnd={(e) => {
                    const start = touchStartRef.current;
                    touchStartRef.current = null;
                    if (!start || !onNavigate) return;
                    const touch = e.changedTouches[0];
                    const dx = touch.clientX - start.x;
                    const dy = touch.clientY - start.y;
                    if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) return;
                    // Content follows the finger: dragging right reveals the
                    // previous file, dragging left the next one.
                    onNavigate(dx > 0 ? 'prev' : 'next');
                  }}
                >
                  <ZoomableImage
                    src={objectUrl}
                    alt={fileName}
                    caption={fileName}
                    wrapperClassName="max-w-full"
                    className="max-h-[70vh] max-w-full rounded-lg"
                  />
                  {onNavigate && nav?.canPrev && (
                    <button
                      type="button"
                      onClick={() => onNavigate('prev')}
                      aria-label={t('chat.previousFile')}
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-3 rounded-full bg-black/35 hover:bg-black/55 active:bg-black/70 text-white backdrop-blur-sm transition-colors"
                    >
                      <ChevronLeft size={20} />
                    </button>
                  )}
                  {onNavigate && nav?.canNext && (
                    <button
                      type="button"
                      onClick={() => onNavigate('next')}
                      aria-label={t('chat.nextFile')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-3 rounded-full bg-black/35 hover:bg-black/55 active:bg-black/70 text-white backdrop-blur-sm transition-colors"
                    >
                      <ChevronRight size={20} />
                    </button>
                  )}
                </div>
              );
            }
            if (effective.kind === 'pdf') return <iframe src={objectUrl} title={fileName} className="w-full h-[70vh] rounded-lg border border-gray-200 dark:border-gray-700" />;
            // Media lands here only when the stream probe failed — the whole
            // file had to be authenticated with the Bearer header. Same player,
            // so position memory still works, but the bytes are already local.
            if (effective.kind === 'audio' || effective.kind === 'video') {
              return (
                <MediaPlayer
                  kind={effective.kind}
                  src={objectUrl}
                  scope={`file:${filePath}`}
                  labels={mediaLabels}
                  onDownload={() => void downloadFile(filePath, fileName)}
                  className={effective.kind === 'video'
                    ? 'max-h-[70vh] max-w-full mx-auto rounded-lg'
                    : 'w-full'}
                />
              );
            }
            return null;
          })()}
        </>
      )}
    </div>
  );
}

// ── Project file browser ────────────────────────────────────
// Right-side drawer to browse/preview files under a project's work dir.
// Always shows a file preview in the body; navigation happens through the
// breadcrumb dropdown (current dir's files + parent) and the left/right arrows
// which cycle only through files (never directories).

interface FileEntry { name: string; type: 'dir' | 'file'; size: number; mtime: number }

// encodeRelPath percent-encodes each slash-separated segment (keeps slashes).
function encodeRelPath(rel: string): string {
  return rel.split('/').map((s) => encodeURIComponent(s)).join('/');
}

function ProjectFileBrowser({ open, projectName, sessionId, sessionName, onClose, onInsertFile, previewWidth, isDesktop, onResizeStart, targetFile }: {
  open: boolean;
  projectName: string;
  // Conversation this browser belongs to: the remembered position is stored
  // per conversation, so switching conversations shows that conversation's own
  // file. The parent remounts the browser per conversation (see its `key`),
  // which is what makes this take effect.
  sessionId: string;
  // Display name of the same conversation, recorded with a share so the
  // sharing list can name where a link came from instead of showing an id.
  sessionName?: string;
  onClose: () => void;
  onInsertFile?: (relPath: string) => void;
  previewWidth: number;
  isDesktop: boolean;
  onResizeStart: (e: React.MouseEvent) => void;
  // A file to jump to, requested from outside (clicking a file link in the
  // transcript). `seq` is bumped per request so repeating the same click still
  // re-runs the jump — without it, React would see an unchanged prop and the
  // browser would stay where the user last browsed.
  targetFile?: { rel: string; seq: number } | null;
}) {
  // Remember the last browsed directory + selected file per conversation so the
  // browser re-opens where the user left off instead of the project root.
  const { t } = useTranslation();
  const navigate = useNavigate();
  const browseKey = useMemo(() => fileBrowserKey(projectName, sessionId), [projectName, sessionId]);
  const remembered = useMemo(() => loadLS<{ path?: string; fileName?: string }>(browseKey), [browseKey]);

  const [currentPath, setCurrentPath] = useState(() => (
    targetFile ? splitFileRel(targetFile.rel).dir : remembered?.path || ''
  ));
  // File to select once the directory listing arrives. Seeded from the jump
  // target when there is one, otherwise from the remembered position.
  const [preferredFileName, setPreferredFileName] = useState(() => (
    targetFile ? splitFileRel(targetFile.rel).name : remembered?.fileName || ''
  ));
  const [entries, setEntries] = useState<FileEntry[]>([]);
  // Directory listings are paginated server-side: a directory with thousands of
  // entries used to arrive in one response and render in one pass.
  const [dirTotal, setDirTotal] = useState(0);
  const [dirNext, setDirNext] = useState(0);
  const [dirLoadingMore, setDirLoadingMore] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(-1);
  // Bumped by the preview's refresh button so the listing reloads in place.
  const [dirRefreshTick, setDirRefreshTick] = useState(0);
  // Closed by default: the directory dropdown is opt-in — open the browser
  // and you get the header breadcrumb + current file body, not a long list
  // of every sibling in the directory. Toggling the breadcrumb opens it.
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fileList = useMemo(() => entries.filter((e) => e.type === 'file'), [entries]);
  const subDirs = useMemo(() => entries.filter((e) => e.type === 'dir'), [entries]);

  const parentPath = useMemo(() => {
    if (!currentPath) return null;
    const idx = currentPath.lastIndexOf('/');
    return idx === -1 ? '' : currentPath.slice(0, idx);
  }, [currentPath]);

  const currentFile = currentIndex >= 0 && currentIndex < fileList.length ? fileList[currentIndex] : null;
  const currentFileRel = currentFile
    ? (currentPath ? `${currentPath}/${currentFile.name}` : currentFile.name)
    : '';

  // ── File sharing ──
  // Sharing hands out a link that works without login, so it is opt-in per
  // file and always revocable. Keyed by the project-relative path so switching
  // files does not leave a stale link on screen.
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareCopied, setShareCopied] = useState<'ok' | 'fail' | null>(null);
  const [shareError, setShareError] = useState('');

  // Clear the share panel when the user navigates to a different file.
  useEffect(() => {
    setShare(null);
    setShareError('');
    setShareCopied(null);
  }, [currentFileRel]);

  const copyShareLink = useCallback(async (url: string) => {
    const ok = await copyText(absoluteShareURL(url));
    setShareCopied(ok ? 'ok' : 'fail');
    setTimeout(() => setShareCopied(null), 2000);
  }, []);

  const createShareForCurrent = useCallback(async () => {
    if (!currentFileRel) return;
    setShareBusy(true);
    setShareError('');
    try {
      const info = await createShare(projectName, currentFileRel, {
        id: sessionId,
        name: sessionName,
      });
      setShare(info);
      await copyShareLink(info.url);
    } catch (e: any) {
      setShareError(e?.message || 'Failed to create share link');
    } finally {
      setShareBusy(false);
    }
  }, [currentFileRel, projectName, sessionId, sessionName, copyShareLink]);

  const revokeCurrentShare = useCallback(async () => {
    if (!share) return;
    setShareBusy(true);
    setShareError('');
    try {
      await revokeShare(share.token);
      setShare(null);
    } catch (e: any) {
      setShareError(e?.message || 'Failed to revoke share link');
    } finally {
      setShareBusy(false);
    }
  }, [share]);

  // Jump to a file requested from outside (a file link clicked in the
  // transcript): move to its directory and select it. The directory dropdown
  // stays closed — the body shows the file, and the breadcrumb above it already
  // gives the directory context the dropdown would.
  useEffect(() => {
    if (!targetFile) return;
    const { dir, name } = splitFileRel(targetFile.rel);
    setCurrentPath(dir);
    setPreferredFileName(name);
    setDropdownOpen(false);
  }, [targetFile]);

  // Load the directory listing whenever the current dir changes. We do NOT
  // force the dropdown open here — openDir/goParent set it true at the call
  // site, and the initial mount intentionally leaves it closed.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError('');
    setDirNext(0);
    // Pagination is opt-in on the server: asking explicitly for the first page
    // is what keeps a 10k-entry directory from arriving (and rendering) in one
    // pass, while old callers that omit the params still get a full listing.
    api.get<any>(
      `/files/${projectName}/${encodeRelPath(currentPath)}?offset=0&limit=${PREVIEW_LIMITS.dirPage}`,
    ).then((data) => {
      if (!alive) return;
      setEntries(data?.entries || []);
      setDirTotal(typeof data?.total === 'number' ? data.total : (data?.entries || []).length);
      setDirNext(typeof data?.next_offset === 'number' ? data.next_offset : 0);
      const files: FileEntry[] = (data?.entries || []).filter((e: FileEntry) => e.type === 'file');
      // Restore the remembered file selection by name; fall back to the
      // first file when the remembered file no longer exists in this dir.
      let idx = 0;
      if (preferredFileName) {
        const found = files.findIndex((f) => f.name === preferredFileName);
        if (found >= 0) idx = found;
      }
      setCurrentIndex(files.length > 0 ? idx : -1);
      setLoading(false);
    }).catch((e) => {
      if (!alive) return;
      setError(e?.message || 'Failed to load directory');
      setEntries([]);
      setDirTotal(0);
      setDirNext(0);
      setCurrentIndex(-1);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [open, currentPath, projectName, preferredFileName, dirRefreshTick]);

  // Append the next page of the current directory. Appending cannot disturb
  // currentIndex: existing entries keep their positions.
  const loadMoreDir = useCallback(async () => {
    if (dirLoadingMore || !dirNext) return;
    setDirLoadingMore(true);
    try {
      const data = await api.get<any>(
        `/files/${projectName}/${encodeRelPath(currentPath)}?offset=${dirNext}&limit=${PREVIEW_LIMITS.dirPage}`,
      );
      setEntries(prev => prev.concat(data?.entries || []));
      setDirTotal(typeof data?.total === 'number' ? data.total : dirTotal);
      setDirNext(typeof data?.next_offset === 'number' ? data.next_offset : 0);
    } catch {
      // Keep what is already listed; the button stays available to retry.
    } finally {
      setDirLoadingMore(false);
    }
  }, [dirLoadingMore, dirNext, projectName, currentPath, dirTotal]);

  // Persist the current dir + selected file so the browser restores position.
  useEffect(() => {
    if (!open) return;
    if (currentPath === '' && currentIndex < 0) return; // skip initial idle
    saveLS(browseKey, { path: currentPath, fileName: currentFile?.name || '' });
  }, [open, browseKey, currentPath, currentFile?.name, currentIndex]);

  // When the file list changes, keep the selection within bounds.
  useEffect(() => {
    if (currentIndex >= fileList.length) setCurrentIndex(fileList.length - 1);
  }, [fileList, currentIndex]);

  const goPrev = () => setCurrentIndex((i) => Math.max(0, i - 1));
  const goNext = () => setCurrentIndex((i) => Math.min(fileList.length - 1, i + 1));

  // Arrow keys are the desktop route between files. A trackpad cannot page
  // through images in a browser — a two-finger horizontal swipe is the
  // browser's own back/forward gesture and WebKit will not let a page suppress
  // it — and reaching for the header chevrons for every step is worse than
  // pressing a key. Ignored while the user is typing.
  const fileCount = fileList.length;
  useEffect(() => {
    if (!open || fileCount === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
      e.preventDefault();
      setCurrentIndex((i) => (e.key === 'ArrowLeft'
        ? Math.max(0, i - 1)
        : Math.min(fileCount - 1, i + 1)));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, fileCount]);

  const pickFile = (i: number) => { setCurrentIndex(i); setDropdownOpen(false); };
  const openDir = (dir: string) => { setCurrentPath(dir); setDropdownOpen(true); };
  const goParent = () => { if (parentPath !== null) { setCurrentPath(parentPath); setDropdownOpen(true); } };

  const breadcrumbSegments = currentPath ? currentPath.split('/') : [];
  const triggerDownload = useCallback(() => {
    if (currentFileRel) downloadFile(`/files/${projectName}/${encodeRelPath(currentFileRel)}`, currentFile?.name || 'file');
  }, [currentFileRel, currentFile, projectName]);

  if (!open) return null;

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/20 dark:bg-black/40 z-40 transition-opacity md:hidden" onClick={onClose} />

      {/* Right-side drawer; on md+ it becomes an inline column that pushes the
          chat left so you can browse the project and type at the same time. */}
      <div
        className={cn(
          'fixed top-0 right-0 h-dvh w-full sm:w-[min(56rem,96vw)] z-50 flex flex-col animate-slide-in-right relative',
          'md:relative md:h-full md:w-[var(--preview-w,46rem)] md:z-auto md:animate-none md:rounded-none min-h-0',
          'bg-white/95 backdrop-blur-xl border-l border-gray-200/80 shadow-2xl shadow-black/15',
          'dark:bg-[#1f2228] dark:border-white/[0.12] dark:shadow-black/70',
        )}
        style={isDesktop ? ({ '--preview-w': `${previewWidth}px` } as React.CSSProperties) : undefined}
      >
        {/* Resize handle (desktop only) — must live inside the positioned
            panel so `absolute left-0` anchors to the preview column. */}
        <div
          onMouseDown={onResizeStart}
          className="hidden md:block absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-[60] hover:bg-accent/40 active:bg-accent/60 transition-colors"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.resizePreview')}
        />
        {/* Header: breadcrumb + nav */}
        <div className="relative flex items-center justify-between gap-2 px-4 h-14 border-b border-gray-200/80 dark:border-white/[0.12] shrink-0">
          {/* Breadcrumb / current dir — click to open dropdown.
              Each segment is its own button so you can jump straight to an
              ancestor (project / demo-project / docs) instead of only stepping
              up one level at a time via "上一级". */}
          <div className="flex items-center gap-1 min-w-0 text-sm font-medium">
            <button
              type="button"
              onClick={() => openDir('')}
              className="flex items-center gap-1 shrink-0 rounded px-1 -mx-1 py-0.5 text-gray-900 dark:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors min-w-0"
            >
              <Folder size={16} className="text-gray-500 dark:text-gray-400 shrink-0" />
              <span className="truncate">{projectName}</span>
            </button>
            {breadcrumbSegments.map((seg, i) => {
              const isCurrent = i === breadcrumbSegments.length - 1;
              return (
                <Fragment key={`${i}-${seg}`}>
                  <span className="text-gray-400 dark:text-gray-500 shrink-0">/</span>
                  <button
                    type="button"
                    onClick={() => openDir(breadcrumbSegments.slice(0, i + 1).join('/'))}
                    aria-current={isCurrent ? 'true' : undefined}
                    className={cn(
                      'shrink-0 rounded px-1 -mx-1 py-0.5 transition-colors truncate max-w-[12rem]',
                      isCurrent
                        ? 'text-accent'
                        : 'text-gray-900 dark:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08]',
                    )}
                    title={breadcrumbSegments.slice(0, i + 1).join('/')}
                  >
                    {seg}
                  </button>
                </Fragment>
              );
            })}
            <button
              type="button"
              onClick={() => setDropdownOpen((v) => !v)}
              aria-label={t('chat.toggleDirList')}
              className="shrink-0 p-0.5 rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
            >
              <ChevronDown size={14} className={cn('transition-transform', dropdownOpen && 'rotate-180')} />
            </button>
          </div>

          {/* Left/right file navigation (files only) */}
          <div className="flex items-center gap-1 shrink-0">
            <button type="button" onClick={goPrev} disabled={currentIndex <= 0} aria-label={t('chat.previousFile')}
              className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors">
              <ChevronLeft size={18} />
            </button>
            <button type="button" onClick={goNext} disabled={currentIndex >= fileList.length - 1 || fileList.length === 0} aria-label={t('chat.nextFile')}
              className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors">
              <ChevronRight size={18} />
            </button>
            <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
              {fileList.length > 0 ? `${currentIndex + 1}/${fileList.length}` : '0/0'}
            </span>
            <button type="button" onClick={onClose} aria-label={t('common.close')} className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors">
              <X size={16} />
            </button>
          </div>

          {/* Dropdown: current dir files + subdirs + parent */}
          {dropdownOpen && (
            <div className="absolute top-full left-0 right-0 mt-0 z-50 max-h-[45vh] overflow-y-auto border-b border-gray-200/80 dark:border-white/[0.12] bg-white/98 dark:bg-[#2a2d34] shadow-xl">
              {parentPath !== null && (
                <button type="button" onClick={goParent}
                  className="w-full flex items-center gap-2 px-4 py-2 text-left text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.08]">
                  <ArrowUp size={14} className="text-gray-500 dark:text-gray-400" /> <span>{t('chat.parentDir')}</span>
                </button>
              )}
              {subDirs.map((d) => (
                <button key={'d' + d.name} type="button" onClick={() => openDir(currentPath ? `${currentPath}/${d.name}` : d.name)}
                  className="w-full flex items-center gap-2 px-4 py-2 text-left text-sm text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08]">
                  <Folder size={14} className="text-amber-500 shrink-0" /> <span className="truncate">{d.name}/</span>
                </button>
              ))}
              {subDirs.length > 0 && fileList.length > 0 && (
                <div className="h-px bg-gray-200/70 dark:bg-white/[0.08] mx-3" />
              )}
              {fileList.map((f, i) => (
                <button key={'f' + f.name} type="button" onClick={() => pickFile(i)}
                  className={cn(
                    'w-full flex items-center gap-2 px-4 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-white/[0.08]',
                    i === currentIndex ? 'bg-accent/15 text-accent' : 'text-gray-800 dark:text-gray-200',
                  )}>
                  <FileText size={14} className="text-gray-500 dark:text-gray-400 shrink-0" /> <span className="truncate">{f.name}</span>
                </button>
              ))}
              {dirNext > 0 && (
                <button
                  type="button"
                  onClick={() => void loadMoreDir()}
                  disabled={dirLoadingMore}
                  className="w-full px-4 py-2 text-left text-xs text-accent hover:bg-accent/5 disabled:opacity-50"
                >
                  {dirLoadingMore
                    ? t('common.loading')
                    : `${t('chat.preview.loadMore', 'Load more')} (${entries.length}/${dirTotal})`}
                </button>
              )}
              {entries.length === 0 && <div className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">{t('chat.emptyDir')}</div>}
            </div>
          )}
        </div>

        {/* Body: always a file preview */}
        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-gray-500">
              <Loader2 size={18} className="animate-spin" /> Loading…
            </div>
          ) : error ? (
            <div className="py-6 text-center text-sm text-red-500">{error}</div>
          ) : currentFile ? (
            <FileContentView
              filePath={`/files/${projectName}/${encodeRelPath(currentFileRel)}`}
              fileName={currentFile.name}
              onRefreshDirectory={() => {
                // Pin the file being viewed before reloading, so a refresh does
                // not jump the selection to the first file of the directory.
                setPreferredFileName(currentFile.name);
                setDirRefreshTick((t) => t + 1);
              }}
              onNavigate={(direction) => (direction === 'prev' ? goPrev() : goNext())}
              nav={{
                canPrev: currentIndex > 0,
                canNext: currentIndex >= 0 && currentIndex < fileList.length - 1,
              }}
            />
          ) : (
            <div className="py-10 text-center text-sm text-gray-400">该目录没有可预览的文件，点上方目录选择</div>
          )}
        </div>

        {/* Bottom action bar */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200/80 dark:border-white/[0.12] shrink-0">
          <button
            type="button"
            onClick={() => currentFileRel && onInsertFile?.(currentFileRel)}
            disabled={!currentFile}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.08] disabled:opacity-40 disabled:pointer-events-none transition-colors"
            title={t('chat.insertPath')}
          >
            <FileDown size={15} /> 插入地址
          </button>
          <div className="flex items-center gap-2">
            {/* Share creates a link that needs no login, so its state is
                shown inline (copied / failed) rather than in a global toast —
                matching the CopyButton pattern used elsewhere. */}
            <button
              type="button"
              onClick={() => (share ? copyShareLink(share.url) : createShareForCurrent())}
              disabled={!currentFile || shareBusy}
              className={cn(
                'flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                shareCopied === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20'
                  : shareCopied === 'fail'
                    ? 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.08]',
                'disabled:opacity-40 disabled:pointer-events-none',
              )}
              title={share ? t('chat.share.copyLink') : t('chat.share.share')}
            >
              {shareBusy ? <Loader2 size={15} className="animate-spin" />
                : shareCopied === 'ok' ? <Check size={15} />
                : shareCopied === 'fail' ? <X size={15} />
                : <Share2 size={15} />}
              {shareCopied === 'ok' ? t('chat.share.linkCopied') : t('chat.share.share')}
            </button>
            {share && (
              <button
                type="button"
                onClick={revokeCurrentShare}
                disabled={shareBusy}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-500 dark:text-gray-400 hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                title={t('chat.share.revoke')}
              >
                <Trash2 size={15} /> {t('chat.share.revoke')}
              </button>
            )}
            <Button onClick={triggerDownload} disabled={!currentFile} className="flex items-center gap-2">
              <Download size={15} /> Download
            </Button>
          </div>
        </div>

        {/* Share panel: the created link plus an explicit "anyone with this
            link can read the file" warning, since sharing bypasses login. */}
        {(share || shareError) && (
          <div className="px-4 pb-3 shrink-0">
            {shareError ? (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg text-xs bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400">
                <X size={14} className="shrink-0 mt-0.5" />
                <span className="break-all">{shareError}</span>
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-900/10 p-3 space-y-2">
                <div className="text-[11px] text-amber-700 dark:text-amber-400">
                  {t('chat.share.warning')}
                </div>
                <div className="flex items-center gap-2">
                  <Link2 size={14} className="shrink-0 text-gray-400" />
                  <input
                    readOnly
                    value={absoluteShareURL(share!.url)}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-2 py-1 rounded-md text-[11px] font-mono bg-white dark:bg-black/30 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300"
                  />
                  <button
                    type="button"
                    onClick={() => copyShareLink(share!.url)}
                    className="shrink-0 px-2 py-1 rounded-md text-[11px] font-medium text-accent hover:bg-accent/10 transition-colors"
                  >
                    {t('chat.share.copyLink')}
                  </button>
                </div>
                {/* A link that has been handed out is easy to forget. This is
                    the way out of the single-file view into the full list. */}
                <button
                  type="button"
                  onClick={() => navigate('/shares')}
                  className="text-[11px] text-accent hover:underline"
                >
                  {t('chat.share.viewAll')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function StatusBadge({ status }: { status: BridgeStatus }) {
  const { t } = useTranslation();
  if (status === 'connected') {
    return (
      <span className="flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-1.5 py-0.5 rounded-full">
        <Circle size={5} className="fill-current" /> {t('sessions.bridgeConnected')}
      </span>
    );
  }
  if (status === 'connecting' || status === 'registering') {
    return (
      <span className="flex items-center gap-1 text-[10px] text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 px-1.5 py-0.5 rounded-full">
        <Loader2 size={9} className="animate-spin" /> {t('sessions.bridgeConnecting')}
      </span>
    );
  }
  // The bridge replaced this connection because another connection registered
  // the same client_id. Retrying would kick that one back, so the socket stays
  // closed until the page is reloaded.
  if (status === 'replaced') {
    return (
      <span
        title={t('sessions.bridgeReplacedHint')}
        className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded-full"
      >
        <WifiOff size={9} /> {t('sessions.bridgeReplaced')}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-[10px] text-gray-400 bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded-full">
      <WifiOff size={9} /> {t('sessions.bridgeDisconnected')}
    </span>
  );
}

// ── Main component ───────────────────────────────────────────

export default function ChatView() {
  const { t } = useTranslation();
  const { name: projectName, id: routeSessionId } = useParams<{ name: string; id?: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  // Session state
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSession, setCurrentSession] = useState<SessionDetail | null>(null);
  // The in-progress message text lives in <ChatComposer>, not here. Keeping it
  // in this component made every keystroke re-render the whole page including
  // the transcript — see the note on ChatComposer.
  const [pickedFiles, setPickedFiles] = useState<PickItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [bridgeCfg, setBridgeCfg] = useState<BridgeConfig | null>(null);
  // Whether the user explicitly picked a session from the drawer
  const [userPickedSession, setUserPickedSession] = useState(false);

  // UI state
  const [cmdOpen, setCmdOpen] = useState(false);
  // Chat header overflow menu (rename / pin).
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Session list order. The preference is shared with the session management
  // page (lib/sessionSortMode.ts), so flipping it in one place flips both.
  const [sortMode, setSortMode] = useState<SessionSortMode>(readSortMode);
  // Local file preview (agent-generated files served via /api/v1/files/...)
  const [previewFile, setPreviewFile] = useState<{ path: string; fileName: string } | null>(null);
  // Project file browser drawer
  const [fileBrowserOpen, setFileBrowserOpen] = useState(false);
  // File the browser should jump to when opened from a transcript link. The
  // seq bumps per request so clicking the same link twice re-runs the jump.
  const [browserTarget, setBrowserTarget] = useState<{ rel: string; seq: number } | null>(null);
  const browserTargetSeq = useRef(0);

  // Resizable preview column width (shared by FilePreview + ProjectFileBrowser).
  // Persisted globally — a UI preference that should carry across projects.
  const [previewWidth, setPreviewWidth] = useState<number>(() => loadLS<number>('cc_preview_width') ?? 640);

  // Whether the layout is on the desktop breakpoint (md ≥768px). Dragging the
  // resize handle only applies there; on mobile both previews are full-screen
  // drawers and the width is ignored.
  const [isDesktop, setIsDesktop] = useState<boolean>(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Begin a column-width drag. `startX`/`startWidth` are captured at mousedown;
  // the width is recomputed on mousemove and persisted on mouseup.
  //
  // The active drag's listeners are held in a ref so the unmount cleanup below
  // can detach them. Previously they were only removed on mouseup, so
  // unmounting mid-drag (navigating away, closing the preview with ESC) leaked
  // the document listeners AND left `cursor`/`userSelect` stuck on <body>.
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const endResize = useCallback(() => {
    resizeCleanupRef.current?.();
    resizeCleanupRef.current = null;
  }, []);

  const beginResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    if (!isDesktop) return;
    // A previous drag that never saw a mouseup must not stack listeners.
    endResize();
    const startX = e.clientX;
    const startWidth = previewWidth;
    const clamp = (w: number) => Math.min(Math.max(w, 320), Math.floor(window.innerWidth * 0.7));
    const onMove = (ev: MouseEvent) => {
      setPreviewWidth(clamp(startWidth + (startX - ev.clientX)));
    };
    const cleanup = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', cleanup);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', cleanup);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    resizeCleanupRef.current = cleanup;
  }, [isDesktop, previewWidth, endResize]);

  // Detach any in-flight drag listeners when the view unmounts.
  useEffect(() => () => { resizeCleanupRef.current?.(); }, []);

  // Persist the width when it changes (mouseup lands here via the move handler
  // that runs setPreviewWidth; we save on every settled change).
  useEffect(() => {
    saveLS('cc_preview_width', previewWidth);
  }, [previewWidth]);

  // Rename session modal target (null = closed)
  const [renameTarget, setRenameTarget] = useState<Session | null>(null);
  // "Files shared from this conversation" modal.
  const [sessionSharesOpen, setSessionSharesOpen] = useState(false);

  const messagesEnd = useRef<HTMLDivElement>(null);
  // Imperative handle on the composer: the project file browser needs to seed
  // the draft with a path without lifting the draft state back up here.
  const composerRef = useRef<ChatComposerHandle>(null);

  // Per-conversation live state. Each Web conversation owns a distinct
  // session_key, and the bridge broadcasts every frame to every client — so
  // the page receives live output for all conversations. Keeping a slice per
  // conversation (instead of one shared transcript) is what lets a background
  // conversation keep streaming while you read another one.
  const store = useChatSessions();
  const { slices, slicesRef, setSlices, ensureSlice, updateSlice, apply, seedHistory, setServerRunning, settleAll } = store;

  // ── Stable routing keys ──────────────────────────────────────
  //
  // `draftKey` is ONE minted key for a conversation that has not been
  // persisted yet. It must be stable: the old code called newConvKey() inside
  // a useMemo, so a fresh random key was minted on every identity change,
  // making the key (and therefore the session-status lookup) unstable.
  //
  // It is minted lazily (on first send into an unsaved conversation) and
  // cleared as soon as that conversation gets a real server id, so the next
  // new conversation mints its own key.
  const [draftKey, setDraftKey] = useState('');
  const draftProjectRef = useRef('');
  useEffect(() => {
    // Switching projects invalidates the draft.
    if (draftProjectRef.current !== projectName) {
      draftProjectRef.current = projectName || '';
      setDraftKey('');
    }
  }, [projectName]);

  // The conversation currently on screen. `currentSession.id` is the routing
  // id once persisted; for an unsaved draft we key the slice by its own key.
  const viewedId = currentSession?.id || draftKey;
  const sessionKey = currentSession?.session_key || draftKey;

  // The frame handler and the session-list poll must stay identity-stable —
  // useBridgeSocket captures the handler once as onMessage, and adding
  // `viewedId` to the poll's deps would rebuild its interval on every
  // navigation — so both read the current view id through this ref.
  const viewedIdRef = useRef(viewedId);
  viewedIdRef.current = viewedId;

  // The fetch/poll callbacks order the list themselves, and rebuilding them on
  // a mode flip would re-run the fetch. Read the mode through this ref instead;
  // the flip re-sorts the array it already has (see changeSortMode).
  const sortModeRef = useRef(sortMode);
  sortModeRef.current = sortMode;

  // Get (or lazily mint) the routing id for the conversation on screen. Called
  // before sending, so a brand-new conversation has a slice to receive into.
  const ensureViewedId = useCallback((): string => {
    if (currentSession?.id) return currentSession.id;
    if (draftKey) return draftKey;
    const key = newConvKey(projectName || '');
    setDraftKey(key);
    return key;
  }, [currentSession?.id, draftKey, projectName]);

  // session_key → conversation id index, used to route frames that carry only
  // a session_key (notably typing_start/typing_stop, which the backend does
  // not stamp with a session_id) and frames from a not-yet-persisted draft.
  const keyToIdRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (sessionKey && viewedId) keyToIdRef.current.set(sessionKey, viewedId);
  }, [sessionKey, viewedId]);
  useEffect(() => {
    for (const s of sessions) {
      if (s.session_key && s.id) keyToIdRef.current.set(s.session_key, s.id);
    }
  }, [sessions]);

  // The slice for the conversation on screen (never undefined for a live view).
  const viewedSlice = viewedId ? slices[viewedId] : undefined;
  const messages = viewedSlice?.messages ?? [];
  const typing = viewedSlice?.typing ?? false;
  const serverRunning = viewedSlice?.serverRunning ?? false;
  const cmdResult: CommandResult | null = viewedSlice?.cmdResult ?? null;

  // When an unsaved draft becomes a persisted session, its live output sits
  // under the draft key while the view now points at the server id. Move the
  // slice across (keyed by session_key so it is unambiguous) and release the
  // draft key so the next "new conversation" mints its own.
  useEffect(() => {
    const id = currentSession?.id;
    const key = currentSession?.session_key;
    if (!id || !key || !draftKey || draftKey !== key) return;
    setDraftKey('');
    setSlices(prev => {
      if (!prev[draftKey] || prev[id]) return prev;
      const { [draftKey]: moved, ...rest } = prev;
      return { ...rest, [id]: moved };
    });
  }, [currentSession?.id, currentSession?.session_key, draftKey, setSlices]);

  // Tell the server this tab is reading the conversation on screen. Presence is
  // what orders the session list (a web client open on a conversation == being
  // read), so it is recorded for auto-selected conversations too — the tab is
  // showing it either way. The heartbeat itself runs from Layout, which is
  // mounted whatever page the user navigates to next.
  useEffect(() => {
    const id = currentSession?.id;
    if (projectName && id) setViewedSession(projectName, id);
  }, [projectName, currentSession?.id]);

  // Guards against out-of-order responses when the user switches conversations
  // quickly: only the newest fetch is allowed to publish its result.
  const fetchSeqRef = useRef(new SequenceGuard());

  // ── Quick prompts ────────────────────────────────────────────
  //
  // Project-scoped, not conversation-scoped: loaded once per project and shown
  // in every conversation of that project. Switching projects fast starts
  // overlapping requests, so publishing is guarded the same way conversation
  // history is.
  const [quickPrompts, setQuickPrompts] = useState<QuickPrompt[]>([]);
  const [promptLimits, setPromptLimits] = useState({ maxContentLength: 2000, maxPerProject: 50 });
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [promptsError, setPromptsError] = useState<string | null>(null);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const promptSeqRef = useRef(new SequenceGuard());

  const loadQuickPrompts = useCallback(async () => {
    if (!projectName) {
      setQuickPrompts([]);
      setPromptsError(null);
      return;
    }
    const seq = promptSeqRef.current;
    const ticket = seq.begin();
    setPromptsLoading(true);
    setPromptsError(null);
    try {
      const data = await listQuickPrompts(projectName);
      if (!seq.isCurrent(ticket)) return;
      setQuickPrompts(data.prompts ?? []);
      setPromptLimits({
        maxContentLength: data.max_content_length || 2000,
        maxPerProject: data.max_per_project || 50,
      });
    } catch (e) {
      if (!seq.isCurrent(ticket)) return;
      setPromptsError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq.isCurrent(ticket)) setPromptsLoading(false);
    }
  }, [projectName]);

  useEffect(() => {
    void loadQuickPrompts();
  }, [loadQuickPrompts]);

  // Another tab may have edited the list. Refresh when the window regains focus
  // instead of polling.
  useEffect(() => {
    const onFocus = () => { void loadQuickPrompts(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadQuickPrompts]);

  // The three mutators return their promise on purpose: the panel keeps the
  // editor open and shows the server's message when a save is rejected.
  const handlePromptCreate = useCallback(async (content: string) => {
    if (!projectName) return;
    const created = await createQuickPrompt(projectName, content);
    setQuickPrompts(prev => [...prev, created]);
  }, [projectName]);

  const handlePromptUpdate = useCallback(async (id: string, content: string) => {
    if (!projectName) return;
    const updated = await updateQuickPrompt(projectName, id, content);
    setQuickPrompts(prev => prev.map(p => (p.id === updated.id ? updated : p)));
  }, [projectName]);

  const handlePromptDelete = useCallback(async (id: string) => {
    if (!projectName) return;
    await deleteQuickPrompt(projectName, id);
    setQuickPrompts(prev => prev.filter(p => p.id !== id));
  }, [projectName]);

  // Load project sessions and auto-select latest (or the one specified in the URL)
  const fetchData = useCallback(async () => {
    if (!projectName) return;
    const seq = fetchSeqRef.current;
    const ticket = seq.begin();
    setLoading(true);
    try {
      const [{ sessions: allSessions }, cfg] = await Promise.all([
        listSessions(projectName),
        fetchBridgeConfig(),
      ]);
      // A newer fetch started while we were awaiting — discard this result.
      if (!seq.isCurrent(ticket)) return;
      // Keep the previous object when nothing actually changed so downstream
      // consumers don't see a new identity (the bridge socket keys off the
      // routing values, but other memos may still depend on the object).
      setBridgeCfg(prev =>
        prev && cfg && prev.port === cfg.port && prev.path === cfg.path && prev.token === cfg.token
          ? prev
          : cfg
      );
      const sorted = sortSessions(allSessions || [], sortModeRef.current);
      setSessions(sorted);

      // Auto-select the newest HUMAN conversation by activity. It deliberately
      // ignores the list order: with the list sorted by what is being read,
      // its first entry is whichever conversation someone has open (possibly
      // in another tab), not the one with the latest message. Scheduled jobs
      // are excluded first for the same reason as before — each run leaves an
      // isolated session behind and would otherwise win on run time.
      const autoTarget = pickLatestActivity(splitByOrigin(sorted).human) || sorted[0] || null;

      const target = routeSessionId
        ? sorted.find(s => s.id === routeSessionId) || null
        : autoTarget;

      if (target) {
        setUserPickedSession(!!routeSessionId);
        const detail = await getSession(projectName, target.id, 200);
        if (!seq.isCurrent(ticket)) return;
        setCurrentSession(detail);
        // Seed (not replace) the conversation's slice: if it already holds
        // live output that arrived from the bridge, that content is newer than
        // the persisted history and must survive.
        seedHistory(target.id, historyToMessages(detail.history || []));
        // REST is authoritative for "is a turn still running". A page reload
        // wipes every bridge frame, so typing/streaming read false even though
        // the backend turn is still going — without this the composer would
        // offer "send" while the agent is mid-answer.
        setServerRunning(target.id, !!detail.running);
        // Pins are stored with the session, so they arrive with its detail.
        // Adopted only when the conversation changes: a later detail fetch must
        // not undo a toggle the reader just made.
        setPinState((prev) => (
          prev.sessionId === detail.id ? prev : { sessionId: detail.id, pins: detail.pins ?? NO_PINS }
        ));
      } else {
        setCurrentSession(null);
      }
    } finally {
      if (seq.isCurrent(ticket)) setLoading(false);
    }
  }, [projectName, routeSessionId, seedHistory, setServerRunning]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Periodically refresh the session list so execution-status badges (running
  // / waiting permission) stay current while other sessions run in parallel.
  //
  // It also keeps the OPEN conversation's server-authoritative busy flag in
  // sync. This is what unsticks a red stop button when a turn ends but the
  // terminal bridge frame was lost, and what flips it back when another client
  // stops a turn. It does NOT reopen the "history clobbers live content"
  // problem the old comment guarded against: only `serverRunning` is written,
  // never `messages`/`typing`.
  //
  // The poll fires every 5s but the payload is almost always identical. Since
  // sortSessions() always builds a fresh array, an unconditional setSessions
  // re-rendered the whole ChatView (including the memoized MessageRow list and
  // the always-mounted SessionDrawer) every 5s forever. Compare a cheap
  // signature of the badge-relevant fields and bail out when nothing changed.
  const refreshSessions = useCallback(async () => {
    if (!projectName) return;
    try {
      const { sessions: allSessions } = await listSessions(projectName);
      const sorted = sortSessions(allSessions || [], sortModeRef.current);
      setSessions(prev => (sessionsSignature(prev) === sessionsSignature(sorted) ? prev : sorted));

      // Read the open conversation from the ref, not from a closure: depending
      // on `viewedId` here would rebuild this callback (and its interval) on
      // every navigation.
      const openId = viewedIdRef.current;
      if (openId) {
        const open = sorted.find(s => s.id === openId);
        if (open) setServerRunning(openId, !!open.running);
      }
    } catch { /* transient — keep last known list */ }
  }, [projectName, setServerRunning]);

  useEffect(() => {
    const timer = setInterval(refreshSessions, 5000);
    return () => clearInterval(timer);
  }, [refreshSessions]);

  // Switch to a different session (user explicitly chose from drawer).
  //
  // This only navigates: the URL change re-runs fetchData (it depends on
  // routeSessionId), which loads the detail and seeds the slice. Doing the
  // fetch here as well produced two concurrent getSession+seedHistory calls
  // for the same conversation, with the slower one winning.
  // A file jump belongs to the conversation whose transcript it was clicked
  // in. Drop it when the conversation changes, so the browser — remounted per
  // conversation via `key` — restores that conversation's own position instead
  // of jumping to the previous one's file.
  useEffect(() => {
    setBrowserTarget(null);
  }, [viewedId]);

  const switchToSession = useCallback((s: Session) => {
    if (!projectName) return;
    setDrawerOpen(false);
    setUserPickedSession(true);
    navigate(`/chat/${projectName}/${s.id}`, { replace: true });
  }, [projectName, navigate]);

  // Rename a session (current or from the drawer list), then refresh.
  const handleSessionRenamed = useCallback(async (target: Session, newName: string) => {
    if (target.id === currentSession?.id) {
      setCurrentSession({ ...currentSession, name: newName });
    }
    await refreshSessions();
  }, [currentSession, refreshSessions]);

  // Toggle pin on a session (current or from the drawer list).
  const togglePinSession = useCallback(async (target: Session) => {
    if (!projectName) return;
    const next = !target.pinned;
    try {
      await updateSession(projectName, target.id, { pinned: next });
      if (target.id === currentSession?.id) {
        setCurrentSession({ ...currentSession, pinned: next });
      }
      await refreshSessions();
    } catch { /* transient */ }
  }, [projectName, currentSession, refreshSessions]);

  // The handler must acknowledge preview_start frames, but the ack sender
  // comes from useBridgeSocket — which is created AFTER the handler (it needs
  // the handler as its onMessage). Route the ack through a ref so the handler
  // keeps a stable identity instead of being re-created on every render.
  const sendPreviewAckRef = useRef<((refId: string, handle: string) => void) | null>(null);

  // Handle a bridge frame by ROUTING it to the conversation it belongs to —
  // not by asking whether it belongs to the conversation on screen.
  //
  // The bridge multicasts every frame to every connected client, so this page
  // sees live output for conversations it is not currently displaying. Those
  // frames must be filed into their own conversation's slice so the turn keeps
  // accumulating while the user reads something else.
  //
  // Resolution order (the frame's own identifiers, strongest first):
  //   1. session_id  — the server session id; most frames carry it.
  //   2. session_key — always present, and the ONLY signal for typing_start /
  //                    typing_stop (the backend does not stamp those) and for
  //                    a conversation that has not been persisted yet.
  //   3. drop        — a conversation this client never opened (e.g. another
  //                    tab's conversation on the same platform).
  const handleBridgeMessage = useCallback((msg: BridgeIncoming) => {
    const msgKey = (msg as any).session_key as string | undefined;
    const msgID = (msg as any).session_id as string | undefined;

    // Resolve the target conversation. Prefer the server session id, but only
    // for a conversation this client knows about (an existing slice, or the
    // one on screen) — otherwise fall back to the session_key index. Falling
    // back unconditionally on an unknown id would let another tab's frame mint
    // a phantom slice here.
    let targetId: string | undefined;
    if (msgID && (msgID === viewedIdRef.current || slicesRef.current[msgID])) {
      targetId = msgID;
    }
    if (!targetId && msgKey) {
      targetId = keyToIdRef.current.get(msgKey);
    }
    if (!targetId) {
      if (msgKey || msgID) {
        console.warn('[heron] bridge frame could not be routed to a conversation', {
          type: msg.type, session_key: msgKey, session_id: msgID,
        });
      }
      return;
    }

    // Learn the key → id association from any frame that carries both, so
    // key-only frames (typing_*) resolve from then on.
    if (msgKey && msgID) keyToIdRef.current.set(msgKey, msgID);

    // A preview must be acknowledged so the backend starts streaming it. Mint
    // the handle here and hand the same value to the reducer, so the ack and
    // the rendered message id agree.
    let previewHandle: string | undefined;
    if (msg.type === 'preview_start') {
      const ps = msg as Extract<BridgeIncoming, { type: 'preview_start' }>;
      previewHandle = `web-preview-${(slicesRef.current[targetId]?.previewHandleCounter ?? 0) + 1}`;
      sendPreviewAckRef.current?.(ps.ref_id, previewHandle);
    }

    apply(targetId, msg, previewHandle);
  }, [apply]);

  const { status: bridgeStatus, sendMessage: bridgeSend, sendCardAction, sendPreviewAck } = useBridgeSocket({
    bridgeCfg,
    sessionKey,
    projectName: projectName || '',
    onMessage: handleBridgeMessage,
  });
  sendPreviewAckRef.current = sendPreviewAck;

  // ── Auto-scroll ──────────────────────────────────────────────
  //
  // Previously this ran `scrollIntoView({behavior:'smooth'})` on every
  // change to `messages` — i.e. on every streaming delta. Hundreds of queued
  // smooth-scroll animations per turn is a major source of the perceived
  // lag, and it also yanked the viewport back down while the user was trying
  // to scroll up and read earlier output.
  //
  // Now: follow only when the user is already near the bottom, scroll
  // instantly (not smoothly) while streaming, and coalesce multiple requests
  // within the same animation frame.
  //
  // Three layers, because any one of them alone leaves the first paint stuck
  // short of the bottom (the v1.3.4 bug):
  //
  //  1. Signature effect — scrolls when the message list changes. This is the
  //     streaming/send path.
  //  2. ResizeObserver on the transcript — scrolls when the CONTENT grows
  //     without a message-list change. This is what covers async height:
  //     HistoryImage swaps a 120x80 placeholder for a (up to 220px) <img>
  //     after its fetch resolves (see markdownBlocks.tsx), and
  //     rehype-highlight re-lays-out code blocks. Both land well after the
  //     requestAnimationFrame in layer 1 has already fired, so layer 1 alone
  //     lands on the placeholder-height bottom and stops mid-transcript.
  //  3. Programmatic-scroll flag — suppresses the scroll events that layers 1
  //     and 2 themselves generate, so a content growth cannot be mistaken for
  //     the user scrolling up and silently disable stickiness.
  //
  // Layer 1 can also fail to fire at all: seedHistory merges into the slice and
  // mergeHistoryIntoSlice deliberately keeps the slice identity when the
  // history is positionally identical (chatSessionsCore.ts), so scrollSignature
  // does not change. The session-switch effect below re-attaches unconditionally
  // to cover that.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);

  // "You are here" for the pinned-message rail. `measurePinRef` is assigned
  // below, once the resolved pins exist; `handleScroll` reaches it through the
  // ref so its own identity (and the memoized transcript it feeds) stays stable.
  const [spyKey, setSpyKey] = useState<string | null>(null);
  const measurePinRef = useRef<() => void>(() => {});
  const spyRafRef = useRef<number | null>(null);
  const spyTailRef = useRef<number | null>(null);
  const spyAtRef = useRef(0);

  // Set while WE are moving the viewport (auto-scroll / jump-to-latest), so a
  // scroll event that fires as a result of it does not get read as user intent.
  // Cleared on the next frame after the scroll has been dispatched; a scroll
  // event is queued before that frame, so handleScroll always sees the flag.
  const programmaticScrollRef = useRef(false);

  // Mirror of `stickToBottomRef` for the "jump to latest" button. The ref is
  // read inside the scroll effect (which must not re-run on its own), so it
  // stays a ref; this state only drives the button's visibility and is
  // updated at most once per crossing (see handleScroll).
  const [atBottom, setAtBottom] = useState(true);

  // Scroll to the newest message instantly and mark the move as ours.
  const scrollToBottom = useCallback(() => {
    programmaticScrollRef.current = true;
    messagesEnd.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    // Clear on the next frame: the scroll event this call queued is delivered
    // before it, so handleScroll still observes the flag.
    requestAnimationFrame(() => { programmaticScrollRef.current = false; });
  }, []);

  const handleScroll = useCallback(() => {
    // Move the rail's "you are here" marker. Deliberately before the stickiness
    // checks below: a programmatic scroll (auto-follow, a pin jump) still moves
    // the reader, and the marker has to follow where the view ended up. Reading
    // row geometry is not free, so a burst of scroll events is coalesced: one
    // measurement per rAF at most every 100ms, plus a trailing one for a flick
    // that ends before the next slot opens.
    if (spyRafRef.current == null && performance.now() - spyAtRef.current > 100) {
      spyRafRef.current = requestAnimationFrame(() => {
        spyRafRef.current = null;
        spyAtRef.current = performance.now();
        if (spyTailRef.current != null) {
          window.clearTimeout(spyTailRef.current);
          spyTailRef.current = null;
        }
        measurePinRef.current();
      });
    } else if (spyTailRef.current == null) {
      spyTailRef.current = window.setTimeout(() => {
        spyTailRef.current = null;
        spyAtRef.current = performance.now();
        measurePinRef.current();
      }, 120);
    }
    const el = scrollRef.current;
    if (!el) return;
    // Our own scroll landing at the bottom must not be re-interpreted as a
    // stickiness decision — and more importantly, a scroll event caused by the
    // content growing under a stationary scrollTop (distance suddenly > 80)
    // must not be read as "the user scrolled up".
    if (programmaticScrollRef.current) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 80;
    stickToBottomRef.current = near;
    // Only flip the state on an actual crossing — a plain setState per scroll
    // event would re-render ChatView (and its whole toolbar) on every wheel tick.
    setAtBottom(prev => (prev === near ? prev : near));
  }, []);

  // Re-attach to the bottom on the NEXT render, without scrolling right now.
  //
  // `updateSlice` only schedules a re-render, so at call time `messagesEnd` has
  // not yet moved past the bubble being appended — scrolling here would land
  // one message short. So we just force the stickiness flags; layers 1 and 2 of
  // the Auto-scroll machinery do the real scroll once the new message is in the
  // DOM (and re-settle it as the row's content finishes laying out).
  //
  // Used by the send paths: sending is an explicit "give me the newest content"
  // action, so it overrides a user who had scrolled up. Without this they would
  // send a message while `stickToBottomRef` was false and never see it.
  const reattachToBottom = useCallback(() => {
    stickToBottomRef.current = true;
    setAtBottom(true);
  }, []);

  // One-shot jump to the newest message, used by the floating button.
  const jumpToBottom = useCallback(() => {
    reattachToBottom();
    programmaticScrollRef.current = true;
    messagesEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    // The smooth animation emits scroll events over several frames; keep the
    // flag up long enough that none of them is read as user intent.
    const clear = () => { programmaticScrollRef.current = false; };
    requestAnimationFrame(clear);
    setTimeout(clear, 400);
  }, [reattachToBottom]);

  // Scroll signature: total message count plus the length of the last
  // message. Depend on this instead of the `messages` array identity so
  // re-renders that don't add content (e.g. a settle pass) don't scroll.
  const lastMsg = messages[messages.length - 1];
  const scrollSignature = `${messages.length}:${lastMsg?.content.length ?? 0}:${lastMsg?.streaming ? 1 : 0}`;

  // Layer 1: message list changed (streaming delta, send, settle).
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    if (scrollRafRef.current != null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      scrollToBottom();
    });
  }, [scrollSignature, typing, scrollToBottom]);

  // Layer 2: the transcript's rendered height changed without a message-list
  // change. This is the fix for the first paint stopping short: the
  // HistoryImage placeholder → real image swap, syntax highlighting, and font
  // loading all resize the content after layer 1 has already run.
  //
  // The observed element is the transcript's single content wrapper (see the
  // Transcript component) — observing the scroller alone would not report
  // anything, because its own border box is fixed by the flex parent while the
  // content inside it overflows.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const scroller = scrollRef.current;
    const content = scroller?.firstElementChild;
    if (!scroller || !content) return;
    let lastHeight = scroller.scrollHeight;
    const ro = new ResizeObserver(() => {
      // Ignore growth while the user is reading history, and ignore shrinks —
      // those are removals (a settled placeholder, a collapsed card) where
      // following would fight the user.
      if (!stickToBottomRef.current) { lastHeight = scroller.scrollHeight; return; }
      if (scroller.scrollHeight <= lastHeight) { lastHeight = scroller.scrollHeight; return; }
      lastHeight = scroller.scrollHeight;
      // Coalesce with layer 1 through the shared rAF slot so a burst of
      // resizes costs one scroll, not one per mutation.
      if (scrollRafRef.current != null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        scrollToBottom();
      });
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [scrollToBottom, loading, viewedId]);

  // Switching (or first opening) a conversation is an explicit "show me this
  // conversation" action, so it re-attaches to the bottom unconditionally —
  // including when the user had scrolled up in the PREVIOUS conversation.
  //
  // This is the layer that covers scrollSignature not changing: seedHistory
  // merges positionally-identical history into the slice and keeps the slice
  // identity (chatSessionsCore.ts), so layer 1 never fires and the transcript
  // is left wherever the scrollTop happened to be.
  //
  // The rAF here may run before the seeded rows are laid out; layer 2 picks up
  // the slack on the resize that follows. Both are needed.
  useEffect(() => {
    if (!viewedId) return;
    stickToBottomRef.current = true;
    setAtBottom(true);
    const id = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(id);
  }, [viewedId, scrollToBottom]);

  // Cancel a pending scroll frame on unmount.
  useEffect(() => () => {
    if (scrollRafRef.current != null) cancelAnimationFrame(scrollRafRef.current);
  }, []);

  // ── Pinned messages ─────────────────────────────────────────
  //
  // The list belongs to the conversation and is stored with it (management API
  // PATCH), so it is seeded from the session detail the page already loads and
  // written back on every toggle. `sessionId` is held next to the list so a
  // render of a switched-to conversation cannot show the previous one's pins
  // before its detail arrives.
  const [pinState, setPinState] = useState<{ sessionId: string; pins: PinnedMessage[] }>({
    sessionId: '',
    pins: NO_PINS,
  });
  const pins = pinState.sessionId === viewedId ? pinState.pins : NO_PINS;
  // Mirror for the handlers, so they stay identity-stable (the memoized
  // transcript depends on it) and can roll back after a failed write.
  const pinsRef = useRef<PinnedMessage[]>(pins);
  pinsRef.current = pins;

  // Only a persisted conversation can hold pins: a draft has no id to store
  // them under yet, and the window before it gets one is a few seconds.
  const canPin = !!currentSession?.id;

  const commitPins = useCallback((next: PinnedMessage[]) => {
    const sessionId = viewedIdRef.current;
    if (!sessionId || !projectName) return;
    const previous = pinsRef.current;
    // Optimistic: the rail answers the click immediately. The response then
    // replaces the list with what was actually stored — the server bounds the
    // list and the labels, so this is where a trimmed entry disappears instead
    // of lingering until the next reload.
    pinsRef.current = next;
    setPinState({ sessionId, pins: next });
    updateSession(projectName, sessionId, { pins: next }).then((saved) => {
      // A newer toggle owns the state now; its own response will settle it.
      if (saved.pins && pinsRef.current === next) {
        pinsRef.current = saved.pins;
        setPinState({ sessionId, pins: saved.pins });
      }
    }).catch(() => {
      // Nothing was stored: put the previous list back, unless the reader has
      // already moved on to a newer change.
      if (pinsRef.current === next) {
        pinsRef.current = previous;
        setPinState({ sessionId, pins: previous });
      }
    });
  }, [projectName]);

  const handleTogglePin = useCallback((msg: ChatMsg) => {
    commitPins(togglePinEntry(pinsRef.current, pinEntry(msg)));
  }, [commitPins]);

  const handleUnpin = useCallback((key: string) => {
    commitPins(pinsRef.current.filter((p) => p.key !== key));
  }, [commitPins]);

  // A pin whose text is no longer in the transcript has nothing to jump to, so
  // it stays out of the rail until that message shows up again.
  const resolvedPins = useMemo(() => resolvePins(pins, messages), [pins, messages]);

  // Which pin the reader is at, so the rail doubles as a table of contents
  // instead of only a jump list. Row geometry is the only source (heights change
  // as markdown, images and code blocks settle), so it is measured on a
  // throttle: a scroll event fires far more often than a reader can perceive the
  // marker moving.
  measurePinRef.current = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (resolvedPins.length === 0) {
      setSpyKey((prev) => (prev === null ? prev : null));
      return;
    }
    const box = scroller.getBoundingClientRect();
    const next = pickActivePin(measurePinRows(scroller, resolvedPins), box.height / 2);
    setSpyKey((prev) => (prev === next ? prev : next));
  };

  // Pins can become resolvable (history arrives), disappear, or be added without
  // any scrolling. Keyed on the resolved row set rather than on `resolvedPins`
  // itself: the array is rebuilt on every message change — including each
  // streamed delta — and measuring row geometry there would put a layout read on
  // the streaming path for no visible benefit.
  const pinSignature = useMemo(() => resolvedPins.map((p) => p.msgKey).join('|'), [resolvedPins]);
  useEffect(() => {
    measurePinRef.current();
  }, [pinSignature]);

  // The row a jump landed on, ringed for a moment so the reader can see where
  // the view moved to. Cleared by a timer rather than by scrolling, so it
  // survives the smooth-scroll animation.
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (flashTimerRef.current != null) window.clearTimeout(flashTimerRef.current);
    if (spyRafRef.current != null) cancelAnimationFrame(spyRafRef.current);
    if (spyTailRef.current != null) window.clearTimeout(spyTailRef.current);
  }, []);

  const handleJumpToPin = useCallback((msgKey: string) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const target = findMessageRow(scroller, msgKey);
    if (!target) return;
    // The move is ours, not the reader's — same contract as the auto-scroll
    // machinery. Stickiness is then dropped explicitly: after landing
    // mid-transcript the view must stay where the reader put it and not chase
    // the next streamed delta.
    programmaticScrollRef.current = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    requestAnimationFrame(() => { programmaticScrollRef.current = false; });
    stickToBottomRef.current = false;
    setAtBottom(false);
    setFlashKey(msgKey);
    // Keep the rail marker on the target while the smooth scroll runs and after
    // the ring fades, instead of waiting for the next throttled measurement.
    setSpyKey(msgKey);
    if (flashTimerRef.current != null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlashKey(null), 1600);
  }, []);

  // If the bridge connection drops mid-turn, no terminal event will arrive for
  // ANY conversation — settle their local stream flags so no red stop button
  // stays stuck. `serverRunning` is intentionally left alone (see settleAll):
  // it is REST-sourced truth, and clearing it here would show a sendable
  // composer for a conversation the backend is still working on.
  useEffect(() => {
    if (bridgeStatus !== 'connected') {
      settleAll();
    }
  }, [bridgeStatus, settleAll]);

  // Reconnect catch-up: while the bridge is down no frames arrive, so a turn
  // that finished during the outage had its final reply written to history but
  // its live push dropped. On the connecting edge, re-pull the VIEWED
  // conversation's history and merge it in (seedHistory is idempotent, so live
  // content is preserved). Background conversations need no special handling:
  // switching to one runs fetchData, which seeds it from history anyway.
  const prevBridgeStatusRef = useRef<BridgeStatus | undefined>(undefined);
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const refetchViewedHistory = useCallback(async () => {
    if (!projectName) return;
    const openId = viewedIdRef.current;
    // No conversation open, or an unsaved draft (nothing persisted to fetch).
    if (!openId || openId === draftKeyRef.current) return;
    try {
      const detail = await getSession(projectName, openId, 200);
      // The user may have switched away while the request was in flight.
      if (viewedIdRef.current !== openId) return;
      seedHistory(openId, historyToMessages(detail.history || []));
      setServerRunning(openId, !!detail.running);
      setPinState((prev) => (
        prev.sessionId === detail.id ? prev : { sessionId: detail.id, pins: detail.pins ?? NO_PINS }
      ));
    } catch {
      /* transient — the 5s status poll and the next frame will catch up */
    }
  }, [projectName, seedHistory, setServerRunning]);
  useEffect(() => {
    const prev = prevBridgeStatusRef.current;
    prevBridgeStatusRef.current = bridgeStatus;
    if (shouldRefetchOnReconnect(prev, bridgeStatus)) {
      void refetchViewedHistory();
    }
  }, [bridgeStatus, refetchViewedHistory]);

  // True while the VIEWED conversation is actively producing a reply. Scoped to
  // the conversation on screen: a background conversation running in parallel
  // must not light up this one's stop button.
  //
  // Busy = the backend says a turn is executing (authoritative, survives a
  // reload) OR this client is locally streaming. OR-ed rather than replaced:
  // the REST flag lags by up to one poll interval, while the WS flag is instant
  // but empty after a reload — together they cover both edges. Never AND-ed,
  // because either source alone may know about a turn the other cannot see.
  const isRunning = serverRunning || typing || messages.some(m => m.streaming);

  const handleStop = useCallback(() => {
    bridgeSend('/stop');
  }, [bridgeSend]);

  // Per-file size cap before we base64-encode it into the bridge frame.
  // base64 inflates ~33%, and the WebSocket frame carries it all in memory:
  // a 1 GiB file becomes a ~1.33 GiB payload, so the browser needs that much
  // free memory (plus a second copy while encoding) to pick it.
  const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

  const addPickedFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const tooBig: string[] = [];

    const readFile = (f: File): Promise<PickItem | null> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl) {
            resolve(null);
            return;
          }
          resolve({
            id: `pick-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            name: f.name,
            mime_type: f.type || 'application/octet-stream',
            dataUrl,
            size: f.size,
            kind: f.type.startsWith('image/') ? 'image' : 'file',
          });
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(f);
      });

    Promise.all(
      list.map((f) => {
        if (f.size > MAX_UPLOAD_BYTES) {
          tooBig.push(f.name);
          return Promise.resolve<PickItem | null>(null);
        }
        return readFile(f);
      }),
    ).then((items) => {
      const ok = items.filter((i): i is PickItem => i !== null);
      if (ok.length > 0) setPickedFiles(prev => [...prev, ...ok]);
      if (tooBig.length > 0) {
        alert(`${t('chat.fileTooBig', 'File too large (>1GB)')}: ${tooBig.join(', ')}`);
      }
    });
  }, [t]);

  const removePickedFile = useCallback((id: string) => {
    setPickedFiles(prev => prev.filter(p => p.id !== id));
  }, []);

  const stripDataUrlPrefix = useCallback((dataUrl: string): string => {
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  }, []);

  // Send message. `content` comes from the composer (which owns the draft), so
  // this callback has no dependency on the text being typed.
  //
  // Sending while a turn is running is intentional: the backend interrupts the
  // turn and runs this message first (interruptible agents) or queues it, and
  // replies with a notice either way. Do not gate this on isRunning.
  //
  // `withAttachments` separates the two callers. The composer sends what the
  // user queued in it; a quick prompt is a self-contained one-click message, so
  // it must neither ride along with those attachments nor clear them.
  const sendMessage = useCallback((content: string, withAttachments: boolean) => {
    if (bridgeStatus !== 'connected') return;
    const text = content.trim();
    const attachments = withAttachments ? pickedFiles : [];
    if (!text && attachments.length === 0) return;

    // Build media payload (only if any attachment is attached).
    const images: { mime_type: string; data: string; file_name?: string }[] = [];
    const files: { mime_type: string; data: string; file_name: string }[] = [];
    attachments.forEach((p) => {
      const b64 = stripDataUrlPrefix(p.dataUrl);
      if (p.kind === 'image') images.push({ mime_type: p.mime_type, data: b64, file_name: p.name });
      else files.push({ mime_type: p.mime_type, data: b64, file_name: p.name });
    });
    const media = images.length > 0 || files.length > 0 ? { ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) } : undefined;

    // Make sure the conversation's slice exists BEFORE sending, so the very
    // first frame (which may only carry a session_key) has somewhere to land.
    const targetId = ensureViewedId();
    ensureSlice(targetId);

    const { token: cmdToken, goesToPanel } = classifyInput(text, knownCommands);
    if (goesToPanel) {
      updateSlice(targetId, s => ({ ...s, pendingCmd: cmdToken }));
    } else {
      updateSlice(targetId, s => ({
        ...s,
        messages: [...s.messages, {
          id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'user' as const,
          content: text,
          timestamp: nowStamp(),
          localMedia: attachments.length > 0 ? attachments : undefined,
        }],
      }));
    }
    bridgeSend(text, media, currentSession?.id);
    if (withAttachments) setPickedFiles([]);
    reattachToBottom();
  }, [pickedFiles, bridgeStatus, bridgeSend, stripDataUrlPrefix, currentSession?.id, ensureViewedId, ensureSlice, updateSlice, reattachToBottom]);

  const handleSend = useCallback((content: string) => {
    sendMessage(content, true);
  }, [sendMessage]);

  // Quick prompts send on click, which makes an accidental click destructive:
  // while a turn is running the backend would interrupt it. The row is inert in
  // that state instead of asking for confirmation — the panel is a shortcut, so
  // it must never cost the user a confirmation dialog to dismiss.
  const handlePromptSend = useCallback((content: string) => {
    if (isRunning) return;
    sendMessage(content, false);
  }, [isRunning, sendMessage]);

  // Stable file-open handler. Must NOT be an inline arrow at the call site:
  // a new function identity on every render would defeat the React.memo on
  // MessageRow / RenderMarkdown / Transcript.
  //
  // Links the engine emits for files in this project open the directory browser
  // on that file: it shows the same content as the standalone preview plus the
  // directory around it (sibling navigation, breadcrumb, share/insert).
  // Anything else — a link for another project, say — keeps the standalone
  // preview, which needs no directory context.
  const handleOpenFile = useCallback((path: string, fileName: string) => {
    const rel = projectName ? relFromFilesHref(path, projectName) : null;
    if (rel === null) {
      setPreviewFile({ path, fileName });
      return;
    }
    setPreviewFile(null);
    browserTargetSeq.current += 1;
    setBrowserTarget({ rel, seq: browserTargetSeq.current });
    setFileBrowserOpen(true);
  }, [projectName]);

  const handleCmdSelect = useCallback((cmd: SlashCommand) => {
    setCmdOpen(false);
    if (bridgeStatus !== 'connected') return;
    const targetId = ensureViewedId();
    ensureSlice(targetId);

    if (chatCommands.has(cmd.cmd)) {
      updateSlice(targetId, s => ({
        ...s,
        messages: [...s.messages, {
          id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'user' as const,
          content: cmd.cmd,
          timestamp: nowStamp(),
        }],
      }));
    } else {
      updateSlice(targetId, s => ({ ...s, pendingCmd: cmd.cmd }));
    }
    bridgeSend(cmd.cmd);
    reattachToBottom();
  }, [bridgeStatus, bridgeSend, ensureViewedId, ensureSlice, updateSlice, reattachToBottom]);

  const handleCardAction = useCallback((value: string) => {
    if (bridgeStatus !== 'connected') return;
    // If the command panel is showing for this conversation, route the
    // follow-up response back to that panel.
    if (viewedId) {
      const shown = slicesRef.current[viewedId]?.cmdResult;
      if (shown) {
        updateSlice(viewedId, s => ({ ...s, pendingCmd: shown.command }));
      }
    }
    sendCardAction(value);
  }, [bridgeStatus, sendCardAction, viewedId, updateSlice, slicesRef]);

  // Create a NEW conversation without disturbing the current one. Uses the
  // management API (same path as the Sessions page) instead of sending /new
  // over the bridge: /new used to reset the CURRENT conversation — killing a
  // running turn and detaching its agent session — and rendered the "/new"
  // text inside the ongoing chat. Creating a session is purely additive:
  // the current conversation keeps running and stays resumable.
  //
  // openInNewTab opens the new conversation in its own tab, leaving this one
  // on the running conversation. The tab is reserved before the request:
  // after the `await` there is no user gesture left and browsers block it.
  const createNewSession = useCallback(async (openInNewTab: boolean) => {
    if (!projectName) return;
    setDrawerOpen(false);
    const newTab = openInNewTab ? reserveTab() : null;
    try {
      const res = await createSession(projectName, { session_key: newConvKey(projectName) });
      const path = `/chat/${projectName}/${res.id}`;
      // If the popup was blocked, navigate here so the new session is reachable.
      if (!openReservedTab(newTab, path)) navigate(path);
    } catch (e) {
      // Creation failed — stay on the current conversation, untouched.
      newTab?.close();
      console.error('create session failed:', e);
    }
  }, [projectName, navigate]);

  const handleNewSession = useCallback(() => { void createNewSession(false); }, [createNewSession]);
  const handleNewSessionInNewTab = useCallback(() => { void createNewSession(true); }, [createNewSession]);

  const canSend = bridgeStatus === 'connected';

  // Execution status of the currently viewed session (from the polled session
  // list). Distinct from isRunning, which tracks this client's live turn.
  const viewedStatus = sessions.find(s => s.session_key === sessionKey);

  // ── Browser tab title ────────────────────────────────────────────
  //
  // The tab strip fits roughly a dozen characters, so the title carries the
  // conversation name plus at most one icon — see lib/pageTitle.ts for why
  // nothing else fits. The name mirrors the header: a conversation the user
  // did not pick deliberately keeps the placeholder, because that is what the
  // header shows too.
  const [tabUnread, setTabUnread] = useState(false);

  // Content that lands while the tab is in the background counts as unread, and
  // focusing the tab clears it. Both halves matter: without the hidden check
  // every reply would flash a dot while the user is watching the stream, and
  // without the visibility listener the dot would never clear.
  const messageCountRef = useRef(messages.length);
  useEffect(() => {
    const prev = messageCountRef.current;
    messageCountRef.current = messages.length;
    if (messages.length > prev && typeof document !== 'undefined' && document.hidden) {
      setTabUnread(true);
    }
  }, [messages.length]);

  // Opening another conversation starts from a clean slate: its history did not
  // "arrive" while the user was away.
  useEffect(() => {
    messageCountRef.current = messages.length;
    setTabUnread(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- length is read, not tracked
  }, [currentSession?.id]);

  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) setTabUnread(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const tabTitle = composeTitle(
    userPickedSession && currentSession ? sessionTitle(currentSession) : t('chat.defaultSession'),
    pickTitleIcon({
      waiting: !!viewedStatus?.waiting_permission,
      unread: tabUnread,
      running: !!viewedStatus?.running,
    }),
  );

  useEffect(() => {
    document.title = tabTitle;
  }, [tabTitle]);

  // Leaving the chat restores the product title; otherwise the tab keeps naming
  // a conversation the user has navigated away from.
  useEffect(() => () => { document.title = DEFAULT_TITLE; }, []);
  const closeCmdPanel = useCallback(() => {
    if (viewedId) updateSlice(viewedId, s => (s.cmdResult ? { ...s, cmdResult: null } : s));
  }, [viewedId, updateSlice]);

  // Stable callbacks for the always-mounted SessionDrawer, so its React.memo
  // is not defeated by a fresh function identity on every render.
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const openRenameModal = useCallback((s: Session) => setRenameTarget(s), []);

  // Flip the order. Re-sorting the array already in state (instead of refetching)
  // keeps the switch instant; the returned list is a fresh array, and ordering
  // is total on the keys the comparator uses, so re-sorting a sorted list is
  // idempotent.
  const changeSortMode = useCallback((mode: SessionSortMode) => {
    writeSortMode(mode);
    setSortMode(mode);
    setSessions(prev => sortSessions(prev, mode));
  }, []);

  if (loading && !currentSession && sessions.length === 0) {
    return <div className="flex items-center justify-center h-64 text-gray-400 animate-pulse">Loading...</div>;
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 animate-fade-in md:flex-row">
      {/* Left chat column; on md+ the open preview drawer becomes an inline
          right column and this column flexes to fill the remaining width.
          `relative` anchors the floating "jump to latest" button below. */}
      <div className="relative flex flex-col flex-1 min-w-0 min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              // Return to wherever the user entered from (chat list, project
              // detail, or session list) rather than always the chat list.
              // navigate(-1) uses SPA history; fall back to /chat on a fresh load.
              if (location.key === 'default') {
                navigate('/chat');
              } else {
                navigate(-1);
              }
            }}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors shrink-0"
            aria-label={t('chat.back')}
          >
            <ArrowLeft size={18} className="text-gray-400" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white truncate">{projectName}</h2>
              {/* Bridge status badge is desktop-only: on mobile the title row
                  is too crowded and connection problems already surface via
                  the input area warning. */}
              <div className="hidden md:block">
                <StatusBadge status={bridgeStatus} />
              </div>
              {viewedStatus?.waiting_permission ? (
                <span className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-1.5 py-0.5 rounded-full shrink-0">
                  <Clock size={9} /> {t('sessions.waitingPermission')}
                </span>
              ) : viewedStatus?.running ? (
                <span className="flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-1.5 py-0.5 rounded-full shrink-0">
                  <Loader2 size={9} className="animate-spin" /> {t('sessions.running')}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex items-center gap-1 min-w-0 max-w-full text-xs text-gray-500 hover:text-accent transition-colors mt-0.5"
            >
              {/* Auto-generated session titles can be long (first user
                  message); truncate so narrow screens keep a tidy header. */}
              <span className="truncate">
                {userPickedSession && currentSession
                  ? sessionTitle(currentSession)
                  : t('chat.defaultSession')}
              </span>
              <ChevronDown size={12} className="shrink-0" />
            </button>
          </div>
        </div>
        {/* Mobile: reserve right padding so the menu/files buttons clear the
            floating hamburger (~40px incl. offset) that the collapsed top bar
            pins at the top-right corner. Desktop has no floating button. */}
        <div className="flex items-center gap-1 shrink-0 pr-12 md:pr-0">
          {/* Rename and pin live in a menu: as separate icons they competed with
              the title on narrow screens (rename was already hidden below md)
              and pushed the header past 320px. */}
          {currentSession && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setSessionMenuOpen((v) => !v)}
                className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                aria-label={t('common.more')}
                aria-haspopup="menu"
                aria-expanded={sessionMenuOpen}
                title={t('common.more')}
              >
                <MoreHorizontal size={18} className="text-gray-400" />
              </button>
              {sessionMenuOpen && (
                <>
                  {/* Click-away layer: covers the viewport below the menu so a
                      tap anywhere else closes it, including on touch devices
                      where there is no hover-out to rely on. */}
                  <div className="fixed inset-0 z-40" onClick={() => setSessionMenuOpen(false)} />
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-1 z-50 min-w-[9rem] rounded-lg border border-gray-200/80 dark:border-white/[0.12] bg-white dark:bg-[#22252b] shadow-xl shadow-black/10 dark:shadow-black/40 py-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setSessionMenuOpen(false); setRenameTarget(currentSession); }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                    >
                      <Pencil size={13} /> {t('sessions.rename')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setSessionMenuOpen(false); togglePinSession(currentSession); }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                    >
                      {currentSession.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                      {currentSession.pinned ? t('sessions.unpin') : t('sessions.pin')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setSessionMenuOpen(false); setSessionSharesOpen(true); }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                    >
                      <Share2 size={13} /> {t('chat.sessionShares.title')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          <button
            type="button"
            // No jump target: opening from here restores the remembered
            // position, it does not reopen the last clicked file.
            onClick={() => { setBrowserTarget(null); setFileBrowserOpen(true); }}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            aria-label={t('chat.browseFiles')}
            title={t('chat.browseFiles')}
          >
            <FolderOpen size={18} className="text-gray-400" />
          </button>
        </div>
      </div>

      {/* Messages — see the Transcript component above for the scrolling /
          memoization notes. The pinned-message rail is a sibling column rather
          than an overlay, so it narrows the transcript instead of covering the
          right-aligned user bubbles. */}
      <div className="flex flex-1 min-h-0 min-w-0">
        <Transcript
          messages={messages}
          typing={typing}
          loading={loading}
          projectName={projectName || ''}
          onOpenFile={handleOpenFile}
          onCardAction={handleCardAction}
          scrollRef={scrollRef}
          onScroll={handleScroll}
          messagesEnd={messagesEnd}
          pins={resolvedPins}
          flashKey={flashKey}
          onTogglePin={handleTogglePin}
          canPin={canPin}
        />
        <PinnedRail
          pins={resolvedPins}
          activeKey={flashKey ?? spyKey}
          onJump={handleJumpToPin}
          onUnpin={handleUnpin}
        />
      </div>

      {/* Input area — see ChatComposer: it owns the draft text so typing does
          not re-render this page (and therefore the transcript).
          `relative` anchors the floating "jump to latest" button, which is
          positioned against this wrapper's TOP edge — i.e. it always hovers
          just above the input bar, however tall the composer grows (multi-line
          draft, attachment chips). Anchoring it to the column's bottom instead
          would need the composer's height, which is not fixed.
          `bottom-full` + a margin keeps the button entirely in the transcript
          area: half-overlapping the border put it on the same line as the
          attachment chips that open inside the composer. */}
      <div className="relative border-t border-gray-200 dark:border-gray-800 pt-3 shrink-0">
        {/* The jump button sits above this container's top edge, exactly where
            the prompt panel opens — hide it while the panel is out. */}
        {!atBottom && messages.length > 0 && !promptsOpen && (
          <button
            type="button"
            onClick={jumpToBottom}
            className={cn(
              'absolute right-4 bottom-full mb-2 z-30',
              'flex items-center justify-center w-9 h-9 rounded-full',
              'bg-white/95 backdrop-blur-xl border border-gray-200/80 shadow-lg shadow-black/10',
              'text-gray-500 hover:text-accent hover:border-accent/40 active:scale-95',
              'dark:bg-[#1f2228]/95 dark:border-white/[0.12] dark:text-gray-300',
              'dark:hover:text-accent dark:shadow-black/50',
              'transition-colors duration-200 animate-fade-in',
            )}
            aria-label={t('chat.jumpToLatest')}
            title={t('chat.jumpToLatest')}
          >
            <ArrowDown size={16} />
          </button>
        )}
        <ChatComposer
          ref={composerRef}
          onSend={handleSend}
          pickedFiles={pickedFiles}
          onRemoveFile={removePickedFile}
          onAddFiles={addPickedFiles}
          canSend={canSend}
          bridgeCfgLoaded={!!bridgeCfg}
          bridgeStatus={bridgeStatus}
          isRunning={isRunning}
          interruptible={viewedStatus?.interruptible ?? false}
          onStop={handleStop}
          cmdOpen={cmdOpen}
          onCmdOpenChange={setCmdOpen}
          onCmdSelect={handleCmdSelect}
          onPromptsOpenChange={setPromptsOpen}
          // An empty list only opens from the prompt button: a focus-triggered
          // card that says "no prompts yet" covers the composer for nothing.
          promptsAvailable={quickPrompts.length > 0}
          promptsSlot={projectName ? ({ close }) => (
            <PromptList
              prompts={quickPrompts}
              loading={promptsLoading}
              loadError={promptsError}
              canSend={canSend}
              isRunning={isRunning}
              maxContentLength={promptLimits.maxContentLength}
              maxPerProject={promptLimits.maxPerProject}
              onSend={handlePromptSend}
              onCreate={handlePromptCreate}
              onUpdate={handlePromptUpdate}
              onDelete={handlePromptDelete}
              onClose={close}
            />
          ) : undefined}
        />
      </div>

      </div>{/* /left chat column */}

      {/* Session drawer */}
      <SessionDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        sessions={sessions}
        currentSessionId={currentSession?.id || ''}
        onSelect={switchToSession}
        onNewSession={handleNewSession}
        onNewSessionInNewTab={handleNewSessionInNewTab}
        onRename={openRenameModal}
        onTogglePin={togglePinSession}
        sortMode={sortMode}
        onSortModeChange={changeSortMode}
      />

      {/* Command result panel */}
      <CommandResultPanel
        result={cmdResult}
        onClose={closeCmdPanel}
        onCardAction={handleCardAction}
      />

      {/* Local file preview modal (agent-generated files) */}
      {previewFile && (
        <FilePreview
          filePath={previewFile.path}
          fileName={previewFile.fileName}
          onClose={() => setPreviewFile(null)}
          previewWidth={previewWidth}
          isDesktop={isDesktop}
          onResizeStart={beginResize}
        />
      )}

      {/* Project file browser drawer.
          `key` remounts it per conversation: the remembered position is stored
          per conversation, and a mounted component would otherwise keep
          showing the previous conversation's directory. */}
      {fileBrowserOpen && (
        <ProjectFileBrowser
          open
          key={viewedId || 'draft'}
          projectName={projectName || ''}
          sessionId={viewedId}
          sessionName={currentSession ? sessionTitle(currentSession) : undefined}
          targetFile={browserTarget}
          onClose={() => setFileBrowserOpen(false)}
          onInsertFile={(relPath) => {
            composerRef.current?.insert(relPath);
          }}
          previewWidth={previewWidth}
          isDesktop={isDesktop}
          onResizeStart={beginResize}
        />
      )}

      {/* Rename session modal */}
      {renameTarget && (
        <RenameSessionModal
          open
          project={projectName || ''}
          session={{ id: renameTarget.id, name: renameTarget.name }}
          onClose={() => setRenameTarget(null)}
          onSaved={(newName) => handleSessionRenamed(renameTarget, newName)}
        />
      )}

      <SessionSharesModal
        open={sessionSharesOpen}
        project={projectName || ''}
        sessionId={viewedId}
        onClose={() => setSessionSharesOpen(false)}
      />
    </div>
  );
}
