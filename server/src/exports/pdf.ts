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

/**
 * Printable reviewer (Phase 6, D45, D57–D59).
 *
 * Plain pdfkit drawing, no AI and no browser. pdfkit writes a CLASSIC cross-reference table
 * (`xref` + `trailer`, never `/ObjStm` or an XRef stream), so Phase 7 can move the object block
 * into the polyglot and rewrite the offsets (see `pdf-split.ts`).
 *
 * Text is set in Inter (SIL OFL 1.1, `server/assets/fonts/`), embedded as a subset. Inter covers
 * Latin incl. Filipino (ñ Ñ á é í ó ú, ’ “ ” — …), Greek, Cyrillic and Vietnamese. Characters
 * it has no glyph for are handled by {@link pdfSafeText}: emoji and their joiners/selectors are
 * dropped, anything else (e.g. CJK) becomes "?". The first page then says so; the HTML guide and
 * study-data.json keep the original text.
 *
 * Math (D94): LaTeX between `$…$`/`$$…$$` is turned into readable Unicode (½, x², √, ∫, H₂SO₄,
 * ⇌) with {@link mathToPlainText}; display equations are set on their own indented lines. Symbols
 * Inter has no glyph for (⇌ ∈ ∠ ∴ …) are drawn with Noto Sans Math (SIL OFL 1.1, from
 * `@fontsource/noto-sans-math`), also embedded as a subset. Text without such symbols is drawn
 * exactly as before (one run, one face).
 */

const FONT_DIR = new URL('../../assets/fonts/', import.meta.url);

interface FontSet {
  regular: Buffer;
  semibold: Buffer;
  italic: Buffer;
  /** Noto Sans Math: fallback face for math symbols Inter doesn't have. */
  math: Buffer;
  /** True when every Inter face (regular, semibold, italic) has a glyph for the code point. */
  inter: (codePoint: number) => boolean;
  /** True when the code point can be drawn: by Inter, or else by the math face. */
  has: (codePoint: number) => boolean;
}

const MATH_FONT = '@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff';

let cachedFonts: FontSet | null = null;

/** Reads the bundled fonts once (works from `src/exports` and `dist/exports`). */
export function loadPdfFonts(): FontSet {
  if (cachedFonts) return cachedFonts;
  const read = (name: string) => readFileSync(new URL(name, FONT_DIR));
  const regular = read('Inter-Regular.ttf');
  const semibold = read('Inter-SemiBold.ttf');
  const italic = read('Inter-Italic.ttf');
  const math = readFileSync(createRequire(import.meta.url).resolve(MATH_FONT));
  const [mathFace, ...faces] = [math, regular, semibold, italic].map((buf) => {
    const font = fontkit.create(buf);
    if (!('hasGlyphForCodePoint' in font))
      throw new Error('Expected a single font, not a collection');
    return font;
  });
  const coverage = new Map<number, boolean>();
  const inter = (cp: number) => {
    let ok = coverage.get(cp);
    if (ok === undefined) {
      ok = faces.every((f) => f!.hasGlyphForCodePoint(cp));
      coverage.set(cp, ok);
    }
    return ok;
  };
  const mathCoverage = new Map<number, boolean>();
  cachedFonts = {
    regular,
    semibold,
    italic,
    math,
    inter,
    has: (cp) => {
      if (inter(cp)) return true;
      let ok = mathCoverage.get(cp);
      if (ok === undefined) {
        // Space-like and control characters are never routed to the math face.
        ok = cp > 0x20 && mathFace!.hasGlyphForCodePoint(cp);
        mathCoverage.set(cp, ok);
      }
      return ok;
    },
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
const MARGIN = { top: 64, bottom: 72, left: 64, right: 64 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
const INK = '#111111';
const MUTED = '#555555';
const SUBTLE = '#8a8a86';
const RULE = '#d9d8d3';
const LETTERS = 'ABCDEF';

/** Shown under the title when {@link pdfSafeText} had to drop or replace characters. */
export const LOST_NOTICE =
  'Some characters (such as emoji or non-Latin scripts) can’t be shown in this PDF and were left out or shown as “?”. The study guide (.html) and study-data.json keep the original text.';

type Face = 'regular' | 'semibold' | 'italic';
const COMBINING_MARK = /^\p{M}$/u;

/**
 * Splits drawable text into runs: the given face, or 'math' for characters only Noto Sans Math
 * has. Combining marks stay with the run of the character they follow.
 */
export function fontRuns(
  text: string,
  face: Face,
  inter: (cp: number) => boolean,
): Array<{ face: Face | 'math'; text: string }> {
  const runs: Array<{ face: Face | 'math'; text: string }> = [];
  const chars = [...text];
  chars.forEach((ch, i) => {
    const cp = ch.codePointAt(0)!;
    let f: Face | 'math' = ch === '\n' || ch === ' ' || inter(cp) ? face : 'math';
    // A letter carrying a mark only the math face has (F⃗) is drawn in that face too, so the
    // mark is positioned over it.
    const next = chars[i + 1];
    if (f === face && next && COMBINING_MARK.test(next) && !inter(next.codePointAt(0)!) && ch !== '\n' && ch !== ' ')
      f = 'math';
    const last = runs[runs.length - 1];
    if (last && last.face === f) last.text += ch;
    else runs.push({ face: f, text: ch });
  });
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

class Reviewer {
  readonly doc: PDFKit.PDFDocument;
  private readonly fonts: FontSet;
  lost = 0;

  constructor(doc: PDFKit.PDFDocument, fonts: FontSet) {
    this.doc = doc;
    this.fonts = fonts;
  }

  /** Math → readable Unicode, then only drawable characters (see {@link pdfSafeText}). */
  clean(text: string): string {
    const safe = pdfSafeText(mathToPlainText(text), this.fonts.has);
    this.lost += safe.lost;
    return safe.text;
  }

  /**
   * `doc.text` for already-cleaned text. Text Inter can draw entirely goes out as one call (as
   * before); otherwise the math-only characters are drawn with the math face in a chain of
   * `continued` calls, so wrapping still works across the runs.
   */
  text(clean: string, face: Face, x: number, y: number, opts: PDFKit.Mixins.TextOptions): void {
    const runs = fontRuns(clean, face, this.fonts.inter);
    if (runs.length <= 1) {
      this.doc.font(face).text(clean, x, y, opts);
      return;
    }
    runs.forEach((run, i) => {
      this.doc.font(run.face);
      const last = i === runs.length - 1;
      if (i === 0) this.doc.text(run.text, x, y, { ...opts, continued: !last });
      else this.doc.text(run.text, { continued: !last });
    });
  }

  style(face: Face, size: number, color = INK): this {
    this.doc.font(face).fontSize(size).fillColor(color);
    return this;
  }

  get bottom(): number {
    return PAGE.height - MARGIN.bottom;
  }

  /** Starts a new page unless `height` points still fit below the cursor. */
  ensure(height: number): void {
    if (this.doc.y + height > this.bottom) this.doc.addPage();
  }

  /** Paragraph at the left margin (or indented), wrapping and flowing across pages. */
  para(
    text: string,
    opts: { face?: Face; size?: number; color?: string; indent?: number; gap?: number } = {},
  ): void {
    const { face = 'regular', size = 10.5, color = INK, indent = 0, gap = 4 } = opts;
    const blocks = mayContainMath(text) ? mathBlocks(text) : [{ display: false, text }];
    let drawn = false;
    blocks.forEach((block) => {
      const safe = pdfSafeText(block.text, this.fonts.has);
      this.lost += safe.lost;
      const clean = safe.text;
      if (!clean.trim()) return;
      // Display equations: their own lines, indented, a little air around them.
      const extra = block.display ? 18 : 0;
      if (block.display && drawn) this.doc.y += size * 0.25;
      this.style(face, size, color);
      this.text(clean, face, MARGIN.left + indent + extra, this.doc.y, {
        width: CONTENT_WIDTH - indent - extra,
        lineGap: size * 0.28,
      });
      if (block.display) this.doc.y += size * 0.25;
      drawn = true;
    });
    if (!drawn) return;
    this.doc.y += gap;
  }

  /** Bullet ("•", "–" …) with a hanging indent. */
  bullet(text: string, opts: { indent?: number; mark?: string; size?: number; face?: Face } = {}) {
    const { indent = 0, mark = '•', size = 10.5, face = 'regular' } = opts;
    const clean = this.clean(text);
    if (!clean.trim()) return;
    const hang = 14;
    this.style(face, size);
    const width = CONTENT_WIDTH - indent - hang;
    this.ensure(Math.min(this.doc.heightOfString(clean, { width, lineGap: size * 0.28 }), 40));
    const y = this.doc.y;
    this.style('regular', size, MUTED);
    this.doc.text(mark, MARGIN.left + indent, y, { width: hang, lineBreak: false });
    this.style(face, size);
    this.text(clean, face, MARGIN.left + indent + hang, y, { width, lineGap: size * 0.28 });
    this.doc.y += 3;
  }

  rule(gapBefore = 6, gapAfter = 10): void {
    this.doc.y += gapBefore;
    this.doc
      .moveTo(MARGIN.left, this.doc.y)
      .lineTo(PAGE.width - MARGIN.right, this.doc.y)
      .lineWidth(0.6)
      .strokeColor(RULE)
      .stroke();
    this.doc.y += gapAfter;
  }

  /** Section heading; starts a new page when asked or when the heading would be orphaned. */
  section(title: string, opts: { newPage?: boolean; note?: string } = {}): void {
    if (opts.newPage && this.doc.y > MARGIN.top + 1) this.doc.addPage();
    else {
      this.doc.y += 10;
      this.ensure(110);
    }
    this.style('semibold', 17);
    this.doc.text(this.clean(title), MARGIN.left, this.doc.y, { width: CONTENT_WIDTH });
    if (opts.note) {
      this.doc.y += 2;
      this.para(opts.note, { size: 9.5, color: MUTED, gap: 0 });
    }
    this.rule(4, 12);
  }

  subheading(text: string, size = 12.5): void {
    this.ensure(60);
    this.para(text, { face: 'semibold', size, gap: 3 });
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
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
  r.para('notes.jpg · Reviewer', { size: 9, color: SUBTLE, gap: 10 });
  r.para(data.title, { face: 'semibold', size: 24, gap: 4 });
  if (data.subject?.trim()) r.para(data.subject, { size: 12.5, color: MUTED, gap: 4 });
  const counts = [
    plural(data.topics.length, 'topic'),
    plural(data.definitions.length, 'definition'),
    plural(data.flashcards.length, 'flashcard'),
    plural(data.quiz.length, 'question'),
  ].join(' · ');
  r.para(`${counts}\nUpdated ${formatDate(data.updatedAt)}`, { size: 9.5, color: SUBTLE, gap: 0 });
  if (lost > 0) {
    r.doc.y += 6;
    r.para(LOST_NOTICE, { face: 'italic', size: 9, color: MUTED, gap: 0 });
  }
  r.rule(10, 14);
}

function writeWarnings(r: Reviewer, data: StudyData): void {
  const unsure = data.pages.filter((p) => p.confidence !== 'high' || p.unclearSegments.length > 0);
  if (data.warnings.length === 0 && unsure.length === 0) return;
  r.subheading('Check against your notes', 11.5);
  const pageName = new Map(data.pages.map((p, i) => [p.id, `Page ${i + 1}`]));
  for (const w of data.warnings) {
    const where = w.pageId && pageName.get(w.pageId);
    r.bullet(where ? `${where}: ${w.message}` : w.message, { size: 10, face: 'italic' });
  }
  for (const p of unsure) {
    const n = data.pages.indexOf(p) + 1;
    const bits = [`Page ${n} (${p.sourceName}) was read with ${p.confidence} confidence`];
    if (p.unclearSegments.length) bits.push(`${plural(p.unclearSegments.length, 'unclear part')}`);
    r.bullet(`${bits.join(', ')}. See the original text at the end.`, { size: 10, face: 'italic' });
  }
  r.doc.y += 6;
}

function writeTopics(r: Reviewer, data: StudyData): void {
  if (data.topics.length === 0) return;
  r.section('Topics');
  data.topics.forEach((topic, i) => {
    if (i > 0) r.doc.y += 8;
    r.subheading(`${i + 1}. ${topic.title}`);
    if (topic.summary.trim()) r.para(topic.summary, { gap: 6 });
    for (const point of topic.keyPoints) r.bullet(point);
  });
}

function writeDefinitions(r: Reviewer, data: StudyData): void {
  if (data.definitions.length === 0) return;
  r.section('Definitions');
  for (const d of data.definitions) {
    r.ensure(42);
    r.para(d.term, { face: 'semibold', size: 10.5, gap: 1 });
    r.para(d.definition, { indent: 12, gap: 8, color: '#222222' });
  }
}

/** Flashcards as a two-column Question | Answer list (stacked if a card is taller than a page). */
function writeFlashcards(r: Reviewer, data: StudyData): void {
  if (data.flashcards.length === 0) return;
  r.section('Flashcards', { note: 'Cover the right column and test yourself.' });
  const { doc } = r;
  const numW = 22;
  const gutter = 16;
  const colW = (CONTENT_WIDTH - numW - gutter) / 2;
  const xQ = MARGIN.left + numW;
  const xA = xQ + colW + gutter;
  const size = 10;
  const opts = { width: colW, lineGap: size * 0.28 };

  r.style('semibold', 9, SUBTLE);
  const headY = doc.y;
  doc.text('QUESTION', xQ, headY, { width: colW, lineBreak: false });
  doc.text('ANSWER', xA, headY, { width: colW, lineBreak: false });
  doc.y = headY + 16;

  data.flashcards.forEach((card, i) => {
    const front = r.clean(card.front);
    const back = r.clean(card.back);
    r.style('regular', size);
    const h = Math.max(doc.heightOfString(front, opts), doc.heightOfString(back, opts));
    const usable = r.bottom - MARGIN.top;
    if (h + 12 > usable) {
      // Too tall for side-by-side on one page: stack it and let it flow.
      r.ensure(40);
      r.para(`${i + 1}. ${card.front}`, { face: 'semibold', size });
      r.para(card.back, { indent: numW, size, gap: 8 });
      return;
    }
    r.ensure(h + 12);
    const y = doc.y;
    r.style('regular', size, SUBTLE);
    doc.text(String(i + 1), MARGIN.left, y, { width: numW - 4, lineBreak: false });
    r.style('regular', size);
    r.text(front, 'regular', xQ, y, opts);
    r.text(back, 'regular', xA, y, opts);
    doc.y = y + h + 6;
    doc
      .moveTo(MARGIN.left, doc.y)
      .lineTo(PAGE.width - MARGIN.right, doc.y)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
    doc.y += 6;
  });
}

function writeQuiz(r: Reviewer, data: StudyData): void {
  if (data.quiz.length === 0) return;
  r.section('Quiz', { newPage: true, note: 'Answers are on the answer key page after the quiz.' });
  data.quiz.forEach((q, i) => {
    r.ensure(30 + q.choices.length * 15);
    r.para(`${i + 1}. ${q.question}`, { face: 'semibold', size: 10.5, gap: 3 });
    q.choices.forEach((choice, c) =>
      r.bullet(choice, { indent: 14, mark: `${LETTERS[c]}.`, size: 10 }),
    );
    r.doc.y += 7;
  });

  r.section('Answer key', { newPage: true });
  data.quiz.forEach((q, i) => {
    const letter = LETTERS[q.answerIndex] ?? '?';
    r.ensure(30);
    r.para(`${i + 1}. ${letter} — ${q.choices[q.answerIndex] ?? ''}`, {
      face: 'semibold',
      size: 10,
      gap: 1,
    });
    if (q.explanation.trim())
      r.para(q.explanation, { indent: 14, size: 9.5, color: MUTED, gap: 6 });
    else r.doc.y += 5;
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
  const marks = ['', '•', '–', '◦', '·'];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (depth === 0) r.para(node.label, { face: 'semibold', size: 12, gap: 4 });
    else
      r.bullet(node.label, {
        indent: (depth - 1) * 16,
        mark: marks[depth] ?? '·',
        size: 10.5,
        face: depth === 1 ? 'semibold' : 'regular',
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
    r.subheading(`Page ${i + 1} · ${p.sourceName}`, 11);
    if (p.confidence !== 'high') {
      r.para(`Read with ${p.confidence} confidence.`, {
        face: 'italic',
        size: 9,
        color: MUTED,
        gap: 2,
      });
    }
    for (const seg of p.unclearSegments) {
      r.para(`Unclear: ${seg}`, { face: 'italic', size: 9, color: MUTED, gap: 2 });
    }
    r.doc.y += 2;
    r.para(p.extractedText, { size: 9.5, color: '#222222', gap: 12 });
  });
}

function writeFooters(r: Reviewer, data: StudyData): void {
  const { doc } = r;
  const range = doc.bufferedPageRange();
  const title = r.clean(data.title).replace(/\s+/g, ' ');
  const shortTitle = title.length > 70 ? `${title.slice(0, 69)}…` : title;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Writing below the bottom margin would make pdfkit add a page; lift the margin meanwhile.
    const saved = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = PAGE.height - 44;
    r.style('regular', 8.5, SUBTLE);
    doc.text(shortTitle, MARGIN.left, y, {
      width: CONTENT_WIDTH - 90,
      lineBreak: false,
      ellipsis: true,
    });
    doc.text(`${i + 1} / ${range.count}`, MARGIN.left, y, {
      width: CONTENT_WIDTH,
      align: 'right',
      lineBreak: false,
    });
    doc.page.margins.bottom = saved;
  }
}

/**
 * OpenType features switched off for every run of text (D78). Inter's contextual alternates
 * (`calt`, `rclt`) are by far the most expensive part of fontkit shaping (≈40% of a max-size
 * reviewer's render time) and only change rare glyphs (e.g. "->" drawn as an arrow) — for a
 * reviewer the plain characters are actually more faithful. Kerning and ligatures stay on.
 */
export const PDF_LAYOUT_FEATURES = Object.freeze({ calt: false, rclt: false });

type LayoutRun = (text: string, features?: unknown) => unknown;

/**
 * pdfkit lays out text through `EmbeddedFont.layoutRun(text, features)` and caches words only
 * when no features are passed, so the features can't go through `doc.text()` options without
 * losing that cache (5× slower). Instead the default feature set of each registered face is
 * changed at the source. Returns how many faces were patched (tests assert 3; if a pdfkit
 * update renames the internals the PDF is still correct, just slower).
 */
export function applyFastLayout(doc: PDFKit.PDFDocument, faces: readonly string[]): number {
  let patched = 0;
  for (const face of faces) {
    doc.font(face);
    const font = (doc as unknown as { _font?: { layoutRun?: LayoutRun; __fast?: boolean } })._font;
    if (!font || typeof font.layoutRun !== 'function' || font.__fast) continue;
    const original = font.layoutRun;
    font.layoutRun = function (this: unknown, text: string, features?: unknown) {
      return original.call(this, text, features ?? PDF_LAYOUT_FEATURES);
    };
    font.__fast = true;
    patched++;
  }
  return patched;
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

  doc.registerFont('regular', fonts.regular);
  doc.registerFont('semibold', fonts.semibold);
  doc.registerFont('italic', fonts.italic);
  doc.registerFont('math', fonts.math);
  applyFastLayout(doc, ['regular', 'semibold', 'italic', 'math']);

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
