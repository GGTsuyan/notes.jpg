import type { PreparedFile } from '../upload/prepare.js';
import { redact } from './gemini.js';
import { gradeOcr } from './local/read.js';
import { BACKUP_NOTICE, buildLocalExtraction, type LocalPage } from './local/study.js';
import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from './provider.js';

/**
 * Backup reader on Microsoft Azure Document Intelligence (its "Read" text reader, D98). Used after
 * Cloudflare and before the local reader. It returns text only, so the study material comes from
 * the same rules as the local reader. The free tier (F0) allows 500 pages a month, one request a
 * second and 4 MB a file, so pages go one at a time under a daily page cap. Photos only: the local
 * reader reads a PDF's text layer. Results are deleted from Microsoft as soon as they are read.
 */
export const DEFAULT_MICROSOFT_DAILY_PAGES = 15;
/** At one request a second a page takes a few seconds: 24 s for one page, 60 s for ten. */
export const microsoftTimeoutMs = (pages: number): number =>
  Math.min(60_000, 20_000 + 4_000 * pages);
const API_VERSION = '2024-11-30';
const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** One request a second, with a little room. */
const REQUEST_GAP_MS = 1_100;
/** A longer Retry-After means the monthly allowance, not the per-second limit. */
const MAX_RETRY_AFTER_MS = 10_000;
/** Per request; after that the limit is not the per-second one. */
const MAX_RETRIES = 3;
const DELETE_ATTEMPTS = 3;
const DELETE_TIMEOUT_MS = 10_000;

export interface MicrosoftProviderOptions {
  /** `https://<name>.cognitiveservices.azure.com` */
  endpoint: string;
  apiKey: string;
  /** Pages per UTC day before stepping aside. */
  dailyPages?: number;
  /** For the whole upload (default: by its number of pages). */
  timeoutMs?: number;
  /** For tests. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  logger?: { warn(message: string): void };
}

interface AnalyzeResponse {
  status?: string;
  analyzeResult?: {
    pages?: {
      lines?: { content?: string }[];
      words?: { content?: string; confidence?: number }[];
    }[];
  };
  error?: { code?: string; message?: string };
}

export class MicrosoftProvider implements AiProvider {
  readonly name = 'microsoft';
  private readonly origin: string;
  private readonly apiKey: string;
  private readonly dailyPages: number;
  private readonly timeoutMs: number | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly logger: { warn(message: string): void };
  private day = '';
  private used = 0;
  /** The deletions still running (tests wait for it). */
  cleanup: Promise<void> = Promise.resolve();

  constructor(options: MicrosoftProviderOptions) {
    this.origin = new URL(options.endpoint).origin;
    this.apiKey = options.apiKey;
    this.dailyPages = options.dailyPages ?? DEFAULT_MICROSOFT_DAILY_PAGES;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.logger = options.logger ?? console;
  }

  /** Pages left today (UTC day). */
  remaining(): number {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
    return Math.max(0, this.dailyPages - this.used);
  }

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    if (input.files.some((f) => f.kind !== 'image')) {
      throw new AiProviderError(
        'upstream',
        'Microsoft backup reads photos only (upload has a PDF)',
      );
    }
    if (input.files.some((f) => f.data.length > MAX_FILE_BYTES)) {
      throw new AiProviderError('upstream', 'Microsoft backup: a photo is over 4 MB');
    }
    if (this.remaining() < input.files.length) {
      throw new AiProviderError('quota', `Microsoft daily cap of ${this.dailyPages} pages reached`);
    }

    const timeoutMs = this.timeoutMs ?? microsoftTimeoutMs(input.files.length);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const results: string[] = [];
    try {
      const pages: LocalPage[] = [];
      for (const file of input.files) {
        if (pages.length > 0) await this.wait(REQUEST_GAP_MS, signal);
        pages.push(await this.readPage(file, signal, results));
      }
      // Nothing at all: let the next reader have a look before calling the pages blank.
      if (pages.every((p) => !p.text)) {
        throw new AiProviderError('bad_output', 'Microsoft found no text');
      }
      const fallbackTitle = input.files[0]?.sourceName.replace(/\.[A-Za-z0-9]+$/, '') ?? 'Notes';
      return buildLocalExtraction({ pages, fallbackTitle, notice: BACKUP_NOTICE });
    } catch (err) {
      if (options.signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
      if (timeout.aborted) {
        throw new AiProviderError('timeout', `Microsoft did not finish in ${timeoutMs} ms`);
      }
      if (err instanceof AiProviderError) throw err;
      const message = redact(err instanceof Error ? err.message : String(err), this.apiKey);
      throw new AiProviderError('busy', `Microsoft request failed: ${message.slice(0, 300)}`);
    } finally {
      // In the background: the student doesn't wait for it.
      if (results.length > 0) {
        this.cleanup = Promise.all([this.cleanup, this.deleteAll(results)]).then(() => undefined);
      }
    }
  }

  private async readPage(
    file: PreparedFile,
    signal: AbortSignal,
    results: string[],
  ): Promise<LocalPage> {
    this.used += 1; // counted before the call: a failed call can still use the allowance
    const submitted = await this.request(
      `${this.origin}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Source: file.data.toString('base64') }),
      },
      signal,
    );
    const resultUrl = this.resultUrl(submitted.headers.get('operation-location'));
    results.push(resultUrl);

    for (;;) {
      await this.wait(REQUEST_GAP_MS, signal);
      const response = await this.request(resultUrl, {}, signal);
      const body = (await response.json()) as AnalyzeResponse;
      if (body.status === 'succeeded') return toPage(body, file.firstPage);
      if (body.status !== 'running' && body.status !== 'notStarted') {
        throw new AiProviderError(
          'upstream',
          `Microsoft could not read the page: ${String(body.error?.code ?? body.status).slice(0, 100)}`,
        );
      }
    }
  }

  /** The key is sent to this address, so it must be on the configured server. */
  private resultUrl(location: string | null): string {
    if (!location || !URL.canParse(location) || new URL(location).origin !== this.origin) {
      throw new AiProviderError('bad_output', 'Microsoft gave no usable result address');
    }
    return location;
  }

  /** Sends one request; waits and repeats while only the per-second limit is in the way. */
  private async request(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    for (let retries = 0; ; retries++) {
      const response = await this.fetchImpl(url, {
        ...init,
        headers: { ...init.headers, 'Ocp-Apim-Subscription-Key': this.apiKey },
        redirect: 'error',
        signal,
      });
      if (response.ok) return response;
      const detail = redact(await response.text().catch(() => ''), this.apiKey).slice(0, 300);
      const { status } = response;
      if (status === 429) {
        const retryAfter = Number(response.headers.get('retry-after') ?? '1') * 1_000;
        if (retries < MAX_RETRIES && retryAfter <= MAX_RETRY_AFTER_MS) {
          await this.wait(Math.max(REQUEST_GAP_MS, retryAfter), signal);
          continue;
        }
      }
      // The free tier answers 403 "Out of call volume quota" once the month's pages are used.
      if (status === 429 || (status === 403 && /quota/i.test(detail))) {
        throw new AiProviderError('quota', `Microsoft quota: ${detail}`, status);
      }
      throw new AiProviderError(
        status >= 500 ? 'busy' : 'upstream',
        `Microsoft HTTP ${status}: ${detail}`,
        status,
      );
    }
  }

  private async wait(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await this.sleep(ms);
    signal.throwIfAborted();
  }

  /** Deletes the photos and their text from Microsoft (it would keep them for 24 hours). */
  private async deleteAll(urls: readonly string[]): Promise<void> {
    for (const url of urls) {
      let deleted = false;
      for (let attempt = 0; attempt < DELETE_ATTEMPTS && !deleted; attempt++) {
        await this.sleep(REQUEST_GAP_MS);
        try {
          const response = await this.fetchImpl(url, {
            method: 'DELETE',
            headers: { 'Ocp-Apim-Subscription-Key': this.apiKey },
            redirect: 'error',
            signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
          });
          deleted = response.ok || response.status === 404;
        } catch {
          // tried again below
        }
      }
      if (!deleted) {
        this.logger.warn('[process] microsoft: a result was not deleted; it expires after 24 h');
      }
    }
  }
}

function toPage(body: AnalyzeResponse, pageNumber: number): LocalPage {
  const pages = body.analyzeResult?.pages ?? [];
  const graded = gradeOcr({
    text: pages
      .flatMap((p) => p.lines ?? [])
      .map((l) => l.content ?? '')
      .join('\n'),
    words: pages
      .flatMap((p) => p.words ?? [])
      .map((w) => ({ text: w.content ?? '', confidence: (w.confidence ?? 0) * 100 })),
  });
  return { pageNumber, ...graded, ...(graded.text ? {} : { problem: 'blank_page' as const }) };
}
