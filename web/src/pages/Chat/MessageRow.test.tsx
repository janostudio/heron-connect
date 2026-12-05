/**
 * @vitest-environment jsdom
 */
// The pin affordance and the scroll anchor live in the message row, and two
// other pieces depend on them: the rail scrolls to `[data-msg-key]`, and the
// pinned set is matched by the same key derivation. Both are pinned here so a
// row rewrite cannot silently break the jump.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import MessageRow from './MessageRow';
import i18n from '@/i18n';
import { findMessageRow, messageKey } from '@/lib/pinnedMessages';
import type { ChatMsg } from './chatMessage';

let container: HTMLDivElement;
let root: Root | null = null;

function renderRow(over: Partial<ChatMsg> = {}, props: Record<string, unknown> = {}) {
  const msg: ChatMsg = { id: 'm1', role: 'assistant', content: '部署计划已确认', ...over };
  root = createRoot(container);
  act(() => {
    root!.render(
      <MessageRow
        msg={msg}
        projectName="proj"
        onOpenFile={() => {}}
        onCardAction={() => {}}
        pinned={false}
        highlighted={false}
        onTogglePin={() => {}}
        canPin
        {...props}
      />,
    );
  });
  return msg;
}

function pinButton(): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button'))
    .find((b) => b.title === String(i18n.t('chat.pins.pin')) || b.title === String(i18n.t('chat.pins.unpin')));
  if (!button) throw new Error('pin button not found');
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

describe('MessageRow pin', () => {
  it('carries the key a rail jump looks for', () => {
    const msg = renderRow();
    const anchor = container.querySelector('[data-msg-key]');
    expect(anchor?.getAttribute('data-msg-key')).toBe(messageKey('assistant', msg.content));
    expect(findMessageRow(container, messageKey('assistant', msg.content))).toBe(anchor);
    expect(findMessageRow(container, messageKey('assistant', 'other text'))).toBeNull();
  });

  it('offers the pin on an assistant row and reports the message', () => {
    const onTogglePin = vi.fn();
    const msg = renderRow({}, { onTogglePin });
    act(() => { pinButton().click(); });
    expect(onTogglePin).toHaveBeenCalledWith(msg);
  });

  it('offers the pin on a user row too', () => {
    renderRow({ role: 'user', content: '关键信息' });
    expect(pinButton().getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the pinned state', () => {
    renderRow({}, { pinned: true });
    expect(pinButton().getAttribute('aria-pressed')).toBe('true');
    expect(pinButton().title).toBe(String(i18n.t('chat.pins.unpin')));
  });

  it('hides both actions while the text is still streaming', () => {
    renderRow({ streaming: true });
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('offers no pin while the conversation has no id to store it under', () => {
    // A draft conversation: the pin has nowhere to live yet, so the control is
    // absent rather than present and inert. Copy still applies.
    renderRow({}, { canPin: false });
    expect(() => pinButton()).toThrow();
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });
});
