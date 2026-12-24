import zlib from 'node:zlib';
import sharp, { type Metadata } from 'sharp';
import { StudyDataSchema, type StudyData } from '@notes-jpg/shared';
import { cleanZipBody, cleanZlibStream, findCommentTerminator } from './comment-safe.js';
import { coverSvg, renderSvgJpeg } from './cover.js';
import { HTML_DATA_ID, POLYGLOT_HTML_PREFIX, renderPolyglotHtmlLayer } from './html.js';
import { buildPackageEntries, PACKAGE_FILES, type OriginalFile } from './package.js';
import {
  formatPdfTail,
  formatXrefTable,
  parseClassicXref,
  splitPdf,
  type SplitPdf,
  type XrefEntry,
} from './pdf-split.js';
import { renderPdf } from './pdf.js';
import { releaseBuffer } from './release.js';
import { prepareZip, ZIP_LIMITS, type ZipEntry } from './zip.js';
import { readZip } from './zip-read.js';

/**
 * notes.jpg — the flagship file (D43–D52, D65–D68). ONE file that is at the same time:
 *
 *   JPEG  the cover card            (readers stop at EOI)
 *   HTML  the offline study guide   (binary parts hidden in comments)
 *   PDF   the printable reviewer    (header in the first 1024 bytes, xref at the end)
 *   ZIP   the complete package      (central directory + EOCD at the end)
 *
 * Byte layout:
 *
 *   FF D8                         SOI
 *   FF FE len  COM                `<!DOCTYPE html><html><head><meta charset="utf-8">` + `<!--`
 *                                 + `\n%PDF-1.7\n%âãÏÓ\n`
 *   cover JPEG minus SOI/APPn     DQT, SOF, DHT, SOS, scan data, FF D9 (EOI)
 *   `-->` head + body `</html>\n<!--`   the study app (renderPolyglotHtmlLayer)
 *   PDF objects                   offsets in the xref are relative to `%PDF-` (D45)
 *   ZIP local entries + central directory (absolute offsets, D46)
 *   ZIP EOCD                      comment = `\n` + PDF xref + trailer + startxref + %%EOF
 *
 * Invariants (checked by {@link verifyNotesJpg} before anything is returned):
 * - no `-->` / `--!>` between the COM's `<!--` and the app's `-->` (JPEG data; D47) — the
 *   cover is re-encoded at another quality until clean;
 * - no `-->` / `--!>` anywhere after the app's final `<!--` (PDF + ZIP; D52) — PDF streams and
 *   ZIP entries that would contain one are re-encoded (comment-safe.ts), with bounded layout
 *   retries for the few header bytes we don't choose;
 * - `%PDF-` and `<meta charset>` within the first 1024 bytes; startxref and every xref offset
 *   point at the right bytes; the EOCD comment runs exactly to the end of the file (≤ 65535).
 */

export class PolyglotError extends Error {
  override name = 'PolyglotError';
}

/** Test hooks: tests force collisions to exercise every retry path. Never used in production. */
export interface NotesJpgHooks {
  /** Replaces each encoded cover JPEG (attempt = 0, 1, …). */
  cover?: (jpeg: Buffer, attempt: number) => Buffer;
  /** Replaces the split PDF before streams are checked and the PDF is relocated. */
  pdf?: (split: SplitPdf, attempt: number) => SplitPdf;
  /** Replaces the package entries. */
  entries?: (entries: ZipEntry[]) => ZipEntry[];
}

export interface NotesJpgOptions {
  /** Cover JPEG encodings to try (default 12). */
  maxCoverAttempts?: number;
  /** Full layouts (different ZIP encodings) to try (default 6). */
  maxLayoutAttempts?: number;
  /**
   * Where the PDF xref table goes: in the ZIP comment (D44), right after the PDF objects
   * (`before-zip`, for reviewers with too many objects), or `auto` (default: comment if it fits).
   */
  pdfXref?: 'auto' | 'comment' | 'before-zip';
  /** The compressed reviewer (`hexInfo: true`) if it is already rendered (D107). */
  reviewerPdf?: Buffer;
  /** Free the originals once they are in the file, before it is checked (D107). */
  takeOriginals?: boolean;
  hooks?: NotesJpgHooks;
}

export interface NotesJpgStats {
  coverAttempts: number;
  coverQuality: number;
  /** 0 = compressed PDF was clean or fixed by re-encoding streams; 1 = uncompressed PDF. */
  pdfAttempts: number;
  /** PDF streams re-encoded to remove a comment terminator. */
  rewrittenPdfStreams: number;
  layoutAttempts: number;
  /** ZIP entries that needed something other than the normal encoding. */
  zipFallbacks: number;
  /** True when the PDF xref + trailer are in the ZIP comment (the normal D44 layout). */
  xrefInComment: boolean;
}

export interface NotesJpgResult {
  file: Buffer;
  stats: NotesJpgStats;
  report: NotesJpgReport;
}

/** Cover qualities tried in order (each produces different scan bytes). */
const COVER_QUALITIES = [86, 85, 87, 84, 88, 83, 89, 82, 90, 81, 80, 91, 79, 92, 78, 93];

const latin1 = (s: string) => Buffer.from(s, 'latin1');

/** The PDF header written inside the COM segment (after the HTML prefix). */
export function comPayload(pdfVersion: string): Buffer {
  return Buffer.from(`${POLYGLOT_HTML_PREFIX}<!--\n%PDF-${pdfVersion}\n%âãÏÓ\n`, 'utf8');
}

/** JPEG bytes after SOI and any APPn segments (JFIF, EXIF, ICC…), starting at the next marker. */
export function jpegBody(jpeg: Buffer): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new PolyglotError('Cover is not a JPEG');
  let i = 2;
  while (jpeg[i] === 0xff && jpeg[i + 1]! >= 0xe0 && jpeg[i + 1]! <= 0xef) {
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
  if (jpeg[i] !== 0xff) throw new PolyglotError('Malformed cover JPEG');
  if (jpeg[jpeg.length - 2] !== 0xff || jpeg[jpeg.length - 1] !== 0xd9) {
    throw new PolyglotError('Cover JPEG does not end with EOI');
  }
  return jpeg.subarray(i);
}

/** SOI + COM(payload) + body. */
function jpegWithCom(payload: Buffer, body: Buffer): Buffer {
  if (payload.length + 2 > 0xffff) throw new PolyglotError('COM segment too long');
  const com = Buffer.alloc(4);
  com.writeUInt16BE(0xfffe, 0);
  com.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), com, payload, body]);
}

// ---------------------------------------------------------------------------------------------
// PDF: re-encode FlateDecode streams that contain a comment terminator

interface PdfObjectSlice {
  entry: XrefEntry;
  start: number; // within bodyBlock
  end: number;
}

function objectSlices(split: SplitPdf): PdfObjectSlice[] {
  const inUse = split.xrefEntries.filter((e) => e.inUse).sort((a, b) => a.offset - b.offset);
  return inUse.map((entry, i) => ({
    entry,
    start: entry.offset - split.firstObjOffset,
    end:
      i + 1 < inUse.length ? inUse[i + 1]!.offset - split.firstObjOffset : split.bodyBlock.length,
  }));
}

/**
 * Returns a SplitPdf whose object block contains no `-->`/`--!>`: every `/FlateDecode` stream
 * that contains one is inflated and re-deflated with `cleanZlibStream`, `/Length` is updated
 * and all offsets are recomputed. Throws if a terminator is outside such a stream.
 */
export function scrubPdfBody(split: SplitPdf): { split: SplitPdf; rewritten: number } {
  if (findCommentTerminator(split.bodyBlock) < 0) return { split, rewritten: 0 };
  const slices = objectSlices(split);
  const gapStart = slices.length > 0 ? slices[0]!.start : split.bodyBlock.length;
  if (gapStart !== 0 || findCommentTerminator(split.bodyBlock.subarray(0, gapStart)) >= 0) {
    throw new PolyglotError('PDF has data outside its objects');
  }
  const parts: Buffer[] = [];
  const offsets = new Map<number, number>();
  let pos = 0;
  let rewritten = 0;
  for (const slice of slices) {
    let bytes = split.bodyBlock.subarray(slice.start, slice.end);
    if (findCommentTerminator(bytes) >= 0) {
      bytes = rewriteStreamObject(bytes, slice.entry.objectNumber);
      rewritten++;
    }
    offsets.set(slice.entry.objectNumber, split.firstObjOffset + pos);
    parts.push(bytes);
    pos += bytes.length;
  }
  const bodyBlock = Buffer.concat(parts);
  // Object boundaries: "endobj\n" + "N 0 obj" can't form a terminator, but check the whole block.
  if (findCommentTerminator(bodyBlock) >= 0) {
    throw new PolyglotError('PDF still contains a comment terminator after re-encoding');
  }
  return {
    split: {
      ...split,
      bodyBlock,
      xrefOffset: split.firstObjOffset + bodyBlock.length,
      xrefEntries: split.xrefEntries.map((e) =>
        e.inUse ? { ...e, offset: offsets.get(e.objectNumber)! } : e,
      ),
    },
    rewritten,
  };
}

function rewriteStreamObject(bytes: Buffer, objectNumber: number): Buffer {
  const text = bytes.toString('latin1');
  const streamKw = /\bstream\r?\n/.exec(text);
  if (!streamKw)
    throw new PolyglotError(`PDF object ${objectNumber} contains "-->" outside a stream`);
  const dict = text.slice(0, streamKw.index);
  const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
  if (!length || !/\/Filter\s*\/FlateDecode\b/.test(dict) || /\/DecodeParms\b/.test(dict)) {
    throw new PolyglotError(`PDF object ${objectNumber}: stream can't be re-encoded`);
  }
  const dataStart = streamKw.index + streamKw[0].length;
  const dataEnd = dataStart + Number(length[1]);
  const after = text.slice(dataEnd);
  if (!/^\r?\n?endstream/.test(after)) {
    throw new PolyglotError(`PDF object ${objectNumber}: /Length does not match its stream`);
  }
  const terminator = findCommentTerminator(bytes);
  const inHead = findCommentTerminator(bytes.subarray(0, dataStart + 3)) >= 0;
  const inTail = findCommentTerminator(bytes.subarray(dataEnd - 3)) >= 0;
  if (
    terminator < 0 ||
    (inHead && terminator + 3 < dataStart) ||
    (inTail && terminator >= dataEnd)
  ) {
    throw new PolyglotError(`PDF object ${objectNumber} contains "-->" outside its stream data`);
  }
  const data = zlib.inflateSync(bytes.subarray(dataStart, dataEnd));
  const clean = cleanZlibStream(data);
  const head = dict.replace(/\/Length\s+\d+/, `/Length ${clean.length}`) + streamKw[0];
  return Buffer.concat([latin1(head), clean, bytes.subarray(dataEnd)]);
}

// ---------------------------------------------------------------------------------------------
// Assembler

/** Builds notes.jpg and returns the bytes (see module doc). */
export async function buildNotesJpg(
  data: StudyData,
  originals: readonly OriginalFile[] = [],
  options: NotesJpgOptions = {},
): Promise<Buffer> {
  return (await assembleNotesJpg(data, originals, options)).file;
}

/** Like {@link buildNotesJpg} but also returns retry statistics and the verification report. */
export async function assembleNotesJpg(
  input: StudyData,
  originals: readonly OriginalFile[] = [],
  options: NotesJpgOptions = {},
): Promise<NotesJpgResult> {
  const data = StudyDataSchema.parse(input);
  const hooks = options.hooks ?? {};
  const maxCover = Math.min(options.maxCoverAttempts ?? 12, COVER_QUALITIES.length);
  const maxLayout = options.maxLayoutAttempts ?? 6;

  // --- HTML layer
  const layer = renderPolyglotHtmlLayer(data);
  const afterImage = Buffer.from(layer.afterImage, 'utf8');
  if (
    !layer.afterImage.startsWith('-->') ||
    !layer.afterImage.endsWith('</html>\n<!--') ||
    findCommentTerminator(afterImage, 1) >= 0
  ) {
    throw new PolyglotError('HTML layer must contain exactly one comment close at its start');
  }

  // --- PDF layer (rendered first: its header version goes into the COM segment)
  let pdfAttempts = 0;
  let rewrittenPdfStreams = 0;
  let split: SplitPdf | null = null;
  // The compressed reviewer is rendered ONCE and also becomes the package's reviewer.pdf
  // (rendering the PDF dominated build time; D78).
  let reviewerPdf: Buffer | undefined;
  for (const compress of [true, false]) {
    const rendered =
      (compress && options.reviewerPdf) || (await renderPdf(data, { compress, hexInfo: true }));
    if (compress) reviewerPdf = rendered;
    let candidate = splitPdf(rendered);
    if (hooks.pdf) candidate = hooks.pdf(candidate, pdfAttempts);
    try {
      const scrubbed = scrubPdfBody(candidate);
      split = scrubbed.split;
      rewrittenPdfStreams = scrubbed.rewritten;
      break;
    } catch (err) {
      if (!(err instanceof PolyglotError)) throw err;
      pdfAttempts++;
    }
  }
  if (!split) throw new PolyglotError('Could not make the PDF layer free of "-->"');

  // --- JPEG layer
  const payload = comPayload(split.headerVersion);
  const commentOpen = 4 + 2 + POLYGLOT_HTML_PREFIX.length; // SOI + FF FE len + prefix
  const svg = coverSvg(data);
  let jpegPart: Buffer | null = null;
  let coverAttempts = 0;
  let coverQuality = 0;
  for (; coverAttempts < maxCover && !jpegPart; coverAttempts++) {
    const quality = COVER_QUALITIES[coverAttempts]!;
    let jpeg = await renderSvgJpeg(svg, quality);
    if (hooks.cover) jpeg = hooks.cover(jpeg, coverAttempts);
    const candidate = jpegWithCom(payload, jpegBody(jpeg));
    // From just after the COM's "<!--" to the end of the JPEG (the app's "-->" follows).
    if (findCommentTerminator(candidate, commentOpen + 2) < 0) {
      jpegPart = candidate;
      coverQuality = quality;
    }
  }
  if (!jpegPart) {
    throw new PolyglotError(`Cover JPEG contained "-->" in ${coverAttempts} encodings`);
  }

  // --- Layout: HTML after the image, PDF objects, then the ZIP with the PDF tail as comment.
  let entries = await buildPackageEntries(data, originals, { pdf: reviewerPdf });
  if (hooks.entries) entries = hooks.entries(entries);
  const head = Buffer.concat([jpegPart, afterImage]);
  const headerPos = head.indexOf(latin1('%PDF-'));
  const pdfStart = head.length;
  const shift = pdfStart - headerPos - split.firstObjOffset;
  const date = new Date(data.updatedAt);
  // D44: the xref table + trailer live in the ZIP comment. A comment holds ≤ 65535 bytes
  // (~3000 objects); a bigger reviewer keeps its xref + trailer right after its objects and
  // the comment only says where it is ("startxref N %%EOF") — see D67.
  const fullTail = formatPdfTail(split, shift, 9_999_999_999).length + 1;
  const xrefInComment =
    options.pdfXref === 'comment' ||
    (options.pdfXref !== 'before-zip' && fullTail <= ZIP_LIMITS.maxCommentBytes);
  const xrefBlock = xrefInComment
    ? Buffer.alloc(0)
    : latin1(`${formatXrefTable(split.xrefEntries, shift)}trailer\n${split.trailerDict}\n`);
  const zipStart = pdfStart + split.bodyBlock.length + xrefBlock.length;

  let lastProblem = '';
  for (let attempt = 0; attempt < maxLayout; attempt++) {
    let fallbacks = 0;
    const zip = prepareZip(entries, {
      baseOffset: zipStart,
      date,
      encode: (bytes) => {
        const enc = cleanZipBody(bytes, attempt);
        if (!enc.normal) fallbacks++;
        return enc;
      },
    });
    const tail = xrefInComment
      ? // the tail starts with "\n", so the xref keyword is 1 byte into the comment
        latin1(`\n${formatPdfTail(split, shift, zip.commentOffset + 1 - headerPos)}`)
      : latin1(`\nstartxref\n${pdfStart + split.bodyBlock.length - headerPos}\n%%EOF\n`);
    if (tail.length > ZIP_LIMITS.maxCommentBytes) {
      throw new PolyglotError('The reviewer has too many PDF objects for notes.jpg');
    }
    const file = Buffer.concat([head, split.bodyBlock, xrefBlock, ...zip.finishParts(tail)]);
    // Everything after the app's final "<!--" (start 2 bytes early: "--" + next byte).
    const hit = findCommentTerminator(file, pdfStart - 2);
    if (hit >= 0) {
      lastProblem = `"-->" at byte ${hit} (${hit < zipStart ? 'PDF' : 'ZIP'})`;
      continue;
    }
    if (options.takeOriginals) for (const o of originals) releaseBuffer(o.data);
    const report = await verifyNotesJpg(file);
    return {
      file,
      report,
      stats: {
        coverAttempts,
        coverQuality,
        pdfAttempts,
        rewrittenPdfStreams,
        layoutAttempts: attempt + 1,
        zipFallbacks: fallbacks,
        xrefInComment,
      },
    };
  }
  throw new PolyglotError(
    `Could not lay out notes.jpg without a comment terminator: ${lastProblem}`,
  );
}

// ---------------------------------------------------------------------------------------------
// Verifier

export class NotesJpgVerifyError extends Error {
  override name = 'NotesJpgVerifyError';
}

export interface NotesJpgReport {
  bytes: number;
  jpeg: { width: number; height: number; end: number };
  html: { start: number; end: number; data: StudyData };
  pdf: {
    headerPos: number;
    version: string;
    xrefPos: number;
    xrefInComment: boolean;
    objects: number;
    root: number;
  };
  zip: {
    start: number;
    entries: { name: string; size: number; compressedMethod: number }[];
    commentLength: number;
  };
}

function fail(message: string): never {
  throw new NotesJpgVerifyError(message);
}

/** End offset (after FF D9) of the JPEG that starts at byte 0, walking its segments. */
export function jpegEnd(buf: Buffer): number {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) fail('JPEG: missing SOI');
  let i = 2;
  for (;;) {
    if (i + 4 > buf.length || buf[i] !== 0xff) fail(`JPEG: expected a marker at byte ${i}`);
    const marker = buf[i + 1]!;
    if (marker === 0xd9) return i + 2;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
    if (marker === 0xda) {
      // Entropy-coded data: skip stuffed bytes (FF 00) and restart markers (FF D0–D7).
      while (i + 1 < buf.length) {
        if (buf[i] === 0xff) {
          const next = buf[i + 1]!;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
            i += next === 0xff ? 1 : 2;
            continue;
          }
          break;
        }
        i++;
      }
    }
  }
}

const DATA_OPEN = `<script type="application/json" id="${HTML_DATA_ID}">`;

/**
 * Extracts and validates the StudyData embedded in a notes.jpg file or a study-guide `.html`
 * WITHOUT executing anything (D11, D50). Returns null if the marker isn't present.
 * Phase 8 (import) reuses this.
 */
export function extractEmbeddedStudyData(bytes: Buffer): StudyData | null {
  const marker = Buffer.from(DATA_OPEN, 'utf8');
  const start = bytes.indexOf(marker);
  if (start < 0) return null;
  const end = bytes.indexOf(Buffer.from('</script>', 'utf8'), start + marker.length);
  if (end < 0) return null;
  const json = bytes.subarray(start + marker.length, end).toString('utf8');
  return StudyDataSchema.parse(JSON.parse(json));
}

const canonical = (d: StudyData) => JSON.stringify(StudyDataSchema.parse(d));

/**
 * Re-parses all four layers of a notes.jpg file and checks every invariant. Throws
 * `NotesJpgVerifyError` (or a parser error) on the first problem; returns a report otherwise.
 */
export async function verifyNotesJpg(buf: Buffer): Promise<NotesJpgReport> {
  // --- JPEG
  if (buf.readUInt16BE(2) !== 0xfffe) fail('JPEG: the first segment is not the COM segment');
  const comLen = buf.readUInt16BE(4);
  const com = buf.subarray(6, 4 + comLen);
  const prefix = Buffer.from(`${POLYGLOT_HTML_PREFIX}<!--`, 'utf8');
  if (!com.subarray(0, prefix.length).equals(prefix)) fail('COM does not start the HTML layer');
  const end = jpegEnd(buf);
  let meta: Metadata;
  try {
    meta = await sharp(buf).metadata();
    // Full decode of the whole file, trailing PDF/ZIP bytes included (as viewers see it).
    await sharp(buf).raw().toBuffer();
  } catch (err) {
    fail(`JPEG does not decode: ${(err as Error).message}`);
  }
  if (meta.format !== 'jpeg' || !meta.width || !meta.height) fail('JPEG: bad metadata');

  // --- HTML
  const commentOpen = 6 + prefix.length - 4;
  if (findCommentTerminator(buf, commentOpen + 2, end) >= 0) {
    fail('HTML: "-->" inside the JPEG data');
  }
  if (buf.toString('latin1', end, end + 3) !== '-->') fail('HTML: the app must follow the EOI');
  const closeTag = Buffer.from('</html>\n<!--', 'utf8');
  const htmlClose = buf.indexOf(closeTag, end);
  if (htmlClose < 0) fail('HTML: missing "</html>\\n<!--"');
  const htmlEnd = htmlClose + closeTag.length;
  if (findCommentTerminator(buf, end + 1, htmlEnd) >= 0) fail('HTML: unexpected comment close');
  if (findCommentTerminator(buf, htmlEnd - 2) >= 0) {
    fail('HTML: "-->" after the final "<!--" (PDF/ZIP data would show as text)');
  }
  if (buf[htmlEnd] === 0x3e || (buf[htmlEnd] === 0x2d && buf[htmlEnd + 1] === 0x3e)) {
    fail('HTML: "<!-->" closes the trailing comment');
  }
  const charset = buf.indexOf('<meta charset="utf-8">', 0, 'latin1');
  if (charset < 0 || charset > 1024 - 22) {
    fail('HTML: <meta charset> not in the first 1024 bytes');
  }
  const htmlData = extractEmbeddedStudyData(buf.subarray(end, htmlEnd));
  if (!htmlData) fail('HTML: embedded study data not found');

  // --- ZIP (read first: its first local header bounds the PDF block)
  const zip = readZip(buf);
  if (zip.entries.length === 0) fail('ZIP: no entries');
  const zipStart = Math.min(...zip.entries.map((e) => e.localOffset));

  // --- PDF
  const headerPos = buf.indexOf(latin1('%PDF-'));
  if (headerPos < 0 || headerPos > 1024 - 8) fail('PDF: %PDF- not in the first 1024 bytes');
  if (headerPos > 4 + comLen) fail('PDF: header outside the COM segment');
  const version = /^%PDF-(\d\.\d)/.exec(buf.toString('latin1', headerPos, headerPos + 8))?.[1];
  if (!version) fail('PDF: bad header');
  // Only the parts that are parsed become strings: the file may carry 50 MB of originals.
  const eof = /startxref\n(\d+)\n%%EOF\n$/.exec(buf.toString('latin1', buf.length - 64));
  if (!eof) fail('PDF: missing startxref/%%EOF at EOF');
  const xrefPos = Number(eof[1]);
  const xrefAt = headerPos + xrefPos;
  // The table and trailer end before the first ZIP entry, or before startxref in the comment.
  const xrefText = buf.toString(
    'latin1',
    xrefAt,
    xrefAt < zipStart ? zipStart : buf.length - eof[0].length,
  );
  const { entries: xref, trailerDict, trailerEnd } = parseClassicXref(xrefText, 0, xrefText.length);
  const size = Number(/\/Size\s+(\d+)/.exec(trailerDict)?.[1] ?? -1);
  const root = Number(/\/Root\s+(\d+)\s+\d+\s+R/.exec(trailerDict)?.[1] ?? -1);
  if (xref[0]?.objectNumber !== 0 || size !== xref.length) fail('PDF: /Size mismatch');
  let objects = 0;
  for (const e of xref) {
    if (!e.inUse) continue;
    const at = headerPos + e.offset;
    if (at < htmlEnd || at >= zipStart) {
      fail(`PDF: object ${e.objectNumber} is outside the PDF block`);
    }
    if (
      !new RegExp(`^${e.objectNumber} ${e.generation} obj\\b`).test(
        buf.toString('latin1', at, at + 24),
      )
    ) {
      fail(`PDF: xref entry for object ${e.objectNumber} does not point at it`);
    }
    objects++;
  }
  if (!xref.some((e) => e.inUse && e.objectNumber === root)) fail('PDF: /Root is missing');

  // --- ZIP contents
  const commentStart = buf.length - zip.comment.length;
  const xrefInComment = xrefAt === commentStart + 1;
  if (!xrefInComment) {
    // D67 layout: xref + trailer right before the first ZIP entry, comment = startxref only.
    if (xrefAt < htmlEnd || xrefAt + trailerEnd + 1 !== zipStart) {
      fail('PDF: the xref is misplaced');
    }
    if (!/^\nstartxref\n\d+\n%%EOF\n$/.test(zip.comment.toString('latin1'))) {
      fail('PDF: unexpected ZIP comment');
    }
  }
  if (zip.comment.length > ZIP_LIMITS.maxCommentBytes) fail('ZIP: comment too long');
  const names = zip.entries.map((e) => e.name);
  const expected = Object.values(PACKAGE_FILES);
  if (expected.some((n, i) => names[i] !== n)) fail(`ZIP: unexpected entries ${names.join(', ')}`);
  const json = zip.entries.find((e) => e.name === PACKAGE_FILES.json)!;
  const jsonData = StudyDataSchema.parse(JSON.parse(json.data.toString('utf8')));
  if (canonical(jsonData) !== canonical(htmlData))
    fail('ZIP study-data.json differs from the HTML');

  return {
    bytes: buf.length,
    jpeg: { width: meta.width, height: meta.height, end },
    html: { start: end, end: htmlEnd, data: htmlData },
    pdf: { headerPos, version, xrefPos, xrefInComment, objects, root },
    zip: {
      start: zipStart,
      entries: zip.entries.map((e) => ({
        name: e.name,
        size: e.data.length,
        compressedMethod: e.method,
      })),
      commentLength: zip.comment.length,
    },
  };
}
