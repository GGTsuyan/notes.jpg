/**
 * Writes the offline study-guide files used by the Playwright tests (e2e/html-export.spec.ts):
 *   study.html            standalone export of docs/samples/biology-notes.json
 *   study-quirks.html     the same app inside a simulated notes.jpg polyglot (quirks mode)
 *   hostile.html          XSS payloads in every text field (standalone)
 *   hostile-quirks.html   the same, polyglot layout
 *   stray-quirks.html     polyglot whose trailing bytes contain "-->" followed by markup
 *   study-jpg.html        the REAL notes.jpg (buildNotesJpg) renamed to .html
 *   hostile-jpg.html      the same for the hostile data
 * Usage: tsx --conditions=source scripts/render-fixtures.ts <outDir>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStudyData, type StudyData } from '@notes-jpg/shared';
import { renderStudyHtml } from '../src/exports/html.js';
import { buildNotesJpg } from '../src/exports/polyglot.js';
import { cleanRandomBytes, simulatePolyglot } from './polyglot-sim.js';

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: render-fixtures.ts <outDir>');
  process.exit(1);
}

const samplePath = fileURLToPath(new URL('../../docs/samples/biology-notes.json', import.meta.url));
const parsed = parseStudyData(JSON.parse(readFileSync(samplePath, 'utf8')));
if (!parsed.success) throw new Error('docs/samples/biology-notes.json is not valid StudyData');
const sample: StudyData = parsed.data;

const XSS = '</script><script>window.__pwned=1</script>';
const hostile: StudyData = {
  ...sample,
  title: `${XSS} Tala <!-- --> 🧬`,
  subject: 'Kasaysayan — ñ, á, 漢字 <img src=x onerror="window.__pwned=2">',
  topics: sample.topics.map((t, i) =>
    i === 0
      ? {
          ...t,
          title: '<svg onload="window.__pwned=3">Ang selula',
          summary: 'Line\u2028separator\u2029 <!-- & <b>bold</b> -->',
          keyPoints: [XSS, '--!> <style>body{display:none}</style>'],
        }
      : t,
  ),
  flashcards: sample.flashcards.map((c, i) =>
    i === 0 ? { ...c, front: XSS, back: '<iframe srcdoc="x"></iframe> 🔬' } : c,
  ),
  quiz: sample.quiz.map((q, i) =>
    i === 0 ? { ...q, question: `${XSS} Alin?`, choices: q.choices.map((c) => `${c} <i>`) } : q,
  ),
};
if (!parseStudyData(hostile).success) throw new Error('hostile fixture is not valid StudyData');

const strayTrailer = Buffer.concat([
  cleanRandomBytes(2048),
  Buffer.from(
    '-->STRAY TEXT AFTER HTML<script>window.__pwned=7</script>' +
      '<svg onload="window.__pwned=8"></svg>' +
      '<div id="stray" style="position:fixed;inset:0;background:red;font-size:40px">STRAY</div>',
    'utf8',
  ),
  cleanRandomBytes(2048),
]);

mkdirSync(outDir, { recursive: true });
const write = (name: string, content: string | Buffer) => {
  writeFileSync(path.join(outDir, name), content);
  console.info(`wrote ${name}`);
};
write('study.html', renderStudyHtml(sample));
write('study-quirks.html', await simulatePolyglot(sample));
write('hostile.html', renderStudyHtml(hostile));
write('hostile-quirks.html', await simulatePolyglot(hostile));
write('stray-quirks.html', await simulatePolyglot(sample, { trailer: strayTrailer }));
write('study-jpg.html', await buildNotesJpg(sample));
write('hostile-jpg.html', await buildNotesJpg(hostile));
write('study-data.json', JSON.stringify(sample));
