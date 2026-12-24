import { describe, expect, it } from 'vitest';
import type { ReadWord } from '../src/ai/local/ocr-image.js';
import {
  correctWords,
  editDistance,
  isFilipino,
  makeDictionary,
  type LineOutput,
} from '../src/ai/local/words.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const classOf = new Map([...LETTERS].map((c, i) => [c, i + 1]));
const CLASSES = LETTERS.length + 2;
const dictionary = makeDictionary('the of and\ncontrols water motion\n\nmass', 'batas pahayagan');

/** What the model would say for `text`, with a second guess for some letters. */
function read(text: string, maybe: Record<number, [string, number]> = {}, gap = 1e-5) {
  const steps = [...text].flatMap((c, i) => [{ c, i }, null]);
  const probabilities = new Float32Array(steps.length * CLASSES).fill(1e-5);
  const words: ReadWord[] = [];
  let word: ReadWord | undefined;
  steps.forEach((s, at) => {
    if (!s) {
      probabilities[at * CLASSES] = 0.99;
      probabilities[(at + 1) * CLASSES - 1] = gap;
      return;
    }
    const [other, p] = maybe[s.i] ?? ['', 0];
    const set = (c: string, n: number) =>
      (probabilities[at * CLASSES + (c === ' ' ? CLASSES - 1 : (classOf.get(c) ?? 0))] = n);
    set(s.c, 0.99 - p);
    if (other) set(other, p);
    if (s.c === ' ') return void (word = undefined);
    if (!word) words.push((word = { text: '', confidence: 100, steps: [] }));
    word.text += s.c;
    word.confidence = Math.min(word.confidence, Math.round((0.99 - p) * 100));
    word.steps!.push(at);
    word.until = at + 2;
  });
  const line: LineOutput = { probabilities, classes: CLASSES, classOf };
  return (filipino = false) =>
    correctWords(words, line, dictionary, filipino)
      .map((w) => w.text)
      .join(' ');
}

describe('a second look at doubtful words', () => {
  it('takes the dictionary word when the ink can be read that way', () => {
    expect(read('vater', { 0: ['w', 0.3] })()).toBe('water');
    expect(read('Vater:', { 0: ['W', 0.3] })()).toBe('Water:');
  });

  it('keeps what is written clearly, also when it is in no dictionary', () => {
    expect(read('vater')()).toBe('vater');
    expect(read('Rizal wrote')()).toBe('Rizal wrote');
  });

  it('never changes numbers, short capitals or words with digits', () => {
    const doubt: [string, number] = ['a', 0.45];
    expect(read('1872 DNA H2O', { 0: doubt, 5: doubt, 9: doubt })()).toBe('1872 DNA H2O');
  });

  it('separates two words read as one', () => {
    expect(read('ofmotion', { 3: ['n', 0.1] }, 0.05)()).toBe('of motion');
  });

  it('uses Filipino words only on a Filipino page', () => {
    const word = read('bacas', { 2: ['t', 0.3] });
    expect(word(true)).toBe('batas');
    expect(word(false)).toBe('bacas');
    const words = (s: string) => s.split(' ').map((text) => ({ text, confidence: 90 }));
    expect(isFilipino(words('Ang batas ay para sa lahat'))).toBe(true);
    expect(isFilipino(words('The law is for all of us at home'))).toBe(false);
  });
});

it('counts changed letters, up to a limit', () => {
  expect(editDistance('contros', 'controls', 2)).toBe(1);
  expect(editDistance('cell', 'vacuole', 2)).toBe(3);
  expect(editDistance('abcd', 'wxyz', 2)).toBe(3);
});
