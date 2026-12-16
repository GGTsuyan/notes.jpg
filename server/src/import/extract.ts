import {
  EXPORT_SCHEMA_VERSION,
  LIMITS,
  StudyDataSchema,
  type ImportSource,
  type StudyData,
} from '@notes-jpg/shared';
import { HttpError } from '../errors.js';
import { HTML_DATA_ID, POLYGLOT_HTML_PREFIX } from '../exports/html.js';
import { PACKAGE_FILES } from '../exports/package.js';
import {
  DEFAULT_SAFE_ZIP_LIMITS,
  extractZipEntrySafe,
  listZipSafe,
  UnsafeZipError,
  type SafeZipEntry,
  type SafeZipLimits,
} from '../exports/zip-read.js';
import { detectFileKind } from '../upload/signature.js';

/**
 * Import (Phase 8, D70): turns a previously exported file back into StudyData WITHOUT any AI
 * and without executing anything. The file type is detected from the bytes, never the name:
 *
 *   notes.jpg (also renamed .html/.pdf/.zip)  FF D8 FF FE + COM starting with the HTML prefix
 *   package .zip                              `study-data.json` (+ `originals/*`) via a safe reader
 *   standalone .html study guide              the inert `<script type="application/json">` block
 *   study-data.json                           the JSON itself
 *
 * The JSON is located by plain byte search, decoded as strict UTF-8, size-capped, `JSON.parse`d
 * (no eval, no HTML parsing, no script runs), its `schemaVersion` checked (newer → a clear
 * "made with a newer version" error) and validated with the strict StudyData schema.
 */

export interface ImportLimits {
  /** Max bytes of the embedded study-data JSON text. */
  maxJsonBytes: number;
  /** Max originals returned. */
  maxOriginals: number;
  /** Max size of one returned original. */
  maxOriginalBytes: number;
  /** Max total size of all returned originals (they travel back as base64). */
  maxOriginalsTotalBytes: number;
  zip: SafeZipLimits;
}

export const DEFAULT_IMPORT_LIMITS: ImportLimits = {
  maxJsonBytes: 8 * 1024 * 1024,
  maxOriginals: LIMITS.maxPages,
  maxOriginalBytes: 25 * 1024 * 1024,
  maxOriginalsTotalBytes: 30 * 1024 * 1024,
  zip: DEFAULT_SAFE_ZIP_LIMITS,
};

export interface RestoredOriginal {
  name: string;
  type: 'image/jpeg' | 'image/png' | 'application/pdf';
  data: Buffer;
}

export interface ImportResult {
  data: StudyData;
  source: ImportSource;
  originals: RestoredOriginal[];
  /** Originals present in the file but not returned (limits, damage, unknown type). */
  originalsOmitted: number;
  /** Something the user should know (e.g. the package part of a notes.jpg was damaged). */
  notice?: string;
}

const NOTES_JPG_COM = Buffer.from(`${POLYGLOT_HTML_PREFIX}<!--`, 'utf8');
const DATA_OPEN = Buffer.from(`<script type="application/json" id="${HTML_DATA_ID}">`, 'utf8');
const DATA_CLOSE = Buffer.from('</script', 'utf8');
const SCHEMA_META = Buffer.from('<meta name="notesjpg-schema" content="', 'utf8');

/** True when the bytes are a notes.jpg polyglot: JPEG SOI + a COM segment opening the HTML layer. */
export function isNotesJpgExport(buf: Uint8Array): boolean {
  if (buf.length < 6 + NOTES_JPG_COM.length) return false;
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff || buf[3] !== 0xfe) return false;
  return Buffer.from(buf.buffer, buf.byteOffset + 6, NOTES_JPG_COM.length).equals(NOTES_JPG_COM);
}

export const NOT_AN_EXPORT_MESSAGE =
  'This file isn’t a notes.jpg export. To read a photo or PDF of your notes, upload it on the home page instead.';

const notAnExport = (extra = '') =>
  new HttpError(415, 'NOT_AN_EXPORT', `${NOT_AN_EXPORT_MESSAGE}${extra ? ` ${extra}` : ''}`);
const invalid = (message: string, details?: unknown) =>
  new HttpError(422, 'INVALID_EXPORT', message, details);

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** The text of the inert data block, or null when the marker isn't there. */
function findDataBlock(buf: Buffer, label: string, limits: ImportLimits): string | null {
  const start = buf.indexOf(DATA_OPEN);
  if (start < 0) return null;
  const from = start + DATA_OPEN.length;
  const end = buf.indexOf(DATA_CLOSE, from);
  if (end < 0) throw invalid(`This ${label} is damaged: its study data is cut off.`);
  if (end - from > limits.maxJsonBytes) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The study data in this file is too large.');
  }
  return decodeText(buf.subarray(from, end), label);
}

function decodeText(bytes: Uint8Array, label: string): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw invalid(`This ${label} is damaged: its study data isn’t valid text.`);
  }
}

/** `<meta name="notesjpg-schema" content="N">` if present (checked so a newer file is named as such). */
function metaSchemaVersion(buf: Buffer): number | null {
  const at = buf.indexOf(SCHEMA_META);
  if (at < 0) return null;
  const digits = /^(\d{1,6})"/.exec(
    buf.toString('latin1', at + SCHEMA_META.length, at + SCHEMA_META.length + 8),
  );
  return digits ? Number(digits[1]) : null;
}

function newerVersion(version: number) {
  return new HttpError(
    422,
    'UNSUPPORTED_EXPORT_VERSION',
    `This export was made with a newer version of notes.jpg (format ${version}). This version can open format ${EXPORT_SCHEMA_VERSION} files — update the app to open it.`,
  );
}

/** JSON.parse + version check + strict schema. Never evaluates anything. */
export function parseExportJson(text: string, label: string, limits: ImportLimits): StudyData {
  if (Buffer.byteLength(text, 'utf8') > limits.maxJsonBytes) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The study data in this file is too large.');
  }
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw invalid(`This ${label} is damaged: its study data isn’t valid JSON.`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(`This ${label} doesn’t contain notes.jpg study data.`);
  }
  const version = (value as { schemaVersion?: unknown }).schemaVersion;
  if (typeof version === 'number' && Number.isInteger(version) && version > EXPORT_SCHEMA_VERSION) {
    throw newerVersion(version);
  }
  if (version !== EXPORT_SCHEMA_VERSION) {
    throw invalid(`This ${label} has an unknown study data format version.`);
  }
  const parsed = StudyDataSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    throw invalid(
      `This ${label} contains study data that isn’t valid (${parsed.error.issues.length} problem${
        parsed.error.issues.length === 1 ? '' : 's'
      }), so it can’t be opened.`,
      issues,
    );
  }
  return parsed.data;
}

const ORIGINAL_TYPES = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
} as const;

const pageNumber = (name: string) => Number(/page-(\d+)\.[a-z]+$/i.exec(name)?.[1] ?? Infinity);

/** Original page files under `<root>originals/`, extracted within the limits. */
function restoreOriginals(
  buf: Buffer,
  entries: SafeZipEntry[],
  root: string,
  limits: ImportLimits,
): { originals: RestoredOriginal[]; omitted: number } {
  const prefix = `${root}originals/`;
  const candidates = entries
    .filter(
      (e) =>
        !e.isDirectory && e.name.startsWith(prefix) && !e.name.slice(prefix.length).includes('/'),
    )
    .sort((a, b) => pageNumber(a.name) - pageNumber(b.name) || a.name.localeCompare(b.name));
  const originals: RestoredOriginal[] = [];
  let omitted = 0;
  let total = 0;
  for (const entry of candidates) {
    if (
      originals.length >= limits.maxOriginals ||
      entry.size > limits.maxOriginalBytes ||
      total + entry.size > limits.maxOriginalsTotalBytes
    ) {
      omitted += 1;
      continue;
    }
    let data: Buffer;
    try {
      data = extractZipEntrySafe(buf, entry, limits.maxOriginalBytes);
    } catch {
      omitted += 1;
      continue;
    }
    const kind = detectFileKind(data);
    if (!kind) {
      omitted += 1;
      continue;
    }
    total += data.length;
    originals.push({ name: entry.name.slice(prefix.length), type: ORIGINAL_TYPES[kind], data });
  }
  return { originals, omitted };
}

function zipFailure(err: unknown): HttpError {
  if (err instanceof UnsafeZipError) {
    return invalid(`This ZIP file can’t be opened safely (${err.message}).`);
  }
  throw err;
}

/** The package's study data root: `study-data.json` at the top, or inside ONE top-level folder. */
function findPackageRoot(entries: SafeZipEntry[]): string | null {
  if (entries.some((e) => e.name === PACKAGE_FILES.json)) return '';
  const nested = entries.filter((e) => /^[^/]+\/study-data\.json$/.test(e.name));
  return nested.length === 1 ? nested[0]!.name.slice(0, -PACKAGE_FILES.json.length) : null;
}

function importZip(buf: Buffer, entries: SafeZipEntry[], limits: ImportLimits): ImportResult {
  const root = findPackageRoot(entries);
  if (root === null) {
    throw notAnExport('(This ZIP has no study-data.json from notes.jpg.)');
  }
  const jsonEntry = entries.find((e) => e.name === `${root}${PACKAGE_FILES.json}`)!;
  let bytes: Buffer;
  try {
    bytes = extractZipEntrySafe(buf, jsonEntry, limits.maxJsonBytes);
  } catch (err) {
    if (err instanceof UnsafeZipError && /too large/.test(err.message)) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The study data in this file is too large.');
    }
    throw zipFailure(err);
  }
  const data = parseExportJson(decodeText(bytes, 'ZIP file'), 'ZIP file', limits);
  const { originals, omitted } = restoreOriginals(buf, entries, root, limits);
  return { data, source: 'zip', originals, originalsOmitted: omitted };
}

function importNotesJpg(buf: Buffer, limits: ImportLimits): ImportResult {
  const label = 'notes.jpg file';
  const meta = metaSchemaVersion(buf);
  if (meta !== null && meta > EXPORT_SCHEMA_VERSION) throw newerVersion(meta);
  const json = findDataBlock(buf, label, limits);
  if (json === null) {
    throw invalid(
      'This notes.jpg file is damaged: its study data is missing. Try the original download again.',
    );
  }
  const data = parseExportJson(json, label, limits);
  // Originals live in the ZIP layer. The study data comes from the HTML layer, so a file whose
  // end was cut off (truncated download) still opens; only the originals are lost then.
  let entries: SafeZipEntry[] | null;
  try {
    entries = listZipSafe(buf, limits.zip);
  } catch {
    entries = null;
  }
  if (!entries) {
    return {
      data,
      source: 'notes-jpg',
      originals: [],
      originalsOmitted: 0,
      notice:
        'The original page images couldn’t be restored: the end of this file is damaged or missing.',
    };
  }
  const { originals, omitted } = restoreOriginals(buf, entries, '', limits);
  return { data, source: 'notes-jpg', originals, originalsOmitted: omitted };
}

const startsWith = (buf: Buffer, bytes: number[]) =>
  buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

/** Imports one previously exported file. Throws `HttpError` with a user-facing message. */
export function importStudyFile(
  buf: Buffer,
  limits: ImportLimits = DEFAULT_IMPORT_LIMITS,
): ImportResult {
  if (buf.length === 0) throw new HttpError(400, 'VALIDATION_ERROR', 'The file is empty.');

  if (isNotesJpgExport(buf)) return importNotesJpg(buf, limits);

  // A ZIP: local header at the start (a plain package) or an end record (any other ZIP).
  const kind = detectFileKind(buf);
  if (!kind) {
    let entries: SafeZipEntry[] | null;
    try {
      entries = listZipSafe(buf, limits.zip);
    } catch (err) {
      throw zipFailure(err);
    }
    if (entries) return importZip(buf, entries, limits);
    if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
      throw invalid('This ZIP file is damaged or incomplete, so it can’t be opened.');
    }
  }

  if (kind === 'jpeg') {
    throw notAnExport(
      'If it was a notes.jpg sent through a chat app, the app may have removed its study data — ask for the original file.',
    );
  }
  if (kind) throw notAnExport();

  // Text: a study-data.json or an HTML study guide (UTF-8, optional BOM).
  let offset = startsWith(buf, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  while (offset < buf.length && offset < 4096 && /\s/.test(String.fromCharCode(buf[offset]!))) {
    offset += 1;
  }
  const first = buf[offset];
  if (first === 0x7b /* { */) {
    if (buf.length - offset > limits.maxJsonBytes) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The study data in this file is too large.');
    }
    const data = parseExportJson(
      decodeText(buf.subarray(offset), 'JSON file'),
      'JSON file',
      limits,
    );
    return { data, source: 'json', originals: [], originalsOmitted: 0 };
  }
  if (first === 0x3c /* < */) {
    const meta = metaSchemaVersion(buf);
    if (meta !== null && meta > EXPORT_SCHEMA_VERSION) throw newerVersion(meta);
    const json = findDataBlock(buf, 'web page', limits);
    if (json === null) {
      throw notAnExport('(This web page isn’t a notes.jpg study guide.)');
    }
    const data = parseExportJson(json, 'study guide', limits);
    return { data, source: 'html', originals: [], originalsOmitted: 0 };
  }
  throw notAnExport();
}
