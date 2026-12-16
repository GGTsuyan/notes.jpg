const STEPS = [
  { path: '/', label: 'Upload' },
  { path: '/preview', label: 'Preview' },
  { path: '/review', label: 'Review' },
  { path: '/export', label: 'Export' },
] as const;

/** Minimal text step indicator: Upload · Preview · Review · Export. */
export function Steps({ pathname }: { pathname: string }) {
  const current = STEPS.findIndex((s) => s.path === pathname);
  return (
    <nav aria-label="Progress">
      <ol className="flex items-center gap-2 text-[13px]">
        {STEPS.map((step, index) => {
          const state = index === current ? 'current' : index < current ? 'done' : 'todo';
          return (
            <li key={step.path} className="flex items-center gap-2">
              {index > 0 ? (
                <span aria-hidden="true" className="text-[#c9c8c3]">
                  ·
                </span>
              ) : null}
              <span
                aria-current={state === 'current' ? 'step' : undefined}
                className={
                  state === 'current'
                    ? 'font-medium text-ink'
                    : state === 'done'
                      ? 'text-ink-muted'
                      : 'text-ink-subtle'
                }
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
