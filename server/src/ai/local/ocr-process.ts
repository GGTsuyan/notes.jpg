import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import {
  cutLine,
  decodeLine,
  findBoxes,
  LINE_HEIGHT,
  type ReadWord,
  type RgbImage,
  type TextBox,
} from './ocr-image.js';

/**
 * Runs the PaddleOCR models (D100) in a process of its own, started by `paddle.ts`: the calls are
 * synchronous and heavy, ending the process really stops the work and gives all memory back, and
 * a crash or a lack of memory in it leaves the server running.
 */
export interface OcrRequest {
  id: number;
  image: Uint8Array;
}
export interface PlacedLine {
  box: TextBox;
  words: ReadWord[];
}
export type OcrResponse =
  { id: number; ok: true; lines: PlacedLine[] } | { id: number; ok: false; message: string };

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

let characters: string[] | undefined;

async function readLine(image: RgbImage, box: TextBox): Promise<ReadWord[]> {
  reader ??= ort.InferenceSession.create(model('rec.onnx'), OPTIONS);
  const session = await reader;
  characters ??= readCharacters();
  const { data, width } = cutLine(image, box);
  const input = new ort.Tensor('float32', data, [1, 3, LINE_HEIGHT, width]);
  const output = await session.run({ [session.inputNames[0]!]: input });
  const result = output[session.outputNames[0]!]!;
  const words = decodeLine(result.data as Float32Array, result.dims[2]!, characters);
  release(input, result);
  return words;
}

/** The reader's characters, one per line (copied from the model file). */
function readCharacters(): string[] {
  return fs.readFileSync(model('characters.txt'), 'utf8').split('\n');
}

const mean = (words: ReadWord[]) =>
  words.reduce((n, w) => n + w.confidence, 0) / Math.max(1, words.length);

async function read(bytes: Uint8Array): Promise<PlacedLine[]> {
  const image = await decode(bytes);
  const lines: PlacedLine[] = [];
  for (const box of await detect(image)) {
    const words = await readLine(image, box);
    if (words.length > 0 && mean(words) >= MIN_LINE_CONFIDENCE) lines.push({ box, words });
  }
  return lines;
}

const answer = (response: OcrResponse) => process.send!(response);

process.on('message', ({ id, image }: OcrRequest) => {
  read(image).then(
    (lines) => answer({ id, ok: true, lines }),
    (err: unknown) => answer({ id, ok: false, message: String(err).slice(0, 300) }),
  );
});
process.on('disconnect', () => process.exit());
