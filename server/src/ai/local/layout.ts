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

/** Between the cells of a table row. */
export const CELL_GAP = '\t';

interface Placed<T> extends OcrLine {
  line: T;
}

const byTop = (a: OcrLine, b: OcrLine) => a.y0 + a.y1 - (b.y0 + b.y1);

/** Lines next to each other, joined into rows from left to right. */
function rows<T>(lines: Placed<T>[]): Placed<T>[][] {
  const out: Placed<T>[][] = [];
  for (const line of [...lines].sort(byTop)) {
    const row = out.findLast((r) => r.some((other) => sideBySide(line, other)));
    if (row && row.every((other) => sideBySide(line, other))) row.push(line);
    else out.push([line]);
  }
  return out.map((row) => row.sort((a, b) => a.x0 - b.x0));
}

/** A gutter needs this many lines on both sides, next to each other. */
const MIN_SIDE_LINES = 3;

/** On the same line, not just next to each other. */
const level = (a: OcrLine, b: OcrLine) =>
  sideBySide(a, b) && Math.abs(a.y0 + a.y1 - b.y0 - b.y1) < 0.8 * (a.y1 - a.y0);

/** A column of short cells runs along much of these lines, as in a table. */
function hasCellColumn(lines: readonly OcrLine[]): boolean {
  const height = Math.max(...lines.map((l) => l.y1)) - Math.min(...lines.map((l) => l.y0));
  return lineGroups(lines).some((g) => {
    const words = g.reduce((n, l) => n + l.words, 0) / g.length;
    const extent = Math.max(...g.map((l) => l.y1)) - Math.min(...g.map((l) => l.y0));
    return g.length >= MIN_COLUMN_LINES && words < MIN_COLUMN_WORDS && extent > 0.5 * height;
  });
}

type Band<T> = { left: Placed<T>[]; right: Placed<T>[]; across?: Placed<T> };

/** Everything left and right of x, between the lines that run across it. */
function bandsAt<T>(sorted: readonly Placed<T>[], x: number): Band<T>[] {
  const bands: Band<T>[] = [{ left: [], right: [] }];
  const width = Math.max(...sorted.map((l) => l.x1)) - Math.min(...sorted.map((l) => l.x0));
  for (const line of sorted) {
    const band = bands.at(-1)!;
    // A line may stick out a little (handwriting does not keep to a straight margin), and a label
    // in the gutter is not a title across both sides.
    if (Math.min(x - line.x0, line.x1 - x) > line.y1 - line.y0 && line.x1 - line.x0 > 0.3 * width) {
      band.across = line;
      bands.push({ left: [], right: [] });
    } else if (line.x0 + line.x1 < 2 * x) band.left.push(line);
    else band.right.push(line);
  }
  return bands;
}

/** Two texts next to each other, and not the cells of one table. */
function isSplit<T>({ left, right }: Band<T>): boolean {
  const smaller = left.length < right.length ? left : right;
  if (smaller.length < MIN_SIDE_LINES) return false;
  const isText = [left, right].every(
    (side) => side.reduce((n, l) => n + l.words, 0) / side.length > 2,
  );
  if (!isText || left.filter((l) => right.some((r) => sideBySide(l, r))).length < 2) return false;
  const other = smaller === left ? right : left;
  const inRows = smaller.filter((l) => other.some((o) => level(l, o))).length;
  return inRows < 0.85 * smaller.length || !hasCellColumn([...left, ...right]);
}

/**
 * Study sheets mix it all: columns, smaller columns inside them, drawings with labels. Finds the
 * gutter that separates the most lines, reads the left side, then the right side, each the same
 * way again; what has no gutter is read row by row.
 */
function mixedOrder<T>(lines: readonly Placed<T>[], depth = 0): Placed<T>[][] {
  const sorted = [...lines].sort(byTop);
  let best: { bands: Band<T>[]; score: number } | undefined;
  if (depth < 4 && lines.length >= 2 * MIN_SIDE_LINES) {
    for (const x of new Set(lines.map((l) => l.x0 - 0.5 * (l.y1 - l.y0)))) {
      const bands = bandsAt(sorted, x);
      const score = bands.reduce(
        (n, b) => n + (isSplit(b) ? Math.min(b.left.length, b.right.length) : 0),
        0,
      );
      if (score > (best?.score ?? 0)) best = { bands, score };
    }
  }
  if (!best) return rows(sorted);
  const out: Placed<T>[][] = [];
  let pending: Placed<T>[] = [];
  const flush = () => {
    if (pending.length > 0)
      out.push(...(pending.length < lines.length ? mixedOrder(pending, depth + 1) : rows(pending)));
    pending = [];
  };
  for (const band of best.bands) {
    if (isSplit(band)) {
      flush();
      out.push(...mixedOrder(band.left, depth + 1), ...mixedOrder(band.right, depth + 1));
    } else pending.push(...band.left, ...band.right);
    if (band.across) pending.push(band.across);
  }
  flush();
  return out;
}

/**
 * Puts loose lines in reading order: columns one after the other, everything else row by row,
 * with the cells of a table row on one line. Each result is one line of text.
 */
export function readingOrder<T>(lines: readonly (OcrLine & { line: T })[]): {
  parts: { line: T; gap: '' | ' ' | typeof CELL_GAP }[];
}[] {
  return mixedOrder(lines).map((row) => ({
    parts: row.map((cell, i) => {
      const before = row[i - 1];
      const wide = before && cell.x0 - before.x1 > 1.5 * (cell.y1 - cell.y0);
      return { line: cell.line, gap: !before ? '' : wide ? CELL_GAP : ' ' };
    }),
  }));
}
