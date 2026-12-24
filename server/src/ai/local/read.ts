import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PDFPageProxy } from 'pdfjs-dist';
import sharp from 'sharp';
import type { Worker } from 'tesseract.js';
import type { PreparedFile } from '../../upload/prepare.js';
import { keepAutoRead, lostText, type OcrLine } from './layout.js';
import type { DrawnLink } from './ocr-process.js';
import type { LocalPage } from './study.js';

const require = createRequire(import.meta.url);

/** Words Tesseract is less sure about than this (0–100) become [unclear]. */
const UNCLEAR_BELOW = 55;

/** Both language files must sit in one folder; copy the bundled ones there once. */
let langDir: string | undefined;
function languageDir(): string {
  if (langDir) return langDir;
  const dir = path.join(os.tmpdir(), 'notes-jpg-tessdata');
  fs.mkdirSync(dir, { recursive: true });
  for (const code of ['eng', 'tgl']) {
    const pkg = require(`@tesseract.js-data/${code}`) as { langPath: string };
    const from = path.join(pkg.langPath, `${code}.traineddata.gz`);
    const to = path.join(dir, `${code}.traineddata.gz`);
    if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  }
  langDir = dir;
  return dir;
}

export interface OcrWord {
  text: string;
  confidence: number;
}
export interface OcrResult {
  text: string;
  words: OcrWord[];
  /** Words below this confidence become [unclear] (default: Tesseract's scale). */
  unclearBelow?: number;
  /** What the arrows of a drawing connect; also told in the text. */
  links?: DrawnLink[];
}
export interface OcrOptions {
  signal?: AbortSignal;
  /** This page's share of the time: what goes beyond plain reading has to fit in it. */
  budgetMs?: number;
  /** Asked before a page is read a second time, with how long the first read took (default: yes). */
  maySecondRead?: (readMs: number) => boolean;
}
export type OcrFn = (image: Buffer, options?: OcrOptions) => Promise<OcrResult>;

/** Settles like `work`, or rejects as soon as the signal aborts. */
function orAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * OCR with tesseract.js (English + Tagalog). One engine serves a whole upload: starting it costs
 * about as much as reading a page on a small server. Call `close()` when done.
 */
export class TesseractSession {
  private worker: Promise<Worker> | undefined;

  private engine() {
    this.worker ??= import('tesseract.js').then(({ createWorker }) =>
      createWorker('eng+tgl', 1, {
        langPath: languageDir(),
        gzip: true,
        cacheMethod: 'none',
        // Failures also reject the call. Without a handler tesseract.js throws them again
        // outside of it, which would stop the whole server.
        errorHandler: () => {},
      }),
    );
    return this.worker;
  }

  /**
   * Reads with automatic layout first, and once more as a single block when the page is not
   * clearly columns or plain text (D97).
   */
  readonly read: OcrFn = async (image, { signal, maySecondRead } = {}) => {
    const started = performance.now();
    const auto = await orAbort(this.recognize(image, 'auto'), signal);
    if (keepAutoRead(auto.lines, auto.words)) return auto;
    if (maySecondRead && !maySecondRead(performance.now() - started)) return auto;
    const block = await orAbort(this.recognize(image, 'block'), signal);
    return lostText(block.words, auto.words) ? auto : block;
  };

  private async recognize(
    image: Buffer,
    mode: 'auto' | 'block',
  ): Promise<OcrResult & { lines: OcrLine[] }> {
    const { PSM } = await import('tesseract.js');
    const worker = await this.engine();
    await worker.setParameters({
      tessedit_pageseg_mode: mode === 'auto' ? PSM.AUTO : PSM.SINGLE_BLOCK,
    });
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    const lines: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          lines.push({ ...line.bbox, words: line.words.length });
          for (const w of line.words) words.push({ text: w.text, confidence: w.confidence });
        }
      }
    }
    return { text: data.text ?? '', words, lines };
  }

  /** Stops the engine, also in the middle of a page. */
  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.then(
      (w) => w.terminate(),
      () => undefined,
    );
  }
}

/** Reads one image with an engine of its own. */
export const tesseractOcr: OcrFn = async (image, options) => {
  const session = new TesseractSession();
  try {
    return await session.read(image, options);
  } finally {
    await session.close();
  }
};

/** With a larger share of doubtful words, a page asks to be checked. */
const MAX_DOUBTFUL = 0.03;

/** How far ahead a word is looked for, so a stray match can't skip a large part of the page. */
const WORD_SEARCH_CHARS = 200;

/** Marks low-confidence words and grades the whole page. Pure. */
export function gradeOcr(
  result: OcrResult,
): Pick<LocalPage, 'text' | 'confidence' | 'unclearSegments'> {
  const text = result.text.replace(/\r\n?/g, '\n').trim();
  const words = result.words.filter((w) => w.text.trim());
  if (words.length === 0) return { text, confidence: text ? 'low' : 'low', unclearSegments: [] };
  const mean = words.reduce((n, w) => n + w.confidence, 0) / words.length;
  const doubtful = words.filter((w) => w.confidence < UNCLEAR_BELOW).length / words.length;
  const { unclearBelow = UNCLEAR_BELOW } = result;
  const unclear: string[] = [];
  let marked = text;
  // Words come in reading order, so each is looked for after the one before: "is" must not be
  // found inside "This".
  let from = 0;
  for (const w of words) {
    const word = w.text.trim();
    const idx = marked.indexOf(word, from);
    if (idx < 0 || idx - from > WORD_SEARCH_CHARS) continue;
    from = idx + word.length;
    if (w.confidence >= unclearBelow || !/\w/.test(word)) continue;
    const before = marked.slice(Math.max(0, idx - 15), idx);
    unclear.push(`${before}[unclear]`.trim());
    marked = `${marked.slice(0, idx)}[unclear]${marked.slice(from)}`;
    from = idx + '[unclear]'.length;
  }
  return {
    text: marked,
    confidence: mean >= 80 && doubtful <= MAX_DOUBTFUL ? 'high' : mean >= 55 ? 'medium' : 'low',
    unclearSegments: unclear.slice(0, 20),
  };
}

/** A picture smaller than this (in pixels) is not a scanned page. */
const MIN_SCAN_PIXELS = 200_000;

interface PdfPicture {
  width: number;
  height: number;
  /** 1: one bit per pixel, 2: RGB, 3: RGBA (pdf.js ImageKind). */
  kind: number;
  data?: Uint8Array | Uint8ClampedArray | null;
}

/** Waits for a decoded picture; pdf.js never calls back for one it could not decode. */
function pictureOf(page: PDFPageProxy, name: string): Promise<PdfPicture | null> {
  const objects = (name.startsWith('g_') ? page.commonObjs : page.objs) as {
    get(id: string, done: (value: unknown) => void): void;
  };
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 20_000);
    objects.get(name, (value) => {
      clearTimeout(timer);
      resolve(value as PdfPicture | null);
    });
  });
}

/** The largest picture on a page without a text layer: the photo a scanner app put there. */
async function scanOf(page: PDFPageProxy, paintImage: number): Promise<Buffer | null> {
  const { fnArray, argsArray } = await page.getOperatorList();
  let best: { name: string; pixels: number } | undefined;
  fnArray.forEach((fn, i) => {
    if (fn !== paintImage) return;
    const [name, w, h] = argsArray[i] as [string, number, number];
    if (w * h >= MIN_SCAN_PIXELS && w * h > (best?.pixels ?? 0)) best = { name, pixels: w * h };
  });
  const picture = best && (await pictureOf(page, best.name));
  if (!picture?.data) return null;
  const { width, height, kind } = picture;
  let data = Buffer.from(picture.data);
  let channels: 1 | 3 | 4 = kind === 3 ? 4 : 3;
  if (kind === 1) {
    const stride = Math.ceil(width / 8);
    const gray = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1;
        gray[y * width + x] = bit * 255;
      }
    }
    data = gray;
    channels = 1;
  }
  return sharp(data, { raw: { width, height, channels } })
    .rotate(page.rotate)
    .resize({ width: SCAN_EDGE, height: SCAN_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .toBuffer();
}

/** Longest side of a scanned page, like an uploaded photo. */
const SCAN_EDGE = 2000;

export interface PdfPageContent {
  text: string;
  /** The scanned page, when there is no text layer. */
  scan: Buffer | null;
}

/** Text layer of each page of a PDF, or the scanned picture (pdf.js, no rendering). */
export async function* readPdf(data: Buffer): AsyncGenerator<PdfPageContent> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
  ).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    verbosity: 0,
    isOffscreenCanvasSupported: false,
  });
  try {
    const doc = await task.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let out = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        out += item.str + (item.hasEOL ? '\n' : ' ');
      }
      const text = out
        .replace(/[ \t]+\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      const scan = text ? null : await scanOf(page, pdfjs.OPS.paintImageXObject).catch(() => null);
      page.cleanup();
      yield { text, scan };
    }
  } finally {
    await task.destroy();
  }
}

/** Only the text of each page. */
export async function readPdfText(data: Buffer): Promise<string[]> {
  const texts: string[] = [];
  for await (const { text } of readPdf(data)) texts.push(text);
  return texts;
}

export interface ReadFilesOptions {
  signal?: AbortSignal;
  /** Aborts when the time for reading is over: the pages read so far are kept. */
  timeUp?: AbortSignal;
  /** Milliseconds until `timeUp` (default: no limit). */
  timeLeft?: () => number;
}

/**
 * One LocalPage per page of the upload, in order. A file that can't be read, or that there was no
 * time for, becomes pages without text and a warning; the others are still used.
 */
export async function readFiles(
  files: readonly PreparedFile[],
  ocr: OcrFn = tesseractOcr,
  { signal, timeUp, timeLeft = () => Infinity }: ReadFilesOptions = {},
): Promise<LocalPage[]> {
  const pages: LocalPage[] = [];
  const stop = signal && timeUp ? AbortSignal.any([signal, timeUp]) : (signal ?? timeUp);
  let imagesLeft = files.filter((f) => f.kind === 'image').length;
  let failure: unknown;
  let answered = false;

  /** Reads one picture and adds its page. Throws only when the student has left. */
  const addPicture = async (pageNumber: number, image: Buffer, picturesLeft: number) => {
    try {
      if (timeUp?.aborted) throw timeUp.reason;
      const result = await ocr(image, {
        ...(stop ? { signal: stop } : {}),
        budgetMs: timeLeft() / Math.max(1, picturesLeft),
        // Only when every page after this one can still be read once.
        maySecondRead: (readMs) => readMs * picturesLeft < timeLeft(),
      });
      const graded = gradeOcr(result);
      pages.push({
        pageNumber,
        ...graded,
        ...(result.links?.length ? { links: result.links } : {}),
        ...(graded.text ? {} : { problem: 'blank_page' as const }),
      });
      answered = true;
    } catch (err) {
      addFailed(pageNumber, err);
    }
  };
  const addFailed = (pageNumber: number, err: unknown) => {
    if (signal?.aborted) throw err;
    failure ??= err;
    pages.push({
      pageNumber,
      text: '',
      confidence: 'low',
      unclearSegments: [],
      problem: timeUp?.aborted ? 'no_time' : 'failed_page',
    });
  };

  for (const file of files) {
    if (signal?.aborted) throw signal.reason;
    if (file.kind === 'image') {
      await addPicture(file.firstPage, file.data, imagesLeft--);
      continue;
    }
    let done = 0;
    try {
      for await (const { text, scan } of readPdf(file.data)) {
        if (done >= file.pageCount) break;
        const pageNumber = file.firstPage + done;
        done += 1;
        if (scan) await addPicture(pageNumber, scan, file.pageCount - done + 1 + imagesLeft);
        else {
          answered = true;
          pages.push({
            pageNumber,
            text,
            confidence: 'high',
            unclearSegments: [],
            ...(text ? {} : { problem: 'unreadable_page' as const }),
          });
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      for (; done < file.pageCount; done++) addFailed(file.firstPage + done, err);
    }
  }
  if (!answered && failure !== undefined) throw failure;
  return pages;
}
