import { describe, expect, it } from 'vitest';
import {
  END_GUARD_SECONDS, MIN_RESUME_SECONDS, forgetPosition, loadPosition, savePosition,
  type StorageLike,
} from './mediaProgress';

// Resume rules are pure decisions over a key/value store, so they are pinned
// here without a DOM: a wrong boundary either loses the user's place or drops
// them five seconds before the end of a finished recording.

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe('mediaProgress', () => {
  it('round-trips a position that is worth resuming', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', 120, 600, store);
    expect(loadPosition('a/clip.mp4', store)).toBe(120);
  });

  it('keeps files apart', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', 120, 600, store);
    savePosition('a/other.mp4', 30, 600, store);
    expect(loadPosition('a/clip.mp4', store)).toBe(120);
    expect(loadPosition('a/other.mp4', store)).toBe(30);
    expect(loadPosition('a/third.mp4', store)).toBeNull();
  });

  it('ignores positions too close to the start to be meaningful', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', MIN_RESUME_SECONDS - 1, 600, store);
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
  });

  it('drops a record that sits at the very end, so a finished file restarts', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', 600 - END_GUARD_SECONDS, 600, store);
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
    savePosition('a/clip.mp4', 600 - END_GUARD_SECONDS - 1, 600, store);
    expect(loadPosition('a/clip.mp4', store)).toBe(600 - END_GUARD_SECONDS - 1);
  });

  it('treats unreadable or hostile records as absent', () => {
    const store = memoryStorage();
    store.setItem('cc_media_pos:a/clip.mp4', 'not json');
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
    store.setItem('cc_media_pos:a/clip.mp4', '{"time":"12","duration":600}');
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
    store.setItem('cc_media_pos:a/clip.mp4', 'null');
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
  });

  it('refuses to record a position without a usable duration', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', 120, 0, store);
    savePosition('a/clip.mp4', 120, NaN, store);
    expect(loadPosition('a/clip.mp4', store)).toBeNull();
  });

  it('forgets on request, and survives storage that throws', () => {
    const store = memoryStorage();
    savePosition('a/clip.mp4', 120, 600, store);
    forgetPosition('a/clip.mp4', store);
    expect(loadPosition('a/clip.mp4', store)).toBeNull();

    const hostile: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(() => savePosition('a/clip.mp4', 120, 600, hostile)).not.toThrow();
    expect(loadPosition('a/clip.mp4', hostile)).toBeNull();
    expect(() => forgetPosition('a/clip.mp4', hostile)).not.toThrow();

    expect(() => savePosition('a/clip.mp4', 120, 600, null)).not.toThrow();
    expect(loadPosition('a/clip.mp4', null)).toBeNull();
  });
});
