import { describe, expect, it } from 'vitest';
import { createTextDecoder } from './TextPreview';

// The slice endpoint always labels its bytes UTF-8, so the decoder choice is
// what decides whether a legacy-encoded text file reads correctly or arrives as
// a wall of replacement characters. The probe has to be right for every file
// that is legitimately UTF-8 too — a slice boundary inside a multi-byte
// character must not be mistaken for bad encoding.

const bytesOf = (...values: number[]) => new Uint8Array(values);

describe('createTextDecoder', () => {
  it('accepts UTF-8 text without a BOM', () => {
    const utf8 = new TextEncoder().encode('中文内容\nsecond line\n');
    expect(createTextDecoder(utf8).encoding).toBe('utf-8');
  });

  it('accepts a UTF-8 slice whose last character is cut in half', () => {
    // "中" is E4 B8 AD; keep only the first two bytes, as a slice boundary would.
    const full = new TextEncoder().encode('中文内容');
    const cut = full.subarray(0, full.length - 2);
    expect(createTextDecoder(cut).encoding).toBe('utf-8');
    expect(createTextDecoder(bytesOf(0xE4, 0xB8)).encoding).toBe('utf-8');
  });

  it('recognises a UTF-8 BOM', () => {
    expect(createTextDecoder(bytesOf(0xEF, 0xBB, 0xBF, 0x41)).encoding).toBe('utf-8');
  });

  it('recognises UTF-16 BOMs', () => {
    expect(createTextDecoder(bytesOf(0xFF, 0xFE, 0x41, 0x00)).encoding).toBe('utf-16le');
    expect(createTextDecoder(bytesOf(0xFE, 0xFF, 0x00, 0x41)).encoding).toBe('utf-16be');
  });

  it('falls back to GB18030 for a legacy-encoded file', () => {
    // "中文" in GBK: D6 D0 CE C4 — not valid UTF-8.
    expect(createTextDecoder(bytesOf(0xD6, 0xD0, 0xCE, 0xC4)).encoding).toBe('gb18030');
  });

  it('returns a usable decoder for an empty slice', () => {
    expect(createTextDecoder(new Uint8Array(0)).encoding).toBe('utf-8');
  });
});
