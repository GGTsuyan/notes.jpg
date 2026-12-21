import { slugify } from '@notes-jpg/shared';
import { extensionOf } from './files';

/**
 * Recognising notes.jpg exports in the browser (Phase 8, D70), so they are opened (no AI)
 * instead of uploaded for reading. The server checks again (`/api/process` refuses a notes.jpg
 * with `IS_EXPORT`), this is for routing and quick feedback.
 */

/** FF D8 (SOI), FF FE (COM), 2 length bytes, then the HTML layer prefix + `<!--`. */
const NOTES_JPG_COM = new TextEncoder().encode(
  '<!DOCTYPE html><html><head><meta charset="utf-8"><!--',
);
const HEAD_BYTES = 6 + NOTES_JPG_COM.length;

/** Extensions of the other exports that can be opened: study guide, package, study data. */
export const OPENABLE_EXTENSIONS = ['html', 'htm', 'zip', 'json'] as const;

/** `accept` for the "Open a notes.jpg file" picker (a renamed notes.jpg may end in .pdf too). */
export const OPEN_FILE_ACCEPT =
  '.jpg,.jpeg,.html,.htm,.zip,.json,.pdf,image/jpeg,text/html,application/zip,application/json,application/pdf';

async function readHead(file: Blob, bytes: number): Promise<Uint8Array> {
  const slice = file.slice(0, bytes);
  if (typeof slice.arrayBuffer === 'function') return new Uint8Array(await slice.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(slice);
  });
}

/** True for the bytes of a notes.jpg (under any extension). */
export function isNotesJpgBytes(head: Uint8Array): boolean {
  if (head.length < HEAD_BYTES) return false;
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff || head[3] !== 0xfe) return false;
  return NOTES_JPG_COM.every((b, i) => head[6 + i] === b);
}

export async function isNotesJpgFile(file: Blob): Promise<boolean> {
  try {
    return isNotesJpgBytes(await readHead(file, HEAD_BYTES));
  } catch {
    return false;
  }
}

/** An export to open rather than a page to read: a notes.jpg by content, or .html/.zip/.json. */
export async function isOpenableExport(file: File): Promise<boolean> {
  if ((OPENABLE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name))) return true;
  return isNotesJpgFile(file);
}

/** Splits dropped/picked files into exports (open, no AI) and pages (upload, read by AI). */
export async function splitExports(files: readonly File[]): Promise<{
  exports: File[];
  pages: File[];
}> {
  const flags = await Promise.all(files.map(isOpenableExport));
  return {
    exports: files.filter((_, i) => flags[i]),
    pages: files.filter((_, i) => !flags[i]),
  };
}

/** Where the current session came from, when it was opened from a file. */
export interface SessionOrigin {
  /** File name as opened, e.g. `biology-notes.jpg`. */
  filename: string;
  /** `slugify(title)` at the time it was opened. */
  titleSlug: string;
}

/** `biology-notes` → `{ stem: 'biology-notes', version: 1 }`; `x-v3` → `{ stem: 'x', version: 3 }`. */
export function parseVersionedName(base: string): { stem: string; version: number } {
  const m = /^(.*?)-v(\d{1,4})$/.exec(base);
  return m && m[1] ? { stem: m[1], version: Number(m[2]) } : { stem: base, version: 1 };
}

const EXPORT_ENDING = /\.(jpe?g|html?|pdf|zip|json)$/i;
/** "name (1)" (Chrome, Firefox, Safari, Android), "name copy" / "name copy 2" (macOS Finder). */
const COPY_SUFFIX = /(\s*\(\d{1,3}\)|\s+copy(\s+\d{1,3})?)$/i;

/**
 * The opened file's name without its endings or the browser's "(1)" / "copy" suffix:
 * `biology-notes-v2 (1).jpg` → `biology-notes-v2`, `biology-notes.html.jpg` (a rename that kept
 * the hidden ending) → `biology-notes`. Other dots stay (`ch.3 notes.jpg` → `ch.3 notes`).
 */
export function openedBaseName(filename: string): string {
  let base = filename.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = base.replace(EXPORT_ENDING, '').replace(COPY_SUFFIX, '').trim();
    if (next === base || next === '') break;
    base = next;
  }
  return base;
}

/**
 * File name (without extension) for a new export. A session opened from `biology-notes.jpg`
 * exports as `biology-notes-v2` (then `-v3`… when a `-v2` is opened), so the original is never
 * overwritten. If the student retitles the notes, the new title's slug is used instead.
 */
export function exportBaseName(title: string, origin: SessionOrigin | null): string {
  const slug = slugify(title);
  if (!origin) return slug;
  const opened = slugify(openedBaseName(origin.filename));
  const { stem, version } = parseVersionedName(opened);
  if (slug === origin.titleSlug || slug === opened || slug === stem) {
    return `${stem}-v${version + 1}`;
  }
  return slug;
}
