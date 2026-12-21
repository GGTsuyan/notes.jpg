import { mathToPlainText } from '@notes-jpg/shared';
import { ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MathText } from '../MathText';
import { ICON_STROKE } from '../ui';
import { useEditor } from './editorContext';

interface ItemCardProps {
  /** Id of the item; field ids contain `-<itemId>-`, which is how focus requests find this card. */
  itemId: string;
  /** Accessible name of the list item, e.g. "Flashcard 2". */
  label: string;
  number: number;
  title: string;
  preview?: string;
  meta?: string;
  /** The item has an empty required field. */
  flagged?: boolean;
  /** The existing editing UI, shown when the card is open. */
  children: ReactNode;
}

/**
 * One item in a grid of small cards. Closed: number, title, a few lines of preview. Open: the card
 * spans the whole row and shows the full editor. A focus request for any of its fields (a new item,
 * "Show" on an empty field, a link from the export page) opens it.
 */
export function ItemCard({
  itemId,
  label,
  number,
  title,
  preview,
  meta,
  flagged = false,
  children,
}: ItemCardProps) {
  const { focusTarget, focusField, revealIssues } = useEditor();
  const [open, setOpen] = useState(false);
  const [seenTarget, setSeenTarget] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const refocused = useRef<string | null>(null);
  const owns = focusTarget !== null && focusTarget.includes(`-${itemId}-`);

  // Opening in response to a request is derived during render (not in an effect).
  if (owns && focusTarget !== seenTarget) {
    setSeenTarget(focusTarget);
    setOpen(true);
  }
  if (revealIssues && flagged && !revealed) {
    setRevealed(true);
    setOpen(true);
  }

  useEffect(() => {
    if (owns && open && refocused.current !== focusTarget) {
      // The fields only exist now that the card is open: ask again so the page focuses them.
      refocused.current = focusTarget;
      focusField(focusTarget);
    }
  }, [owns, open, focusTarget, focusField]);

  const shownTitle = title.trim() || 'Untitled';

  if (open) {
    return (
      <li aria-label={label} className="rise panel col-span-full border-line-strong p-4 sm:p-5">
        <div className="-mt-2 -mr-2 mb-1 flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={`Close ${label}`}
            className="btn btn-ghost btn-sm"
          >
            <ChevronUp size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            Done
          </button>
        </div>
        {children}
      </li>
    );
  }

  return (
    <li aria-label={label} className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${label}: ${mathToPlainText(shownTitle)}`}
        className="flex h-full min-h-28 w-full flex-col rounded-lg border border-line bg-surface p-3.5 text-left transition-colors duration-150 hover:border-line-strong hover:bg-sunken"
      >
        <span className="flex items-center gap-1.5 font-mono text-micro text-ink-subtle tabular-nums">
          {String(number).padStart(2, '0')}
          {flagged ? (
            <>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
              <span className="sr-only">(has empty fields)</span>
            </>
          ) : null}
        </span>
        <span className="mt-1.5 line-clamp-2 text-ui leading-snug font-medium text-ink">
          <MathText text={shownTitle} />
        </span>
        {preview ? (
          <span className="mt-1 line-clamp-3 text-small leading-snug text-ink-muted">
            <MathText text={preview} />
          </span>
        ) : null}
        {meta ? (
          <span className="mt-auto pt-2 font-mono text-micro text-ink-subtle">{meta}</span>
        ) : null}
      </button>
    </li>
  );
}

export const cardGrid = 'grid grid-cols-2 gap-3 lg:grid-cols-3';
