import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, X, ZoomIn } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ZoomableImageProps {
  src: string;
  alt?: string;
  /** Classes for the <img> itself, so callers keep their existing sizing. */
  className?: string;
  /** Classes for the clickable wrapper (e.g. block mx-auto inside a column). */
  wrapperClassName?: string;
  /** Optional caption shown under the enlarged image. */
  caption?: string;
}

/**
 * ZoomableImage renders a thumbnail that opens full-screen on click.
 *
 * A chat is mostly screenshots at thumbnail size: an agent's chart, a pasted
 * error dialog, a UI capture in a history attachment. Without a way to enlarge
 * them the only option is to open the file preview, find the same image again
 * and hope it is the right one — so every image surface in the app (markdown
 * images, history attachments, uploaded media, file preview, the public share
 * viewer) goes through this one component.
 *
 * Deliberately free of i18n and store dependencies: the public share viewer is
 * a separate bundle that must not pull in the admin app.
 */
export function ZoomableImage({
  src, alt = '', className, wrapperClassName, caption,
}: ZoomableImageProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const thumbRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // Modal semantics are only true if keyboard users actually land inside the
    // overlay: without moving focus, Tab keeps walking the page behind it.
    closeRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      // Two focusable controls, so the loop is short — but leaving it open
      // would let Tab escape to the transcript behind the overlay.
      const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled])',
      );
      if (!focusables || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    // The overlay is modal: letting the page scroll behind it makes the wheel
    // (and, on touch, the pinch) fight the viewer.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      // Returning focus to the thumbnail is what makes this usable without a
      // mouse: the reader ends up where they were, not at the top of the page.
      const target = previouslyFocused?.isConnected ? previouslyFocused : thumbRef.current;
      target?.focus?.();
    };
  }, [open]);

  return (
    <>
      <button
        ref={thumbRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Zoom in"
        title="Zoom in"
        className={cn(
          'group relative inline-block cursor-zoom-in rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
          wrapperClassName,
        )}
      >
        <img src={src} alt={alt} className={className} />
        {/* The affordance has to be visible without hovering somewhere else:
            a static thumbnail looks like plain content, so the hint appears on
            hover/focus only. */}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg text-white opacity-0 transition-opacity duration-150 group-hover:bg-black/25 group-hover:opacity-100 group-focus-visible:bg-black/25 group-focus-visible:opacity-100">
          <ZoomIn size={18} />
        </span>
      </button>

      {open && createPortal(
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={alt || 'Image preview'}
          onClick={close}
          className="fixed inset-0 z-[10000] flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-sm focus:outline-none"
        >
          <div className="absolute right-3 top-3 flex items-center gap-2">
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label="Open original"
              title="Open original"
              className="rounded-lg bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
            >
              <ExternalLink size={16} />
            </a>
            <button
              ref={closeRef}
              type="button"
              onClick={(e) => { e.stopPropagation(); close(); }}
              aria-label="Close"
              title="Close"
              className="rounded-lg bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
            >
              <X size={16} />
            </button>
          </div>

          {/* Clicking the image itself must not dismiss the viewer: the usual
              reason to click it is to look closer, not to leave. */}
          <img
            src={src}
            alt={alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
          />
          {caption && (
            <div className="mt-3 max-w-[92vw] truncate text-xs text-white/70">{caption}</div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
