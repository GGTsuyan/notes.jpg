import { LIMITS, mathToPlainText, type MergeReport } from '@notes-jpg/shared';
import { Plus, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { MathText } from '../components/MathText';
import { DefinitionsEditor } from '../components/review/DefinitionsEditor';
import { EditorContext, type EditorApi } from '../components/review/editorContext';
import { TextField } from '../components/review/fields';
import { FlashcardsEditor } from '../components/review/FlashcardsEditor';
import { MindMapEditor } from '../components/review/MindMapEditor';
import { MindMapView } from '../components/review/MindMapView';
import { SearchBox } from '../components/review/SearchBox';
import { PagesEditor } from '../components/review/PagesEditor';
import { QuizEditor } from '../components/review/QuizEditor';
import { SectionTabs, type TabDef } from '../components/review/SectionTabs';
import { TopicsEditor } from '../components/review/TopicsEditor';
import { UndoToast } from '../components/review/UndoToast';
import {
  ICON_STROKE,
  iconButton,
  primaryButton,
  secondaryButton,
  smallGhostButton,
  textLink,
} from '../components/ui';
import type { SearchEntry } from '../lib/search';
import { fieldId, findIssues, isReviewSection, type ReviewSection } from '../lib/issues';
import { describeMerge } from '../lib/mergeSummary';
import type { OpenOutcome } from '../state/context';
import { useSession } from '../state/context';

export function ReviewPage() {
  const { state, editStudy, newId, canUndo, undoRemoval, dismissUndo, draftSave, restoring } =
    useSession();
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
    const lines = [`Opened ${o.filename}. Nothing was sent out to be read.`];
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
  // Mind map: the outline is the editor; the map is an interactive view of the same tree.
  const [mapView, setMapView] = useState<'outline' | 'map'>(
    params.get('view') === 'map' ? 'map' : 'outline',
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
    if (id.startsWith('edit-node-')) setMapView('outline');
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

  if (!data) return restoring ? null : <Navigate to="/" replace />;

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

  const openSearchResult = (entry: SearchEntry) => {
    setSection(entry.section);
    focusField(entry.fieldId);
    announce(`Opened ${entry.where}`);
  };

  const showFirstIssue = () => {
    const first = issues[0];
    if (!first) return;
    setRevealIssues(true);
    if (first.section) setSection(first.section);
    focusField(first.fieldId);
  };

  return (
    <EditorContext.Provider value={editor}>
      <section className="mx-auto w-full max-w-5xl pt-4 pb-32 sm:pt-8">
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
          multiline
          singleLine
          inputClassName="text-doctitle font-semibold text-balance"
        />
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-subtle">
          <TextField
            id={`${idPrefix}-subject`}
            label="Subject"
            hideLabel
            placeholder="Add a subject"
            value={data.subject ?? ''}
            maxLength={LIMITS.shortText}
            onChange={(subject) => editStudy({ type: 'setSubject', subject })}
            inputClassName="text-small text-ink-muted py-1"
            className="w-full sm:w-40"
          />
          {meta.length > 0 ? (
            <span className="min-w-0 font-mono text-micro break-all">{meta.join(' · ')}</span>
          ) : null}
          <Link to="/add-pages" className={`${textLink} text-small sm:ml-auto`}>
            <Plus size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            Add pages
          </Link>
        </div>

        {notice ? (
          <div role="status" data-testid="review-notice" className="notice mt-4 items-start">
            <ul className="min-w-0 flex-1 space-y-0.5 py-1.5">
              {notice.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <button
              type="button"
              className={`${iconButton} -my-1 -mr-2 shrink-0`}
              aria-label="Dismiss message"
              title="Dismiss"
              onClick={() => setNotice(null)}
            >
              <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {data.warnings.length > 0 ? (
          <div className="notice notice-warn mt-4 items-start">
            <TriangleAlert
              size={16}
              strokeWidth={ICON_STROKE}
              aria-hidden="true"
              className="mt-1 shrink-0 text-warn"
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">Some parts may need a check</p>
              <ul className="mt-1 space-y-0.5">
                {data.warnings.map((w, i) => (
                  <li key={`${i}-${w.message}`} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 py-1.5 break-words">
                      <MathText text={w.message} />
                    </span>
                    <button
                      type="button"
                      className={`${iconButton} -my-1 -mr-2 shrink-0`}
                      aria-label={`Dismiss warning: ${mathToPlainText(w.message)}`}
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

        <div className="mt-5">
          <SearchBox data={data} onOpen={openSearchResult} />
        </div>

        <div className="mt-6 md:mt-8 md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-10">
          <SectionTabs tabs={tabs} active={section} onChange={setSection} idPrefix={idPrefix} />
          <div
            role="tabpanel"
            id={`${idPrefix}-panel-${section}`}
            aria-labelledby={`${idPrefix}-tab-${section}`}
            className="mt-3 md:mt-0"
          >
            {section === 'summary' ? <TopicsEditor topics={data.topics} /> : null}
            {section === 'definitions' ? (
              <DefinitionsEditor definitions={data.definitions} topics={data.topics} />
            ) : null}
            {section === 'flashcards' ? (
              <FlashcardsEditor flashcards={data.flashcards} topics={data.topics} />
            ) : null}
            {section === 'quiz' ? <QuizEditor quiz={data.quiz} topics={data.topics} /> : null}
            {section === 'mindmap' ? (
              <>
                <div role="group" aria-label="Mind map view" className="flex gap-1 pt-1">
                  {(['outline', 'map'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={mapView === v}
                      onClick={() => setMapView(v)}
                      className={`${smallGhostButton} ${mapView === v ? '!bg-sunken !text-ink' : ''}`}
                    >
                      {v === 'outline' ? 'Edit outline' : 'Explore map'}
                    </button>
                  ))}
                </div>
                {mapView === 'map' ? (
                  <MindMapView
                    root={data.mindMap}
                    onEdit={(nodeId) => focusField(fieldId.node(nodeId))}
                  />
                ) : (
                  <MindMapEditor root={data.mindMap} />
                )}
              </>
            ) : null}
            {section === 'pages' ? <PagesEditor pages={data.pages} /> : null}
          </div>
        </div>

        <div className="action-bar">
          <div className="action-bar-inner max-w-5xl">
            {issues.length > 0 ? (
              <p className="min-w-0 text-small leading-snug text-danger">
                {issues.length === 1
                  ? `${issues[0]!.message}. Fill it in before exporting.`
                  : `${issues.length} fields are empty. Fill them in before exporting.`}{' '}
                <button
                  type="button"
                  className={`${textLink} !min-h-0 text-danger underline`}
                  onClick={showFirstIssue}
                >
                  Show
                </button>
              </p>
            ) : (
              <p
                className={`min-w-0 text-small ${draftSave === 'failed' ? 'text-danger' : 'text-ink-subtle'}`}
                data-testid="save-status"
              >
                {draftSave === 'failed'
                  ? 'Couldn’t save in this browser (storage is full or off). Export to keep your changes.'
                  : draftSave === 'pending'
                    ? 'Saving…'
                    : 'Changes are saved in this browser as you type.'}
              </p>
            )}
            <div className="flex shrink-0 gap-2">
              <Link to="/study" className={secondaryButton}>
                Study
              </Link>
              <Link to="/export" className={primaryButton}>
                Continue to export
              </Link>
            </div>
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
