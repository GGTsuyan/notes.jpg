import type { Page, StudyWarning } from '@notes-jpg/shared';
import { importedNameIndex, type UploadItem } from './files';
import { isShrinkable, shrunkName } from './shrinkCore';

/**
 * Links each page of the study data back to the original file it was read from, so the student
 * can compare the text with the photo / PDF page.
 *
 * What the pipeline provides (server/src/upload/prepare.ts + ai/normalize.ts): every page gets
 * `id` = `p<n>` and `sourceName` = the uploaded file's display name, or `"<name> (page <n>)"`
 * for a page of a PDF with more than one page. That name is the ONLY link between a page and a
 * file: there is no file id, hash or offset. Images may be renamed on the way (a light copy of
 * `photo.png` is sent as `photo.jpg`). Topics, definitions, flashcards and quiz questions carry no
 * page link at all.
 *
 * Originals restored from an export lost their names: the package stores them as
 * `originals/page-<N>.<ext>`, where N is the file's position in the exported list (uploads in page
 * order, then pages added later — the same order the pages were read in, since pages are only
 * ever appended). They are matched by that position instead (`importedMatches`).
 *
 * Every match here is exact; anything ambiguous resolves to null rather than a guess.
 */

/** One honest sentence for places that would want a page reference for a study item. */
export const ITEM_SOURCE_UNAVAILABLE =
  'Summaries, cards and questions aren’t linked to specific pages when notes are read, so page references for them aren’t available.';

/** Where a page's original lives. */
export interface OriginalMatch {
  item: UploadItem;
  /** 1-based page inside the file (always 1 for images). */
  pageNumber: number;
  /**
   * PDFs only: whether the page name says the PDF has several pages (`"x.pdf (page 2)"`) or one
   * (`"x.pdf"`). The viewer checks the real page count against it before showing anything.
   */
  multiPage: boolean;
}

export interface OriginalSources {
  /** All pages of the study data, in order (only `sourceName` is used). */
  pages: readonly Pick<Page, 'sourceName'>[];
  /** `state.files`: the uploads that were read, in page order. */
  files: readonly UploadItem[];
  /** `state.keptOriginals`: restored originals and pages added later, in order. */
  keptOriginals: readonly UploadItem[];
}

/**
 * The server's `displayName` (server/src/upload/prepare.ts): path parts, control characters and
 * bidi overrides removed, `<`/`>` replaced, clipped to 120 characters.
 */
export function sourceDisplayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .trim();
  const clipped = cleaned.length > 120 ? `${cleaned.slice(0, 117)}…` : cleaned;
  return clipped || 'file';
}

const PDF_PAGE = /^(.*) \(page (\d+)\)$/;

type NameMatch = 'exact' | 'renamed';

/** How `item` can have produced a page named `name` as a whole file (not a PDF page). */
function wholeFileMatch(item: UploadItem, name: string): NameMatch | null {
  if (sourceDisplayName(item.file.name) === name) {
    // A PDF known to have several pages never produces a page named just "x.pdf".
    if (item.kind === 'pdf' && item.pageCount !== undefined && item.pageCount > 1) return null;
    return 'exact';
  }
  if (item.kind === 'image' && isShrinkable(item.file)) {
    if (sourceDisplayName(shrunkName(item.file.name)) === name) return 'renamed';
  }
  return null;
}

/** Original files that could have produced a page named `sourceName`, in page order. */
function candidatesFor(sourceName: string, all: readonly UploadItem[]) {
  const whole: { item: UploadItem; how: NameMatch }[] = [];
  for (const item of all) {
    const how = wholeFileMatch(item, sourceName);
    if (how) whole.push({ item, how });
  }
  const pdfPage = PDF_PAGE.exec(sourceName);
  const pageNumber = pdfPage ? Number(pdfPage[2]) : 0;
  const inPdf =
    pdfPage && Number.isSafeInteger(pageNumber) && pageNumber >= 1
      ? all.filter(
          (item) =>
            item.kind === 'pdf' &&
            sourceDisplayName(item.file.name) === pdfPage[1] &&
            (item.pageCount === undefined || (item.pageCount > 1 && item.pageCount >= pageNumber)),
        )
      : [];
  return { whole, inPdf, pageNumber };
}

/**
 * Name-based match of the page at `index` among `all` (uploads, then kept originals). Pages with
 * the same name are paired with same-named files by order, and only when both counts agree.
 */
function matchByName(
  pages: readonly Pick<Page, 'sourceName'>[],
  index: number,
  all: readonly UploadItem[],
): OriginalMatch | null {
  const name = pages[index]?.sourceName;
  if (name === undefined) return null;
  const occurrence = pages.slice(0, index).filter((p) => p.sourceName === name).length;
  const total = pages.filter((p) => p.sourceName === name).length;

  const { whole, inPdf, pageNumber } = candidatesFor(name, all);
  if (whole.length > 0 && inPdf.length > 0) return null; // two readings of one name

  if (inPdf.length > 0) {
    if (inPdf.length !== total) return null;
    const item = inPdf[occurrence];
    return item ? { item, pageNumber, multiPage: true } : null;
  }
  if (whole.length === 0 || whole.length !== total) return null;
  // "a.png" may or may not have been renamed "a.jpg" on the way: with a real "a.jpg" too, the
  // order can't be trusted.
  if (whole.length > 1 && whole.some((c) => c.how === 'renamed')) return null;
  const item = whole[occurrence]?.item;
  return item ? { item, pageNumber: 1, multiPage: false } : null;
}

/** The pages one uploaded file produced, as the server names them (prepare.ts). */
interface SourceGroup {
  /** Index of its first page in `pages`. */
  start: number;
  /** Number of pages. */
  count: number;
  /** `"x.pdf (page N)"` pages: a PDF with several pages. */
  multiPage: boolean;
  /** What the name says the file was; null when it can't tell (e.g. a clipped name). */
  kind: UploadItem['kind'] | null;
}

function nameKind(name: string): UploadItem['kind'] | null {
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.(?:jpe?g|png)$/i.test(name)) return 'image';
  return null;
}

/**
 * Splits the pages into the files they came from, in order. An image or one-page PDF gives one
 * page named after the file; a PDF with several pages gives `"x.pdf (page 1)"`, `(page 2)`, …
 * in a row. Returns null for a sequence the server can't have produced.
 */
function sourceGroups(pages: readonly Pick<Page, 'sourceName'>[]): SourceGroup[] | null {
  const groups: SourceGroup[] = [];
  let run: { file: string; page: number } | null = null;
  for (const [i, { sourceName }] of pages.entries()) {
    const m = PDF_PAGE.exec(sourceName);
    const n = m ? Number(m[2]) : 0;
    if (m && Number.isSafeInteger(n) && n >= 1) {
      const last = groups[groups.length - 1];
      if (run && last && run.file === m[1] && n === run.page + 1) {
        last.count += 1;
        run.page = n;
        continue;
      }
      if (n !== 1) return null;
      run = { file: m[1]!, page: 1 };
      groups.push({ start: i, count: 1, multiPage: true, kind: 'pdf' });
    } else {
      run = null;
      groups.push({ start: i, count: 1, multiPage: false, kind: nameKind(sourceName) });
    }
  }
  return groups;
}

/** The restored originals of an opened export, by position, and the other kept originals. */
interface ImportedSet {
  /** `byIndex[k]` = the original that was page-(k+1) in the export; undefined when omitted. */
  byIndex: (UploadItem | undefined)[];
  /** Kept originals that were not restored from the export (pages added later). */
  rest: UploadItem[];
}

function importedSet(
  files: readonly UploadItem[],
  kept: readonly UploadItem[],
): ImportedSet | null {
  const marked = kept.filter((item) => item.imported !== undefined);
  if (marked.length > 0) {
    // Restored originals come first; pages added afterwards are appended after them.
    if (kept.slice(0, marked.length).some((item) => item.imported === undefined)) return null;
    const total = marked[0]!.imported!.total;
    if (!Number.isSafeInteger(total) || total < marked.length) return null;
    const byIndex: (UploadItem | undefined)[] = Array.from({ length: total }, () => undefined);
    for (const item of marked) {
      const { index, total: t } = item.imported!;
      if (t !== total || !Number.isSafeInteger(index) || index < 1 || index > total) return null;
      if (byIndex[index - 1]) return null;
      byIndex[index - 1] = item;
    }
    return { byIndex, rest: kept.slice(marked.length) };
  }
  // Records saved before restored originals were marked: only their `page-N` names are left.
  // Only a reopened export (no uploads) whose kept list starts page-1, page-2, … in order counts;
  // an omitted one leaves a gap or a short list, which the count check in `importedMatches`
  // then refuses.
  if (files.length > 0) return null;
  let length = 0;
  while (length < kept.length && importedNameIndex(kept[length]!.file.name) === length + 1) {
    length += 1;
  }
  if (length === 0) return null;
  return { byIndex: kept.slice(0, length), rest: kept.slice(length) };
}

/**
 * Matches for the pages of restored originals (by position), plus how many pages they cover, or
 * null when the counts or kinds don't line up. The k-th file the pages came from is page-k of
 * the export; a PDF serves its pages by their "(page N)" number. Pages added after the reopen
 * follow, one file each in `rest`, so the number of files must be exactly the export's count
 * plus `rest`. An original too large to restore leaves its pages unmatched without shifting the
 * others; a kind that doesn't fit (a photo where the pages say PDF) refuses the whole mapping.
 */
function importedMatches(
  pages: readonly Pick<Page, 'sourceName'>[],
  set: ImportedSet,
): { matches: (OriginalMatch | null)[]; covered: number } | null {
  const groups = sourceGroups(pages);
  if (!groups) return null;
  const total = set.byIndex.length;
  if (groups.length !== total + set.rest.length) return null;
  const matches: (OriginalMatch | null)[] = [];
  for (const [k, group] of groups.slice(0, total).entries()) {
    const item = set.byIndex[k];
    if (item) {
      if (group.kind !== null && group.kind !== item.kind) return null;
      if (group.multiPage && item.kind !== 'pdf') return null;
      if (item.kind === 'pdf' && item.pageCount !== undefined) {
        if (group.multiPage ? item.pageCount < group.count : item.pageCount !== 1) return null;
      }
    }
    for (let p = 1; p <= group.count; p++) {
      matches.push(item ? { item, pageNumber: p, multiPage: group.multiPage } : null);
    }
  }
  return { matches, covered: matches.length };
}

/** `matchOriginal` for every page. */
function resolveAll(sources: OriginalSources): (OriginalMatch | null)[] {
  const { pages, files, keptOriginals } = sources;
  const set = importedSet(files, keptOriginals);
  const imported = set ? importedMatches(pages, set) : null;
  if (set && imported) {
    // Pages added after the reopen: by name, among the uploads and the files added.
    const later = pages.slice(imported.covered);
    const all = [...files, ...set.rest];
    return [...imported.matches, ...later.map((_, i) => matchByName(later, i, all))];
  }
  // Restored originals' `page-N` names say nothing about the pages: never match them by name.
  const restored = new Set(set?.byIndex ?? []);
  const all = [...files, ...keptOriginals.filter((item) => !restored.has(item))];
  return pages.map((_, i) => matchByName(pages, i, all));
}

/**
 * The original file (and page inside it) that `page` was read from, or null when that can't be
 * told for sure. `index` is the page's position in `originals.pages`. Uploads are searched first,
 * then kept originals; pages with the same name are paired with same-named files by order, and
 * only when both counts agree. Originals restored from an export are matched by position.
 */
export function matchOriginal(
  page: Pick<Page, 'sourceName'>,
  index: number,
  originals: OriginalSources,
): OriginalMatch | null {
  // `page` must be one of the pages counted.
  if (originals.pages[index]?.sourceName !== page.sourceName) return null;
  return resolveAll(originals)[index] ?? null;
}

/** `matchOriginal` for every page. */
export function matchOriginals(
  pages: readonly Pick<Page, 'sourceName'>[],
  files: readonly UploadItem[],
  keptOriginals: readonly UploadItem[],
): (OriginalMatch | null)[] {
  return resolveAll({ pages, files, keptOriginals });
}

/** Warnings that name this page. */
export function pageWarnings(
  data: { warnings: readonly StudyWarning[] },
  pageId: string,
): StudyWarning[] {
  return data.warnings.filter((w) => w.pageId === pageId);
}

/** How well a page was read, in words. */
export const CONFIDENCE_LABEL: Record<Page['confidence'], string> = {
  high: 'Read clearly',
  medium: 'Partly unclear',
  low: 'Hard to read',
};

/** A short mark for the page list: only pages that need a look get one. */
export const CONFIDENCE_MARK: Record<Page['confidence'], string> = {
  high: '',
  medium: ' · partly unclear',
  low: ' · hard to read',
};

/** What a warning code means and what the student can do about it. */
export interface WarningAdvice {
  title: string;
  advice: string;
}

const WARNING_ADVICE: Record<string, WarningAdvice> = {
  unclear_text: {
    title: 'Some words were hard to read',
    advice: 'Compare with the original and type the right words where it says [unclear].',
  },
  unreadable_page: {
    title: 'Most of this page couldn’t be read',
    advice: 'Type the text in from the original, or add a clearer photo of it as a new page.',
  },
  missing_page: {
    title: 'No text came back for this page',
    advice: 'Type the text in from the original yourself.',
  },
  blank_page: {
    title: 'This page looks empty',
    advice: 'If it isn’t, type its text in from the original.',
  },
  partial_page: {
    title: 'Part of the page may be cut off',
    advice: 'Check the edges against your notes and add anything that’s missing.',
  },
  not_notes: {
    title: 'This may not be a page of notes',
    advice: 'Check that this is the page you meant to add.',
  },
};

const DEFAULT_ADVICE: WarningAdvice = {
  title: 'Worth a check',
  advice: 'Compare with the original and correct the text if needed.',
};

export function warningAdvice(code: string): WarningAdvice {
  return WARNING_ADVICE[code] ?? DEFAULT_ADVICE;
}
