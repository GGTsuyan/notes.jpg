import { parseStudyDataDraft, type StudyData } from '@notes-jpg/shared';
import type { SessionOrigin } from '../lib/exportFiles';

/**
 * Local persistence of the StudyData draft.
 *
 * localStorage is the primary store (synchronous, so the pagehide flush works):
 * - `notesjpg:draft:v1`          current draft (StudyData JSON; the legacy v1 key, unchanged)
 * - `notesjpg:origin:v1`         where the current draft was opened from (legacy v1 key, unchanged)
 * - `notesjpg:draft:prev:v1`     ONE backup of the previous notes (see `BackupRecord`)
 * - `notesjpg:draft:corrupt:v1`  raw text of a draft that couldn't be read (moved, never deleted)
 * - `notesjpg:meta`              `{ "version": STORAGE_VERSION }` so later layouts can migrate
 *
 * When a localStorage write fails (quota), the same value goes to IndexedDB under `IDB_DRAFT_KEY`
 * / `IDB_PREV_DRAFT_KEY`; at startup the newer of the two (by `updatedAt` / `savedAt`) wins.
 */
export const DRAFT_STORAGE_KEY = 'notesjpg:draft:v1';
export const ORIGIN_STORAGE_KEY = 'notesjpg:origin:v1';
export const PREV_DRAFT_STORAGE_KEY = 'notesjpg:draft:prev:v1';
export const CORRUPT_DRAFT_STORAGE_KEY = 'notesjpg:draft:corrupt:v1';
export const STORAGE_META_KEY = 'notesjpg:meta';
/**
 * 1 = the original layout (draft + origin keys, no meta key). 2 = adds the meta key, the backup
 * slot, the corrupt slot and IndexedDB (fallback drafts + originals). v1 keys are read as they are.
 */
export const STORAGE_VERSION = 2;

/** IndexedDB keys (store `kv`, see lib/idb.ts) for drafts that didn't fit in localStorage. */
export const IDB_DRAFT_KEY = 'draft';
export const IDB_PREV_DRAFT_KEY = 'draft:prev';

export function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function parseDraftData(value: unknown): StudyData | null {
  // Draft schema: in-progress edits (e.g. a just-cleared flashcard front) survive a reload.
  const parsed = parseStudyDataDraft(value);
  return parsed.success ? parsed.data : null;
}

/** Copies the raw text to the corrupt slot, then removes it from `key` only if the copy stuck. */
function quarantine(storage: Storage, key: string, raw: string) {
  try {
    storage.setItem(CORRUPT_DRAFT_STORAGE_KEY, raw);
    if (storage.getItem(CORRUPT_DRAFT_STORAGE_KEY) === raw) storage.removeItem(key);
  } catch {
    // Can't copy it: leave it where it is rather than lose it.
  }
}

/**
 * The draft in localStorage, or null. An unreadable draft never throws and is never deleted: it is
 * moved to `CORRUPT_DRAFT_STORAGE_KEY`.
 */
export function loadDraft(storage: Storage | undefined = safeStorage()): StudyData | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(DRAFT_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let data: StudyData | null;
  try {
    data = parseDraftData(JSON.parse(raw));
  } catch {
    data = null;
  }
  if (!data) quarantine(storage, DRAFT_STORAGE_KEY, raw);
  return data;
}

/** Writes (or, for null, removes) the draft. False when it couldn't be stored (full/disabled). */
export function saveDraft(
  data: StudyData | null,
  storage: Storage | undefined = safeStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (data) storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(data));
    else storage.removeItem(DRAFT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Where the draft came from, when it was opened from a file (kept next to the draft). */
export function parseOrigin(value: unknown): SessionOrigin | null {
  const v = value as Partial<SessionOrigin> | null;
  if (
    v &&
    typeof v === 'object' &&
    typeof v.filename === 'string' &&
    typeof v.titleSlug === 'string' &&
    v.filename.length > 0 &&
    v.filename.length <= 255 &&
    v.titleSlug.length <= 200
  ) {
    return { filename: v.filename, titleSlug: v.titleSlug };
  }
  return null;
}

export function loadOrigin(storage: Storage | undefined = safeStorage()): SessionOrigin | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ORIGIN_STORAGE_KEY);
    return raw ? parseOrigin(JSON.parse(raw)) : null;
  } catch {
    return null; // ignore a corrupt value
  }
}

export function saveOrigin(
  origin: SessionOrigin | null,
  storage: Storage | undefined = safeStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (origin) storage.setItem(ORIGIN_STORAGE_KEY, JSON.stringify(origin));
    else storage.removeItem(ORIGIN_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** A draft written to IndexedDB because localStorage was full. */
export interface DraftSnapshot {
  data: StudyData;
  origin: SessionOrigin | null;
  savedAt: string;
}

export function parseDraftSnapshot(value: unknown): DraftSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<DraftSnapshot>;
  const data = parseDraftData(v.data);
  if (!data) return null;
  return {
    data,
    origin: parseOrigin(v.origin ?? null),
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
  };
}

/** True when `a` was edited later than `b` (ISO timestamps; unparsable counts as oldest). */
export function isNewer(a: string, b: string): boolean {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return (Number.isNaN(ta) ? -Infinity : ta) > (Number.isNaN(tb) ? -Infinity : tb);
}

/** The previous notes, kept when a draft is replaced by a different set. */
export interface BackupRecord {
  v: 1;
  data: StudyData;
  origin: SessionOrigin | null;
  /** When the backup was made. */
  savedAt: string;
  /** Original files written next to it (IndexedDB `originals:prev`); 0 when none were kept. */
  originals: number;
}

export function parseBackup(value: unknown): BackupRecord | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<BackupRecord>;
  if (v.v !== 1) return null;
  const data = parseDraftData(v.data);
  if (!data) return null;
  return {
    v: 1,
    data,
    origin: parseOrigin(v.origin ?? null),
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
    originals: typeof v.originals === 'number' && v.originals > 0 ? Math.floor(v.originals) : 0,
  };
}

/** The backup in localStorage. An unreadable one is ignored (left in place, never deleted). */
export function loadBackup(storage: Storage | undefined = safeStorage()): BackupRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PREV_DRAFT_STORAGE_KEY);
    return raw ? parseBackup(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveBackup(
  record: BackupRecord | null,
  storage: Storage | undefined = safeStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (record) storage.setItem(PREV_DRAFT_STORAGE_KEY, JSON.stringify(record));
    else storage.removeItem(PREV_DRAFT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Stored layout version: 1 when there's no meta key (legacy), else the recorded number. */
export function readStorageVersion(storage: Storage | undefined = safeStorage()): number {
  if (!storage) return STORAGE_VERSION;
  try {
    const raw = storage.getItem(STORAGE_META_KEY);
    if (!raw) return 1;
    const v = (JSON.parse(raw) as { version?: unknown } | null)?.version;
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 1;
  } catch {
    return 1;
  }
}

/**
 * Brings the stored layout up to `STORAGE_VERSION`. Non-destructive: v1 → v2 only records the
 * version (the v1 draft/origin keys are read as they are). A newer layout (the app was rolled
 * back) is left untouched.
 */
export function migrateStorage(storage: Storage | undefined = safeStorage()): number {
  if (!storage) return STORAGE_VERSION;
  const version = readStorageVersion(storage);
  if (version >= STORAGE_VERSION) return version;
  try {
    storage.setItem(STORAGE_META_KEY, JSON.stringify({ version: STORAGE_VERSION }));
  } catch {
    // Full or disabled: try again next time; nothing depends on it yet.
  }
  return STORAGE_VERSION;
}
