/**
 * Verifies a notes.jpg file (all four layers, every invariant) and prints a JSON report.
 * Usage: tsx --conditions=source scripts/verify-notes-jpg.ts <file>   (exit 1 on failure)
 */
import { readFileSync } from 'node:fs';
import { verifyNotesJpg } from '../src/exports/polyglot.js';

const file = process.argv[2];
if (!file) {
  console.error('usage: verify-notes-jpg.ts <file>');
  process.exit(2);
}
try {
  const report = await verifyNotesJpg(readFileSync(file));
  const { data, ...html } = report.html;
  console.log(
    JSON.stringify({ ok: true, ...report, html: { ...html, title: data.title } }, null, 2),
  );
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: (err as Error).message }));
  process.exit(1);
}
