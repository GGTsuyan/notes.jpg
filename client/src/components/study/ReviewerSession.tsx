import {
  applyTopicMark,
  recordReviewerRun,
  reviewerSessionReducer,
  savedMarks,
  setReviewPosition,
  startReviewerSession,
  summarizeReviewerSession,
  type ReviewerSessionAction,
  type ReviewMark,
  type ReviewTopic,
  type StudyProgress,
} from '@notes-jpg/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { MathText } from '../MathText';
import { ghostButton, ICON_STROKE, primaryButton, secondaryButton, smallGhostButton } from '../ui';
import { hasModifier, isTypingTarget } from './keys';
import { Stat } from './StudyLayout';

const MARK_LABEL: Record<ReviewMark, string> = {
  reviewed: 'Reviewed',
  again: 'Look again',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Links to the flashcards and quiz questions of one topic (only the ones that exist). */
export function PractiseLinks({ topic }: { topic: ReviewTopic }) {
  if (topic.cards === 0 && topic.questions === 0) return null;
  const q = `topic=${encodeURIComponent(topic.id)}`;
  return (
    <span className="inline-flex flex-wrap gap-x-4 gap-y-1">
      {topic.cards > 0 ? (
        <Link to={`/study/flashcards?mode=all&${q}`} className="link underline">
          {plural(topic.cards, 'flashcard', 'flashcards')}
        </Link>
      ) : null}
      {topic.questions > 0 ? (
        <Link to={`/study/quiz?mode=all&${q}`} className="link underline">
          {plural(topic.questions, 'quiz question', 'quiz questions')}
        </Link>
      ) : null}
    </span>
  );
}

interface ReviewerSessionProps {
  /** Every reviewable topic, in notes order. */
  topics: readonly ReviewTopic[];
  /** Topic ids of this read-through, fixed when it starts. */
  queue: readonly string[];
  startIndex: number;
  progress: StudyProgress;
  update: (fn: (current: StudyProgress) => StudyProgress) => void;
  hideAnswers: boolean;
  onToggleHide: () => void;
}

/**
 * One read-through: a topic at a time, with key points and definitions that can be hidden for
 * self-checking. Marks and the reading position are written to progress right away, so a reload
 * comes back to the same topic.
 */
export function ReviewerSession({
  topics,
  queue,
  startIndex,
  progress,
  update,
  hideAnswers,
  onToggleHide,
}: ReviewerSessionProps) {
  // Resuming (startIndex > 0) keeps the marks saved earlier in this read-through.
  const [session, setSession] = useState(() =>
    startReviewerSession(queue, startIndex, startIndex > 0 ? savedMarks(progress) : {}),
  );
  const [announcement, setAnnouncement] = useState('');
  /** Hidden items shown on this topic (reset when the topic changes). */
  const [shown, setShown] = useState<{ topicId: string | undefined; keys: Set<string> }>({
    topicId: undefined,
    keys: new Set(),
  });
  const byId = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const interacted = useRef(false);
  const baseId = useId();

  const total = session.queue.length;
  const currentId = session.queue[session.index];
  const current = currentId !== undefined ? byId.get(currentId) : undefined;
  const revealed = shown.topicId === currentId ? shown.keys : new Set<string>();
  const saved = progress.reviewer?.topics ?? {};

  // Remember where the student is reading (a reload resumes here).
  useEffect(() => {
    if (!session.done && currentId !== undefined) {
      update((p) => setReviewPosition(p, currentId));
    }
  }, [session.done, currentId, update]);

  function apply(action: ReviewerSessionAction) {
    const next = reviewerSessionReducer(session, action);
    if (next === session) return;
    interacted.current = true;
    const where = (s: typeof next) => {
      const t = byId.get(s.queue[s.index] ?? '');
      return `Topic ${s.index + 1} of ${s.queue.length}${t ? `: ${t.title}` : ''}.`;
    };
    let marked = '';
    if (action.type === 'mark' && currentId !== undefined) {
      const now = new Date();
      update((p) => applyTopicMark(p, currentId, action.mark, now));
      marked = `Marked ${MARK_LABEL[action.mark]}.`;
    }
    let message: string;
    if (next.done) {
      // The read-through ends here, in the handler, so it is recorded exactly once.
      const now = new Date();
      update((p) => recordReviewerRun(p, now));
      message = `${marked} Read-through complete.`.trim();
    } else if (action.type === 'restart') {
      message = `Starting again. ${where(next)}`;
    } else if (action.type === 'reviewAgain') {
      message = `Looking again at ${plural(next.queue.length, 'topic', 'topics')}. ${where(next)}`;
    } else {
      message = `${marked} ${where(next)}`.trim();
    }
    setSession(next);
    setAnnouncement(message);
  }

  function reveal(key: string) {
    setShown({ topicId: currentId, keys: new Set(revealed).add(key) });
  }

  function revealAll() {
    if (!current) return;
    const keys = new Set(revealed);
    current.keyPoints.forEach((_, i) => keys.add(`k${i}`));
    current.terms.forEach((t) => keys.add(`d${t.id}`));
    setShown({ topicId: currentId, keys });
    setAnnouncement('All answers shown.');
  }

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (session.done || total === 0 || hasModifier(e) || isTypingTarget(e.target)) return;
    if (e.repeat && (e.key === '1' || e.key === '2')) return;
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        apply({ type: 'next' });
        return;
      case 'ArrowLeft':
        e.preventDefault();
        apply({ type: 'prev' });
        return;
      case '1':
        apply({ type: 'mark', mark: 'again' });
        return;
      case '2':
        apply({ type: 'mark', mark: 'reviewed' });
        return;
      case 'h':
      case 'H':
        onToggleHide();
        return;
    }
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Move focus with the read-through: to the new topic's title, or to the summary at the end.
  useEffect(() => {
    if (!interacted.current) return;
    if (session.done) doneRef.current?.focus();
    else headingRef.current?.focus();
  }, [session.done, session.index, session.queue]);

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (session.done) {
    const summary = summarizeReviewerSession(session);
    const again = summary.againIds
      .map((id) => byId.get(id))
      .filter((t): t is ReviewTopic => t !== undefined);
    return (
      <div key="done">
        {liveRegion}
        <section className="border-t border-ink pt-5" aria-labelledby={`${baseId}-done`}>
          <h2
            id={`${baseId}-done`}
            ref={doneRef}
            tabIndex={-1}
            className="text-heading font-semibold outline-none"
          >
            Read-through complete
          </h2>
          <dl className="mt-4 grid grid-cols-3 gap-4">
            <Stat label="Reviewed" value={summary.reviewed} />
            <Stat label="Look again" value={summary.again} />
            <Stat label="Not marked" value={summary.unmarked} />
          </dl>
          <div className="mt-6 flex flex-wrap gap-3">
            {again.length > 0 ? (
              <button
                type="button"
                className={primaryButton}
                onClick={() => apply({ type: 'reviewAgain' })}
              >
                Look again at these ({again.length})
              </button>
            ) : null}
            <button
              type="button"
              className={again.length > 0 ? secondaryButton : primaryButton}
              onClick={() => apply({ type: 'restart' })}
            >
              Read through again
            </button>
            <Link to="/study" className={ghostButton}>
              Back to study
            </Link>
          </div>
        </section>
        {again.length > 0 ? (
          <section className="mt-10" aria-labelledby={`${baseId}-again`}>
            <h3 id={`${baseId}-again`} className="label">
              To look at again
            </h3>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {again.map((t) => (
                <li key={t.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
                  <span className="min-w-0 flex-1 text-ui break-words">
                    <MathText text={t.title} />
                  </span>
                  <span className="text-small">
                    <PractiseLinks topic={t} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    );
  }

  if (!current || currentId === undefined) return null;

  const previous = saved[currentId];
  const reviewedCount = session.queue.filter((id) => saved[id]?.mark === 'reviewed').length;
  const againCount = session.queue.filter((id) => saved[id]?.mark === 'again').length;
  const hiddenCount = hideAnswers
    ? current.keyPoints.filter((_, i) => !revealed.has(`k${i}`)).length +
      current.terms.filter((t) => !revealed.has(`d${t.id}`)).length
    : 0;
  const isLast = session.index >= total - 1;

  return (
    <div key="session">
      {liveRegion}
      <div className="flex items-baseline justify-between gap-4 text-small text-ink-muted">
        <p>
          Topic <span className="font-mono">{session.index + 1}</span> of{' '}
          <span className="font-mono">{total}</span>
        </p>
        <p data-testid="reviewer-counts">
          <span className="font-mono">{reviewedCount}</span> reviewed ·{' '}
          <span className="font-mono">{againCount}</span> to look again
        </p>
      </div>
      {/* One tick per topic: filled = reviewed, mid grey = look again, ringed = this one. */}
      <ol aria-hidden="true" className="mt-2 flex gap-0.5">
        {session.queue.map((id, i) => {
          const mark = saved[id]?.mark;
          return (
            <li
              key={id}
              className={`h-0.5 min-w-0 flex-1 rounded-full ${
                mark === 'reviewed' ? 'bg-ink' : mark === 'again' ? 'bg-faint' : 'bg-line'
              } ${i === session.index ? 'outline outline-offset-2 outline-ink' : ''}`}
            />
          );
        })}
      </ol>

      <details className="group mt-4 text-small">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-ink-muted select-none hover:text-ink sm:min-h-0">
          All topics
        </summary>
        <ol className="mt-2 divide-y divide-line border-y border-line">
          {session.queue.map((id, i) => {
            const t = byId.get(id);
            const mark = saved[id]?.mark;
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-current={i === session.index ? 'step' : undefined}
                  className="flex min-h-11 w-full items-baseline gap-3 py-2 text-left hover:bg-sunken aria-[current=step]:font-semibold"
                  onClick={() => apply({ type: 'goto', index: i })}
                >
                  <span className="w-6 shrink-0 font-mono text-micro text-ink-subtle">{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words text-ink">
                    <MathText text={t?.title ?? ''} />
                  </span>
                  <span className="shrink-0 pr-1 text-micro font-normal text-ink-subtle">
                    {mark ? MARK_LABEL[mark] : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </details>

      <article
        key={currentId}
        className="rise mt-6"
        aria-labelledby={`${baseId}-topic`}
        data-testid="reviewer-topic"
      >
        <h2
          id={`${baseId}-topic`}
          ref={headingRef}
          tabIndex={-1}
          className="scroll-mt-6 text-doctitle font-semibold break-words outline-none"
        >
          <MathText text={current.title} />
        </h2>
        {previous ? <p className="meta mt-2">Last marked: {MARK_LABEL[previous.mark]}</p> : null}
        {current.summary ? (
          <p className="mt-4 max-w-prose text-body break-words whitespace-pre-wrap text-ink sm:text-[1.0625rem]">
            <MathText text={current.summary} />
          </p>
        ) : null}

        {current.keyPoints.length > 0 ? (
          <section className="mt-8" aria-labelledby={`${baseId}-points`}>
            <h3 id={`${baseId}-points`} className="label">
              Key points
            </h3>
            <ol className="mt-2 border-b border-line">
              {current.keyPoints.map((point, i) => (
                <li key={i} className="flex gap-4 border-t border-line py-2.5 text-ui">
                  <span className="w-4 shrink-0 pt-0.5 font-mono text-micro text-ink-subtle">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                    {hideAnswers && !revealed.has(`k${i}`) ? (
                      <HiddenButton
                        label={`Show key point ${i + 1}`}
                        onClick={() => reveal(`k${i}`)}
                      >
                        Show key point
                      </HiddenButton>
                    ) : (
                      <MathText text={point} />
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {current.terms.length > 0 ? (
          <section className="mt-8" aria-labelledby={`${baseId}-terms`}>
            <h3 id={`${baseId}-terms`} className="label">
              Terms
            </h3>
            <dl className="mt-2 border-b border-line">
              {current.terms.map((t) => (
                <div
                  key={t.id}
                  className="grid gap-1 border-t border-line py-2.5 text-ui sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4"
                >
                  <dt className="font-semibold break-words">
                    <MathText text={t.term} />
                  </dt>
                  <dd className="min-w-0 break-words whitespace-pre-wrap">
                    {hideAnswers && !revealed.has(`d${t.id}`) ? (
                      <HiddenButton
                        label={`Show the definition of ${t.term}`}
                        onClick={() => reveal(`d${t.id}`)}
                      >
                        Show definition
                      </HiddenButton>
                    ) : (
                      <MathText text={t.definition} />
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-small text-ink-muted">
          {current.cards + current.questions > 0 ? (
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              <span>Practise this topic:</span>
              <PractiseLinks topic={current} />
            </p>
          ) : null}
          {hiddenCount > 0 ? (
            <button type="button" className={`${smallGhostButton} -ml-3.5`} onClick={revealAll}>
              Show all ({hiddenCount})
            </button>
          ) : null}
        </div>
      </article>

      <div className="mt-8 grid grid-cols-2 gap-3">
        <button
          type="button"
          className={`${secondaryButton} px-3`}
          onClick={() => apply({ type: 'mark', mark: 'again' })}
        >
          Look again
          <Kbd>1</Kbd>
        </button>
        <button
          type="button"
          className={`${primaryButton} px-3`}
          onClick={() => apply({ type: 'mark', mark: 'reviewed' })}
        >
          Reviewed
          <Kbd>2</Kbd>
        </button>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          className={`${ghostButton} -ml-3`}
          onClick={() => apply({ type: 'prev' })}
          disabled={session.index === 0}
        >
          <ChevronLeft size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Previous
        </button>
        {isLast ? (
          <button
            type="button"
            className={`${ghostButton} -mr-3`}
            onClick={() => apply({ type: 'finish' })}
          >
            Finish
          </button>
        ) : (
          <button
            type="button"
            className={`${ghostButton} -mr-3`}
            onClick={() => apply({ type: 'next' })}
          >
            Next
            <ChevronRight size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        )}
      </div>

      <p className="meta mt-6 hidden sm:block pointer-coarse:hidden">
        Keys: <span className="font-mono">← →</span> move · <span className="font-mono">1</span>{' '}
        look again · <span className="font-mono">2</span> reviewed ·{' '}
        <span className="font-mono">H</span> hide answers
      </p>
    </div>
  );
}

function HiddenButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex min-h-9 items-center rounded-md border border-dashed border-line-strong px-3 text-small text-ink-muted hover:border-ink hover:text-ink pointer-coarse:min-h-11"
    >
      {children}
    </button>
  );
}

/** Shortcut hint on a button (hidden on touch screens, where there is no keyboard). */
function Kbd({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="hidden font-mono text-micro opacity-60 sm:inline pointer-coarse:hidden"
    >
      {children}
    </span>
  );
}
