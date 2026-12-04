import { describe, expect, it } from 'vitest';
import { resolveProjectFileHref, toApiPath } from './projectFileLink';

// The point of this module is that a message references a file by PATH, so the
// same text keeps working when the deployment moves (different host, port or
// path prefix). Anything that already carries an address must be left alone,
// and nothing may escape the project directory.
describe('resolveProjectFileHref', () => {
  it('resolves a bare filename against the project', () => {
    expect(resolveProjectFileHref('shot.png', 'repo-a')).toBe('/api/v1/files/repo-a/shot.png');
  });

  it('keeps nested directories and encodes each segment', () => {
    expect(resolveProjectFileHref('.heron-connect/attachments/a b.png', 'repo-a'))
      .toBe('/api/v1/files/repo-a/.heron-connect/attachments/a%20b.png');
  });

  it('normalises ./ and internal ../ segments', () => {
    expect(resolveProjectFileHref('./docs/../docs/x.md', 'repo-a')).toBe('/api/v1/files/repo-a/docs/x.md');
  });

  it('carries a query or fragment through untouched', () => {
    expect(resolveProjectFileHref('log.txt?download=1', 'repo-a')).toBe('/api/v1/files/repo-a/log.txt?download=1');
    expect(resolveProjectFileHref('log.txt#L20', 'repo-a')).toBe('/api/v1/files/repo-a/log.txt#L20');
  });

  it('refuses to climb out of the project directory', () => {
    expect(resolveProjectFileHref('../outside.txt', 'repo-a')).toBeNull();
    expect(resolveProjectFileHref('a/../../outside.txt', 'repo-a')).toBeNull();
  });

  it('leaves absolute addresses and API paths alone', () => {
    for (const href of [
      'https://example.com/a.png',
      'http://127.0.0.1:9820/a.png',
      '//cdn.example.com/a.png',
      'data:image/png;base64,AAAA',
      '/api/v1/files/repo-a/a.png',
      '/absolute/path.png',
      '#anchor',
      '',
    ]) {
      expect(resolveProjectFileHref(href, 'repo-a')).toBeNull();
    }
  });

  it('does nothing without a project to resolve against', () => {
    expect(resolveProjectFileHref('shot.png', undefined)).toBeNull();
    expect(resolveProjectFileHref(undefined, 'repo-a')).toBeNull();
  });
});

// api.file() adds the /api/v1 base itself, so a resolved href has to lose it on
// the way in — handing over the whole thing asked the server for
// /api/v1/api/v1/files/... and came back 404.
describe('toApiPath', () => {
  it('drops the API base the client puts back', () => {
    expect(toApiPath('/api/v1/files/repo-a/shot.png')).toBe('/files/repo-a/shot.png');
  });

  it('leaves a path that never had the base alone', () => {
    expect(toApiPath('/files/repo-a/shot.png')).toBe('/files/repo-a/shot.png');
    expect(toApiPath('https://example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('round-trips a resolved relative path', () => {
    const resolved = resolveProjectFileHref('docs/a.png', 'repo-a')!;
    expect(toApiPath(resolved)).toBe('/files/repo-a/docs/a.png');
  });
});
