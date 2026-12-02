import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Check, Link2, Loader2, Share2 } from 'lucide-react';
import { Badge, Button, Modal } from '@/components/ui';
import { listShares, absoluteShareURL, type ShareInfo } from '@/api/share';
import { copyText, formatTime } from '@/lib/utils';

interface Props {
  open: boolean;
  project: string;
  sessionId: string;
  onClose: () => void;
}

/**
 * SessionSharesModal lists the links handed out from one conversation.
 *
 * The shares page answers "what exists"; this answers the narrower question a
 * reader of a conversation asks — "did this conversation hand out any links,
 * and are they still alive" — without leaving the conversation. The rows are
 * read-only apart from copying: revoking belongs on the page that shows the
 * whole picture, so a single click here cannot invalidate a link someone else
 * is about to use.
 */
export default function SessionSharesModal({ open, project, sessionId, onClose }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError('');
    setCopied('');
    listShares({ project, session_id: sessionId, limit: 100 })
      .then((page) => {
        if (alive) setShares(page.shares);
      })
      .catch((e: any) => {
        if (alive) setError(e?.message || 'Failed to load share links');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [open, project, sessionId]);

  const copy = async (share: ShareInfo) => {
    const ok = await copyText(absoluteShareURL(share.url));
    setCopied(ok ? share.token : '');
    window.setTimeout(() => setCopied(''), 1500);
  };

  return (
    <Modal open={open} onClose={onClose} title={t('chat.sessionShares.title')} className="max-w-xl">
      <div className="space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-gray-400">
            <Loader2 size={16} className="mr-2 animate-spin" />
            {t('common.loading')}
          </div>
        ) : error ? (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/20 dark:text-red-400">
            {error}
          </div>
        ) : shares.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-gray-400">
            <Share2 size={28} strokeWidth={1.5} className="mb-2" />
            <p className="text-sm">{t('chat.sessionShares.empty')}</p>
          </div>
        ) : (
          <ul className="max-h-[50vh] space-y-1.5 overflow-y-auto">
            {shares.map((share) => {
              const dead = share.available === false;
              return (
                <li
                  key={share.token}
                  className="flex items-center gap-2 rounded-lg border border-gray-200/80 px-3 py-2 dark:border-white/[0.08]"
                >
                  <div className="min-w-0 flex-1">
                    <div className={dead
                      ? 'truncate text-sm text-gray-400 line-through dark:text-gray-500'
                      : 'truncate text-sm text-gray-900 dark:text-white'}
                    >
                      {share.file_name}
                    </div>
                    <div className="truncate text-[11px] font-mono text-gray-400">
                      {share.path}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-gray-400">
                    {formatTime(new Date(share.created_at * 1000).toISOString())}
                  </span>
                  {dead ? (
                    <Badge variant="danger" className="shrink-0">{t('shares.missing')}</Badge>
                  ) : (
                    <Badge variant="success" className="shrink-0">{t('shares.available')}</Badge>
                  )}
                  <button
                    type="button"
                    onClick={() => copy(share)}
                    title={t('shares.copy')}
                    className="shrink-0 rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-accent/10 hover:text-accent"
                  >
                    {copied === share.token ? <Check size={14} /> : <Link2 size={14} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex justify-end gap-2 border-t border-gray-100 pt-3 dark:border-white/[0.06]">
          <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
          <Button onClick={() => navigate('/shares')}>{t('chat.sessionShares.viewAll')}</Button>
        </div>
      </div>
    </Modal>
  );
}
