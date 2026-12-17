import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  prepareUploads,
  setShrinkRunnerForTests,
  shrinkForUpload,
  uploadCopy,
  type ShrinkRunner,
} from '../src/lib/shrink';
import {
  DEFAULT_SHRINK_SETTINGS,
  fitWithin,
  isShrinkable,
  needsShrink,
  shrinkWithEngine,
  shrunkName,
  type DecodedImage,
  type ShrinkEngine,
} from '../src/lib/shrinkCore';
import { maxInputBytes, validateFiles } from '../src/lib/validation';
import { makeFile } from './helpers';

const MB = 1024 * 1024;

afterEach(() => setShrinkRunnerForTests(null));

/** Fake canvas: "decodes" to the given (already upright) size and records what it encoded. */
function fakeEngine(width: number, height: number, jpegBytes = 300 * 1024) {
  const closed = vi.fn();
  const encoded: { width: number; height: number; quality: number }[] = [];
  const engine: ShrinkEngine = {
    decode: vi.fn(async (): Promise<DecodedImage> => ({ width, height, close: closed })),
    encodeJpeg: vi.fn(async (_img, w, h, quality) => {
      encoded.push({ width: w, height: h, quality });
      return new Blob([new Uint8Array(jpegBytes)], { type: 'image/jpeg' });
    }),
  };
  return { engine, encoded, closed };
}

describe('fitWithin', () => {
  it('scales the long edge down to the limit, keeping the aspect ratio', () => {
    expect(fitWithin(4000, 5333, 2000)).toEqual({ width: 1500, height: 2000, scaled: true });
    expect(fitWithin(6000, 4000, 2000)).toEqual({ width: 2000, height: 1333, scaled: true });
  });

  it('never enlarges', () => {
    expect(fitWithin(1200, 900, 2000)).toEqual({ width: 1200, height: 900, scaled: false });
    expect(fitWithin(2000, 2000, 2000)).toEqual({ width: 2000, height: 2000, scaled: false });
  });

  it('keeps at least 1 px for extreme panoramas', () => {
    expect(fitWithin(100_000, 10, 2000)).toEqual({ width: 2000, height: 1, scaled: true });
  });
});

describe('shrunkName / isShrinkable / needsShrink', () => {
  it('names the copy <original-name>.jpg', () => {
    expect(shrunkName('IMG_1234.JPG')).toBe('IMG_1234.jpg');
    expect(shrunkName('scan.page.png')).toBe('scan.page.jpg');
    expect(shrunkName('photo')).toBe('photo.jpg');
    expect(shrunkName('.png')).toBe('.png.jpg');
  });

  it('shrinks JPG and PNG only, never PDFs', () => {
    expect(isShrinkable(makeFile('a.jpg', 'image/jpeg'))).toBe(true);
    expect(isShrinkable(makeFile('a.png', 'image/png'))).toBe(true);
    expect(isShrinkable(makeFile('a.png', ''))).toBe(true);
    expect(isShrinkable(makeFile('a.pdf', 'application/pdf'))).toBe(false);
    expect(isShrinkable(makeFile('a.pdf', ''))).toBe(false);
  });

  it('skips images that are already small in pixels AND bytes', () => {
    expect(needsShrink(2000, 1500, 1 * MB)).toBe(false);
    expect(needsShrink(2001, 1500, 1 * MB)).toBe(true);
    expect(needsShrink(1600, 1200, 2 * MB)).toBe(true);
  });
});

describe('shrinkWithEngine', () => {
  it('resizes a big photo to 2000 px on the long edge at JPEG quality 0.85', async () => {
    const { engine, encoded, closed } = fakeEngine(4000, 5333);
    const result = await shrinkWithEngine(makeFile('big.jpg', 'image/jpeg', 14 * MB), engine);
    expect(encoded).toEqual([{ width: 1500, height: 2000, quality: 0.85 }]);
    expect(result).toMatchObject({ width: 1500, height: 2000 });
    expect(result.blob?.type).toBe('image/jpeg');
    expect(closed).toHaveBeenCalled();
  });

  it('uses the decoded (EXIF-upright) size: a sideways-stored portrait stays portrait', async () => {
    // Stored 5333×4000 with orientation 6; the decoder returns it upright (4000×5333).
    const { engine, encoded } = fakeEngine(4000, 5333);
    await shrinkWithEngine(makeFile('rotated.jpg', 'image/jpeg', 6 * MB), engine);
    expect(encoded[0]).toMatchObject({ width: 1500, height: 2000 });
  });

  it('keeps the original when it is already small', async () => {
    const { engine, encoded, closed } = fakeEngine(1200, 900);
    const result = await shrinkWithEngine(makeFile('small.jpg', 'image/jpeg', 400 * 1024), engine);
    expect(result.blob).toBeNull();
    expect(encoded).toHaveLength(0);
    expect(closed).toHaveBeenCalled();
  });

  it('keeps the original when re-encoding at the same size would not make it smaller', async () => {
    const { engine } = fakeEngine(1800, 1200, 3 * MB);
    const result = await shrinkWithEngine(makeFile('dense.png', 'image/png', 2 * MB), engine);
    expect(result.blob).toBeNull();
  });

  it('re-encodes a heavy PNG at the same size when the JPEG is smaller', async () => {
    const { engine, encoded } = fakeEngine(1800, 1200, 500 * 1024);
    const result = await shrinkWithEngine(makeFile('scan.png', 'image/png', 4 * MB), engine);
    expect(encoded[0]).toMatchObject({ width: 1800, height: 1200 });
    expect(result.blob?.size).toBe(500 * 1024);
  });

  it('rejects when the browser encodes something other than JPEG', async () => {
    const { engine } = fakeEngine(4000, 3000);
    engine.encodeJpeg = async () => new Blob([new Uint8Array(10)], { type: 'image/png' });
    await expect(shrinkWithEngine(makeFile('a.jpg', 'image/jpeg', 5 * MB), engine)).rejects.toThrow(
      /JPEG/,
    );
  });

  it('passes the default settings', () => {
    expect(DEFAULT_SHRINK_SETTINGS).toEqual({
      maxEdge: 2000,
      smallBytes: 1.5 * MB,
      quality: 0.85,
    });
  });
});

describe('shrinkForUpload (fallbacks)', () => {
  const jpegRunner: ShrinkRunner = async () => ({
    blob: new Blob([new Uint8Array(1234)], { type: 'image/jpeg' }),
    width: 1500,
    height: 2000,
  });

  it('returns a JPEG File named <name>.jpg', async () => {
    const original = makeFile('page.png', 'image/png', 8 * MB, 42);
    const light = await shrinkForUpload(original, jpegRunner);
    expect(light).not.toBe(original);
    expect(light.name).toBe('page.jpg');
    expect(light.type).toBe('image/jpeg');
    expect(light.size).toBe(1234);
    expect(light.lastModified).toBe(42);
  });

  it('sends the original when the browser cannot shrink', async () => {
    const original = makeFile('page.jpg', 'image/jpeg', 8 * MB);
    expect(await shrinkForUpload(original, null)).toBe(original);
  });

  it('sends the original when shrinking fails', async () => {
    const original = makeFile('page.jpg', 'image/jpeg', 8 * MB);
    const failing: ShrinkRunner = async () => {
      throw new Error('decode failed');
    };
    expect(await shrinkForUpload(original, failing)).toBe(original);
  });

  it('never touches PDFs', async () => {
    const runner = vi.fn(jpegRunner);
    const pdf = makeFile('doc.pdf', 'application/pdf', 8 * MB);
    expect(await shrinkForUpload(pdf, runner)).toBe(pdf);
    expect(runner).not.toHaveBeenCalled();
  });
});

describe('uploadCopy / prepareUploads', () => {
  it('shrinks each file once, one at a time, and keeps the order', async () => {
    let running = 0;
    let maxRunning = 0;
    const runner = vi.fn<ShrinkRunner>(async (file) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return { blob: new Blob([file.name], { type: 'image/jpeg' }), width: 1, height: 1 };
    });
    setShrinkRunnerForTests(runner);
    const a = makeFile('a.jpg', 'image/jpeg', 5 * MB);
    const b = makeFile('b.png', 'image/png', 5 * MB);
    const pdf = makeFile('c.pdf', 'application/pdf', 1 * MB);
    const out = await prepareUploads([a, b, pdf], 10 * MB);
    expect(out.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.pdf']);
    expect(out[2]).toBe(pdf);
    expect(maxRunning).toBe(1);
    // Cached: exporting later doesn't shrink again.
    expect(await uploadCopy(a)).toBe(out[0]);
    expect(runner).toHaveBeenCalledTimes(2);
  });

  it('stops with a friendly error when a photo is still over the server limit', async () => {
    setShrinkRunnerForTests(null);
    const huge = makeFile('huge.jpg', 'image/jpeg', 14 * MB);
    await expect(prepareUploads([huge], 10 * MB)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      message: expect.stringContaining('huge.jpg is 14 MB and couldn’t be made smaller'),
    });
  });
});

describe('validation with in-browser shrinking', () => {
  const limits = { maxFiles: 10, maxFileBytes: 10 * MB };

  it('accepts a 14 MB photo (it will be shrunk) but not a 14 MB PDF', () => {
    const photo = makeFile('photo.jpg', 'image/jpeg', 14 * MB);
    const pdf = makeFile('doc.pdf', 'application/pdf', 14 * MB);
    const { accepted, errors } = validateFiles([photo, pdf], [], limits);
    expect(accepted.map((a) => a.file.name)).toEqual(['photo.jpg']);
    expect(errors).toEqual(['doc.pdf is 14 MB. The limit is 10 MB per PDF.']);
  });

  it('caps photos at 40 MB, or the server limit when that is larger', () => {
    expect(maxInputBytes('image', limits)).toBe(40 * MB);
    expect(maxInputBytes('pdf', limits)).toBe(10 * MB);
    expect(maxInputBytes('image', { maxFiles: 10, maxFileBytes: 50 * MB })).toBe(50 * MB);
  });
});
