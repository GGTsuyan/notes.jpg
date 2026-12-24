import { ApiErrorBodySchema, QueueStatusSchema, type QueueStatus } from '@notes-jpg/shared';
import { fetchWithWake } from './wake';

/**
 * The waiting line for reading notes (D108), seen from the app: take a place, ask every two seconds,
 * and send the pages only when it is their turn. A place the server no longer knows (it restarted, or
 * the phone slept too long) is simply taken again.
 */
export type WaitInfo =
  /** Waiting for a turn; nothing was sent yet. */
  | { kind: 'line'; position: number; seconds: number }
  /** The pages are at the built-in reader, with this many uploads before them. */
  | { kind: 'builtIn'; ahead: number; seconds: number };

/** Timings, changed by tests. */
export const lineConfig = {
  askEveryMs: 2_000,
  watchEveryMs: 3_000,
  /** How long busy exports and imports are tried again before an error is shown. */
  busyGiveUpMs: 5 * 60_000,
  /** Shortest wait before trying again. */
  busyMinMs: 2_000,
};

/** Waits; ends early when the page becomes visible again, as phones pause timers in between. */
export function pause(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    const end = (then: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      document.removeEventListener('visibilitychange', onVisible);
      then();
    };
    const onAbort = () => end(() => reject(signal!.reason as Error));
    const onVisible = () => {
      if (document.visibilityState === 'visible') end(resolve);
    };
    const timer = setTimeout(() => end(resolve), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisible);
  });
}

/** `Retry-After` in ms, or undefined. */
export function retryAfterMs(res: Response): number | undefined {
  const seconds = Number(res.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/** The error code of one of our own answers; the answer can still be read afterwards. */
async function errorCode(res: Response): Promise<string | undefined> {
  try {
    const parsed = ApiErrorBodySchema.safeParse(await res.clone().json());
    return parsed.success ? parsed.data.error.code : undefined;
  } catch {
    return undefined;
  }
}

async function readStatus(res: Response): Promise<QueueStatus | null> {
  try {
    const parsed = QueueStatusSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface LineOptions {
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
  onWait?: (wait: WaitInfo | null) => void;
}

const placeUrl = (id: string) => `/api/queue/${encodeURIComponent(id)}`;

/** Tells the server that the place is free again. Nobody waits for the answer. */
function leave(id: string, fetchImpl: typeof fetch): void {
  void Promise.resolve()
    .then(() => fetchImpl(placeUrl(id), { method: 'DELETE', keepalive: true }))
    .catch(() => undefined);
}

/** Joining too often in a minute is waited out this many times. */
const MAX_JOIN_WAITS = 3;

/**
 * Waits for a turn. Resolves with the place to send along, with `undefined` when the upload should
 * just be tried (its answer explains better what is wrong), or with the refusal of a full line or a
 * used-up limit. Rejects when the server can't be reached or the signal aborts.
 */
export async function waitForTurn(
  bytes: number,
  { signal, fetchImpl, onWait }: LineOptions,
): Promise<string | undefined | Response> {
  let id: string | undefined;
  try {
    for (let joinWaits = 0; ;) {
      const res = id
        ? await fetchWithWake(fetchImpl, placeUrl(id), { signal, cache: 'no-store' })
        : await fetchWithWake(fetchImpl, '/api/queue', {
            method: 'POST',
            body: JSON.stringify({ bytes }),
            signal,
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          });
      if (id && res.status === 404) {
        id = undefined;
        continue;
      }
      if (!id && !res.ok) {
        if ((await errorCode(res)) === 'LINE_FULL') return res;
        if (res.status !== 429) return undefined;
        const wait = retryAfterMs(res) ?? 10_000;
        if (wait > 90_000 || joinWaits++ >= MAX_JOIN_WAITS) return res;
        await pause(wait, signal);
        continue;
      }
      const status = res.ok ? await readStatus(res) : null;
      signal?.throwIfAborted();
      // A strange answer to a question is asked again; to joining, the upload is just tried.
      if (!status && !id) return undefined;
      if (status) {
        id = status.id;
        if (status.state !== 'waiting') {
          onWait?.(null);
          const place = id;
          id = undefined; // its turn: nothing to give back
          return place;
        }
        onWait?.({ kind: 'line', position: status.position, seconds: status.waitSeconds });
      }
      await pause(lineConfig.askEveryMs, signal);
    }
  } finally {
    if (id) leave(id, fetchImpl);
  }
}

/** While the pages are being read: says when they are waiting for the built-in reader. */
export async function watchReading(
  place: string,
  { signal, fetchImpl, onWait }: LineOptions,
): Promise<void> {
  try {
    for (;;) {
      await pause(lineConfig.watchEveryMs, signal);
      const res = await fetchImpl(placeUrl(place), { signal, cache: 'no-store' });
      if (res.status === 404) return;
      const status = res.ok ? await readStatus(res) : null;
      if (signal?.aborted) return;
      if (status?.state === 'reading' && status.ahead !== undefined) {
        onWait?.({ kind: 'builtIn', ahead: status.ahead, seconds: status.waitSeconds ?? 0 });
      }
    }
  } catch {
    // Only extra information: the upload itself reports what goes wrong.
  }
}

/** Sends a request again by itself while the server answers that it is busy (SERVER_BUSY). */
export async function fetchWhenFree(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
): Promise<Response> {
  const started = Date.now();
  for (;;) {
    const res = await fetchWithWake(fetchImpl, input, init);
    if (res.status !== 503 || (await errorCode(res)) !== 'SERVER_BUSY') return res;
    const wait = Math.min(15_000, Math.max(lineConfig.busyMinMs, retryAfterMs(res) ?? 5_000));
    if (Date.now() - started + wait > lineConfig.busyGiveUpMs) return res;
    // Spread out, so that everybody who was refused doesn't come back in the same moment.
    await pause(wait * (0.7 + Math.random() * 0.6), init.signal);
  }
}

/** "About 20 seconds": rounded, as it is an estimate. */
export function aboutTime(seconds: number): string {
  if (seconds <= 8) return 'A few seconds';
  if (seconds <= 55) return `About ${Math.ceil(seconds / 5) * 5} seconds`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}
