import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { keepAutoRead, lostText, pageLayout, type OcrLine } from '../src/ai/local/layout.js';
import { tesseractOcr } from '../src/ai/local/read.js';

/** `rows` lines starting at `x0`, `width` wide; `tilt` shifts each row sideways like a tilted photo. */
function column(x0: number, width: number, words: number, rows = 8, tilt = 0): OcrLine[] {
  return Array.from({ length: rows }, (_, i) => ({
    x0: x0 + i * tilt,
    x1: x0 + i * tilt + width,
    y0: 100 + i * 40,
    y1: 128 + i * 40,
    words,
  }));
}
const title: OcrLine = { x0: 90, x1: 1400, y0: 20, y1: 70, words: 4 };
const sure = Array.from({ length: 40 }, () => ({ confidence: 96 }));
const unsure = Array.from({ length: 40 }, () => ({ confidence: 86 }));

describe('pageLayout', () => {
  it('finds two and three columns of text, with a full-width title and in any line order', () => {
    const two = [...column(90, 600, 7), ...column(780, 600, 6)];
    const three = [...column(90, 400, 5), ...column(545, 400, 5), ...column(1000, 400, 5)];
    expect(pageLayout([title, ...two])).toBe('columns');
    expect(pageLayout([title, ...three])).toBe('columns');
    expect(pageLayout([...three].reverse())).toBe('columns');
  });
  it('finds columns on a tilted photo, where their edges overlap', () => {
    const tilted = [...column(90, 600, 7, 14, 10), ...column(740, 600, 7, 14, 10)];
    expect(pageLayout(tilted)).toBe('columns');
  });
  it('does not take a term/definition table for columns', () => {
    expect(pageLayout([...column(90, 180, 1), ...column(790, 350, 4)])).toBe('side-by-side');
  });
  it('one column, or nothing, is plain', () => {
    expect(pageLayout([title, ...column(90, 1200, 12)])).toBe('plain');
    expect(pageLayout([])).toBe('plain');
  });
});

describe('choosing the read', () => {
  it('keeps the first read for columns and for clear plain pages only', () => {
    const columns = [...column(90, 600, 7), ...column(780, 600, 6)];
    expect(keepAutoRead(columns, unsure)).toBe(true);
    expect(keepAutoRead(column(90, 1200, 12), sure)).toBe(true);
    expect(keepAutoRead(column(90, 1200, 12), unsure)).toBe(false);
    expect(keepAutoRead([...column(90, 180, 1), ...column(790, 350, 4)], sure)).toBe(false);
    expect(keepAutoRead([], [])).toBe(false);
  });
  it('notices when the second read lost most of the page', () => {
    expect(lostText(sure.slice(0, 3), sure)).toBe(true);
    expect(lostText(unsure, sure)).toBe(false);
    expect(lostText([], [])).toBe(false);
  });
});

/** One `<text>` per string, so the page looks like printed lines. */
async function drawn(items: [x: number, y: number, text: string][], size: number) {
  const body = items
    .map(([x, y, t]) => `<text x="${x}" y="${y}" font-size="${size}">${t}</text>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="700" font-family="Arial, Helvetica, sans-serif"><rect width="100%" height="100%" fill="white"/>${body}</svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}
const flat = (text: string) => text.replace(/\s+/g, ' ');

describe('tesseractOcr (real OCR)', () => {
  it('reads three columns one after the other', async () => {
    const columns = [
      [
        'Biome: a large region',
        'with a typical climate',
        'and typical animals',
        'that live only there',
        'Niche: the role that a',
        'species plays in the',
        'place where it lives',
        'and finds its food',
      ],
      [
        'Habitat: the natural',
        'home of a plant or an',
        'animal in the wild',
        'where it finds food',
        'Predator: an animal',
        'that hunts and eats',
        'other animals to stay',
        'alive in the forest',
      ],
      [
        'Producer: a plant that',
        'makes its own food',
        'from light and water',
        'during the daytime',
        'Consumer: an animal',
        'that gets its energy',
        'by eating plants or',
        'other small animals',
      ],
    ];
    const items = columns.flatMap((lines, c) =>
      lines.map((t, i): [number, number, string] => [60 + c * 490, 60 + i * 48, t]),
    );
    const { text } = await tesseractOcr(await drawn(items, 34));
    for (const lines of columns) expect(flat(text)).toContain(lines.join(' '));
  }, 60_000);

  it('reads a term/definition table straight across', async () => {
    const rows = [
      ['Nucleus', 'controls the whole cell'],
      ['Ribosome', 'makes proteins for growth'],
      ['Vacuole', 'stores water and food'],
      ['Membrane', 'lets things in and out'],
      ['Lysosome', 'breaks down the waste'],
      ['Cytoplasm', 'jelly that fills the cell'],
    ];
    const items = rows.flatMap(([a, b], i): [number, number, string][] => [
      [90, 100 + i * 80, a!],
      [900, 100 + i * 80, b!],
    ]);
    const { text } = await tesseractOcr(await drawn(items, 34));
    for (const row of rows) expect(flat(text)).toContain(row.join(' '));
  }, 60_000);
});
