import { SCHEDULE_DESCRIPTION, summarizeProgress, type QuizAttempt } from '@notes-jpg/shared';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { FocusTimer } from '../components/FocusTimer';
import { MathText } from '../components/MathText';
import {
  dangerButton,
  ICON_STROKE,
  primaryButton,
  secondaryButton,
  smallGhostButton,
  textLink,
} from '../components/ui';
import { addFocusSession } from '../lib/timer';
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

function score(attempt: QuizAttempt | null): string {
  return attempt ? `${attempt.correct} of ${attempt.total}` : '—';
}

const MODE_LABEL = { all: 'All cards', learning: 'Still learning', due: 'Due cards' } as const;

/**
 * Study hub for the current notes set: where to start, what's left to learn, and how it went.
 * Everything here comes from this browser's local progress (progressStore); nothing is sent out.
 */
export function StudyPage() {
  const { state, restoring } = useSession();
  const data = state.studyData;
  const { progress, update, reset, saved } = useStudyProgress(data);
  const [confirmReset, setConfirmReset] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  // Recomputed when progress or the material changes, not on every timer tick.
  const summary = useMemo(
    () => (data ? summarizeProgress(data, progress, new Date()) : null),
    [data, progress],
  );
  const onFocusComplete = useCallback(
    (minutes: number, at: string) => update(addFocusSession(minutes, at)),
    [update],
  );

  if (!data || !summary) return restoring ? null : <Navigate to="/" replace />;

  const fc = summary.flashcards;
  const quiz = summary.quiz;
  const nothingToStudy = fc.total === 0 && quiz.total === 0;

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

      {nothingToStudy ? (
        <div className="notice mt-6">
          <p className="py-1">
            These notes have no flashcards or quiz questions yet.{' '}
            <Link to="/review?section=flashcards" className={`${textLink} underline`}>
              Add some in Review
            </Link>
            .
          </p>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
        <div className="min-w-0 space-y-8">
          {fc.total > 0 ? (
            <section aria-labelledby="study-cards">
              <h2 id="study-cards" className="text-heading font-semibold">
                Flashcards
              </h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Count label="Cards" value={fc.total} />
                <Count label="Know it" value={fc.known} />
                <Count label="Still learning" value={fc.learning} />
                <Count label="Not studied yet" value={fc.unseen} />
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  to={fc.due > 0 ? '/study/flashcards?mode=due' : '/study/flashcards?mode=all'}
                  className={fc.due > 0 ? primaryButton : secondaryButton}
                >
                  {fc.due > 0 ? `Study due cards (${fc.due})` : 'Nothing due — study all'}
                </Link>
                {fc.learning > 0 ? (
                  <Link to="/study/flashcards?mode=learning" className={secondaryButton}>
                    Still learning ({fc.learning})
                  </Link>
                ) : null}
                <Link to="/study/flashcards?mode=all" className={secondaryButton}>
                  All cards ({fc.total})
                </Link>
              </div>
              <p className="mt-3 max-w-prose text-small text-ink-subtle">{SCHEDULE_DESCRIPTION}</p>
            </section>
          ) : null}

          {quiz.total > 0 ? (
            <section aria-labelledby="study-quiz">
              <h2 id="study-quiz" className="text-heading font-semibold">
                Quiz
              </h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Count label="Questions" value={quiz.total} />
                <Count label="Attempts" value={quiz.attempts} />
                <Count label="Best score" value={score(quiz.best)} />
                <Count label="Latest score" value={score(quiz.latest)} />
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/study/quiz?mode=all" className={secondaryButton}>
                  Take the quiz ({quiz.total})
                </Link>
                {quiz.lastIncorrect > 0 ? (
                  <Link to="/study/quiz?mode=incorrect" className={secondaryButton}>
                    Retake incorrect ({quiz.lastIncorrect})
                  </Link>
                ) : null}
              </div>
            </section>
          ) : null}

          <p className="text-small text-ink-muted">
            Need the big picture first?{' '}
            <Link to="/review?section=mindmap&view=map" className={`${textLink} underline`}>
              Explore the mind map
            </Link>
          </p>

          {summary.difficultTopics.length > 0 ? (
            <section aria-labelledby="study-difficult">
              <h2 id="study-difficult" className="text-heading font-semibold">
                Needs more work
              </h2>
              <ul className="mt-2 divide-y divide-line">
                {summary.difficultTopics.map((t) => (
                  <li
                    key={t.topicId ?? 'none'}
                    className="flex flex-wrap items-baseline gap-x-3 py-2.5"
                  >
                    <span className="min-w-0 flex-1 text-ui break-words text-ink">
                      <MathText text={t.title} />
                    </span>
                    <span className="text-small text-ink-subtle">
                      {[
                        t.learningCards > 0
                          ? `${t.learningCards} ${t.learningCards === 1 ? 'card' : 'cards'} still learning`
                          : null,
                        t.incorrectQuestions > 0
                          ? `${t.incorrectQuestions} ${t.incorrectQuestions === 1 ? 'question' : 'questions'} missed`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="study-history">
            <h2 id="study-history" className="text-heading font-semibold">
              Activity
            </h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Count label="Last studied" value={formatDate(summary.lastStudiedAt)} text />
              <Count label="Focus sessions" value={summary.focus.sessions} />
              <Count label="Focus minutes" value={summary.focus.minutes} />
            </dl>
            {summary.recentSessions.length > 0 ? (
              <>
                <h3 className="label mt-5">Recent flashcard sessions</h3>
                <ul className="mt-1 divide-y divide-line">
                  {summary.recentSessions.map((s, i) => (
                    <li
                      key={`${s.at}-${i}`}
                      className="flex flex-wrap items-baseline gap-x-3 py-2 text-small"
                    >
                      <span className="text-ink">{formatDate(s.at)}</span>
                      <span className="text-ink-subtle">{MODE_LABEL[s.mode]}</span>
                      <span className="ml-auto font-mono text-micro text-ink-muted">
                        {s.completed} done · {s.known} known · {s.learning} learning
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-3 text-small text-ink-subtle">No study sessions yet.</p>
            )}
            <p className="mt-4 max-w-prose text-small text-ink-subtle">
              Counts show what you marked and answered in this browser. They’re separate from the
              study material: resetting them never deletes cards or questions.
            </p>
            <div className="mt-3">
              {confirmReset ? (
                <div className="flex flex-wrap items-center gap-2" role="group">
                  <span className="text-small text-ink">Reset all progress for these notes?</span>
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
                  <button
                    type="button"
                    className={smallGhostButton}
                    onClick={() => setConfirmReset(false)}
                  >
                    Keep it
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={smallGhostButton}
                  onClick={() => setConfirmReset(true)}
                >
                  Reset progress…
                </button>
              )}
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <FocusTimer onFocusComplete={onFocusComplete} />
        </aside>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}

function Count({
  label,
  value,
  text = false,
}: {
  label: string;
  value: number | string;
  /** Plain text (a date) rather than a number. */
  text?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="label">{label}</dt>
      <dd
        className={`mt-1 ${text ? 'text-small text-ink' : 'font-mono text-heading text-ink tabular-nums'}`}
      >
        {value}
      </dd>
    </div>
  );
}
