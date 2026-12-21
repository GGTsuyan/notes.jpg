import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { MathText } from '../MathText';
import { ICON_STROKE, textLink } from '../ui';

/** Page frame shared by the flashcard and quiz sessions: back link, title, notes title. */
export function StudyLayout({
  title,
  notesTitle,
  aside,
  children,
}: {
  title: string;
  notesTitle: string;
  /** Controls next to the title (e.g. the shuffle toggle). */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mx-auto w-full max-w-2xl pt-2 pb-24 sm:pt-6">
      <Link to="/study" className={`${textLink} -ml-0.5`}>
        <ArrowLeft size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        Back to study
      </Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-title font-semibold">{title}</h1>
          <p className="meta mt-1 break-words">
            <MathText text={notesTitle} />
          </p>
        </div>
        {aside}
      </div>
      <div className="mt-6">{children}</div>
    </section>
  );
}

/** "Card 3 of 12" style counter with a thin bar. The bar is decorative: the text says it all. */
export function SessionProgress({
  label,
  current,
  total,
  extra,
}: {
  /** e.g. "Card" or "Question". */
  label: string;
  /** 1-based position. */
  current: number;
  total: number;
  extra?: ReactNode;
}) {
  const fraction = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4 text-small text-ink-muted">
        <p>
          {label} <span className="font-mono">{current}</span> of{' '}
          <span className="font-mono">{total}</span>
        </p>
        {extra}
      </div>
      {/* SVG attributes instead of an inline style: the CSP allows no style attributes. */}
      <svg
        aria-hidden="true"
        className="mt-2 block h-0.5 w-full overflow-hidden rounded-full bg-line"
        viewBox="0 0 100 1"
        preserveAspectRatio="none"
      >
        <rect width={fraction * 100} height="1" className="fill-ink" />
      </svg>
    </div>
  );
}

/** A labelled count in a completion summary. */
export function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="min-w-0">
      <dt className="label">{label}</dt>
      <dd className="mt-1 font-mono text-heading text-ink">{value}</dd>
    </div>
  );
}

/** "Only this topic" line on a session filtered by `?topic=`, with a way back to everything. */
export function TopicFilterNote({
  title,
  what,
  onClear,
}: {
  title: string;
  /** e.g. "cards" or "questions". */
  what: string;
  onClear: () => void;
}) {
  return (
    <p className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-small text-ink-muted">
      <span className="min-w-0 break-words">
        Only {what} from{' '}
        <span className="font-medium text-ink">
          <MathText text={title} />
        </span>
      </span>
      <button type="button" className="link underline" onClick={onClear}>
        Show all {what}
      </button>
    </p>
  );
}
