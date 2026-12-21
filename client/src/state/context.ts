import type { ImportSource, MergeReport } from '@notes-jpg/shared';
import { createContext, useContext } from 'react';
import type { ImportedFile } from '../lib/api';
import type { UploadLimits, AcceptedFile } from '../lib/validation';
import type { SessionState } from './reducer';
import type { StudyEdit } from './studyEdits';

/** Result of opening an export. */
export interface OpenOutcome {
  source: ImportSource;
  /** Original page files restored into the session. */
  originals: number;
  originalsOmitted: number;
  notice?: string;
}

/** What `readExport` read from an export, before it replaces anything. */
export type ImportResult = ImportedFile;

/**
 * `saved`: the latest draft is stored (localStorage, or IndexedDB when localStorage was full).
 * `pending`: an edit is waiting for the debounced write. `failed`: it couldn't be stored anywhere,
 * it lasts until the tab closes.
 */
export type DraftSaveStatus = 'saved' | 'pending' | 'failed';

/**
 * `saved`: the original files are stored in IndexedDB (or there are none). `unavailable`: this
 * browser can't store them (no IndexedDB, private mode, blocked): they last until a reload.
 * `failed`: the last write failed (e.g. storage full).
 */
export type OriginalsSaveStatus = 'saved' | 'unavailable' | 'failed';

/** The previous notes kept in the recovery slot. */
export interface RecoveryInfo {
  title: string;
  /** `updatedAt` of the kept notes (ISO). */
  updatedAt: string;
  /** Whether their original files were kept too. */
  hasOriginals: boolean;
}

export interface SessionApi {
  state: SessionState;
  limits: UploadLimits;
  addFiles: (accepted: readonly AcceptedFile[]) => void;
  removeFile: (id: string) => void;
  moveFile: (id: string, toIndex: number) => void;
  setPageCount: (id: string, pageCount: number) => void;
  /** Applies a content edit to the StudyData draft (persisted, debounced). */
  editStudy: (edit: StudyEdit) => void;
  /** New id for an added item, unique and matching IdSchema, e.g. `fc-1a2b3c4d-7`. */
  newId: (prefix: string) => string;
  /** True right after a removal, until the next edit / undo / dismissal. */
  canUndo: boolean;
  undoRemoval: () => void;
  dismissUndo: () => void;
  /** Sends the files to `/api/process`. Resolves true when StudyData was received. */
  process: () => Promise<boolean>;
  /**
   * "Add pages": sends ONLY these new files to `/api/process` (one AI request) and merges the
   * result into the current study data. Resolves with what was added/skipped/trimmed, or null
   * on error/cancel (the error is in `state.error`).
   */
  addPages: (files: readonly File[]) => Promise<MergeReport | null>;
  /** Opens a notes.jpg / .html / .zip / .json export (no AI). Rejects with ApiError. */
  openExport: (file: File) => Promise<OpenOutcome>;
  /** Reads an export via `/api/import` WITHOUT changing the session. Rejects with ApiError. */
  readExport: (file: File) => Promise<ImportResult>;
  /** Replaces the session with a read export (the current draft goes to the recovery slot). */
  applyImport: (result: ImportResult, filename: string) => OpenOutcome;
  /** Where the draft is stored right now. */
  draftSave: DraftSaveStatus;
  /** Whether the original files survive a reload. */
  originalsSave: OriginalsSaveStatus;
  /**
   * True only while the saved session (IndexedDB draft / original files) is still being read at
   * startup. Pages that need notes or files wait instead of redirecting home.
   */
  restoring: boolean;
  /** The previous notes that can be brought back, or null. */
  recovery: RecoveryInfo | null;
  /** Swaps the previous notes back in; the current draft takes their place in the slot. */
  recoverPrevious: () => void;
  /** Deletes the previous notes for good (ask the user first). */
  discardPrevious: () => void;
  cancelProcessing: () => void;
  dismissError: () => void;
  /** Clears files, status and the saved draft (the draft is kept in the recovery slot). */
  reset: () => void;
}

export const SessionContext = createContext<SessionApi | null>(null);

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
