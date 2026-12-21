import type { Page, StudyWarning } from '@notes-jpg/shared';
import type { UploadItem } from './files';
import { isShrinkable, shrunkName } from './shrinkCore';

/**
 * Links each page of the study data back to the original file it was read from, so the student
 * can compare the text with the photo / PDF page.
 *
 * What the pipeline provides (server/src/upload/prepare.ts + ai/normalize.ts): every page gets
 * `id` = `p<n>` and `sourceName` = the uploaded file's display name, or `"<name> (page <n>)"`
 * for a page of a PDF with more than one page. That name is the ONLY link between a page and a
 * file: there is no file id, hash or offset. Images may be renamed on the way (a light copy of
 * `photo.png` is sent as `photo.jpg`). Originals restored from an export are named
 * `page-<n>.<ext>` and so usually can't be matched. Topics, definitions, flashcards and quiz
 * questions carry no page link at all.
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
 * The original file (and page inside it) that `page` was read from, or null when that can't be
 * told for sure. `index` is the page's position in `originals.pages`. Uploads are searched first,
 * then kept originals; pages with the same name are paired with same-named files by order, and
 * only when both counts agree.
 */
export function matchOriginal(
  page: Pick<Page, 'sourceName'>,
  index: number,
  originals: OriginalSources,
): OriginalMatch | null {
  const name = page.sourceName;
  const before = originals.pages.slice(0, Math.max(0, index));
  const occurrence = before.filter((p) => p.sourceName === name).length;
  const total = originals.pages.filter((p) => p.sourceName === name).length;
  // `page` must be one of the pages counted.
  if (originals.pages[index]?.sourceName !== name || total === 0) return null;

  const all = [...originals.files, ...originals.keptOriginals];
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

/** `matchOriginal` for every page. */
export function matchOriginals(
  pages: readonly Pick<Page, 'sourceName'>[],
  files: readonly UploadItem[],
  keptOriginals: readonly UploadItem[],
): (OriginalMatch | null)[] {
  const sources: OriginalSources = { pages, files, keptOriginals };
  return pages.map((page, i) => matchOriginal(page, i, sources));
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
