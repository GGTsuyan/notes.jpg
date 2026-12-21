/**
 * A cheap content check for duplicate pages. The iPhone photo picker gives every pick a fresh
 * lastModified, so name + size + date (`fileSignature`) misses the same photo picked twice.
 * Files of the same size and type are compared by a fingerprint of their first and last 64 KB
 * (plus the size). Only size collisions are fingerprinted, so ordinary uploads read nothing.
 */

/** Bytes read from each end of the file. */
export const FINGERPRINT_BYTES = 64 * 1024;

const cache = new WeakMap<Blob, Promise<string | null>>();

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

async function compute(file: Blob): Promise<string> {
  const size = file.size;
  const parts = [file.slice(0, FINGERPRINT_BYTES)];
  if (size > FINGERPRINT_BYTES)
    parts.push(file.slice(Math.max(FINGERPRINT_BYTES, size - FINGERPRINT_BYTES)));
  const buffers = await Promise.all(parts.map((p) => p.arrayBuffer()));
  const total = buffers.reduce((n, b) => n + b.byteLength, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const b of buffers) {
    bytes.set(new Uint8Array(b), offset);
    offset += b.byteLength;
  }
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    return `${size}:${hex(new Uint8Array(digest))}`;
  }
  // No Web Crypto (an insecure context): compare the bytes themselves.
  return `${size}:raw:${hex(bytes)}`;
}

/** Fingerprint of `file` (cached per File), or null when it couldn't be read. */
export function contentFingerprint(file: Blob): Promise<string | null> {
  const cached = cache.get(file);
  if (cached) return cached;
  const job = compute(file).catch(() => null);
  cache.set(file, job);
  return job;
}
