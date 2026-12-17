/// <reference lib="webworker" />
import { offscreenEngine } from './canvasEngine';
import { shrinkWithEngine, type ShrinkSettings } from './shrinkCore';

export interface ShrinkRequest {
  id: number;
  file: Blob;
  settings: ShrinkSettings;
}

export type ShrinkReply =
  | { id: number; ok: true; blob: Blob | null; width: number; height: number }
  | { id: number; ok: false; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<ShrinkRequest>) => {
  const { id, file, settings } = event.data;
  let reply: ShrinkReply;
  try {
    const result = await shrinkWithEngine(file, offscreenEngine, settings);
    reply = { id, ok: true, ...result };
  } catch (err) {
    reply = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  scope.postMessage(reply);
};
