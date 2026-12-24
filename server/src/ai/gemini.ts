import {
  ApiError,
  BlockedReason,
  FinishReason,
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from './provider.js';
import { buildGeminiRequest } from './request.js';

export const DEFAULT_AI_TIMEOUT_MS = 90_000;

/** Minimal surface of the SDK we use (lets tests swap the client without the network). */
export interface GenerateContentClient {
  generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse>;
}

export interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  /** For tests: replaces `new GoogleGenAI(...).models`. */
  client?: GenerateContentClient;
  /**
   * Waits (ms, before jitter) before retry 1, 2, ... after a transient failure (HTTP 503 or a
   * network reset). Default [1500, 4000] = at most 2 retries. Pass [] to disable retries.
   */
  retryDelaysMs?: readonly number[];
  /** Counts every request, retries included; false = the model's minute is full (D109). */
  mayRequest?: () => boolean;
  /** The model refused for its limit (HTTP 429): how long to leave it alone. */
  onLimit?: (restMs: number) => void;
  /** For tests: replaces the jittered wait. Receives the wait in ms and the abort signal. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** After a refusal that doesn't say when to come back. */
const REST_MS = 60_000;
/** The day's allowance is gone. When it comes back is up to Google, so it is tried now and then. */
const REST_DAY_MS = 30 * 60_000;

/** How long to leave a model alone after a 429, from Google's own answer where it says so. */
export function restAfterLimit(raw: string): number {
  if (/per_?day/i.test(raw)) return REST_DAY_MS;
  const seconds = Number(
    (/retryDelay\W+(\d+(?:\.\d+)?)s/.exec(raw) ?? /retry in (\d+(?:\.\d+)?)s/i.exec(raw))?.[1],
  );
  return Number.isFinite(seconds) ? Math.min(120_000, Math.max(5_000, seconds * 1000)) : REST_MS;
}

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1_500, 4_000];

const TRANSIENT_NETWORK =
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|UND_ERR_SOCKET|fetch failed|socket hang up|network/i;

/** HTTP 503 (Gemini "high demand") or a dropped connection: worth another try. Never 429/400/blocks. */
export function isTransientFailure(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 503;
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return false;
  const cause = (err as { cause?: unknown }).cause;
  const code = (err as { code?: unknown }).code;
  const text = [
    err.message,
    typeof code === 'string' ? code : '',
    cause instanceof Error
      ? `${cause.message} ${String((cause as { code?: unknown }).code ?? '')}`
      : '',
  ].join(' ');
  return TRANSIENT_NETWORK.test(text);
}

function jitteredSleep(ms: number, signal: AbortSignal): Promise<void> {
  const wait = ms * (0.75 + Math.random() * 0.5);
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, wait);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Genuine safety blocks. RECITATION is not one of them: see `parseResponse` (D96). */
const BLOCKING_FINISH_REASONS = new Set<string>([
  FinishReason.SAFETY,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
  FinishReason.IMAGE_PROHIBITED_CONTENT,
]);

/** Gemini (Google AI Studio) provider using the official `@google/genai` SDK. */
export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly client: GenerateContentClient;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly apiKey: string;
  private readonly retryDelaysMs: readonly number[];
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly mayRequest: () => boolean;
  private readonly onLimit: ((restMs: number) => void) | undefined;

  constructor(options: GeminiProviderOptions) {
    this.mayRequest = options.mayRequest ?? (() => true);
    this.onLimit = options.onLimit;
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.sleep = options.sleep ?? jitteredSleep;
    this.client =
      options.client ??
      new GoogleGenAI({
        apiKey: options.apiKey,
        httpOptions: {
          timeout: this.timeoutMs,
          // One request per upload: never let the SDK silently retry and burn free-tier quota.
          retryOptions: { attempts: 1 },
        },
      }).models;
  }

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const request = buildGeminiRequest(input, { model: this.model });
    request.config = { ...request.config, abortSignal: signal };

    let response: GenerateContentResponse | undefined;
    for (let attempt = 0; response === undefined; attempt++) {
      if (!this.mayRequest()) {
        throw new AiProviderError('busy', `${this.model}: no requests left this minute`);
      }
      try {
        response = await raceAbort(this.client.generateContent(request), signal);
      } catch (err) {
        if (timeout.aborted) {
          throw new AiProviderError('timeout', `Gemini did not answer within ${this.timeoutMs} ms`);
        }
        if (options.signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
        const delay = this.retryDelaysMs[attempt];
        if (delay !== undefined && isTransientFailure(err)) {
          // Retries share the overall AI_TIMEOUT_MS budget (the signal covers the waits too).
          try {
            await this.sleep(delay, signal);
            continue;
          } catch {
            if (timeout.aborted) {
              throw new AiProviderError(
                'timeout',
                `Gemini did not answer within ${this.timeoutMs} ms`,
              );
            }
            throw new AiProviderError('aborted', 'Client disconnected');
          }
        }
        const mapped = this.mapError(err);
        throw isTransientFailure(err)
          ? new AiProviderError('busy', mapped.message, mapped.upstreamStatus)
          : mapped;
      }
    }
    return parseResponse(response);
  }

  private mapError(err: unknown): AiProviderError {
    const raw = err instanceof Error ? err.message : String(err);
    const message = redact(raw, this.apiKey).slice(0, 500);
    if (err instanceof ApiError) {
      if (err.status === 429 || /RESOURCE_EXHAUSTED/.test(raw)) {
        this.onLimit?.(restAfterLimit(raw));
        return new AiProviderError('quota', `Gemini quota: ${message}`, err.status);
      }
      return new AiProviderError('upstream', `Gemini HTTP ${err.status}: ${message}`, err.status);
    }
    if (/RESOURCE_EXHAUSTED|\b429\b/.test(raw)) {
      this.onLimit?.(restAfterLimit(raw));
      return new AiProviderError('quota', `Gemini quota: ${message}`);
    }
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      return new AiProviderError('timeout', `Gemini request aborted: ${message}`);
    }
    return new AiProviderError('upstream', `Gemini request failed: ${message}`);
  }
}

/** Rejects as soon as `signal` aborts, even if the underlying promise ignores it. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Extracts the JSON payload from a Gemini response, classifying blocks and truncation. */
export function parseResponse(response: GenerateContentResponse): unknown {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason && blockReason !== BlockedReason.BLOCKED_REASON_UNSPECIFIED) {
    throw new AiProviderError('blocked', `Prompt blocked: ${blockReason}`);
  }
  const candidate = response.candidates?.[0];
  const finish = candidate?.finishReason;
  if (finish && BLOCKING_FINISH_REASONS.has(finish)) {
    throw new AiProviderError('blocked', `Response blocked: ${finish}`);
  }
  if (finish === FinishReason.RECITATION) {
    throw new AiProviderError('recitation', `Response stopped: ${finish}`);
  }
  if (finish === FinishReason.MAX_TOKENS) {
    throw new AiProviderError('too_long', 'Response hit maxOutputTokens');
  }
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');
  if (!text.trim()) throw new AiProviderError('bad_output', 'Empty response from Gemini');
  try {
    return JSON.parse(stripCodeFence(text));
  } catch {
    throw new AiProviderError('bad_output', `Response was not valid JSON (${text.length} chars)`);
  }
}

function stripCodeFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  return fenced ? fenced[1]! : text;
}

/** Removes the API key from a string before it is logged. */
export function redact(text: string, secret: string | undefined): string {
  if (!secret) return text;
  return text.split(secret).join('[redacted]');
}
