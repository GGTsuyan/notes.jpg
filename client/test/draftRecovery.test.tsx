import type { StudyData } from '@notes-jpg/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { App } from '../src/App';
import { createMemoryStore, type KeyValueStore } from '../src/lib/idb';
import {
  DRAFT_STORAGE_KEY,
  ORIGIN_STORAGE_KEY,
  PREV_DRAFT_STORAGE_KEY,
  type BackupRecord,
} from '../src/state/draft';
import { SessionProvider } from '../src/state/SessionProvider';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse } from './helpers';

const current: StudyData = {
  ...sampleStudyData,
  title: 'My chemistry draft',
  subject: 'Chemistry',
  createdAt: '2026-12-18T08:00:00.000Z',
  updatedAt: '2026-12-18T09:30:00.000Z',
};

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}

/** A "page load" of the real app, reading the saved session from storage. */
function load(
  path: string,
  { persistence, fetchImpl }: { persistence?: KeyValueStore; fetchImpl?: typeof fetch } = {},
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider
        loadConfig={false}
        draftDebounceMs={0}
        persistence={persistence ?? createMemoryStore()}
        fetchImpl={fetchImpl}
      >
        <App />
        <Routes>
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

function seedBackup(data: StudyData, originals = 0) {
  const record: BackupRecord = {
    v: 1,
    data,
    origin: null,
    savedAt: '2026-12-19T10:00:00.000Z',
    originals,
  };
  localStorage.setItem(PREV_DRAFT_STORAGE_KEY, JSON.stringify(record));
}

const notesJpg = () =>
  new File([new Uint8Array([0xff, 0xd8])], 'biology.json', { type: 'application/json' });

describe('Recover your previous notes (home)', () => {
  it('stays hidden without a backup', () => {
    load('/');
    expect(screen.queryByTestId('recovery')).not.toBeInTheDocument();
  });

  it('swaps the previous notes back; the current ones take their place', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(current));
    seedBackup(sampleStudyData);
    load('/');

    const recover = screen.getByRole('button', {
      name: /Recover your previous notes: Biology Notes: Cells · Dec 15, 2026/,
    });
    expect(screen.getByText('Their photos weren’t kept.')).toBeInTheDocument();
    await user.click(recover);

    expect(
      screen.getByRole('link', { name: /continue editing “Biology Notes: Cells”/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Recover your previous notes: My chemistry draft/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('Recovered “Biology Notes: Cells”.')).toBeInTheDocument();
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(sampleStudyData),
    );
    expect(JSON.parse(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)!).data).toEqual(current);
  });

  it('deletes the previous notes only after confirming', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(current));
    seedBackup(sampleStudyData);
    load('/');

    await user.click(screen.getByRole('button', { name: 'Delete previous notes' }));
    expect(
      screen.getByText(/Delete your previous notes, “Biology Notes: Cells”, for good\?/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Delete previous notes' }));
    await user.click(screen.getByRole('button', { name: 'Delete for good' }));
    expect(screen.queryByTestId('recovery')).not.toBeInTheDocument();
    expect(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(current);
  });
});

describe('Import preview', () => {
  const importOk = () =>
    jsonResponse(200, {
      data: sampleStudyData,
      source: 'json',
      originals: [],
      originalsOmitted: 0,
    });

  it('cancel leaves the current draft untouched', async () => {
    const user = userEvent.setup();
    const raw = JSON.stringify(current);
    localStorage.setItem(DRAFT_STORAGE_KEY, raw);
    const fetchImpl = vi.fn(async () => importOk());
    load('/', { fetchImpl });

    await user.upload(screen.getByLabelText('Open a notes.jpg file'), notesJpg());
    const preview = await screen.findByTestId('replace-draft');
    expect(preview).toHaveTextContent('Biology Notes: Cells');
    expect(preview).toHaveTextContent('None included');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByTestId('replace-draft')).not.toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(raw);
    expect(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)).toBeNull();
    expect(screen.queryByTestId('recovery')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('replace opens the file and keeps the old draft recoverable', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(current));
    const fetchImpl = vi.fn(async () => importOk());
    load('/', { fetchImpl });

    await user.upload(screen.getByLabelText('Open a notes.jpg file'), notesJpg());
    await user.click(await screen.findByRole('button', { name: 'Replace current notes' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(screen.getByLabelText('Document title')).toHaveValue('Biology Notes: Cells');
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(sampleStudyData),
    );
    expect(JSON.parse(localStorage.getItem(ORIGIN_STORAGE_KEY)!).filename).toBe('biology.json');
    expect(JSON.parse(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)!).data).toEqual(current);

    await user.click(screen.getAllByRole('link', { name: /notes\.jpg/i })[0]!);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
    expect(
      screen.getByRole('button', { name: /Recover your previous notes: My chemistry draft/ }),
    ).toBeInTheDocument();
  });
});
