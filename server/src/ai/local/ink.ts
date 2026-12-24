import type { RgbImage, TextBox } from './ocr-image.js';

/**
 * The dark strokes of a page as a small black and white picture, for finding fraction bars and
 * arrows. Each pixel is compared with its surroundings, so shadows don't matter and the faint
 * lines of ruled paper stay out.
 */
export interface Ink {
  on: Uint8Array;
  width: number;
  height: number;
  /** Ink pixels per image pixel. */
  scale: number;
}

const INK_EDGE = 1000;
/** Ink is at least this much darker than the paper around it. */
const DARKER = 0.17;

export function inkOf(image: RgbImage): Ink {
  const scale = Math.min(1, INK_EDGE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.floor(image.width * scale));
  const height = Math.max(1, Math.floor(image.height * scale));
  const gray = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y / scale);
    const y1 = Math.min(image.height, Math.max(y0 + 1, Math.floor((y + 1) / scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x / scale);
      const x1 = Math.min(image.width, Math.max(x0 + 1, Math.floor((x + 1) / scale)));
      let sum = 0;
      for (let v = y0; v < y1; v++) {
        for (let u = x0; u < x1; u++) {
          const at = (v * image.width + u) * 3;
          sum += image.data[at]! + image.data[at + 1]! + image.data[at + 2]!;
        }
      }
      gray[y * width + x] = sum / ((y1 - y0) * (x1 - x0) * 3);
    }
  }
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x]!;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
    }
  }
  const reach = Math.max(8, Math.round(Math.max(width, height) / 40));
  const on = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const [y0, y1] = [Math.max(0, y - reach), Math.min(height, y + reach + 1)];
    for (let x = 0; x < width; x++) {
      const [x0, x1] = [Math.max(0, x - reach), Math.min(width, x + reach + 1)];
      const mean =
        (sums[y1 * (width + 1) + x1]! -
          sums[y0 * (width + 1) + x1]! -
          sums[y1 * (width + 1) + x0]! +
          sums[y0 * (width + 1) + x0]!) /
        ((y1 - y0) * (x1 - x0));
      if (gray[y * width + x]! < mean * (1 - DARKER) - 3) on[y * width + x] = 1;
    }
  }
  return { on, width, height, scale };
}

/** Strokes that touch each other. */
export interface Shape {
  pixels: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The shapes with at least `minPixels`, without those `skip` says are something else. */
export function shapesOf(
  { on, width, height }: Ink,
  minPixels: number,
  skip: (at: number) => boolean = () => false,
): Shape[] {
  const seen = new Uint8Array(on.length);
  const shapes: Shape[] = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || seen[start] || skip(start)) continue;
    const pixels = [start];
    seen[start] = 1;
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let i = 0; i < pixels.length; i++) {
      const at = pixels[i]!;
      const x = at % width;
      const y = (at - x) / width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (!on[next] || seen[next] || skip(next)) continue;
          seen[next] = 1;
          pixels.push(next);
        }
      }
    }
    if (pixels.length >= minPixels) shapes.push({ pixels, x0, y0, x1, y1 });
  }
  return shapes;
}

/** Calls `visit` for each pixel of the ink picture inside a box of the page. */
export function eachPixelIn(
  { width, height, scale }: Ink,
  box: TextBox,
  visit: (at: number) => void,
): void {
  const [cx, cy, halfW, halfH] = [
    box.cx * scale,
    box.cy * scale,
    (box.w * scale) / 2,
    (box.h * scale) / 2,
  ];
  const [cos, sin] = [Math.cos(box.angle), Math.sin(box.angle)];
  const [dx, dy] = [
    Math.abs(halfW * cos) + Math.abs(halfH * sin),
    Math.abs(halfW * sin) + Math.abs(halfH * cos),
  ];
  for (let y = Math.max(0, Math.ceil(cy - dy)); y <= Math.min(height - 1, cy + dy); y++) {
    for (let x = Math.max(0, Math.ceil(cx - dx)); x <= Math.min(width - 1, cx + dx); x++) {
      const u = (x - cx) * cos + (y - cy) * sin;
      const v = (y - cy) * cos - (x - cx) * sin;
      if (Math.abs(u) <= halfW && Math.abs(v) <= halfH) visit(y * width + x);
    }
  }
}

export const median = (values: readonly number[]) =>
  values.length === 0 ? 0 : [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
