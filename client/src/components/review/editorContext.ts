import { createContext, useContext } from 'react';
import type { StudyEdit } from '../../state/studyEdits';

export interface EditorApi {
  edit: (edit: StudyEdit) => void;
  newId: (prefix: string) => string;
  /** Polite screen-reader announcement (moves, additions). */
  announce: (message: string) => void;
  /** Focus a field by DOM id after the next render (e.g. the first field of a new item). */
  focusField: (fieldId: string) => void;
  /** Show "can't be empty" on every empty required field, touched or not. */
  revealIssues: boolean;
  /** The field id most recently asked to be focused (cards use it to open themselves). */
  focusTarget: string | null;
}

const noop = () => {};

export const EditorContext = createContext<EditorApi>({
  edit: noop,
  newId: (prefix) => prefix,
  announce: noop,
  focusField: noop,
  revealIssues: false,
  focusTarget: null,
});

export function useEditor(): EditorApi {
  return useContext(EditorContext);
}
