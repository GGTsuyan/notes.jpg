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
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next]!.id);
    refs.current[next]?.focus();
  };

  return (
    <div className="sticky top-0 z-10 -mx-5 overflow-x-auto bg-paper px-5 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      <div
        role="tablist"
        aria-label="Sections"
        className="flex min-w-max gap-6 border-b border-line"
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
              className={`-mb-px inline-flex h-11 items-center border-b-2 text-ui whitespace-nowrap transition-colors duration-150 ${
                selected
                  ? 'border-ink font-medium text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
              {tab.count !== undefined ? (
                <span className="ml-1.5 text-ink-subtle tabular-nums">{tab.count}</span>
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
