/**
 * Turning a photo a quarter turn clockwise (Preview's rotate button). The pixels are really
 * re-encoded, so the server, the exports and the "Original images" download all get the turned
 * page — a CSS-only turn would only change how the thumbnail looks.
 *
 * Pure (no DOM at import time) so the Web Worker and the unit tests share it; decoding and
 * drawing are behind `RotateEngine` (lib/canvasEngine.ts), so tests can fake the canvas.
 */
import type { DecodedImage } from './shrinkCore';

export type RotateType = 'image/jpeg' | 'image/png';

/** Re-encoded JPEGs keep close to the original quality (shrinking for upload happens later). */
export const ROTATE_JPEG_QUALITY = 0.92;

/**
 * Largest canvas, in pixels, that the result is drawn on: iOS Safari refuses canvases over
 * 16,777,216 px (4096 × 4096). A 12 MP phone photo fits as it is; a larger one is scaled down
 * just enough to fit.
 */
export const MAX_ROTATE_PIXELS = 16_777_216;

export interface RotateEngine<D extends DecodedImage = DecodedImage> {
  /** Decodes the image upright (EXIF orientation applied). */
  decode(file: Blob): Promise<D>;
  /**
   * Draws `image` turned 90° clockwise on a `width` × `height` canvas (the turned size, i.e.
   * the image's height × width, possibly scaled) and encodes it as `type`. JPEGs are drawn on
   * white. May close `image` early to free memory.
   */
  encodeRotated(
    image: D,
    width: number,
    height: number,
    type: RotateType,
    quality: number,
  ): Promise<Blob>;
}

export interface RotateResult {
  blob: Blob;
  /** Size of the turned image. */
  width: number;
  height: number;
}

/** The type a turned copy is encoded as: PNG stays PNG, everything else becomes JPEG. */
export function rotatedType(file: Pick<File, 'name' | 'type'>): RotateType {
  if (file.type) return file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg';
}

/** Width × height scaled down (never up) to at most `maxPixels` pixels, keeping the ratio. */
export function fitArea(
  width: number,
  height: number,
  maxPixels: number = MAX_ROTATE_PIXELS,
): { width: number; height: number } {
  if (width * height <= maxPixels) return { width, height };
  const ratio = Math.sqrt(maxPixels / (width * height));
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  };
}

/** Decodes one image, turns it 90° clockwise and encodes it. The decoded image is always closed. */
export async function rotateWithEngine<D extends DecodedImage>(
  file: Blob,
  engine: RotateEngine<D>,
  type: RotateType,
  quality: number = ROTATE_JPEG_QUALITY,
  maxPixels: number = MAX_ROTATE_PIXELS,
): Promise<RotateResult> {
  const image = await engine.decode(file);
  try {
    if (!(image.width > 0 && image.height > 0)) throw new Error('Image has no size');
    const fitted = fitArea(image.width, image.height, maxPixels);
    // A quarter turn swaps the sides.
    const width = fitted.height;
    const height = fitted.width;
    const blob = await engine.encodeRotated(image, width, height, type, quality);
    if (blob.size === 0 || (blob.type && blob.type !== type)) {
      throw new Error(`${type} encoding is not supported`);
    }
    return { blob, width, height };
  } finally {
    image.close();
  }
}
