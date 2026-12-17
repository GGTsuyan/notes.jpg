import { LIMITS, mathToPlainText, type StudyData } from '@notes-jpg/shared';

/**
 * CSV exports (RFC 4180): CRLF line endings, every field quoted when it contains `,` `"` CR or
 * LF (quotes doubled), UTF-8 with a BOM so Excel detects the encoding. Formula injection guard
 * (OWASP): a cell starting with `=` `+` `-` `@` TAB or CR gets a leading `'` so spreadsheets show
 * it as text instead of evaluating it. Math (`$…$`, D94) is written as readable Unicode (½, x², √)
 * so flashcard apps and spreadsheets show it without a LaTeX renderer.
 */

export const CSV_BOM = '\uFEFF';

/** Neutralises spreadsheet formulas (see module doc). */
export function guardFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** One RFC 4180 field: guarded, then quoted if needed. */
export function csvField(value: string): string {
  const v = guardFormula(value);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Full CSV document (BOM + header + rows, CRLF-terminated). */
export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  const lines = [header, ...rows].map((r) => r.map((v) => csvField(mathToPlainText(v))).join(','));
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

function topicTitles(data: StudyData): (id?: string) => string {
  const map = new Map(data.topics.map((t) => [t.id, t.title]));
  return (id) => (id ? (map.get(id) ?? '') : '');
}

/** `flashcards.csv`: front,back,topic */
export function flashcardsCsv(data: StudyData): string {
  const topic = topicTitles(data);
  return toCsv(
    ['front', 'back', 'topic'],
    data.flashcards.map((f) => [f.front, f.back, topic(f.topicId)]),
  );
}

const CHOICE_COLUMNS = Array.from(
  { length: LIMITS.maxChoices },
  (_, i) => `choice_${String.fromCharCode(97 + i)}`,
);

/** `quiz.csv`: question,choice_a..choice_f,answer (letter),explanation,topic */
export function quizCsv(data: StudyData): string {
  const topic = topicTitles(data);
  return toCsv(
    ['question', ...CHOICE_COLUMNS, 'answer', 'explanation', 'topic'],
    data.quiz.map((q) => [
      q.question,
      ...CHOICE_COLUMNS.map((_, i) => q.choices[i] ?? ''),
      String.fromCharCode(65 + q.answerIndex),
      q.explanation,
      topic(q.topicId),
    ]),
  );
}
