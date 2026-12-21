import { mergeStudyData, type StudyData } from '@notes-jpg/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importStudyFile } from '../src/lib/api';
import {
  exportBaseName,
  isNotesJpgBytes,
  isNotesJpgFile,
  parseVersionedName,
  splitExports,
} from '../src/lib/exportFiles';
import { describeMerge } from '../src/lib/mergeSummary';
import { DRAFT_STORAGE_KEY, ORIGIN_STORAGE_KEY } from '../src/state/draft';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeFile, renderApp } from './helpers';

/** The first bytes of a real notes.jpg: SOI, COM, length, HTML prefix + `<!--`, then more. */
function notesJpgFile(name = 'biology-notes-cells.jpg'): File {
  const head = new TextEncoder().encode(
    '<!DOCTYPE html><html><head><meta charset="utf-8"><!--\n%PDF-1.7\n',
  );
  const bytes = new Uint8Array(6 + head.length + 32);
  bytes.set([0xff, 0xd8, 0xff, 0xfe, 0x00, head.length + 2]);
  bytes.set(head, 6);
  return new File([bytes], name, { type: 'image/jpeg' });
}

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

type FetchMock = ReturnType<
  typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>
>;
const urls = (fetchImpl: FetchMock) => fetchImpl.mock.calls.map(([u]) => String(u));

function importOk(data: StudyData = sampleStudyData) {
  return jsonResponse(200, {
    data,
    source: 'notes-jpg',
    originals: [{ name: 'page-1.png', type: 'image/png', data: b64(PNG_BYTES) }],
    originalsOmitted: 0,
  });
}

/** What /api/process answers for ONE new page (server ids restart at p1, t1, …). */
const newPage: StudyData = {
  schemaVersion: 1,
  title: 'Genetics',
  language: ['en', 'fil'],
  createdAt: '2026-12-16T09:00:00.000Z',
  updatedAt: '2026-12-16T09:00:00.000Z',
  pages: [
    {
      id: 'p1',
      sourceName: 'genetics.jpg',
      extractedText: 'DNA is made of nucleotides.',
      confidence: 'high',
      unclearSegments: [],
    },
  ],
  topics: [{ id: 't1', title: 'Genetics', summary: 'DNA and genes.', keyPoints: ['4 bases'] }],
  definitions: [{ id: 'd1', term: 'Gene', definition: 'Unit of heredity.', topicId: 't1' }],
  flashcards: [
    { id: 'f1', front: 'What is DNA made of?', back: 'Nucleotides', topicId: 't1' },
    { id: 'f2', front: 'WHERE is DNA stored?', back: 'duplicate' },
  ],
  quiz: [],
  mindMap: { id: 'm1', label: 'Genetics', children: [{ id: 'm2', label: 'DNA', children: [] }] },
  warnings: [],
};

beforeEach(() => localStorage.clear());

describe('lib/exportFiles', () => {
  it('recognises notes.jpg by its bytes, not its name', async () => {
    expect(await isNotesJpgFile(notesJpgFile('renamed.pdf'))).toBe(true);
    expect(await isNotesJpgFile(makeFile('photo.jpg', 'image/jpeg'))).toBe(false);
    expect(isNotesJpgBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);
    const { exports, pages } = await splitExports([
      notesJpgFile(),
      makeFile('photo.jpg', 'image/jpeg'),
      makeFile('guide.html', 'text/html'),
      makeFile('pack.zip', 'application/zip'),
      makeFile('study-data.json', 'application/json'),
      makeFile('scan.pdf', 'application/pdf'),
    ]);
    expect(exports.map((f) => f.name)).toEqual([
      'biology-notes-cells.jpg',
      'guide.html',
      'pack.zip',
      'study-data.json',
    ]);
    expect(pages.map((f) => f.name)).toEqual(['photo.jpg', 'scan.pdf']);
  });

  it('names a new export after the opened file with an incrementing -vN suffix', () => {
    const origin = { filename: 'biology-notes.jpg', titleSlug: 'biology-notes' };
    expect(exportBaseName('Biology Notes', origin)).toBe('biology-notes-v2');
    expect(exportBaseName('Biology Notes', { ...origin, filename: 'biology-notes-v2.jpg' })).toBe(
      'biology-notes-v3',
    );
    expect(exportBaseName('Biology Notes', { ...origin, filename: 'Biology Notes v9.html' })).toBe(
      'biology-notes-v10',
    );
    // Renamed file, same title → still a new name derived from the opened file.
    expect(
      exportBaseName('Biology Notes', { filename: 'bio.jpg', titleSlug: 'biology-notes' }),
    ).toBe('bio-v2');
    // The student retitled the notes → the new title is the name.
    expect(exportBaseName('Genetics', origin)).toBe('genetics');
    expect(exportBaseName('Biology Notes', null)).toBe('biology-notes');
    expect(parseVersionedName('x-v12')).toEqual({ stem: 'x', version: 12 });
    expect(parseVersionedName('-v2')).toEqual({ stem: '-v2', version: 1 });
  });

  it('describes a merge in plain words', () => {
    const { report } = mergeStudyData(sampleStudyData, newPage, '2026-12-16T10:00:00.000Z');
    const lines = describeMerge(report);
    expect(lines[0]).toBe('Added 1 page, 1 topic, 1 definition, 1 flashcard and 1 mind map item.');
    expect(lines[1]).toBe('Skipped 1 flashcard you already had.');
  });
});

describe('importStudyFile (api)', () => {
  it('posts ONE file to /api/import and restores the originals as Files', async () => {
    const fetchImpl: FetchMock = vi.fn(async () => importOk());
    const result = await importStudyFile(notesJpgFile(), { fetchImpl });
    expect(urls(fetchImpl)).toEqual(['/api/import']);
    const body = fetchImpl.mock.calls[0]![1]!.body as FormData;
    expect(body.getAll('file')).toHaveLength(1);
    expect(result.data).toEqual(sampleStudyData);
    expect(result.originals[0]!.name).toBe('page-1.png');
    expect(new Uint8Array(await result.originals[0]!.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('shows the server’s message for not-an-export / newer version / damaged', async () => {
    for (const [code, message] of [
      ['NOT_AN_EXPORT', 'This file isn’t a notes.jpg export. To read a photo…'],
      [
        'UNSUPPORTED_EXPORT_VERSION',
        'This export was made with a newer version of notes.jpg (format 2).',
      ],
      ['INVALID_EXPORT', 'This notes.jpg file is damaged.'],
    ]) {
      const fetchImpl = vi.fn(async () =>
        jsonResponse(code === 'NOT_AN_EXPORT' ? 415 : 422, { error: { code, message } }),
      );
      await expect(importStudyFile(notesJpgFile(), { fetchImpl })).rejects.toMatchObject({
        code,
        message,
        retryable: false,
      });
    }
  });

  it('rejects a response whose data isn’t valid StudyData', async () => {
    const fetchImpl = vi.fn(async () => importOk({ ...sampleStudyData, title: '' }));
    await expect(importStudyFile(notesJpgFile(), { fetchImpl })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
});

describe('Open a notes.jpg file', () => {
  it('home link → /api/import (no /api/process) → editor restored, marked as opened → export as -v2', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () => importOk());
    renderApp('/', { fetchImpl, draftDebounceMs: 0 });
    await user.upload(screen.getByLabelText('Open a notes.jpg file'), notesJpgFile());

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(urls(fetchImpl)).toEqual(['/api/import']);
    expect(screen.getByLabelText('Document title')).toHaveValue('Biology Notes: Cells');
    expect(screen.getByText(/opened from biology-notes-cells\.jpg/)).toBeInTheDocument();
    expect(screen.getByTestId('review-notice')).toHaveTextContent(
      'Opened biology-notes-cells.jpg. Nothing was sent out to be read.',
    );
    expect(screen.getByTestId('review-notice')).toHaveTextContent('1 original page was restored');
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(sampleStudyData),
    );
    expect(JSON.parse(localStorage.getItem(ORIGIN_STORAGE_KEY)!)).toEqual({
      filename: 'biology-notes-cells.jpg',
      titleSlug: 'biology-notes-cells',
    });

    await user.click(screen.getByRole('link', { name: 'Continue to export' }));
    expect(screen.getByTestId('filename-preview')).toHaveTextContent('biology-notes-cells-v2.jpg');
    expect(screen.getByText(/Opened from biology-notes-cells\.jpg/)).toBeInTheDocument();
    // The restored original is in the session, so the package note about lost photos is gone.
    expect(screen.queryByText(/aren’t kept after the page is reloaded/)).not.toBeInTheDocument();
  });

  it('previews an opened file before it replaces the current draft (inline, Cancel / Replace)', async () => {
    const user = userEvent.setup();
    const other: StudyData = { ...sampleStudyData, title: 'My unsaved chemistry draft' };
    const fetchImpl: FetchMock = vi.fn(async () => importOk());
    renderApp('/', { fetchImpl, initialState: { studyData: other }, draftDebounceMs: 0 });

    await user.upload(screen.getByLabelText('Open a notes.jpg file'), notesJpgFile());
    // The file is read (no AI) to show what's in it; nothing is replaced yet.
    const confirm = await screen.findByTestId('replace-draft');
    expect(urls(fetchImpl)).toEqual(['/api/import']);
    expect(confirm).toHaveTextContent('Open “biology-notes-cells.jpg”?');
    expect(confirm).toHaveTextContent('Biology Notes: Cells');
    expect(confirm).toHaveTextContent('Biology');
    expect(confirm).toHaveTextContent('2 pages · 2 topics · 2 flashcards');
    expect(confirm).toHaveTextContent('1 original page');
    expect(confirm).toHaveTextContent(
      'replaces the notes you’re editing, “My unsaved chemistry draft”',
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('replace-draft')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/');
    expect(
      screen.getByRole('link', { name: /continue editing “My unsaved chemistry draft”/i }),
    ).toBeInTheDocument();

    await user.upload(screen.getByLabelText('Open a notes.jpg file'), notesJpgFile());
    await user.click(await screen.findByRole('button', { name: 'Replace current notes' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(urls(fetchImpl)).toEqual(['/api/import', '/api/import']);
    expect(screen.getByLabelText('Document title')).toHaveValue('Biology Notes: Cells');
  });

  it('a notes.jpg dropped on the upload area is opened, never processed', async () => {
    const fetchImpl: FetchMock = vi.fn(async () => importOk());
    renderApp('/', { fetchImpl });
    const zone = screen.getByText(/Drag photos or PDFs/).parentElement!;
    const dataTransfer = { files: [notesJpgFile()], types: ['Files'], dropEffect: 'none' };
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(urls(fetchImpl)).toEqual(['/api/import']);
  });

  it('a notes.jpg among photos is not uploaded; the photos are', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () => importOk());
    renderApp('/', { fetchImpl });
    await user.upload(screen.getByLabelText('Upload notes'), [
      notesJpgFile(),
      makeFile('page.jpg', 'image/jpeg'),
    ]);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'biology-notes-cells.jpg is a notes.jpg file. Open it on its own',
    );
    expect(screen.getByRole('link', { name: /continue with 1 file/i })).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a normal photo opened as notes.jpg shows the server’s honest message and stays home', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () =>
      jsonResponse(415, {
        error: {
          code: 'NOT_AN_EXPORT',
          message: 'This file isn’t a notes.jpg export. To read a photo…',
        },
      }),
    );
    renderApp('/', { fetchImpl });
    await user.upload(
      screen.getByLabelText('Open a notes.jpg file'),
      makeFile('IMG_1.jpg', 'image/jpeg'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file isn’t a notes.jpg export.',
    );
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    expect(urls(fetchImpl)).toEqual(['/api/import']);
  });
});

describe('Add pages', () => {
  const origin = { filename: 'biology-notes-cells.jpg', titleSlug: 'biology-notes-cells' };

  it('sends ONLY the new page to /api/process, merges, keeps old data intact, reports it', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () => jsonResponse(200, { data: newPage }));
    renderApp('/review', {
      initialState: { studyData: sampleStudyData, origin },
      fetchImpl,
      draftDebounceMs: 0,
    });
    await user.click(screen.getByRole('link', { name: 'Add pages' }));
    expect(screen.getByRole('heading', { name: 'Add pages' })).toBeInTheDocument();
    await user.upload(
      screen.getByLabelText('Upload notes'),
      makeFile('genetics.jpg', 'image/jpeg'),
    );
    expect(await screen.findByText('genetics.jpg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Read 1 new file' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(urls(fetchImpl)).toEqual(['/api/process']);
    const sent = (fetchImpl.mock.calls[0]![1]!.body as FormData).getAll('files') as File[];
    expect(sent.map((f) => f.name)).toEqual(['genetics.jpg']);
    expect(screen.getByTestId('review-notice')).toHaveTextContent(
      'Added 1 page, 1 topic, 1 definition, 1 flashcard and 1 mind map item.',
    );
    expect(screen.getByTestId('review-notice')).toHaveTextContent(
      'Skipped 1 flashcard you already had.',
    );
    expect(screen.getByText(/3 pages/)).toBeInTheDocument();

    const saved = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!) as StudyData;
    expect(saved.title).toBe(sampleStudyData.title);
    expect(saved.createdAt).toBe(sampleStudyData.createdAt);
    expect(saved.pages.slice(0, 2)).toEqual(sampleStudyData.pages);
    expect(saved.flashcards.slice(0, 2)).toEqual(sampleStudyData.flashcards);
    expect(saved.definitions.slice(0, 2)).toEqual(sampleStudyData.definitions);
    expect(saved.pages.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(saved.flashcards.map((f) => f.front)).toEqual([
      'What is the powerhouse of the cell?',
      'Where is DNA stored?',
      'What is DNA made of?',
    ]);

    await user.click(screen.getByRole('link', { name: 'Continue to export' }));
    expect(screen.getByTestId('filename-preview')).toHaveTextContent('biology-notes-cells-v2.jpg');
  });

  it('refuses a notes.jpg file as a page and blocks past the page limit', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () => jsonResponse(200, { data: newPage }));
    renderApp('/add-pages', { initialState: { studyData: sampleStudyData }, fetchImpl });
    await user.upload(screen.getByLabelText('Upload notes'), notesJpgFile());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'is a notes.jpg file, not a page to read',
    );
    expect(fetchImpl).not.toHaveBeenCalled();

    const full = {
      ...sampleStudyData,
      pages: Array.from({ length: 50 }, (_, i) => ({ ...sampleStudyData.pages[0]!, id: `p${i}` })),
    };
    renderApp('/add-pages', { initialState: { studyData: full }, fetchImpl });
    expect(screen.getByText(/already have the maximum of 50 pages/)).toBeInTheDocument();
  });

  it('shows the processing error and keeps the existing data when /api/process fails', async () => {
    const user = userEvent.setup();
    const fetchImpl: FetchMock = vi.fn(async () =>
      jsonResponse(503, { error: { code: 'AI_NOT_CONFIGURED', message: 'no key' } }),
    );
    renderApp('/add-pages', {
      initialState: { studyData: sampleStudyData },
      fetchImpl,
      draftDebounceMs: 0,
    });
    await user.upload(screen.getByLabelText('Upload notes'), makeFile('g.jpg', 'image/jpeg'));
    await user.click(await screen.findByRole('button', { name: 'Read 1 new file' }));
    expect(await screen.findByText('Your notes couldn’t be processed')).toBeInTheDocument();
    expect(screen.getByText(/isn’t set up on this server yet/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(sampleStudyData);
  });
});
