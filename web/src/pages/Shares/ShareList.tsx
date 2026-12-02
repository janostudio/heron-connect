import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Check, ExternalLink, History, Link2, Loader2, Pin, PinOff, RefreshCw, Share2, Trash2, X,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState } from '@/components/ui';
import {
  listShares, revokeShare, setSharePinned, absoluteShareURL,
  type ShareInfo, type ShareProjectCount, type ShareCounts, type ShareStatusFilter,
} from '@/api/share';
import { listSessions, sessionTitle, type Session } from '@/api/sessions';
import { cn, copyText, formatTime } from '@/lib/utils';
import { SequenceGuard } from '@/lib/sequenceGuard';

// One page is small enough to render without a virtual list and large enough
// that opening the page costs a single request in normal use.
const PAGE_SIZE = 50;

/** Seconds since the epoch → the local date format used everywhere else. */
function formatCreatedAt(seconds?: number): string {
  if (!seconds) return '-';
  return formatTime(new Date(seconds * 1000).toISOString());
}

/** Human-readable file size for the secondary line under the file name. */
function formatSize(bytes?: number): string {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

interface RelatedState {
  loading: boolean;
  error: string;
  sessions: Session[];
}

const EMPTY_RELATED: RelatedState = { loading: false, error: '', sessions: [] };

/**
 * ShareList shows every public file link this instance has handed out.
 *
 * Paging and filtering are server-side: the list can grow past what is
 * comfortable to render at once, and a client-side filter over a partial page
 * would silently disagree with the totals shown next to it. Pinning, per
 * project totals and the availability summary come from the same response so
 * the header never contradicts the table.
 */
export default function ShareList() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Overlapping filter changes are normal (typing, switching projects fast);
  // only the newest response may publish its rows.
  const listGuard = useRef(new SequenceGuard()).current;
  const relatedGuard = useRef(new SequenceGuard()).current;

  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [total, setTotal] = useState(0);
  const [projects, setProjects] = useState<ShareProjectCount[]>([]);
  const [counts, setCounts] = useState<ShareCounts>({ total: 0, available: 0, missing: 0 });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const [project, setProject] = useState('');
  const [status, setStatus] = useState<'' | ShareStatusFilter>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  const [busyToken, setBusyToken] = useState('');
  const [copied, setCopied] = useState<{ token: string; ok: boolean } | null>(null);

  const [relatedToken, setRelatedToken] = useState('');
  const [related, setRelated] = useState<RelatedState>(EMPTY_RELATED);

  // Typing must not fire a request per keystroke; the query settles first.
  useEffect(() => {
    const id = window.setTimeout(() => setQuery(search.trim()), 350);
    return () => window.clearTimeout(id);
  }, [search]);

  const load = useCallback(async () => {
    const ticket = listGuard.begin();
    setLoading(true);
    setError('');
    try {
      const page = await listShares({ project, status: status || undefined, q: query, offset: 0, limit: PAGE_SIZE });
      if (!listGuard.isCurrent(ticket)) return;
      setShares(page.shares);
      setTotal(page.total);
      setProjects(page.projects);
      setCounts(page.counts);
    } catch (e: any) {
      if (!listGuard.isCurrent(ticket)) return;
      setError(e?.message || 'Failed to load share links');
    } finally {
      if (listGuard.isCurrent(ticket)) setLoading(false);
    }
  }, [listGuard, project, status, query]);

  useEffect(() => {
    load();
    const handler = () => load();
    window.addEventListener('cc:refresh', handler);
    return () => window.removeEventListener('cc:refresh', handler);
  }, [load]);

  const loadMore = useCallback(async () => {
    const ticket = listGuard.begin();
    setLoadingMore(true);
    try {
      const page = await listShares({
        project, status: status || undefined, q: query, offset: shares.length, limit: PAGE_SIZE,
      });
      if (!listGuard.isCurrent(ticket)) return;
      // Appending keeps the reader's position; replacing would jump them back
      // to the top every time they ask for the next page.
      setShares((prev) => [...prev, ...page.shares]);
      setTotal(page.total);
      setProjects(page.projects);
      setCounts(page.counts);
    } catch (e: any) {
      if (!listGuard.isCurrent(ticket)) return;
      setError(e?.message || 'Failed to load more share links');
    } finally {
      if (listGuard.isCurrent(ticket)) setLoadingMore(false);
    }
  }, [listGuard, project, status, query, shares.length]);

  const copyLink = useCallback(async (share: ShareInfo) => {
    // The server returns a root-relative URL; copying it verbatim would make
    // the recipient open it on their own origin.
    const ok = await copyText(absoluteShareURL(share.url));
    setCopied({ token: share.token, ok });
    window.setTimeout(() => setCopied(null), 2000);
  }, []);

  const togglePin = useCallback(async (share: ShareInfo) => {
    setBusyToken(share.token);
    setError('');
    try {
      await setSharePinned(share.token, !share.pinned_at);
      // Re-fetch instead of patching the row: pinning changes the order, and
      // guessing the new position locally would drift from the server's.
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to update the pin');
    } finally {
      setBusyToken('');
    }
  }, [load]);

  const revoke = useCallback(async (share: ShareInfo) => {
    if (!window.confirm(t('shares.revokeConfirm', { name: share.file_name }))) return;
    setBusyToken(share.token);
    setError('');
    try {
      await revokeShare(share.token);
      if (relatedToken === share.token) {
        setRelatedToken('');
        setRelated(EMPTY_RELATED);
      }
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to revoke the link');
    } finally {
      setBusyToken('');
    }
  }, [load, relatedToken, t]);

  /**
   * openRelated searches the project's conversations for this file name.
   *
   * This is an approximation on purpose: the server records the share, not the
   * agent's write calls, so "which conversation produced this file" can only
   * be inferred from conversation text. The matched snippet is shown so the
   * user can judge a hit instead of trusting it.
   */
  const openRelated = useCallback(async (share: ShareInfo) => {
    if (relatedToken === share.token) {
      setRelatedToken('');
      setRelated(EMPTY_RELATED);
      return;
    }
    setRelatedToken(share.token);
    setRelated(EMPTY_RELATED);
    const ticket = relatedGuard.begin();
    setRelated({ loading: true, error: '', sessions: [] });
    try {
      const data = await listSessions(share.project, share.file_name);
      if (!relatedGuard.isCurrent(ticket)) return;
      setRelated({ loading: false, error: '', sessions: (data.sessions || []).slice(0, 8) });
    } catch (e: any) {
      if (!relatedGuard.isCurrent(ticket)) return;
      setRelated({ loading: false, error: e?.message || 'Failed to search conversations', sessions: [] });
    }
  }, [relatedGuard, relatedToken]);

  const projectOptions = useMemo(
    () => [{ project: '', count: counts.total }, ...projects],
    [projects, counts.total],
  );

  const canLoadMore = shares.length < total;
  // An empty table means two different things, and telling a user who just
  // filtered everything out that "nothing has been shared yet" hides the
  // filter they need to clear.
  const hasFilter = !!(project || status || query);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">
            {t('shares.title')}
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {t('shares.subtitle')}
          </p>
        </div>
        <Button variant="secondary" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={cn(loading && 'animate-spin')} />
          {t('common.refresh')}
        </Button>
      </div>

      {/* Sharing bypasses login, so the page that lists the links has to say
          so once, before the user copies anything. */}
      <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-900/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-400">
        {t('shares.warning')}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-900/15 px-4 py-3 text-xs text-red-700 dark:text-red-400">
          <X size={14} className="shrink-0 mt-0.5" />
          <span className="break-all">{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select
          value={project}
          onChange={(e) => setProject(e.target.value)}
          className={cn(
            'px-3 py-2 text-sm rounded-lg appearance-none pr-8 transition-all duration-200',
            'border border-gray-300/90 dark:border-white/[0.1]',
            'bg-white/90 dark:bg-[rgba(0,0,0,0.45)]',
            'text-gray-900 dark:text-white',
            'focus:outline-none focus:ring-2 focus:ring-accent/45 focus:border-accent',
          )}
        >
          {projectOptions.map((p) => (
            <option key={p.project || 'all'} value={p.project}>
              {p.project ? `${p.project} (${p.count})` : t('shares.allProjects')}
            </option>
          ))}
        </select>

        <div className="inline-flex overflow-hidden rounded-lg border border-gray-300/90 dark:border-white/[0.1]">
          {([
            ['', t('shares.statusAll')],
            ['available', t('shares.statusAvailable')],
            ['missing', t('shares.statusMissing')],
          ] as const).map(([value, label]) => (
            <button
              key={value || 'all'}
              type="button"
              onClick={() => setStatus(value)}
              data-testid={`share-status-${value || 'all'}`}
              className={cn(
                'px-3 py-2 text-xs font-medium transition-colors',
                status === value
                  ? 'bg-accent/15 text-accent'
                  : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100/80 dark:hover:bg-white/[0.06]',
              )}
            >
              {label}
              {value === 'missing' && counts.missing > 0 && (
                <span className="ml-1 text-red-500 dark:text-red-400">{counts.missing}</span>
              )}
            </button>
          ))}
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('shares.searchPlaceholder')}
          className={cn(
            'flex-1 min-w-[12rem] px-3 py-2 text-sm rounded-lg transition-all duration-200',
            'border border-gray-300/90 dark:border-white/[0.1]',
            'bg-white/90 dark:bg-[rgba(0,0,0,0.45)]',
            'text-gray-900 dark:text-white placeholder:text-gray-400',
            'focus:outline-none focus:ring-2 focus:ring-accent/45 focus:border-accent',
          )}
        />

        {counts.total > 0 && (
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {t('shares.summary', { total: counts.total, missing: counts.missing })}
          </div>
        )}
      </div>

      {loading && shares.length === 0 ? (
        <div className="flex items-center justify-center h-48 text-gray-400 animate-pulse text-sm">
          {t('common.loading')}
        </div>
      ) : shares.length === 0 ? (
        hasFilter ? (
          <p data-testid="shares-no-match" className="py-10 text-center text-sm text-gray-400">
            {t('shares.noMatch')}
          </p>
        ) : (
          !error && (
            <div data-testid="shares-empty">
              <EmptyState message={t('shares.empty')} icon={Share2} />
              <p className="text-center text-xs text-gray-400 dark:text-gray-500 -mt-8">
                {t('shares.emptyHint')}
              </p>
            </div>
          )
        )
      ) : (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200/80 dark:border-white/[0.08] text-left text-xs text-gray-500 dark:text-gray-400">
                  <th className="px-4 py-3 font-medium">{t('shares.file')}</th>
                  <th className="px-4 py-3 font-medium">{t('shares.source')}</th>
                  <th className="px-4 py-3 font-medium">{t('shares.createdAt')}</th>
                  <th className="px-4 py-3 font-medium">{t('shares.status')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('shares.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {shares.map((share) => {
                  const dead = share.available === false;
                  const busy = busyToken === share.token;
                  const justCopied = copied?.token === share.token;
                  const pinned = !!share.pinned_at;
                  const meta = share.available !== false && share.size != null
                    ? t('shares.meta', {
                      size: formatSize(share.size),
                      time: formatCreatedAt(share.mod_time),
                    })
                    : '';
                  return (
                    <Fragment key={share.token}>
                      <tr
                        data-testid="share-row"
                        className={cn(
                          'border-b border-gray-100/90 dark:border-white/[0.05] last:border-0',
                          pinned
                            ? 'bg-amber-50/40 dark:bg-amber-900/10'
                            : 'hover:bg-gray-50/70 dark:hover:bg-white/[0.02]',
                        )}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2">
                            {pinned && <Pin size={12} className="mt-1 shrink-0 text-amber-500" />}
                            <div className="min-w-0">
                              <div className={cn(
                                'font-medium truncate max-w-[20rem]',
                                dead
                                  ? 'text-gray-400 dark:text-gray-500 line-through'
                                  : 'text-gray-900 dark:text-white',
                              )}>
                                {share.file_name}
                              </div>
                              <div className="mt-0.5 text-[11px] font-mono text-gray-400 dark:text-gray-500 truncate max-w-[20rem]">
                                {share.path}
                              </div>
                              {meta && (
                                <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
                                  {meta}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant="outline">{share.project}</Badge>
                            {share.session_id ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/chat/${share.project}/${share.session_id}`)}
                                title={share.session_name || share.session_id}
                                data-testid="share-session"
                                className="max-w-[12rem] truncate text-left text-[11px] text-accent hover:underline"
                              >
                                {share.session_name || share.session_id.slice(0, 8)}
                              </button>
                            ) : (
                              <span className="text-[11px] text-gray-400 dark:text-gray-500">
                                {share.origin === 'cli'
                                  ? t('shares.sourceCli')
                                  : t('shares.sourceUnknown')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {formatCreatedAt(share.created_at)}
                        </td>
                        <td
                          className="px-4 py-3"
                          data-testid={dead ? 'share-missing' : 'share-available'}
                          title={dead ? t('shares.missingHint') : undefined}
                        >
                          {dead ? (
                            <Badge variant="danger">{t('shares.missing')}</Badge>
                          ) : (
                            <Badge variant="success">{t('shares.available')}</Badge>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => togglePin(share)}
                              disabled={busy}
                              title={pinned ? t('shares.unpin') : t('shares.pin')}
                              data-testid="share-pin"
                              className={cn(
                                'p-1.5 rounded-lg transition-colors disabled:opacity-40',
                                pinned
                                  ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-900/20'
                                  : 'text-gray-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-900/20',
                              )}
                            >
                              {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => copyLink(share)}
                              title={t('shares.copy')}
                              className={cn(
                                'p-1.5 rounded-lg transition-colors',
                                justCopied
                                  ? copied.ok
                                    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20'
                                    : 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20'
                                  : 'text-gray-400 hover:text-accent hover:bg-accent/10',
                              )}
                            >
                              {justCopied
                                ? (copied.ok ? <Check size={14} /> : <X size={14} />)
                                : <Link2 size={14} />}
                            </button>
                            {/* A dead link must not stay focusable or
                                activatable by keyboard: opening it only leads
                                to a 404, so it is rendered as inert text. */}
                            {dead ? (
                              <span
                                title={t('shares.missingHint')}
                                className="p-1.5 text-gray-300 dark:text-gray-600 cursor-not-allowed"
                              >
                                <ExternalLink size={14} />
                              </span>
                            ) : (
                              <a
                                href={absoluteShareURL(share.url)}
                                target="_blank"
                                rel="noreferrer"
                                title={t('shares.open')}
                                className="p-1.5 rounded-lg text-gray-400 hover:text-accent hover:bg-accent/10 transition-colors"
                              >
                                <ExternalLink size={14} />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => openRelated(share)}
                              title={t('shares.related')}
                              data-testid="share-related"
                              className={cn(
                                'p-1.5 rounded-lg transition-colors',
                                relatedToken === share.token
                                  ? 'text-accent bg-accent/10'
                                  : 'text-gray-400 hover:text-accent hover:bg-accent/10',
                              )}
                            >
                              <History size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => revoke(share)}
                              disabled={busy}
                              title={t('shares.revoke')}
                              data-testid="share-revoke"
                              className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-40 transition-colors"
                            >
                              {busy
                                ? <Loader2 size={14} className="animate-spin" />
                                : <Trash2 size={14} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {relatedToken === share.token && (
                        <tr className="border-b border-gray-100/90 dark:border-white/[0.05] bg-gray-50/70 dark:bg-white/[0.02]">
                          <td colSpan={5} className="px-4 py-3">
                            <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">
                              {t('shares.relatedTitle', { name: share.file_name })}
                            </div>
                            {related.loading ? (
                              <div className="flex items-center gap-2 text-xs text-gray-400">
                                <Loader2 size={13} className="animate-spin" />
                                {t('common.loading')}
                              </div>
                            ) : related.error ? (
                              <div className="text-xs text-red-500">{related.error}</div>
                            ) : related.sessions.length === 0 ? (
                              <div className="text-xs text-gray-400">{t('shares.relatedEmpty')}</div>
                            ) : (
                              <ul className="space-y-1.5">
                                {related.sessions.map((s) => (
                                  <li key={s.id}>
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/chat/${share.project}/${s.id}`)}
                                      title={t('shares.openSession')}
                                      className="w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/80 dark:hover:bg-white/[0.06]"
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="truncate text-sm text-gray-800 dark:text-gray-200">
                                          {sessionTitle(s)}
                                        </span>
                                        {s.origin === 'cron' && (
                                          <Badge variant="default" className="px-1.5 py-0 text-[10px]">cron</Badge>
                                        )}
                                        <span className="ml-auto shrink-0 text-[11px] text-gray-400">
                                          {formatTime(s.last_user_at || s.updated_at)}
                                        </span>
                                      </div>
                                      {s.match_snippet && (
                                        <p className="mt-0.5 truncate text-[11px] text-gray-500 dark:text-gray-400">
                                          {s.match_snippet}
                                        </p>
                                      )}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canLoadMore && (
            <div className="flex flex-col items-center gap-2 border-t border-gray-100/90 dark:border-white/[0.05] px-4 py-3">
              <Button
                variant="secondary"
                onClick={loadMore}
                disabled={loadingMore}
                data-testid="shares-load-more"
              >
                {loadingMore && <Loader2 size={14} className="animate-spin" />}
                {t('shares.loadMore')}
              </Button>
              <span className="text-[11px] text-gray-400">
                {t('shares.loadedOf', { shown: shares.length, total })}
              </span>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
