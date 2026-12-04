// Playback position memory shared by the admin preview and the share viewer.
//
// A media element forgets where it was whenever it is unmounted: switching
// files replaces it, and the preview's refresh button remounts it on purpose.
// Keeping the position outside the element is what lets a long recording resume
// instead of restarting from zero.
//
// Records are keyed by a caller-chosen scope (a file path, a share token), so
// two files never inherit each other's position. Storage is a parameter rather
// than a module-level lookup, which keeps these rules testable without a DOM.

import { defaultStorage, readJSON, removeKey, writeJSON, type StorageLike } from './previewStorage';

export type { StorageLike };

const KEY_PREFIX = 'cc_media_pos:';
/** Anything below this is noise: the user barely started the file. */
export const MIN_RESUME_SECONDS = 5;
/** This close to the end means "finished", so the next open starts over. */
export const END_GUARD_SECONDS = 5;

interface Record_ {
  time: number;
  duration: number;
  updatedAt: number;
}

const keyOf = (scope: string): string => KEY_PREFIX + scope;

/**
 * Where to resume, or null when there is nothing worth resuming: no record, an
 * unreadable one, a position that barely started, or one at the very end.
 */
export function loadPosition(scope: string, storage: StorageLike | null = defaultStorage()): number | null {
  const record = readJSON<Partial<Record_>>(storage, keyOf(scope));
  const time = record?.time;
  const duration = record?.duration;
  if (typeof time !== 'number' || !Number.isFinite(time) || time < MIN_RESUME_SECONDS) return null;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0
    && duration - time <= END_GUARD_SECONDS) {
    return null;
  }
  return time;
}

/**
 * Persist a position.
 *
 * A write that cannot be stored (quota, disabled storage) is dropped silently:
 * losing a resume point must never break playback.
 */
export function savePosition(
  scope: string,
  time: number,
  duration: number,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return;
  if (time < MIN_RESUME_SECONDS) return;
  const record: Record_ = { time, duration, updatedAt: Date.now() };
  writeJSON(storage, keyOf(scope), record);
}

/** Drop the record — the file finished, so the next open starts at zero. */
export function forgetPosition(scope: string, storage: StorageLike | null = defaultStorage()): void {
  removeKey(storage, keyOf(scope));
}
