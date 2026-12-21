import {
  buildReviewTopics,
  nextStep,
  resetReviewer,
  SCHEDULE_DESCRIPTION,
  summarizeProgress,
  summarizeReviewer,
  type NextStep,
  type ProgressSummary,
  type ReviewerSummary,
} from '@notes-jpg/shared';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { FocusTimer } from '../components/FocusTimer';
import { MathText } from '../components/MathText';
import {
  dangerButton,
  ghostButton,
  ICON_STROKE,
  primaryButton,
  secondaryButton,
  smallGhostButton,
  smallSecondaryButton,
  textLink,
} from '../components/ui';
import { addFocusSession, parseTimer, TIMER_STORAGE_KEY } from '../lib/timer';
import { useSession } from '../state/context';
import { useStudyProgress } from '../state/progressStore';

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateFormat.format(d);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const MODE_LABEL = { all: 'All cards', learning: 'Still learning', due: 'Due cards' } as const;

/**
 * Study hub for the current notes set: one clear next step, the three ways to study (Reviewer,
 * Flashcards, Quiz) with honest counts, and the student's activity. Everything here comes from
 * this browser's local progress (progressStore); nothing is sent out.
 */
export function StudyPage() {
  const { state, restoring } = useSession();
  const data = state.studyData;
  const { progress, update, reset, saved } = useStudyProgress(data);
  const [confirmReset, setConfirmReset] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const topics = useMemo(() => (data ? buildReviewTopics(data) : []), [data]);
  // Recomputed when progress or the material changes, not on every timer tick.
  const summary = useMemo(
    () => (data ? summarizeProgress(data, progress, new Date()) : null),
    [data, progress],
  );
  const reviewer = useMemo(() => summarizeReviewer(topics, progress), [topics, progress]);
  // Phones fold the timer away, unless one is under way.
  const [timerActive] = useState(() => {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      const status = raw ? parseTimer(JSON.parse(raw)).status : 'idle';
      return status === 'running' || status === 'paused';
    } catch {
      return false;
    }
  });
  const onFocusComplete = useCallback(
    (minutes: number, at: string) => update(addFocusSession(minutes, at)),
    [update],
  );

  if (!data || !summary) return restoring ? null : <Navigate to="/" replace />;

  const fc = summary.flashcards;
  const quiz = summary.quiz;
  const step = nextStep(summary, reviewer);
  const needsWork = needsWorkList(summary, reviewer);

  return (
    <section className="mx-auto w-full max-w-5xl pt-2 pb-24 sm:pt-6">
      <Link to="/review" className={`${textLink} -ml-0.5`}>
        <ArrowLeft size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        Back to review
      </Link>
      <h1 className="mt-2 text-title font-semibold">Study</h1>
      <p className="meta mt-1 break-words">
        <MathText text={data.title} />
      </p>

      {!saved ? (
        <p role="alert" className="notice notice-warn mt-4">
          Progress couldn’t be saved in this browser (storage is full or turned off). It lasts until
          you reload or close this page.
        </p>
      ) : null}

      <div className="mt-8 grid gap-12 max-sm:mt-6 max-sm:gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-16">
        <div className="min-w-0">
          <UpNext step={step} hasCards={fc.total > 0} hasTopics={reviewer.total > 0} />

          <div className="mt-12 border-b border-line max-sm:mt-8">
            {reviewer.total > 0 ? (
              <ModeRow
                title="Reviewer"
                description="Read one topic at a time. Hide key points and terms to check yourself."
                stats={[
                  ['reviewed', reviewer.reviewed],
                  ['to look at again', reviewer.again],
                  ['not reviewed yet', reviewer.unmarked],
                  ['topics', reviewer.total],
                ]}
                note={
                  reviewer.resumeAt !== null
                    ? `You stopped at topic ${reviewer.resumeAt} of ${reviewer.total}.`
                    : null
                }
                actions={
                  <>
                    <Link to="/study/reviewer" className={smallSecondaryButton}>
                      Read through
                    </Link>
                    {reviewer.again > 0 ? (
                      <Link to="/study/reviewer?mode=again" className={smallGhostButton}>
                        Look-again topics ({reviewer.again})
                      </Link>
                    ) : null}
                  </>
                }
              />
            ) : null}

            {fc.total > 0 ? (
              <ModeRow
                title="Flashcards"
                description="Flip each card, then mark Know it or Still learning."
                stats={[
                  ['due', fc.due],
                  ['know it', fc.known],
                  ['still learning', fc.learning],
                  ['not studied yet', fc.unseen],
                  ['cards', fc.total],
                ]}
                note={
                  <details className="group">
                    <summary className="cursor-pointer select-none hover:text-ink">
                      How cards come back
                    </summary>
                    <p className="mt-1 max-w-prose">{SCHEDULE_DESCRIPTION}</p>
                  </details>
                }
                actions={
                  <>
                    {fc.due > 0 ? (
                      <Link to="/study/flashcards?mode=due" className={smallSecondaryButton}>
                        Due cards ({fc.due})
                      </Link>
                    ) : null}
                    {fc.learning > 0 ? (
                      <Link to="/study/flashcards?mode=learning" className={smallGhostButton}>
                        Still learning ({fc.learning})
                      </Link>
                    ) : null}
                    <Link
                      to="/study/flashcards?mode=all"
                      className={fc.due > 0 ? smallGhostButton : smallSecondaryButton}
                    >
                      All cards ({fc.total})
                    </Link>
                  </>
                }
              />
            ) : null}

            {quiz.total > 0 ? (
              <ModeRow
                title="Quiz"
                description="Multiple choice. Explanations show when the notes have them."
                stats={[
                  ['questions', quiz.total],
                  ['attempts', quiz.attempts],
                  ...(quiz.best
                    ? ([['best', `${quiz.best.correct}/${quiz.best.total}`]] as const)
                    : []),
                  ...(quiz.latest
                    ? ([['latest', `${quiz.latest.correct}/${quiz.latest.total}`]] as const)
                    : []),
                ]}
                actions={
                  <>
                    <Link
                      to="/study/quiz?mode=all"
                      className={quiz.lastIncorrect > 0 ? smallGhostButton : smallSecondaryButton}
                    >
                      Take the quiz ({quiz.total})
                    </Link>
                    {quiz.lastIncorrect > 0 ? (
                      <Link to="/study/quiz?mode=incorrect" className={smallSecondaryButton}>
                        Retake incorrect ({quiz.lastIncorrect})
                      </Link>
                    ) : null}
                  </>
                }
              />
            ) : null}
          </div>

          <p className="mt-5 text-small text-ink-muted max-sm:mt-4">
            Need the big picture first?{' '}
            <Link to="/review?section=mindmap&view=map" className={`${textLink} underline`}>
              Explore the mind map
            </Link>
          </p>
        </div>

        <aside className="flex min-w-0 flex-col gap-10 max-sm:gap-0 lg:sticky lg:top-6 lg:self-start">
          <PhoneFold title="Focus timer" defaultOpen={timerActive}>
            <FocusTimer onFocusComplete={onFocusComplete} />
          </PhoneFold>

          {needsWork.length > 0 ? (
            <AsideSection title="Needs more work" className="max-sm:order-first max-sm:mb-8">
              <ul className="mt-2 divide-y divide-line border-b border-line">
                {needsWork.map((t) => (
                  <li key={t.key} className="py-2.5">
                    <span className="block text-ui break-words text-ink">
                      <MathText text={t.title} />
                    </span>
                    <span className="block text-small text-ink-subtle">{t.detail}</span>
                  </li>
                ))}
              </ul>
            </AsideSection>
          ) : null}

          <PhoneFold title="Activity">
            <AsideSection title="Activity" foldedOnPhone>
              <dl className="mt-2 divide-y divide-line border-b border-line text-small">
                <Row label="Last studied" value={formatDate(summary.lastStudiedAt)} />
                {reviewer.total > 0 ? (
                  <Row label="Read-throughs" value={reviewer.completedRuns} mono />
                ) : null}
                <Row label="Focus sessions" value={summary.focus.sessions} mono />
                <Row label="Focus minutes" value={summary.focus.minutes} mono />
              </dl>
              {summary.recentSessions.length > 0 ? (
                <details className="mt-3 text-small">
                  <summary className="cursor-pointer text-ink-muted select-none hover:text-ink">
                    Recent flashcard sessions
                  </summary>
                  <ul className="mt-1 divide-y divide-line">
                    {summary.recentSessions.map((s, i) => (
                      <li key={`${s.at}-${i}`} className="py-2">
                        <span className="block text-ink">
                          {formatDate(s.at)} · {MODE_LABEL[s.mode]}
                        </span>
                        <span className="font-mono text-micro text-ink-muted">
                          {s.completed} done · {s.known} known · {s.learning} learning
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <p className="mt-4 text-small text-ink-subtle">
                Counts show what you marked and answered in this browser. Resetting them never
                deletes your notes, cards or questions.
              </p>
              <div className="mt-2">
                {confirmReset ? (
                  <div className="flex flex-col items-start gap-2" role="group">
                    <span className="text-small text-ink">Reset progress for these notes?</span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={`${dangerButton} btn-sm`}
                        onClick={() => {
                          reset();
                          setConfirmReset(false);
                          setAnnouncement('Progress reset.');
                        }}
                      >
                        Reset progress
                      </button>
                      {progress.reviewer ? (
                        <button
                          type="button"
                          className={`${secondaryButton} btn-sm`}
                          onClick={() => {
                            update(resetReviewer);
                            setConfirmReset(false);
                            setAnnouncement('Reviewer marks cleared.');
                          }}
                        >
                          Reviewer only
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={smallGhostButton}
                        onClick={() => setConfirmReset(false)}
                      >
                        Keep it
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`${smallGhostButton} -ml-3.5`}
                    onClick={() => setConfirmReset(true)}
                  >
                    Reset progress…
                  </button>
                )}
              </div>
            </AsideSection>
          </PhoneFold>
        </aside>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}

/** The one suggested next step, with the reason in plain words. */
function UpNext({
  step,
  hasCards,
  hasTopics,
}: {
  step: NextStep;
  hasCards: boolean;
  hasTopics: boolean;
}) {
  const id = useId();
  let heading: string;
  let text: ReactNode;
  let action: ReactNode = null;
  switch (step.kind) {
    case 'nothing':
      return (
        <section className="border-t border-ink pt-5" aria-labelledby={id}>
          <h2 id={id} className="text-heading font-semibold">
            Nothing to study yet
          </h2>
          <p className="mt-1 max-w-prose text-ui text-ink-muted">
            These notes have no topics, flashcards or quiz questions yet.{' '}
            <Link to="/review?section=flashcards" className={`${textLink} underline`}>
              Add some in Review
            </Link>
            .
          </p>
        </section>
      );
    case 'start-reviewer':
      heading = 'Start with a read-through';
      text = `Go through the ${plural(step.topics, 'topic', 'topics')} one at a time, then test yourself.`;
      action = (
        <Link to="/study/reviewer" className={primaryButton}>
          Start reading
        </Link>
      );
      break;
    case 'due-cards':
      heading = step.count === 1 ? '1 flashcard is due' : `${step.count} flashcards are due`;
      text = 'New cards and cards whose wait is over. Going through them now keeps them fresh.';
      action = (
        <Link to="/study/flashcards?mode=due" className={primaryButton}>
          Study due cards ({step.count})
        </Link>
      );
      break;
    case 'retake-missed':
      heading = `${plural(step.count, 'question', 'questions')} missed last time`;
      text = 'Try them again while the explanations are fresh.';
      action = (
        <Link to="/study/quiz?mode=incorrect" className={primaryButton}>
          Retake missed ({step.count})
        </Link>
      );
      break;
    case 'look-again':
      heading = `${plural(step.count, 'topic', 'topics')} to look at again`;
      text = 'You marked these “Look again” while reading.';
      action = (
        <Link to="/study/reviewer?mode=again" className={primaryButton}>
          Read them again ({step.count})
        </Link>
      );
      break;
    case 'continue-reviewer':
      heading = 'Continue your read-through';
      text = `Pick up at topic ${step.at} of ${step.total}.`;
      action = (
        <Link to="/study/reviewer" className={primaryButton}>
          Continue at topic {step.at}
        </Link>
      );
      break;
    case 'take-quiz':
      heading = 'Test yourself with the quiz';
      text = `${plural(step.count, 'question', 'questions')}, not taken yet.`;
      action = (
        <Link to="/study/quiz?mode=all" className={primaryButton}>
          Start the quiz
        </Link>
      );
      break;
    case 'caught-up':
      heading = 'You’re up to date';
      text = 'Nothing is due and nothing is marked to look at again.';
      action = hasTopics ? (
        <Link to="/study/reviewer" className={secondaryButton}>
          Read through again
        </Link>
      ) : hasCards ? (
        <Link to="/study/flashcards?mode=all" className={secondaryButton}>
          Go over all cards
        </Link>
      ) : null;
      break;
  }
  return (
    <section className="border-t border-ink pt-5" aria-labelledby={id}>
      <p className="label">Up next</p>
      <h2 id={id} className="mt-1 text-[1.375rem] leading-tight font-semibold tracking-tight">
        {heading}
      </h2>
      <p className="mt-2 max-w-prose text-ui text-ink-muted max-sm:mt-1 max-sm:text-small">
        {text}
      </p>
      {action ? (
        <div className="mt-5 flex flex-wrap gap-2 max-sm:mt-4 max-sm:[&>*]:w-full">{action}</div>
      ) : null}
      {step.kind === 'start-reviewer' && hasCards ? (
        <Link
          to="/study/flashcards?mode=all"
          className={`${ghostButton} mt-1 -ml-5 max-sm:mt-2 max-sm:ml-0 max-sm:w-full`}
        >
          Skip to flashcards
        </Link>
      ) : null}
    </section>
  );
}

/** One way to study: name, one line on what it is, honest counts and its entry points. */
function ModeRow({
  title,
  description,
  stats,
  note,
  actions,
}: {
  title: string;
  description: string;
  stats: ReadonlyArray<readonly [string, number | string]>;
  note?: ReactNode;
  actions: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="grid gap-x-8 gap-y-3 border-t border-line py-5 max-sm:py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
    >
      <div className="min-w-0">
        <h2 id={id} className="text-heading font-semibold">
          {title}
        </h2>
        <p className="text-small text-ink-subtle max-sm:hidden">{description}</p>
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-muted max-sm:mt-0.5">
          {stats.map(([label, value], i) => (
            // dt first for screen readers ("due: 3"); shown number-first ("3 due"). Phones show
            // only the first two counts.
            <div
              key={label}
              className={`inline-flex flex-row-reverse items-baseline gap-1 ${i >= 2 ? 'max-sm:hidden' : ''}`}
            >
              <dt>{label}</dt>
              <dd className="font-mono text-ink tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {note ? <div className="mt-2 text-small text-ink-subtle max-sm:hidden">{note}</div> : null}
      </div>
      <div className="flex flex-wrap gap-2 sm:justify-end">{actions}</div>
    </section>
  );
}

function AsideSection({
  title,
  className = '',
  foldedOnPhone = false,
  children,
}: {
  title: string;
  className?: string;
  /** Inside a PhoneFold: the fold row shows the title on phones. */
  foldedOnPhone?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={`border-t border-line pt-4 ${foldedOnPhone ? 'max-sm:border-0 max-sm:pt-0' : ''} ${className}`}
    >
      <h2 id={id} className={`text-heading font-semibold ${foldedOnPhone ? 'max-sm:sr-only' : ''}`}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: number | string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-ink-subtle">{label}</dt>
      <dd className={mono ? 'font-mono text-ink tabular-nums' : 'text-right text-ink'}>{value}</dd>
    </div>
  );
}

interface NeedsWorkItem {
  key: string;
  title: string;
  detail: string;
}

/** Topics with cards still learning, questions missed, or a "look again" mark from the Reviewer. */
function needsWorkList(summary: ProgressSummary, reviewer: ReviewerSummary): NeedsWorkItem[] {
  const again = new Set(reviewer.againTopics.map((t) => t.id));
  const details = (learning: number, missed: number, lookAgain: boolean) =>
    [
      lookAgain ? 'marked to look at again' : null,
      learning > 0 ? `${plural(learning, 'card', 'cards')} still learning` : null,
      missed > 0 ? `${plural(missed, 'question', 'questions')} missed` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const items: NeedsWorkItem[] = summary.difficultTopics.map((t) => ({
    key: t.topicId ?? '__none',
    title: t.title,
    detail: details(
      t.learningCards,
      t.incorrectQuestions,
      t.topicId !== null && again.has(t.topicId),
    ),
  }));
  const listed = new Set(summary.difficultTopics.map((t) => t.topicId));
  for (const t of reviewer.againTopics) {
    if (!listed.has(t.id)) items.push({ key: t.id, title: t.title, detail: details(0, 0, true) });
  }
  return items.slice(0, 6);
}

/**
 * Phones only: a one-line row that opens its content, so secondary tools don't push the page
 * down. From the `sm` breakpoint up the row is hidden and the content always shows.
 */
function PhoneFold({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="max-sm:border-t max-sm:border-line max-sm:last:border-b">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-ui font-medium text-ink sm:hidden"
      >
        {title}
        <ChevronDown
          size={16}
          strokeWidth={ICON_STROKE}
          aria-hidden="true"
          className={`text-ink-subtle transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <div id={id} className={open ? 'max-sm:pb-5' : 'max-sm:hidden'}>
        {children}
      </div>
    </div>
  );
}
