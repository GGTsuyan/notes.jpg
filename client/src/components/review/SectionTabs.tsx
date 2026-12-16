import { useRef, type KeyboardEvent } from 'react';

export interface TabDef<T extends string> {
  id: T;
  label: string;
  count?: number;
  /** Marks a tab whose section has empty required fields. */
  flagged?: boolean;
}

interface SectionTabsProps<T extends string> {
  tabs: readonly TabDef<T>[];
  active: T;
  onChange: (id: T) => void;
  idPrefix: string;
}

/** Minimal underline tabs (WAI-ARIA tabs pattern: arrows / Home / End move between tabs). */
export function SectionTabs<T extends string>({
  tabs,
  active,
  onChange,
  idPrefix,
}: SectionTabsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next]!.id);
    refs.current[next]?.focus();
  };

  return (
    <div className="sticky top-0 z-10 -mx-5 overflow-x-auto bg-paper px-5 py-2 [scrollbar-width:none] md:top-6 md:mx-0 md:self-start md:overflow-visible md:px-0 md:py-0 [&::-webkit-scrollbar]:hidden">
      <div
        role="tablist"
        aria-label="Sections"
        className="flex min-w-max gap-2 md:min-w-0 md:flex-col md:gap-0.5"
      >
        {tabs.map((tab, index) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                refs.current[index] = el;
              }}
              role="tab"
              type="button"
              id={`${idPrefix}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => onKeyDown(e, index)}
              className={`inline-flex h-11 items-center rounded-full border px-4 text-ui whitespace-nowrap transition-colors duration-150 md:h-10 md:w-full md:rounded-md md:border-0 md:px-3 ${
                selected
                  ? 'border-ink bg-ink font-medium text-paper md:bg-sunken md:text-ink'
                  : 'border-line bg-surface text-ink-muted hover:text-ink md:bg-transparent md:hover:bg-sunken'
              }`}
            >
              {tab.label}
              {tab.count !== undefined ? (
                <span
                  className={`ml-1.5 font-mono text-micro tabular-nums md:ml-auto md:pl-3 ${selected ? 'text-faint md:text-ink-subtle' : 'text-ink-subtle'}`}
                >
                  {tab.count}
                </span>
              ) : null}
              {tab.flagged ? (
                <>
                  <span
                    aria-hidden="true"
                    className="ml-1.5 inline-block size-1.5 -translate-y-px rounded-full bg-danger align-middle"
                  />
                  <span className="sr-only"> (has empty fields)</span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
