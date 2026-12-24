import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { mergeStudyData, slugify, type MergeReport } from '@notes-jpg/shared';
import {
  ApiError,
  FALLBACK_CONFIG,
  fetchClientConfig,
  foundNothing,
  importStudyFile,
  processNotes,
  processTypedNotes,
} from '../lib/api';
import type { ImportedFile, TypedPage } from '../lib/api';
import { findRecentRead, readKey, rememberRead } from '../lib/recentReads';
import { createId, detectKind, importedNameIndex, type UploadItem } from '../lib/files';
import { browserIdbStore, type KeyValueStore } from '../lib/idb';
import { prepareUploads, warmUploadCopies } from '../lib/shrink';
import type { AcceptedFile, UploadLimits } from '../lib/validation';
import type { StudyData } from '@notes-jpg/shared';
import type { SessionState } from './reducer';
import { REMOVAL_EDITS, type StudyEdit } from './studyEdits';
import {
  SessionContext,
  type DraftSaveStatus,
  type FileUndoInfo,
  type OpenOutcome,
  type OriginalsSaveStatus,
  type RecoveryInfo,
  type SessionApi,
} from './context';
import {
  IDB_DRAFT_KEY,
  IDB_PREV_DRAFT_KEY,
  isNewer,
  loadBackup,
  loadDraft,
  loadOrigin,
  migrateStorage,
  parseBackup,
  parseDraftSnapshot,
  saveBackup,
  saveDraft,
  saveOrigin,
  type BackupRecord,
  type DraftSnapshot,
} from './draft';
import {
  fromOriginalsRecord,
  ORIGINALS_KEY,
  parseOriginalsRecord,
  PREV_ORIGINALS_KEY,
  readOriginals,
  toOriginalsRecord,
  writeOriginals,
  type OriginalsRecord,
} from './originalsStore';
import {
  initialSessionState,
  sessionReducer,
  type ProcessingError,
  type RemovedFile,
} from './reducer';

export interface SessionProviderProps {
  children: ReactNode;
  /** Test hook: start with this state instead of an empty session + localStorage draft. */
  initialState?: Partial<SessionState>;
  /** Fetch upload limits from `/api/config` (default true). Tests can turn this off. */
  loadConfig?: boolean;
  fetchImpl?: typeof fetch;
  /** Delay before an edited draft is written to localStorage (default 400 ms). */
  draftDebounceMs?: number;
  /**
   * Where original files (and drafts that don't fit in localStorage) are kept: the browser's
   * IndexedDB by default, null to turn it off. Tests inject an in-memory store.
   */
  persistence?: KeyValueStore | null;
  /**
   * Read the saved session (localStorage draft, recovery slot, IndexedDB draft + originals) at
   * startup. Default: true unless `initialState` is given (tests opt in explicitly).
   */
  restorePersisted?: boolean;
}

interface DraftWrite {
  /** The StudyData object last handed to storage. */
  data: StudyData | null;
  status: DraftSaveStatus;
}

interface SessionFiles {
  files: readonly UploadItem[];
  kept: readonly UploadItem[];
}

const DEFAULT_DRAFT_DEBOUNCE_MS = 400;

/** Session items for files that are kept (object URLs are owned by the session store). */
function toItems(files: readonly File[]): UploadItem[] {
  return files.map((file) => ({
    id: createId(),
    file,
    kind: detectKind(file) ?? 'image',
    url: URL.createObjectURL(file),
  }));
}

/**
 * The originals restored from an export, marked with their place in it (`page-N` = N-th file
 * exported; `total` counts those too large to restore) so the Pages tab can match them by
 * position. Left unmarked when the names don't give clean positions.
 */
function toImportedItems(result: ImportedFile): UploadItem[] {
  const items = toItems(result.originals);
  const total = result.originals.length + result.originalsOmitted;
  const indices = result.originals.map((file) => importedNameIndex(file.name));
  const seen = new Set<number>();
  const clean = indices.every((n) => {
    if (n === null || n > total || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
  if (!clean) return items;
  return items.map((item, i) => ({ ...item, imported: { index: indices[i]!, total } }));
}

export function SessionProvider({
  children,
  initialState,
  loadConfig = true,
  fetchImpl,
  draftDebounceMs = DEFAULT_DRAFT_DEBOUNCE_MS,
  persistence,
  restorePersisted,
}: SessionProviderProps) {
  const restore = restorePersisted ?? initialState === undefined;
  const [state, dispatch] = useReducer(sessionReducer, undefined, () => {
    if (restore) migrateStorage();
    const draft = restore ? loadDraft() : null;
    return {
      ...initialSessionState,
      studyData: draft,
      origin: draft ? loadOrigin() : null,
      ...initialState,
    };
  });
  // Fixed for the provider's lifetime.
  const [store] = useState<KeyValueStore | null>(() =>
    persistence === undefined ? browserIdbStore() : persistence,
  );
  const [originalsSave, setOriginalsSave] = useState<OriginalsSaveStatus>(
    store ? 'saved' : 'unavailable',
  );
  // A draft or files may still arrive from IndexedDB (e.g. localStorage was full).
  const [restoring, setRestoring] = useState(() => restore && store !== null);
  const [written, setWritten] = useState<DraftWrite>(() => ({
    data: state.studyData,
    status: 'saved',
  }));
  const [backup, setBackup] = useState<BackupRecord | null>(() => (restore ? loadBackup() : null));
  const backupRef = useRef(backup);
  useEffect(() => {
    backupRef.current = backup;
  }, [backup]);

  const [limits, setLimits] = useState<UploadLimits>(FALLBACK_CONFIG.limits);
  const limitsRef = useRef(limits);
  useEffect(() => {
    limitsRef.current = limits;
  }, [limits]);
  const abortRef = useRef<AbortController | null>(null);
  const filesRef = useRef(state.files);
  useEffect(() => {
    filesRef.current = state.files;
  }, [state.files]);
  const keptRef = useRef(state.keptOriginals);
  useEffect(() => {
    keptRef.current = state.keptOriginals;
  }, [state.keptOriginals]);
  const originRef = useRef(state.origin);
  useEffect(() => {
    originRef.current = state.origin;
    saveOrigin(state.origin);
  }, [state.origin]);
  const studyDataRef = useRef(state.studyData);
  const mountDraftRef = useRef(state.studyData);

  // --- IndexedDB: one queue, so reads and writes happen in the order they were asked for. ---
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  /** IndexedDB turned out to be unusable (missing, blocked, private mode): feature off. */
  const deadRef = useRef(store === null);
  /** Bumped by every action that changes which files/notes the session holds. */
  const epochRef = useRef(0);
  const bumpEpoch = useCallback(() => (epochRef.current += 1), []);
  const hydratedRef = useRef(false);
  const restoredFilesRef = useRef<SessionFiles | null>(null);
  const idbDraftMayExistRef = useRef(true);

  const enqueue = useCallback(
    (job: (s: KeyValueStore) => Promise<void>, onUnavailable?: () => void) => {
      if (!store) {
        onUnavailable?.();
        return;
      }
      queueRef.current = queueRef.current
        .then(() => (deadRef.current ? onUnavailable?.() : job(store)))
        .catch(() => undefined);
    },
    [store],
  );

  /** Writes the current originals record (latest wins when several are queued). */
  const pendingOriginalsRef = useRef<OriginalsRecord | null>(null);
  const persistOriginals = useCallback(
    (files: readonly UploadItem[], kept: readonly UploadItem[], setKey: string | null) => {
      pendingOriginalsRef.current = toOriginalsRecord(files, kept, setKey);
      enqueue(async (s) => {
        const record = pendingOriginalsRef.current;
        pendingOriginalsRef.current = null;
        if (!record) return;
        try {
          await writeOriginals(s, ORIGINALS_KEY, record);
          setOriginalsSave('saved');
        } catch {
          setOriginalsSave('failed');
          // Don't leave an outdated set behind to be restored next time.
          await s.delete(ORIGINALS_KEY).catch(() => undefined);
        }
      });
    },
    [enqueue],
  );

  // Startup: probe IndexedDB, then (when restoring) bring back a newer fallback draft, the
  // recovery slot and the original files. Runs once; never blocks the first render.
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const startEpoch = epochRef.current;
    enqueue(
      async (s) => {
        let rawOriginals: unknown;
        try {
          rawOriginals = await s.get(ORIGINALS_KEY);
        } catch {
          deadRef.current = true;
          setOriginalsSave('unavailable');
          setRestoring(false);
          return;
        }
        if (restore) {
          let draft = studyDataRef.current;
          const snap: DraftSnapshot | null = parseDraftSnapshot(
            await s.get(IDB_DRAFT_KEY).catch(() => undefined),
          );
          if (!snap) idbDraftMayExistRef.current = false;
          if (
            snap &&
            epochRef.current === startEpoch &&
            studyDataRef.current === mountDraftRef.current &&
            (!draft || isNewer(snap.data.updatedAt, draft.updatedAt))
          ) {
            draft = snap.data;
            studyDataRef.current = snap.data;
            dispatch({ type: 'restoreDraft', data: snap.data, origin: snap.origin });
          }
          const idbBackup = parseBackup(await s.get(IDB_PREV_DRAFT_KEY).catch(() => undefined));
          if (idbBackup) {
            const current = backupRef.current;
            if (!current || isNewer(idbBackup.savedAt, current.savedAt)) setBackup(idbBackup);
          }
          const record = parseOriginalsRecord(rawOriginals);
          if (
            record &&
            record.items.length > 0 &&
            epochRef.current === startEpoch &&
            record.setKey === (draft?.createdAt ?? null)
          ) {
            const restored = fromOriginalsRecord(record);
            restoredFilesRef.current = { files: restored.files, kept: restored.keptOriginals };
            filesRef.current = restored.files;
            keptRef.current = restored.keptOriginals;
            dispatch({ type: 'restoreOriginals', ...restored });
          }
        }
        hydratedRef.current = true;
        setRestoring(false);
        // The session changed while we were reading (or was given explicitly): store it now.
        if (!restore || epochRef.current !== startEpoch) {
          persistOriginals(
            filesRef.current,
            keptRef.current,
            studyDataRef.current?.createdAt ?? null,
          );
        }
      },
      () => {
        hydratedRef.current = true;
        setRestoring(false);
      },
    );
  }, [enqueue, persistOriginals, restore]);

  // Keep the originals in IndexedDB whenever the lists (or the notes they belong to) change.
  const setKey = state.studyData?.createdAt ?? null;
  useEffect(() => {
    if (!hydratedRef.current) return;
    const restored = restoredFilesRef.current;
    restoredFilesRef.current = null;
    if (restored && restored.files === state.files && restored.kept === state.keptOriginals) return;
    persistOriginals(state.files, state.keptOriginals, setKey);
  }, [state.files, state.keptOriginals, setKey, persistOriginals]);

  // Undo for page removals (Preview): the removed items keep their object URLs until the undo
  // window closes, so putting them back shows the same pages without re-reading anything.
  const removedRef = useRef<readonly RemovedFile[] | null>(null);
  const [fileUndo, setFileUndo] = useState<FileUndoInfo | null>(null);
  const undoSeqRef = useRef(0);
  /** Ends the undo window for removed pages and frees their object URLs. */
  const closeFileUndo = useCallback(() => {
    const removed = removedRef.current;
    removedRef.current = null;
    if (removed) for (const { item } of removed) URL.revokeObjectURL(item.url);
    setFileUndo(null);
  }, []);
  useEffect(
    () => () => {
      const removed = removedRef.current;
      removedRef.current = null;
      if (removed) for (const { item } of removed) URL.revokeObjectURL(item.url);
    },
    [],
  );

  const revokeAll = useCallback(() => {
    closeFileUndo();
    for (const f of filesRef.current) URL.revokeObjectURL(f.url);
    for (const f of keptRef.current) URL.revokeObjectURL(f.url);
  }, [closeFileUndo]);

  useEffect(() => {
    if (!loadConfig) return;
    const controller = new AbortController();
    void fetchClientConfig(fetchImpl ?? fetch, controller.signal).then((config) => {
      if (config && !controller.signal.aborted) setLimits(config.limits);
    });
    return () => controller.abort();
  }, [loadConfig, fetchImpl]);

  /**
   * Writes the draft to localStorage; if that fails (quota), to IndexedDB. A successful
   * localStorage write removes an older IndexedDB copy so it can't win at the next startup.
   */
  const writeDraft = useCallback(
    (data: StudyData) => {
      if (saveDraft(data)) {
        if (idbDraftMayExistRef.current) {
          enqueue(async (s) => {
            await s.delete(IDB_DRAFT_KEY);
            idbDraftMayExistRef.current = false;
          });
        }
        setWritten({ data, status: 'saved' });
        return;
      }
      const snapshot: DraftSnapshot = {
        data,
        origin: originRef.current,
        savedAt: new Date().toISOString(),
      };
      const settle = (status: DraftSaveStatus) =>
        setWritten((w) => (w.data === data ? { data, status } : w));
      setWritten({ data, status: 'pending' });
      idbDraftMayExistRef.current = true;
      enqueue(
        async (s) => {
          try {
            await s.set(IDB_DRAFT_KEY, snapshot);
            settle('saved');
          } catch {
            settle('failed');
          }
        },
        () => settle('failed'),
      );
    },
    [enqueue],
  );

  // Persist the StudyData draft. Edits are debounced; a pending write is flushed when the page is
  // hidden/unloaded or the provider unmounts.
  const pendingDraftRef = useRef<{ data: StudyData } | null>(null);
  const firstDraftRunRef = useRef(true);
  useEffect(() => {
    studyDataRef.current = state.studyData;
    const first = firstDraftRunRef.current;
    firstDraftRunRef.current = false;
    if (state.studyData === null) {
      pendingDraftRef.current = null;
      // Nothing was loaded at startup: don't touch storage before IndexedDB has been read.
      if (first) return;
      saveDraft(null);
      if (idbDraftMayExistRef.current) {
        enqueue(async (s) => {
          await s.delete(IDB_DRAFT_KEY);
          idbDraftMayExistRef.current = false;
        });
      }
      return;
    }
    pendingDraftRef.current = { data: state.studyData };
    const timer = setTimeout(() => {
      if (pendingDraftRef.current) writeDraft(pendingDraftRef.current.data);
      pendingDraftRef.current = null;
    }, draftDebounceMs);
    return () => clearTimeout(timer);
  }, [state.studyData, draftDebounceMs, enqueue, writeDraft]);

  const flushDraft = useCallback(() => {
    if (pendingDraftRef.current) writeDraft(pendingDraftRef.current.data);
    pendingDraftRef.current = null;
  }, [writeDraft]);
  const flushRef = useRef(flushDraft);
  useEffect(() => {
    flushRef.current = flushDraft;
  }, [flushDraft]);

  useEffect(() => {
    const flush = () => flushRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, []);

  // --- Recovery slot: the previous notes, kept when a draft is replaced by a different set. ---

  /** Stores the backup draft (localStorage, else IndexedDB) and updates `recovery`. */
  const storeBackupDraft = useCallback(
    (record: BackupRecord | null) => {
      const ok = saveBackup(record);
      if (ok || !record) {
        enqueue(async (s) => {
          await s.delete(IDB_PREV_DRAFT_KEY);
        });
        setBackup(ok ? record : loadBackup());
        return;
      }
      setBackup(record);
      enqueue(
        async (s) => {
          try {
            await s.set(IDB_PREV_DRAFT_KEY, record);
          } catch {
            setBackup((b) => (b === record ? loadBackup() : b));
          }
        },
        () => setBackup((b) => (b === record ? loadBackup() : b)),
      );
    },
    [enqueue],
  );

  /** Marks the backup as having no originals (their write failed or IndexedDB is off). */
  const dropBackupOriginals = useCallback(
    (record: BackupRecord) => {
      if (backupRef.current === record) storeBackupDraft({ ...record, originals: 0 });
    },
    [storeBackupDraft],
  );

  const makeBackup = useCallback(
    (data: StudyData, keep: SessionFiles): BackupRecord => ({
      v: 1,
      data,
      origin: originRef.current,
      savedAt: new Date().toISOString(),
      originals: deadRef.current ? 0 : keep.files.length + keep.kept.length,
    }),
    [],
  );

  /** Puts the current draft (+ origin + these files) in the recovery slot. */
  const backupCurrent = useCallback(
    (keep: SessionFiles) => {
      const data = studyDataRef.current;
      if (!data) return;
      const record = makeBackup(data, keep);
      storeBackupDraft(record);
      const originals = toOriginalsRecord(keep.files, keep.kept, data.createdAt);
      enqueue(
        async (s) => {
          try {
            await writeOriginals(s, PREV_ORIGINALS_KEY, originals);
          } catch {
            await s.delete(PREV_ORIGINALS_KEY).catch(() => undefined);
            if (record.originals > 0) dropBackupOriginals(record);
          }
        },
        () => {
          if (record.originals > 0) dropBackupOriginals(record);
        },
      );
    },
    [enqueue, makeBackup, storeBackupDraft, dropBackupOriginals],
  );

  // Undo for removals: a snapshot taken right before the removal, dropped on the next edit.
  const [undoSnapshot, setUndoState] = useState<StudyData | null>(null);
  const undoRef = useRef<StudyData | null>(null);
  const setUndoSnapshot = useCallback((snapshot: StudyData | null) => {
    undoRef.current = snapshot;
    setUndoState(snapshot);
  }, []);

  const addFiles = useCallback(
    (accepted: readonly AcceptedFile[]) => {
      if (accepted.length === 0) return;
      // Object URLs are created here (not in the reducer) so StrictMode double-invocation can't leak them.
      const items: UploadItem[] = accepted.map(({ file, kind }) => ({
        id: createId(),
        file,
        kind,
        url: URL.createObjectURL(file),
      }));
      closeFileUndo();
      bumpEpoch();
      dispatch({ type: 'addFiles', items });
      // Start making the light upload copies now, so "Process notes" doesn't wait for them.
      warmUploadCopies(items.filter((i) => i.kind === 'image').map((i) => i.file));
    },
    [bumpEpoch, closeFileUndo],
  );

  const removeFiles = useCallback(
    (ids: readonly string[]) => {
      const wanted = new Set(ids);
      const current = filesRef.current;
      const entries: RemovedFile[] = [];
      current.forEach((item, index) => {
        if (wanted.has(item.id)) entries.push({ item, index });
      });
      if (entries.length === 0) return;
      // A new removal ends the previous undo window.
      closeFileUndo();
      removedRef.current = entries;
      setFileUndo({
        id: (undoSeqRef.current += 1),
        count: entries.length,
        names: entries.map((e) => e.item.file.name),
      });
      filesRef.current = current.filter((f) => !wanted.has(f.id));
      bumpEpoch();
      dispatch({ type: 'removeFiles', ids: entries.map((e) => e.item.id) });
    },
    [bumpEpoch, closeFileUndo],
  );

  const removeFile = useCallback((id: string) => removeFiles([id]), [removeFiles]);

  const undoFileRemoval = useCallback(() => {
    const removed = removedRef.current;
    removedRef.current = null;
    setFileUndo(null);
    if (!removed) return;
    bumpEpoch();
    dispatch({ type: 'restoreFiles', entries: removed });
  }, [bumpEpoch]);

  const replaceFile = useCallback(
    (id: string, file: File, ifFile?: File) => {
      const item = filesRef.current.find((f) => f.id === id);
      if (!item || (ifFile !== undefined && item.file !== ifFile)) return false;
      closeFileUndo();
      const url = URL.createObjectURL(file);
      URL.revokeObjectURL(item.url);
      filesRef.current = filesRef.current.map((f) => (f.id === id ? { ...f, file, url } : f));
      bumpEpoch();
      dispatch({ type: 'replaceFile', id, file, url });
      if (item.kind === 'image') warmUploadCopies([file]);
      return true;
    },
    [bumpEpoch, closeFileUndo],
  );

  const moveFile = useCallback(
    (id: string, toIndex: number) => {
      closeFileUndo();
      bumpEpoch();
      dispatch({ type: 'moveFile', id, toIndex });
    },
    [bumpEpoch, closeFileUndo],
  );

  const setPageCount = useCallback((id: string, pageCount: number) => {
    dispatch({ type: 'setPageCount', id, pageCount });
  }, []);

  const editStudy = useCallback(
    (edit: StudyEdit) => {
      const before = studyDataRef.current;
      if (!before) return;
      setUndoSnapshot(REMOVAL_EDITS.has(edit.type) ? before : null);
      dispatch({ type: 'editStudy', edit, at: new Date().toISOString() });
    },
    [setUndoSnapshot],
  );

  const newId = useCallback((prefix: string) => createId(prefix), []);

  const undoRemoval = useCallback(() => {
    const snapshot = undoRef.current;
    if (snapshot) {
      dispatch({ type: 'restoreStudyData', data: snapshot, at: new Date().toISOString() });
    }
    setUndoSnapshot(null);
  }, [setUndoSnapshot]);

  const dismissUndo = useCallback(() => setUndoSnapshot(null), [setUndoSnapshot]);

  /** Reads the files, or uses the text typed for them (`typed`, one entry per file). */
  const readPages = useCallback(
    async (
      files: readonly File[],
      typed: readonly TypedPage[] | undefined,
      signal: AbortSignal,
    ) => {
      dispatch({ type: 'setStatus', status: 'uploading' });
      if (typed) return processTypedNotes(typed, { signal, fetchImpl });
      // The same pages were read a moment ago in this tab: no need to use up another read.
      const key = await readKey(files);
      if (signal.aborted) throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
      const recent = findRecentRead(key);
      if (recent) return recent;
      // Light copies go to the server; the full-size files stay in the session.
      const uploads = await prepareUploads(files, limitsRef.current.maxFileBytes);
      if (signal.aborted) throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
      const data = await processNotes(uploads, {
        signal,
        fetchImpl,
        onPhase: (phase) => dispatch({ type: 'setStatus', status: phase }),
        onWait: (wait) => {
          if (!signal.aborted) dispatch({ type: 'setWait', wait });
        },
      });
      if (foundNothing(data)) {
        throw new ApiError(
          'NO_TEXT',
          'No text was found on these pages. Try clearer photos, or type the text yourself.',
          200,
          true,
        );
      }
      rememberRead(key, data);
      return data;
    },
    [fetchImpl],
  );

  /** Shows why a run stopped (a cancel just goes back to the pages). */
  const failRun = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.code === 'ABORTED') {
      dispatch({ type: 'setStatus', status: 'idle' });
      return;
    }
    const error: ProcessingError =
      err instanceof ApiError
        ? { code: err.code, message: err.message, retryable: err.retryable }
        : { code: 'UNKNOWN', message: 'Something went wrong. Please try again.', retryable: true };
    dispatch({ type: 'setStatus', status: 'error', error });
  }, []);

  const process = useCallback(
    async (typed?: readonly TypedPage[]) => {
      closeFileUndo();
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const files = filesRef.current.map((f) => f.file);
        const data = await readPages(files, typed, controller.signal);
        setUndoSnapshot(null);
        // New notes replace the draft: keep the previous ones recoverable (with their files).
        backupCurrent({ files: filesRef.current, kept: keptRef.current });
        for (const f of keptRef.current) URL.revokeObjectURL(f.url);
        bumpEpoch();
        dispatch({ type: 'setStudyData', data });
        dispatch({ type: 'setStatus', status: 'idle' });
        return true;
      } catch (err) {
        failRun(err);
        return false;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [readPages, failRun, setUndoSnapshot, backupCurrent, bumpEpoch, closeFileUndo],
  );

  /** Reads ONLY `files` with AI (one request) and merges the result into the current data. */
  const addPages = useCallback(
    async (files: readonly File[], typed?: readonly TypedPage[]): Promise<MergeReport | null> => {
      if (!studyDataRef.current || files.length === 0) return null;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const incoming = await readPages(files, typed, controller.signal);
        const current = studyDataRef.current;
        if (!current) return null;
        const { data, report } = mergeStudyData(current, incoming, new Date().toISOString());
        setUndoSnapshot(null);
        bumpEpoch();
        dispatch({ type: 'pagesAdded', data, items: toItems(files) });
        return report;
      } catch (err) {
        failRun(err);
        return null;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [readPages, failRun, setUndoSnapshot, bumpEpoch],
  );

  /** Reads an export (notes.jpg, .html, .zip, .json) via /api/import — no AI, session untouched. */
  const readExport = useCallback(
    (file: File): Promise<ImportedFile> => importStudyFile(file, { fetchImpl }),
    [fetchImpl],
  );

  /** Replaces the session with a read export; the current draft goes to the recovery slot. */
  const applyImport = useCallback(
    (result: ImportedFile, filename: string): OpenOutcome => {
      abortRef.current?.abort();
      const current = studyDataRef.current;
      const same =
        current !== null &&
        current.createdAt === result.data.createdAt &&
        current.updatedAt === result.data.updatedAt;
      if (current && !same) backupCurrent({ files: filesRef.current, kept: keptRef.current });
      revokeAll();
      setUndoSnapshot(null);
      const items = toImportedItems(result);
      bumpEpoch();
      dispatch({
        type: 'openImported',
        data: result.data,
        origin: { filename, titleSlug: slugify(result.data.title) },
        items,
      });
      return {
        source: result.source,
        originals: items.length,
        originalsOmitted: result.originalsOmitted,
        ...(result.notice ? { notice: result.notice } : {}),
      };
    },
    [setUndoSnapshot, revokeAll, backupCurrent, bumpEpoch],
  );

  /** Opens an export in one step (no preview). */
  const openExport = useCallback(
    async (file: File): Promise<OpenOutcome> => applyImport(await readExport(file), file.name),
    [readExport, applyImport],
  );

  const cancelProcessing = useCallback(() => abortRef.current?.abort(), []);
  const dismissError = useCallback(() => dispatch({ type: 'setStatus', status: 'idle' }), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    backupCurrent({ files: filesRef.current, kept: keptRef.current });
    revokeAll();
    setUndoSnapshot(null);
    bumpEpoch();
    dispatch({ type: 'reset' });
  }, [setUndoSnapshot, revokeAll, backupCurrent, bumpEpoch]);

  /** Swaps the previous notes back in; the current draft (and files) take their place. */
  const recoverPrevious = useCallback(() => {
    const prev = backupRef.current;
    if (!prev) return;
    abortRef.current?.abort();
    const current = studyDataRef.current;
    const keep: SessionFiles = { files: filesRef.current, kept: keptRef.current };
    const next = current ? makeBackup(current, keep) : null;
    storeBackupDraft(next);
    const epoch = bumpEpoch();
    enqueue(
      async (s) => {
        // Read the previous files before their slot is reused for the current ones.
        let restored: OriginalsRecord | null = null;
        if (prev.originals > 0) {
          const record = await readOriginals(s, PREV_ORIGINALS_KEY).catch(() => null);
          if (record && record.setKey === prev.data.createdAt) restored = record;
        }
        try {
          if (current) {
            await writeOriginals(
              s,
              PREV_ORIGINALS_KEY,
              toOriginalsRecord(keep.files, keep.kept, current.createdAt),
            );
          } else {
            await s.delete(PREV_ORIGINALS_KEY);
          }
        } catch {
          await s.delete(PREV_ORIGINALS_KEY).catch(() => undefined);
          if (next && next.originals > 0) dropBackupOriginals(next);
        }
        if (restored && epochRef.current === epoch) {
          const items = fromOriginalsRecord(restored);
          filesRef.current = items.files;
          keptRef.current = items.keptOriginals;
          dispatch({ type: 'restoreOriginals', ...items });
        }
      },
      () => {
        if (next && next.originals > 0) dropBackupOriginals(next);
      },
    );
    revokeAll();
    setUndoSnapshot(null);
    dispatch({ type: 'restoreSession', data: prev.data, origin: prev.origin });
  }, [
    bumpEpoch,
    enqueue,
    makeBackup,
    storeBackupDraft,
    dropBackupOriginals,
    revokeAll,
    setUndoSnapshot,
  ]);

  /** Deletes the previous notes (draft, origin and files) for good. */
  const discardPrevious = useCallback(() => {
    storeBackupDraft(null);
    enqueue(async (s) => {
      await s.delete(PREV_ORIGINALS_KEY);
    });
  }, [storeBackupDraft, enqueue]);

  const draftSave: DraftSaveStatus = !state.studyData
    ? 'saved'
    : written.data !== state.studyData
      ? 'pending'
      : written.status;

  const recovery = useMemo<RecoveryInfo | null>(
    () =>
      backup
        ? {
            title: backup.data.title.trim() || 'Untitled notes',
            updatedAt: backup.data.updatedAt,
            hasOriginals: backup.originals > 0,
          }
        : null,
    [backup],
  );

  const api = useMemo<SessionApi>(
    () => ({
      state,
      limits,
      addFiles,
      removeFile,
      removeFiles,
      fileUndo,
      undoFileRemoval,
      dismissFileUndo: closeFileUndo,
      replaceFile,
      moveFile,
      setPageCount,
      editStudy,
      newId,
      canUndo: undoSnapshot !== null,
      undoRemoval,
      dismissUndo,
      process,
      addPages,
      openExport,
      readExport,
      applyImport,
      draftSave,
      originalsSave,
      restoring,
      recovery,
      recoverPrevious,
      discardPrevious,
      cancelProcessing,
      dismissError,
      reset,
    }),
    [
      state,
      limits,
      addFiles,
      removeFile,
      removeFiles,
      fileUndo,
      undoFileRemoval,
      closeFileUndo,
      replaceFile,
      moveFile,
      setPageCount,
      editStudy,
      newId,
      undoSnapshot,
      undoRemoval,
      dismissUndo,
      process,
      addPages,
      openExport,
      readExport,
      applyImport,
      draftSave,
      originalsSave,
      restoring,
      recovery,
      recoverPrevious,
      discardPrevious,
      cancelProcessing,
      dismissError,
      reset,
    ],
  );

  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>;
}
