import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Pin, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import ProgressCard from './ProgressCard';
import {
  RenderMarkdown, CardBlock, ButtonsBlock, FileBlock, ImageBlock,
  HistoryImage, MsgCopyButton,
} from './markdownBlocks';
import type { ChatMsg } from './chatMessage';
import { InlineMedia } from './InlineMedia';
import { formatMessageTime, fullMessageTime } from './messageTime';
import { ZoomableImage } from '@/components/ZoomableImage';
import { isPinnable, messageKey } from '@/lib/pinnedMessages';

// MessageRow renders a single chat bubble. It is memoized so that while a turn
// streams, only the row whose `msg` object actually changed re-renders — the
// rest of the transcript (and its parsed markdown / progress cards) is skipped.
//
// This only works if every prop is identity-stable when its data is unchanged:
// `msg` must keep its reference unless its content truly changed (see the
// per-session reducer, which never clones untouched messages), and
// `onOpenFile` / `onCardAction` / `onTogglePin` must be useCallback-stabilised
// by the parent. `pinned` / `highlighted` are booleans, so a value change is
// exactly the signal that this row needs a repaint.

interface Props {
  msg: ChatMsg;
  projectName: string;
  onOpenFile: (path: string, fileName: string) => void;
  onCardAction: (value: string) => void;
  /** This row's text is in the pinned set. */
  pinned: boolean;
  /** This row was just jumped to; it wears the flash ring briefly. */
  highlighted: boolean;
  onTogglePin: (msg: ChatMsg) => void;
  /** False while the conversation has no id to store pins under (a draft). */
  canPin: boolean;
}

// Pin toggle that sits next to the copy button in the bubble's action row.
// On a user bubble the surface is the accent colour, so the grey chip the copy
// button uses would read as a disabled control; `onAccent` switches it to a
// translucent dark chip instead.
function MsgPinButton({ pinned, onAccent, onToggle }: {
  pinned: boolean;
  onAccent: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={pinned}
      title={pinned ? t('chat.pins.unpin') : t('chat.pins.pin')}
      className={cn(
        'p-1 rounded-md transition-opacity shadow-sm',
        onAccent
          ? 'bg-black/10 hover:bg-black/20'
          : 'bg-gray-100/90 dark:bg-gray-700/90 hover:bg-gray-200 dark:hover:bg-gray-600',
        pinned
          ? onAccent ? 'text-black/80' : 'text-accent'
          : cn('opacity-60 group-hover/msg:opacity-100', onAccent
            ? 'text-black/50 hover:text-black/70'
            : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-200'),
      )}
    >
      {/* Filled when on: the shape stays the same, so the state reads at a
          glance without depending on the icon's colour against the bubble. */}
      <Pin size={12} className={pinned ? 'fill-current' : undefined} />
    </button>
  );
}

function MessageRowInner({ msg, projectName, onOpenFile, onCardAction, pinned, highlighted, onTogglePin, canPin }: Props) {
  const { t, i18n } = useTranslation();
  const isUser = msg.role === 'user';
  const isEmpty = !msg.content && !msg.card && !msg.buttons && !msg.imageUrl && !msg.fileName && !msg.media && !msg.localMedia?.length && !msg.historyAttachments?.length;


  // Formatted here rather than by the memoized parent: the stamp lives on the
  // message itself, so deriving the label in-place keeps every prop identity-
  // stable (a precomputed label on `msg` would defeat Transcript/MessageRow's
  // memo on every clock tick). Both calls are cheap relative to the markdown
  // parse this row already does.
  const timeLabel = formatMessageTime(msg.timestamp, i18n.language, t('chat.time.yesterday', 'Yesterday'));
  const timeTitle = timeLabel ? fullMessageTime(msg.timestamp, i18n.language) ?? undefined : undefined;

  // The row's pin identity: same derivation the rail and the stored pins use,
  // so a jump can find this row by attribute without knowing its DOM position.
  const msgKey = messageKey(msg.role, msg.content);
  const pinnable = canPin && isPinnable(msg);
  // Copy/pin sit in a band of the bubble's bottom-right corner. A short bubble
  // ("继续") is narrower than that band, so the band has to be reserved instead
  // of overlaid — otherwise the buttons land on top of the text. `px`/`pt` stay
  // in the base classes and the bottom padding is one of two mutually
  // exclusive values: `py-3` next to `pb-6` would let CSS order, not intent,
  // pick the winner.
  const showActions = !msg.streaming && !!msg.content && !msg.progressCard;

  return (
    <div
      data-msg-key={msgKey}
      className={cn('flex flex-col gap-1', isUser ? 'items-end' : 'items-start')}
    >
      {(timeLabel || (msg.repeatCount ?? 1) > 1) && (
        <span
          title={timeTitle}
          className={cn(
            'px-1 flex items-center gap-1.5 text-[10px] leading-none select-none tabular-nums',
            'text-gray-400 dark:text-gray-500',
            isUser ? 'mr-11' : 'ml-11',
          )}
        >
          {timeLabel}
          {(msg.repeatCount ?? 1) > 1 && (
            // The same text arrived again from a later turn. Showing the count
            // keeps the fact visible without rendering identical bubbles that
            // read as a delivery bug.
            <span className="rounded bg-gray-100 px-1 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              {t('chat.repeated', '相同内容 ×{{count}}', { count: msg.repeatCount })}
            </span>
          )}
        </span>
      )}
      <div className={cn('flex gap-3 w-full', isUser ? 'justify-end' : 'justify-start')}>
        {!isUser && (
          <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center shrink-0 mt-1">
            <Bot size={16} className="text-accent" />
          </div>
        )}
        <div className={cn(
          'group/msg relative rounded-2xl px-3.5 pt-3 sm:px-5 sm:pt-3.5 text-sm min-w-0 break-words',
          showActions ? 'pb-6' : 'pb-3 sm:pb-3.5',
          isUser
            ? 'max-w-[85%] sm:max-w-[70%] bg-accent text-black rounded-br-md'
            : 'max-w-[85%] bg-white dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700/60 text-gray-900 dark:text-gray-100 rounded-bl-md shadow-sm',
          msg.streaming && 'animate-pulse-subtle',
          // Where a pin jump landed. The offset ring reads on both bubble
          // surfaces (white/dark card and accent), which a plain accent ring
          // would not on a user bubble.
          highlighted && 'ring-2 ring-accent ring-offset-2 ring-offset-white dark:ring-offset-gray-900',
        )}>
          {isEmpty ? (
            <p className="text-xs text-gray-400 dark:text-gray-500 italic">{t('chat.unsupportedMessage', '[Unsupported message]')}</p>
          ) : msg.format === 'card' ? (
            <CardBlock card={msg.card} onAction={onCardAction} />
          ) : msg.format === 'buttons' && msg.buttons ? (
            <ButtonsBlock content={msg.content} buttons={msg.buttons} onAction={onCardAction} />
          ) : msg.media ? (
            <InlineMedia media={msg.media} projectName={projectName} />
          ) : msg.format === 'image' && msg.imageUrl ? (
            <ImageBlock url={msg.imageUrl} />
          ) : msg.format === 'file' && msg.fileName ? (
            <FileBlock name={msg.fileName} size={msg.fileSize} />
          ) : isUser ? (
            <div className="space-y-2">
              {((msg.localMedia?.length ?? 0) > 0 || (msg.historyAttachments?.length ?? 0) > 0) && (
                <div className="flex flex-wrap gap-2">
                  {msg.localMedia?.map((m) =>
                    m.kind === 'image' ? (
                      <ZoomableImage
                        key={m.id}
                        src={m.dataUrl}
                        alt={m.name}
                        caption={m.name}
                        className="max-w-[220px] max-h-[220px] rounded-lg border border-white/20 object-cover"
                      />
                    ) : (
                      <FileBlock key={m.id} name={m.name} size={m.size} />
                    ),
                  )}
                  {msg.historyAttachments?.map((a, idx) =>
                    a.kind === 'image' ? (
                      <HistoryImage key={`ha-${idx}`} project={projectName} att={a} />
                    ) : (
                      <FileBlock key={`ha-${idx}`} name={a.name} size={a.size} />
                    ),
                  )}
                </div>
              )}
              {msg.content && <div className="whitespace-pre-wrap">{msg.content}</div>}
            </div>
          ) : msg.progressCard ? (
            <ProgressCard payload={msg.progressCard} />
          ) : (
            <RenderMarkdown content={msg.content} onOpenFile={onOpenFile} streaming={msg.streaming} project={projectName} />
          )}
          {msg.streaming && !msg.progressCard && (
            <span className="inline-block w-1.5 h-4 bg-accent/60 rounded-sm ml-0.5 animate-pulse" />
          )}
          {/* Action row, in the band reserved at the bubble's bottom-right.
              Assistant rows carry copy + pin; a user row has no copy button
              (its text is what the reader just typed) but does get the pin, so
              both share one container. */}
          {showActions && (
            <div className="absolute bottom-0.5 right-2 flex items-center gap-0.5">
              {!isUser && <MsgCopyButton text={msg.content} stripFooter />}
              {pinnable && (
                <MsgPinButton
                  pinned={pinned}
                  onAccent={isUser}
                  onToggle={() => onTogglePin(msg)}
                />
              )}
            </div>
          )}
        </div>
        {isUser && (
          <div className="w-8 h-8 rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center shrink-0 mt-1">
            <User size={16} className="text-gray-500" />
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MessageRowInner);
