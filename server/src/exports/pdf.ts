import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as fontkit from 'fontkit';
import PDFDocument from 'pdfkit';
import {
  latexToUnicode,
  mathToPlainText,
  mayContainMath,
  splitMath,
  type MindMapNode,
  type StudyData,
} from '@notes-jpg/shared';
import { documentLang } from './html.js';
import { THEME, plural, summaryLine } from './theme.js';

/**
 * Printable reviewer (Phase 6, D45, D57–D59).
 *
 * Plain pdfkit drawing, no AI and no browser. pdfkit writes a CLASSIC cross-reference table
 * (`xref` + `trailer`, never `/ObjStm` or an XRef stream), so Phase 7 can move the object block
 * into the polyglot and rewrite the offsets (see `pdf-split.ts`).
 *
 * Text is set in Schibsted Grotesk, the app's face (D106), embedded as a subset; it covers Latin
 * incl. Filipino (ñ Ñ á é í ó ú, ’ “ ” — …). Words it can't draw completely (Cyrillic, most
 * Greek, Vietnamese, ₱, H₂O) are set in Inter. Both are SIL OFL 1.1 (`server/assets/fonts/`).
 * Characters no face has are handled by {@link pdfSafeText}: emoji and their joiners/selectors
 * are dropped, anything else (e.g. CJK) becomes "?". The first page then says so; the HTML guide
 * and study-data.json keep the original text.
 *
 * Math (D94): LaTeX between `$…$`/`$$…$$` is turned into readable Unicode (½, x², √, ∫, H₂SO₄,
 * ⇌) with {@link mathToPlainText}; display equations are set on their own lines. Symbols
 * Inter has no glyph for (⇌ ∈ ∠ ∴ …) are drawn with Noto Sans Math (SIL OFL 1.1, from
 * `@fontsource/noto-sans-math`), also embedded as a subset. Text that needs one face goes
 * through pdfkit's own wrapping; mixed text is wrapped and measured by {@link Reviewer}.
 */

const FONT_DIR = new URL('../../assets/fonts/', import.meta.url);

export type Face = 'regular' | 'semibold' | 'italic';
export type FontName = Face | `inter-${Face}` | 'math';

const FACES = ['regular', 'semibold', 'italic'] as const;
const FILES: Record<Exclude<FontName, 'math'>, string> = {
  regular: 'SchibstedGrotesk-Regular.ttf',
  semibold: 'SchibstedGrotesk-SemiBold.ttf',
  italic: 'SchibstedGrotesk-Italic.ttf',
  'inter-regular': 'Inter-Regular.ttf',
  'inter-semibold': 'Inter-SemiBold.ttf',
  'inter-italic': 'Inter-Italic.ttf',
};
const MATH_FONT = '@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff';

type Covers = (codePoint: number) => boolean;

export interface FontSet {
  buffers: Record<FontName, Buffer>;
  faces: Record<FontName, fontkit.Font>;
  /** True when every Schibsted Grotesk face has a glyph for the code point. */
  site: Covers;
  /** True when every Inter face has one (the fallback for {@link site}). */
  inter: Covers;
  /** True when the code point can be drawn: by Schibsted, Inter or else the math face. */
  has: Covers;
}

let cachedFonts: FontSet | null = null;

/** Reads the bundled fonts once (works from `src/exports` and `dist/exports`). */
export function loadPdfFonts(): FontSet {
  if (cachedFonts) return cachedFonts;
  const buffers = {
    math: readFileSync(createRequire(import.meta.url).resolve(MATH_FONT)),
  } as Record<FontName, Buffer>;
  for (const name of Object.keys(FILES) as Array<keyof typeof FILES>)
    buffers[name] = readFileSync(new URL(FILES[name], FONT_DIR));
  const faces = {} as Record<FontName, fontkit.Font>;
  for (const name of Object.keys(buffers) as FontName[]) {
    const font = fontkit.create(buffers[name]);
    if (!('hasGlyphForCodePoint' in font))
      throw new Error('Expected a single font, not a collection');
    faces[name] = font;
  }
  const covers = (names: FontName[]): Covers => {
    const known = new Map<number, boolean>();
    return (cp) => {
      let ok = known.get(cp);
      if (ok === undefined) {
        ok = names.every((n) => faces[n].hasGlyphForCodePoint(cp));
        known.set(cp, ok);
      }
      return ok;
    };
  };
  const site = covers([...FACES]);
  const inter = covers(FACES.map((f) => `inter-${f}` as const));
  const math = covers(['math']);
  cachedFonts = {
    buffers,
    faces,
    site,
    inter,
    // Space-like and control characters are never routed to the math face.
    has: (cp) => site(cp) || inter(cp) || (cp > 0x20 && math(cp)),
  };
  return cachedFonts;
}

/** Emoji and the invisible characters that build emoji sequences. Dropped, not replaced. */
const EMOJI_PART =
  /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D|\uFE0E|\uFE0F|\u20E3|[\u{E0020}-\u{E007F}]/u;
/** Other format/control characters with no visible form. */
const INVISIBLE = /[\p{Cc}\p{Cf}]/u;
const COMBINING = /\p{M}/u;
const SPACE = /[\p{Zs}\t]/u;

export interface SafeText {
  text: string;
  /** Number of characters that were dropped or replaced because the font can't draw them. */
  lost: number;
}

/**
 * Makes text drawable with the bundled font without ever throwing: NFC-normalises, keeps line
 * breaks, turns every kind of space into U+0020, drops emoji / controls / unsupported combining
 * marks and replaces any other unsupported character with "?".
 */
export function pdfSafeText(input: string, has: (cp: number) => boolean): SafeText {
  let out = '';
  let lost = 0;
  for (const ch of input.normalize('NFC').replace(/\r\n?/g, '\n')) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n') out += ch;
    else if (SPACE.test(ch) || ch === '\u2028' || ch === '\u2029')
      out += ch === '\u2029' ? '\n' : ' ';
    else if (EMOJI_PART.test(ch))
      lost += 1; // emoji and their joiners/selectors: dropped
    else if (INVISIBLE.test(ch))
      continue; // controls, zero-width/format characters: nothing to show
    else if (has(cp)) out += ch;
    else if (COMBINING.test(ch))
      lost += 1; // unsupported combining mark: dropped
    else {
      out += '?';
      lost += 1;
    }
  }
  // Tidy the gaps a dropped emoji leaves ("DNA 🧬 here" → "DNA here").
  return { text: out.replace(/ {2,}/g, ' ').replace(/ +\n/g, '\n').replace(/ +$/, ''), lost };
}

// ---------------------------------------------------------------------------------------------
// Layout

const PAGE = { width: 595.28, height: 841.89 }; // A4 in points
const MARGIN = { top: 56, bottom: 64, left: 64, right: 64 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
/** Number column of topics, flashcards, questions and answers; their text hangs beside it. */
const NUM_WIDTH = 26;
const BODY = 10.5;
const SMALL = 9.5;
const LETTERS = 'ABCDEF';

/** Shown under the title when {@link pdfSafeText} had to drop or replace characters. */
export const LOST_NOTICE =
  'Some characters (such as emoji or non-Latin scripts) can’t be shown in this PDF and were left out or shown as “?”. The study guide (.html) and study-data.json keep the original text.';

const COMBINING_MARK = /^\p{M}$/u;

export interface FontRun {
  font: FontName;
  text: string;
}

/**
 * Splits drawable text into runs, one per font: Schibsted Grotesk where it can draw the whole
 * word, else Inter for that word (so a word never mixes two text faces), and 'math' for the
 * characters only Noto Sans Math has. Spaces stay with the run before them; combining marks
 * stay with the character they follow.
 */
export function fontRuns(
  text: string,
  face: Face,
  fonts: Pick<FontSet, 'site' | 'inter'>,
): FontRun[] {
  const runs: FontRun[] = [];
  const add = (font: FontName, part: string) => {
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += part;
    else runs.push({ font, text: part });
  };
  for (const part of text.split(/([ \n]+)/)) {
    if (!part) continue;
    const chars = [...part];
    if (part[0] === ' ' || part[0] === '\n') {
      const last = runs[runs.length - 1]?.font;
      add(last && last !== 'math' ? last : face, part);
    } else if (chars.every((ch) => fonts.site(ch.codePointAt(0)!))) add(face, part);
    else
      chars.forEach((ch, i) => {
        // A letter carrying a mark only the math face has (F⃗) is drawn in that face too, so
        // the mark is positioned over it.
        const next = chars[i + 1];
        const marked =
          next !== undefined && COMBINING_MARK.test(next) && !fonts.inter(next.codePointAt(0)!);
        const cp = ch.codePointAt(0)!;
        add(
          marked ? 'math' : fonts.inter(cp) ? `inter-${face}` : fonts.site(cp) ? face : 'math',
          ch,
        );
      });
  }
  return runs;
}

/** A paragraph split into prose and display-equation blocks (inline math already converted). */
export function mathBlocks(text: string): Array<{ display: boolean; text: string }> {
  if (!mayContainMath(text)) return [{ display: false, text }];
  const out: Array<{ display: boolean; text: string }> = [];
  let prose = '';
  for (const seg of splitMath(text)) {
    if (seg.kind === 'text') prose += seg.text;
    else if (!seg.display) prose += latexToUnicode(seg.tex);
    else {
      if (prose.trim())
        out.push({ display: false, text: prose.replace(/^[ \t]*\n/, '').replace(/\s+$/, '') });
      prose = '';
      out.push({ display: true, text: latexToUnicode(seg.tex, { display: true }) });
    }
  }
  if (prose.trim()) out.push({ display: false, text: prose.replace(/^[ \t]*\n/, '') });
  return out.length ? out : [{ display: false, text: '' }];
}

export interface PdfOptions {
  /** FlateDecode content/font streams (default true). Phase 7 may retry without it. */
  compress?: boolean;
  /**
   * Write the document-info strings (Title, Subject) as UTF-16BE hex strings (`<FEFF…>`)
   * instead of literal `(…)` strings, so user text such as "A --> B" never appears as raw
   * bytes. The notes.jpg polyglot needs this (D52, D65); default false.
   */
  hexInfo?: boolean;
}

/** UTF-16BE with BOM; pdfkit writes a Uint8Array as a `<hex>` string. */
function utf16Hex(text: string): string {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    bytes[2 + i * 2] = c >> 8;
    bytes[3 + i * 2] = c & 0xff;
  }
  // pdfkit accepts any PDF object as an info value; its typings only declare strings.
  return bytes as unknown as string;
}

interface FlowOptions {
  face?: Face;
  size?: number;
  color?: string;
  /** Left edge and width of the text column (default: the full content width). */
  x?: number;
  width?: number;
  /** Space after the text. */
  gap?: number;
  /** Extra indent of display equations. */
  displayIndent?: number;
  /** Letter-spacing in points. */
  tracking?: number;
}

/** One wrapped line of mixed-font text. */
type RichLine = FontRun[];

/** Extra space between lines: reading text gets air, headings stay tight. */
const lineGap = (size: number) => size * (size > 11 ? 0.04 : 0.26);

class Reviewer {
  readonly doc: PDFKit.PDFDocument;
  private readonly fonts: FontSet;

  constructor(doc: PDFKit.PDFDocument, fonts: FontSet) {
    this.doc = doc;
    this.fonts = fonts;
  }

  /** Math → readable Unicode, then only drawable characters (see {@link pdfSafeText}). */
  clean(text: string): string {
    return pdfSafeText(mathToPlainText(text), this.fonts.has).text;
  }

  get bottom(): number {
    return PAGE.height - MARGIN.bottom;
  }

  /** Height of an empty page. */
  get usable(): number {
    return this.bottom - MARGIN.top;
  }

  newPage(): void {
    this.doc.addPage();
    this.doc.y = MARGIN.top;
  }

  /** Starts a new page unless `height` points still fit below the cursor. */
  ensure(height: number): boolean {
    if (this.doc.y + height <= this.bottom || this.doc.y <= MARGIN.top) return false;
    this.newPage();
    return true;
  }

  // ---- mixed-font text: pdfkit can only wrap one font at a time

  private width(run: FontRun, size: number, tracking: number): number {
    return this.doc
      .font(run.font)
      .fontSize(size)
      .widthOfString(run.text, { characterSpacing: tracking });
  }

  private lineHeight(face: Face, size: number): number {
    return this.doc.font(face).fontSize(size).currentLineHeight(true) + lineGap(size);
  }

  /** Greedy wrap at spaces and after hyphens/dashes; longer pieces are broken by character. */
  private wrap(runs: FontRun[], size: number, width: number, tracking: number): RichLine[] {
    const lines: RichLine[] = [[]];
    let used = 0;
    const newLine = () => {
      lines.push([]);
      used = 0;
    };
    const put = (run: FontRun, w: number) => {
      const line = lines[lines.length - 1]!;
      const last = line[line.length - 1];
      if (last && last.font === run.font) last.text += run.text;
      else line.push({ ...run });
      used += w;
    };
    // Pieces that must stay together: the runs up to the next break opportunity.
    let piece: FontRun[] = [];
    const flush = () => {
      if (!piece.length) return;
      const widths = piece.map((r) => this.width(r, size, tracking));
      const total = widths.reduce((a, b) => a + b, 0);
      const last = piece[piece.length - 1]!;
      const trimmed = last.text.trimEnd();
      const tail =
        trimmed === last.text
          ? 0
          : widths[widths.length - 1]! - this.width({ ...last, text: trimmed }, size, tracking);
      if (used > 0 && used + total - tail > width) newLine();
      if (total - tail <= width) piece.forEach((r, i) => put(r, widths[i]!));
      else
        for (const r of piece)
          for (const ch of r.text) {
            const one = { font: r.font, text: ch };
            const w = this.width(one, size, tracking);
            if (used > 0 && used + w > width && ch !== ' ') newLine();
            put(one, w);
          }
      piece = [];
    };
    for (const run of runs) {
      for (const part of run.text.split(
        /(\n)|(?<= )(?! )|(?<=[\p{L}\p{N}][-–—])(?=[\p{L}\p{N}])/u,
      )) {
        if (!part) continue;
        if (part === '\n') {
          flush();
          newLine();
          continue;
        }
        piece.push({ font: run.font, text: part });
        if (/[ \-–—]$/.test(part)) flush();
      }
    }
    flush();
    return lines;
  }

  /** Height of already-cleaned text set at this width. */
  private height(clean: string, face: Face, size: number, width: number, tracking = 0): number {
    const runs = fontRuns(clean, face, this.fonts);
    if (runs.length > 1)
      return this.wrap(runs, size, width, tracking).length * this.lineHeight(face, size);
    return this.doc
      .font(runs[0]?.font ?? face)
      .fontSize(size)
      .heightOfString(clean, { width, lineGap: lineGap(size), characterSpacing: tracking });
  }

  /** Draws already-cleaned text at the cursor; it wraps and flows across pages. */
  private draw(
    clean: string,
    face: Face,
    size: number,
    color: string,
    x: number,
    width: number,
    tracking = 0,
  ): void {
    const { doc } = this;
    const runs = fontRuns(clean, face, this.fonts);
    doc.fillColor(color);
    if (runs.length <= 1) {
      doc
        .font(runs[0]?.font ?? face)
        .fontSize(size)
        .text(clean, x, doc.y, { width, lineGap: lineGap(size), characterSpacing: tracking });
      return;
    }
    const height = this.lineHeight(face, size);
    for (const line of this.wrap(runs, size, width, tracking)) {
      this.ensure(height);
      const y = doc.y;
      this.line(line, size, x, y + this.ascent(size), tracking);
      doc.y = y + height;
    }
  }

  /** Distance from the top of a line to its baseline. */
  private ascent(size: number): number {
    const font = this.fonts.faces.regular;
    return (font.ascent / font.unitsPerEm) * size;
  }

  private line(runs: FontRun[], size: number, x: number, baseline: number, tracking = 0): void {
    let left = x;
    for (const run of runs) {
      const w = this.width(run, size, tracking);
      this.doc.text(run.text, left, baseline, {
        lineBreak: false,
        baseline: 'alphabetic',
        characterSpacing: tracking,
      });
      left += w;
    }
  }

  /**
   * One short line (numbers, marks, column heads, footer) that never wraps or moves the cursor.
   * `beside` is the size of the text it sits next to, so both share a baseline.
   */
  label(
    text: string,
    x: number,
    y: number,
    opts: { face?: Face; size?: number; color?: string; beside?: number; right?: number } = {},
  ): void {
    const { face = 'regular', size = BODY, color = THEME.subtle, beside = size, right } = opts;
    const runs = fontRuns(text, face, this.fonts);
    const w = right === undefined ? 0 : runs.reduce((sum, r) => sum + this.width(r, size, 0), 0);
    const cursor = this.doc.y;
    this.doc.fillColor(color);
    this.line(runs, size, right === undefined ? x : right - w, y + this.ascent(beside));
    this.doc.y = cursor;
  }

  /** Cuts one line of text to a width, with "…". */
  fit(text: string, size: number, width: number): string {
    const fits = (t: string) =>
      fontRuns(t, 'regular', this.fonts).reduce((sum, r) => sum + this.width(r, size, 0), 0) <=
      width;
    if (fits(text)) return text;
    const chars = [...text];
    while (chars.length && !fits(`${chars.join('')}…`)) chars.pop();
    return `${chars.join('').trimEnd()}…`;
  }

  // ---- paragraphs

  private blocks(text: string): Array<{ display: boolean; text: string }> {
    const blocks = mayContainMath(text) ? mathBlocks(text) : [{ display: false, text }];
    return blocks
      .map((b) => ({ ...b, text: pdfSafeText(b.text, this.fonts.has).text }))
      .filter((b) => b.text.trim());
  }

  /** The height {@link para} will use for the same text and options, without the gap after it. */
  paraHeight(text: string, opts: FlowOptions = {}): number {
    const { face = 'regular', size = BODY, x = MARGIN.left, displayIndent = 14 } = opts;
    const { width = PAGE.width - MARGIN.right - x, tracking = 0 } = opts;
    let total = 0;
    this.blocks(text).forEach((block, i) => {
      const extra = block.display ? displayIndent : 0;
      total += this.height(block.text, face, size, width - extra, tracking);
      if (block.display) total += size * (i > 0 ? 0.5 : 0.25);
    });
    return total;
  }

  /** Text in a column, wrapping and flowing across pages; display equations get their own lines. */
  para(text: string, opts: FlowOptions = {}): void {
    const { face = 'regular', size = BODY, color = THEME.ink, gap = 4 } = opts;
    const { x = MARGIN.left, displayIndent = 14, tracking = 0 } = opts;
    const { width = PAGE.width - MARGIN.right - x } = opts;
    const blocks = this.blocks(text);
    blocks.forEach((block, i) => {
      const extra = block.display ? displayIndent : 0;
      if (block.display && i > 0) this.doc.y += size * 0.25;
      this.draw(block.text, face, size, color, x + extra, width - extra, tracking);
      if (block.display) this.doc.y += size * 0.25;
    });
    if (blocks.length) this.doc.y += gap;
  }

  /** Text beside a mark ("•", "A."), with a hanging indent. */
  bullet(
    text: string,
    opts: FlowOptions & { mark?: string; hang?: number; markColor?: string } = {},
  ): void {
    const { mark = '•', hang = 13, x = MARGIN.left, size = BODY, gap = 3 } = opts;
    const { markColor = THEME.subtle, face, color } = opts;
    // Bullets are one line: a display equation in one is written inline.
    const clean = this.clean(text);
    if (!clean.trim()) return;
    const width = PAGE.width - MARGIN.right - x - hang;
    this.ensure(Math.min(this.height(clean, face ?? 'regular', size, width), size * 4));
    this.label(mark, x, this.doc.y, { size, color: markColor });
    this.draw(clean, face ?? 'regular', size, color ?? THEME.ink, x + hang, width);
    this.doc.y += gap;
  }

  bulletHeight(text: string, opts: { x: number; hang: number; size: number; gap?: number }) {
    const width = PAGE.width - MARGIN.right - opts.x - opts.hang;
    return this.height(this.clean(text), 'regular', opts.size, width) + (opts.gap ?? 3);
  }

  rule(color: string = THEME.line, x = MARGIN.left): void {
    this.doc
      .moveTo(x, this.doc.y)
      .lineTo(PAGE.width - MARGIN.right, this.doc.y)
      .lineWidth(0.6)
      .strokeColor(color)
      .stroke();
  }

  /** Section heading; starts a new page when asked or when the heading would be orphaned. */
  section(title: string, opts: { newPage?: boolean; note?: string } = {}): void {
    if (opts.newPage) {
      if (this.doc.y > MARGIN.top + 1) this.newPage();
    } else {
      this.doc.y += 20;
      this.ensure(120);
    }
    this.para(title, { face: 'semibold', size: 17, gap: opts.note ? 3 : 7, tracking: -0.25 });
    if (opts.note) this.para(opts.note, { size: SMALL, color: THEME.muted, gap: 5 });
    this.rule(THEME.lineStrong);
    this.doc.y += 12;
  }

  /**
   * Two texts side by side with a hairline under them, never split over pages. Rows taller than
   * a page are stacked and flow instead. `onBreak` runs after a page break, before the row.
   */
  row(
    left: FlowOptions & { text: string; x: number; width: number },
    right: FlowOptions & { text: string; x: number; width: number },
    opts: { num?: string; onBreak?: () => void; reserve?: number } = {},
  ): void {
    const { doc } = this;
    const pad = 6;
    const cells = [left, right].map((c) => ({ size: 10, displayIndent: 0, ...c, gap: 0 }));
    const h = Math.max(...cells.map((c) => this.paraHeight(c.text, c)));
    const stacked = h + pad * 2 + (opts.reserve ?? 0) > this.usable;
    if (this.ensure(stacked ? 60 : h + pad * 2)) opts.onBreak?.();
    doc.y += pad;
    const y = doc.y;
    if (opts.num) this.label(opts.num, MARGIN.left, y, { size: SMALL, beside: 10 });
    if (stacked) {
      this.para(left.text, { size: 10, face: 'semibold', x: left.x, gap: 3 });
      this.para(right.text, { size: 10, x: left.x, gap: 0 });
      doc.y += pad;
    } else {
      for (const c of cells) {
        doc.y = y;
        this.para(c.text, c);
      }
      doc.y = y + h + pad;
    }
    this.rule();
  }
}

/** Characters in any text field that the font can't draw (walks the whole document). */
export function countLostCharacters(data: StudyData, has: (cp: number) => boolean): number {
  let lost = 0;
  const stack: unknown[] = [data];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') lost += pdfSafeText(mathToPlainText(v), has).lost;
    else if (Array.isArray(v)) stack.push(...v);
    else if (v && typeof v === 'object') stack.push(...Object.values(v));
  }
  return lost;
}

function writeHeader(r: Reviewer, data: StudyData, lost: number): void {
  const { doc } = r;
  doc.y = MARGIN.top;
  r.para('notes.jpg', { face: 'semibold', size: 10.5, gap: 26, tracking: -0.1 });
  r.para(data.title, { face: 'semibold', size: 26, gap: 6, tracking: -0.7 });
  if (data.subject?.trim()) r.para(data.subject, { size: 13, color: THEME.muted, gap: 7 });
  r.para(summaryLine(data), { size: SMALL, color: THEME.subtle, gap: 0 });
  if (lost > 0) {
    doc.y += 8;
    r.para(LOST_NOTICE, { face: 'italic', size: 9, color: THEME.muted, gap: 0 });
  }
}

function writeWarnings(r: Reviewer, data: StudyData): void {
  const unsure = data.pages.filter((p) => p.confidence !== 'high' || p.unclearSegments.length > 0);
  if (data.warnings.length === 0 && unsure.length === 0) return;
  const pageName = new Map(data.pages.map((p, i) => [p.id, `Page ${i + 1}`]));
  const lines = data.warnings.map((w) => {
    const where = w.pageId && pageName.get(w.pageId);
    return where ? `${where}: ${w.message}` : w.message;
  });
  for (const p of unsure) {
    const n = data.pages.indexOf(p) + 1;
    const bits = [`Page ${n} (${p.sourceName}) was read with ${p.confidence} confidence`];
    if (p.unclearSegments.length) bits.push(`${plural(p.unclearSegments.length, 'unclear part')}`);
    lines.push(`${bits.join(', ')}. See the original text at the end.`);
  }

  // A soft full box, as in the app; a list too long for the page flows without one.
  const pad = 12;
  const x = MARGIN.left + pad;
  const width = CONTENT_WIDTH - pad * 2;
  const text = { x, width, size: SMALL, color: THEME.muted, gap: 3 };
  const head = { x, width, size: 10, face: 'semibold', gap: 4 } as const;
  const title = 'Check against your notes';
  const height =
    r.paraHeight(title, head) +
    head.gap +
    lines.reduce((sum, l) => sum + r.paraHeight(l, text) + text.gap, 0);
  r.doc.y += 18;
  const boxed = r.doc.y + height + pad * 2 <= r.bottom;
  if (boxed)
    r.doc
      .roundedRect(MARGIN.left, r.doc.y, CONTENT_WIDTH, height + pad * 2 - 3, 6)
      .fill(THEME.sunken);
  r.doc.y += pad;
  r.para(title, head);
  for (const line of lines) r.para(line, text);
  r.doc.y += boxed ? pad - 3 : 0;
}

function writeTopics(r: Reviewer, data: StudyData): void {
  if (data.topics.length === 0) return;
  r.section('Topics');
  const x = MARGIN.left + NUM_WIDTH;
  data.topics.forEach((topic, i) => {
    if (i > 0) r.doc.y += 13;
    const title = { x, face: 'semibold', size: 12.5, gap: 5, tracking: -0.1 } as const;
    r.ensure(Math.min(r.paraHeight(topic.title, title) + 44, r.usable));
    r.label(String(i + 1), MARGIN.left, r.doc.y, { size: 10, beside: title.size });
    r.para(topic.title, title);
    if (topic.summary.trim()) r.para(topic.summary, { x, gap: 6 });
    for (const point of topic.keyPoints) r.bullet(point, { x });
  });
}

function writeDefinitions(r: Reviewer, data: StudyData): void {
  if (data.definitions.length === 0) return;
  r.section('Definitions');
  r.doc.y -= 12; // the rows bring their own padding
  const termWidth = 140;
  const x = MARGIN.left + termWidth + 20;
  for (const d of data.definitions)
    r.row(
      { text: d.term, x: MARGIN.left, width: termWidth, face: 'semibold' },
      { text: d.definition, x, width: PAGE.width - MARGIN.right - x },
    );
}

/** Flashcards as a two-column Question | Answer list (stacked if a card is taller than a page). */
function writeFlashcards(r: Reviewer, data: StudyData): void {
  if (data.flashcards.length === 0) return;
  r.section('Flashcards', { note: 'Cover the right column and test yourself.' });
  const gutter = 20;
  const width = (CONTENT_WIDTH - NUM_WIDTH - gutter) / 2;
  const xQ = MARGIN.left + NUM_WIDTH;
  const xA = xQ + width + gutter;
  const headHeight = 19;
  const header = () => {
    const y = r.doc.y;
    const style = { face: 'semibold', size: 9, color: THEME.muted } as const;
    r.label('Question', xQ, y, style);
    r.label('Answer', xA, y, style);
    r.doc.y = y + headHeight;
    r.rule();
  };
  r.doc.y -= 4;
  header();
  data.flashcards.forEach((card, i) =>
    r.row(
      { text: card.front, x: xQ, width },
      { text: card.back, x: xA, width },
      {
        num: String(i + 1),
        onBreak: header,
        reserve: headHeight,
      },
    ),
  );
}

function writeQuiz(r: Reviewer, data: StudyData): void {
  if (data.quiz.length === 0) return;
  const x = MARGIN.left + NUM_WIDTH;
  r.section('Quiz', { newPage: true, note: 'Answers are on the answer key page after the quiz.' });
  data.quiz.forEach((q, i) => {
    const question = { x, face: 'semibold', size: BODY, gap: 4 } as const;
    const choice = { x, hang: 18, size: 10, gap: 2.5 };
    // A question and its choices stay on one page.
    const height =
      r.paraHeight(q.question, question) +
      question.gap +
      q.choices.reduce((sum, c) => sum + r.bulletHeight(c, choice), 0);
    r.ensure(Math.min(height, r.usable));
    r.label(String(i + 1), MARGIN.left, r.doc.y, { size: SMALL, beside: question.size });
    r.para(q.question, question);
    q.choices.forEach((c, n) => r.bullet(c, { ...choice, mark: LETTERS[n]! }));
    r.doc.y += 11;
  });

  r.section('Answer key', { newPage: true });
  data.quiz.forEach((q, i) => {
    const answer = q.choices[q.answerIndex] ?? '';
    const xText = x + 18;
    const main = { x: xText, size: 10, gap: 0 };
    const why = { x: xText, size: SMALL, color: THEME.muted, gap: 0 };
    const explained = q.explanation.trim() !== '';
    const height =
      r.paraHeight(answer, main) + (explained ? 1 + r.paraHeight(q.explanation, why) : 0);
    r.ensure(Math.min(height, r.usable));
    r.label(String(i + 1), MARGIN.left, r.doc.y, { size: SMALL, beside: main.size });
    r.label(LETTERS[q.answerIndex] ?? '?', x, r.doc.y, {
      face: 'semibold',
      size: main.size,
      color: THEME.ink,
    });
    r.para(answer, main);
    if (explained) {
      r.doc.y += 1;
      r.para(q.explanation, why);
    }
    r.doc.y += 8;
  });
}

function writeMindMap(r: Reviewer, root: MindMapNode): void {
  const hasChildren = root.children.length > 0;
  if (!hasChildren && !root.label.trim()) return;
  r.section('Mind map', {
    note: 'The map as an outline: each level is indented under its parent.',
  });
  // Iterative depth-first walk (depth ≤ 5 by schema, but no recursion needed anyway).
  const stack: Array<{ node: MindMapNode; depth: number }> = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (depth === 0) r.para(node.label, { face: 'semibold', size: 13, gap: 4 });
    else if (depth === 1) {
      r.doc.y += 5;
      r.ensure(40);
      r.para(node.label, { face: 'semibold', gap: 3 });
    } else
      r.bullet(node.label, {
        x: MARGIN.left + (depth - 2) * 16,
        mark: depth === 2 ? '•' : '–',
        size: 10,
        color: depth === 2 ? THEME.ink : THEME.muted,
      });
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push({ node: node.children[i]!, depth: depth + 1 });
    }
  }
}

function writeOriginalText(r: Reviewer, data: StudyData): void {
  const pages = data.pages.filter((p) => p.extractedText.trim());
  if (pages.length === 0) return;
  r.section('Original text', {
    newPage: true,
    note: 'What was read from each page, for checking against your notes.',
  });
  data.pages.forEach((p, i) => {
    if (!p.extractedText.trim()) return;
    r.ensure(60);
    r.para(`Page ${i + 1} · ${p.sourceName}`, { face: 'semibold', size: 11, gap: 3 });
    const aside = { face: 'italic', size: 9, color: THEME.subtle, gap: 2 } as const;
    if (p.confidence !== 'high') r.para(`Read with ${p.confidence} confidence.`, aside);
    for (const seg of p.unclearSegments) r.para(`Unclear: ${seg}`, aside);
    r.doc.y += 2;
    r.para(p.extractedText, { size: SMALL, color: THEME.muted, gap: 16 });
  });
}

function writeFooters(r: Reviewer, data: StudyData): void {
  const { doc } = r;
  const range = doc.bufferedPageRange();
  const size = 8.5;
  const title = r.fit(r.clean(data.title).replace(/\s+/g, ' '), size, CONTENT_WIDTH - 90);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Writing below the bottom margin would make pdfkit add a page; lift the margin meanwhile.
    const saved = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = PAGE.height - 44;
    r.label(title, MARGIN.left, y, { size });
    r.label(`${i + 1} / ${range.count}`, 0, y, { size, right: PAGE.width - MARGIN.right });
    doc.page.margins.bottom = saved;
  }
}

/**
 * OpenType features switched off for every run of text (D78). Contextual alternates
 * (`calt`, `rclt`) are by far the most expensive part of fontkit shaping (≈40% of a max-size
 * reviewer's render time) and only change rare glyphs (e.g. "->" drawn as an arrow) — for a
 * reviewer the plain characters are actually more faithful. Kerning and ligatures stay on.
 */
export const PDF_LAYOUT_FEATURES = Object.freeze({ calt: false, rclt: false });

type LayoutRun = (text: string, features?: unknown) => unknown;

/** Words kept in pdfkit's layout cache per face; it is emptied when full (D107). */
const MAX_CACHED_WORDS = 3000;

/**
 * pdfkit lays out text through `EmbeddedFont.layoutRun(text, features)` and caches words only
 * when no features are passed, so the features can't go through `doc.text()` options without
 * losing that cache (5× slower). Instead the default feature set of each registered face is
 * changed at the source. Returns how many faces were patched (tests check it; if a pdfkit
 * update renames the internals the PDF is still correct, just slower).
 */
export function applyFastLayout(doc: PDFKit.PDFDocument, faces: readonly string[]): number {
  let patched = 0;
  for (const face of faces) {
    doc.font(face);
    const font = (
      doc as unknown as {
        _font?: { layoutRun?: LayoutRun; layoutCache?: object | null; __fast?: boolean };
      }
    )._font;
    if (!font || typeof font.layoutRun !== 'function' || font.__fast) continue;
    const original = font.layoutRun;
    let words = 0;
    font.layoutRun = function (this: unknown, text: string, features?: unknown) {
      // Without features this is a cache miss. The cache never shrinks by itself, and a long
      // document has tens of thousands of different words.
      if (!features && font.layoutCache && ++words > MAX_CACHED_WORDS) {
        font.layoutCache = Object.create(null) as object;
        words = 0;
      }
      return original.call(this, text, features ?? PDF_LAYOUT_FEATURES);
    };
    font.__fast = true;
    patched++;
  }
  return patched;
}

/**
 * Joins the drawing commands of finished pages (D107). Pages stay buffered until the footers
 * know the page count, and pdfkit keeps every command as its own small Buffer: over 100 MB for a
 * max-size reviewer. The bytes written are the same; if pdfkit renames the internals this does
 * nothing.
 */
export function compactFinishedPages(doc: PDFKit.PDFDocument): void {
  let previous: unknown = null;
  const compact = () => {
    const content = (previous as { content?: { buffer?: unknown } } | null)?.content;
    if (content && Array.isArray(content.buffer) && content.buffer.length > 1)
      content.buffer = [Buffer.concat(content.buffer as Uint8Array[])];
    previous = doc.page;
  };
  compact();
  doc.on('pageAdded', compact);
}

/** Renders the printable reviewer. Pure: same data → same layout (timestamps come from data). */
export async function renderPdf(data: StudyData, options: PdfOptions = {}): Promise<Buffer> {
  const fonts = loadPdfFonts();
  const str = options.hexInfo ? utf16Hex : (t: string) => t;
  const doc = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    autoFirstPage: true,
    compress: options.compress ?? true,
    pdfVersion: '1.7',
    lang: documentLang(data),
    displayTitle: true,
    info: {
      Title: str(data.title),
      ...(data.subject ? { Subject: str(data.subject) } : {}),
      Creator: 'notes.jpg',
      Producer: 'notes.jpg',
      CreationDate: new Date(data.createdAt),
      ModDate: new Date(data.updatedAt),
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  const names = Object.keys(fonts.buffers) as FontName[];
  for (const name of names) doc.registerFont(name, fonts.buffers[name]);
  applyFastLayout(doc, names);
  compactFinishedPages(doc);

  const r = new Reviewer(doc, fonts);
  writeHeader(r, data, countLostCharacters(data, fonts.has));
  writeWarnings(r, data);
  writeTopics(r, data);
  writeDefinitions(r, data);
  writeFlashcards(r, data);
  writeMindMap(r, data.mindMap);
  writeQuiz(r, data);
  writeOriginalText(r, data);

  writeFooters(r, data);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
