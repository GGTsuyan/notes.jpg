import { Worker } from 'node:worker_threads';
import type { StudyData } from '@notes-jpg/shared';
import { HttpError } from '../errors.js';
import { buildExport, type BuildFormat, type BuildJob } from './build.js';

/**
 * Where export builds run (D81). A max-size notes.jpg is seconds of synchronous pdfkit/fontkit
 * work; on the main thread that would freeze every other request (health checks included).
 *
 * - `WorkerPool` (production default): `size` worker threads, one job each at a time, jobs
 *   queued FIFO. A job that exceeds `timeoutMs`, or whose client goes away, terminates its
 *   worker (the CPU work really stops); a crashed or out-of-memory worker only fails its job.
 *   Idle workers exit after `idleMs` and are re-created on demand.
 *   Large jobs get a new worker that exits when done, and large notes render their PDF in one of
 *   their own first: that memory only goes back to the system with the thread (D107).
 * - `InlineRunner`: same `buildExport` on the main thread (unit tests, EXPORT_WORKERS=false).
 */
export interface ExportRunner {
  run(job: BuildJob, options?: { signal?: AbortSignal }): Promise<Buffer>;
  close(): Promise<void>;
}

export class InlineRunner implements ExportRunner {
  async run(job: BuildJob, options: { signal?: AbortSignal } = {}): Promise<Buffer> {
    if (options.signal?.aborted) throw abortedError();
    return buildExport(job);
  }

  async close(): Promise<void> {}
}

/** Message to the worker (Buffers travel as Uint8Arrays). */
export interface WorkerRequest {
  id: number;
  format: BuildFormat;
  data: StudyData;
  originals: { kind: 'jpeg' | 'png' | 'pdf'; data: Uint8Array }[];
  hexInfo?: boolean;
  /** Owns its whole ArrayBuffer. */
  reviewerPdf?: Uint8Array;
}

export type WorkerResponse =
  | { id: number; ok: true; bytes: ArrayBuffer }
  | { id: number; ok: false; name: string; message: string };

export interface WorkerPoolOptions {
  size: number;
  timeoutMs: number;
  /** Terminate a worker after this long without work (default 5 min). */
  idleMs?: number;
  /** V8 heap cap per worker (MB); an over-large build fails alone instead of killing the server. */
  maxOldGenerationSizeMb?: number;
  /** Worker script (default: build-worker.js next to this file, .ts under tsx/vitest). */
  workerUrl?: URL;
}

/** Notes with more JSON than this are "large" (a long real set is about 100 KB, the maximum 2 MB). */
const LARGE_NOTES_CHARS = 300_000;
const LARGE_ORIGINALS_BYTES = 8 * 1024 * 1024;

interface PendingJob {
  id: number;
  job: BuildJob;
  /** Run in a new worker and end it afterwards. */
  large: boolean;
  resolve: (buf: Buffer) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Slot {
  worker: Worker;
  /** Has it built anything yet? */
  used: boolean;
  current: PendingJob | null;
  timer: NodeJS.Timeout | null;
  idleTimer: NodeJS.Timeout | null;
}

function abortedError(): Error {
  const err = new Error('The export was cancelled');
  err.name = 'AbortError';
  return err;
}

function timeoutError(): HttpError {
  return new HttpError(
    503,
    'EXPORT_TIMEOUT',
    'Making this file took too long. Try again, or remove some pages or text.',
    undefined,
    { 'Retry-After': '30' },
  );
}

/** Running from TypeScript sources (tsx / vitest) rather than the compiled dist? */
const FROM_SOURCE = import.meta.url.endsWith('.ts');

export class WorkerPool implements ExportRunner {
  private readonly slots: Slot[] = [];
  private readonly queue: PendingJob[] = [];
  private nextId = 1;
  private closed = false;
  /** Workers being terminated; their memory still counts. */
  private stopping = 0;
  private readonly workerUrl: URL;
  private readonly idleMs: number;

  constructor(private readonly options: WorkerPoolOptions) {
    this.workerUrl =
      options.workerUrl ??
      new URL(FROM_SOURCE ? './build-worker.ts' : './build-worker.js', import.meta.url);
    this.idleMs = options.idleMs ?? 5 * 60_000;
  }

  /** Workers currently alive (for tests/diagnostics). */
  get workers(): number {
    return this.slots.length;
  }

  async run(job: BuildJob, options: { signal?: AbortSignal } = {}): Promise<Buffer> {
    const largeNotes = JSON.stringify(job.data).length > LARGE_NOTES_CHARS;
    if (!largeNotes) {
      const attached = (job.originals ?? []).reduce((sum, o) => sum + o.data.length, 0);
      return this.enqueue(job, attached > LARGE_ORIGINALS_BYTES, options);
    }
    if (job.format !== 'jpg' && job.format !== 'zip') return this.enqueue(job, true, options);
    const reviewerPdf = await this.enqueue(
      { format: 'pdf', data: job.data, hexInfo: job.format === 'jpg' },
      true,
      options,
    );
    return this.enqueue({ ...job, reviewerPdf }, true, options);
  }

  private enqueue(
    job: BuildJob,
    large: boolean,
    options: { signal?: AbortSignal },
  ): Promise<Buffer> {
    if (this.closed) return Promise.reject(new Error('Export pool is closed'));
    if (options.signal?.aborted) return Promise.reject(abortedError());
    return new Promise<Buffer>((resolve, reject) => {
      const pending: PendingJob = { id: this.nextId++, job, large, resolve, reject };
      if (options.signal) {
        pending.signal = options.signal;
        pending.onAbort = () => this.abort(pending);
        options.signal.addEventListener('abort', pending.onAbort, { once: true });
      }
      this.queue.push(pending);
      this.dispatch();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const p of this.queue.splice(0)) this.settle(p, new Error('Export pool closed'));
    await Promise.all([...this.slots].map((s) => this.destroy(s, new Error('Export pool closed'))));
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      let slot = this.slots.find((s) => s.current === null);
      if (slot?.used && this.queue[0]!.large) {
        void this.destroy(slot, null); // dispatches again once the worker is gone
        return;
      }
      if (!slot) {
        if (this.slots.length + this.stopping >= this.options.size) return;
        slot = this.spawn();
      }
      const pending = this.queue.shift()!;
      this.start(slot, pending);
    }
  }

  private spawn(): Slot {
    const worker = new Worker(this.workerUrl, {
      // Under tsx/vitest the worker needs the TS loader and the shared package's source build.
      execArgv: FROM_SOURCE ? ['--import', 'tsx', '--conditions=source'] : [],
      resourceLimits: { maxOldGenerationSizeMb: this.options.maxOldGenerationSizeMb ?? 192 },
      stdout: false,
      stderr: false,
    });
    worker.unref();
    const slot: Slot = { worker, used: false, current: null, timer: null, idleTimer: null };
    worker.on('message', (msg: WorkerResponse) => this.onMessage(slot, msg));
    worker.on('error', (err) => {
      void this.destroy(slot, err);
    });
    worker.on('exit', () => {
      void this.destroy(slot, new Error('Export worker exited'));
    });
    this.slots.push(slot);
    return slot;
  }

  private start(slot: Slot, pending: PendingJob): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
    slot.current = pending;
    slot.used = true;
    slot.timer = setTimeout(() => {
      void this.destroy(slot, timeoutError());
    }, this.options.timeoutMs);
    const request: WorkerRequest = {
      id: pending.id,
      format: pending.job.format,
      data: pending.job.data,
      originals: (pending.job.originals ?? []).map((o) => ({
        kind: o.kind,
        data: new Uint8Array(o.data.buffer, o.data.byteOffset, o.data.byteLength),
      })),
      hexInfo: pending.job.hexInfo,
      reviewerPdf: pending.job.reviewerPdf && new Uint8Array(pending.job.reviewerPdf),
    };
    // Structured clone copies the originals, unless the caller gives them away. A buffer that is
    // only a part of a larger one (Node's shared pool) can't be given away and is still copied.
    const given = new Set<ArrayBuffer>();
    if (pending.job.takeOriginals)
      for (const { data } of request.originals)
        if (data.buffer instanceof ArrayBuffer && data.byteLength === data.buffer.byteLength)
          given.add(data.buffer);
    slot.worker.postMessage(request, [...given]);
  }

  private onMessage(slot: Slot, msg: WorkerResponse): void {
    const pending = slot.current;
    if (!pending || pending.id !== msg.id) return;
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.current = null;
    const finish = () => {
      if (msg.ok) return this.settle(pending, null, Buffer.from(msg.bytes));
      const err = new Error(msg.message);
      err.name = msg.name;
      this.settle(pending, err);
    };
    if (pending.large) {
      // Answer once its memory is back, so the next step can use it.
      void this.destroy(slot, null).then(finish);
      return;
    }
    finish();
    slot.idleTimer = setTimeout(() => {
      if (slot.current === null) void this.destroy(slot, null);
    }, this.idleMs);
    slot.idleTimer.unref();
    this.dispatch();
  }

  private abort(pending: PendingJob): void {
    const queued = this.queue.indexOf(pending);
    if (queued >= 0) {
      this.queue.splice(queued, 1);
      this.settle(pending, abortedError());
      return;
    }
    const slot = this.slots.find((s) => s.current === pending);
    // Stop the CPU work: nobody is waiting for this file any more.
    if (slot) void this.destroy(slot, abortedError());
  }

  /** Removes a worker; its current job (if any) fails with `reason`. */
  private async destroy(slot: Slot, reason: unknown): Promise<void> {
    const index = this.slots.indexOf(slot);
    if (index < 0) return;
    this.slots.splice(index, 1);
    if (slot.timer) clearTimeout(slot.timer);
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    const pending = slot.current;
    slot.current = null;
    if (pending) {
      const isOom =
        reason instanceof Error &&
        (reason as Error & { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
      this.settle(
        pending,
        isOom
          ? new HttpError(
              413,
              'PAYLOAD_TOO_LARGE',
              'These notes are too large to make this file. Remove some pages or text.',
            )
          : (reason ?? new Error('Export worker stopped')),
      );
    }
    this.stopping++;
    await slot.worker.terminate().catch(() => {});
    this.stopping--;
    if (!this.closed) this.dispatch();
  }

  private settle(pending: PendingJob, err: unknown, value?: Buffer): void {
    if (pending.signal && pending.onAbort) {
      pending.signal.removeEventListener('abort', pending.onAbort);
    }
    if (err) pending.reject(err);
    else pending.resolve(value!);
  }
}
