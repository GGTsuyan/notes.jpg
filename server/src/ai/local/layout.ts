/**
 * Picks between the two ways Tesseract can read a page (D97). Automatic layout reads columns one
 * after the other, but it can split a term/definition table into columns and is slightly weaker on
 * joined-up handwriting. Single-block mode reads straight across, which is right for those two.
 */
export interface OcrLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Words on the line. */
  words: number;
}

/** Automatic layout is trusted on a page without columns when its mean confidence is at least this. */
const CLEAR_READ = 93;
/** Shorter "columns" than this are stray fragments. */
const MIN_COLUMN_LINES = 3;
/** Lines of a text column are longer than the cells of a table, which hold a word or two. */
const MIN_COLUMN_WORDS = 2.5;
/** Single-block mode sometimes loses a page (a ruled table); below this share it is not used. */
const LOST_SHARE = 0.7;

function sideBySide(a: OcrLine, b: OcrLine): boolean {
  if (a.x1 > b.x0 && b.x1 > a.x0) return false;
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);
}

/** Lines that have another line next to them, grouped from left to right. */
function lineGroups(lines: readonly OcrLine[]): OcrLine[][] {
  const beside = lines
    .filter((a) => lines.some((b) => b !== a && sideBySide(a, b)))
    .sort((a, b) => a.x0 - b.x0);
  const groups: OcrLine[][] = [];
  for (const line of beside) {
    const group = groups.at(-1);
    const ends = group?.map((l) => l.x1).sort((a, b) => a - b);
    // The median end, so a tilted photo (where columns overlap a little) still splits.
    if (group && ends && line.x0 < ends[Math.floor(ends.length / 2)]!) group.push(line);
    else groups.push([line]);
  }
  return groups;
}

export type Layout = 'columns' | 'side-by-side' | 'plain';

/** `columns`: running text in columns. `side-by-side`: a table or loose pieces. `plain`: neither. */
export function pageLayout(lines: readonly OcrLine[]): Layout {
  const groups = lineGroups(lines);
  if (groups.length === 0) return 'plain';
  const columns = groups.filter((g) => g.length >= MIN_COLUMN_LINES);
  const isText = (g: OcrLine[]) =>
    g.reduce((n, l) => n + l.words, 0) / g.length >= MIN_COLUMN_WORDS;
  return columns.length >= 2 && columns.every(isText) ? 'columns' : 'side-by-side';
}

const meanConfidence = (words: readonly { confidence: number }[]) =>
  words.length === 0 ? 0 : words.reduce((n, w) => n + w.confidence, 0) / words.length;

/** True when the automatic-layout read can be used without a second, single-block read. */
export function keepAutoRead(
  lines: readonly OcrLine[],
  words: readonly { confidence: number }[],
): boolean {
  const layout = pageLayout(lines);
  return layout === 'columns' || (layout === 'plain' && meanConfidence(words) >= CLEAR_READ);
}

/** True when the single-block read lost much of what automatic layout had read. */
export function lostText(
  block: readonly { confidence: number }[],
  auto: readonly { confidence: number }[],
): boolean {
  const total = (words: readonly { confidence: number }[]) =>
    words.reduce((n, w) => n + w.confidence, 0);
  return total(block) < LOST_SHARE * total(auto);
}
