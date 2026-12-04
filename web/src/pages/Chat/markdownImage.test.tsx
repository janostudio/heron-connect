/**
 * @vitest-environment jsdom
 */
// The failure this guards against: api.file() adds the /api/v1 base itself, so
// handing it a resolved href asked the server for /api/v1/api/v1/files/... and
// every project-relative image 404'd. The resolver's own tests cannot catch
// that — only the call site can.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

const fileCalls: string[] = [];

vi.mock('@/api/client', () => ({
  default: {
    token: '',
    getToken: () => 'tok',
    file: (path: string) => {
      fileCalls.push(path);
      return Promise.resolve({
        ok: true,
        status: 200,
        contentType: 'image/png',
        blob: new Blob(['x'], { type: 'image/png' }),
      });
    },
  },
}));

vi.mock('@/components/ZoomableImage', () => ({
  ZoomableImage: ({ src, alt }: { src: string; alt: string }) => <img data-testid="md-img" src={src} alt={alt} />,
}));

import { RenderMarkdown } from './markdownBlocks';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  fileCalls.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (URL as any).createObjectURL = () => 'blob:mock';
  (URL as any).revokeObjectURL = () => {};
});

afterEach(() => {
  const r = root;
  if (r) act(() => { r.unmount(); });
  container.remove();
  root = null;
  delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
});

async function render(content: string, project = 'repo-a') {
  root = createRoot(container);
  await act(async () => {
    root!.render(<RenderMarkdown content={content} project={project} onOpenFile={() => {}} />);
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('markdown project-relative images', () => {
  it('requests the file without doubling the API base', async () => {
    await render('![shot](screenshot.png)');

    expect(fileCalls).toEqual(['/files/repo-a/screenshot.png']);
    expect(container.querySelector('[data-testid="md-img"]')).toBeTruthy();
  });

  it('resolves nested paths the same way', async () => {
    await render('![chart](docs/img/chart.png)');

    expect(fileCalls).toEqual(['/files/repo-a/docs/img/chart.png']);
  });

  it('leaves absolute and remote sources to the browser', async () => {
    await render('![remote](https://example.com/a.png)\n\n![api](/api/v1/files/repo-a/b.png)');

    expect(fileCalls).toEqual([]); // no token fetch for either
    const imgs = Array.from(container.querySelectorAll('[data-testid="md-img"]')) as HTMLImageElement[];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([
      'https://example.com/a.png',
      '/api/v1/files/repo-a/b.png',
    ]);
  });
});
