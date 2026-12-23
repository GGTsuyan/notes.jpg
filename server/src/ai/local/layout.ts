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

/** Columns one after the other. A line across several columns (a title) comes between them. */
function columnOrder<T>(lines: Placed<T>[]): Placed<T>[] {
  const columns = (lineGroups(lines) as Placed<T>[][])
    .filter((g) => g.length >= MIN_COLUMN_LINES)
    .map((g) => {
      const middle = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(n.length / 2)]!;
      return { x0: middle(g.map((l) => l.x0)), x1: Math.max(...g.map((l) => l.x1)) };
    });
  const share = (line: OcrLine, c: { x0: number; x1: number }) =>
    Math.max(0, Math.min(line.x1, c.x1) - Math.max(line.x0, c.x0));
  const out: Placed<T>[] = [];
  let bands: Placed<T>[][] = columns.map(() => []);
  const flush = () => {
    for (const band of bands) out.push(...band);
    bands = columns.map(() => []);
  };
  for (const line of [...lines].sort(byTop)) {
    const width = line.x1 - line.x0;
    const covered = columns.filter((c) => share(line, c) > 0.25 * (c.x1 - c.x0));
    const alone = !lines.some((other) => other !== line && sideBySide(line, other));
    if (covered.length > 1 && alone && width > 0) {
      flush();
      out.push(line);
      continue;
    }
    let best = 0;
    columns.forEach((c, i) => {
      if (share(line, c) > share(line, columns[best]!)) best = i;
    });
    bands[best]!.push(line);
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
  const placed = [...lines];
  if (pageLayout(placed) === 'columns') {
    return columnOrder(placed).map(({ line }) => ({ parts: [{ line, gap: '' }] }));
  }
  return rows(placed).map((row) => ({
    parts: row.map((cell, i) => {
      const before = row[i - 1];
      const wide = before && cell.x0 - before.x1 > 1.5 * (cell.y1 - cell.y0);
      return { line: cell.line, gap: !before ? '' : wide ? CELL_GAP : ' ' };
    }),
  }));
}
