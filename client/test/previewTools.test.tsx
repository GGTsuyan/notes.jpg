import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../src/lib/idb';
import { setRotateRunnerForTests } from '../src/lib/rotate';
import { useSession, type SessionApi } from '../src/state/context';
import { ORIGINALS_KEY, type OriginalsRecord } from '../src/state/originalsStore';
import { initialSessionState, sessionReducer, type SessionState } from '../src/state/reducer';
import { SessionProvider } from '../src/state/SessionProvider';
import { makeFile, makeItem, renderApp } from './helpers';

vi.mock('../src/lib/pdf', () => ({
  renderPdfThumbnail: vi.fn(async () => ({ url: 'blob:test/pdf-thumb', pageCount: 3 })),
}));

afterEach(() => {
  setRotateRunnerForTests(undefined);
  vi.useRealTimers();
});

const fourFiles = () => [
  makeItem('a.jpg'),
  makeItem('b.png', 'image/png'),
  makeItem('c.jpg'),
  makeItem('d.jpg'),
];

function pageNames() {
  const list = screen.getByRole('list', { name: 'Pages' });
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))
    .filter(Boolean);
}

/** Mounts a provider and exposes the latest SessionApi. */
function mount(initialState: Partial<SessionState>, persistence = createMemoryStore()) {
  const ref: { current: SessionApi | null } = { current: null };
  function Probe() {
    ref.current = useSession();
    return null;
  }
  render(
    <SessionProvider
      loadConfig={false}
      draftDebounceMs={0}
      initialState={initialState}
      persistence={persistence}
    >
      <Probe />
    </SessionProvider>,
  );
  return { api: () => ref.current!, store: persistence };
}

describe('session reducer: replaceFile / removeFiles / restoreFiles', () => {
  it('replaceFile keeps id, position and page count', () => {
    const items = [makeItem('a.jpg'), { ...makeItem('b.png', 'image/png'), pageCount: 1 }];
    const state = { ...initialSessionState, files: items };
    const file = makeFile('b.png', 'image/png', 99, 7);
    const next = sessionReducer(state, {
      type: 'replaceFile',
      id: items[1]!.id,
      file,
      url: 'blob:new',
    });
    expect(next.files.map((f) => f.id)).toEqual(items.map((f) => f.id));
    expect(next.files[1]).toMatchObject({ file, url: 'blob:new', pageCount: 1, kind: 'image' });
    expect(next.files[0]).toBe(items[0]);
    expect(sessionReducer(state, { type: 'replaceFile', id: 'missing', file, url: 'blob:x' })).toBe(
      state,
    );
  });

  it('restoreFiles puts removed items back at their old positions with the same ids', () => {
    const items = fourFiles();
    const state = { ...initialSessionState, files: items };
    const removed = sessionReducer(state, {
      type: 'removeFiles',
      ids: [items[0]!.id, items[2]!.id],
    });
    expect(removed.files).toEqual([items[1], items[3]]);
    const back = sessionReducer(removed, {
      type: 'restoreFiles',
      // Order of the entries doesn't matter.
      entries: [
        { item: items[2]!, index: 2 },
        { item: items[0]!, index: 0 },
      ],
    });
    expect(back.files).toEqual(items);
    // Items already there are not added twice.
    expect(
      sessionReducer(back, { type: 'restoreFiles', entries: [{ item: items[0]!, index: 0 }] }),
    ).toBe(back);
  });
});

describe('SessionProvider: page removal undo', () => {
  it('keeps removed object URLs until the undo window closes, then revokes them', () => {
    const items = fourFiles();
    const { api } = mount({ files: items });
    const revoke = vi.mocked(URL.revokeObjectURL);
    revoke.mockClear();

    act(() => api().removeFiles([items[1]!.id, items[3]!.id]));
    expect(api().state.files.map((f) => f.id)).toEqual([items[0]!.id, items[2]!.id]);
    expect(api().fileUndo).toMatchObject({ count: 2, names: ['b.png', 'd.jpg'] });
    expect(revoke).not.toHaveBeenCalled();

    act(() => api().undoFileRemoval());
    expect(api().state.files).toEqual(items); // same ids, same URLs, same order
    expect(api().fileUndo).toBeNull();
    expect(revoke).not.toHaveBeenCalled();

    // Removed again, then the window closes: only now are the URLs freed.
    act(() => api().removeFiles([items[0]!.id]));
    act(() => api().dismissFileUndo());
    expect(revoke).toHaveBeenCalledWith(items[0]!.url);
    act(() => api().undoFileRemoval()); // nothing left to undo
    expect(api().state.files).toHaveLength(3);
  });

  it('closes the undo window on the next change to the pages', () => {
    const items = fourFiles();
    const { api } = mount({ files: items });
    act(() => api().removeFile(items[0]!.id));
    expect(api().fileUndo).toMatchObject({ count: 1, names: ['a.jpg'] });
    vi.mocked(URL.revokeObjectURL).mockClear();
    act(() => api().moveFile(items[3]!.id, 0));
    expect(api().fileUndo).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(items[0]!.url);
  });
});

describe('SessionProvider: replaceFile', () => {
  it('swaps the File and URL, keeps id/position, revokes the old URL and stores the new blob', async () => {
    const items = fourFiles();
    const { api, store } = mount({ files: items });
    const turned = makeFile('b.png', 'image/png', 4096, 99);
    vi.mocked(URL.revokeObjectURL).mockClear();

    let ok = false;
    act(() => {
      ok = api().replaceFile(items[1]!.id, turned, items[1]!.file);
    });
    expect(ok).toBe(true);
    const files = api().state.files;
    expect(files.map((f) => f.id)).toEqual(items.map((f) => f.id));
    expect(files[1]!.file).toBe(turned);
    expect(files[1]!.url).not.toBe(items[1]!.url);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(items[1]!.url);

    await waitFor(() => {
      const record = store.data.get(ORIGINALS_KEY) as OriginalsRecord | undefined;
      expect(record?.items[1]?.blob).toBe(turned);
      expect(record?.items[1]?.lastModified).toBe(99);
    });

    // A stale replacement (the page changed meanwhile) is ignored.
    expect(api().replaceFile(items[1]!.id, makeFile('x.png', 'image/png'), items[1]!.file)).toBe(
      false,
    );
  });
});

describe('Preview: rotate', () => {
  it('turns a photo: busy state, then the tile shows the new file', async () => {
    let finish: () => void = () => {};
    setRotateRunnerForTests(
      (file, type) =>
        new Promise((resolve) => {
          finish = () => resolve({ blob: new Blob(['turned'], { type }), width: 3, height: 4 });
          expect(file.name).toBe('b.png');
        }),
    );
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: fourFiles() } });
    const before = screen.getByRole('img', { name: 'Preview of b.png' }).getAttribute('src');

    await user.click(screen.getByRole('button', { name: 'Rotate b.png clockwise' }));
    expect(screen.getByText('Rotating…')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /b\.png/ })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Process notes' })).toBeDisabled();

    await act(async () => finish());
    await waitFor(() => expect(screen.queryByText('Rotating…')).not.toBeInTheDocument());
    expect(screen.getByRole('img', { name: 'Preview of b.png' }).getAttribute('src')).not.toBe(
      before,
    );
    expect(screen.getByText('b.png rotated clockwise.')).toBeInTheDocument();
    expect(pageNames()[1]).toBe('Page 2 of 4: b.png');
  });

  it('keeps the original and says so when rotating fails', async () => {
    setRotateRunnerForTests(async () => {
      throw new Error('no canvas');
    });
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] } });
    const before = screen.getByRole('img', { name: 'Preview of a.jpg' }).getAttribute('src');
    await user.click(screen.getByRole('button', { name: 'Rotate a.jpg clockwise' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'a.jpg couldn’t be rotated in this browser. The page is unchanged.',
    );
    expect(screen.getByRole('img', { name: 'Preview of a.jpg' })).toHaveAttribute('src', before!);
  });

  it('offers rotation in the larger view, but not for PDFs', async () => {
    setRotateRunnerForTests(async (_file, type) => ({
      blob: new Blob(['t'], { type }),
      width: 1,
      height: 1,
    }));
    const user = userEvent.setup();
    renderApp('/preview', {
      initialState: { files: [makeItem('a.jpg'), makeItem('doc.pdf', 'application/pdf')] },
    });
    expect(screen.queryByRole('button', { name: 'Rotate doc.pdf clockwise' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'View a.jpg larger' }));
    const dialog = screen.getByRole('dialog', { name: /a\.jpg/ });
    const before = within(dialog).getByRole('img').getAttribute('src');
    await user.click(within(dialog).getByRole('button', { name: 'Rotate page clockwise' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('img').getAttribute('src')).not.toBe(before),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Next page' }));
    expect(within(dialog).queryByRole('button', { name: 'Rotate page clockwise' })).toBeNull();
  });
});

describe('Preview: remove several pages, then undo', () => {
  it('removes at once, offers Undo, and restores the order', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: fourFiles() } });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select a.jpg' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select c.jpg' }));
    await user.click(screen.getByRole('button', { name: 'Remove selected (2)' }));
    expect(pageNames()).toEqual(['Page 1 of 2: b.png', 'Page 2 of 2: d.jpg']);
    expect(screen.getByText('2 pages removed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(pageNames()).toEqual([
      'Page 1 of 4: a.jpg',
      'Page 2 of 4: b.png',
      'Page 3 of 4: c.jpg',
      'Page 4 of 4: d.jpg',
    ]);
    expect(screen.getByText('2 pages put back.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('single remove can be undone too; URLs are revoked only when the notice times out', () => {
    vi.useFakeTimers();
    const items = fourFiles();
    renderApp('/preview', { initialState: { files: items } });
    vi.mocked(URL.revokeObjectURL).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Remove c.jpg' }));
    expect(screen.getByText('c.jpg removed')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5000));
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(items[2]!.url);
  });

  it('still asks before removing every page', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: fourFiles() } });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Remove selected (4)' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Remove 4 pages?');
    expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(pageNames()).toHaveLength(4);
  });
});

describe('Preview: repeat picks with a new date', () => {
  it('skips a file with the same bytes and explains why', async () => {
    const user = userEvent.setup();
    const data = new Uint8Array(3000).map((_, i) => i & 0xff);
    const first = new File([data], 'IMG_1.jpg', { type: 'image/jpeg', lastModified: 1 });
    renderApp('/preview', {
      initialState: {
        files: [{ id: 'f-1', file: first, kind: 'image', url: 'blob:test/IMG_1.jpg' }],
      },
    });
    const again = new File([data], 'IMG_1.jpg', { type: 'image/jpeg', lastModified: 2 });
    await user.upload(screen.getByLabelText('Add more files'), [again]);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'IMG_1.jpg looks like a page you already added — skipped.',
    );
    expect(pageNames()).toEqual(['Page 1 of 1: IMG_1.jpg']);
  });
});

describe('Preview: two quick picks while the content check runs', () => {
  it('adds the same photo only once when it is picked twice in a row', async () => {
    const data = new Uint8Array(3000).map((_, i) => (i * 7) & 0xff);
    const first = new File([data], 'IMG_1.jpg', { type: 'image/jpeg', lastModified: 1 });
    renderApp('/preview', {
      initialState: {
        files: [{ id: 'f-1', file: first, kind: 'image', url: 'blob:test/IMG_1.jpg' }],
      },
    });
    // A different photo of the same size: it gets fingerprinted, so the check takes a while.
    const other = new Uint8Array(3000).map((_, i) => (i * 13) & 0xff);
    const pickA = new File([other], 'IMG_2.jpg', { type: 'image/jpeg', lastModified: 5 });
    const pickB = new File([other], 'IMG_2.jpg', { type: 'image/jpeg', lastModified: 6 });
    const input = screen.getByLabelText('Add more files');
    fireEvent.change(input, { target: { files: [pickA] } });
    fireEvent.change(input, { target: { files: [pickB] } });
    await waitFor(() => expect(pageNames()).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(pageNames()).toEqual(['Page 1 of 2: IMG_1.jpg', 'Page 2 of 2: IMG_2.jpg']);
  });
});
