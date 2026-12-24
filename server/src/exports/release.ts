/**
 * Gives a finished buffer's memory back now instead of at some later garbage collection (D107):
 * with 50 MB of originals, two or three dead copies decide whether an export fits in 512 MB.
 * The buffer is empty afterwards, so call this only when nothing will read it again. A buffer
 * that is a part of a larger one (Node's shared pool) is left alone.
 */
export function releaseBuffer(buf: Uint8Array): void {
  const memory = buf.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer };
  if (!(memory instanceof ArrayBuffer) || buf.byteLength !== memory.byteLength) return;
  // ES2024 (Node 21+), not in the TypeScript lib used here.
  if (buf.byteLength > 0) memory.transfer?.(0);
}
