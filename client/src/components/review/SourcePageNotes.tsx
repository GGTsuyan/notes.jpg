import type { Page, StudyWarning } from '@notes-jpg/shared';
import { TriangleAlert } from 'lucide-react';
import { CONFIDENCE_LABEL, warningAdvice } from '../../lib/sourcePages';
import { MathText } from '../MathText';
import { ICON_STROKE } from '../ui';

const CONFIDENCE_HINT: Record<Page['confidence'], string> = {
  high: 'Still worth a quick look at names, numbers and formulas.',
  medium: 'Some parts may be misread. Compare them with the original.',
  low: 'Much of this page may be misread. Compare it line by line with the original.',
};

/** How well a page was read, its unclear parts and the warnings that name it. */
export function SourcePageNotes({ page, warnings }: { page: Page; warnings: StudyWarning[] }) {
  return (
    <div className="space-y-3">
      <p className="text-small">
        <span className={page.confidence === 'high' ? 'text-ink-subtle' : 'font-medium text-warn'}>
          {CONFIDENCE_LABEL[page.confidence]}
        </span>
        <span className="text-ink-subtle"> — {CONFIDENCE_HINT[page.confidence]}</span>
      </p>
      {page.unclearSegments.length > 0 ? (
        <div className="text-small text-ink-muted">
          <p className="text-ink-subtle">Couldn’t be read for sure:</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {page.unclearSegments.map((segment, i) => (
              <li key={`${i}-${segment}`} className="rounded-sm bg-sunken px-2 py-0.5 text-ink">
                <MathText text={segment} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {warnings.length > 0 ? (
        <ul className="space-y-2" aria-label="Warnings for this page">
          {warnings.map((w, i) => {
            const { title, advice } = warningAdvice(w.code);
            return (
              <li key={`${i}-${w.message}`} className="notice notice-warn items-start">
                <TriangleAlert
                  size={16}
                  strokeWidth={ICON_STROKE}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-warn"
                />
                <div className="min-w-0">
                  <p className="font-medium text-ink">{title}</p>
                  <p className="mt-0.5 break-words">
                    <MathText text={w.message} />
                  </p>
                  <p className="mt-0.5 text-ink-subtle">{advice}</p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
