/**
 * @vitest-environment jsdom
 */
// Images in this app are mostly screenshots at thumbnail size, so "click to
// enlarge" has to work everywhere and has to be dismissible in the ways people
// expect. These tests pin the component's contract and the markdown wiring that
// routes `![alt](url)` through it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { ZoomableImage } from './ZoomableImage';
import { RenderMarkdown } from '@/pages/Chat/markdownBlocks';

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  document.body.style.overflow = '';
});

async function render(node: React.ReactNode) {
  root = createRoot(container);
  await act(async () => {
    root!.render(<>{node}</>);
  });
}

const dialog = () => document.querySelector('[role="dialog"]');
const thumb = () => container.querySelector('button[aria-label="Zoom in"]') as HTMLElement | null;
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('ZoomableImage', () => {
  it('opens a dialog when the thumbnail is clicked', async () => {
    await render(<ZoomableImage src="/api/v1/files/proj/chart.png" alt="chart" />);

    expect(dialog()).toBeNull();
    await click(thumb());
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('img')!.getAttribute('alt')).toBe('chart');
  });

  it('closes on Escape', async () => {
    await render(<ZoomableImage src="/a.png" alt="a" />);
    await click(thumb());

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(dialog()).toBeNull();
  });

  it('closes when the backdrop is clicked but not when the image is', async () => {
    await render(<ZoomableImage src="/a.png" alt="a" />);
    await click(thumb());

    // Clicking the image itself must keep the viewer open: looking closer is
    // the reason it was opened.
    await click(dialog()!.querySelector('img'));
    expect(dialog()).not.toBeNull();

    await click(dialog());
    expect(dialog()).toBeNull();
  });

  it('locks page scroll while open and restores it after', async () => {
    await render(<ZoomableImage src="/a.png" alt="a" />);
    await click(thumb());
    expect(document.body.style.overflow).toBe('hidden');

    await click(dialog()!.querySelector('button[aria-label="Close"]'));
    expect(dialog()).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('moves focus into the dialog and gives it back on close', async () => {
    await render(<ZoomableImage src="/a.png" alt="a" />);
    // Stand in for a keyboard user: the trigger already has focus.
    thumb()!.focus();

    await click(thumb());
    // aria-modal is a promise: without this, Tab keeps walking the page behind
    // the overlay while the reader believes they are inside it.
    expect(dialog()!.contains(document.activeElement)).toBe(true);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(thumb());
  });

  it('restores page scroll when unmounted while open', async () => {
    await render(<ZoomableImage src="/a.png" alt="a" />);
    await click(thumb());
    expect(document.body.style.overflow).toBe('hidden');

    // A streaming transcript can drop the row (and this component) at any
    // moment; a leaked overflow:hidden would leave the page unscrollable.
    await act(async () => {
      root?.unmount();
    });
    root = null;
    expect(document.body.style.overflow).toBe('');
  });
});

describe('markdown images', () => {
  it('renders ![alt](url) as a zoomable thumbnail', async () => {
    await render(<RenderMarkdown content={'![chart](https://example.com/chart.png)'} />);

    expect(thumb()).not.toBeNull();
    await click(thumb());
    expect(dialog()).not.toBeNull();
    // The caption falls back to alt when the markdown has no title.
    expect(dialog()!.textContent).toContain('chart');
  });
});
