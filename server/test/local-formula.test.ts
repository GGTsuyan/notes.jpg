import { describe, expect, it } from 'vitest';
import {
  agrees,
  findFormulas,
  looksLikeFormula,
  plainFormula,
  tidyFormula,
} from '../src/ai/local/formula.js';
import type { Ink } from '../src/ai/local/ink.js';
import { makeDictionary } from '../src/ai/local/words.js';

const dictionary = makeDictionary('the time speed area distance over is cell', 'ang');

describe('which lines are formulas', () => {
  it.each(['F=ma', 'ax²+bx+c=0', '2x + 5 = 17', '√144=12', '2H2+O2→2H2O', 'x+y'])('%s', (s) =>
    expect(looksLikeFormula(s, dictionary)).toBe(true),
  );
  it.each([
    'Speed is distance over time',
    'Quiz on 12/05 - bring a pen',
    '10:30',
    'Pages 10-15',
    'Area = length times width',
    'a/b testing',
    '= ',
  ])('not %s', (s) => expect(looksLikeFormula(s, dictionary)).toBe(false));
});

describe('finding a fraction', () => {
  const box = (cx: number, cy: number, w: number, h = 40) => ({ cx, cy, w, h, angle: 0 });
  const ink = (...rects: [number, number, number, number][]): Ink => {
    const [width, height] = [600, 400];
    const on = new Uint8Array(width * height);
    for (const [x0, y0, x1, y1] of rects)
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) on[y * width + x] = 1;
    return { on, width, height, scale: 1 };
  };
  const fraction = ink([140, 99, 200, 102], [160, 70, 175, 92], [160, 110, 175, 132]);

  it('joins what is above, below and next to the bar', () => {
    const lines = [
      { box: box(110, 100, 50), text: 'v=' },
      { box: box(168, 80, 40), text: 'd' },
      { box: box(168, 122, 40), text: 't' },
      { box: box(200, 250, 300), text: 'Speed is distance' },
    ];
    const spots = findFormulas(lines, fraction, dictionary);
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ lines: [0, 1, 2], stacked: true });
  });

  it('an underlined word is not a fraction', () => {
    const lines = [
      { box: box(168, 80, 70), text: 'Speed' },
      { box: box(168, 122, 70), text: 'time' },
    ];
    expect(findFormulas(lines, fraction, dictionary)).toEqual([]);
  });
});

describe('tidying the model’s LaTeX', () => {
  it.each([
    ['\\boldsymbol { v } = \\cfrac { \\boldsymbol { d } } { t }', 'v=\\frac{d}{t}'],
    ['f ( x ) = \\operatorname { s i n } ( 2 x ) + 4', 'f(x)=\\sin(2x)+4'],
    ['y \\mathrm { = } 3 x ^ { 2 } \\, - 5 x', 'y=3x^{2}-5x'],
    ['\\smash { x = \\frac { 1 } { 2 } }', 'x=\\frac{1}{2}'],
    ['\\underset { i = 1 } { \\overset { n } { \\sum } } i', '\\sum_{i=1}^{n}i'],
    ['\\sin x + 1', '\\sin x+1'],
    ['{ \\int } { x ^ { 2 } } d { \\cal x }', '\\int x^{2}dx'],
  ])('%s', (from, to) => expect(tidyFormula(from, 'x')).toBe(to));

  it('refuses broken output and loops', () => {
    expect(tidyFormula('\\frac { a } { b', '')).toBeNull();
    expect(tidyFormula('x^{2}'.repeat(40), '')).toBeNull();
    expect(tidyFormula('a $ b = c', '')).toBeNull();
  });
});

it('a formula has to match the letters and digits that were seen', () => {
  expect(agrees('v=\\frac{d}{t}', 'v= d t')).toBe(true);
  expect(agrees('\\alpha=\\beta', '3 mangoes 25')).toBe(false);
});

it('clear one-line formulas need no model, but powers do', () => {
  expect(plainFormula('F = ma')).toBe('F=ma');
  expect(plainFormula('f(x)=sin(2x)+4')).toBe('f(x)=\\sin(2x)+4');
  expect(plainFormula('y=x2+1')).toBeNull();
  expect(plainFormula('ax²+b=0')).toBeNull();
});
