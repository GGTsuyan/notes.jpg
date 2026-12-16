import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { verifyNotesJpg } from '../src/exports/polyglot.js';
import { readZip, sample } from './export-helpers.js';
import { silentLogger, testConfig } from './helpers.js';

const app = () =>
  createApp({
    config: testConfig({ MAX_FILES: '3', MAX_FILE_MB: '1' }),
    logger: silentLogger,
    aiProvider: null,
  });

/** supertest: collect the body as a Buffer whatever the content type. */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const SLUG = 'biology-notes-the-cell';

describe('POST /api/export/pdf', () => {
  it('returns a PDF attachment', async () => {
    const res = await request(app())
      .post('/api/export/pdf')
      .send(sample())
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${SLUG}.pdf"; filename*=UTF-8''${SLUG}.pdf`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await PDFDocument.load(body)).getPageCount()).toBeGreaterThan(1);
  });

  it('rejects invalid StudyData with 400', async () => {
    const res = await request(app())
      .post('/api/export/pdf')
      .send({ ...sample(), title: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await request(app()).post('/api/export/pdf')).status).toBe(400);
  });
});

describe('POST /api/export/docx', () => {
  it('returns a DOCX attachment', async () => {
    const res = await request(app())
      .post('/api/export/docx')
      .send(sample())
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(res.headers['content-disposition']).toContain(`filename="${SLUG}.docx"`);
    const names = readZip(res.body as Buffer).entries.map((e) => e.name);
    expect(names).toContain('word/document.xml');
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app())
      .post('/api/export/docx')
      .set('Content-Type', 'application/json')
      .send('{"x":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('POST /api/export/zip', () => {
  it('JSON body → package without originals', async () => {
    const res = await request(app())
      .post('/api/export/zip')
      .send(sample())
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toContain(`filename="${SLUG}.zip"`);
    const { entries } = readZip(res.body as Buffer);
    expect(entries.map((e) => e.name)).toEqual([
      'study-guide.html',
      'reviewer.pdf',
      'notes.docx',
      'study-data.json',
      'flashcards.csv',
      'quiz.csv',
      'README.txt',
    ]);
  });

  it('multipart → package with originals in order, unchanged', async () => {
    const jpg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const res = await request(app())
      .post('/api/export/zip')
      .field('data', JSON.stringify(sample()))
      .attach('originals', jpg, 'Tála 1.jpg')
      .attach('originals', png, 'b.png')
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    const { entries } = readZip(res.body as Buffer);
    const get = (n: string) => entries.find((e) => e.name === n)?.data;
    expect(get('originals/page-1.jpg')?.equals(jpg)).toBe(true);
    expect(get('originals/page-2.png')?.equals(png)).toBe(true);
    expect(get('README.txt')?.toString()).toContain('originals/');
  });

  it('multipart validation: missing/invalid data, bad file type, too many, too large', async () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    let res = await request(app()).post('/api/export/zip').attach('originals', jpg, 'a.jpg');
    expect([res.status, res.body.error.code]).toEqual([400, 'BAD_REQUEST']);

    res = await request(app()).post('/api/export/zip').field('data', '{nope');
    expect([res.status, res.body.error.code]).toEqual([400, 'BAD_REQUEST']);

    res = await request(app())
      .post('/api/export/zip')
      .field('data', JSON.stringify({ ...sample(), quiz: 'x' }));
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);

    res = await request(app())
      .post('/api/export/zip')
      .field('data', JSON.stringify(sample()))
      .attach('originals', Buffer.from('MZ not an image'), 'evil.jpg');
    expect([res.status, res.body.error.code]).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);

    let many = request(app()).post('/api/export/zip').field('data', JSON.stringify(sample()));
    for (let i = 0; i < 4; i++) many = many.attach('originals', jpg, `p${i}.jpg`);
    res = await many;
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);

    res = await request(app())
      .post('/api/export/zip')
      .field('data', JSON.stringify(sample()))
      .attach('originals', Buffer.concat([jpg, Buffer.alloc(1024 * 1024)]), 'big.jpg');
    expect([res.status, res.body.error.code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);

    res = await request(app())
      .post('/api/export/zip')
      .field('data', JSON.stringify(sample()))
      .attach('other', jpg, 'a.jpg');
    expect([res.status, res.body.error.code]).toEqual([400, 'BAD_REQUEST']);
  });

  it('non-ASCII titles get an RFC 5987 filename*', async () => {
    const res = await request(app())
      .post('/api/export/zip')
      .send({ ...sample(), title: 'Señora' })
      .buffer(true)
      .parse(binary);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="senora.zip"; filename*=UTF-8''senora.zip`,
    );
  });
});

describe('POST /api/export/jpg (notes.jpg flagship)', () => {
  it('JSON body → a verified polyglot named <slug>.jpg', async () => {
    const res = await request(app())
      .post('/api/export/jpg')
      .send(sample())
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${SLUG}.jpg"; filename*=UTF-8''${SLUG}.jpg`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const body = res.body as Buffer;
    const report = await verifyNotesJpg(body);
    expect(report.html.data.title).toBe(sample().title);
    expect((await sharp(body).metadata()).width).toBe(1200);
    expect(readZip(body).entries).toHaveLength(7);
  }, 60_000);

  it('multipart → originals inside the ZIP layer; same validation as /zip', async () => {
    const jpg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const res = await request(app())
      .post('/api/export/jpg')
      .field('data', JSON.stringify(sample()))
      .attach('originals', jpg, 'a.jpg')
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    await verifyNotesJpg(res.body as Buffer);
    const { entries } = readZip(res.body as Buffer);
    expect(entries.find((e) => e.name === 'originals/page-1.jpg')?.data.equals(jpg)).toBe(true);

    let bad = await request(app())
      .post('/api/export/jpg')
      .field('data', JSON.stringify(sample()))
      .attach('originals', Buffer.from('MZ not an image'), 'evil.jpg');
    expect([bad.status, bad.body.error.code]).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);
    bad = await request(app())
      .post('/api/export/jpg')
      .send({ ...sample(), title: '' });
    expect([bad.status, bad.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    bad = await request(app()).post('/api/export/jpg').field('data', '{nope');
    expect([bad.status, bad.body.error.code]).toEqual([400, 'BAD_REQUEST']);
  }, 60_000);
});
