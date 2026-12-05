// Pinned messages: the handful of rows a reader wants to get back to in a long
// conversation. The list is stored with the session (see the management API's
// PATCH), so it follows the conversation rather than one browser.
//
// A pin outlives the render that created it, so it cannot key on a message id.
// Rows rebuilt from persisted history get positional ids (`hist-<n>`, see
// chatSessionsCore.historyToMessages) and live rows get a random suffix, so the
// same message carries different ids before and after a reload. What stays the
// same is what the reader actually pinned: the role and the text. A pin is
// therefore keyed by a digest of those, and the rail labels it with the text's
// opening characters. Everything here is pure; the page owns the round trip.

import type { ChatMsg } from '@/pages/Chat/chatMessage';

export interface PinnedMessage {
  /** `role:digest`, see messageKey. Identifies the pin itself. */
  key: string;
  /** Opening characters of the pinned text, shown in the rail. */
  excerpt: string;
}

/** A pin together with the transcript row it currently points at. */
export interface ResolvedPin extends PinnedMessage {
  /** Key of the row to scroll to; equals `key` unless the text drifted. */
  msgKey: string;
}

/**
 * Characters kept in `excerpt`. Two lines of the rail at its widest — enough to
 * tell two entries apart without turning the rail into a second transcript.
 */
const EXCERPT_CHARS = 36;

// FNV-1a, 32 bit, hex. Only stability matters here, not collision resistance:
// a collision would fold two pins into one entry, nothing worse.
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function messageKey(role: ChatMsg['role'], content: string): string {
  return `${role}:${digest(content)}`;
}

/** Text as one line: what both the rail label and the drift match work on. */
function flatten(content: string): string {
  return content.replace(/\s+/g, ' ').trim();
}

/**
 * One line of readable text: markdown furniture (heading marks, list bullets,
 * emphasis ticks) removed, so the rail reads as a sentence instead of as
 * source. Both the stored label and the drift match go through this, so the two
 * sides stay comparable.
 */
function labelText(content: string): string {
  return flatten(content)
    .replace(/^#{1,6}\s*/, '')
    .replace(/^(?:>\s*|[-*+]\s+|\d+[.)]\s+)+/, '')
    .replace(/[*`_]{1,3}/g, '')
    .trim();
}

/** Rail label: readable text, cut to `max` characters. */
export function excerpt(content: string, max: number = EXCERPT_CHARS): string {
  const flat = labelText(content);
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * The opening characters a stored label represents. The label is display text
 * and may carry the cut mark; matching compares raw characters.
 */
function labelPrefix(label: string): string {
  return label.replace(/…$/, '');
}

/**
 * Whether a row carries text worth coming back to. Cards, progress payloads and
 * media render no readable text of their own, and a streaming row's text is
 * still arriving — both would pin something that no longer exists a moment
 * later.
 */
export function isPinnable(msg: ChatMsg): boolean {
  if (msg.streaming || !msg.content || msg.progressCard) return false;
  return msg.format === undefined || msg.format === 'text' || msg.format === 'markdown';
}

/** The pin that represents a message row. */
export function pinEntry(msg: ChatMsg): PinnedMessage {
  return { key: messageKey(msg.role, msg.content), excerpt: excerpt(msg.content) };
}

/** Add `entry`, or drop it when that message is already pinned. Pin order. */
export function togglePin(pins: PinnedMessage[], entry: PinnedMessage): PinnedMessage[] {
  return pins.some(p => p.key === entry.key)
    ? pins.filter(p => p.key !== entry.key)
    : [...pins, entry];
}

/**
 * Attach each pin to a row of the transcript currently on screen, in pin order.
 *
 * Exact text first. The opening-characters fallback covers the case where the
 * stored text and the replayed history differ after those characters (a footer
 * added on persist, a regenerated tail): the reader still lands on the message
 * they pinned instead of watching the pin disappear. Pins with no match at all —
 * history trimmed past them — are left out rather than offered as dead entries.
 */
export function resolvePins(pins: PinnedMessage[], messages: ChatMsg[]): ResolvedPin[] {
  if (pins.length === 0 || messages.length === 0) return [];
  const exact = new Set<string>();
  for (const m of messages) exact.add(messageKey(m.role, m.content));

  // pin key → key of the row it points at
  const targets = new Map<string, string>();
  for (const pin of pins) {
    if (exact.has(pin.key)) targets.set(pin.key, pin.key);
  }

  const unresolved = pins.filter((pin) => !targets.has(pin.key));
  if (unresolved.length > 0) {
    // Only paid for when something did not match exactly.
    const rows = messages.map((m) => ({
      role: m.role,
      // Labels written by this version are normalized; ones stored before that
      // cleanup are raw text. Both forms are tried so an older pin still lands.
      raw: flatten(m.content),
      label: labelText(m.content),
      key: messageKey(m.role, m.content),
    }));
    for (const pin of unresolved) {
      const separator = pin.key.indexOf(':');
      const role = separator > 0 ? pin.key.slice(0, separator) : '';
      const prefix = labelPrefix(pin.excerpt);
      if (!prefix) continue;
      // Exactly one candidate or nothing: two rows sharing the opening
      // characters cannot be told apart, and leaving the pin out beats jumping
      // to the wrong message.
      const matches = rows.filter(
        (r) => r.role === role && (r.label.startsWith(prefix) || r.raw.startsWith(prefix)),
      );
      if (matches.length === 1) targets.set(pin.key, matches[0].key);
    }
  }

  return pins.flatMap((pin) => {
    const msgKey = targets.get(pin.key);
    return msgKey ? [{ ...pin, msgKey }] : [];
  });
}

/**
 * Which pin the reader is currently at, from the measured position of each
 * pinned row: the last one that starts above the reading line. When every pin
 * is still below the line (the reader is above all of them) the first one is
 * what comes next, so the rail marks it instead of going blank.
 */
export function pickActivePin(
  tops: { msgKey: string; top: number }[],
  threshold: number,
): string | null {
  let active: string | null = null;
  let below = -Infinity;
  for (const { msgKey, top } of tops) {
    if (top <= threshold && top > below) {
      below = top;
      active = msgKey;
    }
  }
  if (active === null && tops.length > 0) {
    return tops.reduce((first, t) => (t.top < first.top ? t : first)).msgKey;
  }
  return active;
}

/**
 * Position of each pinned row inside the transcript viewport, measured from the
 * scroller's top edge (negative = scrolled past it). Rows that are not rendered
 * are simply absent, which is what `pickActivePin` expects.
 */
export function measurePinRows(
  scroller: HTMLElement,
  pins: ResolvedPin[],
): { msgKey: string; top: number }[] {
  if (pins.length === 0) return [];
  const box = scroller.getBoundingClientRect();
  const wanted = new Set(pins.map((p) => p.msgKey));
  const tops: { msgKey: string; top: number }[] = [];
  for (const row of Array.from(scroller.querySelectorAll<HTMLElement>('[data-msg-key]'))) {
    const key = row.dataset.msgKey;
    if (!key || !wanted.has(key)) continue;
    tops.push({ msgKey: key, top: row.getBoundingClientRect().top - box.top });
  }
  return tops;
}

/**
 * The rendered row for `msgKey`, searched inside the transcript scroller.
 * Scanned by attribute rather than by a selector built from the key, so the key
 * format never has to be escaped into a CSS string.
 */
export function findMessageRow(scroller: ParentNode, msgKey: string): HTMLElement | null {
  for (const row of Array.from(scroller.querySelectorAll<HTMLElement>('[data-msg-key]'))) {
    if (row.dataset.msgKey === msgKey) return row;
  }
  return null;
}
