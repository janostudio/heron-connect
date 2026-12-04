import { describe, it, expect } from 'vitest';
import {
  emptySlice, applyFrame, mergeHistoryIntoSlice, historyToMessages,
  isHistoryMessage, settledMessages, setServerRunning, shouldRefetchOnReconnect, type SessionSlice,
} from './chatSessionsCore';
import type { ChatMsg } from './chatMessage';
import type { BridgeIncoming } from '@/hooks/useBridgeSocket';

// ── Helpers ──────────────────────────────────────────────────

const sliceWith = (...messages: ChatMsg[]): SessionSlice => ({ ...emptySlice(), messages });

const assistant = (id: string, content: string, extra: Partial<ChatMsg> = {}): ChatMsg =>
  ({ id, role: 'assistant', content, format: 'markdown', ...extra });

const user = (id: string, content: string): ChatMsg =>
  ({ id, role: 'user', content });

const frame = (f: Partial<BridgeIncoming> & { type: string }): BridgeIncoming =>
  f as BridgeIncoming;

const KEY_A = 'bridge:web-admin:p:conv-aaa';
const KEY_B = 'bridge:web-admin:p:conv-bbb';

// ── Frame routing / per-conversation isolation ───────────────
//
// These are the regression tests for the reported bug: "only the currently
// open conversation receives messages". The reducer works on ONE slice, so
// isolation is a property of the caller (ChatView routes by the frame's own
// session id/key). What we CAN prove here is that applying a frame never
// touches any state outside the slice it is given, and that the router's
// resolution rules hold.

describe('per-conversation isolation', () => {
  it('applying a frame to B does not mutate A', () => {
    const a = sliceWith(assistant('s1', 'partial', { streaming: true }));
    const aSnapshot = JSON.stringify(a);

    // A frame for B, applied only to B's slice.
    const b = applyFrame(emptySlice(), frame({
      type: 'card', session_key: KEY_B, session_id: 'sb',
      reply_ctx: KEY_B, card: { elements: [] },
    } as any));

    expect(JSON.stringify(a)).toBe(aSnapshot);   // A untouched
    expect(b.messages).toHaveLength(1);          // B received
    expect(a.messages).toHaveLength(1);
    expect(a.messages[0].content).toBe('partial');
  });

  it('a terminal event settles only the slice it is applied to', () => {
    // Both conversations mid-turn.
    const a = { ...sliceWith(assistant('sa', 'a-streaming', { streaming: true })), typing: true };
    const b = { ...sliceWith(assistant('sb', 'b-streaming', { streaming: true })), typing: true };

    // A finishes; only A's slice is passed through the reducer.
    const aDone = applyFrame(a, frame({
      type: 'typing_stop', session_key: KEY_A,
    } as any));

    expect(aDone.typing).toBe(false);
    expect(aDone.messages[0].streaming).toBe(false);

    // B is untouched — this is the "A finishing must not kill B's indicator" case.
    expect(b.typing).toBe(true);
    expect(b.messages[0].streaming).toBe(true);
  });

  it('typing_start/typing_stop carry no session_id (backend contract)', () => {
    // Guards the assumption the router relies on: these frames only carry a
    // session_key, so routing MUST have a key→id index as a fallback.
    const t = applyFrame({ ...emptySlice(), typing: false }, frame({
      type: 'typing_start', session_key: KEY_A,
    } as any));
    expect(t.typing).toBe(true);

    const stopped = applyFrame(t, frame({ type: 'typing_stop', session_key: KEY_A } as any));
    expect(stopped.typing).toBe(false);
  });
});

// ── Streaming lifecycle ──────────────────────────────────────

describe('reply_stream lifecycle', () => {
  it('accumulates deltas into one placeholder, then finalizes on done', () => {
    let s = emptySlice();
    s = applyFrame(s, frame({ type: 'reply_stream', session_key: KEY_A, session_id: 'sa', delta: 'He', full_text: 'He', done: false } as any));
    s = applyFrame(s, frame({ type: 'reply_stream', session_key: KEY_A, session_id: 'sa', delta: 'llo', full_text: 'Hello', done: false } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].content).toBe('Hello');
    expect(s.messages[0].streaming).toBe(true);

    s = applyFrame(s, frame({ type: 'reply_stream', session_key: KEY_A, session_id: 'sa', delta: '', full_text: 'Hello world', done: true } as any));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].content).toBe('Hello world');
    expect(s.messages[0].streaming).toBe(false);
  });

  it('a delta arriving with no placeholder appends a new streaming message', () => {
    // This is the background-conversation case: we only ever saw typing_start
    // for a conversation we were not viewing.
    const s = applyFrame(emptySlice(), frame({
      type: 'reply_stream', session_key: KEY_B, session_id: 'sb', full_text: 'mid-stream', done: false,
    } as any));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].streaming).toBe(true);
    expect(s.messages[0].content).toBe('mid-stream');
  });

  it('done with no placeholder still records the final answer', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'reply_stream', session_key: KEY_B, session_id: 'sb', full_text: 'final', done: true,
    } as any));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].content).toBe('final');
    expect(s.messages[0].streaming).toBe(false);
  });

  it('a stream delta never hijacks a thinking/tool progress preview', () => {
    // Progress previews carry a previewHandle; the answer placeholder must not
    // be confused with them.
    const withPreview: SessionSlice = sliceWith(
      assistant('stream-web-preview-1', 'running a tool...', { streaming: true, previewHandle: 'web-preview-1' }),
    );
    const s = applyFrame(withPreview, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', full_text: 'answer', done: false,
    } as any));

    expect(s.messages).toHaveLength(2);
    expect(s.messages[0].content).toBe('running a tool...');   // preview intact
    expect(s.messages[1].content).toBe('answer');              // answer appended
  });

  it('a final reply settles lingering progress previews', () => {
    const withPreview: SessionSlice = sliceWith(
      assistant('stream-web-preview-1', 'tool', { streaming: true, previewHandle: 'web-preview-1' }),
      assistant('a1', 'partial', { streaming: true }),
    );
    const s = applyFrame(withPreview, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'done', format: 'markdown',
    } as any));

    expect(s.messages.every(m => !m.streaming)).toBe(true);
    expect(s.messages[1].content).toBe('done');
  });
});

// ── Progress card (tool / thinking) live updates ─────────────

describe('progress card streaming', () => {
  const payload = (items: unknown[]) => '__heron_connect_progress_card_v1__:' + JSON.stringify({ items, state: 'running' });

  it('preview_start creates a progress block using the acked handle', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'preview_start', session_key: KEY_A, session_id: 'sa', ref_id: 'r1',
      content: payload([{ kind: 'tool_use', tool: 'Read', text: 'reading' }]),
    } as any), 'web-preview-7');

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].previewHandle).toBe('web-preview-7');
    expect(s.messages[0].streaming).toBe(true);
    expect(s.messages[0].progressCard?.items).toHaveLength(1);
    expect(s.previewHandleCounter).toBe(1);
  });

  it('update_message updates the matching progress block in place', () => {
    let s = applyFrame(emptySlice(), frame({
      type: 'preview_start', session_key: KEY_A, session_id: 'sa', ref_id: 'r1',
      content: payload([{ kind: 'tool_use', tool: 'Read', text: 'reading' }]),
    } as any), 'web-preview-1');

    s = applyFrame(s, frame({
      type: 'update_message', session_key: KEY_A, preview_handle: 'web-preview-1',
      content: payload([
        { kind: 'tool_use', tool: 'Read', text: 'reading' },
        { kind: 'tool_result', tool: 'Read', text: 'file contents' },
      ]),
    } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].progressCard?.items).toHaveLength(2);
  });

  it('update_message re-attaches when the preview was lost mid-turn', () => {
    // e.g. the preview frame was missed; update_message carries the FULL
    // accumulated progress, so it must re-create the block rather than drop it.
    const s = applyFrame(emptySlice(), frame({
      type: 'update_message', session_key: KEY_A, preview_handle: 'web-preview-9',
      content: payload([{ kind: 'tool_use', tool: 'Bash', text: 'ls' }]),
    } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].previewHandle).toBe('web-preview-9');
    expect(s.messages[0].streaming).toBe(true);
  });

  it('delete_message finalizes the progress block instead of removing it', () => {
    let s = applyFrame(emptySlice(), frame({
      type: 'preview_start', session_key: KEY_A, session_id: 'sa', ref_id: 'r1',
      content: payload([{ kind: 'tool_use', tool: 'Read', text: 'x' }]),
    } as any), 'web-preview-1');

    s = applyFrame(s, frame({ type: 'delete_message', session_key: KEY_A, preview_handle: 'web-preview-1' } as any));

    expect(s.messages).toHaveLength(1);         // kept, not deleted
    expect(s.messages[0].streaming).toBe(false); // but no longer live
  });

  it('an unknown preview handle is ignored, leaving the slice unchanged', () => {
    const s0 = sliceWith(assistant('m', 'hi'));
    const s = applyFrame(s0, frame({
      type: 'delete_message', session_key: KEY_A, preview_handle: 'nope',
    } as any));
    expect(s).toBe(s0);   // identity preserved
  });
});

// ── Agent-sent attachments ───────────────────────────────────
//
// The bridge pushes an image/file/audio as its own frame (SendImage /
// SendFile / SendAudio). Until the reducer handled them they fell through to
// the default branch and disappeared, so a picture the agent produced simply
// never showed up. These pin the frame→row mapping.

describe('agent-sent attachments', () => {
  it('turns an image frame into its own assistant row', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'image', session_key: KEY_A, reply_ctx: 'rc',
      data: 'iVBORw0KGgo=', mime_type: 'image/png', file_name: 'chart.png',
    } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].role).toBe('assistant');
    expect(s.messages[0].media).toMatchObject({
      kind: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png', name: 'chart.png',
    });
  });

  it('keeps the persisted path when the bridge supplied one', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'file', session_key: KEY_A, reply_ctx: 'rc',
      data: 'ZGF0YQ==', mime_type: 'text/plain', file_name: 'run.log',
      path: '.heron-connect/history-attachments/s89/run.log',
    } as any));

    expect(s.messages[0].media?.path).toBe('.heron-connect/history-attachments/s89/run.log');
  });

  it('maps the audio container name onto a playable mime type', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'audio', session_key: KEY_A, reply_ctx: 'rc', data: 'UklGRg==', format: 'ogg',
    } as any));

    // "ogg" is a container name, not a MIME type: a blob typed with it is
    // silently unplayable.
    expect(s.messages[0].media).toMatchObject({ kind: 'audio', mimeType: 'audio/ogg' });
  });

  it('settles the streaming answer first, so the attachment is not folded into it', () => {
    const s0 = sliceWith(assistant('s1', 'partial answer', { streaming: true, previewHandle: 'h1' }));
    const s = applyFrame(s0, frame({
      type: 'file', session_key: KEY_A, reply_ctx: 'rc', data: 'ZGF0YQ==', file_name: 'run.log',
    } as any));

    expect(s.messages).toHaveLength(2);
    expect(s.messages[0].streaming).toBe(false);
    expect(s.messages[0].content).toBe('partial answer');
    expect(s.messages[1].media?.kind).toBe('file');
  });
});

// ── History merge (the "switched away and back" case) ────────

describe('mergeHistoryIntoSlice', () => {
  it('seeds from history when there is no live output yet', () => {
    const s = mergeHistoryIntoSlice(emptySlice(), [
      user('hist-0', 'q1'), assistant('hist-1', 'a1'),
    ]);
    expect(s.messages.map(m => m.id)).toEqual(['hist-0', 'hist-1']);
  });

  it('preserves the live tail that arrived while viewing another conversation', () => {
    const live = sliceWith(user('hist-0', 'q1'), assistant('stream-1', 'partial answer', { streaming: true }));
    const s = mergeHistoryIntoSlice(live, [user('hist-0', 'q1')]);

    expect(s.messages.map(m => m.id)).toEqual(['hist-0', 'stream-1']);
    expect(s.messages[1].content).toBe('partial answer');
    expect(s.messages[1].streaming).toBe(true);   // in-flight state survives
  });

  it('puts history first and is idempotent across repeated fetches', () => {
    const hist = [user('hist-0', 'q1'), assistant('hist-1', 'a1')];
    let s = mergeHistoryIntoSlice(sliceWith(assistant('live-1', 'tail')), hist);
    const once = s.messages.map(m => m.id);

    s = mergeHistoryIntoSlice(s, hist);
    s = mergeHistoryIntoSlice(s, hist);
    expect(s.messages.map(m => m.id)).toEqual(once);   // no duplication
    expect(once).toEqual(['hist-0', 'hist-1', 'live-1']);
  });

  it('never resets live typing / pending-command state from history', () => {
    const live: SessionSlice = { ...sliceWith(assistant('live-1', 'x')), typing: true, pendingCmd: '/status' };
    const s = mergeHistoryIntoSlice(live, [user('hist-0', 'q1')]);
    expect(s.typing).toBe(true);
    expect(s.pendingCmd).toBe('/status');
  });

  it('never clears the server busy flag (a reload must not hide a running turn)', () => {
    // The reported bug: reload → history refetch → composer becomes sendable
    // while the backend turn is still going. History is a persisted snapshot
    // and cannot know about the in-flight turn, so it must not touch this flag.
    const live: SessionSlice = { ...emptySlice(), serverRunning: true };
    const s = mergeHistoryIntoSlice(live, [user('hist-0', 'q1')]);
    expect(s.serverRunning).toBe(true);
  });

  it('keeps the slice identity when nothing changed (memo precondition)', () => {
    const hist = [user('hist-0', 'q1')];
    const s = mergeHistoryIntoSlice(emptySlice(), hist);
    const again = mergeHistoryIntoSlice(s, hist);
    expect(again).toBe(s);
  });

  it('does not drop an optimistic user message not yet persisted', () => {
    // The user just sent; history lags behind and does not contain it.
    const live = sliceWith(user('user-123', 'just typed'));
    const s = mergeHistoryIntoSlice(live, [user('hist-0', 'earlier')]);
    expect(s.messages.map(m => m.content)).toEqual(['earlier', 'just typed']);
  });

  it('historyToMessages marks entries with positional hist- ids', () => {
    const msgs = historyToMessages([
      { role: 'user', content: 'a', timestamp: 't1' },
      { role: 'assistant', content: 'b', timestamp: 't2', attachments: [{ kind: 'image', name: 'x.png', mime_type: 'image/png', path: 'p' }] },
    ]);
    expect(msgs.map(m => m.id)).toEqual(['hist-0', 'hist-1']);
    expect(isHistoryMessage(msgs[0])).toBe(true);
    expect(msgs[1].historyAttachments).toHaveLength(1);
  });

  it('fills a reply lost to a mid-turn disconnect (history has it, live does not)', () => {
    // The bug: the turn finished while the bridge was down, so its final reply
    // is in history but its live push never arrived. A reconnect refetch merges
    // history in and the reply appears.
    const live = sliceWith(user('hist-0', 'q1'), assistant('stream-1', '', { streaming: false }));
    const s = mergeHistoryIntoSlice(live, [
      user('hist-0', 'q1'),
      assistant('hist-1', 'the lost answer'),
    ]);
    expect(s.messages.map(m => m.content)).toEqual(['q1', 'the lost answer', '']);
  });
});

// ── Reconnect history catch-up ───────────────────────────────

describe('shouldRefetchOnReconnect', () => {
  it('fires only on the connecting edge into connected', () => {
    // The reconnect we must catch up on.
    expect(shouldRefetchOnReconnect('disconnected', 'connected')).toBe(true);
    expect(shouldRefetchOnReconnect('connecting', 'connected')).toBe(true);
    expect(shouldRefetchOnReconnect('registering', 'connected')).toBe(true);
    expect(shouldRefetchOnReconnect('error', 'connected')).toBe(true);
  });

  it('does not fire on the first mount (prev undefined) — initial fetch already seeds history', () => {
    expect(shouldRefetchOnReconnect(undefined, 'connected')).toBe(false);
  });

  it('does not fire while already connected or on non-connected transitions', () => {
    expect(shouldRefetchOnReconnect('connected', 'connected')).toBe(false);
    expect(shouldRefetchOnReconnect('connected', 'disconnected')).toBe(false);
    expect(shouldRefetchOnReconnect('connecting', 'registering')).toBe(false);
    expect(shouldRefetchOnReconnect('disconnected', 'disconnected')).toBe(false);
  });
});

// ── Slash-command result panel ───────────────────────────────

describe('pending slash command routing', () => {
  it('routes the next reply to the command panel instead of the transcript', () => {
    const pending: SessionSlice = { ...emptySlice(), pendingCmd: '/status' };
    const s = applyFrame(pending, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'all good', format: 'markdown',
    } as any));

    expect(s.pendingCmd).toBeNull();
    expect(s.cmdResult).toEqual({ command: '/status', content: 'all good', format: 'markdown' });
    expect(s.messages).toHaveLength(0);   // not in the transcript
    expect(s.typing).toBe(false);
  });

  it('routes a card reply to the panel', () => {
    const pending: SessionSlice = { ...emptySlice(), pendingCmd: '/help' };
    const s = applyFrame(pending, frame({
      type: 'card', session_key: KEY_A, session_id: 'sa', card: { elements: [{ type: 'divider' }] },
    } as any));
    expect(s.cmdResult?.format).toBe('card');
    expect(s.cmdResult?.command).toBe('/help');
    expect(s.messages).toHaveLength(0);
  });

  it('keeps panel results per conversation (no cross-talk)', () => {
    const a = applyFrame({ ...emptySlice(), pendingCmd: '/status' }, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'A result', format: 'markdown',
    } as any));
    const b = applyFrame({ ...emptySlice(), pendingCmd: '/skills' }, frame({
      type: 'reply', session_key: KEY_B, session_id: 'sb', content: 'B result', format: 'markdown',
    } as any));

    expect(a.cmdResult?.command).toBe('/status');
    expect(a.cmdResult?.content).toBe('A result');
    expect(b.cmdResult?.command).toBe('/skills');
    expect(b.cmdResult?.content).toBe('B result');
  });

  it('leaves pendingCmd alone for an unrelated frame type', () => {
    const pending: SessionSlice = { ...emptySlice(), pendingCmd: '/status' };
    const s = applyFrame(pending, frame({ type: 'typing_start', session_key: KEY_A } as any));
    expect(s.pendingCmd).toBe('/status');
  });
});

// ── Card / buttons messages ──────────────────────────────────

describe('card and buttons messages', () => {
  it('appends a card message and settles the turn', () => {
    const live: SessionSlice = { ...sliceWith(assistant('stream-1', 'x', { streaming: true })), typing: true };
    const s = applyFrame(live, frame({
      type: 'card', session_key: KEY_A, session_id: 'sa', card: { elements: [{ type: 'divider' }] },
    } as any));

    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].format).toBe('card');
    expect(s.messages[1].card).toEqual({ elements: [{ type: 'divider' }] });
    expect(s.messages[0].streaming).toBe(false);   // prior stream settled
    expect(s.typing).toBe(false);
  });

  it('appends a buttons message with its content and rows', () => {
    const buttons = [[{ text: 'Yes', data: 'yes' }], [{ text: 'No', data: 'no' }]];
    const s = applyFrame(emptySlice(), frame({
      type: 'buttons', session_key: KEY_A, session_id: 'sa', content: 'Pick one', buttons,
    } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].format).toBe('buttons');
    expect(s.messages[0].content).toBe('Pick one');
    expect(s.messages[0].buttons).toEqual(buttons);
    expect(s.typing).toBe(false);
  });

  it('a card with no elements still produces a renderable row', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'card', session_key: KEY_A, session_id: 'sa', card: {},
    } as any));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].format).toBe('card');
  });
});

// ── Render-identity invariants (what makes React.memo work) ──

describe('reference preservation', () => {
  it('a streaming delta only allocates a new object for the streamed row', () => {
    const hist = [user('hist-0', 'q'), assistant('hist-1', 'old answer')];
    let s = sliceWith(...hist, assistant('stream-1', 'a', { streaming: true }));

    const s2 = applyFrame(s, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', full_text: 'ab', done: false,
    } as any));

    expect(s2.messages[0]).toBe(hist[0]);   // untouched rows keep identity
    expect(s2.messages[1]).toBe(hist[1]);
    expect(s2.messages[2]).not.toBe(s.messages[2]);
  });

  it('settledMessages returns the same array when nothing was streaming', () => {
    const msgs = [assistant('a', 'x'), user('u', 'y')];
    expect(settledMessages(msgs)).toBe(msgs);
  });

  it('settle preserves identity of non-streaming rows', () => {
    const done = assistant('a', 'done');
    const live = assistant('b', 'live', { streaming: true });
    const out = settledMessages([done, live]);
    expect(out[0]).toBe(done);
    expect(out[1]).not.toBe(live);
    expect(out[1].streaming).toBe(false);
  });

  it('finalizing a stream never mutates the previous state array', () => {
    // Regression guard: settledMessages may return the input array unchanged,
    // so the reducer must copy before overwriting a row.
    const prevMessages = [user('hist-0', 'q'), assistant('stream-1', 'partial', { streaming: true })];
    const prev: SessionSlice = { ...emptySlice(), messages: prevMessages };
    const prevFirst = prevMessages[0];

    const next = applyFrame(prev, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', full_text: 'final', done: true,
    } as any));

    expect(next).not.toBe(prev);
    expect(next.messages).not.toBe(prevMessages);
    expect(prevMessages[1].content).toBe('partial');    // old state intact
    expect(prevMessages[1].streaming).toBe(true);
    expect(prevMessages[0]).toBe(prevFirst);
    expect(next.messages[1].content).toBe('final');
  });

  it('a no-op frame returns the very same slice object', () => {
    const s = sliceWith(assistant('a', 'x'));
    expect(applyFrame(s, frame({ type: 'delete_message', session_key: KEY_A, preview_handle: 'zzz' } as any))).toBe(s);
    expect(applyFrame(s, frame({ type: 'some_unknown_type', session_key: KEY_A } as any))).toBe(s);
  });
});

// ── Terminal / idle behaviour ────────────────────────────────

describe('typing indicator', () => {
  it('typing_start then typing_stop clears both typing and streaming', () => {
    let s = applyFrame(emptySlice(), frame({ type: 'typing_start', session_key: KEY_A } as any));
    expect(s.typing).toBe(true);

    s = { ...s, messages: [assistant('stream-1', 'x', { streaming: true })] };
    s = applyFrame(s, frame({ type: 'typing_stop', session_key: KEY_A } as any));
    expect(s.typing).toBe(false);
    expect(s.messages[0].streaming).toBe(false);
  });

  it('typing_start on an already-typing slice keeps identity', () => {
    const s: SessionSlice = { ...emptySlice(), typing: true };
    expect(applyFrame(s, frame({ type: 'typing_start', session_key: KEY_A } as any))).toBe(s);
  });

  it('a reply clears the typing indicator', () => {
    const s: SessionSlice = { ...emptySlice(), typing: true };
    const out = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'done', format: 'markdown',
    } as any));
    expect(out.typing).toBe(false);
  });
});

// ── Message timestamps ───────────────────────────────────────
//
// Two rules the UI depends on:
//
//   1. every message that reaches the transcript carries a timestamp, so a
//      live turn and a reloaded history look identical;
//   2. an assistant timestamp is the FIRST VISIBLE RESPONSE time and is frozen
//      for the rest of the turn — later deltas and the final reply must only
//      backfill an empty one, never move an existing one.
//
// `now` is injected so both rules can be asserted without touching the clock.

const T1 = '2026-09-18T06:00:00.000Z';
const T2 = '2026-09-18T06:05:00.000Z';

describe('message timestamps', () => {
  it('stamps a preview_start progress message', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'preview_start', ref_id: 'r1', session_key: KEY_A, session_id: 'sa',
      reply_ctx: KEY_A, content: '__heron_connect_progress_card_v1__:{"items":[{"type":"tool","name":"Read"}]}',
    } as any), 'web-preview-1', T1);

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].timestamp).toBe(T1);
  });

  it('stamps the first streamed delta that creates the answer row', () => {
    const s = applyFrame(emptySlice(), frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'Hel', full_text: 'Hel', done: false,
    } as any), undefined, T1);

    expect(s.messages[0].timestamp).toBe(T1);
    expect(s.messages[0].streaming).toBe(true);
  });

  it('does not move the timestamp on subsequent deltas', () => {
    // First visible response at T1, second delta arrives at T2.
    let s = applyFrame(emptySlice(), frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'Hel', full_text: 'Hel', done: false,
    } as any), undefined, T1);

    s = applyFrame(s, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'lo', full_text: 'Hello', done: false,
    } as any), undefined, T2);

    expect(s.messages[0].content).toBe('Hello');
    expect(s.messages[0].timestamp).toBe(T1); // frozen, not T2
  });

  it('does not move the timestamp when the stream completes', () => {
    let s = applyFrame(emptySlice(), frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'Hel', full_text: 'Hel', done: false,
    } as any), undefined, T1);

    s = applyFrame(s, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: '', full_text: 'Hello', done: true,
    } as any), undefined, T2);

    expect(s.messages[0].streaming).toBe(false);
    expect(s.messages[0].timestamp).toBe(T1); // frozen
  });

  it('backfills a placeholder that never got a timestamp', () => {
    // A typing-only turn (no visible content) left the row unstamped; the final
    // reply fills it in rather than leaving the message without a time.
    const s = sliceWith(assistant('stream-1', '', { streaming: true }));
    const out = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'answer', format: 'markdown',
    } as any), undefined, T1);

    expect(out.messages[0].timestamp).toBe(T1);
    expect(out.messages[0].streaming).toBe(false);
  });

  it('preserves an existing timestamp when the reply settles the row', () => {
    const s = sliceWith(assistant('stream-1', 'partial', { streaming: true, timestamp: T1 }));
    const out = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'final', format: 'markdown',
    } as any), undefined, T2);

    expect(out.messages[0].content).toBe('final');
    expect(out.messages[0].timestamp).toBe(T1);
  });

  it('stamps an appended reply when there was no placeholder', () => {
    const out = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'hi', format: 'markdown',
    } as any), undefined, T1);

    expect(out.messages[0].timestamp).toBe(T1);
  });

  it('stamps cards and buttons', () => {
    const c = applyFrame(emptySlice(), frame({
      type: 'card', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A, card: { elements: [] },
    } as any), undefined, T1);
    expect(c.messages[0].timestamp).toBe(T1);

    const b = applyFrame(emptySlice(), frame({
      type: 'buttons', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      content: 'pick', buttons: [[{ text: 'A', data: 'a' }]],
    } as any), undefined, T1);
    expect(b.messages[0].timestamp).toBe(T1);
  });

  it('stamps a re-attached progress message from update_message', () => {
    // The preview was lost, so update_message re-creates the row.
    const out = applyFrame(emptySlice(), frame({
      type: 'update_message', session_key: KEY_A, preview_handle: 'web-preview-1',
      content: '__heron_connect_progress_card_v1__:{"items":[{"type":"tool","name":"Read"}]}',
    } as any), undefined, T1);

    expect(out.messages[0].timestamp).toBe(T1);
  });

  it('does not move the timestamp of a live progress message on update', () => {
    let s = applyFrame(emptySlice(), frame({
      type: 'preview_start', ref_id: 'r1', session_key: KEY_A, session_id: 'sa',
      reply_ctx: KEY_A, content: '__heron_connect_progress_card_v1__:{"items":[{"type":"tool","name":"Read"}]}',
    } as any), 'web-preview-1', T1);

    s = applyFrame(s, frame({
      type: 'update_message', session_key: KEY_A, preview_handle: 'web-preview-1',
      content: '__heron_connect_progress_card_v1__:{"items":[{"type":"tool","name":"Bash"}]}',
    } as any), undefined, T2);

    expect(s.messages[0].timestamp).toBe(T1); // frozen
  });

  it('strips the slash-command reply into the panel without stamping the transcript', () => {
    // Panel results are not transcript messages; the timestamp feature must not
    // leak a message into the transcript for them.
    const s: SessionSlice = { ...emptySlice(), pendingCmd: '/model' };
    const out = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'model list', format: 'markdown',
    } as any), undefined, T1);

    expect(out.messages).toHaveLength(0);
    expect(out.cmdResult?.content).toBe('model list');
  });

  it('leaves history timestamps untouched', () => {
    // History is stamped server-side; the reducer must not overwrite it.
    const hist = historyToMessages([{ role: 'assistant', content: 'old', timestamp: T1 }]);
    const s = mergeHistoryIntoSlice(emptySlice(), hist);

    const out = applyFrame(s, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'x', full_text: 'x', done: false,
    } as any), undefined, T2);

    expect(out.messages[0].timestamp).toBe(T1); // history row unchanged
    expect(out.messages[1].timestamp).toBe(T2); // new live row
  });

  it('stamps from the wall clock when no `now` is supplied', () => {
    const before = Date.now();
    const out = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'hi', format: 'markdown',
    } as any));

    const ts = new Date(out.messages[0].timestamp!).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(Date.now());
  });
});

// ── Server-authoritative busy flag ───────────────────────────
//
// Regression tests for the two reported Web bugs, both rooted in the same
// cause: `isRunning` used to depend only on bridge frames.
//   ① interruptible=true: the stop button stayed red after a turn ended,
//      because the terminal frame was lost / the turn was cut short.
//   ② interruptible=false: a page reload made the composer sendable while
//      the backend turn was still running, because frames never replay.
// The REST-sourced flag fixes both, so the important properties are that it
// starts false, is applied idempotently, and is NOT clobbered by frame events.

describe('setServerRunning', () => {
  it('starts false so a fresh slice is never spuriously "running"', () => {
    expect(emptySlice().serverRunning).toBe(false);
  });

  it('sets the flag and keeps the messages array by reference', () => {
    const before = emptySlice();
    const after = setServerRunning(before, true);

    expect(after.serverRunning).toBe(true);
    expect(before.serverRunning).toBe(false);                        // no mutation
    expect(after.messages).toBe(before.messages);                    // rows not rebuilt
  });

  it('returns the same slice when the value is unchanged (5s poll precondition)', () => {
    // The poll runs forever; a fresh identity every tick would re-render every
    // memoized MessageRow for nothing.
    const idle = emptySlice();
    expect(setServerRunning(idle, false)).toBe(idle);          // already false

    const running = setServerRunning(idle, true);
    expect(setServerRunning(running, true)).toBe(running);     // already true
  });

  it('toggles back to false (turn ended, poll caught up)', () => {
    const running = setServerRunning(emptySlice(), true);
    expect(setServerRunning(running, false).serverRunning).toBe(false);
  });

  it('is independent of the local typing flag', () => {
    const typing: SessionSlice = { ...emptySlice(), typing: true };
    // REST says the turn is over while the local stream still says typing.
    const s = setServerRunning(typing, false);
    expect(s.serverRunning).toBe(false);
    expect(s.typing).toBe(true);   // the other stream is untouched
  });
});

describe('frame events do not clobber the server busy flag', () => {
  // Pins the "two independent streams" contract: WS frames settle typing /
  // streaming only, REST settles serverRunning only. If a frame ever cleared
  // serverRunning, the poll would fight the stream and the button would flicker.
  const running: SessionSlice = { ...emptySlice(), serverRunning: true };

  it('typing_stop leaves serverRunning alone', () => {
    const s = applyFrame(running, frame({ type: 'typing_stop', session_key: KEY_A } as any));
    expect(s.typing).toBe(false);
    expect(s.serverRunning).toBe(true);
  });

  it('typing_start leaves serverRunning alone', () => {
    const s = applyFrame(emptySlice(), frame({ type: 'typing_start', session_key: KEY_A } as any));
    expect(s.typing).toBe(true);
    expect(s.serverRunning).toBe(false);
  });

  it('a completed reply_stream leaves serverRunning alone', () => {
    const s = applyFrame(running, frame({
      type: 'reply_stream', session_key: KEY_A, session_id: 'sa', reply_ctx: KEY_A,
      delta: 'done', full_text: 'done', done: true,
    } as any));
    expect(s.serverRunning).toBe(true);
  });

  it('a final reply leaves serverRunning alone', () => {
    const s = applyFrame(running, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'final', format: 'markdown',
    } as any));
    expect(s.serverRunning).toBe(true);
  });
});

// ── Notices sent mid-turn must not clobber the streaming answer ──
//
// Sending while a turn runs makes the backend reply with a short notice
// ("message queued", "queue full") on the ordinary `reply` channel. The
// `reply` reducer treats any reply as the FINAL answer of the streaming row,
// so without a guard the notice overwrote the half-streamed answer.

describe('mid-turn notices', () => {
  it('a reply while an answer is streaming does not overwrite the answer', () => {
    const s = { ...sliceWith(assistant('a1', 'half-written answer', { streaming: true })), typing: true };
    const next = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, notice: true, content: '📬 消息已收到，将在当前任务完成后处理。',
    } as any));

    const streaming = next.messages.find(m => m.id === 'a1');
    expect(streaming?.content).toBe('half-written answer');
    expect(streaming?.streaming).toBe(true);
    expect(next.typing).toBe(true);
    // The notice is shown as its own row.
    expect(next.messages.some(m => m.content.includes('消息已收到'))).toBe(true);
  });

  it('a non-notice reply still replaces the streaming answer (final answer path unchanged)', () => {
    const s = { ...sliceWith(assistant('a1', 'half', { streaming: true })), typing: true };
    const next = applyFrame(s, frame({ type: 'reply', session_key: KEY_A, content: 'full answer' } as any));
    expect(next.messages).toHaveLength(1);
    expect(next.messages[0].content).toBe('full answer');
    expect(next.messages[0].streaming).toBe(false);
    expect(next.typing).toBe(false);
  });

  it('a reply with nothing streaming still lands as a normal assistant message', () => {
    const next = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, content: 'final',
    } as any));
    expect(next.messages).toHaveLength(1);
    expect(next.messages[0].content).toBe('final');
  });
});

// ── Duplicate reply frames ───────────────────────────────────
//
// The web client used to append whenever no streaming placeholder matched, so
// the same answer arriving twice (background turn + coordinating reply, or a
// frame replayed after a reconnect) produced two identical rows until a
// refresh rebuilt the transcript. The backend now stamps a stable id, and the
// reducer reconciles by it.

describe('duplicate reply frames', () => {
  it('the same message_id renders once', () => {
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-1', content: '服务日志里流量正常。', format: 'markdown',
    } as any));
    expect(first.messages).toHaveLength(1);

    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-1', content: '服务日志里流量正常。', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].content).toBe('服务日志里流量正常。');
    expect(second.typing).toBe(false);
  });

  it('a replayed frame with different text updates the row it owns', () => {
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-2', content: 'partial', format: 'markdown',
    } as any));
    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-2', content: 'complete', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].content).toBe('complete');
  });

  it('coalesces identical text even when the ids differ', () => {
    // 不同回合说同一句话时 id 不同，但展示上不该出现两个一样的气泡：
    // 合并成一行并标出次数，内容没有丢。
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-3', content: '主分支是 main', format: 'markdown',
    } as any));
    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u2',
      message_id: 'msg-4', content: '主分支是 main', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].repeatCount).toBe(2);
  });

  it('coalesces identical text from a server that sends no id', () => {
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'once', format: 'markdown',
    } as any));
    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', content: 'once', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].repeatCount).toBe(2);
  });

  it('a reply that settles a streaming placeholder records the id', () => {
    const streaming = sliceWith(assistant('a1', 'partial', { streaming: true }));
    const s = applyFrame(streaming, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-5', content: 'done', format: 'markdown',
    } as any));

    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].bridgeMessageId).toBe('msg-5');

    const replay = applyFrame(s, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      message_id: 'msg-5', content: 'done', format: 'markdown',
    } as any));
    expect(replay.messages).toHaveLength(1);
  });
});

// ── Coalescing repeated replies ──────────────────────────────
//
// s17：任务被阻塞时，协调方每次被唤醒都会把同一句派发话术再发一遍，页面上
// 会出现三个一模一样的回复气泡，看起来像投递 bug。它们其实是不同回合各说的
// 一次，所以按 message_id 去重拦不住——改为相邻同文合并，并标出次数。

describe('coalescing repeated replies', () => {
  it('merges an identical reply into the previous row', () => {
    const dispatch = '已转给执行侧，让它去查服务日志里 example.com 一天的请求数。';
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      content: dispatch, format: 'markdown',
    } as any));

    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u2',
      content: `${dispatch}\n\n*[ctx: ~4%] · heron-ai*`, format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(1);
    expect(second.messages[0].repeatCount).toBe(2);
  });

  it('keeps replies with different bodies apart', () => {
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      content: '已转给执行侧核实。', format: 'markdown',
    } as any));
    const second = applyFrame(first, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u2',
      content: 'repo-a 的主分支是 main。', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(2);
    expect(second.messages[1].repeatCount).toBeUndefined();
  });

  it('does not merge across a user message', () => {
    const first = applyFrame(emptySlice(), frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u1',
      content: '收到。', format: 'markdown',
    } as any));
    const withUser = { ...first, messages: [...first.messages, user('u2', '再问一句')] };
    const second = applyFrame(withUser, frame({
      type: 'reply', session_key: KEY_A, session_id: 'sa', reply_ctx: 'u3',
      content: '收到。', format: 'markdown',
    } as any));

    expect(second.messages).toHaveLength(3);
  });
});
