/**
 * Profiles the export pipeline on the max-size document (every collection at its schema limit).
 * Usage: npm run bench:export -w server   (prints a timing table; no files written)
 */
import { maxed, sample } from '../test/export-helpers.js';
import { renderCoverJpeg } from '../src/exports/cover.js';
import { renderDocx } from '../src/exports/docx.js';
import { renderStudyHtml } from '../src/exports/html.js';
import { buildPackageEntries } from '../src/exports/package.js';
import { renderPdf } from '../src/exports/pdf.js';
import { splitPdf } from '../src/exports/pdf-split.js';
import { assembleNotesJpg, verifyNotesJpg } from '../src/exports/polyglot.js';
import { WorkerPool } from '../src/exports/runner.js';
import { writeZip } from '../src/exports/zip.js';

async function time<T>(label: string, fn: () => Promise<T> | T): Promise<T> {
  const t0 = performance.now();
  const out = await fn();
  console.log(`${label.padEnd(34)} ${(performance.now() - t0).toFixed(0).padStart(7)} ms`);
  return out;
}

for (const [name, data] of [
  ['sample', sample()],
  ['maxed', maxed()],
] as const) {
  console.log(`\n== ${name}`);
  await time('html', () => renderStudyHtml(data));
  const pdf = await time('pdf (compressed)', () => renderPdf(data));
  await time('pdf (hexInfo, for the polyglot)', () => renderPdf(data, { hexInfo: true }));
  await time('splitPdf', () => splitPdf(pdf));
  await time('docx', () => renderDocx(data));
  await time('cover jpeg', () => renderCoverJpeg(data, { quality: 86 }));
  const entries = await time('package entries (pdf+docx+…)', () => buildPackageEntries(data));
  await time('writeZip', () => writeZip(entries, { date: new Date(data.updatedAt) }));
  const result = await time('assembleNotesJpg (total)', () => assembleNotesJpg(data));
  await time('verifyNotesJpg', () => verifyNotesJpg(result.file));
  console.log(`bytes ${result.file.length}`, result.stats);
}

// The production path: a worker thread (first job includes starting the worker).
const pool = new WorkerPool({ size: 1, timeoutMs: 120_000 });
console.log('\n== worker thread (production path)');
await time('sample jpg (cold worker)', () => pool.run({ format: 'jpg', data: sample() }));
await time('maxed jpg (warm worker)', () => pool.run({ format: 'jpg', data: maxed() }));
await time('maxed zip (warm worker)', () => pool.run({ format: 'zip', data: maxed() }));
await pool.close();
