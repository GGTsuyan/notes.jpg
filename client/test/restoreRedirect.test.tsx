import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { createMemoryStore, type KeyValueStore } from '../src/lib/idb';
import { IDB_DRAFT_KEY } from '../src/state/draft';
import { ORIGINALS_KEY, toOriginalsRecord } from '../src/state/originalsStore';
import { SessionProvider } from '../src/state/SessionProvider';
import { sampleStudyData } from './fixtures/studyData';
import { makeItem } from './helpers';

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

/** One "page load" of `path` with this IndexedDB content and an empty localStorage. */
function load(path: string, store: KeyValueStore) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider loadConfig={false} persistence={store}>
        <App />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(() => localStorage.clear());

/**
 * Regression: when the draft (or the uploads) exist only in IndexedDB — e.g. localStorage was
 * full — a reload of a deep link used to redirect home before the async restore finished.
 */
describe('reload with the session only in IndexedDB', () => {
  const withDraft = () =>
    createMemoryStore([
      [IDB_DRAFT_KEY, { data: sampleStudyData, origin: null, savedAt: sampleStudyData.updatedAt }],
    ]);

  it.each([
    '/review',
    '/study',
    '/study/flashcards',
    '/study/quiz',
    '/study/reviewer',
    '/export',
    '/add-pages',
  ])('stays on %s', async (path) => {
    load(path, withDraft());
    expect(await screen.findByText(sampleStudyData.title, { exact: false })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(new RegExp(`^${path}$`));
  });

  it('stays on /preview while the uploads are restored', async () => {
    const item = makeItem('a.jpg');
    const store = createMemoryStore([[ORIGINALS_KEY, toOriginalsRecord([item], [], null)]]);
    load('/preview', store);
    expect(await screen.findByRole('heading', { name: 'Preview pages' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/preview$/);
  });

  it('still redirects home when there is nothing to restore', async () => {
    load('/study', createMemoryStore());
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Your notes, ready to study.',
    );
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });
});
