// Dependency-free strict ZIP reader: used by the polyglot verifier (verifyNotesJpg), server tests and e2e.
import zlib from 'node:zlib';

export interface ZipFileEntry {
  name: string;
  /** Stored entries are a view into the archive, not a copy. */
  data: Buffer;
  method: number;
  flags: number;
  localOffset: number;
}

/**
 * Independent strict ZIP reader: finds the EOCD (even behind a comment), walks the
 * central directory, checks each local header matches, inflates and verifies CRC-32.
 */
export function readZip(buf: Buffer): { entries: ZipFileEntry[]; comment: Buffer } {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('EOCD not found');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize !== eocd) throw new Error('central directory does not end at EOCD');
  const comment = buf.subarray(eocd + 22);
  const entries: ZipFileEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central header');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    if (buf.readUInt32LE(localOffset) !== 0x04034b50)
      throw new Error(`bad local header for ${name}`);
    const lnlen = buf.readUInt16LE(localOffset + 26);
    const lxlen = buf.readUInt16LE(localOffset + 28);
    if (buf.subarray(localOffset + 30, localOffset + 30 + lnlen).toString('utf8') !== name) {
      throw new Error(`local name mismatch for ${name}`);
    }
    const start = localOffset + 30 + lnlen + lxlen;
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : method === 0 ? raw : null;
    if (!data) throw new Error(`unsupported method ${method}`);
    if (data.length !== usize) throw new Error(`size mismatch for ${name}`);
    if (zlib.crc32(data) >>> 0 !== crc) throw new Error(`CRC mismatch for ${name}`);
    entries.push({ name, data, method, flags, localOffset });
  }
  return { entries, comment };
}

/** Limits for reading an UNTRUSTED archive (import). */
export interface SafeZipLimits {
  /** Max entries in the central directory. */
  maxEntries: number;
  /** Max uncompressed size of one extracted entry. */
  maxEntryBytes: number;
  /** Max sum of the declared uncompressed sizes of all entries. */
  maxTotalBytes: number;
  /** Max uncompressed/compressed ratio for entries larger than 1 MiB (zip-bomb guard). */
  maxRatio: number;
}

export const DEFAULT_SAFE_ZIP_LIMITS: SafeZipLimits = {
  maxEntries: 256,
  maxEntryBytes: 50 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxRatio: 200,
};

export class UnsafeZipError extends Error {
  override name = 'UnsafeZipError';
}

export interface SafeZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Offset of the compressed data (after the local header). */
  dataStart: number;
  isDirectory: boolean;
}

/** Relative, no `..`/`.`/empty segments, no backslash, drive letter or control characters. */
export function isSafeEntryName(name: string): boolean {
  const body = name.endsWith('/') ? name.slice(0, -1) : name;
  return !(
    body.length === 0 ||
    body.startsWith('/') ||
    body.includes('\\') ||
    /^[A-Za-z]:/.test(body) ||
    // eslint-disable-next-line no-control-regex -- rejecting control characters in names
    /[\u0000-\u001f\u007f]/.test(body) ||
    body.split('/').some((part) => part === '' || part === '.' || part === '..')
  );
}

/**
 * Lists an untrusted ZIP without inflating anything: every offset and size is bounds-checked,
 * names must be safe (no path traversal), encrypted/ZIP64 archives and suspicious
 * compression ratios (zip bombs) are refused with `UnsafeZipError`. Returns null when there is
 * no ZIP end record at all (not a ZIP).
 */
export function listZipSafe(
  buf: Buffer,
  limits: SafeZipLimits = DEFAULT_SAFE_ZIP_LIMITS,
): SafeZipEntry[] | null {
  if (buf.length < 22) return null;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 8) !== count) {
    throw new UnsafeZipError('multi-disk archives are not supported');
  }
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new UnsafeZipError('ZIP64 archives are not supported');
  }
  if (count > limits.maxEntries) throw new UnsafeZipError(`too many entries (${count})`);
  if (cdOffset + cdSize !== eocd) throw new UnsafeZipError('central directory is damaged');

  const entries: SafeZipEntry[] = [];
  const names = new Set<string>();
  let declaredTotal = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new UnsafeZipError('central directory is damaged');
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    if (p + 46 + nlen + xlen + clen > eocd)
      throw new UnsafeZipError('central directory is damaged');
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;

    if (!isSafeEntryName(name))
      throw new UnsafeZipError(`unsafe entry name ${JSON.stringify(name)}`);
    if (names.has(name)) throw new UnsafeZipError(`duplicate entry ${JSON.stringify(name)}`);
    names.add(name);
    if (flags & 0x1) throw new UnsafeZipError('encrypted archives are not supported');
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new UnsafeZipError('ZIP64 archives are not supported');
    }
    if (size > 1024 * 1024 && size > Math.max(1, compressedSize) * limits.maxRatio) {
      throw new UnsafeZipError(`suspicious compression ratio for ${JSON.stringify(name)}`);
    }
    declaredTotal += size;
    if (declaredTotal > limits.maxTotalBytes) throw new UnsafeZipError('archive is too large');

    if (localOffset + 30 > cdOffset || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new UnsafeZipError(`bad local header for ${JSON.stringify(name)}`);
    }
    const lnlen = buf.readUInt16LE(localOffset + 26);
    const lxlen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lnlen + lxlen;
    if (buf.subarray(localOffset + 30, localOffset + 30 + lnlen).toString('utf8') !== name) {
      throw new UnsafeZipError(`local name mismatch for ${JSON.stringify(name)}`);
    }
    if (dataStart + compressedSize > cdOffset) {
      throw new UnsafeZipError(`entry ${JSON.stringify(name)} runs past the archive`);
    }
    entries.push({
      name,
      method,
      flags,
      crc,
      compressedSize,
      size,
      dataStart,
      isDirectory: name.endsWith('/'),
    });
  }
  return entries;
}

/**
 * Extracts one entry listed by `listZipSafe`. The inflater is capped at the declared size (and
 * `maxBytes`), so a lying header can't make it allocate more; size and CRC-32 are verified.
 */
export function extractZipEntrySafe(buf: Buffer, entry: SafeZipEntry, maxBytes: number): Buffer {
  if (entry.size > maxBytes) throw new UnsafeZipError(`${entry.name} is too large`);
  const raw = buf.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let data: Buffer;
  if (entry.method === 0) {
    data = Buffer.from(raw);
  } else if (entry.method === 8) {
    try {
      data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.size) });
    } catch {
      throw new UnsafeZipError(`${entry.name} is damaged or larger than declared`);
    }
  } else {
    throw new UnsafeZipError(`unsupported compression method ${entry.method}`);
  }
  if (data.length !== entry.size) throw new UnsafeZipError(`size mismatch for ${entry.name}`);
  if (zlib.crc32(data) >>> 0 !== entry.crc)
    throw new UnsafeZipError(`CRC mismatch for ${entry.name}`);
  return data;
}
