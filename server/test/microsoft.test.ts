import { StudyDataSchema } from '@notes-jpg/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { usable, createAfterQuotaProvider, createApp, createDefaultProvider } from '../src/app.js';
import { BACKUP_NOTICE } from '../src/ai/local/study.js';
import { microsoftTimeoutMs, MicrosoftProvider } from '../src/ai/microsoft.js';
import { normalizeStudyData } from '../src/ai/normalize.js';
import { AiProviderError, type AiProvider, type ExtractionInput } from '../src/ai/provider.js';
import { loadConfig } from '../src/config.js';
import { aiAnswer, silentLogger, testConfig } from './helpers.js';

const KEY = 'azure-secret-key-123';
const ENDPOINT = 'https://my-notes.cognitiveservices.azure.com';

const image = (page: number, size = 10) => ({
  kind: 'image' as const,
  mimeType: 'image/jpeg' as const,
  data: Buffer.alloc(size, page),
  sourceName: `page${page}.jpg`,
  firstPage: page,
  pageCount: 1,
});
const upload = (...files: unknown[]) =>
  ({
    files,
    pages: files.map((_, i) => ({ pageNumber: i + 1, sourceName: `page${i + 1}.jpg` })),
  }) as unknown as ExtractionInput;

const done = (lines: string[], confidence = 0.98) => ({
  status: 'succeeded',
  analyzeResult: {
    pages: [
      {
        lines: lines.map((content) => ({ content })),
        words: lines.flatMap((l) => l.split(' ')).map((content) => ({ content, confidence })),
      },
    ],
  },
});
const CELL = done(['CELL BIOLOGY', 'Cell: the basic unit of life', 'Nucleus: holds the DNA']);

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** A pretend Microsoft: each POST gets a result address, GETs answer from `results` in turn. */
function azure({
  post = {},
  results = [CELL],
  remove = {},
}: {
  post?: Reply | Reply[];
  results?: (unknown | Reply)[];
  remove?: Reply | Reply[];
} = {}) {
  const calls: { method: string; url: string; init: RequestInit }[] = [];
  let posts = 0;
  let gets = 0;
  let deletes = 0;
  const pick = (r: Reply | Reply[], i: number) =>
    Array.isArray(r) ? (r[Math.min(i, r.length - 1)] ?? {}) : r;
  const reply = (r: Reply, fallback: number, headers: Record<string, string> = {}) =>
    new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status ?? fallback,
      headers: { ...headers, ...r.headers },
    });
  const impl = (async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    const method = init.method ?? 'GET';
    calls.push({ method, url, init });
    if (method === 'POST') {
      posts += 1;
      return reply(pick(post, posts - 1), 202, {
        'operation-location': `${ENDPOINT}/documentintelligence/documentModels/prebuilt-read/analyzeResults/r${posts}?api-version=2024-11-30`,
      });
    }
    if (method === 'DELETE') return reply(pick(remove, deletes++), 204);
    const result = results[Math.min(gets++, results.length - 1)] as Reply & { status?: unknown };
    return typeof result.status === 'number'
      ? reply(result, 200)
      : new Response(JSON.stringify(result), { status: 200 });
  }) as unknown as typeof fetch;
  const of = (method: string) => calls.filter((c) => c.method === method);
  return { impl, calls, of };
}
const warnings: string[] = [];
const make = (
  fetchImpl: typeof fetch,
  extra: Partial<ConstructorParameters<typeof MicrosoftProvider>[0]> = {},
) =>
  new MicrosoftProvider({
    endpoint: ENDPOINT,
    apiKey: KEY,
    fetchImpl,
    sleep: async () => {},
    logger: { warn: (m) => warnings.push(m) },
    ...extra,
  });

async function failure(p: Promise<unknown>): Promise<AiProviderError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AiProviderError);
  return err as AiProviderError;
}

describe('MicrosoftProvider', () => {
  it('reads each page in order and makes a valid study set with the built-in rules', async () => {
    const a = azure({
      results: [{ status: 'running' }, CELL, done(['ENERGY', 'ATP: the energy of the cell'])],
    });
    const provider = make(a.impl);
    const input = upload(image(1), image(2));
    const data = normalizeStudyData(await provider.extract(input), {
      pages: input.pages,
      now: new Date('2026-12-23T00:00:00Z'),
    });
    expect(StudyDataSchema.safeParse(data).success).toBe(true);
    expect(data.pages.map((p) => p.extractedText.split('\n')[0])).toEqual([
      'CELL BIOLOGY',
      'ENERGY',
    ]);
    expect(data.definitions.map((d) => d.term)).toEqual(['Cell', 'Nucleus', 'ATP']);
    expect(data.warnings.map((w) => w.message)).toContain(BACKUP_NOTICE);
    expect(BACKUP_NOTICE).not.toMatch(/\bAI\b/);

    const posts = a.of('POST');
    expect(posts).toHaveLength(2);
    expect(posts[0]!.url).toBe(
      `${ENDPOINT}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=2024-11-30`,
    );
    expect(JSON.parse(posts[0]!.init.body as string)).toEqual({
      base64Source: image(1).data.toString('base64'),
    });
    for (const c of a.calls) {
      expect((c.init.headers as Record<string, string>)['Ocp-Apim-Subscription-Key']).toBe(KEY);
      expect(c.url).not.toContain(KEY);
    }
  });

  it('marks words Microsoft is unsure of', async () => {
    const raw = (await make(azure({ results: [done(['blurry'], 0.2)] }).impl).extract(
      upload(image(1)),
    )) as { pages: { extractedText: string; confidence: string }[] };
    expect(raw.pages[0]).toMatchObject({ extractedText: '[unclear]', confidence: 'low' });
  });

  it('deletes every result, also after a failure, and tries again when a delete fails', async () => {
    const a = azure({ results: [CELL, { status: 'failed' }], remove: [{ status: 500 }, {}] });
    const provider = make(a.impl);
    expect((await failure(provider.extract(upload(image(1), image(2))))).kind).toBe('upstream');
    await provider.cleanup;
    expect(a.of('DELETE').map((c) => /r\d/.exec(c.url)![0])).toEqual(['r1', 'r1', 'r2']);
  });

  it('logs a result it could not delete, without the key', async () => {
    warnings.length = 0;
    const a = azure({ remove: { status: 500 } });
    const provider = make(a.impl);
    await provider.extract(upload(image(1)));
    await provider.cleanup;
    expect(a.of('DELETE')).toHaveLength(3);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain(KEY);
  });

  it('steps aside for PDFs and photos over 4 MB without sending anything', async () => {
    const a = azure();
    const pdf = { ...image(1), kind: 'pdf', mimeType: 'application/pdf' };
    expect((await failure(make(a.impl).extract(upload(pdf)))).kind).toBe('upstream');
    const big = image(1, 4 * 1024 * 1024 + 1);
    expect((await failure(make(a.impl).extract(upload(big)))).kind).toBe('upstream');
    expect(a.calls).toHaveLength(0);
  });

  it('caps pages per UTC day and sends nothing when the whole upload does not fit', async () => {
    let now = new Date('2026-12-23T10:00:00Z');
    const a = azure();
    const provider = make(a.impl, { dailyPages: 3, now: () => now });
    await provider.extract(upload(image(1), image(2)));
    expect(provider.remaining()).toBe(1);
    expect((await failure(provider.extract(upload(image(1), image(2))))).kind).toBe('quota');
    expect(a.of('POST')).toHaveLength(2);
    now = new Date('2026-12-24T00:00:01Z');
    expect(provider.remaining()).toBe(3);
  });

  it('waits out the per-second limit, but not a used-up month', async () => {
    const short = azure({ post: [{ status: 429, headers: { 'retry-after': '1' } }, {}] });
    await make(short.impl).extract(upload(image(1)));
    expect(short.of('POST')).toHaveLength(2);

    const always = azure({ post: { status: 429 } });
    expect((await failure(make(always.impl).extract(upload(image(1))))).kind).toBe('quota');
    expect(always.of('POST')).toHaveLength(4);

    const long = azure({ post: { status: 429, headers: { 'retry-after': '86400' } } });
    expect((await failure(make(long.impl).extract(upload(image(1))))).kind).toBe('quota');
    const out = azure({
      post: { status: 403, body: { error: { message: 'Out of call volume quota.' } } },
    });
    expect((await failure(make(out.impl).extract(upload(image(1))))).kind).toBe('quota');
  });

  it.each([
    [401, 'upstream'],
    [403, 'upstream'],
    [503, 'busy'],
  ] as const)('maps HTTP %i to %s and never shows the key', async (status, kind) => {
    const a = azure({ post: { status, body: { error: { message: `bad key ${KEY}` } } } });
    const err = await failure(make(a.impl).extract(upload(image(1))));
    expect(err.kind).toBe(kind);
    expect(err.upstreamStatus).toBe(status);
    expect(err.message).not.toContain(KEY);
  });

  it('never sends the key to an address on another server', async () => {
    const a = azure({ post: { headers: { 'operation-location': 'https://evil.example/r1' } } });
    expect((await failure(make(a.impl).extract(upload(image(1))))).kind).toBe('bad_output');
    expect(a.calls.map((c) => c.method)).toEqual(['POST']);
  });

  it('no text at all → bad_output, so the next reader has a look', async () => {
    const a = azure({ results: [done([])] });
    expect((await failure(make(a.impl).extract(upload(image(1))))).kind).toBe('bad_output');
  });

  it('gives up at its time limit, and at once when the student leaves', async () => {
    const running = azure({ results: [{ status: 'running' }] });
    const sleep = () => new Promise<void>((r) => setTimeout(r, 5));
    const slow = make(running.impl, { timeoutMs: 40, sleep });
    expect((await failure(slow.extract(upload(image(1))))).kind).toBe('timeout');

    const controller = new AbortController();
    const pending = make(running.impl, { sleep }).extract(upload(image(1)), {
      signal: controller.signal,
    });
    controller.abort();
    expect((await failure(pending)).kind).toBe('aborted');
  });
});

it('Microsoft gets more time for more pages, up to a minute', () => {
  expect([1, 5, 10, 30].map(microsoftTimeoutMs)).toEqual([24_000, 40_000, 60_000, 60_000]);
});

it('an answer that can’t become a study set makes room for the next reader', async () => {
  const raw = async (answer: unknown) =>
    usable({ name: 'x', extract: async () => answer }).extract(upload(image(1)));
  expect((await failure(raw({ title: 'no pages' }))).kind).toBe('bad_output');
  expect((await failure(raw('text'))).kind).toBe('bad_output');
  await expect(raw(aiAnswer(1))).resolves.toEqual(aiAnswer(1));
});

describe('Microsoft in the config and the chain', () => {
  const both = { AZURE_DOCUMENT_ENDPOINT: ENDPOINT, AZURE_DOCUMENT_KEY: KEY };
  const named = (name: string): AiProvider => ({ name, extract: async () => name });
  const log = { warn: () => {} };

  it('is off unless both the endpoint and the key are set', () => {
    expect(loadConfig({}).microsoft).toBeNull();
    expect(loadConfig({ AZURE_DOCUMENT_KEY: KEY }).microsoft).toBeNull();
    const half = loadConfig({ AZURE_DOCUMENT_ENDPOINT: ENDPOINT });
    expect(half.microsoft).toBeNull();
    expect(half.aiConfigured).toBe(false);
    const on = loadConfig(both);
    expect(on.microsoft).toEqual({ endpoint: ENDPOINT, apiKey: KEY, dailyPages: 15 });
    expect(on.aiConfigured).toBe(true);
  });

  it.each(['http://my-notes.cognitiveservices.azure.com', 'https://evil.example', 'my-notes'])(
    'refuses the endpoint %s',
    (endpoint) => {
      expect(() => loadConfig({ ...both, AZURE_DOCUMENT_ENDPOINT: endpoint })).toThrow(
        /AZURE_DOCUMENT_ENDPOINT/,
      );
    },
  );

  it('comes after Cloudflare and before the local reader', () => {
    const config = loadConfig({ ...both, GEMINI_API_KEY: 'g' });
    const backups = { cloudflare: named('cloudflare'), microsoft: named('microsoft') };
    expect(createDefaultProvider(config, named('local'), log, backups)!.name).toBe(
      'gemini>gemini>gemini>gemini-next-minute>cloudflare>microsoft>local',
    );
    expect(createAfterQuotaProvider(config, backups, named('local'), log)!.name).toBe(
      'cloudflare>microsoft>local',
    );
  });

  it('is built from the config only when set', () => {
    expect(createDefaultProvider(loadConfig(both), named('local'), log)!.name).toBe(
      'microsoft>local',
    );
    expect(createDefaultProvider(loadConfig({ GEMINI_API_KEY: 'g' }), null, log)!.name).toBe(
      'gemini>gemini>gemini>gemini-next-minute',
    );
  });

  it('a safety stop before it still stops the chain', async () => {
    let asked = false;
    const blocked: AiProvider = {
      name: 'cloudflare',
      extract: async () => {
        throw new AiProviderError('blocked', 'safety');
      },
    };
    const microsoft: AiProvider = {
      name: 'microsoft',
      extract: async () => {
        asked = true;
      },
    };
    const p = createDefaultProvider(testConfig(), null, log, { cloudflare: blocked, microsoft })!;
    expect((await failure(p.extract(upload(image(1))))).kind).toBe('blocked');
    expect(asked).toBe(false);
  });

  it('never tells the browser the key or the endpoint', async () => {
    const app = createApp({ config: testConfig(both), logger: silentLogger, clientDist: null });
    for (const path of ['/api/config', '/api/health']) {
      const res = await request(app).get(path);
      expect(res.body.aiConfigured).toBe(true);
      expect(res.text).not.toMatch(/azure|secret/i);
    }
  });
});
