import { useEffect, useRef, useState } from 'react';
import { dangerButton, ghostButton, secondaryButton } from './ui';

interface SelectBarProps {
  count: number;
  total: number;
  onRemove: () => void;
  onDone: () => void;
}

/**
 * Inside the sticky action bar while Preview is in "Select" mode: how many pages are selected
 * and "Remove selected (n)". Some pages are removed at once (Preview offers Undo); removing
 * every page asks first, since it ends at the start page where there is nothing to undo from.
 */
export function SelectBar({ count, total, onRemove, onDone }: SelectBarProps) {
  const [confirming, setConfirming] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const all = count === total;
  const pages = `${count} ${count === 1 ? 'page' : 'pages'}`;

  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  if (confirming && count > 0) {
    return (
      <>
        <p role="alert" className="min-w-0 text-small text-ink">
          Remove {pages}?{' '}
          <span className="text-ink-muted">
            {all ? 'That’s every page — you’ll start again.' : 'The other pages stay in order.'}
          </span>
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            ref={keepRef}
            type="button"
            className={secondaryButton}
            onClick={() => setConfirming(false)}
          >
            Keep
          </button>
          <button type="button" className={dangerButton} onClick={onRemove}>
            Remove
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <p data-testid="select-count" className="text-small text-ink-muted" aria-live="polite">
        <span className="font-mono text-ink tabular-nums">{count}</span> of{' '}
        <span className="font-mono tabular-nums">{total}</span> selected
      </p>
      <div className="flex shrink-0 gap-2">
        <button type="button" className={ghostButton} onClick={onDone}>
          Done
        </button>
        <button
          type="button"
          className={dangerButton}
          disabled={count === 0}
          onClick={() => (all ? setConfirming(true) : onRemove())}
        >
          Remove selected ({count})
        </button>
      </div>
    </>
  );
}
