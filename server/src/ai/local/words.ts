import fs from 'node:fs';
import type { ReadWord } from './ocr-image.js';

/**
 * Second look at doubtful words (D110). The reading model gives a probability for every letter at
 * every step. A word that is in no dictionary is compared with dictionary words that look like
 * it, using those same probabilities: "contros" becomes "controls" only when the ink can also be
 * read that way. Numbers, formulas, short capitals (DNA) and clearly written names stay.
 */
export interface Dictionary {
  /** Word → how common it is: 0 (very) to 6 (rare). */
  english: ReadonlyMap<string, number>;
  filipino: ReadonlySet<string>;
  byLength: readonly (readonly Entry[])[];
}
interface Entry {
  word: string;
  /** One bit per letter in the word: most of the list is ruled out by this alone. */
  letters: number;
  rank: number;
  filipino: boolean;
}

const MAX_LENGTH = 22;

const letterBits = (word: string) => {
  let bits = 0;
  for (let i = 0; i < word.length; i++) {
    const n = word.charCodeAt(i) - 97;
    bits |= 1 << (n >= 0 && n < 26 ? n : 26);
  }
  return bits;
};

/** `english`: one line per level, most common first. `filipino`: one list. */
export function makeDictionary(englishText: string, filipinoText: string): Dictionary {
  const english = new Map<string, number>();
  englishText.split('\n').forEach((line, rank) => {
    for (const word of line.split(' ')) if (word && !english.has(word)) english.set(word, rank);
  });
  const filipino = new Set(filipinoText.split(/\s+/).filter(Boolean));
  const byLength: Entry[][] = Array.from({ length: MAX_LENGTH + 1 }, () => []);
  const add = (word: string, rank: number, isFilipino: boolean) =>
    byLength[word.length]?.push({ word, letters: letterBits(word), rank, filipino: isFilipino });
  for (const [word, rank] of english) add(word, rank, false);
  for (const word of filipino) if (!english.has(word)) add(word, 3, true);
  return { english, filipino, byLength };
}

export function loadDictionary(file: (name: string) => string): Dictionary {
  return makeDictionary(
    fs.readFileSync(file('words-en.txt'), 'utf8'),
    fs.readFileSync(file('words-fil.txt'), 'utf8'),
  );
}

const bitCount = (n: number) => {
  let v = n - ((n >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Letters to change, add or remove; anything above `most` is returned as `most + 1`. */
export function editDistance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const n = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      row.push(n);
      if (n < least) least = n;
    }
    if (least > most) return most + 1;
    previous = row;
  }
  return Math.min(previous[b.length]!, most + 1);
}

/** The reading model's output for one line. */
export interface LineOutput {
  probabilities: Float32Array;
  classes: number;
  /** Character → class. */
  classOf: ReadonlyMap<string, number>;
}

/** Log of the chance that the steps from `from` to `to` say exactly `text`. */
export function chanceOf(text: string, line: LineOutput, from: number, to: number): number {
  const { probabilities, classes, classOf } = line;
  const labels: number[] = [0];
  for (const c of text) {
    const label = c === ' ' ? classes - 1 : classOf.get(c);
    if (label === undefined) return -Infinity;
    labels.push(label, 0);
  }
  let now = new Float64Array(labels.length);
  now[0] = 1;
  let log = 0;
  for (let step = from; step < to; step++) {
    const next = new Float64Array(labels.length);
    let sum = 0;
    for (let i = 0; i < labels.length; i++) {
      let p = now[i]!;
      if (step === from) p = i <= 1 ? 1 : 0;
      else {
        if (i > 0) p += now[i - 1]!;
        if (i > 1 && labels[i] !== 0 && labels[i] !== labels[i - 2]) p += now[i - 2]!;
      }
      // Never quite impossible: the model rounds very small chances to nothing.
      const value = p * Math.max(1e-6, probabilities[step * classes + labels[i]!]!);
      next[i] = value;
      sum += value;
    }
    if (sum === 0) return -Infinity;
    for (let i = 0; i < next.length; i++) next[i]! /= sum;
    log += Math.log(sum);
    now = next;
  }
  const end = now[labels.length - 1]! + (labels.length > 1 ? now[labels.length - 2]! : 0);
  return end > 0 ? log + Math.log(end) : -Infinity;
}

export interface Caution {
  /** How much less likely than the letters as read a dictionary word may be. */
  margin: number;
  /** The same for a word with a capital: it can be a name, which is in no dictionary. */
  capital: number;
  /** What each step down in how common a word is costs. */
  rank: number;
  /** How much better than the next best word it has to fit. */
  clear: number;
}
const CAUTION: Caution = { margin: 5, capital: 3.5, rank: 0.35, clear: 0.7 };
/** Surer than this, the letters as read stay. */
const SURE = 97;

const asWritten = (word: string, like: string) => {
  if (like.length > 1 && like === like.toUpperCase()) return word.toUpperCase();
  return /^\p{Lu}/u.test(like) ? word[0]!.toUpperCase() + word.slice(1) : word;
};

const isKnown = (word: string, { english, filipino }: Dictionary) =>
  english.has(word) || filipino.has(word);

/** The share of the letters that are in words from a dictionary, 0 to 1. */
export function knownShare(words: readonly ReadWord[], dictionary: Dictionary): number {
  let [known, all] = [0, 0];
  for (const { text } of words) {
    const letters = text.toLowerCase().replace(/[^\p{L}]/gu, '');
    all += text.length;
    if (letters && isKnown(letters, dictionary)) known += text.length;
  }
  return all === 0 ? 0 : known / all;
}

/** A page is Filipino when these small words are a fair part of it. */
const FILIPINO_WORDS = new Set(['ang', 'ng', 'mga', 'sa', 'ay', 'na', 'ito', 'si', 'ni', 'at']);
export function isFilipino(words: readonly ReadWord[]): boolean {
  const small = words.filter((w) => FILIPINO_WORDS.has(w.text.toLowerCase())).length;
  return small >= 2 && small >= 0.08 * words.length;
}

/** The dictionary word (or two words) the letters most likely are, or null to keep them. */
function betterWord(
  core: string,
  line: LineOutput,
  from: number,
  to: number,
  dictionary: Dictionary,
  filipino: boolean,
  caution: Caution,
): string | null {
  const lower = core.toLowerCase();
  const most = lower.length < 5 ? 1 : lower.length < 9 ? 2 : 3;
  const bits = letterBits(lower);
  const asRead = chanceOf(core, line, from, to);
  const margin = /^\p{Lu}/u.test(core) ? caution.capital : caution.margin;
  let best: string | null = null;
  let score = asRead - margin;
  let second = -Infinity;
  const consider = (text: string, cost: number) => {
    const s = chanceOf(text, line, from, to) - cost;
    if (s > score) [best, score, second] = [text, s, best === null ? second : score];
    else second = Math.max(second, s);
  };
  const first = Math.max(2, lower.length - most);
  for (let n = first; n <= Math.min(MAX_LENGTH, lower.length + most); n++) {
    for (const entry of dictionary.byLength[n]!) {
      if (entry.filipino && !filipino) continue;
      if (bitCount(entry.letters ^ bits) > 2 * most) continue;
      if (editDistance(lower, entry.word, most) > most) continue;
      consider(asWritten(entry.word, core), entry.rank * caution.rank);
    }
  }
  // Two words read as one: "ofMotion".
  for (let at = 2; at <= lower.length - 2; at++) {
    const [a, b] = [lower.slice(0, at), lower.slice(at)];
    const ranks = [a, b].map((w) =>
      filipino && dictionary.filipino.has(w) ? 2 : (dictionary.english.get(w) ?? 9),
    );
    if (Math.max(...ranks) > 3) continue;
    consider(`${core.slice(0, at)} ${core.slice(at)}`, Math.max(...ranks) * caution.rank);
  }
  // Two words that fit about as well: picking one would be a guess.
  return score - second < caution.clear ? null : best;
}

/** The words of a line with the doubtful ones looked up. */
export function correctWords(
  words: readonly ReadWord[],
  line: LineOutput,
  dictionary: Dictionary,
  filipino: boolean,
  caution = CAUTION,
): ReadWord[] {
  return words.flatMap((word) => {
    const { steps } = word;
    if (!steps || word.confidence >= SURE) return [word];
    const m = /^([^\p{L}\p{N}]*)([\p{L}]{3,})([^\p{L}\p{N}]*)$/u.exec(word.text);
    if (!m || m[2]!.length > MAX_LENGTH) return [word];
    const [, before, core, after] = m as unknown as [string, string, string, string];
    if (isKnown(core.toLowerCase(), dictionary)) return [word];
    if (core.length <= 5 && core === core.toUpperCase()) return [word];
    const chars = [...word.text];
    const start = [...before].length;
    const end = start + [...core].length;
    const from = start === 0 ? steps[0]! : steps[start - 1]! + 1;
    const to = end >= chars.length ? word.until! : steps[end]!;
    const better = betterWord(core, line, from, to, dictionary, filipino, caution);
    if (better === null) return [word];
    const parts = better.split(' ');
    return parts.map((text, i) => ({
      text: (i === 0 ? before : '') + text + (i === parts.length - 1 ? after : ''),
      // Still worth checking, but no longer a guess.
      confidence: Math.max(word.confidence, 40),
    }));
  });
}
