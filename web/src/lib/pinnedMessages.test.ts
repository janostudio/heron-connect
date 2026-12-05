import { describe, it, expect } from 'vitest';
import {
  messageKey, excerpt, isPinnable, pinEntry, togglePin, resolvePins, pickActivePin,
} from './pinnedMessages';
import type { ChatMsg } from '@/pages/Chat/chatMessage';

const msg = (over: Partial<ChatMsg> = {}): ChatMsg => ({
  id: 'm1',
  role: 'assistant',
  content: 'the answer',
  ...over,
});

describe('messageKey', () => {
  it('is stable for the same role and text', () => {
    expect(messageKey('assistant', 'same text')).toBe(messageKey('assistant', 'same text'));
  });

  it('separates roles, so a question and its echo are different pins', () => {
    expect(messageKey('user', 'same text')).not.toBe(messageKey('assistant', 'same text'));
  });

  it('separates different texts', () => {
    expect(messageKey('assistant', 'a')).not.toBe(messageKey('assistant', 'b'));
  });
});

describe('excerpt', () => {
  it('collapses whitespace so a multi-line reply stays on one rail line', () => {
    expect(excerpt('first\n\n  two   three')).toBe('first two three');
  });

  it('cuts long text and marks the cut', () => {
    expect(excerpt('x'.repeat(40), 10)).toBe(`${'x'.repeat(10)}…`);
    // The default keeps two lines of the rail; anything beyond is cut.
    expect(excerpt('x'.repeat(100))).toBe(`${'x'.repeat(36)}…`);
  });

  it('drops markdown furniture so the label reads as a sentence', () => {
    expect(excerpt('### 验证\n\n- 48 个测试通过')).toBe('验证 - 48 个测试通过');
    expect(excerpt('1. 每条消息底部都有 pin')).toBe('每条消息底部都有 pin');
    expect(excerpt('> **重点** 与 `code`')).toBe('重点 与 code');
  });

  it('leaves short text alone', () => {
    expect(excerpt('短消息')).toBe('短消息');
  });
});

describe('isPinnable', () => {
  it('accepts a settled text reply', () => {
    expect(isPinnable(msg())).toBe(true);
    expect(isPinnable(msg({ role: 'user', format: 'text' }))).toBe(true);
  });

  it('rejects a row whose text is still arriving', () => {
    expect(isPinnable(msg({ streaming: true }))).toBe(false);
  });

  it('rejects rows without text of their own', () => {
    expect(isPinnable(msg({ content: '' }))).toBe(false);
    expect(isPinnable(msg({ format: 'card' }))).toBe(false);
    expect(isPinnable(msg({ format: 'image' }))).toBe(false);
    expect(isPinnable(msg({ progressCard: { title: 'x' } as any }))).toBe(false);
  });
});

describe('togglePin', () => {
  it('appends in pin order and removes on the second toggle', () => {
    const first = pinEntry(msg({ content: 'one' }));
    const second = pinEntry(msg({ content: 'two' }));

    const pinned = togglePin(togglePin([], first), second);
    expect(pinned.map((p) => p.excerpt)).toEqual(['one', 'two']);

    expect(togglePin(pinned, first).map((p) => p.excerpt)).toEqual(['two']);
  });
});

describe('resolvePins', () => {
  it('points a pin at the row carrying the same text', () => {
    const rows = [msg({ id: 'a', content: 'first' }), msg({ id: 'b', content: 'second' })];
    const resolved = resolvePins([pinEntry(rows[1])], rows);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].msgKey).toBe(messageKey('assistant', 'second'));
  });

  it('follows a text that drifted past the opening characters', () => {
    // What the reader pinned, replayed from history with a footer appended on
    // persist: the digest no longer matches, the opening characters still do.
    const pinned = pinEntry(msg({ content: 'a long answer that keeps going' }));
    const replayed = [msg({ content: 'a long answer that keeps going\n\n*12s · 34 tokens*' })];
    const resolved = resolvePins([pinned], replayed);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].msgKey).toBe(messageKey('assistant', replayed[0].content));
  });

  it('still follows a text that was exactly as long as the label', () => {
    // The stored label has no cut mark here, while the drifted row's does —
    // the comparison has to be on the characters, not on the display string.
    const sixteen = 'x'.repeat(16);
    const pinned = pinEntry(msg({ content: sixteen }));
    expect(pinned.excerpt).toBe(sixteen);
    const replayed = [msg({ content: `${sixteen} and then a footer` })];
    const resolved = resolvePins([pinned], replayed);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].msgKey).toBe(messageKey('assistant', replayed[0].content));
  });

  it('matches a label stored before markdown was stripped out of labels', () => {
    // Older pins kept the opening characters verbatim, leading `##` included.
    const legacy = { key: 'assistant:deadbeef', excerpt: '## 验收标准 1. 每条消息' };
    const rows = [msg({ content: '## 验收标准\n\n1. 每条消息底部都有 pin，已固定的显示为实心' })];
    const resolved = resolvePins([legacy], rows);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].msgKey).toBe(messageKey('assistant', rows[0].content));
  });

  it('refuses to guess when two rows share the opening characters', () => {
    const pinned = pinEntry(msg({ content: '同一段开头，结尾是甲' }));
    const rows = [
      msg({ content: '同一段开头，结尾是甲，后面还有乙' }),
      msg({ content: '同一段开头，结尾是甲，后面还有丙' }),
    ];
    expect(resolvePins([pinned], rows)).toEqual([]);
  });

  it('keeps pin order when only some pins drift', () => {
    const exact = pinEntry(msg({ content: 'first' }));
    const drifted = pinEntry(msg({ content: 'second, longer text' }));
    const rows = [
      msg({ content: 'second, longer text plus a footer' }),
      msg({ content: 'first' }),
    ];
    expect(resolvePins([drifted, exact], rows).map((p) => p.excerpt)).toEqual([
      drifted.excerpt,
      exact.excerpt,
    ]);
  });

  it('drops a pin whose text is not in the transcript', () => {
    expect(resolvePins([pinEntry(msg({ content: 'gone' }))], [msg({ content: 'other' })])).toEqual([]);
  });

  it('ignores rows of the other role with the same text', () => {
    const pinned = pinEntry(msg({ role: 'user', content: 'same words' }));
    expect(resolvePins([pinned], [msg({ role: 'assistant', content: 'same words' })])).toEqual([]);
  });
});

describe('pickActivePin', () => {
  const pins = [
    { msgKey: 'assistant:aa', top: -900 },
    { msgKey: 'assistant:bb', top: 40 },
    { msgKey: 'assistant:cc', top: 700 },
  ];

  it('marks the last pin above the reading line', () => {
    expect(pickActivePin(pins, 400)).toBe('assistant:bb');
  });

  it('moves to the next pin once it crosses the line', () => {
    expect(pickActivePin(pins, 800)).toBe('assistant:cc');
  });

  it('marks the first pin while the reader is above all of them', () => {
    const below = [{ msgKey: 'assistant:bb', top: 300 }, { msgKey: 'assistant:cc', top: 900 }];
    expect(pickActivePin(below, 100)).toBe('assistant:bb');
  });

  it('marks nothing when there is nothing to mark', () => {
    expect(pickActivePin([], 400)).toBeNull();
  });
});
