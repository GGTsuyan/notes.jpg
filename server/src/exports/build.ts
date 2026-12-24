import type { StudyData } from '@notes-jpg/shared';
import { renderDocx } from './docx.js';
import { renderStudyHtml } from './html.js';
import { buildPackageEntries, type OriginalFile } from './package.js';
import { renderPdf } from './pdf.js';
import { buildNotesJpg } from './polyglot.js';
import { writeZip } from './zip.js';

export type BuildFormat = 'html' | 'pdf' | 'docx' | 'zip' | 'jpg';

/** One export to build. `data` has already been validated by the route (strict schema). */
export interface BuildJob {
  format: BuildFormat;
  data: StudyData;
  /** zip/jpg only: original pages, already checked by magic bytes. */
  originals?: OriginalFile[];
  /**
   * The caller is done with the originals: a worker takes their memory instead of copying it, and
   * they are freed as soon as they are in the file. Default false.
   */
  takeOriginals?: boolean;
  /** pdf only: render it the way the notes.jpg polyglot needs it (see `PdfOptions.hexInfo`). */
  hexInfo?: boolean;
  /** zip/jpg only: the reviewer, when it was already rendered by an earlier pdf job. */
  reviewerPdf?: Buffer;
}

/**
 * Builds one export file. Pure and self-contained so it can run on the main thread
 * (`InlineRunner`, tests) or inside a worker thread (`WorkerPool`, production; D81).
 */
export async function buildExport(job: BuildJob): Promise<Buffer> {
  const { data, originals = [] } = job;
  switch (job.format) {
    case 'html':
      return Buffer.from(renderStudyHtml(data), 'utf8');
    case 'pdf':
      return renderPdf(data, { hexInfo: job.hexInfo });
    case 'docx':
      return renderDocx(data);
    case 'zip':
      return writeZip(await buildPackageEntries(data, originals, { pdf: job.reviewerPdf }), {
        date: new Date(data.updatedAt),
      });
    case 'jpg':
      return buildNotesJpg(data, originals, {
        reviewerPdf: job.reviewerPdf,
        takeOriginals: job.takeOriginals,
      });
  }
}
