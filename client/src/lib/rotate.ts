import {
  ROTATE_JPEG_QUALITY,
  rotatedType,
  rotateWithEngine,
  type RotateResult,
  type RotateType,
} from './rotateCore';
import type { RotateReply, RotateRequest } from './rotate.worker';

/**
 * Turns a JPG/PNG page a quarter turn clockwise (Preview). Same approach as lib/shrink.ts:
 * a Web Worker with OffscreenCanvas when available, else the main thread with <canvas>, and
 * one image at a time, so a phone never holds two decoded full-size photos at once.
 */

export type RotateRunner = (file: File, type: RotateType, quality: number) => Promise<RotateResult>;

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 0;

function workerRunner(file: File, type: RotateType, quality: number): Promise<RotateResult> {
  if (!worker) {
    worker = new Worker(new URL('./rotate.worker.ts', import.meta.url), { type: 'module' });
  }
  const w = worker;
  const id = (nextId += 1);
  return new Promise<RotateResult>((resolve, reject) => {
    const cleanup = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    const onMessage = (event: MessageEvent<RotateReply>) => {
      const reply = event.data;
      if (reply.id !== id) return;
      cleanup();
      if (reply.ok) resolve({ blob: reply.blob, width: reply.width, height: reply.height });
      else reject(new Error(reply.error));
    };
    const onError = (event: ErrorEvent) => {
      cleanup();
      workerBroken = true;
      w.terminate();
      worker = null;
      event.preventDefault();
      reject(new Error('Rotate worker failed'));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const request: RotateRequest = { id, file, type, quality };
    w.postMessage(request);
  });
}

async function mainThreadRunner(
  file: File,
  type: RotateType,
  quality: number,
): Promise<RotateResult> {
  const { mainThreadRotateEngine } = await import('./canvasEngine');
  return rotateWithEngine(file, mainThreadRotateEngine, type, quality);
}

/** The best runner this browser supports (null = can't rotate here). */
export function defaultRotateRunner(): RotateRunner | null {
  if (
    !workerBroken &&
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    typeof createImageBitmap === 'function'
  ) {
    return async (file, type, quality) => {
      try {
        return await workerRunner(file, type, quality);
      } catch {
        // E.g. OffscreenCanvas without a 2D context (older Safari): try the main thread.
        const result = await mainThreadRunner(file, type, quality);
        workerBroken = true;
        return result;
      }
    };
  }
  if (typeof document !== 'undefined' && typeof HTMLCanvasElement === 'function') {
    return mainThreadRunner;
  }
  return null;
}

let queue: Promise<unknown> = Promise.resolve();
let runnerOverride: RotateRunner | null | undefined;

/** Test hook: use this runner (`undefined` restores the default). */
export function setRotateRunnerForTests(runner: RotateRunner | null | undefined) {
  runnerOverride = runner;
}

/**
 * A copy of `file` turned 90° clockwise: same name and type, a fresh lastModified. Runs after
 * any rotation already in progress. Rejects when this browser can't do it (the caller keeps
 * the original).
 */
export function rotateClockwise(file: File): Promise<File> {
  const runner = runnerOverride === undefined ? defaultRotateRunner() : runnerOverride;
  const job = queue.then(async () => {
    if (!runner) throw new Error('This browser can’t rotate images');
    const type = rotatedType(file);
    const { blob } = await runner(file, type, ROTATE_JPEG_QUALITY);
    return new File([blob], file.name, {
      type: file.type || type,
      lastModified: Math.max(Date.now(), file.lastModified + 1),
    });
  });
  queue = job.catch(() => undefined);
  return job;
}
