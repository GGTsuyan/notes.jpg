import type { StudyData } from '@notes-jpg/shared';
import { Search, X } from 'lucide-react';
import { useDeferredValue, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { buildSearchIndex, KIND_LABEL, searchIndex, type SearchEntry } from '../../lib/search';
import { ICON_STROKE, iconButton } from '../ui';

/**
 * Search across summaries, definitions, flashcards, quiz questions and explanations, mind map
 * concepts and page text. Local only: the index is rebuilt when the notes change, queries are a
 * cheap scan. ArrowUp/ArrowDown move through results, Enter opens one, Escape clears.
 */
export function SearchBox({
  data,
  onOpen,
}: {
  data: StudyData;
  onOpen: (entry: SearchEntry) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const deferred = useDeferredValue(query);
  const index = useMemo(() => buildSearchIndex(data), [data]);
  const results = useMemo(() => searchIndex(index, deferred), [index, deferred]);
  const open = query.trim().length >= 2;
  const current = Math.min(active, Math.max(0, results.length - 1));

  const choose = (i: number) => {
    const r = results[i];
    if (!r) return;
    onOpen(r.entry);
    setQuery('');
    setActive(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      setActive((current + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault();
      setActive((current - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      choose(current);
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
    }
  };

  return (
    <div role="search" className="relative">
      <label htmlFor={`${id}-q`} className="sr-only">
        Search these notes
      </label>
      <div className="flex items-center gap-2 rounded-md border border-line bg-surface pl-3 focus-within:border-ink">
        <Search
          size={15}
          strokeWidth={ICON_STROKE}
          aria-hidden="true"
          className="shrink-0 text-ink-subtle"
        />
        <input
          id={`${id}-q`}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && results.length > 0 ? `${id}-r${current}` : undefined}
          autoComplete="off"
          placeholder="Search these notes"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-11 min-w-0 flex-1 bg-transparent text-ui text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <button
            type="button"
            className={iconButton}
            aria-label="Clear search"
            onClick={() => setQuery('')}
          >
            <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="panel absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-y-auto shadow-float">
          <p className="px-3 pt-2 pb-1 text-micro text-ink-subtle" aria-live="polite">
            {results.length === 0
              ? 'No matches'
              : `${results.length}${results.length >= 50 ? '+' : ''} ${results.length === 1 ? 'match' : 'matches'}`}
          </p>
          <ul id={`${id}-list`} role="listbox" aria-label="Search results" className="pb-1">
            {results.map((r, i) => (
              <li
                key={`${r.entry.fieldId}-${i}`}
                id={`${id}-r${i}`}
                role="option"
                aria-selected={i === current}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(i)}
                onMouseEnter={() => setActive(i)}
                className={`cursor-pointer px-3 py-2 ${i === current ? 'bg-sunken' : ''}`}
              >
                <span className="block text-micro text-ink-subtle">
                  {KIND_LABEL[r.entry.kind]} · {r.entry.where}
                </span>
                <span className="block text-small break-words text-ink-muted">
                  {r.before}
                  <mark className="rounded-sm bg-line-strong px-0.5 text-ink">{r.match}</mark>
                  {r.after}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
