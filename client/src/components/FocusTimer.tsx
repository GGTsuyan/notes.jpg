import { Pause, Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatClock,
  initialTimer,
  nextPhase,
  parseTimer,
  pauseTimer,
  PHASE_LABEL,
  PHASE_MINUTES,
  remainingMs,
  resetTimer,
  selectPhase,
  settleTimer,
  startTimer,
  TIMER_STORAGE_KEY,
  type TimerPhase,
  type TimerState,
} from '../lib/timer';
import { ICON_STROKE, smallGhostButton, smallSecondaryButton } from './ui';

function loadTimer(): TimerState {
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
    return raw ? parseTimer(JSON.parse(raw)) : initialTimer();
  } catch {
    return initialTimer();
  }
}

function storeTimer(state: TimerState) {
  try {
    window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable: the timer still works for this tab.
  }
}

const PHASES: readonly TimerPhase[] = ['focus', 'short', 'long'];

/**
 * Optional focus timer. Never blocks studying: it is a small panel that keeps time from stored
 * timestamps (works while the tab is hidden or after a reload). A finished focus session is
 * recorded in this set's local progress.
 */
export function FocusTimer({
  onFocusComplete,
  now: nowProp,
}: {
  /** Called once per finished focus session. */
  onFocusComplete: (minutes: number, at: string) => void;
  /** Test hook. */
  now?: () => number;
}) {
  const clock = useRef(nowProp ?? Date.now);
  const [timer, setTimerState] = useState<TimerState>(loadTimer);
  const [now, setNow] = useState(() => (nowProp ?? Date.now)());
  const [message, setMessage] = useState('');
  const timerRef = useRef(timer);
  const completeRef = useRef(onFocusComplete);
  useEffect(() => {
    completeRef.current = onFocusComplete;
  }, [onFocusComplete]);

  const setTimer = useCallback((next: TimerState) => {
    timerRef.current = next;
    setTimerState(next);
    storeTimer(next);
  }, []);

  const settle = useCallback(() => {
    const t = clock.current();
    setNow(t);
    const { state, completed } = settleTimer(timerRef.current, t);
    if (!completed) return;
    setTimer(state);
    if (completed === 'focus') {
      completeRef.current(PHASE_MINUTES.focus, new Date(t).toISOString());
      setMessage('Focus session complete. Time for a break.');
    } else {
      setMessage('Break over. Ready for another focus session?');
    }
  }, [setTimer]);

  // Redraw once a second while running; settle when the tab comes back into view.
  useEffect(() => {
    settle();
    if (timer.status !== 'running') return;
    const id = window.setInterval(settle, 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') settle();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [timer.status, settle]);

  // Another tab changed the timer.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TIMER_STORAGE_KEY) {
        const next = loadTimer();
        timerRef.current = next;
        setTimerState(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const left = remainingMs(timer, now);
  const running = timer.status === 'running';
  const done = timer.status === 'done';

  return (
    <div
      className="border-t border-line pt-4 max-sm:border-0 max-sm:pt-0"
      aria-labelledby="focus-timer-title"
    >
      {/* On phones the Study page's fold row already shows the title. */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 max-sm:sr-only">
        <h2 id="focus-timer-title" className="text-heading font-semibold">
          Focus timer
        </h2>
        <span className="label">Optional</span>
      </div>
      <div role="group" aria-label="Timer length" className="mt-3 flex flex-wrap gap-1">
        {PHASES.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={timer.phase === p}
            onClick={() => {
              setMessage('');
              setTimer(selectPhase(timerRef.current, p));
              setNow(clock.current());
            }}
            className={`${smallGhostButton} ${timer.phase === p ? '!bg-sunken !text-ink' : ''}`}
          >
            {PHASE_LABEL[p]}
            <span className="font-mono text-micro text-ink-subtle">{PHASE_MINUTES[p]}m</span>
          </button>
        ))}
      </div>
      <p
        className="mt-3 font-mono text-[2.5rem] leading-none font-medium tracking-tight tabular-nums"
        aria-label={`${PHASE_LABEL[timer.phase]}: ${formatClock(left)} left`}
        data-testid="timer-clock"
      >
        {formatClock(left)}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {running ? (
          <button
            type="button"
            className={smallSecondaryButton}
            onClick={() => setTimer(pauseTimer(timerRef.current, clock.current()))}
          >
            <Pause size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            Pause
          </button>
        ) : done ? (
          <button
            type="button"
            className={smallSecondaryButton}
            onClick={() => {
              const t = clock.current();
              setMessage('');
              setTimer(startTimer(selectPhase(timerRef.current, nextPhase(timerRef.current)), t));
              setNow(t);
            }}
          >
            <Play size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            Start {PHASE_LABEL[nextPhase(timer)].toLowerCase()}
          </button>
        ) : (
          <button
            type="button"
            className={smallSecondaryButton}
            onClick={() => {
              const t = clock.current();
              setMessage('');
              setTimer(startTimer(timerRef.current, t));
              setNow(t);
            }}
          >
            <Play size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
            {timer.status === 'paused' ? 'Resume' : 'Start'}
          </button>
        )}
        <button
          type="button"
          className={smallGhostButton}
          disabled={timer.status === 'idle'}
          onClick={() => {
            setMessage('');
            setTimer(resetTimer(timerRef.current));
            setNow(clock.current());
          }}
        >
          <RotateCcw size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Reset
        </button>
      </div>
      <p role="status" className="mt-3 min-h-[1.25rem] text-small text-ink-muted">
        {message}
      </p>
      <p className="text-micro text-ink-subtle">
        Keeps time even if you switch tabs. Study on while it runs.
      </p>
    </div>
  );
}
