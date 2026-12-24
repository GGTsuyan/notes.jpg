/**
 * Worker-thread entry for export builds (D81). Receives one job at a time from `WorkerPool`,
 * builds it with the same `buildExport` the main thread would use, and transfers the bytes back.
 * Never logs study content.
 */
import { parentPort } from 'node:worker_threads';
import { buildExport, type BuildJob } from './build.js';
import type { WorkerRequest, WorkerResponse } from './runner.js';

if (!parentPort) throw new Error('build-worker must run in a worker thread');
const port = parentPort;

/** An ArrayBuffer holding exactly these bytes (transferable without copying when possible). */
function ownBuffer(buf: Buffer): ArrayBuffer {
  if (
    buf.byteOffset === 0 &&
    buf.byteLength === buf.buffer.byteLength &&
    buf.buffer instanceof ArrayBuffer
  ) {
    return buf.buffer;
  }
  const copy = new ArrayBuffer(buf.byteLength);
  new Uint8Array(copy).set(buf);
  return copy;
}

port.on('message', async (msg: WorkerRequest) => {
  let reply: WorkerResponse;
  let transfer: ArrayBuffer[] = [];
  try {
    const job: BuildJob = {
      format: msg.format,
      data: msg.data,
      takeOriginals: true, // transferred or cloned: this thread's own memory either way
      hexInfo: msg.hexInfo,
      reviewerPdf: msg.reviewerPdf && Buffer.from(msg.reviewerPdf.buffer),
      originals: msg.originals.map((o) => ({
        kind: o.kind,
        data: Buffer.from(o.data.buffer, o.data.byteOffset, o.data.byteLength),
      })),
    };
    const bytes = ownBuffer(await buildExport(job));
    reply = { id: msg.id, ok: true, bytes };
    transfer = [bytes];
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    reply = { id: msg.id, ok: false, name: e.name, message: e.message };
  }
  port.postMessage(reply, transfer);
});
