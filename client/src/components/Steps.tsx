import { Check } from 'lucide-react';
import { Link } from 'react-router';

const STEPS = [
  { path: '/', label: 'Upload' },
  { path: '/preview', label: 'Preview' },
  { path: '/review', label: 'Review' },
  { path: '/export', label: 'Export' },
] as const;

type Reachable = Record<(typeof STEPS)[number]['path'], boolean>;

/**
 * Progress through Upload, Preview, Review, Export. Earlier steps are links when they can still be
 * opened. On narrow screens only the current step keeps its label, so the bar never wraps.
 */
export function Steps({ pathname, reachable }: { pathname: string; reachable: Reachable }) {
  const current = STEPS.findIndex((s) => s.path === pathname);
  return (
    <nav aria-label="Progress">
      <ol className="flex items-center gap-1 text-small sm:gap-2">
        {STEPS.map((step, index) => {
          const state = index === current ? 'current' : index < current ? 'done' : 'todo';
          const linkable = state === 'done' && reachable[step.path];
          const dot = (
            <span
              aria-hidden="true"
              className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-micro font-medium tabular-nums ${
                state === 'current'
                  ? 'bg-ink text-paper'
                  : state === 'done'
                    ? 'border border-line-strong text-ink-muted'
                    : 'border border-line text-ink-subtle'
              }`}
            >
              {state === 'done' ? <Check size={11} strokeWidth={2.5} /> : index + 1}
            </span>
          );
          const label = (
            <span
              className={
                state === 'current'
                  ? 'font-medium text-ink'
                  : 'sr-only text-ink-subtle sm:not-sr-only'
              }
            >
              {step.label}
            </span>
          );
          const body = (
            <>
              {dot}
              {label}
            </>
          );
          const cls = 'inline-flex h-11 items-center gap-2 rounded-md px-1 sm:px-2';
          return (
            <li key={step.path} className="flex items-center gap-1 sm:gap-2">
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className={`h-px w-2 sm:w-6 ${index <= current ? 'bg-line-strong' : 'bg-line'}`}
                />
              ) : null}
              {linkable ? (
                <Link
                  to={step.path}
                  className={`${cls} text-ink-muted transition-colors duration-150 hover:bg-sunken hover:text-ink`}
                >
                  {dot}
                  <span className="sr-only text-ink-muted sm:not-sr-only">{step.label}</span>
                </Link>
              ) : (
                <span className={cls} aria-current={state === 'current' ? 'step' : undefined}>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
