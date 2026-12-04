// Small shared layer over Web Storage for the preview components.
//
// Both the media resume points and the text read positions need the same three
// things: a storage handle that tolerates being unavailable (no DOM, private
// mode, blocked cookies), JSON reads that treat garbage as absent, and writes
// that never throw — a lost bookmark must never break playback or scrolling.

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage, or null where it is unusable. */
export function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Parse a stored record, treating unreadable or missing data as absent. */
export function readJSON<T>(storage: StorageLike | null, key: string): T | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Write a record, dropping failures (quota, disabled storage) silently. */
export function writeJSON(storage: StorageLike | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export function removeKey(storage: StorageLike | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}
