import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from '../provider.js';
import { PaddleSession } from './paddle.js';
import { readFiles, TesseractSession, type OcrFn } from './read.js';
import { buildLocalExtraction } from './study.js';

/**
 * Time for one upload, waiting for its turn included. Fits in the allowance the request's socket
 * has for this reader (`http.ts`). Free servers are slow: a photo takes about 30 seconds there.
 */
export const LOCAL_READER_TIMEOUT_MS = 180_000;

interface OcrEngine {
  read: OcrFn;
  close(): Promise<void>;
}

/**
 * The engine for one upload: PaddleOCR, and Tesseract for the rest of the upload if PaddleOCR
 * can't start or fails (D100). Only one of them is in memory at a time.
 */
export class OcrSession implements OcrEngine {
  private spare = false;

  constructor(
    private readonly logger: { warn(message: string): void } = console,
    private readonly main: OcrEngine = new PaddleSession(),
    private readonly second: OcrEngine = new TesseractSession(),
  ) {}

  readonly read: OcrFn = async (image, options = {}) => {
    if (!this.spare) {
      try {
        return await this.main.read(image, options);
      } catch (err) {
        if (options.signal?.aborted) throw err;
        this.logger.warn(`[process] local: main engine failed: ${String(err).slice(0, 200)}`);
        this.spare = true;
        await this.main.close();
      }
    }
    return this.second.read(image, options);
  };

  async close(): Promise<void> {
    await Promise.all([this.main.close(), this.second.close()]);
  }
}

/** One upload at a time in this process: two engines may not fit in a small server. */
let turn: Promise<void> = Promise.resolve();

async function takeTurn(signal: AbortSignal): Promise<() => void> {
  const previous = turn;
  let release!: () => void;
  const mine = new Promise<void>((resolve) => (release = resolve));
  turn = previous.then(() => mine);
  await Promise.race([
    previous,
    new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      signal.addEventListener('abort', () => resolve(), { once: true });
    }),
  ]);
  if (signal.aborted) {
    release();
    throw signal.reason;
  }
  return release;
}

/** No-AI provider: OCR / PDF text + rule-based study material. Same raw output shape as Gemini. */
export class LocalReader implements AiProvider {
  readonly name = 'local';
  constructor(
    private readonly ocr?: OcrFn,
    private readonly timeoutMs = LOCAL_READER_TIMEOUT_MS,
    private readonly logger: { warn(message: string): void } = console,
  ) {}

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    const started = performance.now();
    const timeUp = AbortSignal.timeout(this.timeoutMs);
    const { signal } = options;
    const session = this.ocr ? undefined : new OcrSession(this.logger);
    let release: (() => void) | undefined;
    try {
      release = await takeTurn(signal ? AbortSignal.any([signal, timeUp]) : timeUp);
      const pages = await readFiles(input.files, this.ocr ?? session!.read, {
        ...(signal ? { signal } : {}),
        timeUp,
        timeLeft: () => this.timeoutMs - (performance.now() - started),
      });
      const fallbackTitle = input.files[0]?.sourceName.replace(/\.[A-Za-z0-9]+$/, '') ?? 'Notes';
      return buildLocalExtraction({ pages, fallbackTitle });
    } catch (err) {
      if (signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
      if (timeUp.aborted) {
        throw new AiProviderError('timeout', `Local reader had no page after ${this.timeoutMs} ms`);
      }
      throw new AiProviderError('upstream', `Local reader failed: ${String(err).slice(0, 300)}`);
    } finally {
      await session?.close().catch(() => undefined);
      release?.();
    }
  }
}
