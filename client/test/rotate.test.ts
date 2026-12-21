import { afterEach, describe, expect, it, vi } from 'vitest';
import { mainThreadRotateEngine } from '../src/lib/canvasEngine';
import { rotateClockwise, setRotateRunnerForTests } from '../src/lib/rotate';
import {
  fitArea,
  MAX_ROTATE_PIXELS,
  rotatedType,
  rotateWithEngine,
  type RotateEngine,
} from '../src/lib/rotateCore';
import type { DecodedImage } from '../src/lib/shrinkCore';

afterEach(() => {
  setRotateRunnerForTests(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fakeEngine(width: number, height: number, blobType?: string) {
  const close = vi.fn();
  const encodeRotated = vi.fn(
    async (_image: DecodedImage, _w: number, _h: number, type: string) =>
      new Blob(['turned'], { type: blobType ?? type }),
  );
  const engine: RotateEngine = {
    decode: vi.fn(async () => ({ width, height, close })),
    encodeRotated,
  };
  return { engine, close, encodeRotated };
}

describe('rotateWithEngine', () => {
  it('swaps width and height, encodes as the given type and closes the decoded image', async () => {
    const { engine, close, encodeRotated } = fakeEngine(400, 300);
    const result = await rotateWithEngine(new Blob(['x']), engine, 'image/png');
    expect(result).toMatchObject({ width: 300, height: 400 });
    expect(result.blob.type).toBe('image/png');
    expect(encodeRotated).toHaveBeenCalledWith(expect.anything(), 300, 400, 'image/png', 0.92);
    expect(close).toHaveBeenCalled();
  });

  it('scales a very large photo down to the canvas limit (never up)', async () => {
    const { engine } = fakeEngine(8064, 6048); // 48 MP
    const { width, height } = await rotateWithEngine(new Blob(['x']), engine, 'image/jpeg');
    expect(width * height).toBeLessThanOrEqual(MAX_ROTATE_PIXELS);
    expect(width).toBeLessThan(height); // turned: portrait now
    expect(fitArea(100, 50)).toEqual({ width: 100, height: 50 });
  });

  it('fails (and still closes the image) when the encoder ignores the type', async () => {
    const { engine, close } = fakeEngine(10, 20, 'image/png');
    await expect(rotateWithEngine(new Blob(['x']), engine, 'image/jpeg')).rejects.toThrow();
    expect(close).toHaveBeenCalled();
  });

  it('keeps PNG as PNG and makes everything else JPEG', () => {
    expect(rotatedType({ name: 'a.png', type: 'image/png' })).toBe('image/png');
    expect(rotatedType({ name: 'a.jpg', type: 'image/jpeg' })).toBe('image/jpeg');
    expect(rotatedType({ name: 'scan.PNG', type: '' })).toBe('image/png');
    expect(rotatedType({ name: 'photo', type: '' })).toBe('image/jpeg');
  });
});

describe('mainThreadRotateEngine (mocked canvas)', () => {
  it('decodes with EXIF orientation, draws a quarter turn clockwise and closes the bitmap', async () => {
    const bitmap = { width: 400, height: 300, close: vi.fn() };
    const createImageBitmap = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const ctx = {
      fillStyle: '',
      fillRect: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      cb,
      type,
    ) {
      expect([this.width, this.height]).toEqual([300, 400]);
      cb(new Blob(['jpeg'], { type: type ?? 'image/png' }));
    });

    const result = await rotateWithEngine(
      new Blob(['x'], { type: 'image/jpeg' }),
      mainThreadRotateEngine,
      'image/jpeg',
    );
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      imageOrientation: 'from-image',
    });
    expect(getContext).toHaveBeenCalledWith('2d', { alpha: false });
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 300, 400); // JPEG: drawn on white
    expect(ctx.translate).toHaveBeenCalledWith(300, 0);
    expect(ctx.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 400, 300);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.92);
    expect(bitmap.close).toHaveBeenCalled();
    expect(result).toMatchObject({ width: 300, height: 400 });
  });
});

describe('rotateClockwise', () => {
  it('returns a new File with the same name and type and a fresh lastModified', async () => {
    const runner = vi.fn(async () => ({
      blob: new Blob(['turned'], { type: 'image/png' }),
      width: 2,
      height: 1,
    }));
    setRotateRunnerForTests(runner);
    const original = new File(['abc'], 'page.png', { type: 'image/png', lastModified: 5 });
    const turned = await rotateClockwise(original);
    expect(runner).toHaveBeenCalledWith(original, 'image/png', 0.92);
    expect(turned).not.toBe(original);
    expect(turned.name).toBe('page.png');
    expect(turned.type).toBe('image/png');
    expect(turned.lastModified).toBeGreaterThan(5);
    expect(await turned.text()).toBe('turned');
  });

  it('runs one rotation at a time', async () => {
    let running = 0;
    let most = 0;
    setRotateRunnerForTests(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return { blob: new Blob(['t'], { type: 'image/jpeg' }), width: 1, height: 1 };
    });
    const file = (n: string) => new File(['x'], n, { type: 'image/jpeg' });
    await Promise.all([rotateClockwise(file('a.jpg')), rotateClockwise(file('b.jpg'))]);
    expect(most).toBe(1);
  });

  it('rejects when this browser cannot rotate, so the caller keeps the original', async () => {
    setRotateRunnerForTests(null);
    await expect(
      rotateClockwise(new File(['x'], 'a.jpg', { type: 'image/jpeg' })),
    ).rejects.toThrow();
  });
});
