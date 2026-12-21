import {
  emptyProgress,
  parseStudyProgress,
  studySetKey,
  type StudyData,
  type StudyProgress,
} from '@notes-jpg/shared';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

/**
 * Local study progress per notes set (contract: shared/src/progress.ts). Progress is small, so it
 * lives in localStorage under one key per set and every update is written through immediately
 * (no debounce: a marked card must survive closing the tab right away).
 *
 * Updates go through `updateProgress(setKey, fn)`, which always applies `fn` to the latest value
 * (in-memory cache first), so two quick updates can't overwrite each other.
 */
export const PROGRESS_KEY_PREFIX = 'notesjpg:progress:v1:';

type Listener = () => void;
const cache = new Map<string, StudyProgress>();
const listeners = new Set<Listener>();
/** Last write failed (storage full / disabled): progress is kept for this tab only. */
let lastWriteFailed = false;

function storage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function progressStorageKey(setKey: string): string {
  return `${PROGRESS_KEY_PREFIX}${setKey}`;
}

function emit() {
  for (const l of listeners) l();
}

export function loadProgress(setKey: string): StudyProgress {
  const cached = cache.get(setKey);
  if (cached) return cached;
  let value = emptyProgress(setKey);
  try {
    const raw = storage()?.getItem(progressStorageKey(setKey));
    if (raw) value = parseStudyProgress(JSON.parse(raw), setKey);
  } catch {
    // Corrupt JSON: start empty for this set (the material itself is untouched).
  }
  cache.set(setKey, value);
  return value;
}

function write(progress: StudyProgress): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(progressStorageKey(progress.setKey), JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

/** Applies `fn` to the latest progress of `setKey`, stores it and notifies subscribers. */
export function updateProgress(
  setKey: string,
  fn: (current: StudyProgress) => StudyProgress,
): StudyProgress {
  const next = fn(loadProgress(setKey));
  cache.set(setKey, next);
  lastWriteFailed = !write(next);
  emit();
  return next;
}

/** Clears progress for one set. Study material is never touched. */
export function resetProgress(setKey: string): void {
  const fresh = emptyProgress(setKey);
  cache.set(setKey, fresh);
  try {
    storage()?.removeItem(progressStorageKey(setKey));
    lastWriteFailed = false;
  } catch {
    lastWriteFailed = true;
  }
  emit();
}

export function progressWriteFailed(): boolean {
  return lastWriteFailed;
}

/** Test hook: forget the in-memory cache (simulates a page reload). */
export function clearProgressCache(): void {
  cache.clear();
  lastWriteFailed = false;
  emit();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  // Another tab changed progress: drop that set from the cache so it's re-read.
  const onStorage = (e: StorageEvent) => {
    if (e.key && e.key.startsWith(PROGRESS_KEY_PREFIX)) {
      cache.delete(e.key.slice(PROGRESS_KEY_PREFIX.length));
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export interface StudyProgressApi {
  setKey: string;
  progress: StudyProgress;
  update: (fn: (current: StudyProgress) => StudyProgress) => void;
  reset: () => void;
  /** False when the last write could not be stored (progress lasts only until the tab closes). */
  saved: boolean;
}

const NO_SET = '__none__';

/** Progress of the current notes set (or empty progress when there is no set). */
export function useStudyProgress(data: Pick<StudyData, 'createdAt'> | null): StudyProgressApi {
  const setKey = data ? studySetKey(data) : NO_SET;
  const progress = useSyncExternalStore(
    subscribe,
    () => loadProgress(setKey),
    () => loadProgress(setKey),
  );
  const saved = useSyncExternalStore(
    subscribe,
    () => !lastWriteFailed,
    () => true,
  );
  const update = useCallback(
    (fn: (current: StudyProgress) => StudyProgress) => {
      if (setKey !== NO_SET) updateProgress(setKey, fn);
    },
    [setKey],
  );
  const reset = useCallback(() => resetProgress(setKey), [setKey]);
  return useMemo(
    () => ({ setKey, progress, update, reset, saved }),
    [setKey, progress, update, reset, saved],
  );
}
