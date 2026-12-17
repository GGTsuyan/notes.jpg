import { ApiError } from './api';
import { formatBytes } from './files';
import {
  DEFAULT_SHRINK_SETTINGS,
  isShrinkable,
  shrinkWithEngine,
  shrunkName,
  type ShrinkResult,
  type ShrinkSettings,
} from './shrinkCore';
import type { ShrinkReply, ShrinkRequest } from './shrink.worker';

/**
 * Light copies of uploaded photos for everything sent to the server (/api/process, add pages,
 * notes.jpg / ZIP originals). The full-size File stays in the session for the "Original
 * images" download, which never leaves the browser.
 *
 * - One image at a time (a 4000×5333 photo is ~85 MB of pixels while decoded).
 * - In a Web Worker with OffscreenCanvas when available, so the page doesn't freeze; else on
 *   the main thread with <canvas>; else (or on any error) the original file is used.
 * - Results are cached per File, so processing then exporting shrinks each photo once.
 */

/** Runs one shrink; null when this browser can't shrink at all. */
export type ShrinkRunner = (file: File, settings: ShrinkSettings) => Promise<ShrinkResult>;

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 0;

function workerRunner(file: File, settings: ShrinkSettings): Promise<ShrinkResult> {
  if (!worker) {
    worker = new Worker(new URL('./shrink.worker.ts', import.meta.url), { type: 'module' });
  }
  const w = worker;
  const id = (nextId += 1);
  return new Promise<ShrinkResult>((resolve, reject) => {
    const cleanup = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    const onMessage = (event: MessageEvent<ShrinkReply>) => {
      const reply = event.data;
      if (reply.id !== id) return;
      cleanup();
      if (reply.ok) resolve({ blob: reply.blob, width: reply.width, height: reply.height });
      else reject(new Error(reply.error));
    };
    const onError = (event: ErrorEvent) => {
      // The worker script itself failed (e.g. blocked or unsupported): don't use it again.
      cleanup();
      workerBroken = true;
      w.terminate();
      worker = null;
      event.preventDefault();
      reject(new Error('Shrink worker failed'));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const request: ShrinkRequest = { id, file, settings };
    w.postMessage(request);
  });
}

async function mainThreadRunner(file: File, settings: ShrinkSettings): Promise<ShrinkResult> {
  const { mainThreadEngine } = await import('./canvasEngine');
  return shrinkWithEngine(file, mainThreadEngine, settings);
}

/** Picks the best runner this browser supports (null = can't shrink; send originals). */
export function defaultRunner(): ShrinkRunner | null {
  const hasBitmap = typeof createImageBitmap === 'function';
  if (
    !workerBroken &&
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    hasBitmap
  ) {
    return async (file, settings) => {
      try {
        return await workerRunner(file, settings);
      } catch {
        // Worker unusable here (e.g. Safari < 16.4 has OffscreenCanvas without a 2D context):
        // try the main thread; if that fails too, shrinkForUpload sends the original.
        const result = await mainThreadRunner(file, settings);
        workerBroken = true; // the main thread works where the worker didn't: use it from now on
        return result;
      }
    };
  }
  if (typeof document !== 'undefined' && typeof HTMLCanvasElement === 'function') {
    // jsdom has HTMLCanvasElement but no 2D context; getContext returns null → original is used.
    return mainThreadRunner;
  }
  return null;
}

/**
 * Light copy of one file (or the file itself). Never rejects: any failure sends the original.
 */
export async function shrinkForUpload(
  file: File,
  runner: ShrinkRunner | null = defaultRunner(),
  settings: ShrinkSettings = DEFAULT_SHRINK_SETTINGS,
): Promise<File> {
  if (!runner || !isShrinkable(file)) return file;
  try {
    const { blob } = await runner(file, settings);
    if (!blob) return file;
    return new File([blob], shrunkName(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

const cache = new WeakMap<File, Promise<File>>();
let queue: Promise<unknown> = Promise.resolve();
let runnerOverride: ShrinkRunner | null | undefined;

/** Test hook: use this runner for the cached queue (`undefined` restores the default). */
export function setShrinkRunnerForTests(runner: ShrinkRunner | null | undefined) {
  runnerOverride = runner;
}

/** Cached, one-at-a-time light copy of `file`. */
export function uploadCopy(file: File): Promise<File> {
  const cached = cache.get(file);
  if (cached) return cached;
  const runner = runnerOverride === undefined ? defaultRunner() : runnerOverride;
  const job = queue.then(() => shrinkForUpload(file, runner));
  queue = job.catch(() => undefined);
  cache.set(file, job);
  return job;
}

/** Starts shrinking in the background (e.g. as soon as photos are added). */
export function warmUploadCopies(files: readonly File[]): void {
  for (const file of files) void uploadCopy(file);
}

/**
 * Light copies of `files`, in order. Rejects with a friendly ApiError when a file is still
 * over the server's per-file limit (a big photo this browser couldn't shrink).
 */
export async function prepareUploads(
  files: readonly File[],
  maxFileBytes: number,
): Promise<File[]> {
  const prepared: File[] = [];
  for (const file of files) prepared.push(await uploadCopy(file));
  const tooBig = prepared.find((f) => f.size > maxFileBytes);
  if (tooBig) {
    throw new ApiError(
      'PAYLOAD_TOO_LARGE',
      `${tooBig.name} is ${formatBytes(tooBig.size)} and couldn’t be made smaller in this browser. The limit is ${formatBytes(maxFileBytes)} per file — use a smaller photo.`,
      0,
      false,
    );
  }
  return prepared;
}
