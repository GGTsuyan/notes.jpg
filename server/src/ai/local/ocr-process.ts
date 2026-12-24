import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { findDrawing } from './drawing.js';
import { agrees, findFormulas, FormulaReader, plainFormula, tidyFormula } from './formula.js';
import { inkOf } from './ink.js';
import {
  cutLine,
  decodeLine,
  findBoxes,
  LINE_HEIGHT,
  type ReadWord,
  type RgbImage,
  type TextBox,
} from './ocr-image.js';
import { knownShare, correctWords, isFilipino, loadDictionary, type LineOutput } from './words.js';

/**
 * Runs the PaddleOCR models (D100) in a process of its own, started by `paddle.ts`: the calls are
 * synchronous and heavy, ending the process really stops the work and gives all memory back, and
 * a crash or a lack of memory in it leaves the server running.
 */
export interface OcrRequest {
  id: number;
  image: Uint8Array;
  /**
   * Time for this page. The text is always read; second looks, formulas and drawings only while
   * there is time (default: no limit).
   */
  budgetMs?: number;
}
export interface PlacedLine {
  box: TextBox;
  words: ReadWord[];
}
/** What the arrows and lines of a drawing connect. */
export interface DrawnLink {
  from: string;
  to: string;
  kind: 'arrow' | 'both' | 'line';
}
export interface ReadPage {
  lines: PlacedLine[];
  links: DrawnLink[];
  /** Labels with a line to a drawing. */
  parts: string[];
}
export type OcrResponse =
  ({ id: number; ok: true } & ReadPage) | { id: number; ok: false; message: string };

/** Longest side given to the detector: enough for a dense page, and it bounds the memory. */
const DETECT_EDGE = 1120;
/** Lines the reader is this unsure of are stains and drawings. */
const MIN_LINE_CONFIDENCE = 50;

const OPTIONS: ort.InferenceSession.SessionOptions = {
  // The memory saved matters more than the time on a small server.
  enableCpuMemArena: false,
  enableMemPattern: false,
  intraOpNumThreads: 1,
  interOpNumThreads: 1,
  executionMode: 'sequential',
  logSeverityLevel: 3,
};
const model = (file: string) =>
  fileURLToPath(new URL(`../../../assets/ocr/${file}`, import.meta.url));

let detector: Promise<ort.InferenceSession> | undefined;
let reader: Promise<ort.InferenceSession> | undefined;

async function decode(image: Uint8Array): Promise<RgbImage> {
  const { data, info } = await sharp(image)
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

v8.setFlagsFromString('--expose-gc');
const collect = vm.runInNewContext('gc') as () => void;
/** Results are up to 20 MB each and live outside the JS heap, so they would pile up. */
const COLLECT_EVERY = 8;
let released = 0;
const release = (...tensors: ort.Tensor[]) => {
  for (const tensor of tensors) tensor.dispose();
  // Not after each line: that took a quarter of the reading time.
  if (++released % COLLECT_EVERY === 0) collect();
};

async function detect(image: RgbImage): Promise<TextBox[]> {
  const scale = Math.min(1, DETECT_EDGE / Math.max(image.width, image.height));
  const side = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
  const [width, height] = [side(image.width), side(image.height)];
  const small = await sharp(image.data, {
    raw: { width: image.width, height: image.height, channels: 3 },
  })
    .resize(width, height, { fit: 'fill' })
    .raw()
    .toBuffer();
  const plane = width * height;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = small[i * 3 + 2]! / 127.5 - 1;
    input[plane + i] = small[i * 3 + 1]! / 127.5 - 1;
    input[2 * plane + i] = small[i * 3]! / 127.5 - 1;
  }
  detector ??= ort.InferenceSession.create(model('det.onnx'), OPTIONS);
  const session = await detector;
  const tensor = new ort.Tensor('float32', input, [1, 3, height, width]);
  const output = await session.run({ [session.inputNames[0]!]: tensor });
  const result = output[session.outputNames[0]!]!;
  const boxes = findBoxes(
    result.data as Float32Array,
    width,
    height,
    image.width / width,
    image.height / height,
  );
  release(tensor, result);
  return boxes;
}

/** The reader's characters, one per line (copied from the model file). */
let characters: string[] | undefined;
const readCharacters = () => fs.readFileSync(model('characters.txt'), 'utf8').split('\n');
let dictionary: ReturnType<typeof loadDictionary> | undefined;

/** The letters corrections are made with; the model knows 18,000 characters. */
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZñÑ';
const CLASS_OF = new Map([...LETTERS].map((c, i) => [c, i + 1]));

interface Look {
  words: ReadWord[];
  /** Only the letters' chances, kept until the whole page is read. */
  output: LineOutput;
}

async function look(image: RgbImage, box: TextBox, stretch = 1): Promise<Look> {
  reader ??= ort.InferenceSession.create(model('rec.onnx'), OPTIONS);
  const session = await reader;
  characters ??= readCharacters();
  const { data, width } = cutLine(image, box, stretch);
  const input = new ort.Tensor('float32', data, [1, 3, LINE_HEIGHT, width]);
  const output = await session.run({ [session.inputNames[0]!]: input });
  const result = output[session.outputNames[0]!]!;
  const all = result.data as Float32Array;
  const from = result.dims[2]!;
  const words = decodeLine(all, from, characters);
  const columns = [0, ...[...LETTERS].map((c) => characters!.indexOf(c) + 1), from - 1];
  const steps = Math.floor(all.length / from);
  const probabilities = new Float32Array(steps * columns.length);
  for (let s = 0; s < steps; s++) {
    columns.forEach((c, k) => (probabilities[s * columns.length + k] = all[s * from + c]!));
  }
  release(input, result);
  return { words, output: { probabilities, classes: columns.length, classOf: CLASS_OF } };
}

const mean = (words: readonly ReadWord[]) =>
  words.reduce((n, w) => n + w.confidence, 0) / Math.max(1, words.length);
/** How good a reading is: what the model says, and whether the words exist. */
const worth = (words: readonly ReadWord[]) => {
  const letters = words.reduce((n, w) => n + w.text.length, 0);
  const sure = words.reduce((n, w) => n + w.confidence * w.text.length, 0) / Math.max(1, letters);
  return sure + 40 * knownShare(words, dictionary!);
};

/** Below this, a line is read again from a tighter cut; one look in two is better then. */
const DOUBTFUL_LINE = 88;
const VERY_DOUBTFUL_LINE = 70;

async function readLine(image: RgbImage, box: TextBox, mayLookAgain: () => boolean): Promise<Look> {
  let best = await look(image, box);
  const again = async (closer: TextBox, stretch: number) => {
    const other = await look(image, closer, stretch);
    if (worth(other.words) > worth(best.words) + 3) best = other;
  };
  if (best.words.length > 0 && mean(best.words) < DOUBTFUL_LINE && mayLookAgain())
    await again({ ...box, h: 0.85 * box.h }, 1);
  if (best.words.length > 0 && mean(best.words) < VERY_DOUBTFUL_LINE && mayLookAgain())
    await again(box, 1.25);
  return best;
}

/** Quarter turns that put the page upright: 0 when it is, or when that is not clear. */
async function turnsToUpright(image: RgbImage, boxes: readonly TextBox[]): Promise<number> {
  if (boxes.length < 2) return 0;
  const tall = boxes.filter((b) => b.h > 1.5 * b.w);
  const sideways = tall.length > 0.6 * boxes.length;
  const sample = (sideways ? tall : [...boxes])
    .sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h))
    .slice(0, 4);
  const score = async (turns: number) => {
    let sum = 0;
    for (const { cx, cy, w, h, angle } of sample) {
      const lying = turns % 2 === 0 ? { w, h } : { w: h, h: w };
      const { words } = await look(image, {
        cx,
        cy,
        ...lying,
        angle: angle - (turns * Math.PI) / 2,
      });
      sum += words.length > 0 ? worth(words) : 0;
    }
    return sum / sample.length;
  };
  if (sideways) return (await score(1)) >= (await score(3)) ? 1 : 3;
  const upright = await score(0);
  if (upright > 95) return 0;
  return (await score(2)) > upright + 15 ? 2 : 0;
}

/** The page and its boxes, turned clockwise by quarters. */
function turned(image: RgbImage, boxes: TextBox[], turns: number): [RgbImage, TextBox[]] {
  let [now, out] = [image, boxes];
  for (let t = 0; t < turns; t++) {
    const { data, width, height } = now;
    const next = new Uint8Array(data.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const from = (y * width + x) * 3;
        const to = (x * height + (height - 1 - y)) * 3;
        next[to] = data[from]!;
        next[to + 1] = data[from + 1]!;
        next[to + 2] = data[from + 2]!;
      }
    }
    out = out.map(({ cx, cy, w, h, angle }) => ({ cx: height - cy, cy: cx, w: h, h: w, angle }));
    now = { data: next, width: height, height: width };
  }
  return [now, out];
}

const textOf = (words: readonly ReadWord[]) => words.map((w) => w.text).join(' ');
/** Formulas read worse than this stay as the line reader saw them. */
const MIN_FORMULA_CONFIDENCE = 65;
const MAX_FORMULAS = 30;

/** Replaces the lines that are formulas with one line of LaTeX each. */
async function withFormulas(
  image: RgbImage,
  lines: PlacedLine[],
  ink: ReturnType<typeof inkOf>,
  hasTime: (needMs: number) => boolean,
): Promise<PlacedLine[]> {
  const texts = lines.map((l) => ({ box: l.box, text: textOf(l.words) }));
  // Fractions first: without the model those say nothing.
  const spots = findFormulas(texts, ink, dictionary!)
    .sort((a, b) => Number(b.stacked) - Number(a.stacked))
    .slice(0, MAX_FORMULAS);
  const gone = new Set<number>();
  const found: PlacedLine[] = [];
  let model_: FormulaReader | undefined;
  let took = 1500;
  try {
    for (const spot of spots) {
      if (spot.lines.some((i) => gone.has(i))) continue;
      const seen = spot.lines.map((i) => texts[i]!.text).join(' ');
      const words = spot.lines.flatMap((i) => lines[i]!.words);
      let formula = !spot.stacked && mean(words) >= 90 ? plainFormula(seen) : null;
      let confidence = Math.round(mean(words));
      if (!formula && hasTime(took)) {
        const started = performance.now();
        model_ ??= await FormulaReader.open(model, OPTIONS, release);
        const result = await model_.read(image, spot.box);
        took = performance.now() - started;
        const tidy = tidyFormula(result.latex, seen);
        if (tidy && result.confidence >= MIN_FORMULA_CONFIDENCE && agrees(tidy, seen)) {
          formula = tidy;
          confidence = result.confidence;
        }
      }
      if (!formula) continue;
      spot.lines.forEach((i) => gone.add(i));
      found.push({ box: spot.box, words: [{ text: `$${formula}$`, confidence }] });
    }
  } finally {
    await model_?.close();
  }
  return [...lines.filter((_, i) => !gone.has(i)), ...found];
}

/** An arrow that ends right at a label is read as a sign in it: "Snake ←". */
function withoutArrows(line: PlacedLine): PlacedLine {
  const words = [...line.words];
  const { box } = line;
  const isArrow = (w: ReadWord | undefined) =>
    words.length > 1 && /^[←→↑↓<>]+$/.test(w?.text ?? '');
  // About as wide as a letter is high.
  const cut = 0.7 * box.h;
  let { cx, cy, w } = box;
  const shorten = (side: 1 | -1) => {
    w -= cut;
    cx += (side * cut * Math.cos(box.angle)) / 2;
    cy += (side * cut * Math.sin(box.angle)) / 2;
  };
  if (isArrow(words[0])) {
    words.shift();
    shorten(1);
  }
  if (isArrow(words.at(-1))) {
    words.pop();
    shorten(-1);
  }
  return words.length === line.words.length || w < box.h
    ? line
    : { box: { ...box, cx, cy, w }, words };
}

/** Labels of a drawing are taken out of the text and told as "A → B". */
function withDrawing(all: PlacedLine[], ink: ReturnType<typeof inkOf>): ReadPage {
  // An arrowhead can be read as a letter, a digit or an arrow.
  const isMark = (l: PlacedLine) =>
    (textOf(l.words).match(/[\p{L}\p{N}]/gu)?.length ?? 0) <= 1 && l.box.w < 3 * l.box.h;
  const written = all.filter((l) => !isMark(l));
  const lines = written.map(withoutArrows);
  const { groups, links, pointers, ends } = findDrawing(
    ink,
    lines.map((l) => ({ box: l.box, words: l.words.length })),
  );
  const marks = all
    .filter(isMark)
    .filter(({ box }) => !ends.some((e) => Math.hypot(e.x - box.cx, e.y - box.cy) < box.h));
  const byTop = (a: number, b: number) => lines[a]!.box.cy - lines[b]!.box.cy;
  const label = (g: number) =>
    [...groups[g]!]
      .sort(byTop)
      .map((i) => textOf(lines[i]!.words))
      .join(' ');
  const inLinks = new Set(links.flatMap((l) => [l.from, l.to]));
  const parts = pointers.filter((g) => !inLinks.has(g));
  const told = new Set([...inLinks, ...parts].flatMap((g) => groups[g]!));
  return {
    lines: [...written.filter((_, i) => !told.has(i)), ...marks],
    links: links.map((l) => ({ from: label(l.from), to: label(l.to), kind: l.kind })),
    parts: parts.map(label),
  };
}

async function read(bytes: Uint8Array, budgetMs = Infinity): Promise<ReadPage> {
  const started = performance.now();
  const hasTime = (needMs = 0) => performance.now() - started + needMs < budgetMs;
  dictionary ??= loadDictionary(model);
  const decoded = await decode(bytes);
  const found = await detect(decoded);
  const [image, boxes] = turned(decoded, found, await turnsToUpright(decoded, found));

  const looks: (Look & { box: TextBox })[] = [];
  for (const box of boxes) {
    // The first look at the rest of the page comes before a second look at this line.
    const perLine = (performance.now() - started) / (looks.length + 1);
    const rest = perLine * (boxes.length - looks.length + 1);
    looks.push({ box, ...(await readLine(image, box, () => hasTime(rest))) });
  }
  const filipino = isFilipino(looks.flatMap((l) => l.words));
  const lines = looks.flatMap(({ box, words, output }): PlacedLine[] => {
    if (words.length === 0) return [];
    const better = correctWords(words, output, dictionary!, filipino);
    const isText = better.length >= 2 && knownShare(better, dictionary!) >= 0.5;
    if (mean(words) < MIN_LINE_CONFIDENCE && !isText) return [];
    return [{ box, words: better.map(({ text, confidence }) => ({ text, confidence })) }];
  });
  if (lines.length === 0 || !hasTime()) return { lines, links: [], parts: [] };
  const ink = inkOf(image);
  return withDrawing(await withFormulas(image, lines, ink, hasTime), ink);
}

const answer = (response: OcrResponse) => process.send!(response);

process.on('message', ({ id, image, budgetMs }: OcrRequest) => {
  read(image, budgetMs).then(
    (page) => answer({ id, ok: true, ...page }),
    (err: unknown) => answer({ id, ok: false, message: String(err).slice(0, 300) }),
  );
});
process.on('disconnect', () => process.exit());
