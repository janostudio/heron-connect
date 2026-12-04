import api from './client';
import type { PreviewChunk } from '@/components/TextPreview';

// File preview transport.
//
// Two things the generic client cannot express: a HEAD probe (the size has to be
// known *before* deciding whether to download) and a sliced read (the preview
// never wants the whole file). Both are small enough to live here rather than
// widening the client's API.

const API_BASE = '/api/v1';

export interface FileHead {
  size: number;
  contentType: string;
}

function authHeaders(): Record<string, string> {
  const token = api.getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function send(path: string, init: RequestInit, withAuth: boolean): Promise<Response> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), ...(withAuth ? authHeaders() : {}) },
  });
  if (withAuth && res.status === 401) {
    // Reuse the client's 401 handling (it marks the token refused and drops the
    // session) instead of duplicating that state here.
    void api.get('/status').catch(() => {});
    throw new Error('Unauthorized');
  }
  return res;
}

/** Cheap probe: how big is this file, and what type does the server call it. */
export async function headFile(path: string): Promise<FileHead> {
  const res = await send(path, { method: 'HEAD', cache: 'no-store' }, true);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const size = Number(res.headers.get('Content-Length') || '0');
  return {
    size: Number.isFinite(size) ? size : 0,
    contentType: res.headers.get('Content-Type') || 'application/octet-stream',
  };
}

function chunkPath(path: string, offset: number, limit: number): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}preview=1&offset=${offset}&limit=${limit}`;
}

function toChunk(res: Response, bytes: Uint8Array): PreviewChunk {
  const num = (name: string, fallback: number) => {
    const raw = res.headers.get(name);
    const parsed = raw === null ? NaN : Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  return {
    bytes,
    totalSize: num('X-Preview-Total-Size', 0),
    offset: num('X-Preview-Offset', 0),
    returned: num('X-Preview-Returned', bytes.length),
    truncated: res.headers.get('X-Preview-Truncated') === '1',
  };
}

/** Read one slice of a project file (authenticated). */
export async function readPreviewChunk(
  path: string,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<PreviewChunk> {
  const res = await send(chunkPath(path, offset, limit), { method: 'GET', cache: 'no-store', signal }, true);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return toChunk(res, new Uint8Array(await res.arrayBuffer()));
}

/** Read one slice of a shared file (anonymous, token in the path). */
export async function readSharedPreviewChunk(
  sharePath: string,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<PreviewChunk> {
  const res = await send(chunkPath(sharePath, offset, limit), { method: 'GET', cache: 'no-store', signal }, false);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return toChunk(res, new Uint8Array(await res.arrayBuffer()));
}

/** How long the media probe may take before the caller falls back. */
const PROBE_TIMEOUT_MS = 5000;

/**
 * Whether a byte URL may be handed straight to a media element.
 *
 * `<video>` and `<audio>` cannot send an Authorization header, so a streamed
 * file is authenticated by the session cookie alone. This asks once with no
 * credential of our own: a positive answer means the element can stream the
 * URL, a negative one means the caller has to fall back to fetching the whole
 * file with the token in the header. The probe is bounded — a hung request must
 * not leave the preview spinning forever.
 */
export async function canStream(path: string): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'HEAD',
      cache: 'no-store',
      credentials: 'same-origin',
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Joins an API path with query parameters, keeping any the caller already has. */
function byteURL(path: string, params: Record<string, string | number>): string {
  const sep = path.includes('?') ? '&' : '?';
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${API_BASE}${path}${sep}${qs}`;
}

/**
 * The URL a media element should play from. Same origin, so the session cookie
 * rides along; `version` is what makes the preview's refresh button re-request
 * bytes that changed on disk since the first play.
 */
export function mediaURL(path: string, version: number): string {
  return byteURL(path, { v: version });
}

/**
 * The URL that makes the browser save the file itself.
 *
 * Going through the element rather than a fetch keeps the bytes out of the tab:
 * a download may be larger than the memory the page is allowed to use, which is
 * exactly what a blob-based download cannot survive.
 */
export function downloadURL(path: string): string {
  return byteURL(path, { download: '1' });
}
