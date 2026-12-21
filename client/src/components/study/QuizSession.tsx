import {
  incorrectQuestionIds,
  mathToPlainText,
  quizReducer,
  quizResults,
  recordQuizAttempt,
  scoreQuiz,
  startQuiz,
  topicTitle,
  type QuizAction,
  type QuizMode,
  type QuizQuestion,
  type QuizState,
  type StudyProgress,
  type Topic,
} from '@notes-jpg/shared';
import { Check, X } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { MathText } from '../MathText';
import { ghostButton, ICON_STROKE, primaryButton, secondaryButton } from '../ui';
import { handlesActivationKeys, hasModifier, isTypingTarget } from './keys';
import { SessionProgress } from './StudyLayout';

interface QuizSessionProps {
  /** Studyable questions only, in notes order. */
  questions: readonly QuizQuestion[];
  topics: readonly Topic[];
  mode: QuizMode;
  /** Progress when the quiz starts ("incorrect" mode picks its questions from it once). */
  progress: StudyProgress;
  update: (fn: (current: StudyProgress) => StudyProgress) => void;
  onChooseMode: (mode: QuizMode) => void;
}

/** One quiz run. Re-mount with a new `key` to change mode; the attempt is recorded once at the end. */
export function QuizSession({
  questions,
  topics,
  mode,
  progress,
  update,
  onChooseMode,
}: QuizSessionProps) {
  const allIds = useMemo(() => questions.map((q) => q.id), [questions]);
  const [quiz, setQuiz] = useState<QuizState>(() =>
    startQuiz(mode === 'incorrect' ? incorrectQuestionIds(progress, questions) : allIds),
  );
  const [runMode, setRunMode] = useState<QuizMode>(mode);
  const [announcement, setAnnouncement] = useState('');
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const groupId = useId();
  const questionRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const interacted = useRef(false);

  const total = quiz.order.length;
  const currentId = quiz.order[quiz.index];
  const current = currentId !== undefined ? byId.get(currentId) : undefined;
  const answered = quiz.order.filter((id) => quiz.answers[id]);
  const correctSoFar = answered.filter((id) => quiz.answers[id]?.correct).length;

  function begin(next: QuizState, nextMode: QuizMode, message: string) {
    interacted.current = true;
    setQuiz(next);
    setRunMode(nextMode);
    setAnnouncement(message);
  }

  function apply(action: QuizAction) {
    const next = quizReducer(quiz, action);
    if (next === quiz) return;
    interacted.current = true;
    let message = '';
    if (action.type === 'submit' && currentId !== undefined) {
      const correct = next.answers[currentId]?.correct;
      const answer = current?.choices[current.answerIndex] ?? '';
      // Read out as words, not LaTeX source ("2ⁿᵈ", not "$2^{\text{nd}}$").
      message = correct
        ? 'Correct.'
        : `Not quite. The correct answer is ${mathToPlainText(answer)}.`;
    } else if (action.type === 'next') {
      if (next.done) {
        // The quiz ends here, in the handler, so the attempt is recorded exactly once.
        const score = scoreQuiz(next, questions);
        const now = new Date();
        const attempt = { at: now.toISOString(), mode: runMode, ...score };
        const perQuestion = quizResults(next);
        update((p) => recordQuizAttempt(p, attempt, perQuestion, now));
        message = `Quiz complete. ${score.correct} of ${score.total} correct.`;
      } else {
        message = `Question ${next.index + 1} of ${next.order.length}.`;
      }
    } else if (action.type === 'retakeIncorrect') {
      setRunMode('incorrect');
      message = `Retaking ${next.order.length} incorrect. Question 1 of ${next.order.length}.`;
    } else if (action.type === 'restart') {
      message = `Starting again. Question 1 of ${next.order.length}.`;
    }
    setQuiz(next);
    if (message) setAnnouncement(message);
  }

  function submit() {
    if (current) apply({ type: 'submit', answerIndex: current.answerIndex });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (quiz.submitted) apply({ type: 'next' });
    else submit();
  }

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (quiz.done || !current || hasModifier(e) || isTypingTarget(e.target)) return;
    if (/^[1-6]$/.test(e.key)) {
      const index = Number(e.key) - 1;
      if (!quiz.submitted && index < current.choices.length) {
        e.preventDefault();
        apply({ type: 'select', index });
      }
      return;
    }
    if (e.key === 'Enter') {
      // A radio has no Enter action of its own; buttons and links do.
      const onRadio = e.target instanceof HTMLInputElement && e.target.type === 'radio';
      if (!onRadio && handlesActivationKeys(e.target)) return;
      e.preventDefault();
      if (quiz.submitted) apply({ type: 'next' });
      else submit();
    }
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Move focus with the quiz: to Next after checking, to the new question, to the results.
  useEffect(() => {
    if (!interacted.current) return;
    if (quiz.done) doneRef.current?.focus();
    else if (quiz.submitted) nextRef.current?.focus();
    else if (quiz.selected === null) questionRef.current?.focus({ preventScroll: true });
  }, [quiz.done, quiz.submitted, quiz.index, quiz.selected]);

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (total === 0) {
    return (
      <div className="panel p-5 sm:p-6">
        <h2 className="text-heading font-semibold">No incorrect answers to retake</h2>
        <p className="meta mt-1">
          Every question you have answered was right the last time. Take the full quiz instead.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className={primaryButton} onClick={() => onChooseMode('all')}>
            Take the full quiz
          </button>
          <Link to="/study" className={ghostButton}>
            Back to study
          </Link>
        </div>
      </div>
    );
  }

  if (quiz.done) {
    const score = scoreQuiz(quiz, questions);
    const wrong = score.incorrectIds
      .map((id) => byId.get(id))
      .filter((q): q is QuizQuestion => q !== undefined);
    return (
      <div>
        {liveRegion}
        <div className="panel p-5 sm:p-6">
          <h2 ref={doneRef} tabIndex={-1} className="text-heading font-semibold outline-none">
            Quiz complete
          </h2>
          <p className="mt-2 text-title font-semibold">
            <span className="font-mono">{score.correct}</span> of{' '}
            <span className="font-mono">{score.total}</span>
            <span className="ml-2 text-heading font-normal text-ink-muted">correct</span>
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {wrong.length > 0 ? (
              <button
                type="button"
                className={primaryButton}
                onClick={() => apply({ type: 'retakeIncorrect' })}
              >
                Retake incorrect ({wrong.length})
              </button>
            ) : null}
            <button
              type="button"
              className={wrong.length > 0 ? secondaryButton : primaryButton}
              onClick={() =>
                begin(startQuiz(allIds), 'all', `Starting again. Question 1 of ${allIds.length}.`)
              }
            >
              Retake all
            </button>
            <Link to="/study" className={ghostButton}>
              Back to study
            </Link>
          </div>
        </div>

        {wrong.length > 0 ? (
          <section className="mt-8" aria-labelledby={`${groupId}-review`}>
            <h3 id={`${groupId}-review`} className="text-heading font-semibold">
              To go over
            </h3>
            <ol className="mt-3 space-y-3">
              {wrong.map((q) => {
                const picked = quiz.answers[q.id]?.choice;
                const topic = topicTitle(topics, q.topicId);
                return (
                  <li key={q.id} className="panel p-4 sm:p-5">
                    {topic ? (
                      <p className="label mb-1">
                        <MathText text={topic} />
                      </p>
                    ) : null}
                    <p className="font-medium break-words whitespace-pre-wrap">
                      <MathText text={q.question} />
                    </p>
                    <dl className="mt-3 space-y-1.5 text-small">
                      {picked !== undefined && q.choices[picked] !== undefined ? (
                        <div className="flex items-start gap-2 text-ink-muted">
                          <X
                            size={15}
                            strokeWidth={ICON_STROKE}
                            aria-hidden="true"
                            className="mt-0.5 shrink-0 text-danger"
                          />
                          <dt className="shrink-0">Your answer:</dt>
                          <dd className="min-w-0 break-words">
                            <MathText text={q.choices[picked]} />
                          </dd>
                        </div>
                      ) : null}
                      <div className="flex items-start gap-2 text-ink">
                        <Check
                          size={15}
                          strokeWidth={ICON_STROKE}
                          aria-hidden="true"
                          className="mt-0.5 shrink-0"
                        />
                        <dt className="shrink-0 font-medium">Correct answer:</dt>
                        <dd className="min-w-0 break-words">
                          <MathText text={q.choices[q.answerIndex] ?? ''} />
                        </dd>
                      </div>
                    </dl>
                    {q.explanation.trim() ? (
                      <div className="mt-3 border-t border-line pt-3">
                        <p className="label">Explanation</p>
                        <p className="mt-1 text-small break-words whitespace-pre-wrap text-ink-muted">
                          <MathText text={q.explanation} />
                        </p>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        ) : null}
      </div>
    );
  }

  if (!current) return null;
  const topic = topicTitle(topics, current.topicId);
  const answer = currentId !== undefined ? quiz.answers[currentId] : undefined;
  const isLast = quiz.index >= total - 1;
  const questionTextId = `${groupId}-question`;

  return (
    <div>
      {liveRegion}
      <SessionProgress
        label="Question"
        current={quiz.index + 1}
        total={total}
        extra={
          <p>
            Score{' '}
            <span className="font-mono" data-testid="running-score">
              {correctSoFar}/{answered.length}
            </span>
          </p>
        }
      />

      <form onSubmit={onSubmit} className="mt-6">
        <div ref={questionRef} tabIndex={-1} className="outline-none">
          {topic ? (
            <p className="label mb-1.5">
              <MathText text={topic} />
            </p>
          ) : null}
          <p
            id={questionTextId}
            className="text-heading font-medium break-words whitespace-pre-wrap text-ink"
          >
            <MathText text={current.question} />
          </p>
        </div>

        <div role="radiogroup" aria-labelledby={questionTextId} className="mt-5 space-y-2">
          {current.choices.map((choice, i) => {
            const selected = quiz.selected === i;
            const isAnswer = i === current.answerIndex;
            const wrongPick = quiz.submitted && selected && !isAnswer;
            const rightAnswer = quiz.submitted && isAnswer;
            let tone = 'border-line bg-surface hover:border-line-strong';
            if (quiz.submitted) {
              if (rightAnswer) tone = 'border-ink bg-surface ring-1 ring-ink';
              else if (wrongPick) tone = 'border-danger bg-surface ring-1 ring-danger';
              else tone = 'border-line bg-surface text-ink-muted';
            } else if (selected) {
              tone = 'border-ink bg-sunken ring-1 ring-ink';
            }
            return (
              <label
                key={i}
                className={`flex min-h-12 items-start gap-3 rounded-md border px-4 py-3 ${quiz.submitted ? '' : 'cursor-pointer'} ${tone}`}
              >
                <input
                  type="radio"
                  name={`${groupId}-choice`}
                  value={i}
                  checked={selected}
                  disabled={quiz.submitted}
                  onChange={() => apply({ type: 'select', index: i })}
                  className="mt-1 size-4 shrink-0"
                />
                <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                  <MathText text={choice} />
                  {rightAnswer ? (
                    <span className="mt-1 flex items-center gap-1.5 text-small font-medium text-ink">
                      <Check size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      Correct answer
                    </span>
                  ) : null}
                  {wrongPick ? (
                    <span className="mt-1 flex items-center gap-1.5 text-small font-medium text-danger">
                      <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      Your answer
                    </span>
                  ) : null}
                </span>
                {!quiz.submitted ? (
                  <span
                    aria-hidden="true"
                    className="mt-0.5 hidden font-mono text-micro text-ink-subtle sm:inline pointer-coarse:hidden"
                  >
                    {i + 1}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>

        {quiz.submitted && answer ? (
          <div className="mt-5 panel p-4 sm:p-5" data-testid="quiz-feedback">
            <p className="flex items-center gap-2 font-semibold">
              {answer.correct ? (
                <Check size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
              ) : (
                <X size={18} strokeWidth={ICON_STROKE} aria-hidden="true" className="text-danger" />
              )}
              {answer.correct ? 'Correct' : 'Not quite'}
            </p>
            {current.explanation.trim() ? (
              <div className="mt-3">
                <p className="label">Explanation</p>
                <p className="mt-1 text-small break-words whitespace-pre-wrap text-ink-muted">
                  <MathText text={current.explanation} />
                </p>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {quiz.submitted ? (
            <button ref={nextRef} type="submit" className={primaryButton}>
              {isLast ? 'See results' : 'Next question'}
            </button>
          ) : (
            <button type="submit" className={primaryButton} disabled={quiz.selected === null}>
              Check answer
            </button>
          )}
          <p className="meta hidden sm:block pointer-coarse:hidden">
            Keys: <span className="font-mono">1–{Math.min(6, current.choices.length)}</span> choose
            · <span className="font-mono">Enter</span> {quiz.submitted ? 'continue' : 'check'}
          </p>
        </div>
      </form>
    </div>
  );
}
