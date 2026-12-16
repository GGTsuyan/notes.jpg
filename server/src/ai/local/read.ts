import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PreparedFile } from '../../upload/prepare.js';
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
}
export type OcrFn = (image: Buffer) => Promise<OcrResult>;

/** OCR with tesseract.js (English + Tagalog), one short-lived worker per request. */
export const tesseractOcr: OcrFn = async (image) => {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng+tgl', 1, {
    langPath: languageDir(),
    gzip: true,
    cacheMethod: 'none',
  });
  try {
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          for (const w of line.words) words.push({ text: w.text, confidence: w.confidence });
        }
      }
    }
    return { text: data.text ?? '', words };
  } finally {
    await worker.terminate();
  }
};

/** Marks low-confidence words and grades the whole page. Pure. */
export function gradeOcr(
  result: OcrResult,
): Pick<LocalPage, 'text' | 'confidence' | 'unclearSegments'> {
  const text = result.text.replace(/\r\n?/g, '\n').trim();
  const words = result.words.filter((w) => w.text.trim());
  if (words.length === 0) return { text, confidence: text ? 'low' : 'low', unclearSegments: [] };
  const mean = words.reduce((n, w) => n + w.confidence, 0) / words.length;
  const unclear: string[] = [];
  let marked = text;
  for (const w of words) {
    if (w.confidence >= UNCLEAR_BELOW || !/\w/.test(w.text)) continue;
    const idx = marked.indexOf(w.text);
    if (idx < 0) continue;
    const before = marked.slice(Math.max(0, idx - 15), idx);
    unclear.push(`${before}[unclear]`.trim());
    marked = `${marked.slice(0, idx)}[unclear]${marked.slice(idx + w.text.length)}`;
  }
  return {
    text: marked,
    confidence: mean >= 80 ? 'high' : mean >= 55 ? 'medium' : 'low',
    unclearSegments: unclear.slice(0, 20),
  };
}

/** Text layer of each page of a PDF (pdf.js, no rendering). */
export async function readPdfText(data: Buffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
  ).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      let out = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        out += item.str + (item.hasEOL ? '\n' : ' ');
      }
      pages.push(
        out
          .replace(/[ \t]+\n/g, '\n')
          .replace(/[ \t]{2,}/g, ' ')
          .trim(),
      );
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** One LocalPage per page of the upload, in order. */
export async function readFiles(
  files: readonly PreparedFile[],
  ocr: OcrFn = tesseractOcr,
  signal?: AbortSignal,
): Promise<LocalPage[]> {
  const pages: LocalPage[] = [];
  for (const file of files) {
    if (signal?.aborted) throw signal.reason;
    if (file.kind === 'pdf') {
      const texts = await readPdfText(file.data);
      for (let i = 0; i < file.pageCount; i++) {
        const text = texts[i] ?? '';
        pages.push({
          pageNumber: file.firstPage + i,
          text,
          confidence: 'high',
          unclearSegments: [],
          ...(text ? {} : { problem: 'unreadable_page' as const }),
        });
      }
    } else {
      const graded = gradeOcr(await ocr(file.data));
      pages.push({
        pageNumber: file.firstPage,
        ...graded,
        ...(graded.text ? {} : { problem: 'blank_page' as const }),
      });
    }
  }
  return pages;
}
