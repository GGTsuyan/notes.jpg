import { describe, expect, it } from 'vitest';
import { LocalReader } from '../src/ai/local/index.js';
import { gradeOcr, tesseractOcr, type OcrFn } from '../src/ai/local/read.js';
import { buildLocalExtraction, findDefinition, joinWrapped } from '../src/ai/local/study.js';
import type { ExtractionInput } from '../src/ai/provider.js';

interface Raw {
  title: string;
  pages: { extractedText: string }[];
  warnings: { code: string; message: string; pageNumber: number | null }[];
  topics: { title: string; keyPoints: string[] }[];
  definitions: { term: string; definition: string }[];
  flashcards: unknown[];
}
const study = (text: string) =>
  buildLocalExtraction({
    pages: [{ pageNumber: 1, text, confidence: 'high', unclearSegments: [] }],
    fallbackTitle: 'file',
    notice: null,
  }) as Raw;
const upload = (count: number) =>
  ({
    files: Array.from({ length: count }, (_, i) => ({
      kind: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from([i]),
      sourceName: `p${i + 1}.jpg`,
      firstPage: i + 1,
      pageCount: 1,
    })),
    pages: [],
  }) as unknown as ExtractionInput;
const answer = (text: string) => ({
  text,
  words: text.split(' ').map((t) => ({ text: t, confidence: 95 })),
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('study rules', () => {
  it('keeps a definition that wraps over several lines whole', () => {
    const s = study(
      'Glossary\nAbiotic factor: a non-living part of an\necosystem such as light, water or\ntemperature.\nBiome: a large region with a typical\nclimate and living things.',
    );
    expect(s.definitions).toMatchObject([
      {
        term: 'Abiotic factor',
        definition: 'a non-living part of an ecosystem such as light, water or temperature',
      },
      { term: 'Biome', definition: 'a large region with a typical climate and living things' },
    ]);
  });

  it('does not join separate notes', () => {
    const lower = ['cell = basic unit of life', 'membrane → controls entry', 'nucleus holds DNA'];
    expect(joinWrapped(lower)).toEqual(lower);
    const short = ['Nucleus holds DNA', 'mitochondria make energy'];
    expect(joinWrapped(short)).toEqual(short);
    const defs = ['Osmosis: water moving across a wall', 'diffusion: particles spreading out'];
    expect(joinWrapped(defs)).toEqual(defs);
  });

  it('takes an arrow, and the line below it, for an explanation', () => {
    const s = study('Percussion →\nTap to hear the sound\nPalpation → feel the skin');
    expect(s.definitions).toMatchObject([
      { term: 'Percussion', definition: 'Tap to hear the sound' },
      { term: 'Palpation', definition: 'feel the skin' },
    ]);
  });

  it('makes no definitions from formulas, instructions, questions or drawing labels', () => {
    const lines = [
      'Fmax = 2387.6 N',
      'made of brass (E = 105 GPa) and light',
      'Check pupils are equal and round',
      'Who is the first president of the club',
      'Skin\tepidermis',
    ];
    expect(study(lines.join('\n')).definitions).toEqual([]);
  });

  it('reads the rows of a table as definitions', () => {
    const s = study('Nucleus\tcontrols the cell\nRibosome\tmakes proteins\nVacuole\tstores water');
    expect(s.definitions.map((d) => d.term)).toEqual(['Nucleus', 'Ribosome', 'Vacuole']);
    expect(s.pages[0]!.extractedText).not.toContain('\t');
  });

  it('joins a word split at the end of a line', () => {
    expect(joinWrapped(['Plants make food by photosyn-', 'thesis in the leaves'])).toEqual([
      'Plants make food by photosynthesis in the leaves',
    ]);
  });

  it('takes short and capitalized definitions for what they are, not for headings', () => {
    const s = study(
      'CELLS\nNucleus: Control Center\nDNA: GENETIC CODE\nMitosis: division\nChapter 2: Plant Life\nLeaf - Makes Food',
    );
    expect(s.title).toBe('CELLS');
    expect(s.definitions.map((d) => d.term)).toEqual(['Nucleus', 'DNA', 'Mitosis', 'Leaf']);
    expect(s.topics.map((t) => t.title)).toEqual(['CELLS', 'Chapter 2: Plant Life']);
  });

  it('never returns an empty study set when there is text', () => {
    const s = study('Blue Whale\nSperm Whale\nKiller Whale');
    expect(s.topics[0]!.keyPoints).toEqual(['Blue Whale', 'Sperm Whale', 'Killer Whale']);
    expect(s.flashcards.length).toBeGreaterThan(0);
  });

  it('leaves out the name and date on the paper, times and remarks', () => {
    const s = study('Name: Juan Dela Cruz\nDate: June 5, 2026\nMitosis: the division of a cell');
    expect(s.title).toBe('file');
    expect(JSON.stringify([s.topics, s.definitions, s.flashcards])).not.toContain('Juan');
    expect(s.pages[0]!.extractedText).toContain('Name: Juan Dela Cruz');
    for (const line of [
      'Class starts at 10:30 am in the lab',
      'Remember: plant cells are square',
      'Read https://example.com for more',
      'Total = 25',
    ]) {
      expect(findDefinition(line), line).toBeNull();
    }
  });
});

it('marks the unclear word itself, not the same letters inside an earlier word', () => {
  const words = ['This', 'cat', 'is', 'a', 'pet'].map((text) => ({
    text,
    confidence: text === 'is' ? 20 : 95,
  }));
  expect(gradeOcr({ text: 'This cat is a pet', words }).text).toBe('This cat [unclear] a pet');
});

it('shows doubtful words of the main engine, and asks to check the page', () => {
  const text = 'Keep the patient in a comfortable roqm';
  const words = text.split(' ').map((word) => ({
    text: word,
    confidence: word === 'comfortable' ? 46 : word === 'roqm' ? 20 : 95,
  }));
  expect(gradeOcr({ text, words, unclearBelow: 35 })).toMatchObject({
    text: 'Keep the patient in a comfortable [unclear]',
    confidence: 'medium',
  });
});

describe('LocalReader under trouble', () => {
  it('an image the engine can’t open is an ordinary error, not a crash', async () => {
    // Vitest fails the run on an uncaught exception, which is what this used to cause.
    await expect(tesseractOcr(Buffer.from('not an image'))).rejects.toBeDefined();
    await wait(50);
  }, 30_000);

  it('keeps the other pages when one can’t be read', async () => {
    const ocr: OcrFn = async (image) => {
      if (image[0] === 1) throw new Error('broken');
      return answer('Atom: a tiny unit of matter');
    };
    const raw = (await new LocalReader(ocr).extract(upload(3))) as Raw;
    expect(raw.pages.map((p) => p.extractedText !== '')).toEqual([true, false, true]);
    expect(raw.warnings).toContainEqual({
      code: 'unreadable_page',
      message: 'This page couldn’t be read, so it was skipped.',
      pageNumber: 2,
    });
  });

  it('returns the pages read in time, and says which were not', async () => {
    const ocr: OcrFn = (image, { signal } = {}) =>
      image[0] === 0
        ? Promise.resolve(answer('Atom: a tiny unit of matter'))
        : new Promise((_, reject) =>
            signal!.addEventListener('abort', () => reject(signal!.reason as Error)),
          );
    const raw = (await new LocalReader(ocr, 60).extract(upload(3))) as Raw;
    expect(raw.pages[0]!.extractedText).toContain('Atom');
    const late = raw.warnings.filter((w) => w.message.includes('enough time'));
    expect(late.map((w) => w.pageNumber)).toEqual([2, 3]);
  });

  it('no page in time is a timeout, and leaving stops it', async () => {
    const never: OcrFn = (_image, { signal } = {}) =>
      new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(signal!.reason as Error)),
      );
    await expect(new LocalReader(never, 40).extract(upload(2))).rejects.toMatchObject({
      kind: 'timeout',
    });
    const controller = new AbortController();
    const pending = new LocalReader(never).extract(upload(1), { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('skips the second read when later pages would not fit in the time', async () => {
    const allowed: boolean[] = [];
    const ocr: OcrFn = async (_image, { maySecondRead } = {}) => {
      allowed.push(maySecondRead!(30_000));
      return answer('Atom: a tiny unit of matter');
    };
    await new LocalReader(ocr, 100_000).extract(upload(4));
    expect(allowed).toEqual([false, true, true, true]);
  });

  it('reads one upload’s photos at a time; one that leaves the queue does not block it', async () => {
    let running = 0;
    let most = 0;
    const ocr: OcrFn = async () => {
      most = Math.max(most, (running += 1));
      await wait(20);
      running -= 1;
      return answer('Atom: a tiny unit of matter');
    };
    const controller = new AbortController();
    const first = new LocalReader(ocr).extract(upload(2));
    const left = new LocalReader(ocr).extract(upload(1), { signal: controller.signal });
    const third = new LocalReader(ocr).extract(upload(1));
    controller.abort();
    await expect(left).rejects.toMatchObject({ kind: 'aborted' });
    await Promise.all([first, third]);
    expect(most).toBe(1);
  });
});
