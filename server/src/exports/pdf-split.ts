/**
 * Splits a classic-xref PDF into the parts the Phase 7 polyglot assembler relocates (D45, D60).
 *
 * The polyglot puts its own `%PDF-1.7` header inside the JPEG COM segment, the object block
 * somewhere later, and the xref table + trailer inside the ZIP EOCD comment. Offsets in the xref
 * and `startxref` are relative to the `%PDF-` header, so every in-use entry is shifted by
 * `(newBodyPos - headerPos) - firstObjOffset`.
 *
 * Only single-revision PDFs with a classic `xref` table are accepted (what `renderPdf` writes):
 * xref streams (`/XRefStm`, `/Type /XRef`), object streams (`/ObjStm`) and incremental updates
 * (`/Prev`) are rejected with a `PdfSplitError`, because their offsets can't be shifted by a
 * constant. Multiple subsections (`0 1`, `3 5`, …) are supported.
 */

export class PdfSplitError extends Error {
  override name = 'PdfSplitError';
}

export interface XrefEntry {
  objectNumber: number;
  /** Byte offset (relative to `%PDF-`) for in-use entries; next free object for free entries. */
  offset: number;
  generation: number;
  inUse: boolean;
}

export interface SplitPdf {
  /** e.g. "1.7" from the `%PDF-1.7` header line. */
  headerVersion: string;
  /** Bytes from the first `N G obj` up to (not including) the `xref` keyword. */
  bodyBlock: Buffer;
  /** Offset of the first object in the original file (= where `bodyBlock` started). */
  firstObjOffset: number;
  /** Offset of the `xref` keyword in the original file. */
  xrefOffset: number;
  /** Every xref entry in object-number order (all subsections flattened). */
  xrefEntries: XrefEntry[];
  /** The trailer dictionary, `<< … >>` exactly as written (no `trailer` keyword). */
  trailerDict: string;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/** Minimal tokenizer over latin1 text: whitespace-separated tokens with their positions. */
class Cursor {
  pos: number;
  constructor(
    private readonly s: string,
    pos: number,
  ) {
    this.pos = pos;
  }
  skipWs(): void {
    while (this.pos < this.s.length && WS.has(this.s.charCodeAt(this.pos))) this.pos++;
  }
  token(): string {
    this.skipWs();
    const start = this.pos;
    while (this.pos < this.s.length && !WS.has(this.s.charCodeAt(this.pos))) this.pos++;
    return this.s.slice(start, this.pos);
  }
  peek(): string {
    const save = this.pos;
    const t = this.token();
    this.pos = save;
    return t;
  }
}

const INT = /^\d+$/;

function int(token: string, what: string): number {
  if (!INT.test(token)) throw new PdfSplitError(`Expected ${what}, found "${token.slice(0, 20)}"`);
  const n = Number(token);
  if (!Number.isSafeInteger(n)) throw new PdfSplitError(`${what} out of range`);
  return n;
}

/**
 * Parses the classic xref table that starts at `xrefOffset` (the `xref` keyword) and the trailer
 * dictionary that follows it (which must end before `startxrefPos`). Offsets are returned as
 * written; `trailerEnd` is the offset just past the trailer's `>>`. Used by {@link splitPdf} and by the polyglot verifier.
 */
export function parseClassicXref(
  s: string,
  xrefOffset: number,
  startxrefPos: number,
): { entries: XrefEntry[]; trailerDict: string; trailerEnd: number } {
  if (s.slice(xrefOffset, xrefOffset + 4) !== 'xref') {
    throw new PdfSplitError('startxref does not point at a classic "xref" table (xref stream?)');
  }
  // Subsections: "<first> <count>" then <count> lines "oooooooooo ggggg n|f".
  const cur = new Cursor(s, xrefOffset + 4);
  const byNumber = new Map<number, XrefEntry>();
  while (INT.test(cur.peek())) {
    const first = int(cur.token(), 'subsection start');
    const count = int(cur.token(), 'subsection count');
    for (let i = 0; i < count; i++) {
      const offset = int(cur.token(), 'entry offset');
      const generation = int(cur.token(), 'entry generation');
      const type = cur.token();
      if (type !== 'n' && type !== 'f') throw new PdfSplitError(`Bad xref entry type "${type}"`);
      byNumber.set(first + i, { objectNumber: first + i, offset, generation, inUse: type === 'n' });
    }
  }
  if (cur.token() !== 'trailer') throw new PdfSplitError('Expected "trailer" after the xref table');
  cur.skipWs();
  const dictStart = cur.pos;
  const dictEnd = s.slice(dictStart, dictStart + 2) === '<<' ? dictEndAt(s, dictStart) : -1;
  if (dictEnd < 0 || dictEnd > startxrefPos) {
    throw new PdfSplitError('Malformed trailer dictionary');
  }
  const trailerDict = s.slice(dictStart, dictEnd);
  const entries = [...byNumber.values()].sort((a, b) => a.objectNumber - b.objectNumber);
  return { entries, trailerDict, trailerEnd: dictEnd };
}

/**
 * Offset just past the `>>` that closes the dictionary opening at `start` (nested dictionaries,
 * literal `(…)` and hex `<…>` strings are skipped), or -1.
 */
function dictEndAt(s: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '<' && s[i + 1] === '<') {
      depth++;
      i += 2;
    } else if (c === '>' && s[i + 1] === '>') {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else if (c === '<') {
      const close = s.indexOf('>', i + 1);
      if (close < 0) return -1;
      i = close + 1;
    } else if (c === '(') {
      let nest = 1;
      i++;
      while (i < s.length && nest > 0) {
        if (s[i] === '\\') i++;
        else if (s[i] === '(') nest++;
        else if (s[i] === ')') nest--;
        i++;
      }
    } else {
      i++;
    }
    if (i - start > 65_536) return -1;
  }
  return -1;
}

/** Splits `pdf` (see module doc). Throws `PdfSplitError` if it isn't a relocatable PDF. */
export function splitPdf(pdf: Buffer): SplitPdf {
  const s = pdf.toString('latin1');
  const header = /^%PDF-(\d\.\d)/.exec(s);
  if (!header) throw new PdfSplitError('Not a PDF: missing %PDF- header at byte 0');
  const headerVersion = header[1]!;

  const tail = s.slice(Math.max(0, s.length - 1024));
  if (!/%%EOF\s*$/.test(tail)) throw new PdfSplitError('Missing %%EOF at the end of the file');
  const sx = s.lastIndexOf('startxref');
  if (sx < 0) throw new PdfSplitError('Missing startxref');
  const xrefOffset = int(new Cursor(s, sx + 'startxref'.length).token(), 'startxref offset');
  if (s.lastIndexOf('startxref', sx - 1) >= 0 || s.indexOf('%%EOF') !== s.lastIndexOf('%%EOF')) {
    throw new PdfSplitError('Incremental updates are not supported (more than one revision)');
  }

  const { entries: xrefEntries, trailerDict } = parseClassicXref(s, xrefOffset, sx);
  if (/\/Prev\b/.test(trailerDict))
    throw new PdfSplitError('Incremental updates (/Prev) are not supported');
  if (/\/XRefStm\b/.test(trailerDict))
    throw new PdfSplitError('Hybrid xref streams are not supported');
  if (/\/Encrypt\b/.test(trailerDict)) throw new PdfSplitError('Encrypted PDFs are not supported');

  const body = s.slice(0, xrefOffset);
  if (/\/Type\s*\/(ObjStm|XRef)\b/.test(body)) {
    throw new PdfSplitError('Object streams / xref streams are not supported');
  }
  const firstObj = /(?:^|[\r\n])(\d+ \d+ obj\b)/.exec(body);
  if (!firstObj) throw new PdfSplitError('No objects found');
  const firstObjOffset = firstObj.index + firstObj[0].length - firstObj[1]!.length;

  const size = /\/Size\s+(\d+)/.exec(trailerDict);
  const maxObject = xrefEntries.at(-1)?.objectNumber ?? -1;
  if (!size || Number(size[1]) <= maxObject || xrefEntries[0]?.objectNumber !== 0) {
    throw new PdfSplitError('Trailer /Size does not match the xref table');
  }
  for (const e of xrefEntries) {
    if (!e.inUse) continue;
    if (e.offset < firstObjOffset || e.offset >= xrefOffset) {
      throw new PdfSplitError(`Object ${e.objectNumber} lies outside the object block`);
    }
    const at = new RegExp(`^${e.objectNumber}\\s+${e.generation}\\s+obj\\b`);
    if (!at.test(s.slice(e.offset, e.offset + 32))) {
      throw new PdfSplitError(`xref entry for object ${e.objectNumber} does not point at it`);
    }
  }

  return {
    headerVersion,
    bodyBlock: pdf.subarray(firstObjOffset, xrefOffset),
    firstObjOffset,
    xrefOffset,
    xrefEntries,
    trailerDict,
  };
}

/**
 * Writes a classic xref table (`xref\n` + subsections of 20-byte entries) with every in-use
 * offset shifted by `shift`. Contiguous object numbers are grouped into one subsection.
 */
export function formatXrefTable(entries: readonly XrefEntry[], shift = 0): string {
  const sorted = [...entries].sort((a, b) => a.objectNumber - b.objectNumber);
  let out = 'xref\n';
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && sorted[j]!.objectNumber === sorted[j - 1]!.objectNumber + 1) j++;
    out += `${sorted[i]!.objectNumber} ${j - i}\n`;
    for (const e of sorted.slice(i, j)) {
      const offset = e.inUse ? e.offset + shift : e.offset;
      if (offset < 0 || offset > 9_999_999_999) throw new PdfSplitError('Offset out of range');
      out += `${String(offset).padStart(10, '0')} ${String(e.generation).padStart(5, '0')} ${e.inUse ? 'n' : 'f'} \n`;
    }
    i = j;
  }
  return out;
}

/**
 * The tail Phase 7 writes into the ZIP EOCD comment: xref table, trailer, startxref, %%EOF.
 * `xrefPos` is the offset of the `xref` keyword relative to the `%PDF-` header.
 */
export function formatPdfTail(split: SplitPdf, shift: number, xrefPos: number): string {
  return `${formatXrefTable(split.xrefEntries, shift)}trailer\n${split.trailerDict}\nstartxref\n${xrefPos}\n%%EOF\n`;
}

/**
 * Rebuilds a PDF with `prefix` bytes before the header and `gap` bytes between the header and
 * the object block — what the polyglot does. Used by tests and as a reference for Phase 7.
 */
export function relocatePdf(
  split: SplitPdf,
  prefix: Buffer,
  gap: Buffer = Buffer.alloc(0),
): Buffer {
  const head = Buffer.from(`%PDF-${split.headerVersion}\n%\xe2\xe3\xcf\xd3\n`, 'latin1');
  const headerPos = prefix.length;
  const bodyPos = headerPos + head.length + gap.length;
  const shift = bodyPos - headerPos - split.firstObjOffset;
  const xrefPos = bodyPos + split.bodyBlock.length - headerPos;
  const tail = Buffer.from(formatPdfTail(split, shift, xrefPos), 'latin1');
  return Buffer.concat([prefix, head, gap, split.bodyBlock, tail]);
}
