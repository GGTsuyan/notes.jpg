import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalReader, OcrSession } from '../src/ai/local/index.js';
import { readingOrder, type OcrLine } from '../src/ai/local/layout.js';
import { cutLine, decodeLine, findBoxes } from '../src/ai/local/ocr-image.js';
import { PaddleSession } from '../src/ai/local/paddle.js';
import type { ExtractionInput } from '../src/ai/provider.js';

const picture = (lines: string[], tilt = 0) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="100%" height="100%" fill="#fff"/>
      <g font-family="DejaVu Sans, sans-serif" font-size="34" fill="#112" transform="rotate(${tilt} 500 350)">
      ${lines.map((l, i) => `<text x="80" y="${140 + i * 70}">${l}</text>`).join('')}</g></svg>`,
    ),
  )
    .jpeg({ quality: 85 })
    .toBuffer();
const NOTES = ['Cell: the basic unit of life', 'Nucleus: holds the DNA', 'Tubig: mahalaga sa niño'];

describe('steps around the models', () => {
  it('finds a straight and a tilted line in the detector’s map', () => {
    const [w, h] = [200, 120];
    const map = new Float32Array(w * h);
    for (let y = 20; y < 30; y++) for (let x = 20; x < 120; x++) map[y * w + x] = 0.9;
    const slope = Math.tan((10 * Math.PI) / 180);
    for (let x = 20; x < 150; x++) {
      for (let y = 0; y < 8; y++) map[(Math.round(60 + slope * x) + y) * w + x] = 0.9;
    }
    const boxes = findBoxes(map, w, h, 2, 2);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.angle).toBeCloseTo(0, 1);
    expect(boxes[0]!.cx).toBeCloseTo(141, -1);
    expect(boxes[0]!.w).toBeGreaterThan(200);
    expect((boxes[1]!.angle * 180) / Math.PI).toBeCloseTo(10, 0);
    expect(findBoxes(new Float32Array(w * h), w, h, 1, 1)).toEqual([]);
  });

  it('cuts a line at the image border without reading outside it', () => {
    const image = { data: new Uint8Array(30 * 30 * 3).fill(255), width: 30, height: 30 };
    const cut = cutLine(image, { cx: 0, cy: 29, w: 60, h: 20, angle: 0.3 });
    expect(cut.width).toBe(320);
    expect(cut.data.every((n) => n >= -1 && n <= 1.0001)).toBe(true);
  });

  it('turns the reader’s steps into words with a confidence', () => {
    const characters = ['a', 'b', '：'];
    // classes: blank, a, b, ：, space
    const steps = [1, 1, 0, 1, 2, 4, 2, 3];
    const probabilities = new Float32Array(steps.length * 5).fill(0.01);
    steps.forEach((c, i) => (probabilities[i * 5 + c] = i === 6 ? 0.4 : 0.9));
    expect(decodeLine(probabilities, 5, characters)).toEqual([
      { text: 'aab', confidence: 90 },
      { text: 'b:', confidence: 40 },
    ]);
  });
});

describe('reading order', () => {
  const at = (line: string, x0: number, y: number, x1: number): OcrLine & { line: string } => ({
    line,
    x0,
    x1,
    y0: y,
    y1: y + 20,
    words: line.split(' ').length,
  });
  const text = (lines: (OcrLine & { line: string })[]) =>
    readingOrder(lines).map((r) => r.parts.map((p) => p.gap + p.line).join(''));

  it('reads columns one after the other, with titles in between', () => {
    const column = (name: string, x: number, y: number) =>
      [0, 1, 2, 3].map((i) => at(`${name} line of text ${i}`, x, y + i * 30, x + 300));
    const result = text([
      ...column('right', 400, 60),
      ...column('left', 20, 60),
      at('A title across the whole page', 20, 10, 700),
      at('Second part across the page', 20, 200, 700),
      ...column('lower right', 400, 240),
      ...column('lower left', 20, 240),
    ]);
    expect(result.map((l) => l.replace(/ line of text/, ''))).toEqual([
      'A title across the whole page',
      ...['left 0', 'left 1', 'left 2', 'left 3', 'right 0', 'right 1', 'right 2', 'right 3'],
      'Second part across the page',
      ...[0, 1, 2, 3].map((i) => `lower left ${i}`),
      ...[0, 1, 2, 3].map((i) => `lower right ${i}`),
    ]);
  });

  it('keeps the cells of a table row together', () => {
    expect(
      text([
        at('controls the cell', 400, 12, 650),
        at('Nucleus', 20, 10, 130),
        at('makes proteins', 400, 52, 600),
        at('Ribosome', 20, 50, 150),
      ]),
    ).toEqual(['Nucleus\tcontrols the cell', 'Ribosome\tmakes proteins']);
  });
});

describe('PaddleOCR in its own process', { timeout: 60_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reads straight and tilted pages with one process, and ends it', async () => {
    const session = new PaddleSession();
    try {
      for (const tilt of [0, 4]) {
        const { text, words } = await session.read(await picture(NOTES, tilt));
        expect(text.split('\n')).toEqual(NOTES);
        expect(Math.min(...words.map((w) => w.confidence))).toBeGreaterThan(60);
      }
      await expect(session.read(Buffer.from('no image'))).rejects.toThrow();
      // Still usable after an image it can't open.
      expect((await session.read(await picture(['Atom']))).text).toBe('Atom');
    } finally {
      await session.close();
    }
  });

  it('stops in the middle of a page', async () => {
    const session = new PaddleSession();
    const controller = new AbortController();
    const pending = session.read(await picture(NOTES), { signal: controller.signal });
    controller.abort(new Error('left'));
    await expect(pending).rejects.toThrow('left');
    await session.close();
  });

  it('switches to the spare engine for the rest of the upload', async () => {
    const warn = vi.fn();
    const main = { read: vi.fn().mockRejectedValue(new Error('boom')), close: vi.fn() };
    const spare = {
      read: vi.fn().mockResolvedValue({ text: 'ok', words: [] }),
      close: vi.fn(),
    };
    const session = new OcrSession({ warn }, main, spare);
    await session.read(Buffer.from('1'));
    await session.read(Buffer.from('2'));
    expect(main.read).toHaveBeenCalledTimes(1);
    expect(spare.read).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('reads a scanned PDF', async () => {
    const pdf = await PDFDocument.create();
    const scan = await pdf.embedJpg(await picture(NOTES));
    for (let i = 0; i < 2; i++)
      pdf.addPage([500, 350]).drawImage(scan, { width: 500, height: 350 });
    pdf.addPage([500, 350]);
    const input = {
      files: [
        {
          kind: 'pdf',
          mimeType: 'application/pdf',
          data: Buffer.from(await pdf.save()),
          sourceName: 'scan.pdf',
          firstPage: 1,
          pageCount: 3,
        },
      ],
      pages: [],
    } as unknown as ExtractionInput;
    const raw = (await new LocalReader().extract(input)) as {
      pages: { extractedText: string }[];
      definitions: { term: string }[];
      warnings: { code: string; pageNumber: number | null }[];
    };
    expect(raw.pages.map((p) => p.extractedText)).toEqual([NOTES.join('\n'), NOTES.join('\n'), '']);
    expect(raw.definitions.map((d) => d.term)).toEqual(['Cell', 'Nucleus', 'Tubig']);
    expect(raw.warnings).toContainEqual(
      expect.objectContaining({ code: 'unreadable_page', pageNumber: 3 }),
    );
  });
});
