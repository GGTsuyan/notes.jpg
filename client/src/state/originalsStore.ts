import { createId, detectKind, type UploadItem } from '../lib/files';
import type { KeyValueStore } from '../lib/idb';

/**
 * Original page files of the session, kept in IndexedDB so a reload still has them for the
 * review photos and the export package (DECISIONS D23 kept them in memory only).
 *
 * One record per slot: `originals` (current session) and `originals:prev` (the recoverable
 * previous notes, see draft.ts). A record lists uploads (in page order) then kept originals, each
 * with its Blob. `setKey` is the `createdAt` of the notes the files belong to (null while there are
 * only uploads), so files are never attached to a different notes set.
 */
export const ORIGINALS_KEY = 'originals';
export const PREV_ORIGINALS_KEY = 'originals:prev';
export const ORIGINALS_RECORD_VERSION = 1;

export type OriginalRole = 'upload' | 'kept';

export interface StoredOriginal {
  role: OriginalRole;
  name: string;
  type: string;
  lastModified: number;
  pageCount?: number;
  /** `UploadItem.imported` (absent in records saved before it existed). */
  importedIndex?: number;
  importedTotal?: number;
  blob: Blob;
}

export interface OriginalsRecord {
  v: typeof ORIGINALS_RECORD_VERSION;
  setKey: string | null;
  savedAt: string;
  items: StoredOriginal[];
}

export function toOriginalsRecord(
  files: readonly UploadItem[],
  kept: readonly UploadItem[],
  setKey: string | null,
  savedAt = new Date().toISOString(),
): OriginalsRecord {
  const entry = (item: UploadItem, role: OriginalRole): StoredOriginal => ({
    role,
    name: item.file.name,
    type: item.file.type,
    lastModified: item.file.lastModified,
    ...(item.pageCount !== undefined ? { pageCount: item.pageCount } : {}),
    ...(item.imported
      ? { importedIndex: item.imported.index, importedTotal: item.imported.total }
      : {}),
    blob: item.file,
  });
  return {
    v: ORIGINALS_RECORD_VERSION,
    setKey,
    savedAt,
    items: [...files.map((f) => entry(f, 'upload')), ...kept.map((f) => entry(f, 'kept'))],
  };
}

function isStoredOriginal(value: unknown): value is StoredOriginal {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<StoredOriginal>;
  return (
    (v.role === 'upload' || v.role === 'kept') &&
    typeof v.name === 'string' &&
    typeof v.type === 'string' &&
    typeof v.lastModified === 'number' &&
    (v.pageCount === undefined || typeof v.pageCount === 'number') &&
    (v.importedIndex === undefined || typeof v.importedIndex === 'number') &&
    (v.importedTotal === undefined || typeof v.importedTotal === 'number') &&
    typeof Blob !== 'undefined' &&
    v.blob instanceof Blob
  );
}

/** A stored record, or null for anything unexpected (never throws). */
export function parseOriginalsRecord(value: unknown): OriginalsRecord | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<OriginalsRecord>;
  if (v.v !== ORIGINALS_RECORD_VERSION || !Array.isArray(v.items)) return null;
  if (v.setKey !== null && typeof v.setKey !== 'string') return null;
  const items = v.items.filter(isStoredOriginal);
  return {
    v: ORIGINALS_RECORD_VERSION,
    setKey: v.setKey ?? null,
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
    items,
  };
}

export interface RestoredOriginals {
  files: UploadItem[];
  keptOriginals: UploadItem[];
}

/** Turns a record back into session items with fresh object URLs (owned by the session). */
export function fromOriginalsRecord(record: OriginalsRecord): RestoredOriginals {
  const files: UploadItem[] = [];
  const keptOriginals: UploadItem[] = [];
  for (const entry of record.items) {
    const file =
      entry.blob instanceof File &&
      entry.blob.name === entry.name &&
      entry.blob.lastModified === entry.lastModified
        ? entry.blob
        : new File([entry.blob], entry.name, {
            type: entry.type,
            lastModified: entry.lastModified,
          });
    const kind = detectKind(file);
    if (!kind) continue;
    const item: UploadItem = {
      id: createId(),
      file,
      kind,
      url: URL.createObjectURL(file),
      ...(entry.pageCount !== undefined ? { pageCount: entry.pageCount } : {}),
      ...(entry.importedIndex !== undefined && entry.importedTotal !== undefined
        ? { imported: { index: entry.importedIndex, total: entry.importedTotal } }
        : {}),
    };
    (entry.role === 'upload' ? files : keptOriginals).push(item);
  }
  return { files, keptOriginals };
}

/** Writes (or, for no files, removes) one slot. Rejects on IndexedDB errors such as quota. */
export async function writeOriginals(
  store: KeyValueStore,
  key: string,
  record: OriginalsRecord,
): Promise<void> {
  if (record.items.length === 0) await store.delete(key);
  else await store.set(key, record);
}

export async function readOriginals(
  store: KeyValueStore,
  key: string,
): Promise<OriginalsRecord | null> {
  return parseOriginalsRecord(await store.get(key));
}
