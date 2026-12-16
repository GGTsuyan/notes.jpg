import zlib from 'node:zlib';

/**
 * Byte-level helpers for the notes.jpg polyglot (D47, D52, D65).
 *
 * Everything after the HTML layer's final `<!--` (and the JPEG bytes between the COM segment's
 * `<!--` and the layer's `-->`) must never contain an HTML comment terminator: `-->` or `--!>`.
 * Compressed data is effectively random, so a long enough stream eventually contains one
 * (about once per 16 MB). These helpers find terminators and produce DEFLATE streams that are
 * guaranteed not to contain them:
 *
 * 1. try zlib with several settings (different settings → different bytes);
 * 2. fall back to {@link fixedHuffmanDeflateRaw}, our own literal-only encoder with fixed Huffman
 *    codes. Whenever a terminator would appear in its output it rolls back and inserts an empty
 *    block, which shifts the bit alignment of everything that follows (10 bits) — so it can
 *    always route around a terminator. zlib may emit *stored* blocks (raw input bytes) for
 *    incompressible data like photos, which no zlib setting can change; this encoder never does.
 */

const TERMINATORS = [Buffer.from('-->', 'latin1'), Buffer.from('--!>', 'latin1')];

/** Index of the first `-->` or `--!>` in `buf[start, end)`, or -1. */
export function findCommentTerminator(buf: Buffer, start = 0, end = buf.length): number {
  const region = buf.subarray(start, end);
  let best = -1;
  for (const t of TERMINATORS) {
    const i = region.indexOf(t);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best < 0 ? -1 : start + best;
}

export function hasCommentTerminator(buf: Buffer): boolean {
  return findCommentTerminator(buf) >= 0;
}

export class CommentSafeError extends Error {
  override name = 'CommentSafeError';
}

// ---------------------------------------------------------------------------------------------
// Fixed-Huffman literal-only DEFLATE (RFC 1951 §3.2.6) with terminator avoidance.

/** Reversed fixed Huffman codes for literals 0–255 and end-of-block (256). */
const FIXED_CODES: { code: number; bits: number }[] = (() => {
  const reverse = (v: number, bits: number) => {
    let r = 0;
    for (let i = 0; i < bits; i++) r = (r << 1) | ((v >> i) & 1);
    return r;
  };
  const table: { code: number; bits: number }[] = [];
  for (let lit = 0; lit <= 256; lit++) {
    let code: number;
    let bits: number;
    if (lit <= 143) [code, bits] = [0x30 + lit, 8];
    else if (lit <= 255) [code, bits] = [0x190 + (lit - 144), 9];
    else [code, bits] = [0, 7]; // 256 = end of block
    table.push({ code: reverse(code, bits), bits });
  }
  return table;
})();

class BitWriter {
  private out: Buffer;
  len = 0;
  private bitBuf = 0;
  private bitCount = 0;
  constructor(capacity: number) {
    this.out = Buffer.alloc(Math.max(64, capacity));
  }
  private ensure(extra: number) {
    if (this.len + extra <= this.out.length) return;
    const next = Buffer.alloc(Math.max(this.out.length * 2, this.len + extra));
    this.out.copy(next, 0, 0, this.len);
    this.out = next;
  }
  write(value: number, bits: number) {
    this.bitBuf |= value << this.bitCount;
    this.bitCount += bits;
    if (this.bitCount >= 8) {
      this.ensure(4);
      while (this.bitCount >= 8) {
        this.out[this.len++] = this.bitBuf & 0xff;
        this.bitBuf >>>= 8;
        this.bitCount -= 8;
      }
    }
  }
  snapshot() {
    return { len: this.len, bitBuf: this.bitBuf, bitCount: this.bitCount };
  }
  restore(s: { len: number; bitBuf: number; bitCount: number }) {
    this.len = s.len;
    this.bitBuf = s.bitBuf;
    this.bitCount = s.bitCount;
  }
  /** Pads the last partial byte with zero bits. */
  flush() {
    if (this.bitCount > 0) this.write(0, 8 - this.bitCount);
  }
  bytes(): Buffer {
    return this.out.subarray(0, this.len);
  }
}

const CHUNK = 2048;
const MAX_SHIFTS = 8;

/**
 * Raw DEFLATE of `data` using only fixed-Huffman literal blocks, guaranteed free of `-->` and
 * `--!>`. About 5% larger than the input for incompressible data. `before` (default empty) are
 * bytes that will directly precede the stream in the file; terminators spanning the boundary
 * are avoided too.
 */
export function fixedHuffmanDeflateRaw(
  data: Buffer,
  before: Buffer = Buffer.alloc(0),
  stats: { shifts: number; splits: number } = { shifts: 0, splits: 0 },
): Buffer {
  const lead = before.subarray(Math.max(0, before.length - 3));
  const w = new BitWriter(Math.ceil(data.length * 1.15) + 64);
  const clean = (from: number) => {
    // Check the bytes written since `from`, plus the 3 bytes before (terminators span chunks).
    const bytes = w.bytes();
    if (from >= 3) return findCommentTerminator(bytes, from - 3) < 0;
    const head = Buffer.concat([lead, bytes.subarray(0, Math.min(bytes.length, 8))]);
    return findCommentTerminator(head) < 0 && findCommentTerminator(bytes) < 0;
  };
  const header = (final: boolean) => w.write(final ? 0b011 : 0b010, 3); // BFINAL, BTYPE=01

  const encode = (start: number, end: number, final: boolean): void => {
    const s = w.snapshot();
    for (let shift = 0; shift <= MAX_SHIFTS; shift++) {
      w.restore(s);
      // Each empty block (header + end-of-block = 10 bits) shifts the alignment by 2 bits.
      for (let k = 0; k < shift; k++) {
        header(false);
        w.write(FIXED_CODES[256]!.code, FIXED_CODES[256]!.bits);
      }
      header(final);
      for (let i = start; i < end; i++) {
        const c = FIXED_CODES[data[i]!]!;
        w.write(c.code, c.bits);
      }
      w.write(FIXED_CODES[256]!.code, FIXED_CODES[256]!.bits);
      if (final) w.flush();
      if (clean(s.len)) {
        stats.shifts += shift;
        return;
      }
    }
    if (end - start > 1) {
      // Very unlikely: split the chunk so the block boundary moves.
      w.restore(s);
      stats.splits++;
      const mid = start + ((end - start) >> 1);
      encode(start, mid, false);
      encode(mid, end, final);
      return;
    }
    throw new CommentSafeError('Could not encode a DEFLATE stream without "-->"');
  };

  if (data.length === 0) {
    encode(0, 0, true);
  } else {
    for (let start = 0; start < data.length; start += CHUNK) {
      const end = Math.min(data.length, start + CHUNK);
      encode(start, end, end === data.length);
    }
  }
  return Buffer.from(w.bytes());
}

/** zlib settings tried (in rotated order) before the fixed-Huffman fallback. */
const ZLIB_VARIANTS: zlib.ZlibOptions[] = [
  { level: 9 },
  { level: 6 },
  { level: 1 },
  { level: 9, strategy: zlib.constants.Z_FILTERED },
  { level: 9, memLevel: 9 },
  { level: 4 },
];

export interface CleanDeflateResult {
  /** 0 = stored, 8 = deflated */
  method: 0 | 8;
  body: Buffer;
  /** Which kind of encoding was used (for tests / diagnostics). */
  via: 'stored' | 'zlib' | 'fixed';
  /** True when this is what a plain ZIP writer would have written (candidate 0). */
  normal: boolean;
}

/**
 * Encodes `data` for a ZIP entry so that the body contains no comment terminator.
 * `variant` rotates the order of candidates, so a retry produces different bytes.
 * Candidate 0 is what a normal ZIP writer would do: deflate level 9 if it saves space, else stored.
 */
export function cleanZipBody(data: Buffer, variant = 0): CleanDeflateResult {
  const candidates: (() => CleanDeflateResult)[] = [
    () => {
      if (data.length === 0) return { method: 0, body: data, via: 'stored', normal: true };
      const d = zlib.deflateRawSync(data, { level: 9 });
      return d.length < data.length
        ? { method: 8, body: d, via: 'zlib', normal: true }
        : { method: 0, body: data, via: 'stored', normal: true };
    },
    ...ZLIB_VARIANTS.slice(1).map((opts) => (): CleanDeflateResult => ({
      method: 8,
      body: zlib.deflateRawSync(data, opts),
      via: 'zlib',
      normal: false,
    })),
  ];
  const n = candidates.length;
  for (let k = 0; k < n; k++) {
    const result = candidates[(k + variant) % n]!();
    if (!hasCommentTerminator(result.body)) return result;
  }
  return { method: 8, body: fixedHuffmanDeflateRaw(data), via: 'fixed', normal: false };
}

function adler32(data: Buffer): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length;) {
    const end = Math.min(data.length, i + 3800);
    for (; i < end; i++) {
      a += data[i]!;
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * zlib-wrapped (RFC 1950) DEFLATE of `data` with no comment terminator, for PDF
 * `/FlateDecode` streams. Throws `CommentSafeError` in the (≈1 in 8 million) case where the
 * Adler-32 checksum itself contains one.
 */
export function cleanZlibStream(data: Buffer): Buffer {
  const trailer = Buffer.alloc(4);
  trailer.writeUInt32BE(adler32(data), 0);
  const header = Buffer.from([0x78, 0x9c]);
  for (const opts of ZLIB_VARIANTS) {
    const raw = zlib.deflateRawSync(data, opts);
    const out = Buffer.concat([header, raw, trailer]);
    if (!hasCommentTerminator(out)) return out;
  }
  const out = Buffer.concat([header, fixedHuffmanDeflateRaw(data, header), trailer]);
  if (hasCommentTerminator(out)) {
    throw new CommentSafeError('A PDF stream checksum contains "-->"; cannot encode it safely');
  }
  return out;
}
