import { StudyDataSchema } from '@notes-jpg/shared';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { LocalReader } from '../src/ai/local/index.js';
import { gradeOcr } from '../src/ai/local/read.js';
import { buildLocalExtraction, findDefinition, LOCAL_NOTICE } from '../src/ai/local/study.js';
import { normalizeStudyData } from '../src/ai/normalize.js';
import type { ExtractionInput } from '../src/ai/provider.js';

const NOTES = `CELL BIOLOGY
- Cell: the basic unit of life
- Nucleus - controls the cell and holds the DNA
- Mitochondria are the powerhouse of the cell
- Ribosome = makes proteins for the cell
ENERGY
Ang photosynthesis ay proseso ng paggawa ng pagkain ng halaman.
Chlorophyll: the green pigment that captures sunlight`;

function page(text: string, n = 1) {
  return { pageNumber: n, text, confidence: 'high' as const, unclearSegments: [] };
}

function validate(raw: unknown, pages: number) {
  const data = normalizeStudyData(raw, {
    pages: Array.from({ length: pages }, (_, i) => ({ pageNumber: i + 1, sourceName: 'n.png' })),
    now: new Date('2026-12-16T00:00:00Z'),
  });
  expect(StudyDataSchema.safeParse(data).success).toBe(true);
  return data;
}

describe('findDefinition', () => {
  it('reads colon, dash, equals, "is/are" and Filipino "ay" shapes', () => {
    expect(findDefinition('- Cell: the basic unit of life')?.term).toBe('Cell');
    expect(findDefinition('Nucleus - controls the cell')?.definition).toBe('controls the cell');
    expect(findDefinition('Ribosome = makes proteins')?.term).toBe('Ribosome');
    expect(findDefinition('Mitochondria are the powerhouse of the cell')?.term).toBe(
      'Mitochondria',
    );
    expect(findDefinition('Ang photosynthesis ay proseso ng paggawa ng pagkain')?.term).toBe(
      'Photosynthesis',
    );
  });
  it('ignores ordinary sentences', () => {
    expect(findDefinition('It is a long way to the lab today')).toBeNull();
    expect(findDefinition('Hello')).toBeNull();
  });
});

describe('buildLocalExtraction', () => {
  it('builds topics, definitions, cards, a 4-choice quiz and one mind-map root that validate', () => {
    const raw = buildLocalExtraction({ pages: [page(NOTES)], fallbackTitle: 'n' });
    const data = validate(raw, 1);
    expect(data.topics.map((t) => t.title)).toEqual(['CELL BIOLOGY', 'ENERGY']);
    expect(data.definitions.length).toBeGreaterThanOrEqual(5);
    expect(data.flashcards.length).toBeGreaterThanOrEqual(5);
    expect(data.quiz.length).toBeGreaterThanOrEqual(4);
    for (const q of data.quiz) {
      expect(new Set(q.choices).size).toBe(4);
      expect(q.choices[q.answerIndex]).toBeTruthy();
    }
    expect(data.warnings.some((w) => w.message === LOCAL_NOTICE)).toBe(true);
    expect(data.language).toContain('fil');
  });

  it('only uses words from the notes (no outside facts)', () => {
    const raw = buildLocalExtraction({ pages: [page(NOTES)], fallbackTitle: 'n' }) as {
      flashcards: { back: string }[];
    };
    for (const c of raw.flashcards) expect(NOTES).toContain(c.back.replace(/…$/, ''));
  });

  it('gives empty material plus warnings when there is no text', () => {
    const raw = buildLocalExtraction({
      pages: [{ ...page(''), problem: 'blank_page' }],
      fallbackTitle: 'photo',
    });
    const data = validate(raw, 1);
    expect(data.topics).toEqual([]);
    expect(data.warnings.map((w) => w.code)).toContain('blank_page');
  });
});

describe('gradeOcr', () => {
  it('marks low-confidence words [unclear] and grades the page', () => {
    const g = gradeOcr({
      text: 'the nucleus holds xqzv',
      words: [
        { text: 'the', confidence: 95 },
        { text: 'nucleus', confidence: 90 },
        { text: 'holds', confidence: 88 },
        { text: 'xqzv', confidence: 20 },
      ],
    });
    expect(g.text).toBe('the nucleus holds [unclear]');
    expect(g.unclearSegments).toHaveLength(1);
    expect(g.confidence).toBe('medium');
  });
});

describe('LocalReader', () => {
  it('reads the text layer of a PDF', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([400, 300]);
    p.drawText('PHOTOSYNTHESIS', { x: 20, y: 250, size: 14, font });
    p.drawText('Chlorophyll: the green pigment in plants', { x: 20, y: 220, size: 10, font });
    const data = Buffer.from(await doc.save());
    const input = {
      files: [
        {
          sourceName: 'notes.pdf',
          kind: 'pdf',
          mimeType: 'application/pdf',
          data,
          pageCount: 1,
          firstPage: 1,
        },
      ],
      pages: [{ pageNumber: 1, sourceName: 'notes.pdf' }],
    } as unknown as ExtractionInput;
    const data2 = validate(await new LocalReader().extract(input), 1);
    expect(data2.pages[0]!.extractedText).toContain('Chlorophyll');
    expect(data2.definitions.map((d) => d.term)).toContain('Chlorophyll');
  });

  it('runs OCR on an image (real tesseract, typed text)', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="260"><rect width="100%" height="100%" fill="white"/><text x="30" y="90" font-family="Arial, Helvetica, sans-serif" font-size="56" fill="black">Nucleus: controls the cell</text><text x="30" y="190" font-family="Arial, Helvetica, sans-serif" font-size="56" fill="black">Mitochondria make energy</text></svg>`;
    const png = await sharp(Buffer.from(svg)).jpeg().toBuffer();
    const input = {
      files: [
        {
          sourceName: 'n.jpg',
          kind: 'image',
          mimeType: 'image/jpeg',
          data: png,
          pageCount: 1,
          firstPage: 1,
        },
      ],
      pages: [{ pageNumber: 1, sourceName: 'n.jpg' }],
    } as unknown as ExtractionInput;
    const data = validate(await new LocalReader().extract(input), 1);
    expect(data.pages[0]!.extractedText.toLowerCase()).toContain('nucleus');
    expect(data.pages[0]!.extractedText.toLowerCase()).toContain('mitochondria');
  }, 60_000);

  it('a failing OCR becomes an upstream AiProviderError', async () => {
    const reader = new LocalReader(async () => {
      throw new Error('boom');
    });
    const input = {
      files: [
        {
          sourceName: 'n.jpg',
          kind: 'image',
          mimeType: 'image/jpeg',
          data: Buffer.alloc(1),
          pageCount: 1,
          firstPage: 1,
        },
      ],
      pages: [],
    } as unknown as ExtractionInput;
    await expect(reader.extract(input)).rejects.toMatchObject({ kind: 'upstream' });
  });
});
