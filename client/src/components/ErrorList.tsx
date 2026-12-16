import { CircleAlert } from 'lucide-react';
import { ICON_STROKE } from './ui';

/** Inline list of validation messages, announced to screen readers. */
export function ErrorList({ errors, className = '' }: { errors: string[]; className?: string }) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className={`notice notice-error text-left text-ink ${className}`}>
      <CircleAlert
        size={16}
        strokeWidth={ICON_STROKE}
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-danger"
      />
      <ul className="min-w-0 space-y-1.5">
        {errors.map((message, i) => (
          <li key={`${i}-${message}`}>{message}</li>
        ))}
      </ul>
    </div>
  );
}
