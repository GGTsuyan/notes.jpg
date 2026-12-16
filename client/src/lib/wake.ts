import { useSyncExternalStore } from 'react';

/**
 * Free hosting stops an idle server; the first request afterwards waits about a minute. This
 * tracks "the server is waking up" so the page can say so, and retries requests that hit a
 * server that isn't ready yet.
 */

let reasons = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Marks the server as waking until the returned function is called (safe to call twice). */
export function beginWake(): () => void {
  let ended = false;
  reasons += 1;
  emit();
  return () => {
    if (ended) return;
    ended = true;
    reasons -= 1;
    emit();
  };
}

export const isWaking = () => reasons > 0;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** True while the server looks asleep or is starting. */
export function useServerWaking(): boolean {
  return useSyncExternalStore(subscribe, isWaking, () => false);
}

/** Waits before retry 1, 2, … (ms): about 90 s in total. Tests set `delaysMs = []` to disable retries. */
export const wakeConfig: { delaysMs: readonly number[]; warmup: boolean } = {
  /** Ask /api/health when the app opens (tests turn this off so they control every request). */
  warmup: true,
  delaysMs: [3_000, 5_000, ...Array<number>(10).fill(8_000)],
};

const sleepFor = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** A gateway answer from the host (HTML/plain page), not one of our own JSON errors. */
function isHostGatewayError(res: Response): boolean {
  if (res.status !== 502 && res.status !== 503 && res.status !== 504) return false;
  return !(res.headers.get('content-type') ?? '').includes('application/json');
}

export interface WakeFetchOptions {
  delaysMs?: readonly number[];
  sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
}

/**
 * `fetch` that waits for a sleeping server: retries on a network failure or a bare 502/503/504
 * from the host, never on our own JSON errors (busy, quota, validation…). Offline = no retry.
 * The same request is re-sent (bodies are FormData or strings).
 */
export async function fetchWithWake(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit = {},
  { delaysMs = wakeConfig.delaysMs, sleep = sleepFor }: WakeFetchOptions = {},
): Promise<Response> {
  let end: (() => void) | undefined;
  try {
    for (let attempt = 0; ; attempt++) {
      const delay = delaysMs[attempt];
      try {
        const res = await fetchImpl(input, init);
        if (delay === undefined || !isHostGatewayError(res)) return res;
      } catch (err) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (init.signal?.aborted || delay === undefined || offline) throw err;
      }
      end ??= beginWake();
      await sleep(delay, init.signal);
    }
  } finally {
    end?.();
  }
}

/**
 * On page load: ask `/api/health`. If it hasn't answered after `slowAfterMs`, show the waking
 * line and keep asking until it does (or `giveUpMs`). Returns a stop function.
 */
export function startWarmup({
  fetchImpl = fetch,
  slowAfterMs = 2_500,
  pollMs = 3_000,
  giveUpMs = 180_000,
}: { fetchImpl?: typeof fetch; slowAfterMs?: number; pollMs?: number; giveUpMs?: number } = {}) {
  let stopped = false;
  let end: (() => void) | undefined;
  const started = Date.now();
  const slow = setTimeout(() => {
    if (!stopped) end ??= beginWake();
  }, slowAfterMs);
  let poll: ReturnType<typeof setTimeout> | undefined;

  const finish = () => {
    stopped = true;
    clearTimeout(slow);
    clearTimeout(poll);
    end?.();
  };
  const ask = async () => {
    try {
      const res = await fetchImpl('/api/health', { cache: 'no-store' });
      if (res.ok && (res.headers.get('content-type') ?? '').includes('application/json')) {
        return finish();
      }
    } catch {
      // Not up yet.
    }
    if (stopped) return;
    if (Date.now() - started > giveUpMs) return finish();
    poll = setTimeout(() => void ask(), pollMs);
  };
  void ask();
  return finish;
}
