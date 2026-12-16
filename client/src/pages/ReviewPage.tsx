import { LIMITS, type MergeReport } from '@notes-jpg/shared';
import { Plus, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { DefinitionsEditor } from '../components/review/DefinitionsEditor';
import { EditorContext, type EditorApi } from '../components/review/editorContext';
import { TextField } from '../components/review/fields';
import { FlashcardsEditor } from '../components/review/FlashcardsEditor';
import { MindMapEditor } from '../components/review/MindMapEditor';
import { PagesEditor } from '../components/review/PagesEditor';
import { QuizEditor } from '../components/review/QuizEditor';
import { SectionTabs, type TabDef } from '../components/review/SectionTabs';
import { TopicsEditor } from '../components/review/TopicsEditor';
import { UndoToast } from '../components/review/UndoToast';
import { ICON_STROKE, iconButton, primaryButton, textLink } from '../components/ui';
import { fieldId, findIssues, isReviewSection, type ReviewSection } from '../lib/issues';
import { describeMerge } from '../lib/mergeSummary';
import type { OpenOutcome } from '../state/context';
import { useSession } from '../state/context';

export function ReviewPage() {
  const { state, editStudy, newId, canUndo, undoRemoval, dismissUndo } = useSession();
  const data = state.studyData;
  const [params] = useSearchParams();
  const location = useLocation();
  const arrival = (location.state ?? null) as {
    opened?: OpenOutcome & { filename: string };
    added?: MergeReport;
  } | null;
  const [notice, setNotice] = useState<string[] | null>(() => {
    if (arrival?.added) return describeMerge(arrival.added);
    const o = arrival?.opened;
    if (!o) return null;
    const lines = [`Opened ${o.filename}. Nothing was sent to the AI.`];
    if (o.originals > 0) {
      lines.push(
        `${o.originals} original ${o.originals === 1 ? 'page was' : 'pages were'} restored and will be included in your next export.`,
      );
    }
    if (o.originalsOmitted > 0) {
      lines.push(
        `${o.originalsOmitted} original ${o.originalsOmitted === 1 ? 'page was' : 'pages were'} too large to restore.`,
      );
    }
    if (o.notice) lines.push(o.notice);
    return lines;
  });
  const requestedFocus = params.get('focus');
  const requestedSection = params.get('section');
  const [section, setSection] = useState<ReviewSection>(
    isReviewSection(requestedSection) ? requestedSection : 'summary',
  );
  // Arriving from the export page's issue list reveals every empty field at once.
  const [revealIssues, setRevealIssues] = useState(requestedFocus !== null);
  const [announcement, setAnnouncement] = useState('');
  const idPrefix = useId();

  // Focus requests are applied after the next render (the target may not exist yet).
  const focusRef = useRef<string | null>(requestedFocus);
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const id = focusRef.current;
    if (!id) return;
    const el = document.getElementById(id);
    if (el) {
      focusRef.current = null;
      el.focus();
      el.scrollIntoView?.({ block: 'center' });
    }
  }, [focusTick, data, section]);

  const [focusTarget, setFocusTarget] = useState<string | null>(requestedFocus);
  const focusField = useCallback((id: string) => {
    focusRef.current = id;
    setFocusTarget(id);
    setFocusTick((t) => t + 1);
  }, []);

  const announce = useCallback((message: string) => setAnnouncement(message), []);

  const editor = useMemo<EditorApi>(
    () => ({ edit: editStudy, newId, announce, focusField, revealIssues, focusTarget }),
    [editStudy, newId, announce, focusField, revealIssues, focusTarget],
  );

  const issues = useMemo(() => (data ? findIssues(data) : []), [data]);

  if (!data) return <Navigate to="/" replace />;

  const flagged = new Set(issues.map((i) => i.section));
  const tabs: TabDef<ReviewSection>[] = [
    { id: 'summary', label: 'Summary', count: data.topics.length },
    { id: 'definitions', label: 'Definitions', count: data.definitions.length },
    { id: 'flashcards', label: 'Flashcards', count: data.flashcards.length },
    { id: 'quiz', label: 'Quiz', count: data.quiz.length },
    { id: 'mindmap', label: 'Mind map' },
    { id: 'pages', label: 'Pages', count: data.pages.length },
  ].map((tab) => ({
    ...tab,
    flagged: flagged.has(tab.id as ReviewSection),
  })) as TabDef<ReviewSection>[];

  const meta = [
    `${data.pages.length} ${data.pages.length === 1 ? 'page' : 'pages'}`,
    data.language.length > 0 ? data.language.join(', ') : undefined,
    state.origin ? `opened from ${state.origin.filename}` : undefined,
  ].filter(Boolean);

  const showFirstIssue = () => {
    const first = issues[0];
    if (!first) return;
    setRevealIssues(true);
    if (first.section) setSection(first.section);
    focusField(first.fieldId);
  };

  return (
    <EditorContext.Provider value={editor}>
      <section className="mx-auto w-full max-w-3xl pt-1 pb-24 sm:pt-4">
        <TextField
          id={fieldId.title()}
          label="Document title"
          hideLabel
          placeholder="Untitled notes"
          errorName="The title"
          value={data.title}
          maxLength={LIMITS.title}
          required
          onChange={(title) => editStudy({ type: 'setTitle', title })}
          variant="quiet"
          inputClassName="text-xl font-semibold tracking-tight sm:text-2xl"
        />
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] text-ink-subtle">
          <TextField
            id={`${idPrefix}-subject`}
            label="Subject"
            hideLabel
            placeholder="Add a subject"
            value={data.subject ?? ''}
            maxLength={LIMITS.shortText}
            onChange={(subject) => editStudy({ type: 'setSubject', subject })}
            inputClassName="text-[13px] text-ink-muted py-0.5"
            className="w-36"
          />
          {meta.length > 0 ? <span className="break-all">· {meta.join(' · ')}</span> : null}
          <Link to="/add-pages" className={`${textLink} text-[13px] sm:ml-auto`}>
            <Plus size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            Add pages
          </Link>
        </div>

        {notice ? (
          <div
            role="status"
            data-testid="review-notice"
            className="mt-3 flex gap-3 border-l-2 border-line py-0.5 pl-3 text-[13px] text-ink-muted"
          >
            <ul className="min-w-0 flex-1 space-y-0.5 pt-1.5">
              {notice.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <button
              type="button"
              className={`${iconButton} size-8 shrink-0`}
              aria-label="Dismiss message"
              title="Dismiss"
              onClick={() => setNotice(null)}
            >
              <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {data.warnings.length > 0 ? (
          <div className="mt-3 flex gap-3 border-l-2 border-[#d6b98c] py-0.5 pl-3 text-[13px] text-ink-muted">
            <TriangleAlert
              size={16}
              strokeWidth={ICON_STROKE}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[#a16207]"
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">Some parts may need a check</p>
              <ul className="mt-1 space-y-0.5">
                {data.warnings.map((w, i) => (
                  <li key={`${i}-${w.message}`} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 pt-1.5">{w.message}</span>
                    <button
                      type="button"
                      className={`${iconButton} size-8 shrink-0`}
                      aria-label={`Dismiss warning: ${w.message}`}
                      title="Dismiss"
                      onClick={() => editStudy({ type: 'dismissWarning', index: i })}
                    >
                      <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        <div className="mt-4">
          <SectionTabs tabs={tabs} active={section} onChange={setSection} idPrefix={idPrefix} />
          <div
            role="tabpanel"
            id={`${idPrefix}-panel-${section}`}
            aria-labelledby={`${idPrefix}-tab-${section}`}
            className="mt-2"
          >
            {section === 'summary' ? <TopicsEditor topics={data.topics} /> : null}
            {section === 'definitions' ? (
              <DefinitionsEditor definitions={data.definitions} topics={data.topics} />
            ) : null}
            {section === 'flashcards' ? (
              <FlashcardsEditor flashcards={data.flashcards} topics={data.topics} />
            ) : null}
            {section === 'quiz' ? <QuizEditor quiz={data.quiz} topics={data.topics} /> : null}
            {section === 'mindmap' ? <MindMapEditor root={data.mindMap} /> : null}
            {section === 'pages' ? <PagesEditor pages={data.pages} /> : null}
          </div>
        </div>

        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-5 py-2.5 sm:px-8">
            {issues.length > 0 ? (
              <p className="min-w-0 text-[12.5px] leading-snug text-[#9a3412]">
                {issues.length === 1
                  ? `${issues[0]!.message}. Fill it in before exporting.`
                  : `${issues.length} fields are empty. Fill them in before exporting.`}{' '}
                <button type="button" className={`${textLink} text-[12.5px]`} onClick={showFirstIssue}>
                  Show
                </button>
              </p>
            ) : (
              <p className="min-w-0 text-[12.5px] text-ink-subtle">Changes are saved in this browser as you type.</p>
            )}
            <Link to="/export" className={`${primaryButton} h-10 shrink-0`}>
              Continue to export
            </Link>
          </div>
        </div>

        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <UndoToast visible={canUndo} onUndo={undoRemoval} onDismiss={dismissUndo} />
      </section>
    </EditorContext.Provider>
  );
}
