import {
  applyCardResult,
  buildFlashcardQueue,
  flashcardSessionReducer,
  isStudyableCard,
  recordFlashcardSession,
  SCHEDULE_DESCRIPTION,
  startFlashcardSession,
  summarizeSession,
  topicTitle,
  type CardResult,
  type Flashcard,
  type FlashcardMode,
  type FlashcardSessionAction,
  type StudyProgress,
  type Topic,
} from '@notes-jpg/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Link } from 'react-router';
import { MathText } from '../MathText';
import { ghostButton, ICON_STROKE, primaryButton, secondaryButton, textLink } from '../ui';
import { handlesActivationKeys, hasModifier, isTypingTarget } from './keys';
import { SessionProgress, Stat } from './StudyLayout';

/** Horizontal distance (px) a pointer must travel for a swipe; shorter movements are taps. */
const SWIPE_THRESHOLD = 48;

const RESULT_LABEL: Record<CardResult, string> = {
  known: 'Know it',
  learning: 'Still learning',
};

interface FlashcardSessionProps {
  cards: readonly Flashcard[];
  topics: readonly Topic[];
  mode: FlashcardMode;
  shuffled: boolean;
  /** Progress when the session starts: the queue is built from it once and then kept. */
  progress: StudyProgress;
  update: (fn: (current: StudyProgress) => StudyProgress) => void;
  onChooseMode: (mode: FlashcardMode) => void;
}

/**
 * One flashcard session. The queue is fixed when the session starts (re-mount it with a new `key`
 * to change mode or shuffle); every mark is written to progress right away.
 */
export function FlashcardSession({
  cards,
  topics,
  mode,
  shuffled,
  progress,
  update,
  onChooseMode,
}: FlashcardSessionProps) {
  const [session, setSession] = useState(() =>
    startFlashcardSession(
      buildFlashcardQueue(cards, progress, mode, new Date(), { shuffle: shuffled }),
    ),
  );
  /** Mode recorded with the session ("Review still learning" records a learning session). */
  const [sessionMode, setSessionMode] = useState<FlashcardMode>(mode);
  const [announcement, setAnnouncement] = useState('');
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const cardRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  /** Focus is only moved after the student did something (never on first render). */
  const interacted = useRef(false);

  const total = session.queue.length;
  const currentId = session.queue[session.index];
  const current = currentId !== undefined ? byId.get(currentId) : undefined;

  function apply(action: FlashcardSessionAction) {
    const next = flashcardSessionReducer(session, action);
    if (next === session) return;
    interacted.current = true;
    const position = (s: typeof next) => `Card ${s.index + 1} of ${s.queue.length}.`;
    let message = position(next);
    if (action.type === 'mark' && currentId !== undefined) {
      const now = new Date();
      update((p) => applyCardResult(p, currentId, action.result, now));
      if (next.done) {
        // The session ends here, in the handler, so it is recorded exactly once.
        const summary = summarizeSession(next);
        update((p) =>
          recordFlashcardSession(p, { at: now.toISOString(), mode: sessionMode, ...summary }),
        );
        message = `Marked ${RESULT_LABEL[action.result]}. Session complete.`;
      } else {
        message = `Marked ${RESULT_LABEL[action.result]}. ${position(next)}`;
      }
    } else if (action.type === 'flip') {
      message = next.flipped ? 'Answer shown.' : 'Question shown.';
    } else if (action.type === 'reviewLearning') {
      setSessionMode('learning');
      message = `Reviewing ${next.queue.length} still learning. ${position(next)}`;
    } else if (action.type === 'restart') {
      message = `Starting again. ${position(next)}`;
    }
    setSession(next);
    setAnnouncement(message);
  }

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (session.done || total === 0 || hasModifier(e) || isTypingTarget(e.target)) return;
    switch (e.key) {
      case ' ':
      case 'Enter':
        // Buttons and links already act on Space / Enter.
        if (handlesActivationKeys(e.target)) return;
        e.preventDefault();
        apply({ type: 'flip' });
        return;
      case 'ArrowRight':
        e.preventDefault();
        apply({ type: 'next' });
        return;
      case 'ArrowLeft':
        e.preventDefault();
        apply({ type: 'prev' });
        return;
      case '1':
      case 'l':
      case 'L':
        if (session.flipped && !e.repeat) apply({ type: 'mark', result: 'learning' });
        return;
      case '2':
      case 'k':
      case 'K':
        if (session.flipped && !e.repeat) apply({ type: 'mark', result: 'known' });
        return;
    }
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Keep keyboard focus in the session when the focused button disappears (Flip, marks).
  useEffect(() => {
    if (!interacted.current) return;
    if (session.done) {
      doneRef.current?.focus();
    } else if (!document.activeElement || document.activeElement === document.body) {
      cardRef.current?.focus({ preventScroll: true });
    }
  }, [session.done, session.index, session.flipped]);

  function onPointerDown(e: ReactPointerEvent) {
    pointer.current = { x: e.clientX, y: e.clientY };
    swiped.current = false;
  }

  function onPointerUp(e: ReactPointerEvent) {
    const start = pointer.current;
    pointer.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped.current = true;
      apply({ type: dx < 0 ? 'next' : 'prev' });
    }
  }

  function onCardClick() {
    // A swipe also ends in a click: it navigated, so it must not flip too.
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    apply({ type: 'flip' });
  }

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (total === 0) {
    return (
      <EmptyState mode={mode} hasCards={cards.some(isStudyableCard)} onChooseMode={onChooseMode} />
    );
  }

  if (session.done) {
    const summary = summarizeSession(session);
    // Distinct keys: the session view must not reuse these buttons' DOM nodes (focus would stay
    // on a reused, disabled "Previous" button after "Review still learning" / "Restart").
    return (
      <div key="done" className="panel p-5 sm:p-6">
        {liveRegion}
        <h2 ref={doneRef} tabIndex={-1} className="text-heading font-semibold outline-none">
          Session complete
        </h2>
        <dl className="mt-4 grid grid-cols-3 gap-4">
          <Stat label="Completed" value={summary.completed} />
          <Stat label="Know it" value={summary.known} />
          <Stat label="Still learning" value={summary.learning} />
        </dl>
        <p className="meta mt-5">{SCHEDULE_DESCRIPTION}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {summary.learning > 0 ? (
            <button
              type="button"
              className={primaryButton}
              onClick={() => apply({ type: 'reviewLearning' })}
            >
              Review still learning ({summary.learning})
            </button>
          ) : null}
          <button
            type="button"
            className={summary.learning > 0 ? secondaryButton : primaryButton}
            onClick={() => apply({ type: 'restart' })}
          >
            Restart
          </button>
          <Link to="/study" className={ghostButton}>
            Back to study
          </Link>
        </div>
      </div>
    );
  }

  const topic = topicTitle(topics, current?.topicId);
  const marked = currentId !== undefined ? session.results[currentId] : undefined;

  return (
    <div key="session">
      {liveRegion}
      <SessionProgress label="Card" current={session.index + 1} total={total} />

      <button
        ref={cardRef}
        type="button"
        data-testid="flashcard"
        aria-describedby="flashcard-hint"
        onClick={onCardClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (pointer.current = null)}
        className="panel mt-4 flex min-h-64 w-full touch-pan-y flex-col p-5 text-left transition-colors duration-150 select-none hover:border-line-strong sm:min-h-72 sm:p-7"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="label">{session.flipped ? 'Answer' : 'Question'}</span>
          {topic ? (
            <span className="meta min-w-0 truncate">
              <MathText text={topic} />
            </span>
          ) : null}
        </span>
        {/* The face is re-mounted on flip so the short fade replays (none under reduced motion). */}
        <span key={session.flipped ? 'back' : 'front'} className="rise flex flex-1 flex-col">
          {session.flipped ? (
            <>
              <span className="mt-3 block text-small break-words whitespace-pre-wrap text-ink-subtle">
                <MathText text={current?.front ?? ''} />
              </span>
              <span className="mt-4 block flex-1 border-t border-line pt-4 text-heading font-medium break-words whitespace-pre-wrap text-ink">
                <MathText text={current?.back ?? ''} />
              </span>
            </>
          ) : (
            <span className="mt-4 block flex-1 text-heading font-medium break-words whitespace-pre-wrap text-ink">
              <MathText text={current?.front ?? ''} />
            </span>
          )}
        </span>
        <span id="flashcard-hint" className="meta mt-4 block">
          {session.flipped ? 'Tap to see the question again' : 'Tap to show the answer'}
        </span>
      </button>

      <div className="mt-4">
        {session.flipped ? (
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={`${secondaryButton} px-3`}
              onClick={() => apply({ type: 'mark', result: 'learning' })}
            >
              Still learning
              <Kbd>1</Kbd>
            </button>
            <button
              type="button"
              className={`${primaryButton} px-3`}
              onClick={() => apply({ type: 'mark', result: 'known' })}
            >
              Know it
              <Kbd>2</Kbd>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`${primaryButton} w-full`}
            onClick={() => apply({ type: 'flip' })}
          >
            Flip
            <Kbd>Space</Kbd>
          </button>
        )}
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
        {marked ? <span className="meta truncate">Marked: {RESULT_LABEL[marked]}</span> : null}
        <button
          type="button"
          className={`${ghostButton} -mr-3`}
          onClick={() => apply({ type: 'next' })}
          disabled={session.index >= total - 1}
        >
          Next
          <ChevronRight size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      </div>

      <p className="meta mt-6 hidden sm:block pointer-coarse:hidden">
        Keys: <span className="font-mono">Space</span> flip · <span className="font-mono">← →</span>{' '}
        move · <span className="font-mono">1</span> still learning ·{' '}
        <span className="font-mono">2</span> know it
      </p>
    </div>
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

function EmptyState({
  mode,
  hasCards,
  onChooseMode,
}: {
  mode: FlashcardMode;
  hasCards: boolean;
  onChooseMode: (mode: FlashcardMode) => void;
}) {
  if (!hasCards) {
    return (
      <div className="panel p-5 sm:p-6">
        <h2 className="text-heading font-semibold">No flashcards to study yet</h2>
        <p className="meta mt-1">Add a few cards with a front and a back, then come back here.</p>
        <Link to="/review?section=flashcards" className={`${secondaryButton} mt-5`}>
          Add flashcards
        </Link>
      </div>
    );
  }
  return (
    <div className="panel p-5 sm:p-6">
      <h2 className="text-heading font-semibold">
        {mode === 'learning' ? 'No cards marked still learning' : 'Nothing is due right now'}
      </h2>
      <p className="meta mt-1">
        {mode === 'learning'
          ? 'Cards you mark "Still learning" will show up here.'
          : SCHEDULE_DESCRIPTION}
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <button type="button" className={primaryButton} onClick={() => onChooseMode('all')}>
          Study all cards
        </button>
        <Link to="/study" className={`${textLink} px-2`}>
          Back to study
        </Link>
      </div>
    </div>
  );
}
