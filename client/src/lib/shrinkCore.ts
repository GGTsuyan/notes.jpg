/**
 * "Lighter use": photos are shrunk in the browser before they are sent to the server, so a
 * 14 MB phone photo travels as a ~1 MB JPEG. The server shrinks every image to the same size
 * before AI reading (`MAX_IMAGE_EDGE` in server/src/upload/prepare.ts), so the AI sees the
 * same picture either way.
 *
 * This module is pure (no DOM at import time) so the Web Worker and the unit tests share it.
 * Decoding and encoding are behind `ShrinkEngine`, so tests can fake the canvas.
 */

/** Long edge in px; keep in step with the server's MAX_IMAGE_EDGE. */
export const MAX_IMAGE_EDGE = 2000;
/** Images at most MAX_IMAGE_EDGE px AND below this size are sent unchanged. */
export const SMALL_IMAGE_BYTES = 1.5 * 1024 * 1024;
export const JPEG_QUALITY = 0.85;

export interface ShrinkSettings {
  maxEdge: number;
  smallBytes: number;
  quality: number;
}

export const DEFAULT_SHRINK_SETTINGS: ShrinkSettings = {
  maxEdge: MAX_IMAGE_EDGE,
  smallBytes: SMALL_IMAGE_BYTES,
  quality: JPEG_QUALITY,
};

/** A decoded image, already turned upright (EXIF orientation applied). */
export interface DecodedImage {
  width: number;
  height: number;
  /** Frees the decoded pixels. */
  close(): void;
}

export interface ShrinkEngine<D extends DecodedImage = DecodedImage> {
  decode(file: Blob): Promise<D>;
  /** Draws `image` at width × height on WHITE (flattens transparency) and encodes a JPEG. */
  encodeJpeg(image: D, width: number, height: number, quality: number): Promise<Blob>;
}

/** Size that fits inside maxEdge × maxEdge, keeping the aspect ratio. Never enlarges. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number; scaled: boolean } {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height, scaled: false };
  const ratio = maxEdge / long;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

/** `IMG_1234.png` → `IMG_1234.jpg`; a name without extension gets `.jpg` added. */
export function shrunkName(name: string): string {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base || 'page'}.jpg`;
}

/** Only JPG and PNG are shrunk (never PDFs). */
export function isShrinkable(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type) return file.type === 'image/jpeg' || file.type === 'image/png';
  return /\.(jpe?g|png)$/i.test(file.name);
}

/** Whether a decoded image of this size/bytes is worth re-encoding. */
export function needsShrink(
  width: number,
  height: number,
  bytes: number,
  settings: ShrinkSettings = DEFAULT_SHRINK_SETTINGS,
): boolean {
  return Math.max(width, height) > settings.maxEdge || bytes >= settings.smallBytes;
}

export interface ShrinkResult {
  /** JPEG bytes, or null when the original should be sent unchanged. */
  blob: Blob | null;
  width: number;
  height: number;
}

/**
 * Decides and (if useful) re-encodes one image. Returns `blob: null` to mean "keep the
 * original": already small, or the JPEG would not be smaller. Errors propagate to the caller,
 * which falls back to the original file.
 */
export async function shrinkWithEngine<D extends DecodedImage>(
  file: Blob,
  engine: ShrinkEngine<D>,
  settings: ShrinkSettings = DEFAULT_SHRINK_SETTINGS,
): Promise<ShrinkResult> {
  const image = await engine.decode(file);
  try {
    const { width, height } = image;
    if (!(width > 0 && height > 0)) throw new Error('Image has no size');
    if (!needsShrink(width, height, file.size, settings)) {
      return { blob: null, width, height };
    }
    const target = fitWithin(width, height, settings.maxEdge);
    const blob = await engine.encodeJpeg(image, target.width, target.height, settings.quality);
    if (blob.size === 0 || (blob.type && blob.type !== 'image/jpeg')) {
      throw new Error('JPEG encoding is not supported');
    }
    // Same size but a bigger file (e.g. an already well-compressed photo): keep the original.
    if (!target.scaled && blob.size >= file.size) return { blob: null, width, height };
    return { blob, width: target.width, height: target.height };
  } finally {
    image.close();
  }
}
