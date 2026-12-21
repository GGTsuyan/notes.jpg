import { afterEach, describe, expect, it, vi } from 'vitest';
import { contentFingerprint, FINGERPRINT_BYTES } from '../src/lib/fingerprint';
import { summarizeAdded, validateFiles, validateFilesAsync } from '../src/lib/validation';

const limits = { maxFiles: 10, maxFileBytes: 10 * 1024 * 1024 };

/** `size` bytes from a seed: same seed + size = same bytes. */
function bytes(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + seed) & 0xff;
  return out;
}

const photo = (
  name: string,
  data: Uint8Array<ArrayBuffer>,
  lastModified: number,
  type = 'image/jpeg',
) => new File([data], name, { type, lastModified });

afterEach(() => vi.restoreAllMocks());

describe('validateFilesAsync (content check for repeat picks)', () => {
  it('skips the same bytes picked again with a new lastModified (iPhone picker)', async () => {
    const data = bytes(200_000, 7);
    const first = photo('IMG_0001.jpg', data, 1000);
    const again = photo('IMG_0001.jpg', data, 2000);
    // The old signature check alone doesn't catch it.
    expect(validateFiles([again], [first], limits).accepted).toHaveLength(1);

    const result = await validateFilesAsync([again], [first], limits);
    expect(result.accepted).toHaveLength(0);
    expect(result.duplicates).toEqual(['IMG_0001.jpg']);
    expect(result.errors).toEqual(['IMG_0001.jpg looks like a page you already added — skipped.']);
    expect(summarizeAdded(result)).toBe('No files added · 1 file already added, skipped');
  });

  it('keeps a different photo of the same size and type', async () => {
    const first = photo('a.jpg', bytes(200_000, 1), 1);
    const other = photo('b.jpg', bytes(200_000, 2), 2);
    const result = await validateFilesAsync([other], [first], limits);
    expect(result.accepted.map((a) => a.file)).toEqual([other]);
    expect(result.errors).toEqual([]);
  });

  it('keeps a file whose middle differs only when the ends differ (first and last 64 KB are read)', async () => {
    const a = bytes(3 * FINGERPRINT_BYTES, 3);
    const b = a.slice();
    b[b.length - 1] = (b[b.length - 1]! + 1) & 0xff; // last byte differs
    const result = await validateFilesAsync(
      [photo('two.jpg', b, 2)],
      [photo('one.jpg', a, 1)],
      limits,
    );
    expect(result.accepted).toHaveLength(1);
  });

  it('reads nothing when sizes differ (no hashing for ordinary uploads)', async () => {
    const slice = vi.spyOn(Blob.prototype, 'slice');
    const digest = vi.spyOn(crypto.subtle, 'digest');
    const result = await validateFilesAsync(
      [photo('b.jpg', bytes(1000, 1), 2), photo('c.png', bytes(1000, 1), 3, 'image/png')],
      [photo('a.jpg', bytes(999, 1), 1)],
      limits,
    );
    expect(result.accepted).toHaveLength(2); // same size but different type: not compared
    expect(slice).not.toHaveBeenCalled();
    expect(digest).not.toHaveBeenCalled();
  });

  it('catches a repeat inside one pick, and pages already in the notes (Add pages)', async () => {
    const data = bytes(5000, 9);
    const inNotes = photo('page-1.jpg', data, 1);
    const result = await validateFilesAsync([photo('IMG_9.jpg', data, 5)], [], limits, {
      known: [inNotes],
      knownMessage: (n) => `${n} is already in these notes, so it was skipped.`,
    });
    expect(result.accepted).toHaveLength(0);
    expect(result.errors).toEqual(['IMG_9.jpg looks like a page you already added — skipped.']);

    const twice = await validateFilesAsync(
      [photo('x.jpg', data, 1), photo('x.jpg', data, 2)],
      [],
      limits,
    );
    expect(twice.accepted).toHaveLength(1);
    expect(twice.duplicates).toEqual(['x.jpg']);
  });

  it('keeps the old wording for exact signature repeats', async () => {
    const a = photo('a.jpg', bytes(100, 1), 1);
    const result = await validateFilesAsync([a], [a], limits);
    expect(result.errors).toEqual(['a.jpg is already added.']);
  });

  it('caches fingerprints per file', async () => {
    const file = photo('a.jpg', bytes(100, 1), 1);
    const slice = vi.spyOn(file, 'slice');
    const first = await contentFingerprint(file);
    expect(await contentFingerprint(file)).toBe(first);
    expect(slice).toHaveBeenCalledTimes(1); // small file: one read of its start
  });
});
