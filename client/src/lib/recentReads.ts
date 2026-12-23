import { parseStudyDataDraft, type StudyData } from '@notes-jpg/shared';

/**
 * The last few reads of this tab, so that uploading the same pages again soon doesn't use up
 * another read (D104). Kept in sessionStorage: only in this browser, gone when the tab closes,
 * nothing on the server. Only clean reads are kept; pages with a warning are worth a new try.
 */
export const RECENT_READS_KEY = 'notesjpg:recent-reads:v1';
export const MAX_RECENT_READS = 3;
export const RECENT_READ_MS = 60 * 60_000;

interface RecentRead {
  key: string;
  at: number;
  data: StudyData;
}

function storage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function load(now: number): RecentRead[] {
  try {
    const list = JSON.parse(storage()?.getItem(RECENT_READS_KEY) ?? '[]') as RecentRead[];
    return list.filter((r) => now >= r.at && now - r.at < RECENT_READ_MS);
  } catch {
    return [];
  }
}

/** Names and full contents of the files, in order. Null when they can't be compared exactly. */
export async function readKey(files: readonly File[]): Promise<string | null> {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (!subtle) return null;
  try {
    const parts: string[] = [];
    for (const file of files) {
      const digest = new Uint8Array(await subtle.digest('SHA-256', await file.arrayBuffer()));
      parts.push(
        `${file.name}:${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}`,
      );
    }
    return JSON.stringify(parts);
  } catch {
    return null;
  }
}

/** The study set made from exactly these files a short while ago, as a new set of notes. */
export function findRecentRead(key: string | null, now = Date.now()): StudyData | null {
  const found = key === null ? undefined : load(now).find((r) => r.key === key);
  if (!found) return null;
  const parsed = parseStudyDataDraft(found.data);
  if (!parsed.success) return null;
  // Study progress and saved originals belong to a set by its creation time.
  const at = new Date(now).toISOString();
  return { ...parsed.data, createdAt: at, updatedAt: at };
}

export function rememberRead(key: string | null, data: StudyData, now = Date.now()): void {
  if (key === null || data.warnings.length > 0) return;
  if (data.pages.some((p) => p.confidence === 'low')) return;
  const list = [{ key, at: now, data }, ...load(now).filter((r) => r.key !== key)].slice(
    0,
    MAX_RECENT_READS,
  );
  // Too big for the browser's limit: keep fewer.
  while (list.length > 0) {
    try {
      storage()?.setItem(RECENT_READS_KEY, JSON.stringify(list));
      return;
    } catch {
      list.pop();
    }
  }
}
