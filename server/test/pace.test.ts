import { describe, expect, it } from 'vitest';
import { pacedLinks } from '../src/app.js';
import { FallbackProvider } from '../src/ai/fallback.js';
import { GeminiProvider, restAfterLimit } from '../src/ai/gemini.js';
import { ModelPace, PaceGroup } from '../src/ai/pace.js';
import { AiProviderError, type AiProvider, type ExtractionInput } from '../src/ai/provider.js';
import { ApiError } from '@google/genai';

const input: ExtractionInput = { files: [], pages: [] };
const quiet = { warn: () => {} };

function chain(perMinute: number, answers: Partial<Record<string, () => unknown>> = {}) {
  let now = 0;
  const asked: string[] = [];
  const models = ['main', 'second', 'third'].map((name) => {
    const pace = new ModelPace(perMinute, () => now);
    const provider: AiProvider = {
      name,
      async extract() {
        pace.take();
        asked.push(name);
        return answers[name] ? answers[name]() : name;
      },
    };
    return { provider, pace };
  });
  const slept: number[] = [];
  const links = pacedLinks(models, async (ms) => {
    slept.push(ms);
    now += ms;
  });
  const local: AiProvider = { name: 'local', extract: async () => 'local' };
  const provider = new FallbackProvider([...links, { provider: local, remote: false }], quiet);
  return { provider, asked, slept, models, tick: (ms: number) => (now += ms) };
}

describe('pacing per model', () => {
  it('counts requests in a sliding minute', () => {
    let now = 0;
    const pace = new ModelPace(2, () => now);
    expect([pace.take(), pace.take(), pace.take()]).toEqual([true, true, false]);
    now = 59_999;
    expect(pace.room()).toBe(0);
    now = 60_000;
    expect(pace.room()).toBe(2);
  });

  it('goes straight to the next model when one is full, and waits when all are', async () => {
    const { provider, asked, slept, tick } = chain(1);
    expect(await provider.extract(input)).toBe('main');
    tick(20_000);
    expect(await provider.extract(input)).toBe('second');
    expect(await provider.extract(input)).toBe('third');
    // The main model is free again 60 s after its request; the built-in reader is not needed.
    expect(await provider.extract(input)).toBe('main');
    expect(slept).toEqual([40_000]);
    expect(asked).toEqual(['main', 'second', 'third', 'main']);
  });

  it('does not wait longer than 45 seconds', async () => {
    const { provider, slept } = chain(1);
    for (let i = 0; i < 3; i++) await provider.extract(input);
    expect(await provider.extract(input)).toBe('local');
    expect(slept).toEqual([]);
  });

  it('skips a model that said its limit is reached, for a while', async () => {
    const { provider, models, asked, tick } = chain(5);
    models[0]!.pace.rest(30_000);
    expect(await provider.extract(input)).toBe('second');
    tick(30_000);
    expect(await provider.extract(input)).toBe('main');
    for (const m of models) m.pace.rest(30_000);
    expect(await provider.extract(input)).toBe('local');
    expect(asked).toEqual(['second', 'main']);
  });

  it('a safety stop still ends everything, also in the waiting link', async () => {
    const stop = () => {
      throw new AiProviderError('blocked', 'SAFETY');
    };
    const first = chain(5, { main: stop });
    await expect(first.provider.extract(input)).rejects.toMatchObject({ kind: 'blocked' });
    expect(first.asked).toEqual(['main']);
    let calls = 0;
    const later = chain(1, { main: () => (++calls === 1 ? 'main' : stop()) });
    await later.provider.extract(input);
    later.tick(20_000);
    await later.provider.extract(input);
    await later.provider.extract(input);
    await expect(later.provider.extract(input)).rejects.toMatchObject({ kind: 'blocked' });
  });

  it('knows when the nth further read can start', () => {
    let now = 0;
    const [a, b] = [new ModelPace(1, () => now), new ModelPace(1, () => now)];
    const group = new PaceGroup([a, b]);
    a.take();
    now = 10_000;
    expect(group.opensInMs(1)).toBe(0);
    b.take();
    expect([1, 2, 3].map((n) => group.opensInMs(n))).toEqual([50_000, 60_000, 110_000]);
    // Early in a busy time few requests were sent: all the room counts for each minute after.
    const fresh = new ModelPace(12, () => now);
    fresh.take();
    expect([11, 12, 13, 24].map((n) => new PaceGroup([fresh]).opensInMs(n))).toEqual([
      0, 60_000, 60_000, 120_000,
    ]);
    a.rest(1_000);
    b.rest(1_000);
    expect(group.room()).toBe(Infinity); // nothing to pace: the next readers have the turn
  });
});

describe('Gemini requests are counted', () => {
  it('retries included; no retry when the minute is full', async () => {
    const pace = new ModelPace(2);
    let calls = 0;
    const gemini = new GeminiProvider({
      apiKey: 'k',
      model: 'm',
      sleep: async () => {},
      mayRequest: () => pace.take(),
      client: {
        generateContent: async () => {
          calls += 1;
          throw new ApiError({ status: 503, message: 'high demand' });
        },
      },
    });
    await expect(gemini.extract(input)).rejects.toMatchObject({ kind: 'busy' });
    expect(calls).toBe(2);
  });

  it('a 429 reports how long to leave the model alone', async () => {
    const rests: number[] = [];
    const gemini = new GeminiProvider({
      apiKey: 'k',
      model: 'm',
      onLimit: (ms) => rests.push(ms),
      client: {
        generateContent: async () => {
          throw new ApiError({
            status: 429,
            message: 'RESOURCE_EXHAUSTED {"retryDelay":"23s"}',
          });
        },
      },
    });
    await expect(gemini.extract(input)).rejects.toMatchObject({ kind: 'quota' });
    expect(rests).toEqual([23_000]);
    expect(
      restAfterLimit('quotaId: GenerateRequestsPerDayPerProjectPerModel, retryDelay: 5s'),
    ).toBe(1_800_000);
    expect(restAfterLimit('Please retry in 7.5s.')).toBe(7_500);
    expect(restAfterLimit('no idea')).toBe(60_000);
  });
});
