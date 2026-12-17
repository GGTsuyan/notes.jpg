import { StudyDataSchema } from '@notes-jpg/shared';
import sharp from 'sharp';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from '../src/app.js';
import { FallbackProvider } from '../src/ai/fallback.js';
import { AiProviderError } from '../src/ai/provider.js';
import {
  corruptPdf,
  makeEncryptedPdf,
  makeJpeg,
  makePdf,
  makePng,
  spoofedJpeg,
} from './fixtures.js';
import { aiAnswer, FakeProvider, silentLogger, testConfig } from './helpers.js';

let jpeg: Buffer;
let png: Buffer;
let pdf3: Buffer;

beforeAll(async () => {
  jpeg = await makeJpeg(2400, 1800);
  png = await makePng(300, 400);
  pdf3 = await makePdf(3);
});

const NOW = new Date('2026-12-15T10:00:00.000Z');

function appWith(provider: AppDeps['aiProvider'], env: Record<string, string> = {}) {
  const errors: unknown[][] = [];
  const logger = { error: (...args: unknown[]) => errors.push(args), info: () => {} };
  const app = createApp({ config: testConfig(env), logger, aiProvider: provider, now: () => NOW });
  return { app, errors };
}

const okProvider = () => new FakeProvider((input) => aiAnswer(input.pages.length));

describe('POST /api/process', () => {
  it('without a Gemini key → 503 AI_NOT_CONFIGURED (default provider from config)', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app).post('/api/process').attach('files', png, 'notes.png');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
    expect(res.body.error.message).toMatch(/isn’t set up on this server/);
    expect(res.body.error.message).not.toMatch(/\bAI\b|Gemini/);
  });

  it('builds the Gemini provider when a key is configured (no request made here)', async () => {
    const app = createApp({
      config: testConfig({ GEMINI_API_KEY: 'test-key-not-real' }),
      logger: silentLogger,
    });
    // A spoofed file is rejected before any AI call, proving the AI path is enabled.
    const res = await request(app).post('/api/process').attach('files', spoofedJpeg, 'x.jpg');
    expect(res.status).toBe(415);
  });

  it('accepts JPEG + PNG + PDF and returns schema-valid StudyData in page order', async () => {
    const provider = okProvider();
    const { app } = appWith(provider);
    const res = await request(app)
      .post('/api/process')
      .attach('files', jpeg, 'Tála page.jpg')
      .attach('files', png, 'diagram.png')
      .attach('files', pdf3, 'lecture.pdf');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const parsed = StudyDataSchema.safeParse(res.body.data);
    expect(parsed.success).toBe(true);
    const data = parsed.data!;
    expect(data.createdAt).toBe(NOW.toISOString());
    expect(data.pages.map((p) => p.sourceName)).toEqual([
      'Tála page.jpg',
      'diagram.png',
      'lecture.pdf (page 1)',
      'lecture.pdf (page 2)',
      'lecture.pdf (page 3)',
    ]);

    // The provider got compressed images and the original PDF, in order.
    expect(provider.calls).toHaveLength(1);
    const files = provider.calls[0]!.files;
    expect(files.map((f) => [f.sourceName, f.mimeType, f.firstPage, f.pageCount])).toEqual([
      ['Tála page.jpg', 'image/jpeg', 1, 1],
      ['diagram.png', 'image/jpeg', 2, 1],
      ['lecture.pdf', 'application/pdf', 3, 3],
    ]);
    const meta = await sharp(files[0]!.data).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(2000);
    expect(files[2]!.data.equals(pdf3)).toBe(true);
  });

  it('rejects a text file renamed to .jpg with 415 naming the file', async () => {
    const provider = okProvider();
    const { app } = appWith(provider);
    const res = await request(app)
      .post('/api/process')
      .attach('files', png, 'ok.png')
      .attach('files', spoofedJpeg, { filename: 'fake.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(res.body.error.message).toContain('fake.jpg');
    expect(provider.calls).toHaveLength(0);
  });

  it('rejects too many files (400 VALIDATION_ERROR)', async () => {
    const { app } = appWith(okProvider(), { MAX_FILES: '2' });
    const res = await request(app)
      .post('/api/process')
      .attach('files', png, 'a.png')
      .attach('files', png, 'b.png')
      .attach('files', png, 'c.png');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/limit is 2/);
  });

  it('rejects a file over the size limit (413 PAYLOAD_TOO_LARGE naming the file)', async () => {
    const { app } = appWith(okProvider(), { MAX_FILE_MB: '1' });
    const big = Buffer.concat([png, Buffer.alloc(1024 * 1024 + 10)]);
    const res = await request(app).post('/api/process').attach('files', big, 'huge.png');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(res.body.error.message).toContain('huge.png');
    expect(res.body.error.message).toMatch(/1 MB/);
  });

  it('rejects uploads over 50 pages in total', async () => {
    const big = await makePdf(30);
    const { app } = appWith(okProvider());
    const res = await request(app)
      .post('/api/process')
      .attach('files', big, 'one.pdf')
      .attach('files', big, 'two.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/60 pages.*limit is 50/);
  });

  it('rejects encrypted and corrupt PDFs', async () => {
    const { app } = appWith(okProvider());
    const enc = await request(app)
      .post('/api/process')
      .attach('files', makeEncryptedPdf(), 'locked.pdf');
    expect(enc.status).toBe(400);
    expect(enc.body.error.message).toMatch(/locked\.pdf.*password-protected/);
    const bad = await request(app).post('/api/process').attach('files', corruptPdf, 'broken.pdf');
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/broken\.pdf/);
  });

  it('rejects a request without files and a wrong field name', async () => {
    const { app } = appWith(okProvider());
    const none = await request(app).post('/api/process').field('note', 'hi');
    expect(none.status).toBe(400);
    expect(none.body.error.message).toMatch(/No files/);
    const wrong = await request(app).post('/api/process').attach('photo', png, 'a.png');
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('BAD_REQUEST');
  });

  it('maps a provider quota error to 429 QUOTA_EXCEEDED with a friendly message', async () => {
    const provider = new FakeProvider(() => {
      throw new AiProviderError('quota', 'Gemini quota: RESOURCE_EXHAUSTED raw upstream text', 429);
    });
    const { app, errors } = appWith(provider);
    const res = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(res.body.error.message).toMatch(/free daily limit/);
    expect(JSON.stringify(res.body)).not.toContain('RESOURCE_EXHAUSTED');
    expect(errors).toHaveLength(1); // logged server-side
  });

  it.each([
    ['timeout', /took too long/],
    ['busy', /busy right now.*in a minute/],
    ['blocked', /declined their content/],
    ['upstream', /couldn’t be read this time/],
  ] as const)('maps provider %s to 502 AI_ERROR', async (kind, message) => {
    const provider = new FakeProvider(() => {
      throw new AiProviderError(kind, 'raw upstream detail 12345');
    });
    const { app } = appWith(provider);
    const res = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_ERROR');
    expect(res.body.error.message).toMatch(message);
    expect(JSON.stringify(res.body)).not.toContain('12345');
  });

  it('returns 502 AI_ERROR for invalid AI output and never returns it', async () => {
    const provider = new FakeProvider(() => ['not', 'an', 'object', 'secret-model-text']);
    const { app } = appWith(provider);
    const res = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_ERROR');
    expect(res.body.data).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('secret-model-text');
  });

  it('a thrown non-provider error is also a friendly 502', async () => {
    const provider = new FakeProvider(() => {
      throw new Error('socket hang up');
    });
    const { app } = appWith(provider);
    const res = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(res.status).toBe(502);
    expect(res.body.error.message).not.toContain('socket');
  });

  it('rate-limits per IP (429 RATE_LIMITED)', async () => {
    const { app } = appWith(null, { RATE_LIMIT_PER_MIN: '2' });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(app).post('/api/process').attach('files', png, 'a.png');
      statuses.push(res.status);
      if (res.status === 429) expect(res.body.error.code).toBe('RATE_LIMITED');
    }
    expect(statuses).toEqual([503, 503, 429]);
  });

  it('enforces the daily quota (429 QUOTA_EXCEEDED); rejected uploads do not count', async () => {
    const provider = okProvider();
    const { app } = appWith(provider, { DAILY_QUOTA: '1' });
    const spoof = await request(app).post('/api/process').attach('files', spoofedJpeg, 'x.jpg');
    expect(spoof.status).toBe(415);
    const first = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(first.status).toBe(200);
    const second = await request(app).post('/api/process').attach('files', png, 'a.png');
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(provider.calls).toHaveLength(1);
  });

  describe('no-AI fallback', () => {
    const localAnswer = (input: { pages: unknown[] }) => ({
      ...aiAnswer(input.pages.length),
      warnings: [{ code: 'other', message: 'Made by the server', pageNumber: null }],
    });

    it('Gemini and its backups fail → the local reader answers (200, same StudyData shape)', async () => {
      const gemini = new FakeProvider(() => {
        throw new AiProviderError('quota', 'all models out');
      });
      const local = new FakeProvider((input) => localAnswer(input));
      const chained = createApp({
        config: testConfig(),
        logger: silentLogger,
        now: () => NOW,
        aiProvider: new FallbackProvider(
          [
            { provider: gemini, remote: true },
            { provider: local, remote: false },
          ],
          { warn: () => {} },
        ),
      });
      const res = await request(chained).post('/api/process').attach('files', png, 'notes.png');
      expect(res.status).toBe(200);
      expect(StudyDataSchema.safeParse(res.body.data).success).toBe(true);
      expect(res.body.data.warnings.map((w: { message: string }) => w.message)).toContain(
        'Made by the server',
      );
      expect(gemini.calls).toHaveLength(1);
      expect(local.calls).toHaveLength(1);
    });

    it('daily AI quota used up → local only, Gemini is not called', async () => {
      const gemini = okProvider();
      const local = new FakeProvider((input) => localAnswer(input));
      const app = createApp({
        config: testConfig({ DAILY_QUOTA: '1' }),
        logger: silentLogger,
        now: () => NOW,
        aiProvider: gemini,
        localProvider: local,
      });
      const first = await request(app).post('/api/process').attach('files', png, 'a.png');
      const second = await request(app).post('/api/process').attach('files', png, 'b.png');
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(gemini.calls).toHaveLength(1);
      expect(local.calls).toHaveLength(1);
    });

    it('without a local provider the quota still gives 429 (LOCAL_FALLBACK off)', async () => {
      const app = createApp({
        config: testConfig({ DAILY_QUOTA: '1', LOCAL_FALLBACK: 'false' }),
        logger: silentLogger,
        now: () => NOW,
        aiProvider: okProvider(),
      });
      await request(app).post('/api/process').attach('files', png, 'a.png');
      const second = await request(app).post('/api/process').attach('files', png, 'b.png');
      expect(second.status).toBe(429);
      expect(second.body.error.code).toBe('QUOTA_EXCEEDED');
    });
  });
});
