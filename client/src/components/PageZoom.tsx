import { ArrowLeft, ArrowRight, LoaderCircle, RotateCw, X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { formatBytes, type UploadItem } from '../lib/files';
import { Thumbnail } from './Thumbnail';
import { ICON_STROKE, iconButton } from './ui';

interface PageZoomProps {
  items: readonly UploadItem[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Turns the shown photo 90° clockwise (no button for PDFs). */
  onRotate?: (id: string) => void;
  /** Pages being rotated right now. */
  rotatingIds?: ReadonlySet<string>;
}

/**
 * Larger view of one page (Preview). A modal dialog: focus moves to Close, Tab stays inside,
 * Esc / Close / the backdrop close it, ← → step through pages. The caller returns focus to the
 * tile that opened it.
 */
export function PageZoom({ items, index, onIndex, onClose, onRotate, rotatingIds }: PageZoomProps) {
  const item = items[index];
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const total = items.length;

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  if (!item) return null;
  const name = item.file.name;
  const rotating = rotatingIds?.has(item.id) ?? false;
  const rotatingAny = (rotatingIds?.size ?? 0) > 0;
  const meta =
    item.kind === 'pdf'
      ? item.pageCount === undefined
        ? `PDF · ${formatBytes(item.file.size)} · first page shown`
        : `PDF · ${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'} · first page shown`
      : formatBytes(item.file.size);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      onIndex(index - 1);
    } else if (e.key === 'ArrowRight' && index < total - 1) {
      e.preventDefault();
      onIndex(index + 1);
    } else if (e.key === 'Tab') {
      // Keep focus inside the dialog.
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [],
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-ink/60 p-3 sm:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="rise flex max-h-full w-full max-w-3xl flex-col rounded-lg border border-line bg-paper shadow-float"
      >
        <div className="flex items-center gap-3 border-b border-line py-2 pr-2 pl-4">
          <div className="min-w-0 flex-1">
            <p id={titleId} className="truncate text-ui font-medium text-ink" title={name}>
              <span className="mr-1.5 font-mono text-small text-ink-subtle tabular-nums">
                {index + 1}/{total}
              </span>
              {name}
            </p>
            <p className="font-mono text-micro text-ink-subtle">{meta}</p>
          </div>
          {onRotate && item.kind === 'image' ? (
            <button
              type="button"
              className={iconButton}
              onClick={() => onRotate(item.id)}
              disabled={rotatingAny}
              aria-label="Rotate page clockwise"
              title="Rotate clockwise"
            >
              {rotating ? (
                <LoaderCircle
                  size={16}
                  strokeWidth={ICON_STROKE}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <RotateCw size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            className={iconButton}
            onClick={() => onIndex(index - 1)}
            disabled={index === 0}
            aria-label="Previous page"
            title="Previous page"
          >
            <ArrowLeft size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={iconButton}
            onClick={() => onIndex(index + 1)}
            disabled={index === total - 1}
            aria-label="Next page"
            title="Next page"
          >
            <ArrowRight size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
          <button
            ref={closeRef}
            type="button"
            className={iconButton}
            onClick={onClose}
            aria-label="Close larger view"
            title="Close (Esc)"
          >
            <X size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-surface p-2 sm:p-4">
          <div className="h-[70dvh] w-full">
            <Thumbnail key={item.id} item={item} alt={`Larger view of ${name}`} pdfWidth={960} />
          </div>
        </div>
      </div>
    </div>
  );
}
