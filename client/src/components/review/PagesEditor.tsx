import { LIMITS, type Page } from '@notes-jpg/shared';
import { useEditor } from './editorContext';
import { EmptyNote, TextField } from './fields';

const CONFIDENCE_LABEL: Record<Page['confidence'], string> = {
  high: 'Read clearly',
  medium: 'Partly unclear',
  low: 'Hard to read',
};

/** The text read from each page — source material for the study site's notes view. */
export function PagesEditor({ pages }: { pages: Page[] }) {
  const { edit } = useEditor();
  if (pages.length === 0) return <EmptyNote>No pages.</EmptyNote>;

  return (
    <div>
      <p className="pt-2 text-[14px] text-ink-muted">
        The text read from each page. Fix anything that was misread; parts marked{' '}
        <span className="font-medium text-ink">[unclear]</span> couldn’t be read.
      </p>
      <ol className="mt-2 divide-y divide-line">
        {pages.map((page, i) => (
          <li key={page.id} aria-label={`Page ${i + 1}`} className="py-4">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px]">
              <span className="font-medium text-ink">Page {i + 1}</span>
              <span className="min-w-0 break-all text-ink-subtle">{page.sourceName}</span>
              <span
                className={`ml-auto ${page.confidence === 'high' ? 'text-ink-subtle' : 'text-[#a16207]'}`}
              >
                {CONFIDENCE_LABEL[page.confidence]}
              </span>
            </div>
            {page.unclearSegments.length > 0 ? (
              <p className="mt-2 text-[13px] text-ink-muted">
                <span className="text-ink-subtle">Unclear: </span>
                {page.unclearSegments.join(' · ')}
              </p>
            ) : null}
            <TextField
              id={`edit-page-${page.id}-text`}
              label={`Text of page ${i + 1}`}
              hideLabel
              multiline
              placeholder="No text was read from this page."
              value={page.extractedText}
              maxLength={LIMITS.extractedText}
              onChange={(text) => edit({ type: 'setPageText', pageId: page.id, text })}
              inputClassName="text-[14px] leading-relaxed whitespace-pre-wrap"
              className="mt-3"
            />
          </li>
        ))}
      </ol>
    </div>
  );
}
