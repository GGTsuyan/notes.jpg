import type { StudyData } from '@notes-jpg/shared';
import type { SessionOrigin } from '../lib/exportFiles';
import type { UploadItem } from '../lib/files';
import type { WaitInfo } from '../lib/line';
import { applyStudyEdit, type StudyEdit } from './studyEdits';

export type ProcessingStatus = 'idle' | 'uploading' | 'processing' | 'error';

export interface ProcessingError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface SessionState {
  /** Uploaded files in page order. */
  files: UploadItem[];
  status: ProcessingStatus;
  /** Set while the pages wait for their turn (status `uploading`). */
  wait: WaitInfo | null;
  error: ProcessingError | null;
  /** Current study data (from processing, or restored from the localStorage draft). */
  studyData: StudyData | null;
  /** Set when the session was opened from a notes.jpg / .html / .zip / .json export. */
  origin: SessionOrigin | null;
  /**
   * Original page files that belong to the study data but must NOT be (re)processed: originals
   * restored from an opened export and pages added later with "Add pages". They go into the
   * exported package next to `files`. Never sent to /api/process again.
   */
  keptOriginals: UploadItem[];
}

export type SessionAction =
  | { type: 'addFiles'; items: UploadItem[] }
  | { type: 'removeFile'; id: string }
  /** Removes several pages at once (Select mode). */
  | { type: 'removeFiles'; ids: readonly string[] }
  /**
   * Undo of a removal: puts the items back (same ids and object URLs) at the positions they
   * had. `index` is the item's position in the list BEFORE the removal.
   */
  | { type: 'restoreFiles'; entries: readonly RemovedFile[] }
  /** The page's File was re-encoded (e.g. rotated): same id and position, new File and URL. */
  | { type: 'replaceFile'; id: string; file: File; url: string }
  | { type: 'moveFile'; id: string; toIndex: number }
  | { type: 'setPageCount'; id: string; pageCount: number }
  | { type: 'setStatus'; status: ProcessingStatus; error?: ProcessingError | null }
  | { type: 'setWait'; wait: WaitInfo | null }
  | { type: 'setStudyData'; data: StudyData | null }
  /** A content edit on the StudyData draft; `at` (ISO time) becomes `updatedAt`. */
  | { type: 'editStudy'; edit: StudyEdit; at: string }
  /** Puts back a snapshot (undo of a removal). */
  | { type: 'restoreStudyData'; data: StudyData; at: string }
  /** Opened an export: its data, where it came from and its restored originals. */
  | { type: 'openImported'; data: StudyData; origin: SessionOrigin; items: UploadItem[] }
  /** "Add pages": merged data + the newly read files (kept as originals). */
  | { type: 'pagesAdded'; data: StudyData; items: UploadItem[] }
  | { type: 'reset' }
  /** Startup: a newer draft found in IndexedDB (localStorage was full). Files are untouched. */
  | { type: 'restoreDraft'; data: StudyData; origin: SessionOrigin | null }
  /** Startup / recovery: original files read back from IndexedDB. */
  | { type: 'restoreOriginals'; files: UploadItem[]; keptOriginals: UploadItem[] }
  /** "Recover your previous notes": a fresh session holding the backed-up notes. */
  | { type: 'restoreSession'; data: StudyData; origin: SessionOrigin | null };

/** A page taken out of `files`, kept so the removal can be undone. */
export interface RemovedFile {
  item: UploadItem;
  /** Its position in `files` before the removal. */
  index: number;
}

export const initialSessionState: SessionState = {
  files: [],
  status: 'idle',
  wait: null,
  error: null,
  studyData: null,
  origin: null,
  keptOriginals: [],
};

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case 'addFiles':
      return { ...state, files: [...state.files, ...action.items], status: 'idle', error: null };
    case 'removeFile':
      return { ...state, files: state.files.filter((f) => f.id !== action.id) };
    case 'removeFiles': {
      const ids = new Set(action.ids);
      const files = state.files.filter((f) => !ids.has(f.id));
      return files.length === state.files.length ? state : { ...state, files };
    }
    case 'restoreFiles': {
      const present = new Set(state.files.map((f) => f.id));
      const entries = action.entries
        .filter((e) => !present.has(e.item.id))
        .sort((a, b) => a.index - b.index);
      if (entries.length === 0) return state;
      // Inserting in ascending order of the old positions rebuilds the old order.
      const files = [...state.files];
      for (const { item, index } of entries) {
        files.splice(Math.max(0, Math.min(files.length, index)), 0, item);
      }
      return { ...state, files };
    }
    case 'replaceFile': {
      let found = false;
      const files = state.files.map((f) => {
        if (f.id !== action.id) return f;
        found = true;
        return { ...f, file: action.file, url: action.url };
      });
      return found ? { ...state, files } : state;
    }
    case 'moveFile': {
      const from = state.files.findIndex((f) => f.id === action.id);
      const to = Math.max(0, Math.min(state.files.length - 1, action.toIndex));
      if (from < 0 || from === to) return state;
      const files = [...state.files];
      const [item] = files.splice(from, 1);
      files.splice(to, 0, item!);
      return { ...state, files };
    }
    case 'setPageCount':
      return {
        ...state,
        files: state.files.map((f) =>
          f.id === action.id ? { ...f, pageCount: action.pageCount } : f,
        ),
      };
    case 'setStatus':
      return { ...state, status: action.status, wait: null, error: action.error ?? null };
    case 'setWait':
      // A late answer must not bring the waiting screen back.
      return state.status === 'uploading' ? { ...state, wait: action.wait } : state;
    case 'setStudyData':
      // Fresh data from processing starts a new session: it no longer comes from an opened file.
      return { ...state, studyData: action.data, origin: null, keptOriginals: [] };
    case 'openImported':
      return {
        ...initialSessionState,
        studyData: action.data,
        origin: action.origin,
        keptOriginals: action.items,
      };
    case 'pagesAdded':
      return {
        ...state,
        studyData: action.data,
        keptOriginals: [...state.keptOriginals, ...action.items],
        status: 'idle',
        error: null,
      };
    case 'editStudy': {
      if (!state.studyData) return state;
      const studyData = applyStudyEdit(state.studyData, action.edit, action.at);
      return studyData === state.studyData ? state : { ...state, studyData };
    }
    case 'restoreStudyData':
      return { ...state, studyData: { ...action.data, updatedAt: action.at } };
    case 'reset':
      return { ...initialSessionState };
    case 'restoreDraft':
      return { ...state, studyData: action.data, origin: action.origin };
    case 'restoreOriginals':
      return { ...state, files: action.files, keptOriginals: action.keptOriginals };
    case 'restoreSession':
      return { ...initialSessionState, studyData: action.data, origin: action.origin };
  }
}
