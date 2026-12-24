import type { RequestHandler } from 'express';
import { rateLimit, type RateLimitRequestHandler, type Store } from 'express-rate-limit';
import type { ApiErrorBody, ApiErrorCode } from '@notes-jpg/shared';
import { HttpError } from '../errors.js';

/**
 * Abuse and memory protection for the expensive routes (D79, D80).
 *
 * - Per-IP rate limits (express-rate-limit). Counters live in this process (`MemoryStore`):
 *   right for ONE server instance. To run several instances, pass a shared `Store` (e.g.
 *   `rate-limit-redis`) through `AppDeps.rateLimitStore` — every limiter asks the factory for
 *   its own store, keyed by the policy name.
 * - Concurrency gates: at most N heavy requests run at once (uploads held in memory, export
 *   builds), a few may wait, the rest get 503 SERVER_BUSY + Retry-After instead of piling up
 *   until a 512 MB host runs out of memory.
 *
 * Every refusal has the same body shape as all other errors, `{ error: { code, message } }`,
 * and a `Retry-After` header (seconds).
 */

export interface RateLimitPolicy {
  /** Unique name (store key prefix), e.g. "process-minute". */
  name: string;
  windowMs: number;
  limit: number;
  message: string;
  /** Only count requests that ended with a status < 400 (e.g. the per-IP daily AI cap). */
  countOnlySuccess?: boolean;
}

/** Creates the store for one policy; return undefined for the default in-memory store. */
export type RateLimitStoreFactory = (policyName: string) => Store | undefined;

function errorBody(code: ApiErrorCode, message: string): ApiErrorBody {
  return { error: { code, message } };
}

export function createRateLimiter(
  policy: RateLimitPolicy,
  storeFactory?: RateLimitStoreFactory,
): RateLimitRequestHandler {
  const store = storeFactory?.(policy.name);
  return rateLimit({
    windowMs: policy.windowMs,
    limit: policy.limit,
    // RateLimit / RateLimit-Policy headers (IETF draft 8) and Retry-After on 429.
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    identifier: policy.name,
    skipFailedRequests: policy.countOnlySuccess ?? false,
    ...(store ? { store } : {}),
    handler: (req, res) => {
      const resetTime = (req as typeof req & { rateLimit?: { resetTime?: Date } }).rateLimit
        ?.resetTime;
      const seconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(policy.windowMs / 1000);
      res.set('Retry-After', String(seconds));
      res.status(429).json(errorBody('RATE_LIMITED', policy.message));
    },
  });
}

export interface GateOptions {
  name: string;
  /** Requests allowed to run at once. */
  max: number;
  /** Requests allowed to wait for a slot (0 = refuse immediately when full). */
  maxQueue?: number;
  /** Retry-After (seconds) sent with 503 SERVER_BUSY. */
  retryAfterSeconds?: number;
  message?: string;
}

/**
 * Counting semaphore as Express middleware. The slot is taken BEFORE the body is read (so a full
 * server doesn't buffer more uploads) and released when the response finishes or the client
 * goes away, exactly once.
 */
export class ConcurrencyGate {
  readonly name: string;
  readonly max: number;
  readonly maxQueue: number;
  private readonly retryAfter: number;
  private readonly message: string;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(options: GateOptions) {
    this.name = options.name;
    this.max = options.max;
    this.maxQueue = options.maxQueue ?? 0;
    this.retryAfter = options.retryAfterSeconds ?? 10;
    this.message =
      options.message ?? 'The server is busy right now. Please try again in a few seconds.';
  }

  get active(): number {
    return this.running;
  }

  get queued(): number {
    return this.waiting.length;
  }

  busyError(): HttpError {
    return new HttpError(503, 'SERVER_BUSY', this.message, undefined, {
      'Retry-After': String(this.retryAfter),
    });
  }

  /** Resolves with a release function, or rejects with 503 SERVER_BUSY when the queue is full. */
  acquire(signal?: AbortSignal): Promise<() => void> {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    };
    if (this.running < this.max) {
      this.running++;
      return Promise.resolve(release);
    }
    if (this.waiting.length >= this.maxQueue) return Promise.reject(this.busyError());
    return new Promise((resolve, reject) => {
      // A slot handed over by `release` keeps `running` unchanged.
      const grant = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve(release);
      };
      const onAbort = () => {
        const i = this.waiting.indexOf(grant);
        if (i >= 0) this.waiting.splice(i, 1);
        reject(new Error('Request cancelled while waiting for a slot'));
      };
      this.waiting.push(grant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  middleware(): RequestHandler {
    return (req, res, next) => {
      const controller = new AbortController();
      const onClose = () => controller.abort();
      res.once('close', onClose);
      this.acquire(controller.signal).then(
        (release) => {
          res.off('close', onClose);
          if (res.writableEnded || res.destroyed || req.socket.destroyed) {
            release();
            return;
          }
          // 'close' fires after 'finish' and on aborted connections: release exactly once.
          res.once('close', release);
          next();
        },
        (err: unknown) => {
          res.off('close', onClose);
          if (!controller.signal.aborted) next(err);
        },
      );
    };
  }
}

/**
 * Refuses a request whose declared `Content-Length` exceeds `maxBytes` (413) before reading it.
 * Chunked bodies without a length are still bounded by multer's per-file and count limits.
 */
export function limitContentLength(maxBytes: number, message: string): RequestHandler {
  return (req, _res, next) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      next(new HttpError(413, 'PAYLOAD_TOO_LARGE', message));
      return;
    }
    next();
  };
}

/** Longest silence while a request waits for its slot. The server-wide timeout is too short. */
const WAITING_ROOM_MS = 15 * 60_000;

/** Goes before a gate: keeps the connection open while its turn is not there yet. */
export const waitingRoom: RequestHandler = (_req, res, next) => {
  // Node goes back to the server-wide idle timeout for the next request on this connection.
  res.setTimeout(WAITING_ROOM_MS);
  next();
};

/** Time to send the body once the slot is taken, as a stalled one would block it for others. */
export const UPLOAD_MS = 5 * 60_000;

export function receiveWithin(ms: number): RequestHandler {
  return (req, res, next) => {
    const timer = setTimeout(() => {
      // Also ends the body parser that is waiting for the rest.
      if (!req.complete) req.destroy();
    }, ms);
    const stop = () => clearTimeout(timer);
    req.once('end', stop);
    res.once('close', stop);
    next();
  };
}

/** Seconds until the next UTC midnight (Retry-After for the daily quota). */
export function secondsUntilUtcMidnight(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}
