import { StudyDataSchema } from '@notes-jpg/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { DailyQuota } from '../src/quota.js';
import { aiAnswer, FakeProvider, silentLogger, testConfig } from './helpers.js';

const TEXT = `CELL BIOLOGY
Cell: the basic unit of life
Nucleus: holds the DNA
Ribosome: makes proteins
Vacuole: stores water`;

function setup(env: Record<string, string> = {}) {
  const provider = new FakeProvider((input) => aiAnswer(input.pages.length));
  const quota = new DailyQuota(5, () => new Date('2026-12-23T00:00:00Z'));
  const app = createApp({
    config: testConfig(env),
    logger: silentLogger,
    aiProvider: provider,
    quota,
    clientDist: null,
  });
  return { app, provider, quota };
}
const file = (name: string, text: string, pageCount = 1) => ({ name, text, pageCount });

describe('POST /api/text', () => {
  it('makes a valid study set from the typed text, without a reader or the daily quota', async () => {
    const t = setup();
    const res = await request(t.app)
      .post('/api/text')
      .send({ files: [file('bio.jpg', TEXT), file('empty.png', '  ')] });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = StudyDataSchema.parse(res.body.data);
    expect(data.title).toBe('CELL BIOLOGY');
    expect(data.pages.map((p) => [p.sourceName, p.extractedText])).toEqual([
      ['bio.jpg', TEXT],
      ['empty.png', ''],
    ]);
    expect(data.definitions.map((d) => d.term)).toEqual(['Cell', 'Nucleus', 'Ribosome', 'Vacuole']);
    expect(data.quiz).toHaveLength(4);
    expect(data.warnings).toEqual([]);
    expect(t.provider.calls).toHaveLength(0);
    expect(t.quota.remaining()).toBe(5);
  });

  it('names PDF pages like /api/process, so they still match the uploaded file', async () => {
    const res = await request(setup().app)
      .post('/api/text')
      .send({ files: [file('../a<b>.pdf', TEXT, 3), file('c.jpg', 'Atom: a tiny piece')] });
    expect(res.body.data.pages.map((p: { sourceName: string }) => p.sourceName)).toEqual([
      'a‹b›.pdf (page 1)',
      'a‹b›.pdf (page 2)',
      'a‹b›.pdf (page 3)',
      'c.jpg',
    ]);
  });

  it('works on a server without any reader set up', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger, clientDist: null });
    const res = await request(app)
      .post('/api/text')
      .send({ files: [file('a.jpg', TEXT)] });
    expect(res.status).toBe(200);
  });

  it.each([
    ['nothing typed', { files: [file('a.jpg', ' \n ')] }],
    ['no files', { files: [] }],
    ['no body', {}],
    ['too much text', { files: [file('a.jpg', 'x'.repeat(20_001))] }],
    ['too many pages', { files: [file('a.pdf', TEXT, 30), file('b.pdf', TEXT, 30)] }],
  ])('refuses %s (400)', async (_name, body) => {
    const res = await request(setup().app).post('/api/text').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('is rate-limited per minute', async () => {
    const { app } = setup({ RATE_LIMIT_PER_MIN: '1' });
    const send = () =>
      request(app)
        .post('/api/text')
        .send({ files: [file('a.jpg', TEXT)] });
    expect((await send()).status).toBe(200);
    expect((await send()).body.error.code).toBe('RATE_LIMITED');
  });
});
