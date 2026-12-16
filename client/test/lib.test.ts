import { describe, expect, it } from 'vitest';
import { detectKind, formatBytes, slugify } from '../src/lib/files';
import { validateFiles } from '../src/lib/validation';
import { DRAFT_STORAGE_KEY, loadDraft, saveDraft } from '../src/state/draft';
import { initialSessionState, sessionReducer } from '../src/state/reducer';
import { sampleStudyData } from './fixtures/studyData';
import { makeFile, makeItem } from './helpers';

describe('files helpers', () => {
  it('detects kind by MIME type, falling back to the extension', () => {
    expect(detectKind({ name: 'a.jpg', type: 'image/jpeg' })).toBe('image');
    expect(detectKind({ name: 'a.PDF', type: '' })).toBe('pdf');
    expect(detectKind({ name: 'a.png', type: 'image/webp' })).toBeNull();
    expect(detectKind({ name: 'a.gif', type: '' })).toBeNull();
  });

  it('slugifies titles for file names', () => {
    expect(slugify('Biology — Cells 101!')).toBe('biology-cells-101');
    expect(slugify('Kasaysayan ng Pilipinas: Ika-19 na Siglo')).toBe(
      'kasaysayan-ng-pilipinas-ika-19-na-siglo',
    );
    expect(slugify('Écoles')).toBe('ecoles');
    expect(slugify('!!!')).toBe('notes');
  });

  it('formats byte sizes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
  });
});

describe('validateFiles', () => {
  const limits = { maxFiles: 2, maxFileBytes: 1000 };
  it('rejects duplicates of files already added', () => {
    const existing = makeFile('a.jpg', 'image/jpeg', 10, 5);
    const again = makeFile('a.jpg', 'image/jpeg', 10, 5);
    const result = validateFiles([again], [existing], limits);
    expect(result.accepted).toHaveLength(0);
    expect(result.errors).toEqual(['a.jpg is already added.']);
  });
  it('counts existing files toward the limit', () => {
    const result = validateFiles(
      [makeFile('b.jpg', 'image/jpeg', 10, 1), makeFile('c.jpg', 'image/jpeg', 10, 2)],
      [makeFile('a.jpg', 'image/jpeg', 10, 3)],
      limits,
    );
    expect(result.accepted.map((a) => a.file.name)).toEqual(['b.jpg']);
    expect(result.errors).toEqual(['You can add up to 2 files. 1 file was not added.']);
  });
});

describe('session reducer', () => {
  it('moves files, clamping the target index', () => {
    const [a, b, c] = [makeItem('a.jpg'), makeItem('b.jpg'), makeItem('c.jpg')];
    let state = sessionReducer(initialSessionState, { type: 'addFiles', items: [a, b, c] });
    state = sessionReducer(state, { type: 'moveFile', id: a.id, toIndex: 99 });
    expect(state.files.map((f) => f.file.name)).toEqual(['b.jpg', 'c.jpg', 'a.jpg']);
    state = sessionReducer(state, { type: 'setPageCount', id: a.id, pageCount: 4 });
    expect(state.files[2]!.pageCount).toBe(4);
  });

  it('applies study edits with the given timestamp and ignores them without data', () => {
    const at = '2026-12-16T09:00:00.000Z';
    const state = sessionReducer(
      { ...initialSessionState, studyData: sampleStudyData },
      { type: 'editStudy', edit: { type: 'setTitle', title: 'New' }, at },
    );
    expect(state.studyData!.title).toBe('New');
    expect(state.studyData!.updatedAt).toBe(at);
    const noData = sessionReducer(initialSessionState, {
      type: 'editStudy',
      edit: { type: 'setTitle', title: 'x' },
      at,
    });
    expect(noData).toBe(initialSessionState);
  });

  it('returns the same state for no-op edits and restores snapshots', () => {
    const start = { ...initialSessionState, studyData: sampleStudyData };
    const same = sessionReducer(start, {
      type: 'editStudy',
      edit: { type: 'removeItem', collection: 'flashcards', id: 'missing' },
      at: '2026-12-16T09:00:00.000Z',
    });
    expect(same).toBe(start);
    const restored = sessionReducer(initialSessionState, {
      type: 'restoreStudyData',
      data: sampleStudyData,
      at: '2026-12-16T10:00:00.000Z',
    });
    expect(restored.studyData).toEqual({
      ...sampleStudyData,
      updatedAt: '2026-12-16T10:00:00.000Z',
    });
  });
});

describe('draft persistence', () => {
  it('round-trips valid StudyData and ignores corrupt drafts', () => {
    saveDraft(sampleStudyData);
    expect(loadDraft()).toEqual(sampleStudyData);
    localStorage.setItem(DRAFT_STORAGE_KEY, '{"title":1}');
    expect(loadDraft()).toBeNull();
    localStorage.setItem(DRAFT_STORAGE_KEY, 'not json');
    expect(loadDraft()).toBeNull();
    saveDraft(null);
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
  });
});
