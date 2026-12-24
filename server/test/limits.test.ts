import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp, getAppResources } from '../src/app.js';
import { renderStudyJson } from '../src/exports/json.js';
import { buildNotesJpg } from '../src/exports/polyglot.js';
import { InlineRunner, WorkerPool } from '../src/exports/runner.js';
import { applyServerTimeouts } from '../src/http.js';
import { ConcurrencyGate, secondsUntilUtcMidnight } from '../src/middleware/limits.js';
import { createErrorHandler } from '../src/middleware/errors.js';
import { DailyQuota } from '../src/quota.js';
import { CONTENT_SECURITY_POLICY } from '../src/security.js';
import { maxed, sample } from './export-helpers.js';
import { makePng } from './fixtures.js';
import { aiAnswer, FakeProvider, silentLogger, testConfig } from './helpers.js';

const NOW = new Date('2026-12-15T22:00:00.000Z');

function app(
  env: Record<string, string> = {},
  extra: Parameters<typeof createApp>[0] | object = {},
) {
  return createApp({
    config: testConfig(env),
    logger: silentLogger,
    aiProvider: new FakeProvider((input) => aiAnswer(input.pages.length)),
    now: () => NOW,
    clientDist: null,
    ...extra,
  });
}

function expectRateLimited(res: request.Response) {
  expect(res.status).toBe(429);
  expect(res.body).toEqual({ error: { code: 'RATE_LIMITED', message: expect.any(String) } });
  expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  expect(res.headers['ratelimit-policy']).toBeDefined();
}

describe('rate limits: separate budgets per route group, consistent 429s', () => {
  it('html/pdf/docx and zip/jpg have their own per-IP budgets', async () => {
    const a = app({ RATE_LIMIT_EXPORT_PER_MIN: '2', RATE_LIMIT_BUILD_PER_MIN: '1' });
    const data = sample();
    expect((await request(a).post('/api/export/html').send(data)).status).toBe(200);
    expect((await request(a).post('/api/export/html').send(data)).status).toBe(200);
    expectRateLimited(await request(a).post('/api/export/pdf').send(data));
    // The light budget being spent doesn't touch the build budget, and vice versa.
    expect((await request(a).post('/api/export/zip').send(data)).status).toBe(200);
    expectRateLimited(await request(a).post('/api/export/jpg').send(data));
  });

  it('import has its own budget, independent of /api/process', async () => {
    const a = app({ RATE_LIMIT_IMPORT_PER_MIN: '1', RATE_LIMIT_PER_MIN: '1' });
    const json = Buffer.from(renderStudyJson(sample()));
    const png = await makePng(50, 50);
    expect((await request(a).post('/api/import').attach('file', json, 'd.json')).status).toBe(200);
    expectRateLimited(await request(a).post('/api/import').attach('file', json, 'd.json'));
    expect((await request(a).post('/api/process').attach('files', png, 'p.png')).status).toBe(200);
    expectRateLimited(await request(a).post('/api/process').attach('files', png, 'p.png'));
  });

  it('per-IP daily AI cap counts only successful reads', async () => {
    const a = app({ AI_PER_IP_PER_DAY: '1' });
    const png = await makePng(50, 50);
    // A refused upload (415) doesn't use the day's allowance…
    const bad = await request(a).post('/api/process').attach('files', Buffer.from('nope'), 'x.png');
    expect(bad.status).toBe(415);
    expect((await request(a).post('/api/process').attach('files', png, 'p.png')).status).toBe(200);
    // …a successful one does.
    const res = await request(a).post('/api/process').attach('files', png, 'p.png');
    expectRateLimited(res);
    expect(res.body.error.message).toMatch(/today/);
  });

  it('global daily quota → 429 QUOTA_EXCEEDED with Retry-After until UTC midnight', async () => {
    const a = app({}, { quota: new DailyQuota(0, () => NOW) });
    const res = await request(a)
      .post('/api/process')
      .attach('files', await makePng(), 'p.png');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(res.headers['retry-after']).toBe(String(2 * 60 * 60));
    expect(secondsUntilUtcMidnight(new Date('2026-12-15T23:59:59.500Z'))).toBe(1);
  });

  it('TRUST_PROXY decides whether X-Forwarded-For separates clients', async () => {
    const data = sample();
    const send = (a: express.Express, ip: string) =>
      request(a).post('/api/export/html').set('X-Forwarded-For', ip).send(data);

    const behindProxy = app({ TRUST_PROXY: '1', RATE_LIMIT_EXPORT_PER_MIN: '1' });
    expect((await send(behindProxy, '203.0.113.1')).status).toBe(200);
    expect((await send(behindProxy, '203.0.113.2')).status).toBe(200); // another student
    expect((await send(behindProxy, '203.0.113.1')).status).toBe(429);

    // Not trusted: the header is ignored (can't be spoofed to dodge the limit).
    const direct = app({ TRUST_PROXY: 'false', RATE_LIMIT_EXPORT_PER_MIN: '1' });
    expect((await send(direct, '203.0.113.1')).status).toBe(200);
    expect((await send(direct, '203.0.113.2')).status).toBe(429);
  });

  it('a shared store can be plugged in per policy (multi-instance deployments)', async () => {
    const names: string[] = [];
    app({}, { rateLimitStore: (name: string) => (names.push(name), undefined) });
    expect(names.sort()).toEqual([
      'build-minute',
      'export-minute',
      'import-minute',
      'process-day',
      'process-minute',
      'queue-minute',
      'text-minute',
    ]);
  });
});

describe('upload size limits are enforced before the body is read', () => {
  it('/api/process: declared Content-Length over MAX_UPLOAD_MB → 413', async () => {
    const res = await request(app({ MAX_UPLOAD_MB: '1' }))
      .post('/api/process')
      .attach('files', Buffer.alloc(1_200_000, 1), 'big.png');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('/api/import and /api/export/jpg: over the limit → 413', async () => {
    const imp = await request(app({ MAX_IMPORT_MB: '1' }))
      .post('/api/import')
      .attach('file', Buffer.alloc(1_200_000, 1), 'big.jpg');
    expect(imp.status).toBe(413);
    const exp = await request(app({ MAX_UPLOAD_MB: '1' }))
      .post('/api/export/jpg')
      .field('data', JSON.stringify(sample()))
      .attach('originals', Buffer.alloc(1_200_000, 1), 'big.png');
    expect(exp.status).toBe(413);
  });

  it('JSON bodies over 5 MB → 413', async () => {
    const res = await request(app())
      .post('/api/export/pdf')
      .set('Content-Type', 'application/json')
      .send(`{"x":"${'a'.repeat(5.5 * 1024 * 1024)}"}`);
    expect(res.status).toBe(413);
  });
});

describe('ConcurrencyGate', () => {
  it('runs max at once, queues maxQueue, refuses the rest with 503 SERVER_BUSY + Retry-After', async () => {
    const gate = new ConcurrencyGate({ name: 't', max: 1, maxQueue: 1, retryAfterSeconds: 7 });
    const r1 = await gate.acquire();
    const second = gate.acquire();
    expect(gate.active).toBe(1);
    expect(gate.queued).toBe(1);
    await expect(gate.acquire()).rejects.toMatchObject({
      status: 503,
      code: 'SERVER_BUSY',
      headers: { 'Retry-After': '7' },
    });
    r1();
    r1(); // releasing twice is harmless
    const r2 = await second;
    expect(gate.active).toBe(1);
    r2();
    expect(gate.active).toBe(0);
  });

  it('a waiting request whose client leaves gives its place up', async () => {
    const gate = new ConcurrencyGate({ name: 't', max: 1, maxQueue: 2 });
    const r1 = await gate.acquire();
    const controller = new AbortController();
    const waiting = gate.acquire(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow(/cancelled/);
    expect(gate.queued).toBe(0);
    r1();
    expect(gate.active).toBe(0);
  });

  it('as middleware: 503 JSON when busy, slot released when the response ends', async () => {
    const gate = new ConcurrencyGate({ name: 't', max: 1, maxQueue: 0 });
    let unblock: () => void = () => {};
    const a = express();
    a.get('/slow', gate.middleware(), async (_req, res) => {
      await new Promise<void>((r) => (unblock = r));
      res.json({ ok: true });
    });
    a.get('/fast', gate.middleware(), (_req, res) => res.json({ ok: true }));
    a.use(createErrorHandler({ isProduction: true, logger: silentLogger }));
    const slow = request(a)
      .get('/slow')
      .then((r) => r);
    await new Promise((r) => setTimeout(r, 50));
    const busy = await request(a).get('/fast');
    expect(busy.status).toBe(503);
    expect(busy.body.error.code).toBe('SERVER_BUSY');
    expect(busy.headers['retry-after']).toBe('10');
    unblock();
    expect((await slow).status).toBe(200);
    expect((await request(a).get('/fast')).status).toBe(200);
    expect(gate.active).toBe(0);
  });

  it('exports beyond EXPORT_CONCURRENCY + EXPORT_QUEUE get 503 SERVER_BUSY', async () => {
    let release: () => void = () => {};
    const blocked = new Promise<void>((r) => (release = r));
    const runner = {
      run: async () => {
        await blocked;
        return Buffer.from('%PDF-1.7');
      },
      close: async () => {},
    };
    const a = app({ EXPORT_CONCURRENCY: '1', EXPORT_QUEUE: '1' }, { exportRunner: runner });
    const data = sample();
    const first = request(a)
      .post('/api/export/pdf')
      .send(data)
      .then((r) => r);
    const second = request(a)
      .post('/api/export/docx')
      .send(data)
      .then((r) => r);
    await new Promise((r) => setTimeout(r, 100));
    const third = await request(a).post('/api/export/pdf').send(data);
    expect(third.status).toBe(503);
    expect(third.body.error.code).toBe('SERVER_BUSY');
    expect(third.headers['retry-after']).toBe('15');
    release();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
  });
});

describe('security headers', () => {
  it('API responses carry a strict CSP, frame-ancestors none, nosniff, referrer and permissions policies', async () => {
    const res = await request(app()).get('/api/health');
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("img-src 'self' blob: data:");
    expect(csp).toContain("worker-src 'self'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['permissions-policy']).toContain('camera=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(Object.keys(CONTENT_SECURITY_POLICY)).toContain('object-src');
  });
});

describe('serving the built client', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'notesjpg-dist-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><title>app</title><script type="module" src="/assets/index-abc123.js"></script>',
  );
  writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(path.join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('hashed assets are immutable, index.html is revalidated, SPA routes fall back to it', async () => {
    const a = app({}, { clientDist: dir });
    const asset = await request(a).get('/assets/index-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const root = await request(a).get('/');
    expect(root.status).toBe(200);
    expect(root.headers['cache-control']).toBe('no-cache');
    expect(root.headers['content-security-policy']).toContain("script-src 'self'");
    for (const route of ['/review', '/export', '/add-pages', '/preview?x=1']) {
      const res = await request(a).get(route);
      expect(res.status, route).toBe(200);
      expect(res.text).toContain('<title>app</title>');
    }
    expect((await request(a).get('/favicon.svg')).headers['cache-control']).toBe(
      'public, max-age=3600',
    );
    // A missing file or API route is a 404, never the app.
    expect((await request(a).get('/assets/missing-123.js')).status).toBe(404);
    const api = await request(a).get('/api/nope');
    expect(api.status).toBe(404);
    expect(api.body.error.code).toBe('NOT_FOUND');
    expect((await request(a).get('/../package.json')).status).toBe(404);
  });

  it('no build → no static routes (Vite serves the client in dev)', async () => {
    const res = await request(app({}, { clientDist: path.join(dir, 'missing') })).get('/');
    expect(res.status).toBe(404);
  });
});

describe('error messages never echo request input', () => {
  it('404 does not repeat the path; bad file names are neutralised', async () => {
    const res = await request(app()).get('/api/<script>alert(1)</script>');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('<script>');
    const upload = await request(app())
      .post('/api/process')
      .attach('files', Buffer.from('not an image'), '<img src=x onerror=alert(1)>.png');
    expect(upload.status).toBe(415);
    expect(JSON.stringify(upload.body)).not.toMatch(/<img/);
  });
});

describe('no temp files', () => {
  it('process, import and every export run without writing to the temp directory', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'notesjpg-tmpcheck-'));
    const saved = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
    process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
    try {
      expect(tmpdir()).toBe(tmp);
      const a = app();
      const png = await makePng(200, 200);
      const data = sample();
      expect((await request(a).post('/api/process').attach('files', png, 'p.png')).status).toBe(
        200,
      );
      for (const f of ['html', 'pdf', 'docx', 'zip', 'jpg']) {
        expect((await request(a).post(`/api/export/${f}`).send(data)).status, f).toBe(200);
      }
      const jpg = await buildNotesJpg(data, [{ kind: 'png', data: png }]);
      expect((await request(a).post('/api/import').attach('file', jpg, 'n.jpg')).status).toBe(200);
      expect(readdirSync(tmp)).toEqual([]);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('HTTP server timeouts', () => {
  it('applies headers/request/socket timeouts from config', () => {
    const server = createServer();
    applyServerTimeouts(
      server,
      testConfig({ HEADERS_TIMEOUT_MS: '15000', REQUEST_TIMEOUT_MS: '120000' }),
    );
    expect(server.headersTimeout).toBe(15_000);
    expect(server.requestTimeout).toBe(120_000);
    expect(server.timeout).toBe(120_000); // max(AI 90 s, export 60 s) + 30 s
    expect(server.maxHeadersCount).toBe(100);
  });
});

describe('export builds in worker threads', { timeout: 120_000 }, () => {
  const pool = new WorkerPool({ size: 1, timeoutMs: 90_000 });
  afterAll(() => pool.close());

  it('health answers quickly while a max-size notes.jpg is being built', async () => {
    const a = app({}, { exportRunner: pool });
    // Warm the worker so the measurement covers the build, not module loading.
    expect((await request(a).post('/api/export/pdf').send(sample())).status).toBe(200);

    const t0 = Date.now();
    const build = request(a)
      .post('/api/export/jpg')
      .send(maxed())
      .then((r) => r);
    const latencies: number[] = [];
    let done = false;
    void build.then(() => (done = true));
    while (!done) {
      const t = Date.now();
      const res = await request(a).get('/api/health');
      expect(res.status).toBe(200);
      latencies.push(Date.now() - t);
      await new Promise((r) => setTimeout(r, 100));
    }
    const res = await build;
    const buildMs = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(latencies.length).toBeGreaterThan(5);
    // The event loop stays free: every health check during a multi-second build is fast.
    expect(Math.max(...latencies)).toBeLessThan(1_000);
    console.info(
      `[worker] max-size notes.jpg ${buildMs} ms; ${latencies.length} health checks, max ${Math.max(...latencies)} ms`,
    );
  });

  it('a build that exceeds the timeout is stopped → 503 EXPORT_TIMEOUT; the pool recovers', async () => {
    const tiny = new WorkerPool({ size: 1, timeoutMs: 300 });
    try {
      const a = app({}, { exportRunner: tiny });
      const res = await request(a).post('/api/export/jpg').send(maxed());
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('EXPORT_TIMEOUT');
      expect(tiny.workers).toBe(0);
    } finally {
      await tiny.close();
    }
    expect((await pool.run({ format: 'html', data: sample() })).length).toBeGreaterThan(1000);
  });

  it('a cancelled build terminates its worker', async () => {
    const p = new WorkerPool({ size: 1, timeoutMs: 60_000 });
    try {
      const controller = new AbortController();
      const job = p.run({ format: 'jpg', data: maxed() }, { signal: controller.signal });
      await new Promise((r) => setTimeout(r, 200));
      expect(p.workers).toBe(1);
      controller.abort();
      await expect(job).rejects.toMatchObject({ name: 'AbortError' });
      expect(p.workers).toBe(0);
    } finally {
      await p.close();
    }
  });

  it('large exports end their worker, take the originals and give the same bytes (D107)', async () => {
    const p = new WorkerPool({ size: 1, timeoutMs: 90_000 });
    try {
      const data = maxed();
      const photo = () => ({ kind: 'jpeg' as const, data: Buffer.alloc(200_000, 7) });
      const own = photo();
      const [viaPool, inline] = await Promise.all([
        p.run({ format: 'jpg', data, originals: [own], takeOriginals: true }),
        new InlineRunner().run({ format: 'jpg', data, originals: [photo()] }),
      ]);
      expect(viaPool.equals(inline)).toBe(true);
      expect(own.data.length).toBe(0); // moved to the worker, not copied
      expect(p.workers).toBe(0);

      // Without takeOriginals the caller keeps them; small jobs keep their worker.
      const kept = photo();
      await p.run({ format: 'zip', data: sample(), originals: [kept] });
      expect(kept.data.length).toBe(200_000);
      expect(p.workers).toBe(1);

      // A large job never shares the memory of a worker that has already built something.
      const pdf = await p.run({ format: 'pdf', data });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(p.workers).toBe(0);
    } finally {
      await p.close();
    }
  });

  it('getAppResources(app).close() stops the default runner', async () => {
    const a = createApp({ config: testConfig({ EXPORT_WORKERS: 'true' }), logger: silentLogger });
    const resources = getAppResources(a);
    expect(resources.exportRunner).toBeInstanceOf(WorkerPool);
    await resources.close();
  });
});
