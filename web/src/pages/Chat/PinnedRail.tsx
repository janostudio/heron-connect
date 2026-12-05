import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pin, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ResolvedPin } from '@/lib/pinnedMessages';

// The rail that keeps pinned messages reachable from anywhere in the
// transcript — a bookmark strip for a long conversation.
//
// It is a sibling column of the transcript, not something floating over its
// right edge: user bubbles are right-aligned, so an overlay would cover them.
// Narrow screens keep the rail but drop the excerpt, leaving numbered
// bookmarks: a label does not fit next to a phone-sized transcript, and an
// icon-only strip would be a column of identical glyphs.
//
// The entry the reader is at (`activeKey`) is marked while they scroll, so the
// rail answers "where am I" and not only "take me there".

interface Props {
  pins: ResolvedPin[];
  /** Row the reader is at: the row last jumped to, else the scrolled-to one. */
  activeKey: string | null;
  onJump: (msgKey: string) => void;
  onUnpin: (key: string) => void;
}

function PinnedRailInner({ pins, activeKey, onJump, onUnpin }: Props) {
  const { t } = useTranslation();
  if (pins.length === 0) return null;
  return (
    <aside
      aria-label={t('chat.pins.title')}
      className="flex flex-col shrink-0 w-8 md:w-44 ml-1 md:ml-2 pl-1 md:pl-2 py-2 border-l border-gray-200 dark:border-gray-800 overflow-y-auto"
    >
      <div className="flex items-center gap-1 px-1 pb-1.5 select-none text-[10px] font-medium text-gray-400 dark:text-gray-500">
        <Pin size={10} className="shrink-0" />
        <span className="hidden md:block truncate">{t('chat.pins.title')}</span>
        <span className="shrink-0 rounded bg-gray-100 px-1 tabular-nums dark:bg-gray-800">{pins.length}</span>
      </div>
      {pins.map((pin, index) => {
        const active = pin.msgKey === activeKey;
        return (
          <div key={pin.key} className="group/pin relative">
            <button
              type="button"
              onClick={() => onJump(pin.msgKey)}
              title={`${index + 1}. ${pin.excerpt} — ${t('chat.pins.jump')}`}
              // The excerpt is hidden on narrow screens, where the number is the
              // only visible label; screen readers still get the text.
              aria-label={`${index + 1}. ${pin.excerpt}`}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex items-start gap-1 w-full min-w-0 rounded-md px-1 py-1 text-left transition-colors',
                'text-[11px] leading-snug md:pr-5',
                active
                  ? 'text-accent bg-accent/10'
                  : 'text-gray-500 dark:text-gray-400 hover:text-accent hover:bg-gray-100 dark:hover:bg-white/[0.06]',
              )}
            >
              {/* Numbered: "the third thing I pinned" is how a reader refers to
                  these, and it is the only label that fits a phone-sized rail. */}
              <span className={cn('shrink-0 w-3 text-center tabular-nums', active ? 'text-accent' : 'text-gray-400 dark:text-gray-500')}>
                {index + 1}
              </span>
              <span className="hidden md:block min-w-0 line-clamp-2 break-words">{pin.excerpt}</span>
            </button>
            {/* Unpinning from the rail is the shortcut for a pin whose message
                is far up the transcript; the row's own pin button stays the
                primary affordance. Hover-only so the strip stays quiet. */}
            <button
              type="button"
              onClick={() => onUnpin(pin.key)}
              title={t('chat.pins.unpin')}
              aria-label={t('chat.pins.unpin')}
              className="hidden md:group-hover/pin:flex absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
    </aside>
  );
}

export default memo(PinnedRailInner);
