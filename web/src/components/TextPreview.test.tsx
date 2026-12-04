/**
 * @vitest-environment jsdom
 */
// The windowed text viewer is the piece that keeps large files from freezing the
// tab, so its two load-bearing properties are tested here: slices stitch back
// into the exact original text (including multi-byte characters split across a
// slice boundary), and only the visible lines are ever mounted.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import TextPreview, { type PreviewChunk } from './TextPreview';

const LABELS = {
  loading: 'Loading…',
  loadMore: 'Load more',
  download: 'Download',
  failed: 'Failed',
  retry: 'Retry',
  larger: 'Larger text',
  smaller: 'Smaller text',
  wrap: 'Wrap lines',
  find: 'Find',
  findPlaceholder: 'Find in loaded text',
  noMatch: 'No match',
  resumed: 'Resumed',
  restart: 'Start over',
};

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  const r = root;
  if (r) act(() => { r.unmount(); });
  container.remove();
  root = null;
  delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
});

/** Serves a byte array slice by slice, the way the endpoint does. */
function serve(bytes: Uint8Array, chunkSize: number) {
  const offsets: number[] = [];
  const readChunk = async (offset: number, limit: number): Promise<PreviewChunk> => {
    offsets.push(offset);
    const size = Math.max(0, Math.min(limit, chunkSize, bytes.length - offset));
    const end = offset + size;
    return {
      bytes: bytes.slice(offset, end),
      totalSize: bytes.length,
      offset,
      returned: size,
      truncated: end < bytes.length,
    };
  };
  return { readChunk, offsets };
}

async function mount(
  readChunk: (offset: number, limit: number) => Promise<PreviewChunk>,
  totalSize: number,
  scope?: string,
) {
  root = createRoot(container);
  await act(async () => {
    root!.render(<TextPreview totalSize={totalSize} readChunk={readChunk} labels={LABELS} scope={scope} />);
    await new Promise((r) => setTimeout(r, 0));
  });
}

const mountedLines = () => Array.from(container.querySelectorAll('[data-testid="preview-line"]'));

async function loadAll() {
  for (let i = 0; i < 100; i++) {
    const more = Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === LABELS.loadMore) as HTMLButtonElement | undefined;
    if (!more) return;
    await act(async () => {
      more.click();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('TextPreview', () => {
  it('stitches multi-byte characters split across slice boundaries', async () => {
    const original = '中文内容测试\n第二行内容\n第三行内容';
    const bytes = new TextEncoder().encode(original);
    // 4-byte slices cut every CJK character (3 bytes each) mid-sequence.
    const { readChunk, offsets } = serve(bytes, 4);

    await mount(readChunk, bytes.length);
    await loadAll();

    expect(offsets.length).toBeGreaterThan(2);
    expect(container.textContent).not.toContain('\uFFFD'); // no replacement chars
    expect(container.textContent).toContain('中文内容测试');
    expect(container.textContent).toContain('第三行内容');
  });

  it('keeps the trailing partial line out of the view until it is complete', async () => {
    const bytes = new TextEncoder().encode('first\nsecond');
    const { readChunk } = serve(bytes, 7); // splits inside "second"

    await mount(readChunk, bytes.length);
    expect(container.textContent).toContain('first');
    expect(container.textContent).not.toContain('second');

    await loadAll();
    expect(container.textContent).toContain('second');
  });

  it('mounts only the visible window of a long file', async () => {
    const total = 2000;
    const text = Array.from({ length: total }, (_, i) => `row-${String(i + 1).padStart(4, '0')}`).join('\n');
    const bytes = new TextEncoder().encode(text);
    const { readChunk } = serve(bytes, 1024 * 1024);

    await mount(readChunk, bytes.length);

    const rendered = mountedLines();
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(150); // 480px viewport / 20px + overscan
    expect(container.textContent).toContain('row-0001');
    expect(container.textContent).not.toContain(`row-${String(total).padStart(4, '0')}`);
  });

  it('cuts a single pathologically long line instead of laying it out', async () => {
    const bytes = new TextEncoder().encode('x'.repeat(5000));
    const { readChunk } = serve(bytes, 1024 * 1024);

    await mount(readChunk, bytes.length);

    const line = mountedLines()[0];
    expect(line).toBeTruthy();
    expect(line.textContent!.length).toBeLessThan(2100);
    expect(line.textContent).toContain('…');
  });

  it('stops offering "load more" once everything is loaded', async () => {
    const bytes = new TextEncoder().encode('only line');
    const { readChunk } = serve(bytes, 4);

    await mount(readChunk, bytes.length);
    expect(container.textContent).toContain(LABELS.loadMore);

    await loadAll();
    expect(container.textContent).not.toContain(LABELS.loadMore);
  });

  it('reports a failed slice without discarding what is already shown', async () => {
    let call = 0;
    const readChunk = async (offset: number): Promise<PreviewChunk> => {
      call++;
      if (call === 1) {
        return { bytes: new TextEncoder().encode('kept line\n'), totalSize: 100, offset, returned: 10, truncated: true };
      }
      throw new Error('network down');
    };

    await mount(readChunk, 100);
    await loadAll();

    expect(container.textContent).toContain('kept line');
    expect(container.textContent).toContain(LABELS.failed);
    expect(container.textContent).toContain('network down');
  });
});

// The bookmark answers "where was I reading", so these pin the two ways it can
// get that wrong: recording how far the file was READ (which pushed the
// position forward on every reopen) and then resuming from it.
describe('TextPreview bookmarks', () => {
  const SCOPE = 'a/notes.txt';
  // 4000 lines of 10 ASCII bytes + newline: ~44 KB, comfortably over the 8 KB
  // threshold below which a bookmark is not worth keeping.
  const lines = Array.from({ length: 4000 }, (_, i) => `line-${String(i + 1).padStart(5, '0')}`);
  const bytes = new TextEncoder().encode(lines.join('\n'));

  /** Absolute byte offset where `lineNo` (1-based) starts. */
  const offsetOfLine = (lineNo: number) => {
    let at = 0;
    for (let i = 0; i < lineNo - 1; i++) at += new TextEncoder().encode(lines[i]).length + 1;
    return at;
  };

  const stored = (scope: string = SCOPE): { offset: number; line: number; size: number } | null => {
    const raw = localStorage.getItem(`cc_text_pos:${scope}`);
    return raw ? JSON.parse(raw) : null;
  };

  const scroller = () => container.querySelector('.overflow-auto') as HTMLDivElement;

  async function scrollToTop(top: number) {
    const el = scroller();
    await act(async () => {
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll'));
      await new Promise((r) => setTimeout(r, 40));
    });
  }

  beforeEach(() => {
    localStorage.clear();
    // jsdom does not provide a frame clock by default; the component throttles
    // scroll work through requestAnimationFrame.
    (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number;
    (globalThis as any).cancelAnimationFrame = (id: number) => clearTimeout(id);
  });

  it('does not move the bookmark just by reopening the file', async () => {
    // The regression: the bookmark used to be written at the end of every
    // slice, so each reopen resumed one slice further — 128 KB, then 1 MB per
    // scroll — with no scroll of the reader's own.
    const first = serve(bytes, 20 * 1024);
    await mount(first.readChunk, bytes.length, SCOPE);
    expect(stored()).toBeNull(); // opened but never scrolled: nothing to remember

    act(() => { root!.unmount(); });
    root = null;

    const second = serve(bytes, 20 * 1024);
    await mount(second.readChunk, bytes.length, SCOPE);
    expect(second.offsets[0]).toBe(0);
  });

  it('remembers the line at the top of the viewport, not the read cursor', async () => {
    const lineHeight = Math.round(14 * 1.65);
    const { readChunk } = serve(bytes, 20 * 1024);
    await mount(readChunk, bytes.length, SCOPE);

    await scrollToTop(lineHeight * 1000); // line 1001 is at the top, past the 8 KB bookmark floor

    const saved = stored();
    expect(saved).not.toBeNull();
    expect(saved!.line).toBe(1000);
    expect(saved!.offset).toBe(offsetOfLine(1001));
    // The read cursor is far ahead of line 101 by now (20 KB per slice); the
    // bookmark must not have followed it.
    expect(saved!.offset).toBeLessThan(20 * 1024);
  });

  it('resumes from the remembered line', async () => {
    const lineHeight = Math.round(14 * 1.65);
    const first = serve(bytes, 20 * 1024);
    await mount(first.readChunk, bytes.length, SCOPE);
    await scrollToTop(lineHeight * 900);

    const saved = stored()!;
    act(() => { root!.unmount(); });
    root = null;

    const second = serve(bytes, 20 * 1024);
    await mount(second.readChunk, bytes.length, SCOPE);

    expect(second.offsets[0]).toBe(saved.offset);
    expect(container.textContent).toContain(lines[900]);
    expect(container.textContent).toContain(LABELS.resumed);
  });

  it('counts multi-byte lines in bytes, across slice boundaries', async () => {
    // The offset has to be a byte position: a line of CJK text is three times
    // its character count, and the slices here cut mid-character, so a
    // character-based count would resume inside the previous line.
    const zh = Array.from({ length: 2000 }, (_, i) => `第${i}行内容`);
    const zhBytes = new TextEncoder().encode(zh.join('\n'));
    const scope = 'a/zh.txt';
    const lineHeight = Math.round(14 * 1.65);
    const { readChunk } = serve(zhBytes, 12 * 1024); // not a multiple of the 13-byte line: cuts mid-character

    await mount(readChunk, zhBytes.length, scope);
    await scrollToTop(lineHeight * 800);

    let expected = 0;
    for (let i = 0; i < 800; i++) expected += new TextEncoder().encode(zh[i]).length + 1;

    const saved = stored(scope);
    expect(saved).not.toBeNull();
    expect(saved!.line).toBe(800);
    expect(saved!.offset).toBe(expected);
  });
});
