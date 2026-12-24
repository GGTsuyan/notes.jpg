import { describe, expect, it, vi } from 'vitest';
import { createAfterQuotaProvider, createDefaultProvider } from '../src/app.js';
import {
  buildCloudflareBody,
  CloudflareProvider,
  JSON_SHAPE,
  parseModelJson,
} from '../src/ai/cloudflare.js';
import { GeminiProvider } from '../src/ai/gemini.js';
import { AiProviderError, type AiProvider, type ExtractionInput } from '../src/ai/provider.js';
import { loadConfig } from '../src/config.js';

import { aiAnswer } from './helpers.js';

const TOKEN = 'cf-secret-token-123';
const ACCOUNT = 'a'.repeat(32);

const image = (page: number) => ({
  kind: 'image' as const,
  mimeType: 'image/jpeg' as const,
  data: Buffer.from(`jpeg-${page}`),
  sourceName: `page${page}.jpg`,
  firstPage: page,
  pageCount: 1,
});
const input = {
  files: [image(1), image(2)],
  pages: [
    { pageNumber: 1, sourceName: 'a.jpg' },
    { pageNumber: 2, sourceName: 'b.jpg' },
  ],
} as unknown as ExtractionInput;
const pdfInput = {
  files: [{ ...image(1), kind: 'pdf', mimeType: 'application/pdf' }],
  pages: [{ pageNumber: 1 }],
} as unknown as ExtractionInput;

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const answer = (content: unknown, finish = 'stop') => ({
  choices: [{ message: { content }, finish_reason: finish }],
});
const make = (
  fetchImpl: typeof fetch,
  extra: Partial<ConstructorParameters<typeof CloudflareProvider>[0]> = {},
) => new CloudflareProvider({ accountId: ACCOUNT, apiToken: TOKEN, fetchImpl, ...extra });

async function failure(p: Promise<unknown>): Promise<AiProviderError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AiProviderError);
    return err as AiProviderError;
  }
  throw new Error('expected a failure');
}

describe('buildCloudflareBody', () => {
  it('sends the system prompt with the JSON shape, one label + data URL per page, JSON mode', () => {
    const body = buildCloudflareBody(input, '@cf/x/y', 4000);
    expect(body.model).toBe('@cf/x/y');
    expect(body.max_tokens).toBe(4000);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0]!.content).toContain(JSON_SHAPE);
    const parts = body.messages[1]!.content as {
      type: string;
      text?: string;
      image_url?: { url: string };
    }[];
    expect(parts[0]!.text).toContain('2 pages');
    const images = parts.filter((p) => p.type === 'image_url').map((p) => p.image_url!.url);
    expect(images).toEqual([
      `data:image/jpeg;base64,${Buffer.from('jpeg-1').toString('base64')}`,
      `data:image/jpeg;base64,${Buffer.from('jpeg-2').toString('base64')}`,
    ]);
    expect(parts.some((p) => p.text?.startsWith('Page 2 (page2.jpg)'))).toBe(true);
  });
});

describe('parseModelJson', () => {
  it('parses plain JSON, fenced JSON and JSON with text around it', () => {
    expect(parseModelJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseModelJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseModelJson('Here you go: {"a":3} done')).toEqual({ a: 3 });
  });
  it('rejects non-JSON as bad_output', () => {
    expect(() => parseModelJson('sorry, I cannot')).toThrow(/not valid JSON/);
  });
});

describe('CloudflareProvider', () => {
  it('posts to the account chat endpoint with the bearer token and returns the parsed JSON', async () => {
    const f = fakeFetch(200, answer('{"title":"Waves"}'));
    await expect(make(f.impl).extract(input)).resolves.toEqual({ title: 'Waves' });
    expect(f.calls[0]!.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`,
    );
    expect((f.calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('accepts content that is already an object', async () => {
    const f = fakeFetch(200, answer({ title: 'Obj' }));
    await expect(make(f.impl).extract(input)).resolves.toEqual({ title: 'Obj' });
  });

  it('steps aside for PDFs without calling Cloudflare', async () => {
    const f = fakeFetch(200, answer('{}'));
    const err = await failure(make(f.impl).extract(pdfInput));
    expect(err.kind).toBe('upstream');
    expect(f.calls).toHaveLength(0);
  });

  it.each([
    [429, { errors: [{ code: 3040, message: 'rate' }] }, 'quota'],
    [400, { errors: [{ code: 4006, message: 'daily free allocation used' }] }, 'quota'],
    [503, { errors: [{ code: 3043, message: 'overloaded' }] }, 'busy'],
    [401, { errors: [{ code: 10000, message: 'Authentication error' }] }, 'upstream'],
  ] as const)('maps HTTP %i to %s', async (status, body, kind) => {
    const err = await failure(make(fakeFetch(status, body).impl).extract(input));
    expect(err.kind).toBe(kind);
    expect(err.upstreamStatus).toBe(status);
  });

  it('maps a truncated answer to too_long and an empty one to bad_output', async () => {
    expect(
      (await failure(make(fakeFetch(200, answer('{"a":', 'length')).impl).extract(input))).kind,
    ).toBe('too_long');
    expect((await failure(make(fakeFetch(200, answer('')).impl).extract(input))).kind).toBe(
      'bad_output',
    );
  });

  it('never puts the token in error messages', async () => {
    const leaky = (async () => {
      throw new Error(`connect failed for Bearer ${TOKEN}`);
    }) as unknown as typeof fetch;
    const err = await failure(make(leaky).extract(input));
    expect(err.kind).toBe('busy');
    expect(err.message).not.toContain(TOKEN);
  });

  it('keeps a daily cap (UTC day) and steps aside with quota once it is reached', async () => {
    let now = new Date('2026-12-17T10:00:00Z');
    const f = fakeFetch(200, answer('{}'));
    const p = make(f.impl, { dailyLimit: 2, now: () => now });
    await p.extract(input);
    await p.extract(input);
    expect((await failure(p.extract(input))).kind).toBe('quota');
    expect(f.calls).toHaveLength(2);
    now = new Date('2026-12-18T00:00:01Z');
    expect(p.remaining()).toBe(2);
    await p.extract(input);
    expect(f.calls).toHaveLength(3);
  });

  it('counts a failed call against the cap', async () => {
    const p = make(fakeFetch(500, {}).impl, { dailyLimit: 1 });
    expect((await failure(p.extract(input))).kind).toBe('busy');
    expect(p.remaining()).toBe(0);
  });

  it('reports aborted when the client leaves', async () => {
    const controller = new AbortController();
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_resolve, reject) =>
        init.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
      )) as unknown as typeof fetch;
    const pending = make(hang).extract(input, { signal: controller.signal });
    controller.abort();
    expect((await failure(pending)).kind).toBe('aborted');
  });
});

describe('config and provider chain', () => {
  const base = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;

  it('is off unless both the account id and the token are set', () => {
    expect(loadConfig({ ...base, CLOUDFLARE_API_TOKEN: TOKEN }).cloudflare).toBeNull();
    expect(loadConfig({ ...base, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }).cloudflare).toBeNull();
    const cf = loadConfig({
      ...base,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_API_TOKEN: TOKEN,
    }).cloudflare;
    expect(cf).toMatchObject({
      accountId: ACCOUNT,
      model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
      dailyLimit: 20,
    });
  });

  it('rejects a malformed account id', () => {
    expect(() =>
      loadConfig({ ...base, CLOUDFLARE_ACCOUNT_ID: 'nope', CLOUDFLARE_API_TOKEN: TOKEN }),
    ).toThrow(/CLOUDFLARE_ACCOUNT_ID/);
  });

  const named = (name: string): AiProvider => ({ name, extract: async () => name });

  it('orders Gemini models, then Cloudflare, then the local reader', () => {
    const config = loadConfig({
      ...base,
      GEMINI_API_KEY: 'g',
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_API_TOKEN: TOKEN,
    });
    const p = createDefaultProvider(
      config,
      named('local'),
      { warn: () => {} },
      { cloudflare: named('cloudflare'), microsoft: null },
    );
    expect(p!.name).toBe('gemini>gemini>gemini>gemini-next-minute>cloudflare>local');
  });

  it('a recitation stop skips the backup Gemini models in the default chain', async () => {
    const seen: string[] = [];
    const spy = vi.spyOn(GeminiProvider.prototype, 'extract').mockImplementation(async () => {
      seen.push('gemini');
      throw new AiProviderError('recitation', 'Response stopped: RECITATION');
    });
    try {
      const config = loadConfig({ ...base, GEMINI_API_KEY: 'g' });
      const cloudflare = { name: 'cloudflare', extract: async () => aiAnswer(1) };
      const p = createDefaultProvider(
        config,
        named('local'),
        { warn: () => {} },
        { cloudflare, microsoft: null },
      );
      await expect(p!.extract(input)).resolves.toEqual(aiAnswer(1));
      expect(seen).toEqual(['gemini']);
    } finally {
      spy.mockRestore();
    }
  });

  it('uses Cloudflare alone (then local) when there is no Gemini key', () => {
    const config = loadConfig({
      ...base,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_API_TOKEN: TOKEN,
    });
    expect(
      createDefaultProvider(
        config,
        named('local'),
        { warn: () => {} },
        { cloudflare: named('cloudflare'), microsoft: null },
      )!.name,
    ).toBe('cloudflare>local');
    expect(
      createDefaultProvider(
        loadConfig(base),
        named('local'),
        { warn: () => {} },
        { cloudflare: null, microsoft: null },
      ),
    ).toBeNull();
  });

  it('after the daily Gemini quota: Cloudflare, then local', async () => {
    const cloudflare = { name: 'cloudflare', extract: async () => aiAnswer(1) };
    const p = createAfterQuotaProvider(
      loadConfig(base),
      { cloudflare, microsoft: null },
      named('local'),
      { warn: () => {} },
    );
    expect(p!.name).toBe('cloudflare>local');
    await expect(p!.extract(input)).resolves.toEqual(aiAnswer(1));
    expect(
      createAfterQuotaProvider(
        loadConfig(base),
        { cloudflare: null, microsoft: null },
        named('local'),
      )!.name,
    ).toBe('local');
    expect(
      createAfterQuotaProvider(loadConfig(base), { cloudflare: null, microsoft: null }, null),
    ).toBeNull();
  });
});
