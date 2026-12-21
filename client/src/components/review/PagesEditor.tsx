import { LIMITS, type Page, type StudyWarning } from '@notes-jpg/shared';
import { ChevronLeft, ChevronRight, List, PanelsTopLeft } from 'lucide-react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { UploadItem } from '../../lib/files';
import {
  CONFIDENCE_LABEL,
  CONFIDENCE_MARK,
  matchOriginals,
  pageWarnings,
} from '../../lib/sourcePages';
import { SessionContext } from '../../state/context';
import { ICON_STROKE, smallSecondaryButton } from '../ui';
import { useEditor } from './editorContext';
import { EmptyNote, TextField } from './fields';
import { SourcePageNotes } from './SourcePageNotes';
import { SourceViewer } from './SourceViewer';

export interface PagesEditorProps {
  pages: Page[];
  /** Defaults to the session's study data warnings. */
  warnings?: StudyWarning[];
  /** Defaults to the session's uploads (`state.files`). */
  files?: readonly UploadItem[];
  /** Defaults to the session's kept originals (`state.keptOriginals`). */
  keptOriginals?: readonly UploadItem[];
}

type View = 'page' | 'list';
const NONE: readonly never[] = [];
const toolButton = `${smallSecondaryButton} pointer-coarse:h-11`;

/** Arrow keys switch pages unless the key belongs to something else on the page. */
function ownsArrowKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.closest(
      'input, textarea, select, [role="tab"], [role="tablist"], [role="radio"], [role="slider"], [role="listbox"], [role="menu"], [data-pan]',
    ) !== null
  );
}

/** The text read from each page — source material for the study site's notes view. */
export function PagesEditor({ pages, ...overrides }: PagesEditorProps) {
  const session = useContext(SessionContext);
  const warnings = overrides.warnings ?? session?.state.studyData?.warnings ?? NONE;
  const files = overrides.files ?? session?.state.files ?? NONE;
  const kept = overrides.keptOriginals ?? session?.state.keptOriginals ?? NONE;
  const matches = useMemo(() => matchOriginals(pages, files, kept), [pages, files, kept]);
  const anyOriginal = matches.some((m) => m !== null);

  // Until the student chooses, check page by page when there's an original to check against.
  const [chosenView, setChosenView] = useState<View | null>(null);
  const view: View = chosenView ?? (anyOriginal ? 'page' : 'list');

  if (pages.length === 0) return <EmptyNote>No pages.</EmptyNote>;

  const toggle = (
    <button
      type="button"
      className={toolButton}
      onClick={() => setChosenView(view === 'page' ? 'list' : 'page')}
    >
      {view === 'page' ? (
        <List size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
      ) : (
        <PanelsTopLeft size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
      )}
      {view === 'page' ? 'Show all pages' : 'Check page by page'}
    </button>
  );

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 pt-2">
        <p className="min-w-0 flex-1 basis-64 text-ui text-ink-muted">
          The text read from each page. Fix anything that was misread; parts marked{' '}
          <span className="font-medium text-ink">[unclear]</span> couldn’t be read.
        </p>
        {toggle}
      </div>
      {view === 'page' ? (
        <PageByPage pages={pages} matches={matches} warnings={warnings} />
      ) : (
        <AllPages pages={pages} />
      )}
      <p className="meta mt-6 border-t border-line pt-4">
        Your corrections stay in this study guide and go into every export. Adding pages later reads
        only the new pages — it never rereads or overwrites text you’ve corrected here.
      </p>
    </div>
  );
}

function PageText({ page, index }: { page: Page; index: number }) {
  const { edit } = useEditor();
  return (
    <TextField
      id={`edit-page-${page.id}-text`}
      label={`Text of page ${index + 1}`}
      hideLabel
      multiline
      placeholder="No text was read from this page."
      value={page.extractedText}
      maxLength={LIMITS.extractedText}
      onChange={(text) => edit({ type: 'setPageText', pageId: page.id, text })}
      inputClassName="text-ui leading-relaxed whitespace-pre-wrap"
      className="mt-3"
    />
  );
}

/** Every page in one list (the original editor). */
function AllPages({ pages }: { pages: Page[] }) {
  return (
    <ol className="mt-2 divide-y divide-line">
      {pages.map((page, i) => (
        <li key={page.id} aria-label={`Page ${i + 1}`} className="py-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-small">
            <span className="font-medium text-ink">Page {i + 1}</span>
            <span className="min-w-0 font-mono break-all text-ink-subtle">{page.sourceName}</span>
            <span
              className={`ml-auto ${page.confidence === 'high' ? 'text-ink-subtle' : 'text-warn'}`}
            >
              {CONFIDENCE_LABEL[page.confidence]}
            </span>
          </div>
          {page.unclearSegments.length > 0 ? (
            <p className="mt-2 text-small text-ink-muted">
              <span className="text-ink-subtle">Unclear: </span>
              {page.unclearSegments.join(' · ')}
            </p>
          ) : null}
          <PageText page={page} index={i} />
        </li>
      ))}
    </ol>
  );
}

interface PageByPageProps {
  pages: Page[];
  matches: ReturnType<typeof matchOriginals>;
  warnings: readonly StudyWarning[];
}

/** One page at a time: the original next to its editable text. */
function PageByPage({ pages, matches, warnings }: PageByPageProps) {
  const [chosen, setChosen] = useState(0);
  const [pane, setPane] = useState<'photo' | 'text'>('text');
  // A search result or "Show" asked for a page's text field: open that page (render-time adjust).
  const { focusTarget } = useEditor();
  const [seenTarget, setSeenTarget] = useState<string | null>(null);
  if (focusTarget !== seenTarget) {
    setSeenTarget(focusTarget);
    const wanted = pages.findIndex((p) => focusTarget === `edit-page-${p.id}-text`);
    if (wanted >= 0) {
      setChosen(wanted);
      setPane('text');
    }
  }
  const index = Math.min(chosen, pages.length - 1);
  const page = pages[index]!;
  const count = pages.length;
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const goTo = (to: number) => setChosen(Math.max(0, Math.min(count - 1, to)));
  const step = (delta: -1 | 1) => {
    const to = Math.max(0, Math.min(count - 1, index + delta));
    goTo(to);
    // At either end the pressed button turns off: keep focus on the other one.
    const active = document.activeElement;
    if (to === 0 && active === prevRef.current) nextRef.current?.focus();
    if (to === count - 1 && active === nextRef.current) prevRef.current?.focus();
  };

  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (ownsArrowKeys(e.target)) return;
      e.preventDefault();
      stepRef.current(e.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const pageWarningsList = pageWarnings({ warnings }, page.id);
  const label = `page ${index + 1}`;
  const paneButton = (value: 'photo' | 'text', text: string) => (
    <button
      type="button"
      aria-pressed={pane === value}
      onClick={() => setPane(value)}
      className="btn btn-sm flex-1 border border-line-strong aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper pointer-coarse:h-11"
    >
      {text}
    </button>
  );

  return (
    <section aria-label="Check page by page" className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={prevRef}
          type="button"
          className={toolButton}
          onClick={() => step(-1)}
          disabled={index === 0}
          aria-label="Previous page"
        >
          <ChevronLeft size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Prev
        </button>
        <p className="min-w-0 px-1 text-small font-medium text-ink" aria-live="polite">
          Page {index + 1} of {count}
        </p>
        <button
          ref={nextRef}
          type="button"
          className={toolButton}
          onClick={() => step(1)}
          disabled={index === count - 1}
          aria-label="Next page"
        >
          Next
          <ChevronRight size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <label htmlFor="pages-jump" className="sr-only">
          Go to page
        </label>
        <select
          id="pages-jump"
          className="select ml-auto max-w-56"
          value={index}
          onChange={(e) => goTo(Number(e.target.value))}
        >
          {pages.map((p, i) => (
            <option key={p.id} value={i}>
              {`Page ${i + 1}${CONFIDENCE_MARK[p.confidence]}`}
            </option>
          ))}
        </select>
      </div>
      <p className="mt-2 min-w-0 font-mono text-small break-all text-ink-subtle">
        {page.sourceName}
      </p>

      <div className="mt-3 flex gap-2 lg:hidden" role="group" aria-label="Show">
        {paneButton('photo', 'Photo')}
        {paneButton('text', 'Text')}
      </div>

      <div className="mt-3 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
        <div className={`lg:sticky lg:top-6 lg:block ${pane === 'photo' ? '' : 'hidden'}`}>
          <SourceViewer
            match={matches[index] ?? null}
            next={matches[index + 1] ?? null}
            pageLabel={label}
          />
        </div>
        <div className={`min-w-0 lg:block ${pane === 'text' ? '' : 'hidden'}`}>
          <SourcePageNotes page={page} warnings={pageWarningsList} />
          <PageText key={page.id} page={page} index={index} />
        </div>
      </div>
    </section>
  );
}
