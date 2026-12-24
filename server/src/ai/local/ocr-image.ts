/**
 * The steps around the two PaddleOCR models (D100), without any native library: finding the line
 * boxes in the detector's map, cutting them out straightened, and turning the reader's output
 * into words. Pure functions on typed arrays.
 */
export interface RgbImage {
  /** 3 bytes per pixel. */
  data: Uint8Array;
  width: number;
  height: number;
}

/** A line of text: a rectangle that may be tilted. */
export interface TextBox {
  cx: number;
  cy: number;
  /** Along the text. */
  w: number;
  h: number;
  /** Radians, between -45° and 45°. */
  angle: number;
}

const MAP_THRESHOLD = 0.3;
const BOX_SCORE = 0.5;
const UNCLIP = 1.6;
const MIN_BOX_SIDE = 3;
const MAX_BOXES = 600;

type Point = [number, number];

function convexHull(points: Point[]): Point[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point, a: Point, b: Point) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return points.length < 3 ? points : [...half(points), ...half([...points].reverse())];
}

/** The smallest rectangle around the points. */
function smallestBox(points: Point[]): TextBox {
  const hull = convexHull(points);
  let best: TextBox | undefined;
  hull.forEach((p, i) => {
    const q = hull[(i + 1) % hull.length]!;
    const angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of hull) {
      const u = x * cos + y * sin;
      const v = y * cos - x * sin;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    // Pixels have a size of one.
    const [w, h] = [u1 - u0 + 1, v1 - v0 + 1];
    if (best && best.w * best.h <= w * h) return;
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
    best = { cx: u * cos - v * sin, cy: u * sin + v * cos, w, h, angle };
  });
  const box = best!;
  // Text runs mostly left to right: turn the box so that its angle is within ±45°.
  while (box.angle > Math.PI / 4) {
    box.angle -= Math.PI / 2;
    [box.w, box.h] = [box.h, box.w];
  }
  while (box.angle <= -Math.PI / 4) {
    box.angle += Math.PI / 2;
    [box.w, box.h] = [box.h, box.w];
  }
  return box;
}

/**
 * Line boxes from the detector's probability map, scaled to the full image. The map marks the
 * core of each line, so boxes are grown again (the models were trained with this ratio).
 */
export function findBoxes(
  map: Float32Array,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
): TextBox[] {
  const on = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (map[y * width + x]! <= MAP_THRESHOLD) continue;
      // Grown by one pixel, which joins hairline gaps.
      on[y * width + x] = 1;
      if (x + 1 < width) on[y * width + x + 1] = 1;
      if (y + 1 < height) on[(y + 1) * width + x] = 1;
      if (x + 1 < width && y + 1 < height) on[(y + 1) * width + x + 1] = 1;
    }
  }
  const boxes: TextBox[] = [];
  const stack: number[] = [];
  for (let start = 0; start < on.length && boxes.length < MAX_BOXES; start++) {
    if (on[start] !== 1) continue;
    const points: Point[] = [];
    let sum = 0;
    let count = 0;
    on[start] = 2;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const x = at % width;
      const y = (at - x) / width;
      sum += map[at]!;
      count += 1;
      let edge = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            edge = true;
            continue;
          }
          const next = ny * width + nx;
          if (on[next] === 0) edge = true;
          if (on[next] === 1) {
            on[next] = 2;
            stack.push(next);
          }
        }
      }
      if (edge) points.push([x, y]);
    }
    if (points.length < 3 || sum / count < BOX_SCORE) continue;
    const box = smallestBox(points);
    if (Math.min(box.w, box.h) < MIN_BOX_SIDE) continue;
    const grow = ((box.w * box.h) / (2 * (box.w + box.h))) * UNCLIP * 2;
    // Width and height are scaled by nearly the same factor, so the angle stays.
    boxes.push({
      cx: (box.cx + 0.5) * scaleX,
      cy: (box.cy + 0.5) * scaleY,
      w: (box.w + grow) * scaleX,
      h: (box.h + grow) * scaleY,
      angle: box.angle,
    });
  }
  return boxes;
}

export const LINE_HEIGHT = 48;
/** Shorter lines are padded to this. More only costs time, less costs accuracy. */
const MIN_LINE_WIDTH = 160;
const MAX_LINE_WIDTH = 2400;

/**
 * A tilted box of the page as a straight picture of `inner` × `height`, on a canvas `width` wide:
 * colour planes from -1 to 1.
 */
export function sampleBox(
  image: RgbImage,
  box: TextBox,
  inner: number,
  height: number,
  order: 'rgb' | 'bgr',
  width = inner,
): Float32Array {
  const out = new Float32Array(3 * height * width);
  const [cos, sin] = [Math.cos(box.angle), Math.sin(box.angle)];
  const { data, width: iw, height: ih } = image;
  // Large text is averaged over several samples, or thin strokes get lost.
  const samples = Math.min(4, Math.max(1, Math.round(Math.max(box.h / height, box.w / inner))));
  const plane = height * width;
  const [red, blue] = order === 'rgb' ? [0, 2 * plane] : [2 * plane, 0];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < inner; col++) {
      let [r, g, b] = [0, 0, 0];
      for (let sy = 0; sy < samples; sy++) {
        const v = ((row + (sy + 0.5) / samples) / height - 0.5) * box.h;
        for (let sx = 0; sx < samples; sx++) {
          const u = ((col + (sx + 0.5) / samples) / inner - 0.5) * box.w;
          const x = Math.min(iw - 1.001, Math.max(0, box.cx + u * cos - v * sin - 0.5));
          const y = Math.min(ih - 1.001, Math.max(0, box.cy + u * sin + v * cos - 0.5));
          const [x0, y0] = [Math.floor(x), Math.floor(y)];
          const [fx, fy] = [x - x0, y - y0];
          const a = (y0 * iw + x0) * 3;
          const c = a + iw * 3;
          const [wa, wb, wc, wd] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
          r += data[a]! * wa + data[a + 3]! * wb + data[c]! * wc + data[c + 3]! * wd;
          g += data[a + 1]! * wa + data[a + 4]! * wb + data[c + 1]! * wc + data[c + 4]! * wd;
          b += data[a + 2]! * wa + data[a + 5]! * wb + data[c + 2]! * wc + data[c + 5]! * wd;
        }
      }
      const at = row * width + col;
      const scale = 1 / (samples * samples * 127.5);
      out[red + at] = r * scale - 1;
      out[plane + at] = g * scale - 1;
      out[blue + at] = b * scale - 1;
    }
  }
  return out;
}

/** One line cut out, straightened and scaled for the reader. `stretch` makes it wider. */
export function cutLine(
  image: RgbImage,
  box: TextBox,
  stretch = 1,
): { data: Float32Array; width: number } {
  const inner = Math.min(
    MAX_LINE_WIDTH,
    Math.max(8, Math.ceil((LINE_HEIGHT * stretch * box.w) / Math.max(1, box.h))),
  );
  const width = Math.max(MIN_LINE_WIDTH, inner);
  return { data: sampleBox(image, box, inner, LINE_HEIGHT, 'bgr', width), width };
}

export interface ReadWord {
  text: string;
  /** 0–100 */
  confidence: number;
  /** The step each character was read at, and the first step after the word. */
  steps?: number[];
  until?: number;
}

/** Full-width forms of ordinary signs, which the reader mixes in. */
const plainSign = (c: string) =>
  c >= '\uff01' && c <= '\uff5e' ? String.fromCharCode(c.charCodeAt(0) - 0xfee0) : c;

/** The reader's best character per step: repeats and blanks removed, split into words. */
export function decodeLine(
  probabilities: Float32Array,
  classes: number,
  characters: readonly string[],
): ReadWord[] {
  const words: ReadWord[] = [];
  let text = '';
  let scores: number[] = [];
  let steps: number[] = [];
  const endWord = (until: number) => {
    if (text) {
      // The weakest letter: the average stays high even for words that are read wrong.
      words.push({
        text,
        confidence: Math.round(Math.min(...scores) * 100),
        steps,
        until,
      });
    }
    text = '';
    scores = [];
    steps = [];
  };
  let previous = 0;
  for (let at = 0; at + classes <= probabilities.length; at += classes) {
    let best = 0;
    for (let i = 1; i < classes; i++) {
      if (probabilities[at + i]! > probabilities[at + best]!) best = i;
    }
    if (best !== 0 && best !== previous) {
      // 0 is "nothing here"; the class after the last character is the space.
      const character = plainSign(characters[best - 1] ?? ' ');
      if (/\s/.test(character)) endWord(at / classes);
      else {
        text += character;
        scores.push(probabilities[at + best]!);
        steps.push(at / classes);
      }
    }
    previous = best;
  }
  endWord(Math.floor(probabilities.length / classes));
  return words;
}
