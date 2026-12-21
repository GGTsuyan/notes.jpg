import { useEffect } from 'react';

const UNDO_TIMEOUT_MS = 8000;

/** Quiet "Removed · Undo" notice after a deletion. Hides itself after a few seconds. */
export function UndoToast({
  visible,
  onUndo,
  onDismiss,
  message = 'Removed',
  placement = 'bottom-[calc(5rem+env(safe-area-inset-bottom))]',
}: {
  visible: boolean;
  onUndo: () => void;
  onDismiss: () => void;
  /** What was removed, e.g. "2 pages removed". */
  message?: string;
  /** Tailwind `bottom-*` class: how far above the bottom edge (clear of the page's action bar). */
  placement?: string;
}) {
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(onDismiss, UNDO_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [visible, onDismiss]);

  return (
    <div
      role="status"
      className={`pointer-events-none fixed inset-x-0 ${placement} z-30 flex justify-center px-5`}
    >
      {visible ? (
        <div className="rise pointer-events-auto flex min-w-0 items-center gap-3 rounded-lg bg-ink py-1.5 pr-1.5 pl-4 text-ui text-paper shadow-float">
          <span className="min-w-0 truncate">{message}</span>
          <button
            type="button"
            onClick={onUndo}
            className="btn btn-sm shrink-0 bg-[#2b2b2b] font-semibold text-paper hover:bg-[#3a3a3a]"
          >
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}
