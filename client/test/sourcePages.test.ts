import type { StudyWarning } from '@notes-jpg/shared';
import { describe, expect, it } from 'vitest';
import type { UploadItem } from '../src/lib/files';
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

  it('does not match originals restored from an export (named page-N)', () => {
    const restored = [makeItem('page-1.jpg'), pdf('page-2.pdf')];
    expect(matchOriginals(pages('cells.jpg', 'lecture.pdf (page 1)'), [], restored)).toEqual([
      null,
      null,
    ]);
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
