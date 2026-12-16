/**
 * Renders docs/samples/<name>.json → docs/samples/<name>.{jpg,html,pdf,docx,zip} with the real
 * generators, for manual inspection. Usage: npm run sample:html -w server [-- path/to/data.json]
 * (`sample:files` is the same script; both write every format. `.jpg` is the notes.jpg polyglot.)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseStudyData } from '@notes-jpg/shared';
import { renderDocx } from '../src/exports/docx.js';
import { renderStudyHtml } from '../src/exports/html.js';
import { buildPackageEntries } from '../src/exports/package.js';
import { renderPdf } from '../src/exports/pdf.js';
import { buildNotesJpg } from '../src/exports/polyglot.js';
import { writeZip } from '../src/exports/zip.js';

const input =
  process.argv[2] ??
  fileURLToPath(new URL('../../docs/samples/biology-notes.json', import.meta.url));
const parsed = parseStudyData(JSON.parse(readFileSync(input, 'utf8')));
if (!parsed.success) {
  console.error('Invalid StudyData:', parsed.error.issues);
  process.exit(1);
}
const data = parsed.data;
const base = input.replace(/\.json$/i, '');
const outputs: Array<[string, Buffer | string]> = [
  ['jpg', await buildNotesJpg(data)],
  ['html', renderStudyHtml(data)],
  ['pdf', await renderPdf(data)],
  ['docx', await renderDocx(data)],
  ['zip', writeZip(await buildPackageEntries(data), { date: new Date(data.updatedAt) })],
];
for (const [ext, body] of outputs) {
  writeFileSync(`${base}.${ext}`, body);
  console.info(`wrote ${base}.${ext}`);
}
