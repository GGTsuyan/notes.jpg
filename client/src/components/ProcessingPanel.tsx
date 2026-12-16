import { CircleAlert } from 'lucide-react';
import type { ProcessingError, ProcessingStatus } from '../state/reducer';
import { useServerWaking } from '../lib/wake';
import { ICON_STROKE, primaryButton, secondaryButton } from './ui';

interface ProcessingPanelProps {
  status: Exclude<ProcessingStatus, 'idle'>;
  error: ProcessingError | null;
  fileCount: number;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Shows uploading / processing progress or an error with retry. */
export function ProcessingPanel({
  status,
  error,
  fileCount,
  onCancel,
  onRetry,
  onDismiss,
}: ProcessingPanelProps) {
  const waking = useServerWaking();
  if (status === 'error') {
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
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" className={secondaryButton} onClick={onDismiss}>
            Back to pages
          </button>
          {error?.retryable !== false ? (
            <button type="button" className={primaryButton} onClick={onRetry}>
              Try again
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const label =
    status === 'uploading'
      ? `Uploading and reading ${fileCount} ${fileCount === 1 ? 'file' : 'files'}…`
      : 'Preparing your study materials…';

  return (
    <div role="status" aria-live="polite" className="panel p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-ui font-medium text-ink">{label}</p>
          <p className="mt-0.5 text-small text-ink-subtle">
            {waking
              ? 'Waking up the server — it sleeps when idle. Your pages are kept; this takes about a minute.'
              : 'This can take up to a minute.'}
          </p>
        </div>
        {status === 'uploading' ? (
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
      <div className="progress mt-4" aria-hidden="true" />
    </div>
  );
}
