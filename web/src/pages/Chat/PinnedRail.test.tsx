/**
 * @vitest-environment jsdom
 */
// The rail is the only way back to a pinned message from mid-transcript, so its
// two controls have to stay distinct: a click on the entry jumps, a click on the
// remove button unpins — and the remove button must not also trigger the jump
// it sits on top of.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import PinnedRail from './PinnedRail';
import i18n from '@/i18n';
import type { ResolvedPin } from '@/lib/pinnedMessages';

let container: HTMLDivElement;
let root: Root | null = null;

const pin = (key: string, excerpt: string): ResolvedPin => ({ key, excerpt, msgKey: key });

function renderRail(pins: ResolvedPin[], over: Record<string, unknown> = {}) {
  root = createRoot(container);
  act(() => {
    root!.render(
      <PinnedRail pins={pins} activeKey={null} onJump={() => {}} onUnpin={() => {}} {...over} />,
    );
  });
}

/** Entry button for the nth pin (1-based), located through its number label. */
function entryButton(n: number): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button'))
    .find((b) => b.title.startsWith(`${n}. `));
  if (!button) throw new Error(`entry ${n} not found`);
  return button;
}

beforeEach(async () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('en');
});

afterEach(() => {
  const r = root;
  if (r) act(() => { r.unmount(); });
  container.remove();
  root = null;
  delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  vi.restoreAllMocks();
});

describe('PinnedRail', () => {
  it('renders nothing while no message is pinned', () => {
    renderRail([]);
    expect(container.querySelector('aside')).toBeNull();
  });

  it('labels each entry with its number and the opening characters', () => {
    renderRail([pin('assistant:aa', '部署计划'), pin('assistant:bb', '验收标准')]);
    expect(container.textContent).toContain('部署计划');
    expect(container.textContent).toContain('验收标准');
    // Numbered, so the reader can refer to "the second pin" and the phone-sized
    // rail still distinguishes entries.
    expect(container.textContent).toContain('1');
    expect(entryButton(2).textContent).toContain('2');
  });

  it('marks the entry the reader is at', () => {
    renderRail([pin('assistant:aa', '部署计划'), pin('assistant:bb', '验收标准')], {
      activeKey: 'assistant:bb',
    });
    expect(entryButton(1).getAttribute('aria-current')).toBeNull();
    expect(entryButton(2).getAttribute('aria-current')).toBe('true');
  });

  it('jumps to the row a pin resolves to', () => {
    const onJump = vi.fn();
    renderRail([{ key: 'assistant:aa', excerpt: '部署计划', msgKey: 'assistant:cc' }], { onJump });
    act(() => {
      entryButton(1).click();
    });
    expect(onJump).toHaveBeenCalledWith('assistant:cc');
  });

  it('unpins by pin key without jumping', () => {
    const onJump = vi.fn();
    const onUnpin = vi.fn();
    renderRail([pin('assistant:aa', '部署计划')], { onJump, onUnpin });
    act(() => {
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.getAttribute('aria-label') === String(i18n.t('chat.pins.unpin')))!
        .click();
    });
    expect(onUnpin).toHaveBeenCalledWith('assistant:aa');
    expect(onJump).not.toHaveBeenCalled();
  });
});
