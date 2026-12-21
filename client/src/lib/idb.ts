/**
 * A tiny promise wrapper around ONE IndexedDB object store used as a key → value store.
 * IndexedDB keeps Blobs/Files natively (structured clone), so original page files are stored as
 * they are: no base64, no hashing.
 *
 * Database `notesjpg` (version 1), object store `kv` (out-of-line string keys).
 *
 * Every failure (no IndexedDB, private mode, blocked upgrade, quota) rejects; callers decide what
 * that means (usually: the feature is off and a status flag says so). Nothing here throws
 * synchronously.
 */

export const IDB_NAME = 'notesjpg';
export const IDB_VERSION = 1;
export const IDB_STORE = 'kv';

/** The storage adapter the session uses. Tests inject an in-memory one. */
export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

const OPEN_TIMEOUT_MS = 5000;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    // An open that neither succeeds nor fails (e.g. blocked by another tab) turns the feature off.
    const timer = setTimeout(
      () => finish(() => reject(new Error('IndexedDB open timed out'))),
      OPEN_TIMEOUT_MS,
    );
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(IDB_NAME, IDB_VERSION);
    } catch (err) {
      finish(() => reject(err instanceof Error ? err : new Error('IndexedDB unavailable')));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    request.onblocked = () => finish(() => reject(new Error('IndexedDB open blocked')));
    request.onerror = () =>
      finish(() => reject(request.error ?? new Error('IndexedDB open failed')));
    request.onsuccess = () => {
      const db = request.result;
      // Another tab wants a newer version: step aside instead of blocking it.
      db.onversionchange = () => db.close();
      finish(() => resolve(db));
    };
  });
}

/** A KeyValueStore backed by IndexedDB, opened lazily on first use. */
export function createIdbStore(factory: IDBFactory): KeyValueStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => (dbPromise ??= openDatabase(factory));

  const run = async <T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const database = await db();
    return new Promise<T>((resolve, reject) => {
      let result: T;
      let tx: IDBTransaction;
      try {
        tx = database.transaction(IDB_STORE, mode);
        requestToPromise(fn(tx.objectStore(IDB_STORE))).then(
          (r) => (result = r),
          () => undefined, // the transaction's error/abort handler reports it
        );
      } catch (err) {
        reject(err instanceof Error ? err : new Error('IndexedDB transaction failed'));
        return;
      }
      // Resolve on commit, so a quota error during commit is reported as a failure.
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  };

  return {
    get: <T>(key: string) => run('readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
    set: async (key, value) => {
      await run('readwrite', (s) => s.put(value, key));
    },
    delete: async (key) => {
      await run('readwrite', (s) => s.delete(key));
    },
  };
}

/** In-memory KeyValueStore (tests, and a reference for the adapter contract). */
export function createMemoryStore(initial?: Iterable<[string, unknown]>): KeyValueStore & {
  readonly data: Map<string, unknown>;
} {
  const data = new Map<string, unknown>(initial);
  return {
    data,
    get: <T>(key: string) => Promise.resolve(data.get(key) as T | undefined),
    set: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
  };
}

let browserStore: KeyValueStore | null | undefined;

/** The browser's IndexedDB store, or null when IndexedDB doesn't exist here (e.g. jsdom). */
export function browserIdbStore(): KeyValueStore | null {
  if (browserStore !== undefined) return browserStore;
  let factory: IDBFactory | undefined;
  try {
    factory = typeof indexedDB !== 'undefined' ? indexedDB : undefined;
  } catch {
    factory = undefined; // access itself can throw (blocked site data)
  }
  browserStore = factory ? createIdbStore(factory) : null;
  return browserStore;
}
