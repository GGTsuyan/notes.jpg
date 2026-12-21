import type { RotateEngine } from './rotateCore';
import type { DecodedImage, ShrinkEngine } from './shrinkCore';

/**
 * Canvas-backed ShrinkEngines and RotateEngines. Covered by the Playwright "lighter uploads"
 * and "preview tools" specs in real Chromium (jsdom has no canvas; rotate.test.ts checks the
 * rotate drawing steps against a mocked canvas).
 */

interface BitmapImage extends DecodedImage {
  source: CanvasImageSource;
}

/** createImageBitmap with EXIF orientation applied; retries without options for old engines. */
async function decodeBitmap(file: Blob): Promise<BitmapImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (err) {
    // Some engines reject the options bag (TypeError); 'from-image' is the default anyway.
    if (!(err instanceof TypeError)) throw err;
    bitmap = await createImageBitmap(file);
  }
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    close: () => bitmap.close(),
  };
}

function drawOnWhite(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
}

/**
 * Draws `source` turned 90° clockwise onto a `width` × `height` canvas (the turned size):
 * the source's top-left corner ends up at the top right.
 */
function drawRotated(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  onWhite: boolean,
) {
  if (onWhite) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(width, 0);
  ctx.rotate(Math.PI / 2);
  // In the turned coordinates the image is `height` wide and `width` high.
  ctx.drawImage(source, 0, 0, height, width);
}

/** For the Web Worker: createImageBitmap + OffscreenCanvas. */
export function canOffscreen(): boolean {
  return typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';
}

export const offscreenEngine: ShrinkEngine<BitmapImage> = {
  decode: decodeBitmap,
  async encodeJpeg(image, width, height, quality) {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No 2D context');
    drawOnWhite(ctx, image.source, width, height);
    image.close(); // free the full-size pixels before encoding
    try {
      return await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },
};

/** Main-thread fallback (no Worker / OffscreenCanvas): <img> decode + <canvas>.toBlob. */
export function canMainThread(): boolean {
  return typeof document !== 'undefined' && typeof HTMLCanvasElement !== 'undefined';
}

async function decodeImg(file: Blob): Promise<BitmapImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await decodeBitmap(file);
    } catch {
      // fall through to <img>, which also applies EXIF orientation in modern browsers
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {
      URL.revokeObjectURL(url);
      img.src = '';
    },
  };
}

export const mainThreadEngine: ShrinkEngine<BitmapImage> = {
  decode: decodeImg,
  async encodeJpeg(image, width, height, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No 2D context');
    drawOnWhite(ctx, image.source, width, height);
    image.close();
    try {
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
          'image/jpeg',
          quality,
        ),
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },
};

export const offscreenRotateEngine: RotateEngine<BitmapImage> = {
  decode: decodeBitmap,
  async encodeRotated(image, width, height, type, quality) {
    const jpeg = type === 'image/jpeg';
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: !jpeg });
    if (!ctx) throw new Error('No 2D context');
    drawRotated(ctx, image.source, width, height, jpeg);
    image.close(); // free the decoded pixels before encoding
    try {
      return await canvas.convertToBlob(jpeg ? { type, quality } : { type });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },
};

/** Main-thread fallback for rotating (no Worker / OffscreenCanvas). */
export const mainThreadRotateEngine: RotateEngine<BitmapImage> = {
  decode: decodeImg,
  async encodeRotated(image, width, height, type, quality) {
    const jpeg = type === 'image/jpeg';
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: !jpeg });
    if (!ctx) throw new Error('No 2D context');
    drawRotated(ctx, image.source, width, height, jpeg);
    image.close();
    try {
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
          type,
          jpeg ? quality : undefined,
        ),
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  },
};
