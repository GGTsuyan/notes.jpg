export type UploadKind = 'image' | 'pdf';

/** A file selected in this browser session. `url` is an object URL owned by the session store. */
export interface UploadItem {
  id: string;
  file: File;
  kind: UploadKind;
  url: string;
  /** PDF page count once the thumbnail has been rendered (undefined for images / not yet known). */
  pageCount?: number;
}

const EXT_KIND: Record<string, UploadKind> = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  pdf: 'pdf',
};

const MIME_KIND: Record<string, UploadKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'application/pdf': 'pdf',
};

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Kind of an accepted upload, or null if the type is not supported. Uses the MIME type when the
 * browser provides one and falls back to the extension (some platforms report an empty type).
 * The server re-checks magic bytes in Phase 3 — this is only for fast, friendly feedback.
 */
export function detectKind(file: Pick<File, 'name' | 'type'>): UploadKind | null {
  if (file.type) return MIME_KIND[file.type] ?? null;
  return EXT_KIND[extensionOf(file.name)] ?? null;
}

let counter = 0;
export function createId(prefix = 'f'): string {
  counter += 1;
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}-${counter}`;
}

/** Signature used to detect the same file being added twice. */
export function fileSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, '')} MB`;
}

/** Shared with the server so the downloaded file name matches the preview. */
export { slugify } from '@notes-jpg/shared';
