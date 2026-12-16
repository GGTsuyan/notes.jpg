import { CircleAlert, LoaderCircle } from 'lucide-react';
import type { ProcessingError, ProcessingStatus } from '../state/reducer';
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
  if (status === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-col gap-4 border-t border-line pt-6 sm:flex-row sm:items-start sm:justify-between"
      >
        <div className="flex gap-3">
          <CircleAlert
            size={18}
            strokeWidth={ICON_STROKE}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-[#9a3412]"
          />
          <div>
            <p className="text-[15px] font-medium text-ink">Your notes couldn’t be processed</p>
            <p className="mt-1 max-w-prose text-[14px] text-ink-muted">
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
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-3">
        <LoaderCircle
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden="true"
          className="shrink-0 animate-spin text-ink-muted motion-reduce:animate-none"
        />
        <div>
          <p className="text-[15px] font-medium text-ink">{label}</p>
          <p className="mt-0.5 text-[13px] text-ink-subtle">This can take up to a minute.</p>
        </div>
      </div>
      {status === 'uploading' ? (
        <button type="button" className={secondaryButton} onClick={onCancel}>
          Cancel
        </button>
      ) : null}
    </div>
  );
}
