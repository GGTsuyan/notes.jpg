import { useEffect } from 'react';

const UNDO_TIMEOUT_MS = 8000;

/** Quiet "Removed · Undo" notice after a deletion. Hides itself after a few seconds. */
export function UndoToast({
  visible,
  onUndo,
  onDismiss,
}: {
  visible: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(onDismiss, UNDO_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [visible, onDismiss]);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-10 flex justify-center px-5"
    >
      {visible ? (
        <div className="pointer-events-auto flex items-center gap-3 rounded-md border border-line bg-paper py-2 pr-2 pl-4 text-[14px] text-ink-muted">
          <span>Removed</span>
          <span aria-hidden="true" className="text-ink-subtle">
            ·
          </span>
          <button
            type="button"
            onClick={onUndo}
            className="h-8 rounded-md px-2 font-medium text-ink transition-colors duration-150 hover:bg-black/[0.05]"
          >
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}
