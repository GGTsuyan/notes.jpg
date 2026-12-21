/**
 * PDF thumbnails with pdfjs-dist. The library and its worker are bundled by Vite (the worker via a
 * `?url` import) — nothing is loaded from a CDN. pdfjs is imported lazily so it only downloads
 * when a PDF is actually added.
 */

import type * as PdfJsModule from 'pdfjs-dist';

export interface PdfThumbnail {
  /** Object URL of a PNG rendering of page 1. Caller must revoke it. */
  url: string;
  pageCount: number;
}

type PdfJs = typeof PdfJsModule;
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfjsPromise;
}

/** Renders page 1 of a PDF to a PNG about `targetWidth` CSS px wide and returns its page count. */
export async function renderPdfThumbnail(file: File, targetWidth = 320): Promise<PdfThumbnail> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  // Strict CSP (D82): no WebAssembly decoders (would need 'wasm-unsafe-eval'). pdf.js 6 has no eval.
  const task = pdfjs.getDocument({ data, useWasm: false });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: (targetWidth / base.width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not encode thumbnail'))),
        'image/png',
      ),
    );
    return { url: URL.createObjectURL(blob), pageCount: doc.numPages };
  } finally {
    await task.destroy();
  }
}

export interface PdfPageImage {
  /** Object URL of a PNG rendering of the page. Caller must revoke it. */
  url: string;
  /** Number of pages in the whole PDF. */
  pageCount: number;
}

export interface RenderPdfPageOptions {
  /** Width of the rendering in CSS px (multiplied by the device pixel ratio, at most 2). */
  targetWidth?: number;
  signal?: AbortSignal;
}

type PdfTask = ReturnType<PdfJs['getDocument']>;
type PdfDoc = Awaited<PdfTask['promise']>;

/** Open documents, most recently used last. Kept small: each one holds the parsed PDF. */
interface OpenPdf {
  /** Set once pdf.js has started loading the document. */
  task?: PdfTask;
  doc: Promise<PdfDoc>;
}
const openDocs = new Map<File, OpenPdf>();
const MAX_OPEN_DOCS = 3;

function closePdf(open: OpenPdf) {
  void open.doc.then(() => open.task?.destroy()).catch(() => undefined);
}

function openPdf(file: File): Promise<PdfDoc> {
  const known = openDocs.get(file);
  if (known) {
    openDocs.delete(file);
    openDocs.set(file, known);
    return known.doc;
  }
  const entry: OpenPdf = {
    doc: loadPdfJs().then(async (pdfjs) => {
      const data = new Uint8Array(await file.arrayBuffer());
      const task = pdfjs.getDocument({ data, useWasm: false });
      entry.task = task;
      return task.promise;
    }),
  };
  openDocs.set(file, entry);
  entry.doc.catch(() => {
    if (openDocs.get(file) === entry) openDocs.delete(file);
  });
  for (const [oldFile, old] of openDocs) {
    if (openDocs.size <= MAX_OPEN_DOCS) break;
    openDocs.delete(oldFile);
    closePdf(old);
  }
  return entry.doc;
}

/** Closes every PDF opened by `renderPdfPage` (call when the viewer goes away). */
export function releasePdfDocuments(): void {
  for (const open of openDocs.values()) closePdf(open);
  openDocs.clear();
}

const abortError = () => new DOMException('The rendering was cancelled.', 'AbortError');

/**
 * Renders one page (1-based) of a PDF to a PNG. The parsed document is kept open for the next
 * page; rejects with a RangeError when the PDF has fewer pages, an AbortError when `signal` fires.
 */
export async function renderPdfPage(
  file: File,
  pageNumber: number,
  { targetWidth = 1200, signal }: RenderPdfPageOptions = {},
): Promise<PdfPageImage> {
  if (signal?.aborted) throw abortError();
  const doc = await openPdf(file);
  if (signal?.aborted) throw abortError();
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > doc.numPages) {
    throw new RangeError(`This PDF has ${doc.numPages} pages.`);
  }
  const page = await doc.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: (targetWidth / base.width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const render = page.render({ canvas, viewport });
    const cancel = () => render.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await render.promise;
    } catch (err) {
      throw signal?.aborted ? abortError() : err;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    if (signal?.aborted) throw abortError();
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not encode the page'))),
        'image/png',
      ),
    );
    canvas.width = 0; // free the bitmap now rather than at GC
    if (signal?.aborted) throw abortError();
    return { url: URL.createObjectURL(blob), pageCount: doc.numPages };
  } finally {
    page.cleanup();
  }
}
