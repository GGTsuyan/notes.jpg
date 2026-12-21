import type { StudyWarning } from '@notes-jpg/shared';
import { describe, expect, it } from 'vitest';
import type { ImportedPosition, UploadItem } from '../src/lib/files';
import {
  ITEM_SOURCE_UNAVAILABLE,
  matchOriginal,
  matchOriginals,
  pageWarnings,
  sourceDisplayName,
  warningAdvice,
} from '../src/lib/sourcePages';
import { makeItem } from './helpers';

const pdf = (name: string, pageCount?: number): UploadItem => ({
  ...makeItem(name, 'application/pdf'),
  ...(pageCount === undefined ? {} : { pageCount }),
});
const pages = (...names: string[]) => names.map((sourceName) => ({ sourceName }));
/** item name + page number for each match, null when unresolved. */
const describeMatches = (matches: ReturnType<typeof matchOriginals>) =>
  matches.map((m) => (m ? `${m.item.file.name}#${m.pageNumber}` : null));

describe('matchOriginal', () => {
  it('maps image pages to their files by name', () => {
    const a = makeItem('a.jpg');
    const b = makeItem('b.png', 'image/png');
    const list = pages('b.png', 'a.jpg');
    expect(describeMatches(matchOriginals(list, [a, b], []))).toEqual(['b.png#1', 'a.jpg#1']);
    const m = matchOriginal(list[1]!, 1, { pages: list, files: [a, b], keptOriginals: [] });
    expect(m).toEqual({ item: a, pageNumber: 1, multiPage: false });
  });

  it('maps every page of a multi-page PDF and a one-page PDF', () => {
    const lecture = pdf('lecture.pdf', 3);
    const single = pdf('handout.pdf');
    const list = pages(
      'lecture.pdf (page 1)',
      'lecture.pdf (page 2)',
      'lecture.pdf (page 3)',
      'handout.pdf',
    );
    const matches = matchOriginals(list, [lecture, single], []);
    expect(describeMatches(matches)).toEqual([
      'lecture.pdf#1',
      'lecture.pdf#2',
      'lecture.pdf#3',
      'handout.pdf#1',
    ]);
    expect(matches[1]!.multiPage).toBe(true);
    expect(matches[3]!.multiPage).toBe(false);
  });

  it('refuses page numbers a PDF of known length cannot have', () => {
    const short = pdf('lecture.pdf', 2);
    expect(matchOriginals(pages('lecture.pdf (page 3)'), [short], [])).toEqual([null]);
    // A PDF known to have several pages never produced a page named just "lecture.pdf".
    expect(matchOriginals(pages('lecture.pdf'), [pdf('lecture.pdf', 4)], [])).toEqual([null]);
  });

  it('pairs duplicate names by order, only when the counts agree', () => {
    const first = makeItem('IMG_0001.jpg');
    const second = makeItem('IMG_0001.jpg');
    const list = pages('IMG_0001.jpg', 'other.jpg', 'IMG_0001.jpg');
    const matches = matchOriginals(list, [first, second], []);
    expect(matches[0]!.item).toBe(first);
    expect(matches[1]).toBeNull();
    expect(matches[2]!.item).toBe(second);
    // Two same-named pages but one file: which page it is can't be told.
    expect(matchOriginals(pages('IMG_0001.jpg', 'IMG_0001.jpg'), [first], [])).toEqual([
      null,
      null,
    ]);
  });

  it('pairs duplicate multi-page PDFs by order', () => {
    const one = pdf('notes.pdf');
    const two = pdf('notes.pdf');
    const list = pages(
      'notes.pdf (page 1)',
      'notes.pdf (page 2)',
      'notes.pdf (page 1)',
      'notes.pdf (page 2)',
    );
    const matches = matchOriginals(list, [one, two], []);
    expect(matches.map((m) => [m!.item, m!.pageNumber])).toEqual([
      [one, 1],
      [one, 2],
      [two, 1],
      [two, 2],
    ]);
  });

  it('returns null for missing originals and with no files at all', () => {
    expect(matchOriginals(pages('gone.jpg'), [makeItem('a.jpg')], [])).toEqual([null]);
    expect(matchOriginals(pages('a.jpg', 'b.jpg'), [], [])).toEqual([null, null]);
    // `index` must point at the page given.
    const list = pages('a.jpg');
    expect(
      matchOriginal({ sourceName: 'a.jpg' }, 3, {
        pages: list,
        files: [makeItem('a.jpg')],
        keptOriginals: [],
      }),
    ).toBeNull();
  });

  it('searches kept originals after the uploads (pages added later)', () => {
    const upload = makeItem('week1.jpg');
    const added = makeItem('week2.jpg');
    const addedPdf = pdf('slides.pdf');
    const list = pages('week1.jpg', 'week2.jpg', 'slides.pdf (page 1)', 'slides.pdf (page 2)');
    expect(describeMatches(matchOriginals(list, [upload], [added, addedPdf]))).toEqual([
      'week1.jpg#1',
      'week2.jpg#1',
      'slides.pdf#1',
      'slides.pdf#2',
    ]);
  });

  it('counts an upload and a kept original with the same name in page order', () => {
    const upload = makeItem('page.jpg');
    const kept = makeItem('page.jpg');
    const matches = matchOriginals(pages('page.jpg', 'page.jpg'), [upload], [kept]);
    expect(matches.map((m) => m!.item)).toEqual([upload, kept]);
  });

  it('follows the light-copy rename of photos (photo.png sent as photo.jpg)', () => {
    const png = makeItem('photo.png', 'image/png');
    expect(describeMatches(matchOriginals(pages('photo.jpg'), [png], []))).toEqual(['photo.png#1']);
    expect(describeMatches(matchOriginals(pages('photo.png'), [png], []))).toEqual(['photo.png#1']);
    // With a real photo.jpg too, the order can't be trusted.
    const jpg = makeItem('photo.jpg');
    expect(matchOriginals(pages('photo.jpg', 'photo.jpg'), [png, jpg], [])).toEqual([null, null]);
  });

  it('uses the server display name (sanitised, clipped)', () => {
    expect(sourceDisplayName('dir/sub\\a<b>.jpg')).toBe('a‹b›.jpg');
    expect(sourceDisplayName('\u202egpj.exe')).toBe('gpj.exe');
    const long = `${'x'.repeat(130)}.jpg`;
    expect(sourceDisplayName(long)).toBe(`${'x'.repeat(117)}…`);
    const item = makeItem('a<b>.jpg');
    expect(describeMatches(matchOriginals(pages('a‹b›.jpg'), [item], []))).toEqual(['a<b>.jpg#1']);
  });
});

/** An original restored from an export: `page-N.<ext>`, marked with its place in it. */
const restored = (index: number, total: number, kind: 'jpg' | 'png' | 'pdf' = 'jpg') => {
  const type = kind === 'pdf' ? 'application/pdf' : kind === 'png' ? 'image/png' : 'image/jpeg';
  const imported: ImportedPosition = { index, total };
  return { ...makeItem(`page-${index}.${kind}`, type), imported };
};

describe('matchOriginals for originals restored from an export', () => {
  it('maps photos to pages by their place in the export', () => {
    const kept = [restored(1, 2), restored(2, 2, 'png')];
    const list = pages('biology.jpg', 'chem.png');
    expect(describeMatches(matchOriginals(list, [], kept))).toEqual([
      'page-1.jpg#1',
      'page-2.png#1',
    ]);
    // The same file name twice is still two files, matched in order.
    const twice = pages('IMG.jpg', 'IMG.jpg');
    expect(describeMatches(matchOriginals(twice, [], [restored(1, 2), restored(2, 2)]))).toEqual([
      'page-1.jpg#1',
      'page-2.jpg#1',
    ]);
  });

  it('serves every page of a restored multi-page PDF by its page number', () => {
    const kept = [restored(1, 3), restored(2, 3, 'pdf'), restored(3, 3, 'pdf')];
    const list = pages(
      'cover.jpg',
      'lecture.pdf (page 1)',
      'lecture.pdf (page 2)',
      'lecture.pdf (page 3)',
      'handout.pdf',
    );
    const matches = matchOriginals(list, [], kept);
    expect(describeMatches(matches)).toEqual([
      'page-1.jpg#1',
      'page-2.pdf#1',
      'page-2.pdf#2',
      'page-2.pdf#3',
      'page-3.pdf#1',
    ]);
    expect(matches.map((m) => m!.multiPage)).toEqual([false, true, true, true, false]);
    expect(matchOriginal(list[2]!, 2, { pages: list, files: [], keptOriginals: kept })).toEqual({
      item: kept[1],
      pageNumber: 2,
      multiPage: true,
    });
  });

  it('tells two same-named multi-page PDFs apart', () => {
    const kept = [restored(1, 2, 'pdf'), restored(2, 2, 'pdf')];
    const list = pages('n.pdf (page 1)', 'n.pdf (page 2)', 'n.pdf (page 1)', 'n.pdf (page 2)');
    expect(describeMatches(matchOriginals(list, [], kept))).toEqual([
      'page-1.pdf#1',
      'page-1.pdf#2',
      'page-2.pdf#1',
      'page-2.pdf#2',
    ]);
  });

  it('matches nothing when the counts or kinds do not line up', () => {
    const two = () => [restored(1, 2), restored(2, 2)];
    // Three files read, two originals in the export.
    expect(matchOriginals(pages('a.jpg', 'b.jpg', 'c.jpg'), [], two())).toEqual([null, null, null]);
    // A photo where the pages say PDF.
    expect(matchOriginals(pages('a.jpg', 'l.pdf (page 1)', 'l.pdf (page 2)'), [], two())).toEqual([
      null,
      null,
      null,
    ]);
    // A PDF of known length that is too short for its pages.
    const short = { ...restored(1, 1, 'pdf'), pageCount: 2 };
    const three = pages('l.pdf (page 1)', 'l.pdf (page 2)', 'l.pdf (page 3)');
    expect(matchOriginals(three, [], [short])).toEqual([null, null, null]);
    // Pages the server can't have produced.
    expect(matchOriginals(pages('l.pdf (page 2)'), [], [restored(1, 1, 'pdf')])).toEqual([null]);
  });

  it('leaves the pages of an omitted original unmatched without shifting the rest', () => {
    // page-2 was too large to restore: the export held 3.
    const kept = [restored(1, 3), restored(3, 3)];
    expect(describeMatches(matchOriginals(pages('a.jpg', 'b.jpg', 'c.jpg'), [], kept))).toEqual([
      'page-1.jpg#1',
      null,
      'page-3.jpg#1',
    ]);
    // Positions that don't fit the count: nothing is matched.
    const unsure = [restored(1, 2), restored(3, 2)];
    expect(matchOriginals(pages('a.jpg', 'b.jpg', 'c.jpg'), [], unsure)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('matches restored originals and pages added after reopening', () => {
    const added = makeItem('week3.jpg');
    const addedPdf = pdf('slides.pdf');
    const kept = [restored(1, 2), restored(2, 2), added, addedPdf];
    const names = [
      'week1.jpg',
      'week3.jpg',
      'week3.jpg',
      'slides.pdf (page 1)',
      'slides.pdf (page 2)',
    ];
    // The first "week3.jpg" page came from the export, the second from the file added later.
    expect(describeMatches(matchOriginals(pages(...names), [], kept))).toEqual([
      'page-1.jpg#1',
      'page-2.jpg#1',
      'week3.jpg#1',
      'slides.pdf#1',
      'slides.pdf#2',
    ]);
    // One file more than the export and the added files account for: no restored original
    // matches, and the same-named pages can't be told apart.
    expect(describeMatches(matchOriginals(pages('x.jpg', ...names), [], kept))).toEqual([
      null,
      null,
      null,
      null,
      'slides.pdf#1',
      'slides.pdf#2',
    ]);
  });

  it('never matches restored originals by their page-N names', () => {
    expect(matchOriginals(pages('page-1.jpg'), [], [restored(1, 2), restored(2, 2)])).toEqual([
      null,
    ]);
  });

  it('reads records saved before originals were marked by their page-N names', () => {
    const legacy = [makeItem('page-1.jpg'), pdf('page-2.pdf')];
    const list = pages('cells.jpg', 'lecture.pdf (page 1)', 'lecture.pdf (page 2)');
    expect(describeMatches(matchOriginals(list, [], legacy))).toEqual([
      'page-1.jpg#1',
      'page-2.pdf#1',
      'page-2.pdf#2',
    ]);
    // With a page added later.
    const added = [makeItem('page-1.jpg'), makeItem('page-2.jpg'), makeItem('extra.jpg')];
    expect(
      describeMatches(matchOriginals(pages('a.jpg', 'b.jpg', 'extra.jpg'), [], added)),
    ).toEqual(['page-1.jpg#1', 'page-2.jpg#1', 'extra.jpg#1']);
    // A gap (page-2 was omitted) or a missing last one: the counts don't add up.
    const abc = pages('a.jpg', 'b.jpg', 'c.jpg');
    const gap = [makeItem('page-1.jpg'), makeItem('page-3.jpg')];
    expect(matchOriginals(abc, [], gap)).toEqual([null, null, null]);
    const short = [makeItem('page-1.jpg'), makeItem('page-2.jpg')];
    expect(matchOriginals(abc, [], short)).toEqual([null, null, null]);
    // With uploads in the session, page-N names are just names.
    const uploads = [makeItem('a.jpg')];
    expect(
      describeMatches(
        matchOriginals(pages('a.jpg', 'page-1.jpg'), uploads, [makeItem('page-1.jpg')]),
      ),
    ).toEqual(['a.jpg#1', 'page-1.jpg#1']);
  });
});

describe('pageWarnings', () => {
  it('returns only the warnings that name the page', () => {
    const warnings: StudyWarning[] = [
      { code: 'unclear_text', message: 'Arrow unclear.', pageId: 'p2' },
      { code: 'other', message: 'General.' },
      { code: 'partial_page', message: 'Cut off.', pageId: 'p2' },
      { code: 'blank_page', message: 'Empty.', pageId: 'p1' },
    ];
    expect(pageWarnings({ warnings }, 'p2').map((w) => w.message)).toEqual([
      'Arrow unclear.',
      'Cut off.',
    ]);
    expect(pageWarnings({ warnings }, 'p9')).toEqual([]);
  });

  it('explains known codes and falls back for others', () => {
    expect(warningAdvice('unclear_text').advice).toMatch(/\[unclear\]/);
    expect(warningAdvice('missing_page').title).toBe('No text came back for this page');
    expect(warningAdvice('something_new')).toEqual(warningAdvice('other'));
  });

  it('has an honest note for unlinked study items', () => {
    expect(ITEM_SOURCE_UNAVAILABLE).toMatch(/aren’t linked to specific pages/);
    expect(ITEM_SOURCE_UNAVAILABLE).not.toMatch(/\bAI\b/);
  });
});
