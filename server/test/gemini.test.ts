import {
  ApiError,
  FinishReason,
  GenerateContentResponse,
  type GenerateContentParameters,
  type Part,
} from '@google/genai';
import { describe, expect, it } from 'vitest';
import { GeminiProvider, parseResponse, redact } from '../src/ai/gemini.js';
import { AiProviderError } from '../src/ai/provider.js';
import { buildGeminiRequest, SYSTEM_INSTRUCTION } from '../src/ai/request.js';
import { EXTRACTION_RESPONSE_SCHEMA } from '../src/ai/schema.js';
import type { PreparedUpload } from '../src/upload/prepare.js';

const input: PreparedUpload = {
  files: [
    {
      sourceName: 'one.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from('jpeg-1'),
      pageCount: 1,
      firstPage: 1,
    },
    {
      sourceName: 'lecture.pdf',
      kind: 'pdf',
      mimeType: 'application/pdf',
      data: Buffer.from('%PDF-fake'),
      pageCount: 3,
      firstPage: 2,
    },
    {
      sourceName: 'last.png',
      kind: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from('jpeg-2'),
      pageCount: 1,
      firstPage: 5,
    },
  ],
  pages: [1, 2, 3, 4, 5].map((n) => ({ pageNumber: n, sourceName: `p${n}` })),
};

function response(text: string, finishReason: FinishReason = FinishReason.STOP) {
  const res = new GenerateContentResponse();
  res.candidates = [{ content: { role: 'model', parts: [{ text }] }, finishReason }];
  return res;
}

describe('buildGeminiRequest', () => {
  it('builds one request with labelled parts in page order', () => {
    const req = buildGeminiRequest(input, { model: 'gemini-3.5-flash-lite' });
    expect(req.model).toBe('gemini-3.5-flash-lite');
    const contents = req.contents as Array<{ role: string; parts: Part[] }>;
    expect(contents).toHaveLength(1);
    const parts = contents[0]!.parts;
    const summary = parts.map((p) =>
      p.text !== undefined ? `text:${p.text}` : `data:${p.inlineData?.mimeType}`,
    );
    expect(summary).toEqual([
      expect.stringMatching(/^text:The student uploaded 5 pages.*exactly 5 entries/),
      'text:Page 1 (one.jpg):',
      'data:image/jpeg',
      expect.stringMatching(/^text:Pages 2–4 \(lecture\.pdf, PDF with 3 pages/),
      'data:application/pdf',
      'text:Page 5 (last.png):',
      'data:image/jpeg',
      'text:Now return the JSON object for these pages.',
    ]);
    expect(parts[2]!.inlineData!.data).toBe(Buffer.from('jpeg-1').toString('base64'));
    expect(parts[4]!.inlineData!.data).toBe(Buffer.from('%PDF-fake').toString('base64'));

    expect(req.config).toMatchObject({
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: EXTRACTION_RESPONSE_SCHEMA,
    });
    expect(req.config!.temperature).toBeLessThanOrEqual(0.3);
  });

  it('prompt covers the grounding, [unclear] and language rules', () => {
    expect(SYSTEM_INSTRUCTION).toMatch(/\[unclear\]/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Use ONLY facts that appear in the notes/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Taglish/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Do NOT translate/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Exactly 4 distinct choices/);
  });

  it('response schema is flat (no recursion) with a parentKey mind map', () => {
    const mindMapItem = EXTRACTION_RESPONSE_SCHEMA.properties!.mindMap!.items!;
    expect(Object.keys(mindMapItem.properties!)).toEqual(['key', 'label', 'parentKey']);
    expect(JSON.stringify(EXTRACTION_RESPONSE_SCHEMA)).not.toMatch(/\$ref|children/);
  });
});

describe('parseResponse', () => {
  it('parses JSON text (also inside a code fence)', () => {
    expect(parseResponse(response('{"a":1}'))).toEqual({ a: 1 });
    expect(parseResponse(response('```json\n{"a":2}\n```'))).toEqual({ a: 2 });
  });

  it('classifies blocks, truncation and junk', () => {
    const kind = (fn: () => unknown) => {
      try {
        fn();
      } catch (err) {
        return (err as AiProviderError).kind;
      }
      return 'none';
    };
    expect(kind(() => parseResponse(response('', FinishReason.SAFETY)))).toBe('blocked');
    expect(kind(() => parseResponse(response('{"a":', FinishReason.MAX_TOKENS)))).toBe('too_long');
    expect(kind(() => parseResponse(response('not json')))).toBe('bad_output');
    expect(kind(() => parseResponse(new GenerateContentResponse()))).toBe('bad_output');
    const blocked = new GenerateContentResponse();
    blocked.promptFeedback = { blockReason: 'PROHIBITED_CONTENT' as never };
    expect(kind(() => parseResponse(blocked))).toBe('blocked');
  });
});

describe('recitation vs safety', () => {
  const caught = (res: GenerateContentResponse) => {
    try {
      parseResponse(res);
    } catch (err) {
      return err as AiProviderError;
    }
    throw new Error('expected a failure');
  };

  it('RECITATION (published text copied too closely) is its own kind, not a safety block', () => {
    expect(caught(response('', FinishReason.RECITATION))).toMatchObject({
      kind: 'recitation',
      message: 'Response stopped: RECITATION',
    });
    // Partial text before the stop is never used.
    expect(caught(response('{"a":1}', FinishReason.RECITATION)).kind).toBe('recitation');
  });

  it.each([
    FinishReason.SAFETY,
    FinishReason.BLOCKLIST,
    FinishReason.PROHIBITED_CONTENT,
    FinishReason.SPII,
    FinishReason.IMAGE_SAFETY,
    FinishReason.IMAGE_PROHIBITED_CONTENT,
  ])('%s stays a safety block', (reason) => {
    expect(caught(response('', reason)).kind).toBe('blocked');
  });

  it('a blocked prompt stays a safety block, whatever the finish reason says', () => {
    const res = response('', FinishReason.RECITATION);
    res.promptFeedback = { blockReason: 'SAFETY' as never };
    expect(caught(res).kind).toBe('blocked');
  });
});

describe('GeminiProvider (fake SDK client, no network)', () => {
  const make = (
    generateContent: (p: GenerateContentParameters) => Promise<GenerateContentResponse>,
    timeoutMs = 5_000,
  ) =>
    new GeminiProvider({
      apiKey: 'secret-key-123',
      model: 'm',
      timeoutMs,
      client: { generateContent },
    });

  async function failure(provider: GeminiProvider, signal?: AbortSignal) {
    try {
      await provider.extract(input, { signal });
    } catch (err) {
      expect(err).toBeInstanceOf(AiProviderError);
      return err as AiProviderError;
    }
    throw new Error('expected failure');
  }

  it('sends the built request and returns parsed JSON', async () => {
    let seen: GenerateContentParameters | undefined;
    const provider = make(async (p) => {
      seen = p;
      return response('{"ok":true}');
    });
    expect(await provider.extract(input)).toEqual({ ok: true });
    expect(seen!.model).toBe('m');
    expect(seen!.config!.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('maps 429 / RESOURCE_EXHAUSTED to quota', async () => {
    const err = await failure(
      make(async () => {
        throw new ApiError({ status: 429, message: '{"error":{"status":"RESOURCE_EXHAUSTED"}}' });
      }),
    );
    expect(err.kind).toBe('quota');
  });

  it('maps other HTTP errors to upstream and never keeps the key in the message', async () => {
    const err = await failure(
      make(async () => {
        throw new ApiError({ status: 400, message: 'API key secret-key-123 not valid' });
      }),
    );
    expect(err.kind).toBe('upstream');
    expect(err.message).not.toContain('secret-key-123');
  });

  it('times out a request that never answers', async () => {
    const err = await failure(make(() => new Promise(() => {}), 50));
    expect(err.kind).toBe('timeout');
  });

  it('reports a client disconnect as aborted', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const err = await failure(
      make(() => new Promise(() => {})),
      controller.signal,
    );
    expect(err.kind).toBe('aborted');
  });
});

describe('GeminiProvider retries (fake SDK client, no network, no real waiting)', () => {
  const unavailable = () =>
    new ApiError({
      status: 503,
      message: '{"error":{"status":"UNAVAILABLE","message":"high demand"}}',
    });
  const waits: number[] = [];
  const make = (
    generateContent: (p: GenerateContentParameters) => Promise<GenerateContentResponse>,
    extra: Partial<ConstructorParameters<typeof GeminiProvider>[0]> = {},
  ) => {
    waits.length = 0;
    return new GeminiProvider({
      apiKey: 'secret-key-123',
      model: 'm',
      timeoutMs: 5_000,
      client: { generateContent },
      sleep: async (ms) => {
        waits.push(ms);
      },
      ...extra,
    });
  };

  it('retries a 503 and succeeds, with the default 1.5 s / 4 s schedule', async () => {
    let calls = 0;
    const provider = make(async () => {
      if (++calls < 3) throw unavailable();
      return response('{"ok":1}');
    });
    expect(await provider.extract(input)).toEqual({ ok: 1 });
    expect(calls).toBe(3);
    expect(waits).toEqual([1_500, 4_000]);
  });

  it('gives up after 2 retries with kind "busy"', async () => {
    let calls = 0;
    const provider = make(async () => {
      calls++;
      throw unavailable();
    });
    await expect(provider.extract(input)).rejects.toMatchObject({
      kind: 'busy',
      upstreamStatus: 503,
    });
    expect(calls).toBe(3);
  });

  it('retries a connection reset', async () => {
    let calls = 0;
    const provider = make(async () => {
      if (++calls === 1)
        throw Object.assign(new TypeError('fetch failed'), { cause: new Error('read ECONNRESET') });
      return response('{"ok":2}');
    });
    expect(await provider.extract(input)).toEqual({ ok: 2 });
    expect(calls).toBe(2);
  });

  it.each([
    ['429 quota', () => new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED' }), 'quota'],
    ['400', () => new ApiError({ status: 400, message: 'bad request' }), 'upstream'],
    ['500', () => new ApiError({ status: 500, message: 'internal' }), 'upstream'],
  ])('does not retry %s', async (_name, makeError, kind) => {
    let calls = 0;
    const provider = make(async () => {
      calls++;
      throw makeError();
    });
    await expect(provider.extract(input)).rejects.toMatchObject({ kind });
    expect(calls).toBe(1);
    expect(waits).toEqual([]);
  });

  it('does not retry a safety block', async () => {
    let calls = 0;
    const provider = make(async () => {
      calls++;
      return response('', FinishReason.SAFETY);
    });
    await expect(provider.extract(input)).rejects.toMatchObject({ kind: 'blocked' });
    expect(calls).toBe(1);
  });

  it('does not retry a recitation stop on the same model', async () => {
    let calls = 0;
    const provider = make(async () => {
      calls++;
      return response('', FinishReason.RECITATION);
    });
    await expect(provider.extract(input)).rejects.toMatchObject({ kind: 'recitation' });
    expect(calls).toBe(1);
  });

  it('retries stay inside the overall timeout budget', async () => {
    let calls = 0;
    const provider = new GeminiProvider({
      apiKey: 'k',
      model: 'm',
      timeoutMs: 60,
      retryDelaysMs: [10_000],
      client: {
        generateContent: async () => {
          calls++;
          throw unavailable();
        },
      },
    }); // real (jittered) sleep: the 60 ms budget cuts the 10 s wait short
    const started = Date.now();
    await expect(provider.extract(input)).rejects.toMatchObject({ kind: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(calls).toBe(1);
  });

  it('a client disconnect during the wait is "aborted", and retries can be disabled', async () => {
    const controller = new AbortController();
    const provider = make(async () => {
      throw unavailable();
    });
    const slow = new GeminiProvider({
      apiKey: 'k',
      model: 'm',
      retryDelaysMs: [10_000],
      client: {
        generateContent: async () => {
          throw unavailable();
        },
      },
    });
    setTimeout(() => controller.abort(), 20);
    await expect(slow.extract(input, { signal: controller.signal })).rejects.toMatchObject({
      kind: 'aborted',
    });
    const off = make(
      async () => {
        throw unavailable();
      },
      { retryDelaysMs: [] },
    );
    await expect(off.extract(input)).rejects.toMatchObject({ kind: 'busy' });
    void provider;
  });
});

describe('redact', () => {
  it('removes every occurrence of the secret', () => {
    expect(redact('k=abc and abc', 'abc')).toBe('k=[redacted] and [redacted]');
    expect(redact('nothing', undefined)).toBe('nothing');
  });
});
