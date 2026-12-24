import { eachPixelIn, median, shapesOf, type Ink, type Shape } from './ink.js';
import type { TextBox } from './ocr-image.js';

/**
 * Arrows and lines between the labels of a diagram (D111). The text is taken out of the ink; what
 * is left is followed from end to end. An end with much more ink than the line is an arrowhead.
 */
export interface Link {
  /** Indexes of the labels. */
  from: number;
  to: number;
  kind: 'arrow' | 'both' | 'line';
}
export interface Drawing {
  /** Labels that share one drawn frame: one label written over several lines. */
  groups: number[][];
  links: Link[];
  /** Labels with a line to a drawing, like the parts of a cell. */
  pointers: number[];
  /** Where the lines end, in the page: a head there can be read as a "V". */
  ends: { x: number; y: number }[];
}
export interface Label {
  box: TextBox;
  /** Number of words: a pointer to a drawing has a short label. */
  words: number;
}

/** More text in one frame is a table or a boxed note, not a label. */
const MAX_LINES_IN_FRAME = 4;
/** A line this many times wider near its end has a head there; plain ends measure up to 1.4. */
const HEAD_WIDTH = 1.7;

interface Region {
  labels: number[];
  framed: boolean;
}

export function findDrawing(ink: Ink, labels: readonly Label[]): Drawing {
  const none: Drawing = { groups: labels.map((_, i) => [i]), links: [], pointers: [], ends: [] };
  if (labels.length < 2) return none;
  const { width, height, scale } = ink;
  const line = median(labels.map((l) => l.box.h)) * scale;
  const tilt = median(labels.map((l) => l.box.angle));

  // Which label each pixel belongs to (index + 1).
  const owner = new Int32Array(ink.on.length);
  labels.forEach(({ box }, i) =>
    eachPixelIn(ink, { ...box, w: box.w - 0.15 * box.h, h: 0.9 * box.h }, (at) => {
      owner[at] = i + 1;
    }),
  );
  const drawn = shapesOf(ink, line, (at) => owner[at] !== 0);
  if (drawn.length === 0) return none;
  // The ruling of a table connects its cells, but it says nothing.
  const on = Uint8Array.from(ink.on);
  for (const shape of drawn) {
    if (isTable(shape, width, tilt, line)) for (const at of shape.pixels) on[at] = 0;
  }
  const page: Ink = { ...ink, on };

  const regions: Region[] = labels.map((_, i) => ({ labels: [i], framed: false }));
  const regionOf = labels.map((_, i) => i);
  const visited = new Int32Array(on.length);
  labels.forEach(({ box }, i) => {
    if (regions[regionOf[i]!]!.framed) return;
    const inside = frameAround(page, owner, visited, i, box);
    if (!inside) return;
    const region: Region = { labels: inside.labels, framed: true };
    regions.push(region);
    for (const other of inside.labels) regionOf[other] = regions.length - 1;
    // The frame's own strokes belong to it too, so what is left of them is arrows.
    const reach = Math.max(2, Math.round(0.1 * line));
    // The text's box can reach over the frame, onto the head of an arrow.
    for (const l of inside.labels) {
      eachPixelIn(ink, labels[l]!.box, (at) => {
        if (owner[at] === l + 1) owner[at] = 0;
      });
    }
    for (const at of inside.pixels) {
      const x = at % width;
      const y = (at - x) / width;
      owner[at] = i + 1;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (on[next] && owner[next] === 0) owner[next] = i + 1;
        }
      }
    }
  });

  // How far a point is from a label's text or frame.
  const extents = regions.map((region) => extentOf(region, labels, ink, owner));
  const live = regions.map((_, r) => r).filter((r) => regionOf.includes(r));
  const distance = (x: number, y: number, r: number) => {
    const e = extents[r]!;
    const u = x * Math.cos(tilt) + y * Math.sin(tilt);
    const v = y * Math.cos(tilt) - x * Math.sin(tilt);
    return Math.hypot(Math.max(e.u0 - u, 0, u - e.u1), Math.max(e.v0 - v, 0, v - e.v1));
  };

  const links = new Map<string, { from: number; to: number; kind: Link['kind'] }>();
  const add = (from: number, to: number, kind: Link['kind']) => {
    const key = [from, to].sort((a, b) => a - b).join(' ');
    if (from !== to && !links.has(key)) links.set(key, { from, to, kind });
  };
  const pointers = new Set<number>();
  const ends: Drawing['ends'] = [];
  const short = (r: number) => regions[r]!.labels.reduce((n, l) => n + labels[l]!.words, 0) <= 4;

  for (const shape of shapesOf(page, 0.8 * line, (at) => owner[at] !== 0)) {
    const [w, h] = [shape.x1 - shape.x0, shape.y1 - shape.y0];
    if (Math.max(w, h) < 0.7 * line) continue;
    // The edge of the paper on the table.
    if (shape.x0 <= 1 || shape.y0 <= 1 || shape.x1 >= width - 2 || shape.y1 >= height - 2) continue;
    const path = follow(shape, width, line);
    if (path.length < 0.8 * line || path.stroke > 0.3 * line) continue;

    const within = (reach: number) =>
      live.filter((r) =>
        shape.pixels.some((at) => distance(at % width, Math.floor(at / width), r) < reach * line),
      );
    const touching = within(0.7);
    if (hasHole(shape, width, line)) {
      const around = within(1.3);
      if (!around.every((r) => regions[r]!.framed))
        around.filter(short).forEach((r) => pointers.add(r));
      continue;
    }
    if (touching.length > 2) {
      branches(touching, shape, path, extents, line, width, distance).forEach((l) =>
        add(l.from, l.to, l.kind),
      );
      continue;
    }
    const [start, end] = path.ends.map((p) => labelAt(p, live, distance, line));
    ends.push(...path.ends.map((p) => ({ x: p.x / scale, y: p.y / scale })));
    const [headStart, headEnd] = path.ends.map(
      (p, i) => p.wide >= HEAD_WIDTH && p.wide >= 0.6 * path.ends[1 - i]!.wide,
    );
    if (start === undefined && end === undefined) {
      // Not quite pointing at its label.
      const near = live.find((r) => path.ends.some((p) => distance(p.x, p.y, r) < 1.8 * line));
      if (near !== undefined && path.length > line && short(near)) pointers.add(near);
      continue;
    }
    if (start === undefined || end === undefined) {
      const only = (start ?? end)!;
      if (path.length > line && short(only) && !regions[only]!.framed) pointers.add(only);
      continue;
    }
    if (start === end) continue;
    if (headStart && headEnd) add(start, end, 'both');
    else if (headEnd) add(start, end, 'arrow');
    else if (headStart) add(end, start, 'arrow');
    else {
      // Without a head, a stroke along the text can also be a dash, a blank or the paper's lines.
      const [a, b] = path.ends;
      const angle = Math.abs(Math.atan2(b!.y - a!.y, b!.x - a!.x) - tilt) % Math.PI;
      const along = Math.min(angle, Math.PI - angle) < 0.15;
      if (!along || (regions[start]!.framed && regions[end]!.framed)) {
        const first = extents[start]!.v0 <= extents[end]!.v0;
        add(first ? start : end, first ? end : start, 'line');
      }
    }
  }

  // Groups replace regions: the first label of each stands for it.
  const groups = live.map((r) => regions[r]!.labels);
  const index = new Map(live.map((r, i) => [r, i]));
  return {
    groups,
    links: [...links.values()].map((l) => ({
      ...l,
      from: index.get(l.from)!,
      to: index.get(l.to)!,
    })),
    pointers:
      pointers.size >= 2 ? [...pointers].map((r) => index.get(r)!).sort((a, b) => a - b) : [],
    ends,
  };
}

/** Rulings from side to side and from top to bottom. */
function isTable(shape: Shape, width: number, tilt: number, line: number): boolean {
  if (shape.x1 - shape.x0 < 4 * line || shape.y1 - shape.y0 < 2 * line) return false;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const points = shape.pixels.map((at) => {
    const [x, y] = [at % width, Math.floor(at / width)];
    return [Math.round(x * cos + y * sin), Math.round(y * cos - x * sin)] as const;
  });
  /** Positions along one axis where the shape runs all along the other. */
  const rulings = (axis: 0 | 1) => {
    const along = points.map((p) => p[axis === 0 ? 1 : 0]);
    const [first, last] = [extreme(along, Math.min), extreme(along, Math.max)];
    // In bands, for a photo that is not quite straight.
    const band = Math.max(3, Math.round(0.2 * line));
    const covered = new Map<number, Set<number>>();
    points.forEach((p, i) => {
      for (const b of [Math.floor(p[axis] / band), Math.floor(p[axis] / band + 0.5) + 0.5]) {
        let set = covered.get(b);
        if (!set) covered.set(b, (set = new Set()));
        set.add(along[i]!);
      }
    });
    const full = [...covered]
      .filter(([, set]) => set.size > 0.8 * (last - first))
      .map(([b]) => b)
      .sort((a, b) => a - b);
    return full.filter((b, i) => i === 0 || b - full[i - 1]! > 1).length;
  };
  return rulings(1) >= 3 && rulings(0) >= 2;
}

const extreme = (values: readonly number[], pick: (a: number, b: number) => number) =>
  values.reduce((a, b) => pick(a, b), values[0] ?? 0);

/** The paper inside a frame drawn around the label, or null when there is no frame. */
function frameAround(
  ink: Ink,
  owner: Int32Array,
  visited: Int32Array,
  label: number,
  box: TextBox,
): { pixels: number[]; labels: number[] } | null {
  const { on, width, height, scale } = ink;
  const most = Math.min(0.2 * on.length, 14 * box.w * box.h * scale * scale);
  const pixels: number[] = [];
  const labels = new Set([label]);
  // From the paper between the letters. Letters stop it too, so it can't cross a frame that
  // runs through the edge of the text's box.
  eachPixelIn(
    ink,
    { ...box, w: Math.min(0.5 * box.w, box.w - 0.6 * box.h), h: 0.45 * box.h },
    (at) => {
      if (on[at]) return;
      visited[at] = label + 1;
      pixels.push(at);
    },
  );
  for (let i = 0; i < pixels.length; i++) {
    if (pixels.length > most) return null;
    const at = pixels[i]!;
    const x = at % width;
    const y = (at - x) / width;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
    if (owner[at]) labels.add(owner[at]! - 1);
    if (labels.size > MAX_LINES_IN_FRAME) return null;
    for (const next of [at - 1, at + 1, at - width, at + width]) {
      if (visited[next] === label + 1 || on[next]) continue;
      visited[next] = label + 1;
      pixels.push(next);
    }
  }
  return { pixels, labels: [...labels].sort((a, b) => a - b) };
}

interface Extent {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/** Where a label or its frame is, in the straightened page. */
function extentOf(region: Region, labels: readonly Label[], ink: Ink, owner: Int32Array): Extent {
  const e: Extent = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
  const tilt = median(labels.map((l) => l.box.angle));
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const grow = (x: number, y: number, dx: number, dy: number) => {
    const [u, v] = [x * cos + y * sin, y * cos - x * sin];
    e.u0 = Math.min(e.u0, u - dx);
    e.u1 = Math.max(e.u1, u + dx);
    e.v0 = Math.min(e.v0, v - dy);
    e.v1 = Math.max(e.v1, v + dy);
  };
  for (const l of region.labels) {
    const { cx, cy, w, h } = labels[l]!.box;
    if (region.framed) continue;
    grow(cx * ink.scale, cy * ink.scale, ((w - 0.4 * h) * ink.scale) / 2, 0.35 * h * ink.scale);
  }
  if (region.framed) {
    const mine = new Set(region.labels.map((l) => l + 1));
    owner.forEach((o, at) => {
      if (mine.has(o)) grow(at % ink.width, Math.floor(at / ink.width), 0, 0);
    });
  }
  return e;
}

interface End {
  x: number;
  y: number;
  /** Width of the widest place near the end, compared with the plain line. */
  wide: number;
  /** Direction the line runs in at this end. */
  dx: number;
  dy: number;
}
interface Path {
  length: number;
  stroke: number;
  ends: [End, End];
}

/** Steps to every pixel of a shape from one of them, and the last one reached. */
function stepsFrom(shape: Shape, width: number, start: number) {
  const steps = new Map<number, number>([[start, 0]]);
  const inShape = new Set(shape.pixels);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    for (const d of [1, -1, width, -width, width + 1, width - 1, -width + 1, -width - 1]) {
      if (!inShape.has(at + d) || steps.has(at + d)) continue;
      steps.set(at + d, steps.get(at)! + 1);
      queue.push(at + d);
    }
  }
  return { steps, last: queue.at(-1)! };
}

function follow(shape: Shape, width: number, line: number): Path {
  const a = stepsFrom(shape, width, shape.pixels[0]!).last;
  const { steps, last: b } = stepsFrom(shape, width, a);
  const length = steps.get(b)!;
  // Pixels at each distance along the line. The lower quarter is the plain line without heads.
  const bins = new Array<number>(length + 1).fill(0);
  for (const n of steps.values()) bins[n]! += 1;
  const stroke = Math.max(1, [...bins].sort((x, y) => x - y)[Math.floor(bins.length * 0.3)]!);
  const middle = bins.slice(Math.floor(0.35 * length), Math.ceil(0.65 * length) + 1);
  const plain = Math.max(1, middle.reduce((a, b) => a + b, 0) / Math.max(1, middle.length));
  const point = (at: number) => ({ x: at % width, y: Math.floor(at / width) });
  const reach = Math.min(0.4 * length, Math.max(6 + 4 * stroke, 0.45 * line));
  /** The most ink across the line near one end. */
  const widest = (from: number) => {
    let most = 0;
    for (let i = 1; i < Math.max(4, Math.min(0.4 * length, 0.6 * line)); i++) {
      const at = Math.min(length - 1, Math.max(1, from === 0 ? i : length - i));
      most = Math.max(most, (bins[at - 1]! + bins[at]! + bins[at + 1]!) / 3);
    }
    return most;
  };
  const end = (at: number, back: number): End => {
    const p = point(at);
    const near: { x: number; y: number }[] = [];
    let [sx, sy, n] = [0, 0, 0];
    for (const [pixel, s] of steps) {
      const q = point(pixel);
      // As the crow flies: the walk may end at the tip of one side of an open head.
      if (Math.hypot(q.x - p.x, q.y - p.y) < reach) near.push(q);
      if (Math.abs(s - back) <= 1) {
        sx += q.x;
        sy += q.y;
        n += 1;
      }
    }
    const from = n > 0 ? { x: sx / n, y: sy / n } : p;
    const middleOf = (pick: (q: { x: number; y: number }) => number) =>
      near.reduce((a, q) => a + pick(q), 0) / near.length;
    const [dx, dy] = [middleOf((q) => q.x) - from.x, middleOf((q) => q.y) - from.y];
    const size = Math.hypot(dx, dy) || 1;
    // The point that is furthest along: the tip of the head, not of one of its sides.
    const ahead = (q: { x: number; y: number }) => q.x * dx + q.y * dy;
    const tip = near.reduce((a, q) => (ahead(q) > ahead(a) ? q : a), p);
    return {
      ...tip,
      wide: widest(at === a ? 0 : length) / plain,
      dx: dx / size,
      dy: dy / size,
    };
  };
  const back = Math.min(length / 2, 2 * reach);
  return {
    length,
    stroke,
    ends: [end(a, back), end(b, length - back)],
  };
}

/** The label an end of a line belongs to: next to it, or a little further where it points. */
function labelAt(
  end: End,
  regions: readonly number[],
  distance: (x: number, y: number, r: number) => number,
  line: number,
): number | undefined {
  let best: number | undefined;
  let least = 0.9 * line;
  for (const r of regions) {
    const d = distance(end.x, end.y, r);
    if (d < least) [best, least] = [r, d];
  }
  for (let far = 0.3 * line; best === undefined && far < 3 * line; far += 0.2 * line) {
    best = regions.find(
      (r) => distance(end.x + end.dx * far, end.y + end.dy * far, r) < 0.3 * line,
    );
  }
  return best;
}

/** One stroke that splits up: from the label above (or left of) the others to each of them. */
function branches(
  touching: readonly number[],
  shape: Shape,
  path: Path,
  extents: readonly Extent[],
  line: number,
  width: number,
  distance: (x: number, y: number, r: number) => number,
): { from: number; to: number; kind: Link['kind'] }[] {
  const heads = touching.map((r) => {
    let nearest = shape.pixels[0]!;
    let least = Infinity;
    for (const at of shape.pixels) {
      const d = distance(at % width, Math.floor(at / width), r);
      if (d < least) [nearest, least] = [at, d];
    }
    const reach = 6 + 5 * path.stroke;
    const [x, y] = [nearest % width, Math.floor(nearest / width)];
    const count = shape.pixels.filter(
      (at) => Math.hypot((at % width) - x, Math.floor(at / width) - y) < reach,
    ).length;
    return count / (reach * path.stroke) >= HEAD_WIDTH;
  });
  const plain = touching.filter((_, i) => !heads[i]);
  if (plain.length === 1) {
    return touching.flatMap((r) =>
      r === plain[0] ? [] : [{ from: plain[0]!, to: r, kind: 'arrow' as const }],
    );
  }
  for (const [near, far] of [['v1', 'v0'] as const, ['u1', 'u0'] as const]) {
    const first = touching.find((r) =>
      touching.every((o) => o === r || extents[o]![far] > extents[r]![near] - 0.2 * line),
    );
    if (first !== undefined) {
      return touching.flatMap((r, i) =>
        r === first
          ? []
          : [{ from: first, to: r, kind: heads[i] ? ('arrow' as const) : ('line' as const) }],
      );
    }
  }
  return [];
}

/** Closed shapes are drawings (a cell, a circle), not lines between labels. */
function hasHole(shape: Shape, width: number, line: number): boolean {
  const [w, h] = [shape.x1 - shape.x0 + 3, shape.y1 - shape.y0 + 3];
  const grid = new Uint8Array(w * h);
  for (const at of shape.pixels) {
    const x = (at % width) - shape.x0 + 1;
    const y = Math.floor(at / width) - shape.y0 + 1;
    grid[y * w + x] = 1;
  }
  const queue = [0];
  grid[0] = 1;
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    const x = at % w;
    for (const [next, ok] of [
      [at - 1, x > 0],
      [at + 1, x < w - 1],
      [at - w, at >= w],
      [at + w, at < w * (h - 1)],
    ] as const) {
      if (!ok || grid[next]) continue;
      grid[next] = 1;
      queue.push(next);
    }
  }
  return w * h - queue.length - shape.pixels.length > 0.5 * line * line;
}
