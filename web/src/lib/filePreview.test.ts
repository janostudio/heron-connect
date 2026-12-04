import { describe, expect, it } from 'vitest';
import {
  PREVIEW_LIMITS, decidePreview, forcePreview, formatBytes, blobFallback,
  fileIsPreviewable, isMarkdown, isHtmlFile, isTextualFile, attachmentAccept, TEXT_EXTS,
  isRemoteURL, remoteMediaKind,
  type PreviewPlan,
} from './filePreview';

// The decision table is the contract both front ends follow. These tests pin
// every boundary, because "off by one byte" here means either a frozen tab or a
// file the user cannot open at all.

describe('decidePreview — markdown', () => {
  it('renders at the budget and degrades to text just past it', () => {
    expect(decidePreview('a.md', 'text/markdown', PREVIEW_LIMITS.markdownRender))
      .toEqual({ kind: 'markdown', mode: 'full' });
    expect(decidePreview('a.md', 'text/markdown', PREVIEW_LIMITS.markdownRender + 1))
      .toEqual({ kind: 'markdown', mode: 'windowed', degraded: true });
  });

  it('refuses past the text budget but can be forced open', () => {
    const plan = decidePreview('a.md', 'text/markdown', PREVIEW_LIMITS.textWindow + 1);
    expect(plan.mode).toBe('download-only');
    expect(plan.reason).toBe('too-large');
    expect(forcePreview(plan)).toEqual({ kind: 'markdown', mode: 'windowed', degraded: true });
  });
});

describe('decidePreview — plain text', () => {
  it('windows anything up to the text budget', () => {
    expect(decidePreview('app.log', 'text/plain', 1024)).toEqual({ kind: 'text', mode: 'windowed' });
    expect(decidePreview('app.log', 'text/plain', PREVIEW_LIMITS.textWindow))
      .toEqual({ kind: 'text', mode: 'windowed' });
  });

  it('refuses past the budget and can be forced open', () => {
    const plan = decidePreview('app.log', 'text/plain', PREVIEW_LIMITS.textWindow + 1);
    expect(plan).toMatchObject({ mode: 'download-only', reason: 'too-large' });
    expect(forcePreview(plan)).toEqual({ kind: 'text', mode: 'windowed' });
  });

  it('treats source files with an octet-stream type as text', () => {
    expect(decidePreview('main.go', 'application/octet-stream', 4000))
      .toEqual({ kind: 'text', mode: 'windowed' });
  });
});

describe('decidePreview — html', () => {
  it('keeps srcDoc for small documents, blob for larger ones, download past the cap', () => {
    expect(decidePreview('page.html', 'text/html', PREVIEW_LIMITS.htmlSrcDoc))
      .toEqual({ kind: 'html', mode: 'full' });
    expect(decidePreview('page.html', 'text/html', PREVIEW_LIMITS.htmlSrcDoc + 1))
      .toEqual({ kind: 'html', mode: 'object-url' });
    expect(decidePreview('page.html', 'text/html', PREVIEW_LIMITS.htmlInline + 1).mode)
      .toBe('download-only');
  });
});

describe('decidePreview — binary', () => {
  it('uses blob URLs within budget and refuses past it', () => {
    expect(decidePreview('shot.png', 'image/png', 1024)).toEqual({ kind: 'image', mode: 'object-url' });
    expect(decidePreview('shot.png', 'image/png', PREVIEW_LIMITS.imageInline + 1).mode).toBe('download-only');

    expect(decidePreview('doc.pdf', 'application/pdf', 1024)).toEqual({ kind: 'pdf', mode: 'object-url' });
    expect(decidePreview('doc.pdf', 'application/pdf', PREVIEW_LIMITS.pdfInline + 1).mode).toBe('download-only');
  });

  // Media is streamed, so its size is never a refusal reason: the element pulls
  // the ranges it needs and the file never has to fit in a blob.
  it('streams audio and video whatever their size', () => {
    expect(decidePreview('clip.mp4', 'video/mp4', 1024)).toEqual({ kind: 'video', mode: 'stream' });
    expect(decidePreview('clip.mp4', 'video/mp4', 8 * 1024 * 1024 * 1024))
      .toEqual({ kind: 'video', mode: 'stream' });
    expect(decidePreview('voice.mp3', 'audio/mpeg', 1024)).toEqual({ kind: 'audio', mode: 'stream' });
  });

  it('refuses unknown types without offering a force path', () => {
    const plan = decidePreview('archive.zip', 'application/zip', 1024);
    expect(plan).toEqual({ kind: 'none', mode: 'download-only', reason: 'unsupported' });
    expect(forcePreview(plan)).toBe(plan);
  });

  it('leaves already-renderable plans untouched when forced', () => {
    const plan = decidePreview('a.txt', 'text/plain', 10);
    expect(forcePreview(plan)).toBe(plan);
  });
});

// The blob route is the fallback for a session a media element cannot
// authenticate with, so it stays bounded even though streaming is not.
describe('blobFallback', () => {
  const streamed: PreviewPlan = { kind: 'video', mode: 'stream' };

  it('fetches the file whole while it fits in memory', () => {
    expect(blobFallback(streamed, 1024)).toEqual({ kind: 'video', mode: 'object-url' });
    expect(blobFallback(streamed, PREVIEW_LIMITS.mediaBlobFallback))
      .toEqual({ kind: 'video', mode: 'object-url' });
  });

  it('offers only a download past the blob budget', () => {
    expect(blobFallback(streamed, PREVIEW_LIMITS.mediaBlobFallback + 1))
      .toEqual({ kind: 'video', mode: 'download-only', reason: 'too-large' });
  });

  it('leaves plans that are not streams alone', () => {
    const text = decidePreview('a.txt', 'text/plain', 10);
    expect(blobFallback(text, 10)).toBe(text);
  });
});

describe('file type helpers', () => {
  it('classifies by content type and by extension', () => {
    expect(isMarkdown('README.md', '')).toBe(true);
    expect(isMarkdown('README', 'text/markdown')).toBe(true);
    expect(isMarkdown('a.txt', 'text/plain')).toBe(false);

    expect(isHtmlFile('index.html', '')).toBe(true);
    expect(isHtmlFile('page', 'text/html')).toBe(true);

    expect(isTextualFile('notes.md', '')).toBe(true);
    expect(isTextualFile('blob', 'application/json')).toBe(true);
    expect(isTextualFile('blob', 'application/zip')).toBe(false);
  });

  it('keeps every previewable text extension attachable', () => {
    const accept = attachmentAccept();
    for (const ext of TEXT_EXTS) {
      expect(fileIsPreviewable(`sample.${ext}`, '')).toBe(true);
      expect(accept).toContain(`.${ext},`);
    }
    expect(accept).toContain('.tar.gz');
  });
});

// A remote link has no byte endpoint on this server, so the only signal is the
// URL itself: the scheme decides whether it is remote at all, and the extension
// decides what the element should try to play.
describe('remote links', () => {
  it('recognises an absolute http(s) path and nothing else', () => {
    expect(isRemoteURL('https://cdn.example.com/clip.mp4')).toBe(true);
    expect(isRemoteURL('  HTTP://cdn.example.com/clip.mp4  ')).toBe(true);
    expect(isRemoteURL('/files/demo/clip.mp4')).toBe(false);
    expect(isRemoteURL('files/demo/clip.mp4')).toBe(false);
    expect(isRemoteURL('javascript:alert(1)')).toBe(false);
    expect(isRemoteURL('')).toBe(false);
  });

  it('reads the media kind from the extension, ignoring query and fragment', () => {
    expect(remoteMediaKind('https://cdn.example.com/clip.mp4')).toBe('video');
    expect(remoteMediaKind('https://cdn.example.com/CLIP.MP4')).toBe('video');
    expect(remoteMediaKind('https://cdn.example.com/clip.mp4?sig=abc&t=1')).toBe('video');
    expect(remoteMediaKind('https://cdn.example.com/voice.m4a#t=10')).toBe('audio');
    expect(remoteMediaKind('https://cdn.example.com/song.mp3')).toBe('audio');
  });

  it('reports nothing when the type cannot be told from the URL', () => {
    expect(remoteMediaKind('https://cdn.example.com/v/12345')).toBeNull();
    expect(remoteMediaKind('https://cdn.example.com/download.php?file=clip.mp4')).toBeNull();
    expect(remoteMediaKind('https://cdn.example.com/clip.mkv')).toBeNull();
    expect(remoteMediaKind('')).toBeNull();
  });
});

describe('formatBytes', () => {
  it('renders human sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB');
    expect(formatBytes(16 * 1024 * 1024)).toBe('16 MB');
  });
});
