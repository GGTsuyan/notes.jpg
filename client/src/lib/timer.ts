import { capNewest, PROGRESS_LIMITS, type StudyProgress } from '@notes-jpg/shared';

/**
 * Focus timer (pure). Timestamps are the source of truth: a running timer stores when it ends, so
 * it keeps time while the tab is hidden, throttled or reloaded. The UI ticks only to redraw.
 */

export type TimerPhase = 'focus' | 'short' | 'long';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'done';

export const PHASE_MINUTES: Record<TimerPhase, number> = { focus: 25, short: 5, long: 15 };
/** Every fourth focus session is followed by a long break. */
export const FOCUS_PER_LONG_BREAK = 4;

export const PHASE_LABEL: Record<TimerPhase, string> = {
  focus: 'Focus',
  short: 'Short break',
  long: 'Long break',
};

export interface TimerState {
  phase: TimerPhase;
  status: TimerStatus;
  /** Epoch ms when a running timer reaches zero. */
  endsAt: number | null;
  /** Milliseconds left while paused (or the full length while idle). */
  remainingMs: number;
  /** Focus sessions finished in the current cycle (resets after a long break). */
  focusInCycle: number;
}

export function phaseMs(phase: TimerPhase): number {
  return PHASE_MINUTES[phase] * 60_000;
}

export function initialTimer(phase: TimerPhase = 'focus', focusInCycle = 0): TimerState {
  return { phase, status: 'idle', endsAt: null, remainingMs: phaseMs(phase), focusInCycle };
}

export function remainingMs(state: TimerState, now: number): number {
  if (state.status === 'running' && state.endsAt !== null) return Math.max(0, state.endsAt - now);
  if (state.status === 'done') return 0;
  return state.remainingMs;
}

export function startTimer(state: TimerState, now: number): TimerState {
  if (state.status === 'running') return state;
  const left = state.status === 'done' ? phaseMs(state.phase) : state.remainingMs;
  return { ...state, status: 'running', endsAt: now + left, remainingMs: left };
}

export function pauseTimer(state: TimerState, now: number): TimerState {
  if (state.status !== 'running') return state;
  return { ...state, status: 'paused', endsAt: null, remainingMs: remainingMs(state, now) };
}

export function resetTimer(state: TimerState): TimerState {
  return initialTimer(state.phase, state.focusInCycle);
}

export function selectPhase(state: TimerState, phase: TimerPhase): TimerState {
  return initialTimer(phase, state.focusInCycle);
}

/**
 * Marks a running timer as done once its end time has passed. `completed` is the phase that just
 * finished (exactly once per run), so the caller can record a focus session.
 */
export function settleTimer(
  state: TimerState,
  now: number,
): { state: TimerState; completed: TimerPhase | null } {
  if (state.status !== 'running' || state.endsAt === null || now < state.endsAt) {
    return { state, completed: null };
  }
  const focusInCycle =
    state.phase === 'focus'
      ? state.focusInCycle + 1
      : state.phase === 'long'
        ? 0
        : state.focusInCycle;
  return {
    state: { ...state, status: 'done', endsAt: null, remainingMs: 0, focusInCycle },
    completed: state.phase,
  };
}

/** The phase that naturally follows a finished one. */
export function nextPhase(state: TimerState): TimerPhase {
  if (state.phase !== 'focus') return 'focus';
  return state.focusInCycle > 0 && state.focusInCycle % FOCUS_PER_LONG_BREAK === 0
    ? 'long'
    : 'short';
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TIMER_STORAGE_KEY = 'notesjpg:timer:v1';

const PHASES: readonly TimerPhase[] = ['focus', 'short', 'long'];
const STATUSES: readonly TimerStatus[] = ['idle', 'running', 'paused', 'done'];

/** Validates a stored timer; anything odd becomes a fresh idle focus timer. */
export function parseTimer(raw: unknown): TimerState {
  if (!raw || typeof raw !== 'object') return initialTimer();
  const v = raw as Record<string, unknown>;
  const phase = PHASES.includes(v.phase as TimerPhase) ? (v.phase as TimerPhase) : null;
  const status = STATUSES.includes(v.status as TimerStatus) ? (v.status as TimerStatus) : null;
  if (!phase || !status) return initialTimer();
  const max = phaseMs(phase);
  const remaining =
    typeof v.remainingMs === 'number' && Number.isFinite(v.remainingMs)
      ? Math.min(max, Math.max(0, v.remainingMs))
      : max;
  const focusInCycle =
    typeof v.focusInCycle === 'number' && Number.isInteger(v.focusInCycle) && v.focusInCycle >= 0
      ? Math.min(v.focusInCycle, 100)
      : 0;
  if (status === 'running') {
    if (typeof v.endsAt !== 'number' || !Number.isFinite(v.endsAt)) return initialTimer(phase);
    return { phase, status, endsAt: v.endsAt, remainingMs: remaining, focusInCycle };
  }
  return { phase, status, endsAt: null, remainingMs: remaining, focusInCycle };
}

/** Progress updater for a finished focus session. */
export function addFocusSession(minutes: number, at: string) {
  return (p: StudyProgress): StudyProgress => ({
    ...p,
    focusSessions: capNewest(
      [...p.focusSessions, { at, minutes }],
      PROGRESS_LIMITS.maxFocusSessions,
    ),
    lastStudiedAt: at,
  });
}
