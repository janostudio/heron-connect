// Renders an attachment the agent pushed as its own bridge frame: an image, a
// downloadable file, or a playable audio clip.
//
// Bytes arrive one of two ways, and the difference matters:
//  - inline base64 in the frame (what the bridge sends today);
//  - a work-dir relative path served by the authenticated /files endpoint,
//    which is what the history attachments already use.
// Both end up as a blob object URL rather than a `data:` URL: base64 data URLs
// inflate the heap by ~33% and keep the whole payload alive, which is the same
// reason HistoryImage switched to blobs (see markdownBlocks.tsx).
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FileText, Music } from 'lucide-react';
import api from '@/api/client';
import { ZoomableImage } from '@/components/ZoomableImage';
import type { InlineMediaPayload } from './chatMessage';

function base64ToBlob(data: string, mimeType: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

// Percent-encode each slash-separated segment, keeping the separators — the
// /files route takes the path as a prefix, so escaping the slashes breaks it.
function encodeRelPath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/');
}

// useMediaUrl resolves the attachment to a blob object URL and revokes it when
// the message unmounts, so a long transcript does not accumulate bitmaps.
function useMediaUrl(media: InlineMediaPayload, projectName?: string) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl('');
    setFailed(false);

    void (async () => {
      let blob: Blob | null = null;
      try {
        // A persisted path is preferred: it is the same copy the history replay
        // will show, so the row does not change appearance after a reload.
        if (media.path && projectName) {
          const res = await api.file(`/files/${projectName}/${encodeRelPath(media.path)}`);
          if (res.ok) blob = res.blob;
        }
        if (!blob && media.data) blob = base64ToBlob(media.data, media.mimeType || '');
      } catch {
        blob = null;
      }
      if (cancelled) return;
      if (!blob) {
        setFailed(true);
        return;
      }
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [media.path, media.data, media.mimeType, projectName]);

  return { url, failed };
}

export function InlineMedia({ media, projectName }: { media: InlineMediaPayload; projectName?: string }) {
  const { t } = useTranslation();
  const { url, failed } = useMediaUrl(media, projectName);
  const name = media.name || (media.kind === 'image' ? t('chat.mediaImage') : t('chat.mediaFile'));

  if (failed) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
        {media.kind === 'audio' ? <Music size={16} className="text-gray-400 shrink-0" /> : <FileText size={16} className="text-gray-400 shrink-0" />}
        <div className="min-w-0">
          <div className="text-sm font-medium text-gray-900 dark:text-white truncate">{name}</div>
          <div className="text-xs text-gray-400">{t('chat.mediaUnavailable')}</div>
        </div>
      </div>
    );
  }

  if (!url) {
    return (
      <div className="text-xs text-gray-400 animate-pulse px-1 py-2">{t('common.loading')}</div>
    );
  }

  if (media.kind === 'image') {
    return (
      <div className="space-y-1">
        <ZoomableImage src={url} alt={name} className="max-w-sm rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm" />
        <a
          href={url}
          download={name}
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-accent transition-colors"
        >
          <Download size={11} /> {name}
        </a>
      </div>
    );
  }

  if (media.kind === 'audio') {
    return (
      <div className="flex flex-col gap-1">
        <audio controls src={url} className="max-w-sm" />
        <a
          href={url}
          download={name}
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-accent transition-colors"
        >
          <Download size={11} /> {name}
        </a>
      </div>
    );
  }

  return (
    <a
      href={url}
      download={name}
      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-accent/50 transition-colors w-fit max-w-sm"
    >
      <FileText size={16} className="text-gray-400 shrink-0" />
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-900 dark:text-white truncate">{name}</div>
        <div className="text-xs text-gray-400">{t('chat.mediaDownload')}</div>
      </div>
      <Download size={14} className="text-gray-400 shrink-0 ml-auto" />
    </a>
  );
}
