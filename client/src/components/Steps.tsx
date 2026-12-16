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
      <ol className="flex items-center gap-0.5 text-small sm:gap-1">
        {STEPS.map((step, index) => {
          const state = index === current ? 'current' : index < current ? 'done' : 'todo';
          const linkable = state === 'done' && reachable[step.path];
          const num = (
            <span aria-hidden="true" className="font-mono text-micro tabular-nums">
              {String(index + 1).padStart(2, '0')}
            </span>
          );
          const label = (
            <span
              className={state === 'current' ? 'font-medium text-ink' : 'sr-only sm:not-sr-only'}
            >
              {step.label}
            </span>
          );
          const cls = `inline-flex h-11 items-center gap-2 rounded-md px-2 sm:px-2.5 ${
            state === 'current'
              ? 'bg-sunken text-ink'
              : state === 'done'
                ? 'text-ink-muted'
                : 'text-ink-subtle'
          }`;
          return (
            <li key={step.path} className="flex items-center gap-0.5 sm:gap-1">
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className={`h-px w-1.5 sm:w-3.5 ${index <= current ? 'bg-line-strong' : 'bg-line'}`}
                />
              ) : null}
              {linkable ? (
                <Link
                  to={step.path}
                  className={`${cls} transition-colors duration-150 hover:bg-sunken hover:text-ink`}
                >
                  {num}
                  {label}
                </Link>
              ) : (
                <span className={cls} aria-current={state === 'current' ? 'step' : undefined}>
                  {num}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
