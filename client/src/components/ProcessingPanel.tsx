import { Check, CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProcessingError, ProcessingStatus } from '../state/reducer';
import { aboutTime, type WaitInfo } from '../lib/line';
import { useServerWaking } from '../lib/wake';
import { canTypeInstead } from '../lib/api';
import { ghostButton, ICON_STROKE, primaryButton, secondaryButton } from './ui';

interface ProcessingPanelProps {
  status: Exclude<ProcessingStatus, 'idle'>;
  /** Waiting for a turn, or for the built-in reader. */
  wait: WaitInfo | null;
  error: ProcessingError | null;
  fileCount: number;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  /** Opens the typing screen; offered when no reader could read the pages, and while waiting. */
  onType: () => void;
}

/**
 * Shows the stages of a `/api/process` request, or an error with retry. Only stages the code
 * really knows about are shown (no percentages): the server waking up (lib/wake.ts), the request
 * (status `uploading`: the wait in line, then light copies are made, sent and read; the server answers when it's done)
 * and checking the answer (status `processing`).
 */
export function ProcessingPanel({
  status,
  wait,
  error,
  fileCount,
  onCancel,
  onRetry,
  onDismiss,
  onType,
}: ProcessingPanelProps) {
  if (status === 'error') {
    const canType = canTypeInstead(error?.code);
    return (
      <div
        role="alert"
        className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between"
      >
        <div className="flex gap-3">
          <CircleAlert
            size={18}
            strokeWidth={ICON_STROKE}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-danger"
          />
          <div>
            <p className="text-ui font-medium text-ink">Your notes couldn’t be processed</p>
            <p className="mt-1 max-w-prose text-small text-ink-muted">
              {error?.message ?? 'Something went wrong. Please try again.'}
            </p>
            <p className="mt-1 text-small text-ink-subtle">
              Your pages are still here, in the same order.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            className={
              canType ? `${ghostButton} order-last w-full sm:order-none sm:w-auto` : secondaryButton
            }
            onClick={onDismiss}
          >
            Back to pages
          </button>
          {canType ? (
            <button
              type="button"
              className={`${secondaryButton} flex-1 sm:flex-none`}
              onClick={onType}
            >
              Type the text
            </button>
          ) : null}
          {error?.retryable !== false ? (
            <button
              type="button"
              className={`${primaryButton} ${canType ? 'flex-1 sm:flex-none' : ''}`}
              onClick={onRetry}
            >
              Try again
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  // Mounted fresh for every run (the error branch above unmounts it), so the clock restarts.
  return (
    <Progress
      status={status}
      wait={wait}
      fileCount={fileCount}
      onCancel={onCancel}
      onType={onType}
    />
  );
}

function waitLabel(wait: WaitInfo): string {
  if (wait.kind === 'line') return `You’re number ${wait.position} in line`;
  return wait.ahead === 0
    ? 'Reading your pages on our own server…'
    : `You’re number ${wait.ahead + 1} for our own reader`;
}

function waitDetail(wait: WaitInfo): string {
  if (wait.kind === 'line') {
    return `${aboutTime(wait.seconds)}. It starts by itself, so keep this page open.`;
  }
  return wait.ahead === 0
    ? 'The usual reader is busy, so this takes longer: up to 3 minutes.'
    : `${aboutTime(wait.seconds)}. The usual reader is busy, so this takes longer.`;
}

type StageState = 'done' | 'current' | 'next';

function Progress({
  status,
  wait,
  fileCount,
  onCancel,
  onType,
}: {
  status: 'uploading' | 'processing';
  wait: WaitInfo | null;
  fileCount: number;
  onCancel: () => void;
  onType: () => void;
}) {
  const waking = useServerWaking();
  const [sawWaking, setSawWaking] = useState(waking);
  if (waking && !sawWaking) setSawWaking(true);
  const inLine = wait?.kind === 'line';
  const [sawLine, setSawLine] = useState(inLine);
  if (inLine && !sawLine) setSawLine(true);
  const elapsed = useElapsedSeconds();
  const files = `${fileCount} ${fileCount === 1 ? 'file' : 'files'}`;

  const stages: { key: string; label: string; state: StageState }[] = [];
  if (sawWaking) {
    stages.push({
      key: 'wake',
      label: 'Wake the server',
      state: waking ? 'current' : 'done',
    });
  }
  if (sawLine) {
    stages.push({
      key: 'line',
      label: 'Wait in line',
      state: !inLine ? 'done' : waking ? 'next' : 'current',
    });
  }
  stages.push(
    {
      key: 'read',
      label: `Upload and read ${files}`,
      state: status === 'processing' ? 'done' : waking || inLine ? 'next' : 'current',
    },
    {
      key: 'check',
      label: 'Prepare study materials',
      state: status === 'processing' ? 'current' : 'next',
    },
  );

  const label = waking
    ? 'Waking up the server…'
    : wait
      ? waitLabel(wait)
      : status === 'uploading'
        ? `Uploading and reading ${files}…`
        : 'Preparing your study materials…';
  const detail = waking
    ? 'It sleeps when idle and takes about a minute to start. Your pages are kept.'
    : wait
      ? waitDetail(wait)
      : status === 'uploading'
        ? 'This can take up to a minute. You can cancel at any time.'
        : 'Almost done.';

  return (
    <div className="panel p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div role="status" aria-live="polite">
            <p className="text-ui font-medium text-ink">{label}</p>
            {wait ? null : <p className="mt-0.5 text-small text-ink-subtle">{detail}</p>}
          </div>
          {/* Changes often, so it isn't announced each time; the place in line is. */}
          {wait ? <p className="mt-0.5 text-small text-ink-subtle">{detail}</p> : null}
          <ol aria-label="Processing stages" className="mt-3 space-y-1.5">
            {stages.map((stage) => (
              <li
                key={stage.key}
                className={`flex items-center gap-2 text-small ${
                  stage.state === 'next' ? 'text-ink-subtle' : 'text-ink'
                }`}
              >
                <StageMark state={stage.state} />
                <span>{stage.label}</span>
                <span className="sr-only">
                  {stage.state === 'done'
                    ? '(done)'
                    : stage.state === 'current'
                      ? '(in progress)'
                      : '(next)'}
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span
            aria-hidden="true"
            data-testid="elapsed"
            className="font-mono text-small text-ink-subtle tabular-nums"
          >
            {formatElapsed(elapsed)}
          </span>
          {wait ? (
            <button type="button" className={ghostButton} onClick={onType}>
              Type the text
            </button>
          ) : null}
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
      <div className="progress mt-4" aria-hidden="true" />
    </div>
  );
}

function StageMark({ state }: { state: StageState }) {
  if (state === 'done') {
    return (
      <span
        aria-hidden="true"
        className="inline-flex size-4 items-center justify-center rounded-full bg-ink text-paper"
      >
        <Check size={11} strokeWidth={2.5} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-4 items-center justify-center rounded-full border ${
        state === 'current' ? 'border-ink' : 'border-line-strong'
      }`}
    >
      {state === 'current' ? <span className="size-1.5 rounded-full bg-ink" /> : null}
    </span>
  );
}

/** Seconds since the component mounted, updated once a second. */
function useElapsedSeconds(): number {
  const [startedAt] = useState(() => Date.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return seconds;
}

function formatElapsed(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
