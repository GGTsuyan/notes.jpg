import { describe, expect, it } from 'vitest';
import { FallbackProvider } from '../src/ai/fallback.js';
import { AiProviderError, type AiProvider, type ExtractionInput } from '../src/ai/provider.js';

const input = { files: [], pages: [] } as unknown as ExtractionInput;
const log = { warn: () => {} };

function stub(name: string, result: () => unknown) {
  const calls: string[] = [];
  const provider: AiProvider = {
    name,
    async extract() {
      calls.push(name);
      return result();
    },
  };
  return { provider, calls };
}
const fail = (kind: ConstructorParameters<typeof AiProviderError>[0]) => () => {
  throw new AiProviderError(kind, `${kind} failure`);
};

describe('FallbackProvider', () => {
  it('returns the first answer and does not call the rest', async () => {
    const a = stub('a', () => 'A');
    const b = stub('b', () => 'B');
    const p = new FallbackProvider(
      [
        { provider: a.provider, remote: true },
        { provider: b.provider, remote: true },
      ],
      log,
    );
    await expect(p.extract(input)).resolves.toBe('A');
    expect(b.calls).toEqual([]);
  });

  it.each(['quota', 'busy', 'upstream', 'bad_output', 'too_long'] as const)(
    'moves to the next provider on %s',
    async (kind) => {
      const order: string[] = [];
      const a = stub('a', fail(kind));
      const b = stub('b', () => 'B');
      const p = new FallbackProvider(
        [
          { provider: a.provider, remote: true },
          { provider: b.provider, remote: true },
        ],
        log,
      );
      await expect(p.extract(input)).resolves.toBe('B');
      order.push(...a.calls, ...b.calls);
      expect(order).toEqual(['a', 'b']);
    },
  );

  it('falls through every Gemini model to the local reader', async () => {
    const g1 = stub('g1', fail('quota'));
    const g2 = stub('g2', fail('busy'));
    const local = stub('local', () => 'LOCAL');
    const p = new FallbackProvider(
      [
        { provider: g1.provider, remote: true },
        { provider: g2.provider, remote: true },
        { provider: local.provider, remote: false },
      ],
      log,
    );
    await expect(p.extract(input)).resolves.toBe('LOCAL');
    expect([...g1.calls, ...g2.calls, ...local.calls]).toEqual(['g1', 'g2', 'local']);
  });

  it('a timeout skips the remaining remote models and goes straight to local', async () => {
    const g1 = stub('g1', fail('timeout'));
    const g2 = stub('g2', () => 'G2');
    const local = stub('local', () => 'LOCAL');
    const p = new FallbackProvider(
      [
        { provider: g1.provider, remote: true },
        { provider: g2.provider, remote: true },
        { provider: local.provider, remote: false },
      ],
      log,
    );
    await expect(p.extract(input)).resolves.toBe('LOCAL');
    expect(g2.calls).toEqual([]);
  });

  it.each(['blocked', 'aborted'] as const)('stops the chain on %s', async (kind) => {
    const a = stub('a', fail(kind));
    const b = stub('b', () => 'B');
    const p = new FallbackProvider(
      [
        { provider: a.provider, remote: true },
        { provider: b.provider, remote: false },
      ],
      log,
    );
    await expect(p.extract(input)).rejects.toMatchObject({ kind });
    expect(b.calls).toEqual([]);
  });

  it('throws the last failure when everything fails', async () => {
    const p = new FallbackProvider(
      [
        { provider: stub('a', fail('quota')).provider, remote: true },
        { provider: stub('b', fail('upstream')).provider, remote: false },
      ],
      log,
    );
    await expect(p.extract(input)).rejects.toMatchObject({ kind: 'upstream' });
  });

  describe('recitation stop (published text)', () => {
    type Stub = ReturnType<typeof stub>;
    const chain = (g1: Stub, g2: Stub, g3: Stub, cloudflare: Stub, local: Stub | null) => {
      const warnings: string[] = [];
      const provider = new FallbackProvider(
        [
          { provider: g1.provider, remote: true, family: 'gemini' },
          { provider: g2.provider, remote: true, family: 'gemini' },
          { provider: g3.provider, remote: true, family: 'gemini' },
          { provider: cloudflare.provider, remote: true },
          ...(local ? [{ provider: local.provider, remote: false }] : []),
        ],
        { warn: (m) => warnings.push(m) },
      );
      return { provider, warnings };
    };
    const called = (...stubs: Stub[]) => stubs.flatMap((s) => s.calls);

    it('skips the other Gemini models and asks Cloudflare next', async () => {
      const g1 = stub('g1', fail('recitation'));
      const g2 = stub('g2', () => 'G2');
      const g3 = stub('g3', () => 'G3');
      const cf = stub('cf', () => 'CF');
      const local = stub('local', () => 'LOCAL');
      const { provider } = chain(g1, g2, g3, cf, local);
      await expect(provider.extract(input)).resolves.toBe('CF');
      expect(called(g1, g2, g3, cf, local)).toEqual(['g1', 'cf']);
    });

    it('also from a backup Gemini model, after the first one was busy', async () => {
      const g1 = stub('g1', fail('busy'));
      const g2 = stub('g2', fail('recitation'));
      const g3 = stub('g3', () => 'G3');
      const cf = stub('cf', () => 'CF');
      const { provider } = chain(g1, g2, g3, cf, null);
      await expect(provider.extract(input)).resolves.toBe('CF');
      expect(called(g1, g2, g3, cf)).toEqual(['g1', 'g2', 'cf']);
    });

    it.each(['quota', 'timeout', 'busy', 'upstream', 'too_long', 'bad_output'] as const)(
      'ends with the local reader when Cloudflare fails too (%s)',
      async (kind) => {
        const unused = stub('g', () => 'G');
        const cf = stub('cf', fail(kind));
        const local = stub('local', () => 'LOCAL');
        const { provider } = chain(stub('g1', fail('recitation')), unused, unused, cf, local);
        await expect(provider.extract(input)).resolves.toBe('LOCAL');
        expect(called(unused, cf, local)).toEqual(['cf', 'local']);
      },
    );

    it('when nobody answers it reports the recitation stop and logs the last failure', async () => {
      const unused = stub('g', () => 'G');
      const { provider, warnings } = chain(
        stub('g1', fail('recitation')),
        unused,
        unused,
        stub('cf', fail('quota')),
        stub('local', fail('upstream')),
      );
      await expect(provider.extract(input)).rejects.toMatchObject({ kind: 'recitation' });
      expect(warnings.at(-1)).toContain('upstream failure');
    });

    it.each(['blocked', 'aborted'] as const)('a later %s still stops the chain', async (kind) => {
      const unused = stub('g', () => 'G');
      const local = stub('local', () => 'LOCAL');
      const { provider } = chain(
        stub('g1', fail('recitation')),
        unused,
        unused,
        stub('cf', fail(kind)),
        local,
      );
      await expect(provider.extract(input)).rejects.toMatchObject({ kind });
      expect(local.calls).toEqual([]);
    });
  });

  it('starts no further outside reader once the waiting budget is used (D98)', async () => {
    let now = 0;
    const slow = (name: string, ms: number) =>
      stub(name, () => {
        now += ms;
        throw new AiProviderError('busy', 'slow failure');
      });
    const run = async (firstMs: number) => {
      now = 0;
      const [a, b] = [slow('a', firstMs), slow('b', 60)];
      const c = stub('c', () => 'C');
      const local = stub('local', () => 'LOCAL');
      const links = [a, b, c].map((s) => ({ provider: s.provider, remote: true }));
      const p = new FallbackProvider(
        [...links, { provider: local.provider, remote: false }],
        log,
        90,
        () => now,
      );
      return [await p.extract(input), [...a.calls, ...b.calls, ...c.calls]];
    };
    expect(await run(10)).toEqual(['C', ['a', 'b', 'c']]); // 70 used: c still starts
    expect(await run(89)).toEqual(['LOCAL', ['a', 'b']]); // b starts at 89; c would start at 149
    expect(await run(95)).toEqual(['LOCAL', ['a']]);
  });
});
