import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ZipError,
  assertSafeZipName,
  dosDateTime,
  prepareZip,
  writeZip,
  type ZipEntry,
} from '../src/exports/zip.js';
import { buildPackageEntries } from '../src/exports/package.js';
import { readZip, sample } from './export-helpers.js';

const random = (n: number) =>
  Buffer.from(Array.from({ length: n }, (_, i) => (i * 7919 + 13) % 251));

const ENTRIES: ZipEntry[] = [
  { name: 'hello.txt', data: Buffer.from('hello hello hello hello hello\n') },
  { name: 'empty.txt', data: Buffer.alloc(0) },
  { name: 'Tála ñ.txt', data: Buffer.from('Parañaque 🇵🇭\n') },
  { name: 'dir/nested/noise.bin', data: random(5000) },
];

describe('writeZip', () => {
  it('writes entries a strict reader can extract byte-for-byte', () => {
    const zip = writeZip(ENTRIES);
    const { entries, comment } = readZip(zip);
    expect(comment.length).toBe(0);
    expect(entries.map((e) => e.name)).toEqual(ENTRIES.map((e) => e.name));
    entries.forEach((e, i) => {
      expect(e.data.equals(ENTRIES[i]!.data)).toBe(true);
      expect(e.flags & 0x0800).toBe(0x0800); // UTF-8 names
    });
    expect(entries[0]!.method).toBe(8); // compressible → deflate
    expect(entries[1]!.method).toBe(0); // empty → stored
    expect(writeZip(ENTRIES, { store: true }).length).toBeGreaterThan(zip.length);
    expect(readZip(writeZip(ENTRIES, { level: 0 })).entries.every((e) => e.method === 0)).toBe(
      true,
    );
  });

  it('supports a base offset and a trailing comment (Phase 7 layout)', () => {
    const prefix = Buffer.concat([Buffer.from('%PDF-1.7 junk -- not a zip\n'), random(3000)]);
    const prepared = prepareZip(ENTRIES, { baseOffset: prefix.length });
    expect(prepared.commentOffset).toBe(prefix.length + prepared.length);
    const comment = Buffer.from(
      `xref\n0 1\n0000000000 65535 f \ntrailer\n<< >>\nstartxref\n${prepared.commentOffset}\n%%EOF\n`,
    );
    const file = Buffer.concat([prefix, prepared.finish(comment)]);
    const { entries, comment: got } = readZip(file);
    expect(got.equals(comment)).toBe(true);
    expect(entries[0]!.localOffset).toBe(prefix.length);
    entries.forEach((e, i) => expect(e.data.equals(ENTRIES[i]!.data)).toBe(true));
    // finish() is repeatable with different comments
    expect(prepared.finish().length).toBe(prepared.length);
  });

  it('enforces names and limits', () => {
    for (const bad of ['', '/abs', 'a/../b', '..', 'a\\b', 'C:/x', 'dir/', 'a//b', 'ctl\u0001']) {
      expect(() => assertSafeZipName(bad), bad).toThrow(ZipError);
    }
    expect(() => writeZip([ENTRIES[0]!, ENTRIES[0]!])).toThrow(/Duplicate/);
    expect(() => writeZip(ENTRIES, { comment: Buffer.alloc(0x10000) })).toThrow(/comment/);
    expect(() => writeZip(ENTRIES, { baseOffset: -1 })).toThrow(ZipError);
    expect(() => writeZip(ENTRIES, { baseOffset: 0xffffffff })).toThrow(/ZIP64/);
    expect(() => writeZip(ENTRIES, { level: 10 })).toThrow(ZipError);
  });

  it('encodes DOS timestamps in UTC', () => {
    const d = new Date(Date.UTC(2026, 11, 15, 13, 45, 31));
    expect(dosDateTime(d)).toEqual({
      time: (13 << 11) | (45 << 5) | 15,
      date: (46 << 9) | (12 << 5) | 15,
    });
    // 23:30 UTC is already the next day in Manila — the stamp must still say the 15th.
    expect(dosDateTime(new Date('2026-12-15T23:30:00Z'))).toEqual({
      time: (23 << 11) | (30 << 5),
      date: (46 << 9) | (12 << 5) | 15,
    });
    expect(dosDateTime(new Date(Date.UTC(1970, 0, 1)))).toEqual({ time: 0, date: 33 });
  });

  it('writes the same bytes whatever the machine time zone is', () => {
    // A child process per zone: TZ is read once at startup, so it can't be toggled in-process.
    const zipUrl = new URL('../src/exports/zip.ts', import.meta.url).href;
    const script = `
      const { writeZip } = await import(${JSON.stringify(zipUrl)});
      const zip = writeZip([{ name: 'a.txt', data: Buffer.from('hello') }], {
        date: new Date('2026-12-15T23:30:00Z'),
      });
      process.stdout.write(zip.toString('hex'));
    `;
    const hex = (tz: string) => {
      const r = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          encoding: 'utf8',
          env: { ...process.env, TZ: tz },
          timeout: 60_000,
          windowsHide: true,
        },
      );
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      return r.stdout;
    };
    const utc = hex('UTC');
    expect(utc.length).toBeGreaterThan(0);
    expect(hex('Asia/Manila')).toBe(utc);
    expect(hex('America/Los_Angeles')).toBe(utc);
    expect(utc).toBe(
      writeZip([{ name: 'a.txt', data: Buffer.from('hello') }], {
        date: new Date('2026-12-15T23:30:00Z'),
      }).toString('hex'),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Interop with real extractors on this machine (Windows). Each check is skipped, with a note,
// when the tool is missing — never faked.

const isWindows = process.platform === 'win32';
const work = mkdtempSync(path.join(tmpdir(), 'njz-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function run(cmd: string, args: string[], cwd = work) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 60_000, windowsHide: true });
}

const python = (() => {
  for (const cmd of ['python', 'py'])
    if (run(cmd, ['-I', '-c', 'print(1)']).stdout?.trim() === '1') return cmd;
  return null;
})();
const TAR = 'C:\\Windows\\System32\\tar.exe';
const hasTar = isWindows && existsSync(TAR);

function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory()
      ? listFiles(p, base)
      : [path.relative(base, p).split(path.sep).join('/')];
  });
}

function expectExtracted(dir: string, entries: readonly ZipEntry[]) {
  expect(listFiles(dir).sort()).toEqual(entries.map((e) => e.name).sort());
  for (const e of entries)
    expect(readFileSync(path.join(dir, e.name)).equals(e.data), e.name).toBe(true);
}

/** The package itself + the same archive behind a 4 KB prefix with an xref-like comment. */
async function cases(): Promise<Array<{ label: string; file: string; entries: ZipEntry[] }>> {
  const pkg = await buildPackageEntries(sample(), [
    { kind: 'jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) },
  ]);
  const entries = [...pkg, ...ENTRIES];
  const plain = path.join(work, 'plain.zip');
  writeFileSync(plain, writeZip(entries));
  const prefix = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe]), random(4096)]);
  const prepared = prepareZip(entries, { baseOffset: prefix.length });
  const comment = Buffer.from(
    `\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n${prepared.commentOffset}\n%%EOF\n`,
  );
  const prefixed = path.join(work, 'prefixed.zip');
  writeFileSync(prefixed, Buffer.concat([prefix, prepared.finish(comment)]));
  return [
    { label: 'plain', file: plain, entries },
    { label: 'prefixed', file: prefixed, entries },
  ];
}

describe('ZIP interop (real tools)', () => {
  it.skipIf(!python)(
    'Python zipfile extracts identical bytes (testzip clean)',
    async () => {
      for (const c of await cases()) {
        const out = path.join(work, `py-${c.label}`);
        const r = run(python!, [
          '-I',
          '-c',
          'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nz.extractall(sys.argv[2])\nprint(len(z.namelist()))',
          c.file,
          out,
        ]);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stdout.trim()).toBe(String(c.entries.length));
        expectExtracted(out, c.entries);
      }
    },
    60_000,
  );

  it.skipIf(!isWindows)(
    '.NET ZipFile extracts identical bytes',
    async () => {
      for (const c of await cases()) {
        const out = path.join(work, `net-${c.label}`);
        const ps = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${c.file}', '${out}'); 'ok'`;
        const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
        expect(r.status, r.stderr).toBe(0);
        expectExtracted(out, c.entries);
      }
    },
    60_000,
  );

  it.skipIf(!hasTar)(
    'Windows tar.exe (libarchive) extracts identical bytes',
    async () => {
      for (const c of await cases()) {
        const out = path.join(work, `tar-${c.label}`);
        run('cmd.exe', ['/c', 'mkdir', out]);
        const r = run(TAR, ['-xf', c.file, '-C', out]);
        expect(r.status, r.stderr).toBe(0);
        expectExtracted(out, c.entries);
      }
    },
    60_000,
  );

  it.skipIf(!isWindows)(
    'Explorer (Shell.Application zipfldr) lists every entry',
    async () => {
      for (const c of await cases()) {
        // Shell needs a .zip extension; list recursively through folder items.
        const ps = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $s=New-Object -ComObject Shell.Application; $ns=$s.NameSpace('${c.file}'); if(-not $ns){throw 'no namespace'}
function Walk($f,$p){ foreach($i in $f.Items()){ if($i.IsFolder){ Walk $i.GetFolder ($p+$i.Name+'/') } else { $p+$i.Name } } }
Walk $ns ''`;
        const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps]);
        expect(r.status, r.stderr).toBe(0);
        const names = r.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .sort();
        // Explorer may hide known extensions; compare with and without them.
        const expected = c.entries.map((e) => e.name).sort();
        const strip = (n: string) => n.replace(/\.[^./]+$/, '');
        expect(names.length).toBe(expected.length);
        expect(names.map(strip).sort()).toEqual(expected.map(strip).sort());
      }
    },
    60_000,
  );
});
