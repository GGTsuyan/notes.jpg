import fs from 'node:fs';
import * as ort from 'onnxruntime-node';
import { eachPixelIn, median, type Ink } from './ink.js';
import { sampleBox, type RgbImage, type TextBox } from './ocr-image.js';
import { type Dictionary } from './words.js';

/**
 * Formulas (D112). The line reader reads "F = ma", but not a fraction or a root: those are
 * several lines to it. Here the pieces of a formula are found, joined, and read as one picture by
 * a model that writes LaTeX.
 */
export interface TextLine {
  box: TextBox;
  text: string;
}
export interface FormulaSpot {
  box: TextBox;
  /** Indexes of the lines it replaces. */
  lines: number[];
  /** Fractions and roots: the line reader can't show these. */
  stacked: boolean;
}

const FUNCTIONS = new Set('sin cos tan sec csc cot log lim ln exp max min mod arc'.split(' '));
/** Signs that make a line a formula. A dash or a slash alone is also used in ordinary text. */
const STRONG = /[=√∫∑Σ±×÷²³≤≥≠≈∞^]/;
const PLUS = /[\p{L}\p{N})]\s*[+]\s*[\p{L}\p{N}(]/u;

/** Real words in the text: then it is a sentence that may mention a formula. */
export function hasWords(text: string, { english, filipino }: Dictionary): boolean {
  const words = text.match(/\p{L}{3,}/gu) ?? [];
  const known = words.filter((w) => {
    const lower = w.toLowerCase();
    return !FUNCTIONS.has(lower) && ((english.get(lower) ?? 9) <= 5 || filipino.has(lower));
  });
  return (
    known.some((w) => w.length >= 4) ||
    known.length >= 2 ||
    words.some((w) => w.length > 6) ||
    // A short word on its own: a label, not a product of letters.
    (known.length === 1 && known[0] === text.replace(/[.,:;]$/, '').trim())
  );
}

export function looksLikeFormula(text: string, dictionary: Dictionary): boolean {
  if (hasWords(text, dictionary) || !/[\p{L}\p{N}]/u.test(text)) return false;
  return (STRONG.test(text) || PLUS.test(text)) && !/^\s*[-•*]?\s*\p{L}{4,}\s*=\s*$/u.test(text);
}

interface Rect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}
const join = (a: Rect, b: Rect): Rect => ({
  u0: Math.min(a.u0, b.u0),
  u1: Math.max(a.u1, b.u1),
  v0: Math.min(a.v0, b.v0),
  v1: Math.max(a.v1, b.v1),
});

/** Finds the formulas among the lines of a page. */
export function findFormulas(
  lines: readonly TextLine[],
  ink: Ink,
  dictionary: Dictionary,
): FormulaSpot[] {
  const tilt = median(lines.map((l) => l.box.angle));
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const height = median(lines.map((l) => l.box.h));
  const rects = lines.map(({ box: { cx, cy, w, h } }): Rect => {
    const [u, v] = [cx * cos + cy * sin, cy * cos - cx * sin];
    return { u0: u - w / 2, u1: u + w / 2, v0: v - h / 2, v1: v + h / 2 };
  });
  const wordy = lines.map((l) => hasWords(l.text, dictionary));
  const spots: { rect: Rect; stacked: boolean }[] = [];

  for (const bar of barsOf(ink, height, tilt)) {
    // Something of its own width right above and right below: a fraction, not an underline.
    const near = lines.flatMap((_, i) => {
      const r = rects[i]!;
      const across = Math.min(r.u1, bar.u1) - Math.max(r.u0, bar.u0);
      if (across < 0.4 * Math.min(r.u1 - r.u0, bar.u1 - bar.u0)) return [];
      if (r.v0 > bar.v1 + 0.45 * height || r.v1 < bar.v0 - 0.45 * height) return [];
      return [i];
    });
    if (near.some((i) => wordy[i])) continue;
    if (!inkBeside(ink, bar, height, tilt, -1) || !inkBeside(ink, bar, height, tilt, 1)) continue;
    const v = (bar.v0 + bar.v1) / 2;
    const middles = near.map((i) => (rects[i]!.v0 + rects[i]!.v1) / 2);
    // The line reader missed a side: leave room for it.
    const room = (seen: boolean) => (seen ? 0.5 : 0.95) * height;
    const own: Rect = {
      ...bar,
      v0: v - room(middles.some((m) => m < v - 0.3 * height)),
      v1: v + room(middles.some((m) => m > v + 0.3 * height)),
    };
    spots.push({ rect: near.reduce((r, i) => join(r, rects[i]!), own), stacked: true });
  }
  lines.forEach((line, i) => {
    if (!wordy[i] && looksLikeFormula(line.text, dictionary))
      spots.push({ rect: rects[i]!, stacked: /[√∫∑Σ]/.test(line.text) });
  });

  // Pieces next to each other are one formula: "v =" and "d/t".
  const beside = (a: Rect, b: Rect) => {
    const shared = Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
    const gap = Math.max(a.u0, b.u0) - Math.min(a.u1, b.u1);
    return shared > 0.5 * Math.min(a.v1 - a.v0, b.v1 - b.v0) && gap < 0.9 * height;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < spots.length; i++) {
      for (let j = spots.length - 1; j > i; j--) {
        if (!beside(spots[i]!.rect, spots[j]!.rect)) continue;
        spots[i] = {
          rect: join(spots[i]!.rect, spots[j]!.rect),
          stacked: spots[i]!.stacked || spots[j]!.stacked,
        };
        spots.splice(j, 1);
        changed = true;
      }
      lines.forEach((line, k) => {
        const [spot, r] = [spots[i]!, rects[k]!];
        if (wordy[k] || line.text.length > 25 || !spot.stacked) return;
        const inside = r.u0 >= spot.rect.u0 && r.u1 <= spot.rect.u1;
        const covered = inside && r.v0 >= spot.rect.v0 && r.v1 <= spot.rect.v1;
        if (covered || !beside(spot.rect, r)) return;
        spots[i] = { rect: join(spot.rect, r), stacked: true };
        changed = true;
      });
    }
  }

  return spots.flatMap(({ rect, stacked }) => {
    const inside = lines.flatMap((_, i) => {
      const r = rects[i]!;
      const [u, v] = [(r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2];
      return u > rect.u0 && u < rect.u1 && v > rect.v0 && v < rect.v1 ? [i] : [];
    });
    if (inside.length === 0 || inside.some((i) => wordy[i])) return [];
    const [u, v] = [(rect.u0 + rect.u1) / 2, (rect.v0 + rect.v1) / 2];
    const box: TextBox = {
      cx: u * cos - v * sin,
      cy: u * sin + v * cos,
      w: rect.u1 - rect.u0,
      h: rect.v1 - rect.v0,
      angle: tilt,
    };
    return [{ box, lines: inside, stacked: stacked || inside.length > 1 }];
  });
}

/** Level strokes, in the straightened page. A letter may touch them ("v_f" on a fraction bar). */
function barsOf(ink: Ink, height: number, tilt: number): Rect[] {
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const { on, width, height: rows, scale: s } = ink;
  const line = height * s;
  const inkAt = (u: number, v: number) => {
    const [x, y] = [Math.round(u * cos - v * sin), Math.round(u * sin + v * cos)];
    return x >= 0 && y >= 0 && x < width && y < rows && on[y * width + x] === 1;
  };
  const least = Math.max(6, 0.35 * line);
  const thickest = 0.14 * line + 2;
  const reach = Math.abs(sin) * Math.max(width, rows);
  const bars: (Rect & { rows: number })[] = [];
  for (let v = Math.floor(-reach); v < rows + reach; v++) {
    let from = -1;
    for (let u = Math.floor(-reach); u <= width + reach; u++) {
      // Two rows at once: a line that is not quite level moves from one to the next.
      if (inkAt(u, v) || inkAt(u, v + 1)) {
        if (from < 0) from = u;
        continue;
      }
      if (from >= 0 && u - from >= least && u - from < 0.6 * width) {
        const run = { u0: from, u1: u, v0: v, v1: v + 1, rows: 1 };
        const above = bars.find((b) => {
          const shared = Math.min(b.u1, run.u1) - Math.max(b.u0, run.u0);
          return b.v1 >= v - 1 && shared > 0.5 * Math.min(b.u1 - b.u0, run.u1 - run.u0);
        });
        if (above) {
          above.u0 = Math.min(above.u0, run.u0);
          above.u1 = Math.max(above.u1, run.u1);
          above.v1 = run.v1;
          above.rows += 1;
        } else bars.push(run);
      }
      from = -1;
    }
  }
  return bars
    .filter((b) => b.rows <= thickest)
    .map((b) => ({ u0: b.u0 / s, u1: b.u1 / s, v0: b.v0 / s, v1: b.v1 / s }));
}

/** Is there writing right above (-1) or below (1) the bar? The other stroke of "=" is closer. */
function inkBeside(ink: Ink, bar: Rect, height: number, tilt: number, side: -1 | 1): boolean {
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const u = (bar.u0 + bar.u1) / 2;
  const edge = side < 0 ? bar.v0 : bar.v1;
  const v = edge + side * 0.45 * height;
  let count = 0;
  const rows = new Set<number>();
  eachPixelIn(
    ink,
    {
      cx: u * cos - v * sin,
      cy: u * sin + v * cos,
      w: bar.u1 - bar.u0,
      h: 0.8 * height,
      angle: tilt,
    },
    (at) => {
      if (!ink.on[at]) return;
      count += 1;
      const [x, y] = [at % ink.width, Math.floor(at / ink.width)];
      rows.add(Math.round(y * cos - x * sin));
    },
  );
  return count > 0 && rows.size > 0.25 * height * ink.scale;
}

/** What the model writes, made tidy and small enough to read. Null when it is not a formula. */
export function tidyFormula(latex: string, seen: string): string | null {
  let s = latex
    .replace(/\\(?:d|c|t)frac/g, '\\frac')
    .replace(/\\operatorname\s*\*?\s*\{([^{}]*)\}/g, (_, name: string) => {
      const plain = name.replace(/[\s~\\]/g, '');
      return FUNCTIONS.has(plain) ? `\\${plain} ` : `\\mathrm{${plain}}`;
    })
    .replace(/\\(?:scriptsize|scriptstyle|textstyle|displaystyle|limits|nolimits|bf|rm|it)\b/g, '')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?=\s*[()[\]|.])/g, '')
    .replace(/\\[,;:! ]|~|\\q?quad\b/g, ' ');
  s = unwrap(s, /\\(?:boldsymbol|mathbf|mathbb|mathcal|mathit|mathsf|bm|mathnormal|smash)\s*(?=\{)/)
    .replace(/\\(?:mathbb|mathcal|mathbf|mathit|boldsymbol|cal|smash)(?![A-Za-z])/g, '')
    // A handwritten t looks like a dagger.
    .replace(/\\d?dag(?:ger)?(?![A-Za-z])/g, 't');
  s = neededBraces(s);
  s = s
    .replace(/\\mathrm\s*\{\s*([^{}]*?)\s*\}/g, (_, t: string) =>
      /^[A-Za-z]{2,}$/.test(t.replace(/\s/g, '')) ? `\\mathrm{${t.replace(/\s/g, '')}}` : t,
    )
    .replace(
      /\\underset\s*\{([^{}]*)\}\s*\{\s*\\overset\s*\{([^{}]*)\}\s*\{\s*(\\(?:sum|prod|int))\s*\}\s*\}/g,
      '$3_{$1}^{$2}',
    )
    .replace(/\\underset\s*\{([^{}]*)\}\s*\{\s*(\\(?:lim|max|min|sum))\s*\}/g, '$2_{$1}')
    .replace(/\\underset\s*\{([^{}]*)\}\s*(\\(?:lim|max|min|sum))/g, '$2_{$1}')
    .replace(/\\overline\s*\{\s*\{?\s*([A-Za-z])\s*\}?\s*\}/g, '\\bar{$1}')
    .replace(/\\rightarrow/g, '\\to');
  // Spaces only matter after a command: "\sin x".
  s = s
    .replace(/[\s~]+/g, ' ')
    .replace(/(\\[A-Za-z]+) (?=[A-Za-z])/g, '$1~')
    .replace(/ /g, '')
    .replace(/~/g, ' ')
    .trim();
  // The picture is squeezed into a square, so the size of a letter is lost: the line reader knows.
  const has = (c: string) => seen.includes(c);
  if (!has('X') || has('x')) s = s.replace(/X/g, 'x');
  if (!has('Π')) s = s.replace(/\\Pi(?![A-Za-z])/g, '\\pi');
  s = s.replace(/[.,;]$/, '');
  return isFormula(s) ? s : null;
}

/** How many {…} belong to a command. */
const TAKES: Record<string, number> = {
  '\\frac': 2,
  '\\binom': 2,
  '\\underset': 2,
  '\\overset': 2,
  '^': 1,
  _: 1,
};
const TAKES_ONE =
  /^\\(?:sqrt|mathrm|text|bar|hat|vec|dot|ddot|tilde|overline|underline|overrightarrow|widehat|begin|end)$/;

/** Drops braces around something that needs none: "{=}", "{{x}}". */
function neededBraces(latex: string): string {
  const tokens = latex.match(/\\[A-Za-z]+|\\.|\s+|./gsu) ?? [];
  const open: boolean[] = [];
  /** Braces still to come for the command just read, at each depth. */
  const waiting = [0];
  let out = '';
  tokens.forEach((token, i) => {
    if (token === '{') {
      const keep = waiting.at(-1)! > 0 || (out.endsWith(']') && /\\sqrt\s*\[[^\]]*\]$/.test(out));
      if (waiting.at(-1)! > 0) waiting[waiting.length - 1]! -= 1;
      // Only the outer pair of "{{x}}" is needed.
      open.push(keep);
      waiting.push(0);
      out += keep ? token : ' ';
    } else if (token === '}') {
      waiting.pop();
      if (waiting.length === 0) waiting.push(0);
      out += open.pop() === false ? ' ' : token;
    } else {
      if (/^\s+$/.test(token)) {
        out += token;
        return;
      }
      waiting[waiting.length - 1] =
        TAKES[token] ?? (TAKES_ONE.test(token) && tokens[i + 1] !== undefined ? 1 : 0);
      out += token;
    }
  });
  return out;
}

/** Removes commands like \boldsymbol together with the braces around their content. */
function unwrap(text: string, command: RegExp): string {
  let s = text;
  for (let m = command.exec(s); m; m = command.exec(s)) {
    const open = m.index + m[0].length;
    let depth = 0;
    let close = open;
    for (; close < s.length; close++) {
      if (s[close] === '{') depth += 1;
      if (s[close] === '}' && --depth === 0) break;
    }
    s = `${s.slice(0, m.index)} ${s.slice(open + 1, close)} ${s.slice(close + 1)}`;
  }
  return s;
}

function isFormula(s: string): boolean {
  if (s.length < 3 || s.length > 400 || !/[A-Za-z0-9]/.test(s) || /[$#%]/.test(s)) return false;
  if (
    /\\fbox|\\begin\{(?:matrix|array|aligned)\}|(?<!\\frac\{[^{}]*\}|\^)\{\}|\\frac\{[^{}]*\}\{\}/.test(
      s,
    )
  )
    return false;
  let depth = 0;
  for (const c of s) {
    if (c === '{') depth += 1;
    if (c === '}' && --depth < 0) return false;
  }
  // The same few signs over and over: the model lost its way.
  return depth === 0 && !/(.{2,12})\1{4,}/.test(s);
}

const symbols = (s: string) =>
  s
    .replace(/\\(?:frac|mathrm|bar|hat|vec|left|right|sqrt|to|cdot|times|begin|end)/g, '')
    .replace(/\\/g, '')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** The formula has to have most letters and digits the line reader saw there. */
export function agrees(formula: string, seen: string): boolean {
  const count = (s: string) => {
    const n = new Map<string, number>();
    for (const c of symbols(s)) n.set(c, (n.get(c) ?? 0) + 1);
    return n;
  };
  const [a, b] = [count(formula), count(seen)];
  const total = [...b.values()].reduce((x, y) => x + y, 0);
  let shared = 0;
  for (const [c, n] of b) shared += Math.min(n, a.get(c) ?? 0);
  if (total === 0) return true;
  return shared >= 0.5 * total;
}

/** A simple formula the line reader got right: only put in the form the app shows as math. */
export function plainFormula(text: string): string | null {
  const s = text.replace(/\s+/g, '').replace(/[.,;]$/, '');
  if (!/^[A-Za-z0-9=+\-−().,]+$/.test(s) || /[A-Za-z]\d|\)\d/.test(s)) return null;
  if (!isFormula(s)) return null;
  return s.replace(/−/g, '-').replace(/(?<![A-Za-z])(sin|cos|tan|log|ln)(?=\()/g, '\\$1');
}

const EDGE = 384;
const MAX_TOKENS = 220;
const [START, END] = [1, 2];

/** Pix2Text MFR 1.5: a picture encoder and a decoder that writes one piece of LaTeX at a time. */
export class FormulaReader {
  private constructor(
    private readonly encoder: ort.InferenceSession,
    private readonly prepare: ort.InferenceSession,
    private readonly step: ort.InferenceSession,
    private readonly pieces: readonly string[],
    private readonly release: (...tensors: ort.Tensor[]) => void,
  ) {}

  static async open(
    file: (name: string) => string,
    options: ort.InferenceSession.SessionOptions,
    release: (...tensors: ort.Tensor[]) => void,
  ): Promise<FormulaReader> {
    const [encoder, prepare, step] = [
      await ort.InferenceSession.create(file('formula-encoder.onnx'), options),
      await ort.InferenceSession.create(file('formula-prepare.onnx'), options),
      await ort.InferenceSession.create(file('formula-step.onnx'), options),
    ];
    const pieces = JSON.parse(fs.readFileSync(file('formula-pieces.json'), 'utf8')) as string[];
    return new FormulaReader(encoder, prepare, step, pieces, release);
  }

  async close(): Promise<void> {
    await Promise.all([this.encoder.release(), this.prepare.release(), this.step.release()]);
  }

  async read(image: RgbImage, box: TextBox): Promise<{ latex: string; confidence: number }> {
    const pixels = new ort.Tensor('float32', sampleBox(image, box, EDGE, EDGE, 'rgb'), [
      1,
      3,
      EDGE,
      EDGE,
    ]);
    const seen = (await this.encoder.run({ pixel_values: pixels }))['last_hidden_state']!;
    const cross = await this.prepare.run({ encoder_hidden_states: seen });
    this.release(pixels, seen);
    let selfK: ort.Tensor = new ort.Tensor('float32', new Float32Array(0), [6, 1, 8, 0, 32]);
    let selfV: ort.Tensor = new ort.Tensor('float32', new Float32Array(0), [6, 1, 8, 0, 32]);
    let token = START;
    let log = 0;
    const out: number[] = [];
    for (let at = 0; at < MAX_TOKENS; at++) {
      const result = await this.step.run({
        input_ids: new ort.Tensor('int64', [BigInt(token)], [1, 1]),
        pos: new ort.Tensor('int64', [BigInt(at)], [1]),
        self_k: selfK,
        self_v: selfV,
        cross_k: cross['cross_k']!,
        cross_v: cross['cross_v']!,
      });
      const logits = result['logits']!.data as Float32Array;
      token = 0;
      for (let i = 1; i < logits.length; i++) if (logits[i]! > logits[token]!) token = i;
      let sum = 0;
      for (const n of logits) sum += Math.exp(n - logits[token]!);
      log -= Math.log(sum);
      this.release(selfK, selfV, result['logits']!);
      selfK = result['new_self_k']!;
      selfV = result['new_self_v']!;
      if (token === END) break;
      out.push(token);
    }
    this.release(selfK, selfV, cross['cross_k']!, cross['cross_v']!);
    return {
      latex: out
        .map((i) => this.pieces[i] ?? '')
        .join('')
        .trim(),
      confidence: Math.round(100 * Math.exp(log / (out.length + 1))),
    };
  }
}
