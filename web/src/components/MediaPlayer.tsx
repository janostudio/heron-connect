import { useCallback, useRef, useState } from 'react';
import { forgetPosition, loadPosition, savePosition } from '@/lib/mediaProgress';

/**
 * Video/audio element shared by the admin preview and the public share page.
 *
 * It adds the two behaviours a bare element does not have: it resumes where the
 * last session stopped, and it says so when the browser cannot decode the
 * container or codec instead of showing a silent black box. Both front ends use
 * this one component so their behaviour cannot drift apart.
 *
 * Labels come from the caller rather than i18n: the share page deliberately
 * does not load the admin bundle.
 */

export interface MediaPlayerLabels {
  /** Shown when the browser refuses the file. */
  failed: string;
  /** Action offered next to that message. */
  download: string;
}

interface Props {
  kind: 'video' | 'audio';
  /** Byte URL, already carrying whatever credential the entrance uses. */
  src: string;
  /** Resume namespace: unique per file (a path, or a share token). */
  scope: string;
  labels: MediaPlayerLabels;
  onDownload?: () => void;
  className?: string;
}

export default function MediaPlayer({ kind, src, scope, labels, onDownload, className }: Props) {
  const media = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [failed, setFailed] = useState(false);
  /** Last position written, so the ~4 Hz timeupdate does not hit storage each tick. */
  const savedRef = useRef(0);

  // A stable callback: an inline one would re-attach the ref on every render.
  const attach = useCallback((el: HTMLVideoElement | HTMLAudioElement | null) => {
    media.current = el;
  }, []);

  // Metadata is enough to seek: the server answers ranges, so resuming costs one
  // ranged request rather than a full download.
  const resume = () => {
    const el = media.current;
    if (!el) return;
    const at = loadPosition(scope);
    if (at === null) return;
    const end = Number.isFinite(el.duration) ? el.duration : at + 1;
    el.currentTime = Math.min(at, Math.max(0, end - 1));
    savedRef.current = el.currentTime;
  };

  const remember = () => {
    const el = media.current;
    if (!el || !Number.isFinite(el.duration)) return;
    if (Math.abs(el.currentTime - savedRef.current) < 1) return;
    savedRef.current = el.currentTime;
    savePosition(scope, el.currentTime, el.duration);
  };

  const finished = () => {
    savedRef.current = 0;
    forgetPosition(scope);
  };

  if (failed) {
    return (
      <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-4 text-sm text-gray-600 dark:text-gray-300 space-y-3">
        <p>{labels.failed}</p>
        {onDownload && (
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-black hover:bg-accent-dim transition-colors"
          >
            {labels.download}
          </button>
        )}
      </div>
    );
  }

  const shared = {
    src,
    controls: true,
    preload: 'metadata' as const,
    // A remote clip is fetched by the element directly, so the browser would
    // otherwise announce the admin page's own address to that host in the
    // Referer header. Local playback is unaffected.
    referrerPolicy: 'no-referrer' as const,
    onLoadedMetadata: resume,
    onTimeUpdate: remember,
    onEnded: finished,
    onError: () => setFailed(true),
  };

  return kind === 'video'
    ? <video ref={attach} playsInline {...shared} className={className} />
    : <audio ref={attach} {...shared} className={className} />;
}
