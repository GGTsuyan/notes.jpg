import { CircleAlert } from 'lucide-react';
import { ICON_STROKE } from './ui';

/** Inline list of validation messages, announced to screen readers. */
export function ErrorList({ errors, className = '' }: { errors: string[]; className?: string }) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className={`text-left text-[14px] text-[#9a3412] ${className}`}>
      <ul className="space-y-1.5">
        {errors.map((message, i) => (
          <li key={`${i}-${message}`} className="flex gap-2">
            <CircleAlert
              size={16}
              strokeWidth={ICON_STROKE}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <span>{message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
