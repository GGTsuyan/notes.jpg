/**
 * Colours of the print-like exports (PDF, Word, the notes.jpg cover). Same values as the app
 * (`client/src/index.css`, `design-system/notes-jpg/MASTER.md`). The HTML study guide keeps its
 * own CSS variables, set to the same values, because it also has a dark mode.
 */
export const THEME = {
  ink: '#171717',
  muted: '#525252',
  subtle: '#6B6B6B',
  line: '#E8E8E5',
  lineStrong: '#D4D4D0',
  sunken: '#F4F4F2',
  paper: '#FAFAF8',
} as const;

/** The same colour the way OOXML wants it (`171717`). */
export const hex = (color: string): string => color.replace('#', '');

/** "1 topic", "3 topics". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "15 December 2026" (UTC, so the same data always gives the same file). */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

/** The line under the title in the PDF and Word files. */
export function summaryLine(data: {
  topics: unknown[];
  definitions: unknown[];
  flashcards: unknown[];
  quiz: unknown[];
  updatedAt: string;
}): string {
  return [
    plural(data.topics.length, 'topic'),
    plural(data.definitions.length, 'definition'),
    plural(data.flashcards.length, 'flashcard'),
    plural(data.quiz.length, 'question'),
    `Updated ${formatDate(data.updatedAt)}`,
  ].join(' · ');
}
