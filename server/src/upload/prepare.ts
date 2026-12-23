import { LIMITS } from '@notes-jpg/shared';
import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { HttpError } from '../errors.js';
import { isNotesJpgExport } from '../import/extract.js';
import { detectFileKind, type DetectedKind } from './signature.js';

/** A file as received from multer (memory storage). */
export interface UploadedFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

/** One uploaded file, validated and ready to be sent to the AI provider. */
export interface PreparedFile {
  /** Original file name (sanitised for display). */
  sourceName: string;
  kind: 'image' | 'pdf';
  mimeType: 'image/jpeg' | 'application/pdf';
  /** Compressed JPEG for images; the original bytes for PDFs. */
  data: Buffer;
  /** 1 for images, number of pages for PDFs. */
  pageCount: number;
  /** 1-based number of this file's first page within the whole upload. */
  firstPage: number;
}

/** One page of the upload, in order (PDFs expand to one entry per page). */
export interface ExpectedPage {
  /** 1-based page number across the whole upload. */
  pageNumber: number;
  /** Display name stored in `StudyData.pages[].sourceName`. */
  sourceName: string;
}

export interface PreparedUpload {
  files: PreparedFile[];
  pages: ExpectedPage[];
}

/** Long edge after compression. */
export const MAX_IMAGE_EDGE = 2000;
export const JPEG_QUALITY = 80;
/**
 * Gemini rejects inline requests above ~20 MB (base64 included). Keep a margin for the prompt
 * and JSON envelope; the check is on the base64-encoded size of all parts together.
 */
export const DEFAULT_MAX_INLINE_BYTES = 19 * 1024 * 1024;

export interface PrepareOptions {
  maxTotalPages?: number;
  maxInlineBytes?: number;
}

const EXTENSION_KINDS: Record<string, DetectedKind> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  pdf: 'pdf',
};
const MIME_KINDS: Record<string, DetectedKind> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

/**
 * Strips control characters, bidi overrides ("gpj.exe" spoofing) and path parts, and replaces
 * `<`/`>`, so the name is safe to echo back and store.
 */
export function displayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '') // controls, bidi overrides
    .replace(/</g, '‹')
    .replace(/>/g, '›') // never echo markup, even inside JSON
    .trim();
  const clipped = cleaned.length > 120 ? `${cleaned.slice(0, 117)}…` : cleaned;
  return clipped || 'file';
}

/** What the client claims the file is: the extension wins, then the MIME type. */
function declaredKind(file: UploadedFile): DetectedKind | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(file.originalname)?.[1]?.toLowerCase();
  if (ext && ext in EXTENSION_KINDS) return EXTENSION_KINDS[ext]!;
  return MIME_KINDS[file.mimetype.toLowerCase()] ?? null;
}

/** `StudyData.pages[].sourceName` for each page of a file (the client matches files by it). */
export function pageNames(name: string, pageCount: number): string[] {
  if (pageCount <= 1) return [name];
  return Array.from({ length: pageCount }, (_, i) => `${name} (page ${i + 1})`);
}

async function compressImage(file: UploadedFile, name: string): Promise<Buffer> {
  try {
    return await sharp(file.buffer, { failOn: 'error' })
      .rotate() // auto-orient from EXIF, then the orientation tag is dropped
      .resize({
        width: MAX_IMAGE_EDGE,
        height: MAX_IMAGE_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' }) // PNG transparency → white paper
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer(); // sharp strips EXIF/ICC/XMP metadata unless asked to keep it
  } catch {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      `“${name}” couldn’t be read as an image — it may be damaged. Try exporting it again.`,
    );
  }
}

async function countPdfPages(file: UploadedFile, name: string): Promise<number> {
  let count: number;
  try {
    const doc = await PDFDocument.load(file.buffer, { updateMetadata: false });
    count = doc.getPageCount();
  } catch (err) {
    // pdf-lib is compiled to ES5, so `instanceof EncryptedPDFError` is unreliable; check the text too.
    const encrypted =
      err instanceof EncryptedPDFError ||
      (err instanceof Error && /is encrypted/i.test(err.message));
    if (encrypted) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        `“${name}” is password-protected. Remove the password, then upload it again.`,
      );
    }
    count = 0;
  }
  if (count < 1) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      `“${name}” couldn’t be opened as a PDF — it may be damaged. Try saving it again.`,
    );
  }
  return count;
}

const base64Size = (bytes: number) => Math.ceil(bytes / 3) * 4;

/**
 * Validates uploaded files by content (magic bytes), compresses images, counts PDF pages and
 * enforces the total page and inline-size limits. Throws `HttpError` with a friendly message that
 * names the offending file.
 */
export async function prepareUpload(
  uploaded: readonly UploadedFile[],
  options: PrepareOptions = {},
): Promise<PreparedUpload> {
  const maxTotalPages = options.maxTotalPages ?? LIMITS.maxPages;
  const maxInlineBytes = options.maxInlineBytes ?? DEFAULT_MAX_INLINE_BYTES;

  if (uploaded.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'No files were uploaded. Add at least one page.');
  }

  // Cheap checks for every file first, so a bad file is reported before any heavy work.
  const kinds = uploaded.map((file) => {
    const name = displayName(file.originalname);
    if (file.size === 0 || file.buffer.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', `“${name}” is empty.`);
    }
    // A notes.jpg export is already study data: never send it to the AI (D70).
    if (isNotesJpgExport(file.buffer)) {
      throw new HttpError(
        415,
        'IS_EXPORT',
        `“${name}” is a notes.jpg study file, not a photo of notes. Open it with “Open a notes.jpg file” on the home page instead — it doesn’t need to be read again.`,
      );
    }
    const detected = detectFileKind(file.buffer);
    const declared = declaredKind(file);
    if (!detected || !declared) {
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', `“${name}” isn’t a JPG, PNG or PDF file.`);
    }
    if (detected !== declared) {
      throw new HttpError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        `“${name}” doesn’t match its file type. Save it again as a JPG, PNG or PDF.`,
      );
    }
    return { name, detected };
  });

  const files: PreparedFile[] = [];
  const pages: ExpectedPage[] = [];
  let nextPage = 1;
  for (const [index, file] of uploaded.entries()) {
    const { name, detected } = kinds[index]!;
    if (detected === 'pdf') {
      const pageCount = await countPdfPages(file, name);
      if (nextPage - 1 + pageCount > maxTotalPages) {
        throw tooManyPages(nextPage - 1 + pageCount, maxTotalPages, name);
      }
      files.push({
        sourceName: name,
        kind: 'pdf',
        mimeType: 'application/pdf',
        data: file.buffer,
        pageCount,
        firstPage: nextPage,
      });
      for (const [i, sourceName] of pageNames(name, pageCount).entries()) {
        pages.push({ pageNumber: nextPage + i, sourceName });
      }
      nextPage += pageCount;
    } else {
      if (nextPage > maxTotalPages) throw tooManyPages(nextPage, maxTotalPages, name);
      const data = await compressImage(file, name);
      files.push({
        sourceName: name,
        kind: 'image',
        mimeType: 'image/jpeg',
        data,
        pageCount: 1,
        firstPage: nextPage,
      });
      pages.push({ pageNumber: nextPage, sourceName: name });
      nextPage += 1;
    }
  }

  const inlineBytes = files.reduce((sum, f) => sum + base64Size(f.data.length), 0);
  if (inlineBytes > maxInlineBytes) {
    const largestPdf = files
      .filter((f) => f.kind === 'pdf')
      .sort((a, b) => b.data.length - a.data.length)[0];
    const limitMb = Math.floor((maxInlineBytes * 3) / 4 / (1024 * 1024));
    throw new HttpError(
      413,
      'PAYLOAD_TOO_LARGE',
      largestPdf
        ? `“${largestPdf.sourceName}” is too large to read in one go (about ${limitMb} MB of PDFs per upload). Split it into smaller PDFs or upload photos of the pages.`
        : `These pages are too large to read in one go. Upload fewer pages at a time.`,
    );
  }

  return { files, pages };
}

function tooManyPages(total: number, max: number, name: string) {
  return new HttpError(
    400,
    'VALIDATION_ERROR',
    `Too many pages: with “${name}” this upload has ${total} pages, and the limit is ${max} per upload.`,
  );
}
