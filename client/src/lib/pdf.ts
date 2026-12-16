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
