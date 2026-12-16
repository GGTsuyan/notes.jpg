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
});
