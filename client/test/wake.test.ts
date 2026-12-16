import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithWake, isWaking, startWarmup, useServerWaking } from '../src/lib/wake';

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const gateway = (status: number) =>
  new Response('<html>waking</html>', { status, headers: { 'Content-Type': 'text/html' } });
const noSleep = vi.fn(async () => {});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  noSleep.mockClear();
});

describe('fetchWithWake', () => {
  it('retries a network failure and a bare 503 until the server answers', async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(gateway(503))
      .mockResolvedValueOnce(json(200, { ok: true }));
    const seen: boolean[] = [];
    noSleep.mockImplementation(async () => void seen.push(isWaking()));
    const res = await fetchWithWake(f, '/api/x', {}, { delaysMs: [1, 1, 1], sleep: noSleep });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
    expect(seen).toEqual([true, true]); // flagged as waking while waiting
    expect(isWaking()).toBe(false); // and cleared afterwards
  });

  it.each([
    [503, { error: { code: 'SERVER_BUSY', message: 'busy' } }],
    [429, { error: { code: 'QUOTA_EXCEEDED', message: 'q' } }],
    [400, { error: { code: 'BAD_REQUEST', message: 'b' } }],
    [500, {}],
  ])('never retries our own %s answers', async (status, body) => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(json(status, body));
    const res = await fetchWithWake(f, '/api/x', {}, { delaysMs: [1, 1], sleep: noSleep });
    expect(res.status).toBe(status);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last delay and returns/throws what it got', async () => {
    const f = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      fetchWithWake(f, '/api/x', {}, { delaysMs: [1, 1], sleep: noSleep }),
    ).rejects.toThrow('fetch failed');
    expect(f).toHaveBeenCalledTimes(3);
    expect(isWaking()).toBe(false);
    const g = vi.fn<typeof fetch>().mockResolvedValue(gateway(502));
    const res = await fetchWithWake(g, '/api/x', {}, { delaysMs: [1], sleep: noSleep });
    expect(res.status).toBe(502);
  });

  it('does not retry when aborted or offline', async () => {
    const controller = new AbortController();
    controller.abort();
    const f = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('x', 'AbortError'));
    await expect(
      fetchWithWake(f, '/api/x', { signal: controller.signal }, { delaysMs: [1], sleep: noSleep }),
    ).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);

    vi.stubGlobal('navigator', Object.create(navigator, { onLine: { value: false } }));
    const g = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'));
    await expect(
      fetchWithWake(g, '/api/x', {}, { delaysMs: [1], sleep: noSleep }),
    ).rejects.toThrow();
    expect(g).toHaveBeenCalledTimes(1);
  });
});

describe('startWarmup', () => {
  it('stays silent when the server answers quickly', async () => {
    vi.useFakeTimers();
    const f = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));
    const { result } = renderHook(() => useServerWaking());
    const stop = startWarmup({ fetchImpl: f });
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    expect(result.current).toBe(false);
    expect(f).toHaveBeenCalledWith('/api/health', { cache: 'no-store' });
    stop();
  });

  it('shows the waking state after 2.5 s and clears it when health answers', async () => {
    vi.useFakeTimers();
    let up = false;
    const f = vi.fn<typeof fetch>(async () => {
      if (!up) throw new TypeError('fetch failed');
      return json(200, { status: 'ok' });
    });
    const { result } = renderHook(() => useServerWaking());
    const stop = startWarmup({ fetchImpl: f, pollMs: 1_000 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(result.current).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(result.current).toBe(true);
    up = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
    expect(result.current).toBe(false);
    stop();
  });

  it('ignores a host HTML page that answers 200 (not our health JSON)', async () => {
    vi.useFakeTimers();
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
    const { result } = renderHook(() => useServerWaking());
    const stop = startWarmup({ fetchImpl: f, pollMs: 1_000 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    expect(result.current).toBe(true);
    stop();
    expect(isWaking()).toBe(false);
  });
});
