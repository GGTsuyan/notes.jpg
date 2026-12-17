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
  importStudyFile,
  processNotes,
} from '../lib/api';
import { createId, detectKind, type UploadItem } from '../lib/files';
import { prepareUploads, warmUploadCopies } from '../lib/shrink';
import type { AcceptedFile, UploadLimits } from '../lib/validation';
import type { StudyData } from '@notes-jpg/shared';
import type { SessionState } from './reducer';
import { REMOVAL_EDITS, type StudyEdit } from './studyEdits';
import { SessionContext, type OpenOutcome, type SessionApi } from './context';
import { loadDraft, loadOrigin, saveDraft, saveOrigin } from './draft';
import { initialSessionState, sessionReducer, type ProcessingError } from './reducer';

export interface SessionProviderProps {
  children: ReactNode;
  /** Test hook: start with this state instead of an empty session + localStorage draft. */
  initialState?: Partial<SessionState>;
  /** Fetch upload limits from `/api/config` (default true). Tests can turn this off. */
  loadConfig?: boolean;
  fetchImpl?: typeof fetch;
  /** Delay before an edited draft is written to localStorage (default 400 ms). */
  draftDebounceMs?: number;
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

export function SessionProvider({
  children,
  initialState,
  loadConfig = true,
  fetchImpl,
  draftDebounceMs = DEFAULT_DRAFT_DEBOUNCE_MS,
}: SessionProviderProps) {
  const [state, dispatch] = useReducer(sessionReducer, undefined, () => {
    const draft = initialState ? null : loadDraft();
    return {
      ...initialSessionState,
      studyData: draft,
      origin: draft ? loadOrigin() : null,
      ...initialState,
    };
  });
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
  useEffect(() => {
    saveOrigin(state.origin);
  }, [state.origin]);

  const revokeAll = useCallback(() => {
    for (const f of filesRef.current) URL.revokeObjectURL(f.url);
    for (const f of keptRef.current) URL.revokeObjectURL(f.url);
  }, []);

  useEffect(() => {
    if (!loadConfig) return;
    const controller = new AbortController();
    void fetchClientConfig(fetchImpl ?? fetch, controller.signal).then((config) => {
      if (config && !controller.signal.aborted) setLimits(config.limits);
    });
    return () => controller.abort();
  }, [loadConfig, fetchImpl]);

  // Persist the StudyData draft (files can't be stored; see DECISIONS D23/D39). Edits are
  // debounced; a pending write is flushed when the page is hidden/unloaded or the provider unmounts.
  const pendingDraftRef = useRef<{ data: StudyData | null } | null>(null);
  const studyDataRef = useRef(state.studyData);
  useEffect(() => {
    studyDataRef.current = state.studyData;
    if (state.studyData === null) {
      pendingDraftRef.current = null;
      saveDraft(null);
      return;
    }
    pendingDraftRef.current = { data: state.studyData };
    const timer = setTimeout(() => {
      if (pendingDraftRef.current) saveDraft(pendingDraftRef.current.data);
      pendingDraftRef.current = null;
    }, draftDebounceMs);
    return () => clearTimeout(timer);
  }, [state.studyData, draftDebounceMs]);

  useEffect(() => {
    const flush = () => {
      if (pendingDraftRef.current) saveDraft(pendingDraftRef.current.data);
      pendingDraftRef.current = null;
    };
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

  // Undo for removals: a snapshot taken right before the removal, dropped on the next edit.
  const [undoSnapshot, setUndoState] = useState<StudyData | null>(null);
  const undoRef = useRef<StudyData | null>(null);
  const setUndoSnapshot = useCallback((snapshot: StudyData | null) => {
    undoRef.current = snapshot;
    setUndoState(snapshot);
  }, []);

  const addFiles = useCallback((accepted: readonly AcceptedFile[]) => {
    if (accepted.length === 0) return;
    // Object URLs are created here (not in the reducer) so StrictMode double-invocation can't leak them.
    const items: UploadItem[] = accepted.map(({ file, kind }) => ({
      id: createId(),
      file,
      kind,
      url: URL.createObjectURL(file),
    }));
    dispatch({ type: 'addFiles', items });
    // Start making the light upload copies now, so "Process notes" doesn't wait for them.
    warmUploadCopies(items.filter((i) => i.kind === 'image').map((i) => i.file));
  }, []);

  const removeFile = useCallback((id: string) => {
    const item = filesRef.current.find((f) => f.id === id);
    if (item) URL.revokeObjectURL(item.url);
    dispatch({ type: 'removeFile', id });
  }, []);

  const moveFile = useCallback((id: string, toIndex: number) => {
    dispatch({ type: 'moveFile', id, toIndex });
  }, []);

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

  const process = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      // Light copies go to the server; the full-size files stay in the session.
      dispatch({ type: 'setStatus', status: 'uploading' });
      const uploads = await prepareUploads(
        filesRef.current.map((f) => f.file),
        limitsRef.current.maxFileBytes,
      );
      if (controller.signal.aborted)
        throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
      const data = await processNotes(uploads, {
        signal: controller.signal,
        fetchImpl,
        onPhase: (phase) => dispatch({ type: 'setStatus', status: phase }),
      });
      setUndoSnapshot(null);
      for (const f of keptRef.current) URL.revokeObjectURL(f.url);
      dispatch({ type: 'setStudyData', data });
      dispatch({ type: 'setStatus', status: 'idle' });
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ABORTED') {
        dispatch({ type: 'setStatus', status: 'idle' });
        return false;
      }
      const error: ProcessingError =
        err instanceof ApiError
          ? { code: err.code, message: err.message, retryable: err.retryable }
          : {
              code: 'UNKNOWN',
              message: 'Something went wrong. Please try again.',
              retryable: true,
            };
      dispatch({ type: 'setStatus', status: 'error', error });
      return false;
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [fetchImpl, setUndoSnapshot]);

  /** Reads ONLY `files` with AI (one request) and merges the result into the current data. */
  const addPages = useCallback(
    async (files: readonly File[]): Promise<MergeReport | null> => {
      if (!studyDataRef.current || files.length === 0) return null;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        dispatch({ type: 'setStatus', status: 'uploading' });
        const uploads = await prepareUploads(files, limitsRef.current.maxFileBytes);
        if (controller.signal.aborted) {
          throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
        }
        const incoming = await processNotes(uploads, {
          signal: controller.signal,
          fetchImpl,
          onPhase: (phase) => dispatch({ type: 'setStatus', status: phase }),
        });
        const current = studyDataRef.current;
        if (!current) return null;
        const { data, report } = mergeStudyData(current, incoming, new Date().toISOString());
        setUndoSnapshot(null);
        dispatch({ type: 'pagesAdded', data, items: toItems(files) });
        return report;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ABORTED') {
          dispatch({ type: 'setStatus', status: 'idle' });
          return null;
        }
        const error: ProcessingError =
          err instanceof ApiError
            ? { code: err.code, message: err.message, retryable: err.retryable }
            : {
                code: 'UNKNOWN',
                message: 'Something went wrong. Please try again.',
                retryable: true,
              };
        dispatch({ type: 'setStatus', status: 'error', error });
        return null;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [fetchImpl, setUndoSnapshot],
  );

  /** Opens an export (notes.jpg, .html, .zip, .json) via /api/import — no AI involved. */
  const openExport = useCallback(
    async (file: File): Promise<OpenOutcome> => {
      const result = await importStudyFile(file, { fetchImpl });
      abortRef.current?.abort();
      revokeAll();
      setUndoSnapshot(null);
      const items = toItems(result.originals);
      dispatch({
        type: 'openImported',
        data: result.data,
        origin: { filename: file.name, titleSlug: slugify(result.data.title) },
        items,
      });
      return {
        source: result.source,
        originals: items.length,
        originalsOmitted: result.originalsOmitted,
        ...(result.notice ? { notice: result.notice } : {}),
      };
    },
    [fetchImpl, setUndoSnapshot, revokeAll],
  );

  const cancelProcessing = useCallback(() => abortRef.current?.abort(), []);
  const dismissError = useCallback(() => dispatch({ type: 'setStatus', status: 'idle' }), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    revokeAll();
    setUndoSnapshot(null);
    dispatch({ type: 'reset' });
  }, [setUndoSnapshot, revokeAll]);

  const api = useMemo<SessionApi>(
    () => ({
      state,
      limits,
      addFiles,
      removeFile,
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
      cancelProcessing,
      dismissError,
      reset,
    }),
    [
      state,
      limits,
      addFiles,
      removeFile,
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
      cancelProcessing,
      dismissError,
      reset,
    ],
  );

  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>;
}
