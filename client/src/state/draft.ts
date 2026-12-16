import { parseStudyDataDraft, type StudyData } from '@notes-jpg/shared';
import type { SessionOrigin } from '../lib/exportFiles';

/** localStorage key for the StudyData draft. Files themselves can't be persisted. */
export const DRAFT_STORAGE_KEY = 'notesjpg:draft:v1';

export function loadDraft(storage: Storage | undefined = safeStorage()): StudyData | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    // Draft schema: in-progress edits (e.g. a just-cleared flashcard front) survive a reload.
    const parsed = parseStudyDataDraft(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveDraft(data: StudyData | null, storage: Storage | undefined = safeStorage()) {
  if (!storage) return;
  try {
    if (data) storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(data));
    else storage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Storage full or disabled (private mode): the draft simply isn't kept across reloads.
  }
}

/** Where the draft came from, when it was opened from a file (kept next to the draft). */
export const ORIGIN_STORAGE_KEY = 'notesjpg:origin:v1';

export function loadOrigin(storage: Storage | undefined = safeStorage()): SessionOrigin | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ORIGIN_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<SessionOrigin> | null;
    if (
      value &&
      typeof value.filename === 'string' &&
      typeof value.titleSlug === 'string' &&
      value.filename.length > 0 &&
      value.filename.length <= 255 &&
      value.titleSlug.length <= 200
    ) {
      return { filename: value.filename, titleSlug: value.titleSlug };
    }
  } catch {
    // ignore a corrupt value
  }
  return null;
}

export function saveOrigin(
  origin: SessionOrigin | null,
  storage: Storage | undefined = safeStorage(),
) {
  if (!storage) return;
  try {
    if (origin) storage.setItem(ORIGIN_STORAGE_KEY, JSON.stringify(origin));
    else storage.removeItem(ORIGIN_STORAGE_KEY);
  } catch {
    // Storage full or disabled.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
