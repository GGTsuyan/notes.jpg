import zlib from 'node:zlib';
import { ImportResponseSchema, StudyDataSchema, type StudyData } from '@notes-jpg/shared';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { renderStudyHtml } from '../src/exports/html.js';
import { renderStudyJson } from '../src/exports/json.js';
import { buildPackageEntries } from '../src/exports/package.js';
import { renderPdf } from '../src/exports/pdf.js';
import { buildNotesJpg } from '../src/exports/polyglot.js';
import { writeZip, type ZipEntry } from '../src/exports/zip.js';
import { DEFAULT_IMPORT_LIMITS, importStudyFile, isNotesJpgExport } from '../src/import/extract.js';
import { DailyQuota } from '../src/quota.js';
import { sample } from './export-helpers.js';
import { makeJpeg, makePdf, makePng } from './fixtures.js';
import { aiAnswer, FakeProvider, silentLogger, testConfig } from './helpers.js';

const HOSTILE =
  '</script><script>window.__pwned=1</script><!-- --> --!> <img src=x onerror=alert(1)>';

function hostile(): StudyData {
  const d = sample();
  d.title = `Biology ${HOSTILE}`;
  d.flashcards[0]!.front = `<b>${HOSTILE}</b>`;
  return d;
}

let data: StudyData;
let jpegOriginal: Buffer;
let pngOriginal: Buffer;
let notesJpg: Buffer;
let packageZip: Buffer;

beforeAll(async () => {
  data = hostile();
  jpegOriginal = await makeJpeg(400, 300);
  pngOriginal = await makePng(120, 160);
  notesJpg = await buildNotesJpg(data, [
    { kind: 'jpeg', data: jpegOriginal },
    { kind: 'png', data: pngOriginal },
  ]);
  packageZip = writeZip(
    await buildPackageEntries(data, [
      { kind: 'jpeg', data: jpegOriginal },
      { kind: 'png', data: pngOriginal },
    ]),
    { date: new Date(data.updatedAt) },
  );
}, 120_000);

/** App with a counting fake provider and an injected quota: both must stay untouched by import. */
function setup(env: Record<string, string> = {}) {
  const provider = new FakeProvider((input) => aiAnswer(input.pages.length));
  const quota = new DailyQuota(5);
  const app = createApp({
    config: testConfig(env),
    logger: silentLogger,
    aiProvider: provider,
    quota,
  });
  return { app, provider, quota };
}

const post = (app: ReturnType<typeof setup>['app'], body: Buffer, name: string) =>
  request(app).post('/api/import').attach('file', body, name);

/** Replaces every occurrence of `from` with the same-length `to`. */
function patch(buf: Buffer, from: string, to: string): Buffer {
  expect(from.length).toBe(to.length);
  const out = Buffer.from(buf);
  const needle = Buffer.from(from, 'latin1');
  let at = out.indexOf(needle);
  expect(at).toBeGreaterThanOrEqual(0);
  while (at >= 0) {
    out.write(to, at, 'latin1');
    at = out.indexOf(needle, at + 1);
  }
  return out;
}

describe('importStudyFile — every kind of export, detected by content', () => {
  it('recognises the polyglot signature only on notes.jpg files', async () => {
    expect(isNotesJpgExport(notesJpg)).toBe(true);
    expect(isNotesJpgExport(jpegOriginal)).toBe(false);
    expect(isNotesJpgExport(Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 10]))).toBe(false);
  });

  it('notes.jpg → identical data + originals byte-equal, in page order', () => {
    const result = importStudyFile(notesJpg);
    expect(result.source).toBe('notes-jpg');
    expect(result.data).toEqual(StudyDataSchema.parse(data));
    expect(result.originals.map((o) => [o.name, o.type])).toEqual([
      ['page-1.jpg', 'image/jpeg'],
      ['page-2.png', 'image/png'],
    ]);
    expect(result.originals[0]!.data.equals(jpegOriginal)).toBe(true);
    expect(result.originals[1]!.data.equals(pngOriginal)).toBe(true);
    expect(result.originalsOmitted).toBe(0);
    expect(result.notice).toBeUndefined();
    // Script-like text is returned as plain data, exactly as written.
    expect(result.data.title).toBe(`Biology ${HOSTILE}`);
    expect(result.data.flashcards[0]!.front).toBe(`<b>${HOSTILE}</b>`);
  });

  it('package .zip → data + originals; also when re-zipped inside one folder', async () => {
    const zip = importStudyFile(packageZip);
    expect(zip.source).toBe('zip');
    expect(zip.data).toEqual(StudyDataSchema.parse(data));
    expect(zip.originals.map((o) => o.name)).toEqual(['page-1.jpg', 'page-2.png']);
    expect(zip.originals[1]!.data.equals(pngOriginal)).toBe(true);

    const entries = await buildPackageEntries(data, [{ kind: 'jpeg', data: jpegOriginal }]);
    const nested = writeZip(entries.map((e) => ({ ...e, name: `biology-notes/${e.name}` })));
    const result = importStudyFile(nested);
    expect(result.data.title).toBe(data.title);
    expect(result.originals).toHaveLength(1);
  });

  it('standalone .html and study-data.json (with BOM / whitespace)', () => {
    const html = importStudyFile(Buffer.from(renderStudyHtml(data), 'utf8'));
    expect(html.source).toBe('html');
    expect(html.data).toEqual(StudyDataSchema.parse(data));
    expect(html.originals).toEqual([]);

    const json = importStudyFile(Buffer.from(`\uFEFF\n  ${renderStudyJson(data)}`, 'utf8'));
    expect(json.source).toBe('json');
    expect(json.data).toEqual(StudyDataSchema.parse(data));
  });

  it('a truncated notes.jpg still opens from its HTML layer (originals lost, with a notice)', () => {
    const htmlEnd = notesJpg.indexOf(Buffer.from('</html>\n<!--')) + 12;
    const cut = notesJpg.subarray(0, htmlEnd + 500);
    const result = importStudyFile(cut);
    expect(result.data.title).toBe(data.title);
    expect(result.originals).toEqual([]);
    expect(result.notice).toMatch(/original page images couldn’t be restored/);
  });
});

describe('POST /api/import', () => {
  it('opens notes.jpg under any name (.jpg, .html, .pdf, .zip, no extension) with zero AI and zero quota', async () => {
    const { app, provider, quota } = setup();
    const before = quota.remaining();
    for (const name of [
      'biology-notes.jpg',
      'renamed.html',
      'renamed.pdf',
      'renamed.zip',
      'noext',
    ]) {
      const res = await post(app, notesJpg, name);
      expect(res.status, name).toBe(200);
      const body = ImportResponseSchema.parse(res.body);
      expect(body.source).toBe('notes-jpg');
      expect(StudyDataSchema.parse(body.data)).toEqual(StudyDataSchema.parse(data));
      expect(body.originals.map((o) => o.name)).toEqual(['page-1.jpg', 'page-2.png']);
      expect(Buffer.from(body.originals[0]!.data, 'base64').equals(jpegOriginal)).toBe(true);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    for (const [body, name, source] of [
      [packageZip, 'biology-notes.zip', 'zip'],
      [Buffer.from(renderStudyHtml(data)), 'study-guide.html', 'html'],
      [Buffer.from(renderStudyJson(data)), 'study-data.json', 'json'],
    ] as const) {
      const res = await post(app, body, name);
      expect(res.status, name).toBe(200);
      expect(res.body.source).toBe(source);
    }
    expect(provider.calls).toHaveLength(0);
    expect(quota.remaining()).toBe(before);
  });

  it('a normal photo, PNG, PDF or random file → 415 "isn’t a notes.jpg export"', async () => {
    const { app, provider, quota } = setup();
    const photo = await post(app, jpegOriginal, 'IMG_0001.jpg');
    expect(photo.status).toBe(415);
    expect(photo.body.error.code).toBe('NOT_AN_EXPORT');
    expect(photo.body.error.message).toMatch(/isn’t a notes\.jpg export/);
    expect(photo.body.error.message).toMatch(/chat app/);
    for (const [body, name] of [
      [pngOriginal, 'scan.png'],
      [await makePdf(1), 'scan.pdf'],
      [await renderPdf(data), 'reviewer.pdf'],
      [Buffer.from('just some text'), 'notes.txt'],
      [Buffer.from('<!DOCTYPE html><html><body>hello</body></html>'), 'page.html'],
      [writeZip([{ name: 'a.txt', data: Buffer.from('x') }]), 'other.zip'],
    ] as const) {
      const res = await post(app, body, name);
      expect(res.status, name).toBe(415);
      expect(res.body.error.code).toBe('NOT_AN_EXPORT');
    }
    expect(provider.calls).toHaveLength(0);
    expect(quota.remaining()).toBe(5);
  });

  it('a newer export version → 422 with a clear message (json, html meta, notes.jpg)', async () => {
    const { app } = setup();
    const v2 = renderStudyJson(data).replace('"schemaVersion": 1', '"schemaVersion": 2');
    expect(v2).not.toBe(renderStudyJson(data));
    const json = await post(app, Buffer.from(v2), 'study-data.json');
    expect(json.status).toBe(422);
    expect(json.body.error.code).toBe('UNSUPPORTED_EXPORT_VERSION');
    expect(json.body.error.message).toMatch(/made with a newer version of notes\.jpg \(format 2\)/);

    const html = renderStudyHtml(data).replace(
      '<meta name="notesjpg-schema" content="1">',
      '<meta name="notesjpg-schema" content="7">',
    );
    const resHtml = await post(app, Buffer.from(html), 'guide.html');
    expect(resHtml.status).toBe(422);
    expect(resHtml.body.error.message).toMatch(/format 7/);

    const jpg = patch(notesJpg, '"schemaVersion":1', '"schemaVersion":3');
    const resJpg = await post(app, jpg, 'notes.jpg');
    expect(resJpg.status).toBe(422);
    expect(resJpg.body.error.code).toBe('UNSUPPORTED_EXPORT_VERSION');

    const v0 = renderStudyJson(data).replace('"schemaVersion": 1', '"schemaVersion": 0');
    const res0 = await post(app, Buffer.from(v0), 'old.json');
    expect(res0.status).toBe(422);
    expect(res0.body.error.code).toBe('INVALID_EXPORT');
  });

  it('invalid or tampered study data → 422 INVALID_EXPORT with issue details', async () => {
    const { app } = setup();
    const bad = JSON.parse(renderStudyJson(data)) as Record<string, unknown>;
    (bad.flashcards as Record<string, unknown>[])[0]!.back = '';
    (bad.quiz as Record<string, unknown>[])[0]!.answerIndex = 99;
    const res = await post(app, Buffer.from(JSON.stringify(bad)), 'study-data.json');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_EXPORT');
    expect(res.body.error.details.length).toBeGreaterThan(0);

    // Not JSON at all / an array / invalid UTF-8.
    for (const body of [
      Buffer.from('{"schemaVersion":1,'),
      Buffer.from('{"schemaVersion":1, "title": "\uFFFF'),
      Buffer.concat([Buffer.from('{"title":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')]),
    ]) {
      const r = await post(app, body, 'x.json');
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('INVALID_EXPORT');
    }

    // Unescaped "</script>" inside a hand-made data block cuts the JSON → refused, never run.
    const html = renderStudyHtml(data).replace(
      /("title":")/,
      '$1</script><script>window.__pwned=1</script>',
    );
    const resHtml = await post(app, Buffer.from(html), 'evil.html');
    expect(resHtml.status).toBe(422);

    // Data block cut off (no closing tag).
    const open = notesJpg.indexOf(Buffer.from('id="notesjpg-data">'));
    const cut = await post(app, notesJpg.subarray(0, open + 200), 'cut.jpg');
    expect(cut.status).toBe(422);
    expect(cut.body.error.message).toMatch(/cut off/);
  });

  it('__proto__ keys never pollute prototypes; unknown keys are dropped', async () => {
    const { app } = setup();
    const text = renderStudyJson(data).replace(
      '{\n',
      '{\n  "__proto__": { "polluted": true },\n  "constructor": { "prototype": { "polluted": true } },\n  "extra": 1,\n',
    );
    const res = await post(app, Buffer.from(text), 'study-data.json');
    expect(res.status).toBe(200);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(res.body.data)).not.toContain('__proto__');
    expect(res.body.data.extra).toBeUndefined();
  });

  it('oversized JSON → 413; file over MAX_IMPORT_MB → 413', async () => {
    const { app } = setup();
    const huge = Buffer.from(`{"schemaVersion":1,"title":"${'a'.repeat(9 * 1024 * 1024)}"}`);
    const res = await post(app, huge, 'study-data.json');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    const small = setup({ MAX_IMPORT_MB: '1' });
    const big = await post(small.app, Buffer.alloc(1024 * 1024 + 10, 0x20), 'big.json');
    expect(big.status).toBe(413);
    expect(big.body.error.message).toMatch(/1 MB limit/);

    // A small cap on the JSON itself (unit level): notes.jpg data block over the cap.
    expect(() =>
      importStudyFile(notesJpg, { ...DEFAULT_IMPORT_LIMITS, maxJsonBytes: 100 }),
    ).toThrow(/too large/);
  });

  it('ZIP path traversal, bombs, lying sizes, too many entries, damage → refused safely', async () => {
    const { app, provider } = setup();
    const json = Buffer.from(renderStudyJson(data));
    const base: ZipEntry[] = [{ name: 'study-data.json', data: json }];

    for (const evil of ['../evil.txt', '/abs/x.txt', 'C:/win.txt', 'a\\..\\b.txt']) {
      const placeholder = 'q'.repeat(evil.length);
      const zip = patch(
        writeZip([...base, { name: placeholder, data: Buffer.from('x') }]),
        placeholder,
        evil,
      );
      const res = await post(app, zip, 'evil.zip');
      expect(res.status, evil).toBe(422);
      expect(res.body.error.message).toMatch(/can’t be opened safely \(unsafe entry name/);
    }
    // The same traversal name inside the ZIP layer of a notes.jpg: data still opens from the
    // HTML layer, the ZIP part is ignored (no originals) — nothing is ever written to disk.
    const evilJpg = patch(notesJpg, 'originals/page-1.jpg', 'originals/../ge1.jpg');
    const resEvilJpg = await post(app, evilJpg, 'notes.jpg');
    expect(resEvilJpg.status).toBe(200);
    expect(resEvilJpg.body.originals).toEqual([]);
    expect(resEvilJpg.body.notice).toMatch(/couldn’t be restored/);

    // Zip bomb: 40 MB of zeros compress ~1000:1.
    const bomb = writeZip([
      ...base,
      { name: 'originals/page-1.jpg', data: Buffer.alloc(40 * 1024 * 1024) },
    ]);
    const resBomb = await post(app, bomb, 'bomb.zip');
    expect(resBomb.status).toBe(422);
    expect(resBomb.body.error.message).toMatch(/suspicious compression ratio/);

    // Lying header: study-data.json declares 2 bytes but inflates to much more.
    const honest = writeZip([{ name: 'study-data.json', data: Buffer.alloc(5_000_000, 0x20) }]);
    const lying = Buffer.from(honest);
    const cd = lying.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(2, cd + 24);
    lying.writeUInt32LE(2, 22); // local header uncompressed size
    const resLie = await post(app, lying, 'lie.zip');
    expect(resLie.status).toBe(422);
    expect(resLie.body.error.message).toMatch(/damaged or larger than declared/);

    // Too many entries.
    const many = writeZip([
      ...base,
      ...Array.from({ length: 300 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from('x') })),
    ]);
    const resMany = await post(app, many, 'many.zip');
    expect(resMany.status).toBe(422);
    expect(resMany.body.error.message).toMatch(/too many entries/);

    // Truncated package.
    const resCut = await post(app, packageZip.subarray(0, packageZip.length - 40), 'cut.zip');
    expect(resCut.status).toBe(422);
    expect(resCut.body.error.code).toBe('INVALID_EXPORT');

    // CRC mismatch in study-data.json.
    const crcBad = writeZip(base, { store: true });
    const at = crcBad.indexOf(Buffer.from('"schemaVersion"'));
    crcBad[at + 1] = 'S'.charCodeAt(0);
    const resCrc = await post(app, crcBad, 'crc.zip');
    expect(resCrc.status).toBe(422);
    expect(resCrc.body.error.message).toMatch(/CRC mismatch/);

    expect(provider.calls).toHaveLength(0);
  });

  it('request errors: no file, JSON body, two files, wrong field → 400; rate limited → 429', async () => {
    const { app } = setup();
    expect((await request(app).post('/api/import')).status).toBe(400);
    expect((await request(app).post('/api/import').send({ a: 1 })).status).toBe(400);
    const two = await request(app)
      .post('/api/import')
      .attach('file', notesJpg, 'a.jpg')
      .attach('file', notesJpg, 'b.jpg');
    expect(two.status).toBe(400);
    const wrong = await request(app).post('/api/import').attach('files', notesJpg, 'a.jpg');
    expect(wrong.status).toBe(400);

    const limited = setup({ RATE_LIMIT_IMPORT_PER_MIN: '2' });
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) {
      codes.push((await post(limited.app, Buffer.from(renderStudyJson(data)), 'd.json')).status);
    }
    expect(codes).toEqual([200, 200, 429]);
  });
});

describe('/api/process refuses notes.jpg exports before any AI call', () => {
  it('→ 415 IS_EXPORT, provider never called, quota unchanged; a normal photo still goes to AI', async () => {
    const { app, provider, quota } = setup();
    for (const name of ['biology-notes.jpg', 'renamed.pdf', 'renamed.png']) {
      const res = await request(app).post('/api/process').attach('files', notesJpg, name);
      expect(res.status, name).toBe(415);
      expect(res.body.error.code).toBe('IS_EXPORT');
      expect(res.body.error.message).toMatch(/is a notes\.jpg study file/);
    }
    const mixed = await request(app)
      .post('/api/process')
      .attach('files', jpegOriginal, 'page.jpg')
      .attach('files', notesJpg, 'biology-notes.jpg');
    expect(mixed.status).toBe(415);
    expect(provider.calls).toHaveLength(0);
    expect(quota.remaining()).toBe(5);

    const photo = await request(app).post('/api/process').attach('files', jpegOriginal, 'page.jpg');
    expect(photo.status).toBe(200);
    expect(provider.calls).toHaveLength(1);
    expect(quota.remaining()).toBe(4);
  });
});

describe('inflate guard', () => {
  it('zlib maxOutputLength refuses output beyond the declared size', () => {
    const raw = zlib.deflateRawSync(Buffer.alloc(10_000));
    expect(() => zlib.inflateRawSync(raw, { maxOutputLength: 100 })).toThrow();
  });
});
