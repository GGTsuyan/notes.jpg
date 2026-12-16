import type { ImportSource, MergeReport } from '@notes-jpg/shared';
import { createContext, useContext } from 'react';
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
  cancelProcessing: () => void;
  dismissError: () => void;
  /** Clears files, status and the saved draft. */
  reset: () => void;
}

export const SessionContext = createContext<SessionApi | null>(null);

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
