import { describe, expect, it } from 'vitest';
import { MIN_RESUME_BYTES, forgetTextPosition, loadTextPosition, saveTextPosition, type StorageLike } from './textProgress';

// The bookmark decides where a long file opens next time. Getting it wrong
// either drops the reader at the top of a 10 MB log again, or lands them on a
// line that no longer exists in a rewritten file.

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

const MB = 1024 * 1024;

describe('textProgress', () => {
  it('round-trips a position that is worth resuming', () => {
    const store = memoryStorage();
    saveTextPosition('a/app.log', { offset: 2 * MB, line: 20000, size: 10 * MB }, store);
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toEqual({ offset: 2 * MB, line: 20000, size: 10 * MB });
  });

  it('keeps files apart', () => {
    const store = memoryStorage();
    saveTextPosition('a/one.log', { offset: MB, line: 100, size: 10 * MB }, store);
    expect(loadTextPosition('a/two.log', 10 * MB, store)).toBeNull();
  });

  it('ignores positions near the top of the file', () => {
    const store = memoryStorage();
    saveTextPosition('a/app.log', { offset: MIN_RESUME_BYTES - 1, line: 5, size: 10 * MB }, store);
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toBeNull();
  });

  it('ignores a bookmark whose file has been rewritten', () => {
    const store = memoryStorage();
    saveTextPosition('a/app.log', { offset: 2 * MB, line: 20000, size: 10 * MB }, store);
    expect(loadTextPosition('a/app.log', 11 * MB, store)).toBeNull();
  });

  it('treats unreadable or hostile records as absent', () => {
    const store = memoryStorage();
    store.setItem('cc_text_pos:a/app.log', 'not json');
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toBeNull();
    store.setItem('cc_text_pos:a/app.log', JSON.stringify({ offset: '2MB', line: 1, size: 10 * MB }));
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toBeNull();
    store.setItem('cc_text_pos:a/app.log', JSON.stringify({ offset: 20 * MB, line: 1, size: 10 * MB }));
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toBeNull();
  });

  it('forgets on request and survives storage that throws', () => {
    const store = memoryStorage();
    saveTextPosition('a/app.log', { offset: 2 * MB, line: 20000, size: 10 * MB }, store);
    forgetTextPosition('a/app.log', store);
    expect(loadTextPosition('a/app.log', 10 * MB, store)).toBeNull();

    const hostile: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(() => saveTextPosition('a/app.log', { offset: 2 * MB, line: 1, size: 10 * MB }, hostile)).not.toThrow();
    expect(loadTextPosition('a/app.log', 10 * MB, hostile)).toBeNull();
    expect(() => forgetTextPosition('a/app.log', hostile)).not.toThrow();
  });
});
