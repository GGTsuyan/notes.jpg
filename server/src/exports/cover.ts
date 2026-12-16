import { readFileSync } from 'node:fs';
import * as fontkit from 'fontkit';
import sharp from 'sharp';
import type { StudyData } from '@notes-jpg/shared';
import { pdfSafeText } from './pdf.js';

/**
 * The cover card of notes.jpg (D49, D66): what people see when they open the downloaded `.jpg`
 * as a picture. 1200×1500, warm off-white, black type, hairlines — the app's design language.
 *
 * Text never depends on system fonts: every line is shaped with fontkit from the bundled Inter
 * TTFs (`server/assets/fonts/`) and written into the SVG as glyph outlines (`<path>`), which
 * sharp/librsvg rasterises. So the card renders the same on a bare Linux host, and the same
 * input gives byte-identical output. Characters Inter can't draw go through `pdfSafeText`
 * (emoji dropped, other scripts → "?").
 */

export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 1500;

const FONT_DIR = new URL('../../assets/fonts/', import.meta.url);

const COLORS = {
  paper: '#FAFAF8',
  ink: '#111111',
  muted: '#5F5E5A',
  subtle: '#8A8984',
  line: '#DEDDD8',
};

type Face = 'regular' | 'semibold';

interface Faces {
  regular: fontkit.Font;
  semibold: fontkit.Font;
}

let cachedFaces: Faces | null = null;

function loadFaces(): Faces {
  if (cachedFaces) return cachedFaces;
  const open = (name: string) => {
    const font = fontkit.create(readFileSync(new URL(name, FONT_DIR)));
    if (!('layout' in font)) throw new Error(`${name}: expected a single font`);
    return font;
  };
  cachedFaces = { regular: open('Inter-Regular.ttf'), semibold: open('Inter-SemiBold.ttf') };
  return cachedFaces;
}

interface TextStyle {
  face: Face;
  /** Font size in px. */
  size: number;
  /** Extra space after every glyph, in px (negative = tighter). */
  tracking?: number;
  color: string;
}

/** Characters both faces can draw; anything else goes through `pdfSafeText`. */
function coverSafe(text: string): string {
  const { regular, semibold } = loadFaces();
  return pdfSafeText(
    text,
    (cp) => regular.hasGlyphForCodePoint(cp) && semibold.hasGlyphForCodePoint(cp),
  )
    .text.replace(/\s+/g, ' ')
    .trim();
}

interface ShapedGlyph {
  id: number;
  x: number;
  y: number;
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
  const font = loadFaces()[style.face];
  const scale = style.size / font.unitsPerEm;
  const run = font.layout(text);
  const glyphs: ShapedGlyph[] = [];
  let x = 0;
  run.glyphs.forEach((g, i) => {
    const p = run.positions[i]!;
    glyphs.push({ id: g.id, x: x + p.xOffset * scale, y: -p.yOffset * scale });
    x += p.xAdvance * scale + (style.tracking ?? 0);
  });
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

/** Collects glyph outlines once per (face, glyph) and emits `<use>` references. */
class GlyphSheet {
  private readonly defs = new Map<string, string>();

  ref(face: Face, id: number): string {
    const key = `${face[0]}${id}`;
    if (!this.defs.has(key)) {
      const path = loadFaces()[face].getGlyph(id).path.toSVG();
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
    const font = loadFaces()[style.face];
    const k = Number((style.size / font.unitsPerEm).toFixed(6));
    const left = align === 'right' ? x - shaped.width : x;
    const uses: string[] = [];
    for (const g of shaped.glyphs) {
      const key = this.sheet.ref(style.face, g.id);
      if (!this.sheet.has(key)) continue; // space and other empty glyphs
      uses.push(
        `<use xlink:href="#${key}" transform="translate(${num(left + g.x)} ${num(y + g.y)}) scale(${k} ${-k})"/>`,
      );
    }
    this.parts.push(`<g fill="${style.color}">${uses.join('')}</g>`);
    return shaped.width;
  }

  rule(x1: number, x2: number, y: number) {
    this.parts.push(
      `<rect x="${num(x1)}" y="${num(y)}" width="${num(x2 - x1)}" height="2" fill="${COLORS.line}"/>`,
    );
  }

  toSvg(): string {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `width="${COVER_WIDTH}" height="${COVER_HEIGHT}" viewBox="0 0 ${COVER_WIDTH} ${COVER_HEIGHT}">` +
      `<rect width="${COVER_WIDTH}" height="${COVER_HEIGHT}" fill="${COLORS.paper}"/>` +
      this.sheet.toSvg() +
      this.parts.join('') +
      `</svg>`
    );
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the cover says, in display order (exported for tests). */
export interface CoverContent {
  title: string[];
  subject: string | null;
  topics: string[];
  moreTopics: number;
  counts: string;
  footer: string;
}

const X = 104;
const RIGHT = COVER_WIDTH - 104;
const WIDTH = RIGHT - X;
const STYLES = {
  wordmark: { face: 'semibold', size: 30, tracking: -0.3, color: COLORS.ink },
  label: { face: 'semibold', size: 20, tracking: 2.4, color: COLORS.subtle },
  title: { face: 'semibold', size: 84, tracking: -2.2, color: COLORS.ink },
  subject: { face: 'regular', size: 34, tracking: -0.2, color: COLORS.muted },
  topicNo: { face: 'regular', size: 26, tracking: 0.5, color: COLORS.subtle },
  topic: { face: 'regular', size: 36, tracking: -0.3, color: COLORS.ink },
  more: { face: 'regular', size: 28, color: COLORS.subtle },
  counts: { face: 'regular', size: 28, tracking: -0.1, color: COLORS.muted },
  footer: { face: 'semibold', size: 32, tracking: -0.3, color: COLORS.ink },
  footerNote: { face: 'regular', size: 24, color: COLORS.subtle },
} satisfies Record<string, TextStyle>;

const MAX_TOPICS = 6;
const TITLE_LINE = 92;
const TOPIC_LINE = 66;

export function coverContent(data: StudyData): CoverContent {
  const safeTitle = coverSafe(data.title);
  // A title made only of characters Inter lacks would show as "???"; say something useful.
  const title = /[\p{L}\p{N}]/u.test(safeTitle) ? safeTitle : 'Study notes';
  const subject = data.subject ? coverSafe(data.subject) : '';
  const topics = data.topics.map((t) => coverSafe(t.title)).filter((t) => /[\p{L}\p{N}]/u.test(t));
  const shownTopics = topics.slice(0, MAX_TOPICS);
  const counts = [
    data.flashcards.length > 0 ? plural(data.flashcards.length, 'flashcard') : null,
    data.quiz.length > 0 ? plural(data.quiz.length, 'quiz question') : null,
    data.topics.length > 0 ? plural(data.topics.length, 'topic') : null,
  ].filter(Boolean);
  return {
    title: wrapText(title, STYLES.title, WIDTH, 3),
    subject: subject ? fitWithEllipsis(subject, STYLES.subject, WIDTH) : null,
    topics: shownTopics.map((t) => fitWithEllipsis(t, STYLES.topic, WIDTH - 72)),
    moreTopics: topics.length - shownTopics.length,
    counts: counts.join('  ·  '),
    footer: 'Rename to .html · .pdf · .zip',
  };
}

/** The cover as an SVG document (glyph outlines only, no `<text>`). */
export function coverSvg(data: StudyData): string {
  const c = coverContent(data);
  const canvas = new Canvas();

  // Header: wordmark + hairline.
  canvas.text('notes.jpg', X, 140, STYLES.wordmark);
  canvas.rule(X, RIGHT, 188);

  // Title block.
  let y = 340;
  for (const line of c.title) {
    canvas.text(line, X, y, STYLES.title);
    y += TITLE_LINE;
  }
  y -= TITLE_LINE;
  if (c.subject) {
    y += 70;
    canvas.text(c.subject, X, y, STYLES.subject);
  }

  // Topics.
  const footerRule = 1316;
  const countsY = footerRule - 64;
  if (c.topics.length > 0) {
    y += 120;
    canvas.text('TOPICS', X, y, STYLES.label);
    y += 30;
    const total = c.topics.length + c.moreTopics;
    let room = Math.floor((countsY - 90 - y) / TOPIC_LINE);
    // Leave space for the "+ N more topics" line when not everything fits.
    if (total > room) room = Math.floor((countsY - 90 - 60 - y) / TOPIC_LINE);
    const shown = c.topics.slice(0, Math.max(0, room));
    const hidden = c.topics.length - shown.length + c.moreTopics;
    for (const [i, topic] of shown.entries()) {
      y += TOPIC_LINE;
      canvas.text(String(i + 1).padStart(2, '0'), X, y - 2, STYLES.topicNo);
      canvas.text(topic, X + 72, y, STYLES.topic);
    }
    if (hidden > 0 && shown.length > 0) {
      y += 54;
      canvas.text(`+ ${plural(hidden, 'more topic')}`, X + 72, y, STYLES.more);
    }
  }

  if (c.counts) canvas.text(c.counts, X, countsY, STYLES.counts);

  // Footer: how to use the file.
  canvas.rule(X, RIGHT, footerRule);
  canvas.text(c.footer, X, 1394, STYLES.footer);
  canvas.text('One file: picture, study site, reviewer and package.', X, 1440, STYLES.footerNote);

  return canvas.toSvg();
}

export interface CoverOptions {
  /** JPEG quality 1–100 (default 86). The polyglot retries other values (D47). */
  quality?: number;
}

/** Renders the cover card to a baseline JPEG (sRGB, 4:2:0, no metadata). Deterministic. */
export async function renderCoverJpeg(
  data: StudyData,
  options: CoverOptions = {},
): Promise<Buffer> {
  return renderSvgJpeg(coverSvg(data), options.quality ?? 86);
}

/** Rasterises an SVG produced by {@link coverSvg} (exposed so retries don't re-layout). */
export async function renderSvgJpeg(svg: string, quality: number): Promise<Buffer> {
  return sharp(Buffer.from(svg, 'utf8'), { density: 72 })
    .flatten({ background: COLORS.paper })
    .jpeg({ quality, mozjpeg: false, progressive: false, chromaSubsampling: '4:2:0' })
    .toBuffer();
}
