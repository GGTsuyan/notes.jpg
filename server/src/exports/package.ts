import type { StudyData } from '@notes-jpg/shared';
import { flashcardsCsv, quizCsv } from './csv.js';
import { renderDocx } from './docx.js';
import { renderStudyHtml } from './html.js';
import { renderStudyJson } from './json.js';
import { renderPdf } from './pdf.js';
import type { ZipEntry } from './zip.js';

/** An uploaded original, already checked by magic bytes (`detectFileKind`). */
export interface OriginalFile {
  kind: 'jpeg' | 'png' | 'pdf';
  data: Buffer;
}

const EXT = { jpeg: 'jpg', png: 'png', pdf: 'pdf' } as const;

/** File names inside the package (and the polyglot's ZIP layer). */
export const PACKAGE_FILES = {
  html: 'study-guide.html',
  pdf: 'reviewer.pdf',
  docx: 'notes.docx',
  json: 'study-data.json',
  flashcards: 'flashcards.csv',
  quiz: 'quiz.csv',
  readme: 'README.txt',
} as const;

export function readmeText(data: StudyData, originals: number): string {
  const lines = [
    `${data.title}`,
    `Made with notes.jpg`,
    '',
    'What is in this package:',
    '',
    `  ${PACKAGE_FILES.html}   Interactive study guide (summary, flashcards, quiz, mind map).`,
    '                     Open it in any web browser; it works offline.',
    `  ${PACKAGE_FILES.pdf}       Printable reviewer.`,
    `  ${PACKAGE_FILES.docx}        Editable Word document (Word, Google Docs, Pages, LibreOffice).`,
    `  ${PACKAGE_FILES.json}   The study data itself. Open it again in notes.jpg to keep editing.`,
    `  ${PACKAGE_FILES.flashcards}    Flashcards (front, back, topic) for Anki, Quizlet or a spreadsheet.`,
    `  ${PACKAGE_FILES.quiz}          Quiz questions with choices, answer letter and explanation.`,
  ];
  if (originals > 0) {
    lines.push(
      '  originals/          The pages you uploaded, unchanged (page-1, page-2, … in upload order).',
    );
  }
  lines.push(
    '',
    'Text was read from your notes automatically. Check it against the originals.',
    '',
  );
  return lines.join('\r\n');
}

/**
 * Everything that goes in the package ZIP, in order. Phase 7 passes the same list to
 * `prepareZip` with a `baseOffset`; the standalone `.zip` download uses `writeZip`.
 * `originals` are numbered `originals/page-N.<ext>` in the order given.
 */
export async function buildPackageEntries(
  data: StudyData,
  originals: readonly OriginalFile[] = [],
  /** An already rendered reviewer for `reviewer.pdf` (the polyglot reuses its PDF layer's). */
  prerendered: { pdf?: Buffer } = {},
): Promise<ZipEntry[]> {
  const [pdf, docx] = await Promise.all([prerendered.pdf ?? renderPdf(data), renderDocx(data)]);
  const utf8 = (s: string) => Buffer.from(s, 'utf8');
  return [
    { name: PACKAGE_FILES.html, data: utf8(renderStudyHtml(data)) },
    { name: PACKAGE_FILES.pdf, data: pdf },
    { name: PACKAGE_FILES.docx, data: docx },
    { name: PACKAGE_FILES.json, data: utf8(renderStudyJson(data)) },
    { name: PACKAGE_FILES.flashcards, data: utf8(flashcardsCsv(data)) },
    { name: PACKAGE_FILES.quiz, data: utf8(quizCsv(data)) },
    { name: PACKAGE_FILES.readme, data: utf8(readmeText(data, originals.length)) },
    ...originals.map((o, i) => ({ name: `originals/page-${i + 1}.${EXT[o.kind]}`, data: o.data })),
  ];
}
