import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderDocx } from '../src/exports/docx.js';
import { international, sample } from './export-helpers.js';

/** Microsoft Word registered for COM automation? (Windows only; otherwise the test is skipped.) */
function wordInstalled(): boolean {
  if (process.platform !== 'win32' || process.env.WORD_COM_TEST !== '1') return false; // opt-in: launches and kills Word
  const r = spawnSync('reg.exe', ['query', 'HKCR\\Word.Application\\CLSID'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return r.status === 0;
}

const SCRIPT = fileURLToPath(new URL('./word-open.ps1', import.meta.url));

describe.skipIf(!wordInstalled())('DOCX opens in Microsoft Word (COM)', () => {
  it('Word reads the sample and the Filipino document', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'njw-'));
    try {
      for (const [name, data] of [
        ['s.docx', sample()],
        ['i.docx', international()],
      ] as const) {
        const file = path.join(dir, name);
        writeFileSync(file, await renderDocx(data));
        const r = spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            SCRIPT,
            '-Path',
            file,
          ],
          { encoding: 'utf8', timeout: 120_000, windowsHide: true },
        );
        expect(r.status, r.stderr).toBe(0);
        const pages = Number(/PAGES=(\d+)/.exec(r.stdout)?.[1]);
        expect(pages).toBeGreaterThan(0);
        const text = r.stdout.slice(r.stdout.indexOf('TEXT=') + 5);
        expect(text).toContain(data.definitions[0]!.term);
        expect(text).toContain('Answer key');
        if (name === 'i.docx') expect(text).toContain('Ang Niño ay nasa Parañaque');
        else expect(text).toContain(data.title);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
