import zlib from 'node:zlib';

/**
 * Small ZIP writer (D46, D61) used for the standalone `.zip` download AND by the Phase 7
 * polyglot assembler, which needs two things archive libraries don't offer:
 * - `baseOffset`: the archive starts at byte `baseOffset` of a larger file, so every local
 *   header offset (central directory + EOCD) is absolute within that file;
 * - a trailing EOCD `comment` whose content depends on where it lands (the PDF xref). Use
 *   {@link prepareZip}: its `commentOffset` is known before the comment is written.
 *
 * Deflate (raw, `zlib.deflateRawSync`) or store per entry (stored when deflate doesn't help),
 * CRC-32 via `zlib.crc32`, UTF-8 names (general purpose bit 11), DOS timestamps. No ZIP64,
 * no encryption, no data descriptors. Limits are enforced (see {@link ZIP_LIMITS}).
 */

export interface ZipEntry {
  /** Path inside the archive, `/`-separated, relative (e.g. `originals/page-1.jpg`). */
  name: string;
  data: Buffer;
}

export interface ZipOptions {
  /** Absolute file offset where the archive's first byte will be placed (default 0). */
  baseOffset?: number;
  /** zlib level 0–9 (default 9). 0 stores every entry. */
  level?: number;
  /** Timestamp written for every entry (default: now). Local time, 2-second resolution. */
  date?: Date;
  /** Force `store` for every entry (Phase 7 may use it to avoid byte collisions). */
  store?: boolean;
  /**
   * Custom per-entry encoding (overrides `level`/`store`): returns the method (0 stored,
   * 8 deflate) and the bytes to write. The polyglot uses it to keep `-->` out of the archive.
   */
  encode?: (data: Buffer, index: number) => { method: 0 | 8; body: Buffer };
}

export const ZIP_LIMITS = {
  maxEntries: 0xffff,
  maxEntryBytes: 0xfffffffe,
  maxNameBytes: 0xffff,
  maxCommentBytes: 0xffff,
  /** Offsets and sizes are 32-bit (no ZIP64). */
  maxArchiveBytes: 0xfffffffe,
} as const;

export class ZipError extends Error {
  override name = 'ZipError';
}

/** Validates an archive path: relative, no `..`, no backslashes/drive letters/control chars. */
export function assertSafeZipName(name: string): void {
  if (
    name.length === 0 ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.includes('\\') ||
    /^[A-Za-z]:/.test(name) ||
    // eslint-disable-next-line no-control-regex -- rejecting control characters in names
    /[\u0000-\u001f\u007f]/.test(name) ||
    name.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new ZipError(`Unsafe ZIP entry name: ${JSON.stringify(name)}`);
  }
}

/**
 * DOS date/time in UTC (years before 1980 clamp to 1980-01-01). UTC, not the server's local
 * zone, so the same StudyData exports to the same bytes on every machine.
 */
export function dosDateTime(date: Date): { time: number; date: number } {
  const year = date.getUTCFullYear();
  if (year < 1980) return { time: 0, date: (1 << 5) | 1 };
  const y = Math.min(year, 2107);
  return {
    time:
      (date.getUTCHours() << 11) |
      (date.getUTCMinutes() << 5) |
      Math.floor(date.getUTCSeconds() / 2),
    date: ((y - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

export interface PreparedZip {
  /** Local entries + central directory + EOCD (with comment length 0, fixed by `finish`). */
  readonly length: number;
  /** Absolute offset where the EOCD comment will start (= baseOffset + length). */
  readonly commentOffset: number;
  /** Absolute offset of the central directory. */
  readonly centralDirectoryOffset: number;
  /** Returns the complete archive bytes with `comment` appended (≤ 65535 bytes). */
  finish(comment?: Buffer): Buffer;
  /**
   * The same bytes as {@link finish}, in pieces. Stored entries are the caller's own buffers, so
   * joining the pieces once is the only copy made of an attached original (D107).
   */
  finishParts(comment?: Buffer): Buffer[];
}

/** Compresses entries and lays out the archive; the EOCD comment is supplied later. */
export function prepareZip(entries: readonly ZipEntry[], options: ZipOptions = {}): PreparedZip {
  const baseOffset = options.baseOffset ?? 0;
  const level = options.level ?? 9;
  if (!Number.isSafeInteger(baseOffset) || baseOffset < 0) throw new ZipError('Invalid baseOffset');
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new ZipError('Invalid level');
  if (entries.length > ZIP_LIMITS.maxEntries) throw new ZipError('Too many ZIP entries');
  const { time, date } = dosDateTime(options.date ?? new Date());

  const seen = new Set<string>();
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = baseOffset;
  for (const [index, entry] of entries.entries()) {
    assertSafeZipName(entry.name);
    if (seen.has(entry.name)) throw new ZipError(`Duplicate ZIP entry: ${entry.name}`);
    seen.add(entry.name);
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length > ZIP_LIMITS.maxNameBytes) throw new ZipError('ZIP entry name too long');
    const data = entry.data;
    if (data.length > ZIP_LIMITS.maxEntryBytes)
      throw new ZipError(`ZIP entry too large: ${entry.name}`);

    let method = 0;
    let body = data;
    if (options.encode) {
      ({ method, body } = options.encode(data, index));
      if (method !== 0 && method !== 8) throw new ZipError('Invalid method from encode()');
      if (method === 0 && !body.equals(data)) throw new ZipError('Stored body must equal the data');
    } else if (!options.store && level > 0 && data.length > 0) {
      const deflated = zlib.deflateRawSync(data, { level });
      if (deflated.length < data.length) {
        method = 8;
        body = deflated;
      }
    }
    const crc = zlib.crc32(data) >>> 0;
    const flags = 0x0800; // UTF-8 names
    const version = method === 8 ? 20 : 10;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(version, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4); // made by: Unix (3), spec 2.0 — keeps the permission bits below
    ch.writeUInt16LE(version, 6);
    ch.writeUInt16LE(flags, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    // extra len 30, comment len 32, disk 34, internal attrs 36 = 0
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file, rw-r--r--
    if (offset > ZIP_LIMITS.maxArchiveBytes) throw new ZipError('ZIP too large (no ZIP64)');
    ch.writeUInt32LE(offset, 42);

    locals.push(lh, name, body);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }

  const cd = Buffer.concat(central);
  const centralDirectoryOffset = offset;
  const end = offset + cd.length + 22;
  if (end > ZIP_LIMITS.maxArchiveBytes) throw new ZipError('ZIP too large (no ZIP64)');

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(centralDirectoryOffset, 16);
  const finishParts = (comment: Buffer = Buffer.alloc(0)): Buffer[] => {
    if (comment.length > ZIP_LIMITS.maxCommentBytes) throw new ZipError('ZIP comment too long');
    const record = Buffer.from(eocd);
    record.writeUInt16LE(comment.length, 20);
    return [...locals, cd, record, comment];
  };

  return {
    length: end - baseOffset,
    commentOffset: end,
    centralDirectoryOffset,
    finish: (comment) => Buffer.concat(finishParts(comment)),
    finishParts,
  };
}

/** One-shot: `prepareZip(entries, options).finish(comment)`. */
export function writeZip(
  entries: readonly ZipEntry[],
  options: ZipOptions & { comment?: Buffer } = {},
): Buffer {
  return prepareZip(entries, options).finish(options.comment);
}
