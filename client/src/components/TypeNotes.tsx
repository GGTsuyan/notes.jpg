import { LIMITS } from '@notes-jpg/shared';
import { useEffect, useId, useRef, useState } from 'react';
import type { UploadItem } from '../lib/files';
import type { ProcessingError } from '../state/reducer';
import { ErrorList } from './ErrorList';
import { PageZoom } from './PageZoom';
import { Thumbnail } from './Thumbnail';
import { ghostButton, primaryButton } from './ui';

interface TypeNotesProps {
  items: readonly UploadItem[];
  /** The typed text by item id. Kept by the caller, so going back and returning loses nothing. */
  texts: Readonly<Record<string, string>>;
  onText: (id: string, text: string) => void;
  onPageCount: (id: string, pageCount: number) => void;
  busy: boolean;
  error: ProcessingError | null;
  onBack: () => void;
  onSubmit: () => void;
}

const pagesOf = (item: UploadItem) => (item.kind === 'pdf' ? (item.pageCount ?? 1) : 1);

/** Last resort when no reader could read the pages (D99): the student types what each one says. */
export function TypeNotes({
  items,
  texts,
  onText,
  onPageCount,
  busy,
  error,
  onBack,
  onSubmit,
}: TypeNotesProps) {
  const baseId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const zoomTrigger = useRef<HTMLButtonElement | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const hasText = items.some((item) => (texts[item.id] ?? '').trim() !== '');

  useEffect(() => {
    window.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const firstPages = items.map((_, i) => 1 + items.slice(0, i).reduce((n, f) => n + pagesOf(f), 0));

  return (
    <section className="mx-auto w-full max-w-4xl pt-4 pb-32 sm:pt-8">
      <h1 ref={headingRef} tabIndex={-1} className="text-title font-semibold outline-none">
        Type your notes
      </h1>
      <p className="mt-2 max-w-prose text-ui text-ink-muted">
        We’ll make your study set from this text. Your pages stay with it.
      </p>
      <p className="mt-1 max-w-prose text-small text-ink-subtle">
        Put each term on its own line, like “Biome: a large region”. You can leave a page empty.
      </p>

      <ol aria-label="Pages to type" className="mt-6 divide-y divide-line border-t border-line">
        {items.map((item, i) => {
          const first = firstPages[i]!;
          const count = pagesOf(item);
          const label = count > 1 ? `Pages ${first}–${first + count - 1}` : `Page ${first}`;
          const fieldId = `${baseId}-${i}`;
          return (
            <li
              key={item.id}
              className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-4 gap-y-3 py-6 sm:grid-cols-[11rem_minmax(0,1fr)] sm:grid-rows-[auto_1fr] sm:gap-x-6"
            >
              <button
                type="button"
                aria-label={`View ${item.file.name} larger`}
                title="View larger"
                className="aspect-[3/4] overflow-hidden rounded-md border border-line bg-surface hover:border-line-strong sm:row-span-2 sm:self-start"
                onClick={(e) => {
                  zoomTrigger.current = e.currentTarget;
                  setZoom(i);
                }}
              >
                <Thumbnail item={item} alt="" onPageCount={onPageCount} />
              </button>
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <label htmlFor={fieldId} className="shrink-0 text-ui font-medium text-ink">
                  {label}
                </label>
                <span className="truncate font-mono text-micro text-ink-subtle">
                  {item.file.name}
                </span>
              </div>
              <textarea
                id={fieldId}
                value={texts[item.id] ?? ''}
                maxLength={LIMITS.extractedText}
                disabled={busy}
                placeholder="Type or paste what this page says"
                className="col-span-2 block min-h-40 w-full resize-y rounded-md border border-line-strong bg-surface px-3.5 py-3 text-body text-ink placeholder:text-ink-subtle focus-visible:border-ink sm:col-span-1 sm:min-h-46"
                onChange={(e) => onText(item.id, e.target.value)}
              />
            </li>
          );
        })}
      </ol>
      <ErrorList errors={error ? [error.message] : []} className="mt-2" />

      <div className="action-bar">
        <div className="action-bar-inner max-w-4xl flex-nowrap!">
          <div>
            <button
              type="button"
              className={`${ghostButton} -ml-3 px-3!`}
              disabled={busy}
              onClick={onBack}
            >
              Back to pages
            </button>
          </div>
          <button
            type="button"
            className={primaryButton}
            disabled={busy || !hasText}
            onClick={onSubmit}
          >
            {busy ? 'Making…' : 'Make study set'}
          </button>
        </div>
      </div>

      {zoom !== null ? (
        <PageZoom
          items={items}
          index={zoom}
          onIndex={setZoom}
          onClose={() => {
            setZoom(null);
            zoomTrigger.current?.focus();
          }}
        />
      ) : null}
    </section>
  );
}
