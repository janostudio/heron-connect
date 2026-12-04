// Turns a relative path written in markdown into a URL under the deployment
// that is serving the page right now.
//
// A message that references a project file has to survive being read from a
// different host, port or container every time: writing `http://10.0.0.5:9820/...`
// into the text bakes in an address that is wrong on the next deployment.
// `![shot](shot.png)` carries only the path, and the client supplies the origin.
//
// The base directory is the project work directory, which is exactly what the
// /files/<project>/<path> route resolves against — so `shot.png` and
// `.heron-connect/attachments/a.png` both mean what the agent meant.
//
// Nothing here decides whether the file EXISTS; the request that follows does.
// What it does decide is that the result can never climb out of the project
// directory, so a message cannot turn into a request for ../../etc/passwd.

const FILES_PREFIX = '/api/v1/files/';

/** True when `href` already carries an origin scheme or is protocol-relative. */
function hasScheme(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
}

/**
 * Resolve a markdown-relative path to a same-origin file URL, or null when the
 * value should be left untouched (absolute URL, already an API path, an anchor,
 * or a path that would escape the project).
 */
export function resolveProjectFileHref(href: string | undefined, project: string | undefined): string | null {
  if (!href || !project) return null;
  const raw = href.trim();
  if (raw === '') return null;
  // Absolute addresses and anchors keep their meaning.
  if (hasScheme(raw) || raw.startsWith('/') || raw.startsWith('#')) return null;
  // data: URLs never reach here (hasScheme catches them); an API path is
  // already resolved and must not be double-prefixed.
  if (raw.startsWith('api/')) return null;

  // Split off a query/fragment: they belong to the URL, not to the path.
  const cut = raw.search(/[?#]/);
  const path = cut === -1 ? raw : raw.slice(0, cut);
  const suffix = cut === -1 ? '' : raw.slice(cut);

  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      // Climbing above the work directory is not a project file reference.
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(segment);
  }
  if (out.length === 0) return null;
  return `${FILES_PREFIX}${encodeURIComponent(project)}/${out.map(encodeURIComponent).join('/')}${suffix}`;
}

export { FILES_PREFIX };

/**
 * Strip the API base so the value can be handed to `api.file()`, which prefixes
 * `/api/v1` itself. Passing a resolved href straight through would ask for
 * `/api/v1/api/v1/files/...`, which 404s — the resolved form is for URLs and for
 * onOpenFile (which matches on the full `/api/v1/files/` prefix), not for the
 * client helper.
 */
export function toApiPath(href: string): string {
  return href.startsWith('/api/v1/') ? href.slice('/api/v1'.length) : href;
}
