// Read position memory for the text preview.
//
// A long log is read across several sessions, and the preview starts from the
// first byte every time it mounts. The byte offset is what makes resuming
// cheap: the slice endpoint accepts an arbitrary offset, so the reader starts
// there instead of replaying the file. The absolute line number is stored
// alongside it, because otherwise numbering would restart at 1 mid-file.
//
// The recorded size acts as a change detector: a rewritten file has the same
// path but a different layout, so the offset no longer points at the same line
// and the honest answer is to start over.

import { defaultStorage, readJSON, removeKey, writeJSON, type StorageLike } from './previewStorage';

export type { StorageLike };

const KEY_PREFIX = 'cc_text_pos:';
/** Below this the reader barely started; not worth a bookmark. */
export const MIN_RESUME_BYTES = 8 * 1024;

export interface TextPosition {
  /** Byte offset of the first line that was not read yet. */
  offset: number;
  /** Absolute line number of the last fully read line. */
  line: number;
  /** File size when the bookmark was written. */
  size: number;
}

const keyOf = (scope: string): string => KEY_PREFIX + scope;

/** The saved position, or null when it is absent, unusable, or stale. */
export function loadTextPosition(
  scope: string,
  size: number,
  storage: StorageLike | null = defaultStorage(),
): TextPosition | null {
  const record = readJSON<Partial<TextPosition>>(storage, keyOf(scope));
  const offset = record?.offset;
  const line = record?.line;
  const recordedSize = record?.size;
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < MIN_RESUME_BYTES) return null;
  if (typeof line !== 'number' || !Number.isFinite(line) || line < 1) return null;
  if (typeof recordedSize !== 'number' || recordedSize !== size) return null;
  if (offset > size) return null;
  return { offset, line, size };
}

/** Remember a position. Failures are dropped: a lost bookmark must not break reading. */
export function saveTextPosition(
  scope: string,
  position: TextPosition,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!Number.isFinite(position.offset) || position.offset < MIN_RESUME_BYTES) return;
  if (!Number.isFinite(position.line) || position.line < 1) return;
  writeJSON(storage, keyOf(scope), { ...position, updatedAt: Date.now() });
}

/** Drop the bookmark — the reader reached the end. */
export function forgetTextPosition(scope: string, storage: StorageLike | null = defaultStorage()): void {
  removeKey(storage, keyOf(scope));
}
