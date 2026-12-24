import sharp from 'sharp';
import { mathToPlainText, type StudyData } from '@notes-jpg/shared';
import { fontRuns, loadPdfFonts, pdfSafeText, type FontName } from './pdf.js';
import { THEME, plural } from './theme.js';

/**
 * The picture in notes.jpg (D49, D66, D106): what people see when they open the downloaded
 * `.jpg`. 1200×1500, a one-page study sheet in the app's design language: title, topics, key
 * terms with their meanings, counts, and how to open the rest of the file.
 *
 * Text never depends on system fonts: every line is shaped with fontkit from the bundled TTFs
 * (`server/assets/fonts/`) and written into the SVG as glyph outlines (`<path>`), which
 * sharp/librsvg rasterises. So the sheet renders the same on a bare Linux host, and the same
 * input gives byte-identical output. A line is set in Schibsted Grotesk, or all of it in Inter
 * if Schibsted lacks a character; symbols neither has come from Noto Sans Math. Anything else
 * goes through `pdfSafeText` (emoji dropped, other scripts → "?"). Every block is measured
 * before it is drawn, so text can't overlap or run off the sheet.
 */

export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 1500;

type Face = 'regular' | 'semibold';

interface TextStyle {
  face: Face;
  /** Font size in px. */
  size: number;
  /** Extra space after every glyph, in px (negative = tighter). */
  tracking?: number;
  color: string;
}

/** One line of drawable text: math as readable Unicode, characters no face has dropped or "?". */
function coverSafe(text: string): string {
  return pdfSafeText(mathToPlainText(text), loadPdfFonts().has).text.replace(/\s+/g, ' ').trim();
}

const readable = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** The font runs of one line: a single text face for the whole line, plus math symbols. */
function lineRuns(text: string, face: Face) {
  const fonts = loadPdfFonts();
  const runs = fontRuns(text, face, fonts);
  if (!runs.some((r) => r.font.startsWith('inter-'))) return runs;
  return fontRuns(text, face, { ...fonts, site: () => false });
}

interface ShapedGlyph {
  font: FontName;
  id: number;
  x: number;
  y: number;
  /** Font units → px. */
  scale: number;
}

interface Shaped {
  glyphs: ShapedGlyph[];
  /** Advance width in px. */
  width: number;
}

const shapeCache = new Map<string, Shaped>();

function shape(text: string, style: TextStyle): Shaped {
  const key = `${style.face}|${style.size}|${style.tracking ?? 0}|${text}`;
  const hit = shapeCache.get(key);
  if (hit) return hit;
  const glyphs: ShapedGlyph[] = [];
  let x = 0;
  for (const { font, text: part } of lineRuns(text, style.face)) {
    const face = loadPdfFonts().faces[font];
    const scale = style.size / face.unitsPerEm;
    const run = face.layout(part);
    run.glyphs.forEach((g, i) => {
      const p = run.positions[i]!;
      glyphs.push({ font, id: g.id, x: x + p.xOffset * scale, y: -p.yOffset * scale, scale });
      x += p.xAdvance * scale + (style.tracking ?? 0);
    });
  }
  const shaped = { glyphs, width: Math.max(0, x - (style.tracking ?? 0)) };
  if (shapeCache.size > 2000) shapeCache.clear();
  shapeCache.set(key, shaped);
  return shaped;
}

const ELLIPSIS = '…';

/** Cuts `text` so it fits `maxWidth`, adding "…" when anything was removed. */
function fitWithEllipsis(text: string, style: TextStyle, maxWidth: number): string {
  if (shape(text, style).width <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = `${chars.slice(0, mid).join('').trimEnd()}${ELLIPSIS}`;
    if (shape(candidate, style).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join('').trimEnd()}${ELLIPSIS}`;
}

/**
 * Greedy word wrap into at most `maxLines` lines; words wider than a line are broken by
 * character; the last line gets "…" if text remains.
 */
export function wrapText(
  text: string,
  style: TextStyle,
  maxWidth: number,
  maxLines: number,
): string[] {
  const fits = (t: string) => shape(t, style).width <= maxWidth;
  const words = text.split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  let rest = false;
  for (const w of words) {
    let word = w;
    const candidate = current ? `${current} ${word}` : word;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
      if (lines.length === maxLines) {
        rest = true;
        break;
      }
    }
    // A word wider than the line is broken by character.
    while (!fits(word)) {
      const chars = Array.from(word);
      let n = 1;
      while (n < chars.length && fits(chars.slice(0, n + 1).join(''))) n++;
      lines.push(chars.slice(0, n).join(''));
      word = chars.slice(n).join('');
      if (lines.length === maxLines) {
        rest = true;
        break;
      }
    }
    if (rest) break;
    current = word;
  }
  if (!rest && current) {
    if (lines.length < maxLines) lines.push(current);
    else rest = true;
  }
  if (rest && lines.length > 0) {
    const last = lines.length - 1;
    lines[last] = fitWithEllipsis(`${lines[last]!}${ELLIPSIS}`, style, maxWidth);
  }
  return lines;
}

const num = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Collects glyph outlines once per (font, glyph) and emits `<use>` references. */
class GlyphSheet {
  private readonly defs = new Map<string, string>();

  ref(font: FontName, id: number): string {
    const key = `${font}-${id}`;
    if (!this.defs.has(key)) {
      const path = loadPdfFonts().faces[font].getGlyph(id).path.toSVG();
      this.defs.set(key, path);
    }
    return key;
  }

  /** `<defs>` with one path per glyph in font units (y up). */
  toSvg(): string {
    const items = [...this.defs.entries()]
      .filter(([, d]) => d.length > 0)
      .map(([key, d]) => `<path id="${key}" d="${d}"/>`);
    return `<defs>${items.join('')}</defs>`;
  }

  has(key: string): boolean {
    return (this.defs.get(key) ?? '').length > 0;
  }
}

class Canvas {
  readonly sheet = new GlyphSheet();
  private readonly parts: string[] = [];

  /** Draws one line of text with its baseline at y. `align: 'right'` treats x as the right edge. */
  text(line: string, x: number, y: number, style: TextStyle, align: 'left' | 'right' = 'left') {
    if (!line) return 0;
    const shaped = shape(line, style);
    const left = align === 'right' ? x - shaped.width : x;
    const uses: string[] = [];
    for (const g of shaped.glyphs) {
      const key = this.sheet.ref(g.font, g.id);
      if (!this.sheet.has(key)) continue; // space and other empty glyphs
      const k = Number(g.scale.toFixed(6));
      uses.push(
        `<use xlink:href="#${key}" transform="translate(${num(left + g.x)} ${num(y + g.y)}) scale(${k} ${-k})"/>`,
      );
    }
    this.parts.push(`<g fill="${style.color}">${uses.join('')}</g>`);
    return shaped.width;
  }

  rule(x1: number, x2: number, y: number, color: string) {
    this.parts.push(
      `<rect x="${num(x1)}" y="${num(y)}" width="${num(x2 - x1)}" height="2" fill="${color}"/>`,
    );
  }

  toSvg(): string {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `width="${COVER_WIDTH}" height="${COVER_HEIGHT}" viewBox="0 0 ${COVER_WIDTH} ${COVER_HEIGHT}">` +
      `<rect width="${COVER_WIDTH}" height="${COVER_HEIGHT}" fill="${THEME.paper}"/>` +
      this.sheet.toSvg() +
      this.parts.join('') +
      `</svg>`
    );
  }
}

export interface CoverTerm {
  term: string[];
  meaning: string[];
}

/** What the sheet says, in display order, already cut to the space there is (for tests too). */
export interface CoverContent {
  title: string[];
  subject: string | null;
  topics: string[];
  moreTopics: number;
  /** Definitions; empty when the notes have none. */
  terms: CoverTerm[];
  /** Key points of the first topics, shown when there are no definitions. */
  points: string[][];
  counts: string;
  footer: string;
}

const X = 88;
const RIGHT = COVER_WIDTH - X;
const WIDTH = RIGHT - X;
const NUM_WIDTH = 56;
const TERM_WIDTH = 296;
const MEANING_X = X + TERM_WIDTH + 40;

const STYLES = {
  wordmark: { face: 'semibold', size: 30, tracking: -0.3, color: THEME.ink },
  subject: { face: 'regular', size: 32, tracking: -0.2, color: THEME.muted },
  heading: { face: 'semibold', size: 30, tracking: -0.4, color: THEME.ink },
  number: { face: 'regular', size: 24, color: THEME.subtle },
  topic: { face: 'regular', size: 30, tracking: -0.2, color: THEME.ink },
  more: { face: 'regular', size: 26, color: THEME.subtle },
  term: { face: 'semibold', size: 26, tracking: -0.1, color: THEME.ink },
  meaning: { face: 'regular', size: 26, tracking: -0.1, color: THEME.muted },
  counts: { face: 'regular', size: 24, color: THEME.muted },
  footer: { face: 'semibold', size: 28, tracking: -0.2, color: THEME.ink },
} satisfies Record<string, TextStyle>;

/** Title sizes by line count: a short title is large, a long one still fits in three lines. */
const TITLES = [
  { size: 88, tracking: -3 },
  { size: 72, tracking: -2.3 },
  { size: 60, tracking: -1.8 },
].map((t) => ({ ...t, face: 'semibold', color: THEME.ink }) as const);
const TITLE_LEADING = 1.08;

const TITLE_TOP = 208;
const FOOTER_RULE = 1374;
/** Content ends here at the latest. */
const CONTENT_BOTTOM = FOOTER_RULE - 36;

const SECTION_GAP = 60;
/** From the top of a section to its first row: heading and rule. */
const HEADING_HEIGHT = 48;
const TOPIC_ROW = 50;
const TEXT_LINE = 34;
const ROW_PADDING = 15;

const MAX_TOPICS = 5;
const MAX_TERMS = 5;
const MAX_TERMS_ALONE = 12;
const MAX_POINTS = 8;

const termHeight = (t: CoverTerm) =>
  Math.max(t.term.length, t.meaning.length) * TEXT_LINE + ROW_PADDING * 2;
const pointHeight = (lines: string[]) => lines.length * TEXT_LINE + ROW_PADDING * 2;
const topicsHeight = (shown: number, total: number) =>
  shown === 0 ? 0 : 10 + (shown + (total > shown ? 1 : 0)) * TOPIC_ROW;

function fitTitle(title: string): { lines: string[]; style: TextStyle } {
  for (const [i, style] of TITLES.entries()) {
    const lines = wrapText(title, style, WIDTH, i + 1);
    if (
      i === TITLES.length - 1 ||
      lines.join('') === title.replace(/ /g, '') ||
      lines.join(' ') === title
    )
      return { lines, style };
  }
  throw new Error('unreachable');
}

/** Height of the title block, subject included. */
function titleHeight(title: { lines: string[]; style: TextStyle }, subject: string | null): number {
  return title.lines.length * title.style.size * TITLE_LEADING + (subject ? 64 : 0);
}

function layout(data: StudyData): CoverContent & { titleStyle: TextStyle } {
  const safeTitle = coverSafe(data.title);
  // A title made only of characters no face has would show as "???"; say something useful.
  const title = fitTitle(readable(safeTitle) ? safeTitle : 'Study notes');
  const safeSubject = data.subject ? coverSafe(data.subject) : '';
  const subject = safeSubject ? fitWithEllipsis(safeSubject, STYLES.subject, WIDTH) : null;

  const topics = data.topics.map((t) => coverSafe(t.title)).filter(readable);
  const terms: CoverTerm[] = [];
  for (const d of data.definitions) {
    if (terms.length === MAX_TERMS_ALONE) break;
    const term = coverSafe(d.term);
    const meaning = coverSafe(d.definition);
    if (!readable(term) || !readable(meaning)) continue;
    terms.push({
      term: wrapText(term, STYLES.term, TERM_WIDTH, 2),
      meaning: wrapText(meaning, STYLES.meaning, RIGHT - MEANING_X, 2),
    });
  }
  const points: string[][] = [];
  if (terms.length === 0)
    for (const point of data.topics.flatMap((t) => t.keyPoints)) {
      if (points.length === MAX_POINTS) break;
      const text = coverSafe(point);
      if (readable(text)) points.push(wrapText(text, STYLES.meaning, WIDTH, 2));
    }

  // Take rows away until everything fits, first from the longer list.
  let topicCount = Math.min(topics.length, MAX_TOPICS);
  let termCount = Math.min(terms.length, topicCount ? MAX_TERMS : MAX_TERMS_ALONE);
  let pointCount = points.length;
  const room = CONTENT_BOTTOM - TITLE_TOP - titleHeight(title, subject);
  const needed = () => {
    let h = 0;
    if (topicCount) h += SECTION_GAP + HEADING_HEIGHT + topicsHeight(topicCount, topics.length);
    const rows = [
      ...terms.slice(0, termCount).map(termHeight),
      ...points.slice(0, pointCount).map(pointHeight),
    ];
    if (rows.length) h += SECTION_GAP + HEADING_HEIGHT + rows.reduce((a, b) => a + b, 0);
    return h;
  };
  while (needed() > room) {
    if (termCount + pointCount >= topicCount && termCount + pointCount > 0) {
      if (termCount) termCount--;
      else pointCount--;
    } else if (topicCount > 0) topicCount--;
    else break;
  }

  const counts = [
    data.topics.length > 0 ? plural(data.topics.length, 'topic') : null,
    data.flashcards.length > 0 ? plural(data.flashcards.length, 'flashcard') : null,
    data.quiz.length > 0 ? plural(data.quiz.length, 'question') : null,
  ].filter(Boolean);
  return {
    title: title.lines,
    titleStyle: title.style,
    subject,
    topics: topics
      .slice(0, topicCount)
      .map((t) => fitWithEllipsis(t, STYLES.topic, WIDTH - NUM_WIDTH)),
    moreTopics: topics.length - topicCount,
    terms: terms.slice(0, termCount),
    points: points.slice(0, pointCount),
    counts: counts.join(' · '),
    footer: 'Rename to .html · .pdf · .zip',
  };
}

export function coverContent(data: StudyData): CoverContent {
  const { titleStyle: _style, ...content } = layout(data);
  return content;
}

/** The sheet as an SVG document (glyph outlines only, no `<text>`). */
export function coverSvg(data: StudyData): string {
  const c = layout(data);
  const canvas = new Canvas();

  canvas.text('notes.jpg', X, 118, STYLES.wordmark);

  // `y` is the top of the next block; baselines are derived from it.
  let y = TITLE_TOP;
  const { size } = c.titleStyle;
  c.title.forEach((line, i) =>
    canvas.text(line, X, y + size * (0.82 + i * TITLE_LEADING), c.titleStyle),
  );
  if (c.subject)
    canvas.text(c.subject, X, y + c.title.length * size * TITLE_LEADING + 44, STYLES.subject);
  y += titleHeight({ lines: c.title, style: c.titleStyle }, c.subject);

  const heading = (text: string) => {
    y += SECTION_GAP;
    canvas.text(text, X, y + 26, STYLES.heading);
    y += HEADING_HEIGHT;
    canvas.rule(X, RIGHT, y - 2, THEME.lineStrong);
  };

  if (c.topics.length > 0) {
    heading('Topics');
    y += 10;
    c.topics.forEach((topic, i) => {
      canvas.text(String(i + 1), X, y + 34, STYLES.number);
      canvas.text(topic, X + NUM_WIDTH, y + 34, STYLES.topic);
      y += TOPIC_ROW;
    });
    if (c.moreTopics > 0) {
      canvas.text(`+ ${c.moreTopics} more`, X + NUM_WIDTH, y + 34, STYLES.more);
      y += TOPIC_ROW;
    }
  }

  const rows = c.terms.length + c.points.length;
  if (rows > 0) heading(c.terms.length > 0 ? 'Key terms' : 'Key points');
  const row = (height: number, columns: Array<[string[], number, TextStyle]>, last: boolean) => {
    for (const [lines, x, style] of columns)
      lines.forEach((line, i) => canvas.text(line, x, y + ROW_PADDING + 25 + i * TEXT_LINE, style));
    y += height;
    if (!last) canvas.rule(X, RIGHT, y - 1, THEME.line);
  };
  c.terms.forEach((t, i) =>
    row(
      termHeight(t),
      [
        [t.term, X, STYLES.term],
        [t.meaning, MEANING_X, STYLES.meaning],
      ],
      i === rows - 1,
    ),
  );
  c.points.forEach((p, i) => row(pointHeight(p), [[p, X, STYLES.meaning]], i === rows - 1));

  // Footer: how to use the file, and what is in it.
  canvas.rule(X, RIGHT, FOOTER_RULE, THEME.lineStrong);
  canvas.text(c.footer, X, 1430, STYLES.footer);
  if (c.counts) canvas.text(c.counts, RIGHT, 1430, STYLES.counts, 'right');

  return canvas.toSvg();
}

export interface CoverOptions {
  /** JPEG quality 1–100 (default 86). The polyglot retries other values (D47). */
  quality?: number;
}

/** Renders the study sheet to a baseline JPEG (sRGB, 4:2:0, no metadata). Deterministic. */
export async function renderCoverJpeg(
  data: StudyData,
  options: CoverOptions = {},
): Promise<Buffer> {
  return renderSvgJpeg(coverSvg(data), options.quality ?? 86);
}

/** Rasterises an SVG produced by {@link coverSvg} (exposed so retries don't re-layout). */
export async function renderSvgJpeg(svg: string, quality: number): Promise<Buffer> {
  return sharp(Buffer.from(svg, 'utf8'), { density: 72 })
    .flatten({ background: THEME.paper })
    .jpeg({ quality, mozjpeg: false, progressive: false, chromaSubsampling: '4:2:0' })
    .toBuffer();
}
