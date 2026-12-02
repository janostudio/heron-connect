import api from './client';

// ── File sharing ─────────────────────────────────────────────
//
// A share turns one file into a link that needs no login: the backend serves
// it from /api/v1/share/<token> outside the management auth check. Everything
// below goes through the normal authenticated client (api automatically sends
// the Authorization header) — only the recipient's GET is unauthenticated.
//
// `url` comes back as a server-relative path ("/api/v1/share/<token>"); it is
// resolved against the current origin when displayed so the copied link is
// absolute and openable by someone else.

export interface ShareInfo {
  token: string;
  url: string;
  project: string;
  path: string;
  file_name: string;
  created_at: number;
  /**
   * Whether the link can still be served: the file is in the work dir and is a
   * readable regular file. A revoked link disappears from the list entirely, so
   * a record that is still here but unavailable means the file was deleted,
   * renamed or locked down after sharing. Optional because an older server does
   * not send it.
   */
  available?: boolean;
  /** Conversation the link was handed out from; empty for CLI-created links. */
  session_id?: string;
  session_name?: string;
  /** "web" or "cli"; empty for records written before provenance existed. */
  origin?: string;
  /** When the link was pinned; absent means not pinned. */
  pinned_at?: number;
  /** Size and mtime of the shared file right now; absent when it is gone. */
  size?: number;
  mod_time?: number;
}

/** One entry of the per-project facet that backs the filter dropdown. */
export interface ShareProjectCount {
  project: string;
  count: number;
}

/**
 * Availability summary for the current scope. Unlike `total`, it ignores the
 * status filter, so the header does not shrink to "1 of 1" while the user is
 * looking at the missing files.
 */
export interface ShareCounts {
  total: number;
  available: number;
  missing: number;
}

export interface ShareListPage {
  shares: ShareInfo[];
  /** Size of the filtered set (the status filter included), for paging. */
  total: number;
  projects: ShareProjectCount[];
  counts: ShareCounts;
}

export type ShareStatusFilter = 'available' | 'missing';

export interface ShareListParams {
  project?: string;
  status?: ShareStatusFilter;
  /** Case-insensitive substring of the file name or path. */
  q?: string;
  /** Lists only the links handed out from one conversation. */
  session_id?: string;
  offset?: number;
  limit?: number;
}

/**
 * listShares fetches one page of shares plus the numbers the page header and
 * the project dropdown render.
 *
 * Filtering and paging are server-side on purpose: doing either on the client
 * would silently disagree with `total`, and the two would drift the moment a
 * filter is applied to a partial page.
 */
export async function listShares(params: ShareListParams = {}): Promise<ShareListPage> {
  const query: Record<string, string> = {};
  if (params.project) query.project = params.project;
  if (params.status) query.status = params.status;
  if (params.q) query.q = params.q;
  if (params.session_id) query.session_id = params.session_id;
  if (params.offset) query.offset = String(params.offset);
  if (params.limit) query.limit = String(params.limit);

  const data = await api.get<Partial<ShareListPage>>(
    '/share',
    Object.keys(query).length ? query : undefined,
  );
  const shares = data?.shares ?? [];
  const missing = shares.filter((s) => s.available === false).length;
  return {
    shares,
    total: typeof data?.total === 'number' ? data.total : shares.length,
    projects: data?.projects ?? [],
    // A server that predates the summary still yields a usable header for the
    // page it just returned.
    counts: data?.counts ?? {
      total: shares.length,
      available: shares.length - missing,
      missing,
    },
  };
}

/** createShare mints a public link for one file in a project work dir. */
export async function createShare(
  project: string,
  path: string,
  session?: { id?: string; name?: string },
): Promise<ShareInfo> {
  return api.post<ShareInfo>('/share', {
    project,
    path,
    session_id: session?.id || undefined,
    session_name: session?.name || undefined,
  });
}

/** setSharePinned pins or unpins a link; pinned links sort first everywhere. */
export async function setSharePinned(
  token: string,
  pinned: boolean,
): Promise<{ token: string; pinned_at: number }> {
  return api.patch(`/share/${encodeURIComponent(token)}`, { pinned });
}

/** revokeShare permanently disables a link. */
export async function revokeShare(token: string): Promise<void> {
  await api.delete(`/share/${encodeURIComponent(token)}`);
}

/**
 * absoluteShareURL turns the server-relative share URL into an absolute one.
 * Passing the relative form to someone else would resolve against THEIR
 * origin, so the link must be absolutised before it is copied or shown.
 */
export function absoluteShareURL(relative: string): string {
  if (!relative) return '';
  if (/^https?:\/\//i.test(relative)) return relative;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return origin + (relative.startsWith('/') ? relative : '/' + relative);
}
