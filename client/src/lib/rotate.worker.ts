/// <reference lib="webworker" />
import { offscreenRotateEngine } from './canvasEngine';
import { rotateWithEngine, type RotateType } from './rotateCore';

export interface RotateRequest {
  id: number;
  file: Blob;
  type: RotateType;
  quality: number;
}

export type RotateReply =
  | { id: number; ok: true; blob: Blob; width: number; height: number }
  | { id: number; ok: false; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<RotateRequest>) => {
  const { id, file, type, quality } = event.data;
  let reply: RotateReply;
  try {
    const result = await rotateWithEngine(file, offscreenRotateEngine, type, quality);
    reply = { id, ok: true, ...result };
  } catch (err) {
    reply = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  scope.postMessage(reply);
};
