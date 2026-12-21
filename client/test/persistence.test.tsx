import type { StudyData } from '@notes-jpg/shared';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportedFile } from '../src/lib/api';
import { createMemoryStore, type KeyValueStore } from '../src/lib/idb';
import { useSession, type SessionApi } from '../src/state/context';
import {
  CORRUPT_DRAFT_STORAGE_KEY,
  DRAFT_STORAGE_KEY,
  IDB_DRAFT_KEY,
  IDB_PREV_DRAFT_KEY,
  ORIGIN_STORAGE_KEY,
  PREV_DRAFT_STORAGE_KEY,
  STORAGE_META_KEY,
  STORAGE_VERSION,
} from '../src/state/draft';
import {
  ORIGINALS_KEY,
  PREV_ORIGINALS_KEY,
  type OriginalsRecord,
} from '../src/state/originalsStore';
import type { SessionState } from '../src/state/reducer';
import { SessionProvider } from '../src/state/SessionProvider';
import { sampleStudyData } from './fixtures/studyData';
import { makeFile } from './helpers';

const setA: StudyData = sampleStudyData;
const setB: StudyData = {
  ...sampleStudyData,
  title: 'Chemistry',
  createdAt: '2026-12-18T08:00:00.000Z',
  updatedAt: '2026-12-18T08:00:00.000Z',
};

function imported(data: StudyData, originals: File[] = []): ImportedFile {
  return { data, source: 'notes-jpg', originals, originalsOmitted: 0 };
}

/** Mounts a provider (one "page load") and exposes the latest SessionApi. */
function mount(
  props: {
    persistence?: KeyValueStore | null;
    initialState?: Partial<SessionState>;
    restorePersisted?: boolean;
  } = {},
) {
  const ref: { current: SessionApi | null } = { current: null };
  function Probe() {
    ref.current = useSession();
    return null;
  }
  const view = render(
    <SessionProvider loadConfig={false} draftDebounceMs={0} {...props}>
      <Probe />
    </SessionProvider>,
  );
  return {
    api: () => ref.current!,
    unmount: view.unmount,
  };
}

const names = (items: { file: File }[]) => items.map((i) => i.file.name);
const record = (store: ReturnType<typeof createMemoryStore>, key: string) =>
  store.data.get(key) as OriginalsRecord | undefined;

afterEach(() => vi.restoreAllMocks());

describe('draft storage', () => {
  it('loads a legacy v1 draft and origin without changing them, and records the layout version', () => {
    const raw = JSON.stringify(setA);
    localStorage.setItem(DRAFT_STORAGE_KEY, raw);
    localStorage.setItem(
      ORIGIN_STORAGE_KEY,
      JSON.stringify({ filename: 'bio.jpg', titleSlug: 'biology-notes-cells' }),
    );
    const { api } = mount({ persistence: null });
    expect(api().state.studyData).toEqual(setA);
    expect(api().state.origin).toEqual({ filename: 'bio.jpg', titleSlug: 'biology-notes-cells' });
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(raw);
    expect(JSON.parse(localStorage.getItem(STORAGE_META_KEY)!)).toEqual({
      version: STORAGE_VERSION,
    });
    expect(api().draftSave).toBe('saved');
    expect(api().originalsSave).toBe('unavailable');
  });

  it('leaves a newer storage layout alone (app rolled back)', () => {
    localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ version: 99 }));
    mount({ persistence: null });
    expect(JSON.parse(localStorage.getItem(STORAGE_META_KEY)!)).toEqual({ version: 99 });
  });

  it('moves an unreadable draft to the corrupt slot instead of crashing or deleting it', () => {
    for (const raw of ['not json', JSON.stringify({ title: 1 })]) {
      localStorage.clear();
      localStorage.setItem(DRAFT_STORAGE_KEY, raw);
      const { api, unmount } = mount({ persistence: null });
      expect(api().state.studyData).toBeNull();
      expect(localStorage.getItem(CORRUPT_DRAFT_STORAGE_KEY)).toBe(raw);
      expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
      unmount();
    }
  });

  it('falls back to IndexedDB when localStorage is full, and loads the newer copy at startup', async () => {
    const store = createMemoryStore();
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(setA));
    const first = mount({ persistence: store });
    await waitFor(() => expect(first.api().state.studyData).toEqual(setA));

    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === DRAFT_STORAGE_KEY) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    act(() => first.api().editStudy({ type: 'setTitle', title: 'Edited while full' }));
    await waitFor(() => expect(first.api().draftSave).toBe('saved'));
    expect((store.data.get(IDB_DRAFT_KEY) as { data: StudyData }).data.title).toBe(
      'Edited while full',
    );
    // localStorage still has the older draft: it was never overwritten or deleted.
    expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!).title).toBe(setA.title);
    first.unmount();
    vi.restoreAllMocks();

    // Reload: the newer IndexedDB copy wins over the older localStorage one.
    const second = mount({ persistence: store });
    await waitFor(() => expect(second.api().state.studyData?.title).toBe('Edited while full'));
    // Once localStorage takes it again, the fallback copy is removed so it can't win later.
    await waitFor(() => expect(store.data.has(IDB_DRAFT_KEY)).toBe(false));
    expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!).title).toBe('Edited while full');
  });

  it('reports failed when the draft fits nowhere', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { api } = mount({ persistence: null, initialState: { studyData: setA } });
    act(() => api().editStudy({ type: 'setTitle', title: 'Nowhere to go' }));
    await waitFor(() => expect(api().draftSave).toBe('failed'));
  });

  it('turns originals off when IndexedDB is unusable', async () => {
    const broken: KeyValueStore = {
      get: () => Promise.reject(new Error('blocked')),
      set: () => Promise.reject(new Error('blocked')),
      delete: () => Promise.reject(new Error('blocked')),
    };
    const { api } = mount({ persistence: broken });
    expect(api().originalsSave).toBe('saved');
    await waitFor(() => expect(api().originalsSave).toBe('unavailable'));
  });
});

describe('original files in IndexedDB', () => {
  it('are saved and restored after a reload with their order and roles', async () => {
    const store = createMemoryStore();
    const first = mount({ persistence: store });
    act(() => {
      first.api().applyImport(imported(setA, [makeFile('kept-1.png', 'image/png')]), 'a.jpg');
    });
    act(() =>
      first.api().addFiles([
        { file: makeFile('new-1.jpg', 'image/jpeg'), kind: 'image' },
        { file: makeFile('new-2.pdf', 'application/pdf'), kind: 'pdf' },
      ]),
    );
    const second = first.api().state.files[1]!;
    act(() => first.api().moveFile(second.id, 0));
    act(() => first.api().setPageCount(second.id, 4));
    await waitFor(() =>
      expect(record(store, ORIGINALS_KEY)?.items.map((i) => [i.role, i.name])).toEqual([
        ['upload', 'new-2.pdf'],
        ['upload', 'new-1.jpg'],
        ['kept', 'kept-1.png'],
      ]),
    );
    expect(record(store, ORIGINALS_KEY)!.setKey).toBe(setA.createdAt);
    expect(first.api().originalsSave).toBe('saved');
    first.unmount();

    const reloaded = mount({ persistence: store });
    expect(reloaded.api().state.studyData).toEqual(setA); // first render: draft only
    await waitFor(() =>
      expect(names(reloaded.api().state.files)).toEqual(['new-2.pdf', 'new-1.jpg']),
    );
    expect(names(reloaded.api().state.keptOriginals)).toEqual(['kept-1.png']);
    expect(reloaded.api().state.files[0]!.pageCount).toBe(4);
    expect(reloaded.api().state.origin).toEqual({
      filename: 'a.jpg',
      titleSlug: 'biology-notes-cells',
    });
  });

  it('are not restored onto a different notes set, nor when the session changed first', async () => {
    const store = createMemoryStore();
    const first = mount({ persistence: store });
    act(() => {
      first.api().applyImport(imported(setA, [makeFile('kept-1.png', 'image/png')]), 'a.jpg');
    });
    await waitFor(() => expect(record(store, ORIGINALS_KEY)?.items).toHaveLength(1));
    first.unmount();

    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(setB));
    const other = mount({ persistence: store });
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(other.api().state.studyData).toEqual(setB);
    expect(other.api().state.keptOriginals).toEqual([]);
    other.unmount();
  });

  it('are not restored when a test gives initialState unless it opts in', async () => {
    const store = createMemoryStore();
    const first = mount({ persistence: store });
    act(() => {
      first.api().applyImport(imported(setA, [makeFile('kept-1.png', 'image/png')]), 'a.jpg');
    });
    await waitFor(() => expect(record(store, ORIGINALS_KEY)?.items).toHaveLength(1));
    first.unmount();

    const optedIn = mount({
      persistence: store,
      initialState: { studyData: setA },
      restorePersisted: true,
    });
    await waitFor(() => expect(names(optedIn.api().state.keptOriginals)).toEqual(['kept-1.png']));
    optedIn.unmount();
  });

  it('reset clears the originals (they move with the draft into the recovery slot)', async () => {
    const store = createMemoryStore();
    const { api } = mount({ persistence: store });
    act(() => {
      api().applyImport(imported(setA, [makeFile('kept-1.png', 'image/png')]), 'a.jpg');
    });
    await waitFor(() => expect(record(store, ORIGINALS_KEY)?.items).toHaveLength(1));
    act(() => api().reset());
    await waitFor(() => expect(store.data.has(ORIGINALS_KEY)).toBe(false));
    expect(api().state.studyData).toBeNull();
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
    expect(record(store, PREV_ORIGINALS_KEY)!.items.map((i) => i.name)).toEqual(['kept-1.png']);
    expect(api().recovery).toEqual({
      title: setA.title,
      updatedAt: setA.updatedAt,
      hasOriginals: true,
    });
  });
});

describe('previous notes (recovery slot)', () => {
  it('swaps back and forth without losing either set, files included, and survives a reload', async () => {
    const store = createMemoryStore();
    const first = mount({ persistence: store });
    act(() => {
      first.api().applyImport(imported(setA, [makeFile('a-page.png', 'image/png')]), 'a.jpg');
    });
    expect(first.api().recovery).toBeNull();
    act(() => {
      first.api().applyImport(imported(setB, [makeFile('b-page.png', 'image/png')]), 'b.jpg');
    });
    expect(first.api().recovery).toMatchObject({ title: setA.title, hasOriginals: true });
    expect(JSON.parse(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)!).data).toEqual(setA);
    await waitFor(() => expect(record(store, PREV_ORIGINALS_KEY)?.items).toHaveLength(1));
    first.unmount();

    const reloaded = mount({ persistence: store });
    const { api } = reloaded;
    expect(api().state.studyData).toEqual(setB);
    expect(api().recovery?.title).toBe(setA.title);
    await waitFor(() => expect(names(api().state.keptOriginals)).toEqual(['b-page.png']));

    act(() => api().recoverPrevious());
    expect(api().state.studyData).toEqual(setA);
    expect(api().state.origin?.filename).toBe('a.jpg');
    expect(api().recovery?.title).toBe(setB.title);
    await waitFor(() => expect(names(api().state.keptOriginals)).toEqual(['a-page.png']));
    await waitFor(() =>
      expect(record(store, PREV_ORIGINALS_KEY)?.items.map((i) => i.name)).toEqual(['b-page.png']),
    );
    await waitFor(() => expect(JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY)!)).toEqual(setA));

    act(() => api().recoverPrevious());
    expect(api().state.studyData).toEqual(setB);
    await waitFor(() => expect(names(api().state.keptOriginals)).toEqual(['b-page.png']));
    expect(api().recovery?.title).toBe(setA.title);

    act(() => api().discardPrevious());
    expect(api().recovery).toBeNull();
    expect(localStorage.getItem(PREV_DRAFT_STORAGE_KEY)).toBeNull();
    await waitFor(() => expect(store.data.has(PREV_ORIGINALS_KEY)).toBe(false));
    expect(api().state.studyData).toEqual(setB);
  });

  it('processing new notes keeps the previous draft recoverable', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: setB }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const ref: { current: SessionApi | null } = { current: null };
    function Probe() {
      ref.current = useSession();
      return null;
    }
    render(
      <SessionProvider
        loadConfig={false}
        draftDebounceMs={0}
        persistence={null}
        fetchImpl={fetchImpl}
        initialState={{ studyData: setA }}
      >
        <Probe />
      </SessionProvider>,
    );
    act(() => ref.current!.addFiles([{ file: makeFile('x.jpg', 'image/jpeg'), kind: 'image' }]));
    let ok = false;
    await act(async () => {
      ok = await ref.current!.process();
    });
    expect(ok).toBe(true);
    expect(ref.current!.state.studyData).toEqual(setB);
    // IndexedDB is off here, so the photos can't be kept with it.
    expect(ref.current!.recovery).toEqual({
      title: setA.title,
      updatedAt: setA.updatedAt,
      hasOriginals: false,
    });
  });

  it('keeps the backup in IndexedDB when it doesn’t fit in localStorage', async () => {
    const store = createMemoryStore();
    const { api } = mount({ persistence: store, initialState: { studyData: setA } });
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === PREV_DRAFT_STORAGE_KEY) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    act(() => api().reset());
    expect(api().recovery?.title).toBe(setA.title);
    await waitFor(() =>
      expect((store.data.get(IDB_PREV_DRAFT_KEY) as { data: StudyData }).data).toEqual(setA),
    );
    vi.restoreAllMocks();

    const reloaded = mount({ persistence: store });
    await waitFor(() => expect(reloaded.api().recovery?.title).toBe(setA.title));
    expect(reloaded.api().recovery?.hasOriginals).toBe(false);
  });
});
