import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Minus, Plus, WrapText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PREVIEW_LIMITS, formatBytes } from '@/lib/filePreview';
import { forgetTextPosition, loadTextPosition, saveTextPosition } from '@/lib/textProgress';

/**
 * Windowed text viewer shared by the admin preview and the public share page.
 *
 * What keeps a large file usable:
 *  - slices: the file is read in pieces and never held whole;
 *  - virtualization: only the rows inside the viewport are mounted, so a
 *    100k-line log costs the same DOM as a 40-line one;
 *  - a fixed row height: rows are counted in lines, not pixels, which makes the
 *    virtual window arithmetic exact;
 *  - a small first slice: the first screen appears after one short round trip;
 *  - rAF-throttled scrolling: a scroll storm re-renders once per frame, not
 *    once per event.
 *
 * Two view options adapt it from log scanning to reading: a font size and a
 * wrap toggle. Wrapping keeps the fixed row height by cutting a long line into
 * fixed-width segments when it is appended, so the window math is unchanged and
 * only the segments of one line share its number.
 *
 * A bookmark (byte offset + absolute line number) reopens a long file where the
 * reader stopped.
 */

export interface PreviewChunk {
  bytes: Uint8Array;
  totalSize: number;
  offset: number;
  returned: number;
  truncated: boolean;
}

export interface TextPreviewLabels {
  loading: string;
  loadMore: string;
  download: string;
  failed: string;
  retry: string;
  larger: string;
  smaller: string;
  wrap: string;
  find: string;
  findPlaceholder: string;
  noMatch: string;
  resumed: string;
  /** Action behind the "resumed" notice: read from the first byte again. */
  restart: string;
}

interface Props {
  totalSize: number;
  /** Reads one slice. The caller owns authentication (admin token / share token). */
  readChunk: (offset: number, limit: number, signal?: AbortSignal) => Promise<PreviewChunk>;
  labels: TextPreviewLabels;
  onDownload?: () => void;
  className?: string;
  /** Bookmark namespace (file path, share token). Without it nothing is saved. */
  scope?: string;
}

/** One rendered row: a whole line, or one segment of a wrapped line. */
interface Row {
  /** Absolute line number; the segments of a wrapped line repeat it. */
  no: number;
  text: string;
  /** Only the first segment of a line shows its number. */
  first: boolean;
}

const FONT_SIZES = [12, 14, 16, 18];
/** 14px is the default: a fixed 12px was too small to read comfortably. */
const DEFAULT_FONT_INDEX = 1;
const LINE_RATIO = 1.65;
const OVERSCAN = 20;
/** A line longer than this is shown collapsed until it is clicked. */
const LONG_LINE = 1000;
const FONT_KEY = 'cc_text_font';
const WRAP_KEY = 'cc_text_wrap';
/** Reused: one encoder per line would allocate on every slice. */
const UTF8 = new TextEncoder();
/** Scroll-driven bookmark writes are throttled to this interval. */
const BOOKMARK_THROTTLE_MS = 250;

const readNumber = (key: string, fallback: number): number => {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const n = raw === null || raw === undefined ? NaN : Number(raw);
    return Number.isFinite(n) ? n : fallback;
  } catch {
    return fallback;
  }
};

const writeFlag = (key: string, value: string) => {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* ignore */
  }
};

/**
 * Pick a decoder for the file from its first slice.
 *
 * The slice endpoint always labels its bytes UTF-8, so a legacy-encoded file
 * would otherwise render as replacement characters. A BOM is authoritative;
 * without one the slice is probed as strict UTF-8 up to its last complete
 * character, and a failure is answered with GB18030 — the encoding that
 * actually shows up in Chinese text files. A browser that cannot decode
 * GB18030 falls back to UTF-8 rather than refusing to show anything.
 */
export function createTextDecoder(sample: Uint8Array): TextDecoder {
  if (sample.length >= 3 && sample[0] === 0xEF && sample[1] === 0xBB && sample[2] === 0xBF) {
    return new TextDecoder('utf-8');
  }
  if (sample.length >= 2 && sample[0] === 0xFF && sample[1] === 0xFE) {
    return new TextDecoder('utf-16le');
  }
  if (sample.length >= 2 && sample[0] === 0xFE && sample[1] === 0xFF) {
    return new TextDecoder('utf-16be');
  }
  const head = trimToCharBoundary(sample.subarray(0, Math.min(sample.length, 64 * 1024)));
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head);
    return new TextDecoder('utf-8');
  } catch {
    try {
      return new TextDecoder('gb18030');
    } catch {
      return new TextDecoder('utf-8');
    }
  }
}

/**
 * Drop a trailing incomplete multi-byte character, so a slice boundary is not
 * mistaken for bad encoding.
 */
function trimToCharBoundary(bytes: Uint8Array): Uint8Array {
  let len = bytes.length;
  for (let back = 0; back < 4 && len > 0; back++) {
    const last = bytes[len - 1];
    if ((last & 0x80) === 0) return bytes.subarray(0, len); // ASCII, complete
    if ((last & 0xC0) !== 0x80) {
      // A leading byte whose sequence may be cut short: drop it.
      return bytes.subarray(0, len - 1);
    }
    len--;
  }
  return bytes.subarray(0, len);
}

/** Split one logical line into fixed-width segments (wrap mode). */
function segmentsOf(line: string, chars: number): string[] {
  if (chars <= 0 || line.length <= chars) return [line];
  const out: string[] = [];
  for (let at = 0; at < line.length; at += chars) out.push(line.slice(at, at + chars));
  return out;
}

export default function TextPreview({ totalSize, readChunk, labels, onDownload, className, scope }: Props) {
  const [rowsVersion, setRowsVersion] = useState(0);
  const rowsRef = useRef<Row[]>([]);
  /** Logical lines; a wrap or font change re-derives the rows from them. */
  const rawRef = useRef<string[]>([]);
  /** Absolute line number of rawRef[0] minus one — non-zero after a resume. */
  const lineBaseRef = useRef(0);

  const [loadedBytes, setLoadedBytes] = useState(0);
  const offsetRef = useRef(0);
  /** Trailing partial line of the previous slice, carried until it completes. */
  const pendingRef = useRef('');
  const decoderRef = useRef<TextDecoder | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const doneRef = useRef(false);
  const [resumed, setResumed] = useState(false);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(480);
  const [fontIndex, setFontIndex] = useState(() => {
    const i = readNumber(FONT_KEY, DEFAULT_FONT_INDEX);
    return FONT_SIZES[i] ? i : DEFAULT_FONT_INDEX;
  });
  const [wrap, setWrap] = useState(() => readNumber(WRAP_KEY, 0) === 1);
  const wrapRef = useRef(wrap);
  const [expandedNo, setExpandedNo] = useState<number | null>(null);

  const [find, setFind] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const widthRef = useRef(0);
  const inflightRef = useRef(false);
  /** Monotonic read id, so a superseded read cannot settle the current state. */
  const seqRef = useRef(0);
  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const rafRef = useRef(0);
  const scrollTopRef = useRef(0);
  /**
   * Absolute byte offset where each loaded line starts, indexed the same way as
   * rawRef: entry 0 belongs to line lineBaseRef + 1. This is what lets a
   * bookmark point at the line the reader is looking at instead of at how far
   * the file has been read.
   */
  const lineStartsRef = useRef<number[]>([]);
  /**
   * Byte offset where the unfinished tail (pendingRef) starts, when the
   * previous slice ended mid-line. Null when the slice ended on a newline.
   */
  const pendingStartRef = useRef<number | null>(null);
  const lineHeightRef = useRef(0);
  const lastBookmarkRef = useRef(0);

  const fontSize = FONT_SIZES[fontIndex] ?? FONT_SIZES[DEFAULT_FONT_INDEX];
  const lineHeight = Math.round(fontSize * LINE_RATIO);
  /** Characters per wrapped segment: a monospace glyph is ~0.62em wide. */
  const charsPerLine = wrap ? Math.max(20, Math.floor((widthRef.current || 640) / (fontSize * 0.62))) : 0;
  const charsRef = useRef(charsPerLine);
  charsRef.current = charsPerLine;
  lineHeightRef.current = lineHeight;
  const fontIndexRef = useRef(fontIndex);
  fontIndexRef.current = fontIndex;

  const appendLine = (out: Row[], line: string, no: number, chars: number) => {
    const segments = segmentsOf(line, chars);
    segments.forEach((text, i) => out.push({ no, text, first: i === 0 }));
  };

  /** Re-derive every row — only on a wrap or font change. */
  const rebuild = useCallback(() => {
    const chars = charsRef.current;
    const base = lineBaseRef.current;
    // Keep the reader looking at the same logical line: a wrap or font change
    // alters how many rows each line occupies.
    const el = scrollRef.current;
    const lh = Math.round(FONT_SIZES[fontIndexRef.current] * LINE_RATIO);
    const anchor = el ? rowsRef.current[Math.floor(el.scrollTop / lh)]?.no : undefined;
    const out: Row[] = [];
    rawRef.current.forEach((line, i) => appendLine(out, line, base + i + 1, chars));
    rowsRef.current = out;
    setRowsVersion((v) => v + 1);
    if (el && anchor !== undefined) {
      const at = out.findIndex((row) => row.no === anchor && row.first);
      if (at >= 0) el.scrollTop = at * lh;
    }
  }, []);

  const appendLines = useCallback((lines: string[]) => {
    const chars = charsRef.current;
    const base = lineBaseRef.current;
    const firstIndex = rawRef.current.length;
    const out = rowsRef.current;
    lines.forEach((line, i) => {
      rawRef.current.push(line);
      appendLine(out, line, base + firstIndex + i + 1, chars);
    });
    setRowsVersion((v) => v + 1);
  }, []);

  // A bookmark records WHERE THE READER IS, not how much has been read.
  //
  // It used to be written at the end of every slice, using the read cursor —
  // which meant each reopen advanced it by one slice (128 KB, then 1 MB per
  // scroll). Reloading twice could land the reader a megabyte away from where
  // they were, with no scroll of their own to blame. The read cursor is not a
  // position the reader chose; the top visible line is.
  const saveViewportBookmark = useCallback(() => {
    if (!scope || doneRef.current) return;
    const el = scrollRef.current;
    if (!el || rawRef.current.length === 0) return;
    const row = rowsRef.current[Math.floor(el.scrollTop / (lineHeightRef.current || 1))];
    if (!row) return;
    const offset = lineStartsRef.current[row.no - lineBaseRef.current - 1];
    if (typeof offset !== 'number' || !Number.isFinite(offset)) return;
    saveTextPosition(scope, { offset, line: Math.max(0, row.no - 1), size: totalSize });
  }, [scope, totalSize]);

  const load = useCallback(async () => {
    if (inflightRef.current || doneRef.current) return;
    inflightRef.current = true;
    // A read that was aborted by an unmount must not clear the state of the
    // read that replaced it, so only the newest one settles the flags.
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    const controller = new AbortController();
    abortRef.current = controller;
    const limit = offsetRef.current === 0 ? PREVIEW_LIMITS.firstChunk : PREVIEW_LIMITS.nextChunk;
    // Where this slice starts. The first line's start is carried separately: a
    // line split across slices began in the previous one, and the decoder may
    // still be holding a partial multi-byte character of it, so it cannot be
    // recovered from the slice offset minus the pending text's length.
    const blockStart = offsetRef.current;
    try {
      const chunk = await readChunk(offsetRef.current, limit, controller.signal);
      if (!aliveRef.current || seq !== seqRef.current) return;
      if (!decoderRef.current) decoderRef.current = createTextDecoder(chunk.bytes);
      const text = decoderRef.current.decode(chunk.bytes, { stream: true });
      const segments = (pendingRef.current + text).split('\n');
      let tail = segments.pop() ?? '';
      if (!chunk.truncated && tail) {
        // The file ends without a trailing newline: the tail is a real line.
        segments.push(tail);
        tail = '';
      }
      pendingRef.current = tail;
      // Record each line's starting byte before appending, so a bookmark can
      // be turned back into a slice offset.
      let cursor = pendingStartRef.current ?? blockStart;
      if (segments.length > 0) {
        const starts = lineStartsRef.current;
        for (const line of segments) {
          starts.push(cursor);
          cursor += UTF8.encode(line).length + 1;
        }
        appendLines(segments);
      }
      // The unfinished tail starts right after the last complete line. Set even
      // when this slice held no newline at all (one very long line), so the
      // next slice still knows where that line began.
      pendingStartRef.current = tail ? cursor : null;
      offsetRef.current = chunk.offset + chunk.returned;
      setLoadedBytes(offsetRef.current);
      const finished = !chunk.truncated;
      doneRef.current = finished;
      setDone(finished);
      // Reading to the end clears the bookmark: the next open should start over.
      if (finished && scope) forgetTextPosition(scope);
    } catch (e) {
      if (!aliveRef.current || controller.signal.aborted || seq !== seqRef.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === seqRef.current) {
        inflightRef.current = false;
        abortRef.current = null;
        if (aliveRef.current) setLoading(false);
      }
    }
  }, [appendLines, readChunk, scope]);

  // Mount: resume from the bookmark (if any), then read the first slice.
  useEffect(() => {
    aliveRef.current = true;
    const saved = scope ? loadTextPosition(scope, totalSize) : null;
    if (saved) {
      offsetRef.current = saved.offset;
      lineBaseRef.current = saved.line;
      setResumed(true);
    }
    void load();
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      // The aborted read never reaches its own `finally`, so an immediate
      // remount (StrictMode runs the effect twice) must not see it as in flight.
      inflightRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
    // Once per mounted file: the component is remounted per path upstream, and
    // a second read would duplicate the first slice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track the viewport (row count) and width (wrapped segment length).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer = 0;
    const ro = new ResizeObserver(() => {
      setViewport(el.clientHeight);
      const width = el.clientWidth;
      if (Math.abs(width - widthRef.current) < 8) return;
      widthRef.current = width;
      if (!wrapRef.current) return;
      // Re-flowing walks every loaded line, so it waits for the drag to settle.
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(() => rebuild(), 150);
    });
    ro.observe(el);
    setViewport(el.clientHeight);
    widthRef.current = el.clientWidth;
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [rebuild]);

  // Font size and wrap change the row layout: rebuild once per change.
  useEffect(() => {
    wrapRef.current = wrap;
    writeFlag(FONT_KEY, String(fontIndex));
    writeFlag(WRAP_KEY, wrap ? '1' : '0');
    if (rawRef.current.length > 0) rebuild();
  }, [fontIndex, wrap, rebuild]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    scrollTopRef.current = el.scrollTop;
    // One re-render per frame, however many scroll events arrive.
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        setScrollTop(scrollTopRef.current);
        // Remember where the reader stopped, not how far the file was read.
        // Throttled: a scroll storm must not write localStorage every frame.
        const now = Date.now();
        if (now - lastBookmarkRef.current >= BOOKMARK_THROTTLE_MS) {
          lastBookmarkRef.current = now;
          saveViewportBookmark();
        }
      });
    }
    // Pull the next slice before the reader reaches the end.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) void load();
  }, [load, saveViewportBookmark]);

  const rows = rowsRef.current;
  const total = rows.length;
  const start = Math.max(0, Math.floor(scrollTop / lineHeight) - OVERSCAN);
  const visibleCount = Math.ceil(viewport / lineHeight) + OVERSCAN * 2;
  const end = Math.min(total, start + visibleCount);
  const pct = totalSize > 0 ? Math.min(100, Math.round((loadedBytes / totalSize) * 100)) : 0;
  const lastNo = lineBaseRef.current + rawRef.current.length;
  const gutter = Math.max(44, Math.round(fontSize * 0.62 * (String(Math.max(1, lastNo)).length + 2)));

  const matches = useMemo(() => {
    const query = find.trim().toLowerCase();
    if (!query) return [] as number[];
    const all = rowsRef.current;
    const hits: number[] = [];
    for (let i = 0; i < all.length; i++) {
      if (all[i].first && all[i].text.toLowerCase().includes(query)) hits.push(i);
    }
    return hits;
    // rowsVersion is the signal that rowsRef was rebuilt or extended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find, rowsVersion]);

  const gotoMatch = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (matchCursor + direction + matches.length) % matches.length;
    setMatchCursor(next);
    const el = scrollRef.current;
    if (el) el.scrollTop = Math.max(0, matches[next] * lineHeight - el.clientHeight / 2);
  };

  // Resuming lands mid-file, so everything before the bookmark is absent from
  // this view. This is the way back to the beginning.
  const restart = () => {
    if (loading) return;
    rawRef.current = [];
    rowsRef.current = [];
    lineStartsRef.current = [];
    pendingStartRef.current = null;
    lineBaseRef.current = 0;
    offsetRef.current = 0;
    pendingRef.current = '';
    decoderRef.current = null;
    doneRef.current = false;
    setDone(false);
    setLoadedBytes(0);
    setResumed(false);
    setError('');
    setExpandedNo(null);
    setRowsVersion((v) => v + 1);
    if (scope) forgetTextPosition(scope);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setScrollTop(0);
    void load();
  };

  if (total === 0 && loading) {
    return (
      <div className={cn('flex items-center justify-center gap-2 py-10 text-sm text-gray-500 dark:text-gray-400', className)}>
        <Loader2 size={18} className="animate-spin" />
        {labels.loading}
      </div>
    );
  }

  const btn = 'rounded-lg border border-gray-200 px-2 py-1 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.06]';

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="mb-1 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span className="tabular-nums">
          {formatBytes(loadedBytes)} / {formatBytes(totalSize)} · {pct}%
        </span>

        <span className="inline-flex items-center gap-1">
          <button type="button" className={btn} aria-label={labels.smaller} title={labels.smaller}
            disabled={fontIndex === 0} onClick={() => setFontIndex((i) => Math.max(0, i - 1))}>
            <Minus size={12} />
          </button>
          <button type="button" className={btn} aria-label={labels.larger} title={labels.larger}
            disabled={fontIndex === FONT_SIZES.length - 1} onClick={() => setFontIndex((i) => Math.min(FONT_SIZES.length - 1, i + 1))}>
            <Plus size={12} />
          </button>
          <button type="button" className={cn(btn, wrap && 'bg-accent/15 text-accent')} aria-pressed={wrap}
            title={labels.wrap} aria-label={labels.wrap} onClick={() => setWrap((w) => !w)}>
            <WrapText size={12} />
          </button>
        </span>

        <input
          value={find}
          onChange={(e) => { setFind(e.target.value); setMatchCursor(0); }}
          onKeyDown={(e) => { if (e.key === 'Enter') gotoMatch(e.shiftKey ? -1 : 1); }}
          placeholder={labels.findPlaceholder}
          aria-label={labels.find}
          className="w-44 rounded-lg border border-gray-200 px-2 py-1 text-gray-700 placeholder:text-gray-400 dark:border-gray-700 dark:bg-transparent dark:text-gray-200"
        />
        {find.trim() !== '' && (
          <span className="inline-flex items-center gap-1 tabular-nums">
            {matches.length > 0 ? `${matchCursor + 1}/${matches.length}` : labels.noMatch}
            <button type="button" className={btn} aria-label={labels.find} disabled={matches.length === 0}
              onClick={() => gotoMatch(-1)}><ChevronUp size={12} /></button>
            <button type="button" className={btn} aria-label={labels.find} disabled={matches.length === 0}
              onClick={() => gotoMatch(1)}><ChevronDown size={12} /></button>
          </span>
        )}

        {resumed && (
          <button type="button" onClick={restart} title={labels.restart} className="underline decoration-dotted underline-offset-2 opacity-80 hover:opacity-100">
            {labels.resumed}
          </button>
        )}

        <span className="ml-auto inline-flex items-center gap-2">
          {!done && (
            <button type="button" onClick={() => void load()} disabled={loading} className={btn}>
              {loading ? labels.loading : labels.loadMore}
            </button>
          )}
          {error !== '' && (
            <button type="button" onClick={() => void load()} className={btn}>{labels.retry}</button>
          )}
          {onDownload && (
            <button type="button" onClick={onDownload} className={btn}>{labels.download}</button>
          )}
        </span>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto rounded-lg border border-gray-200 bg-[#fafafa] font-mono dark:border-gray-700/60 dark:bg-[#0d1117]"
        style={{ fontSize: `${fontSize}px`, lineHeight: `${lineHeight}px` }}
      >
        <div style={{ height: total * lineHeight, position: 'relative' }}>
          <div style={{ transform: `translateY(${start * lineHeight}px)` }}>
            {rows.slice(start, end).map((row, i) => {
              const tooLong = !wrap && row.text.length > LONG_LINE;
              const collapsed = tooLong && expandedNo !== row.no;
              const text = collapsed ? `${row.text.slice(0, LONG_LINE)}…` : row.text;
              return (
                <div
                  key={start + i}
                  data-testid="preview-line"
                  className={cn('flex px-2', tooLong && 'cursor-pointer')}
                  style={{ height: lineHeight }}
                  onClick={tooLong ? () => setExpandedNo((prev) => (prev === row.no ? null : row.no)) : undefined}
                >
                  <span
                    className="shrink-0 select-none pr-3 text-right text-gray-400 dark:text-gray-600"
                    style={{ width: gutter }}
                  >
                    {row.first ? row.no : ''}
                  </span>
                  <span className={cn(
                    'whitespace-pre text-gray-800 dark:text-gray-100',
                    expandedNo === row.no && 'min-w-0 overflow-x-auto',
                  )}>
                    {text}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {error !== '' && <span className="mt-1 text-xs text-red-500">{labels.failed}: {error}</span>}
    </div>
  );
}
