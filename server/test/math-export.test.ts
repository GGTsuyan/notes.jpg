import { readFileSync } from 'node:fs';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { isMathTree, parseStudyData, type StudyData } from '@notes-jpg/shared';
import { dropDegenerateRuns, normalizeStudyData } from '../src/ai/normalize.js';
import { SYSTEM_INSTRUCTION } from '../src/ai/request.js';
import { flashcardsCsv } from '../src/exports/csv.js';
import { renderDocx } from '../src/exports/docx.js';
import { HTML_MATH_ID, renderStudyHtml } from '../src/exports/html.js';
import { buildMathIndex, mathKey, mathPieces, texToMathTree } from '../src/exports/math.js';
import { fontRuns, loadPdfFonts, mathBlocks, renderPdf } from '../src/exports/pdf.js';
import { assertWellFormedXml, readZip, sample } from './export-helpers.js';
import { aiAnswer } from './helpers.js';

GlobalWorkerOptions.workerSrc = new URL(
  '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;

const ENGINEERING = new URL('../../docs/samples/engineering-notes.json', import.meta.url);

function engineering(): StudyData {
  const parsed = parseStudyData(JSON.parse(readFileSync(ENGINEERING, 'utf8')));
  if (!parsed.success) throw new Error('docs/samples/engineering-notes.json is not valid StudyData');
  return parsed.data;
}

async function pdfText(buf: Buffer): Promise<string> {
  const task = getDocument({ data: new Uint8Array(buf) });
  const doc = await task.promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items) if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
    text += '\n';
  }
  await task.destroy();
  return text;
}

function mathBlock(html: string): { v: number; s: Record<string, unknown[]> } {
  const m = new RegExp(`id="${HTML_MATH_ID}">([\\s\\S]*?)</script>`).exec(html);
  if (!m) throw new Error('no math block');
  return JSON.parse(m[1]!);
}

describe('reader prompt (D94)', () => {
  it('asks for LaTeX, one step per line, and transcription without solving', () => {
    expect(SYSTEM_INSTRUCTION).toContain('$$');
    expect(SYSTEM_INSTRUCTION).toMatch(/\\frac\{a\}\{b\}/);
    expect(SYSTEM_INSTRUCTION).toMatch(/EACH step of the solution on its own line/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Transcribe, never solve/);
    expect(SYSTEM_INSTRUCTION).toMatch(/wrong step or wrong answer in the notes stays exactly as written/);
    expect(SYSTEM_INSTRUCTION).toMatch(/\\\$5/); // money is escaped
    // Existing rules are still there.
    expect(SYSTEM_INSTRUCTION).toMatch(/\[unclear\]/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Taglish/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Use ONLY facts that appear in the notes/);
  });
});

describe('normalizer and math', () => {
  const pages = [{ pageNumber: 1, sourceName: 'p.jpg' }];

  it('keeps LaTeX intact and repairs backslashes eaten by JSON escapes', () => {
    const raw = aiAnswer(1);
    raw.pages[0]!.extractedText = 'Given: $m = 12\\ \\mathrm{kg}$\n$$a = \frac{F}{m}$$\n$\theta = 30^{\\circ}$';
    raw.flashcards[0]!.back = '$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$';
    raw.topics[0]!.summary = 'Moles:\n$$n = \\frac{m}{M}$|\nDone.';
    const data = normalizeStudyData(raw, { pages, now: new Date('2026-12-17T00:00:00Z') });
    expect(data.pages[0]!.extractedText).toBe(
      'Given: $m = 12\\ \\mathrm{kg}$\n$$a = \\frac{F}{m}$$\n$\\theta = 30^{\\circ}$',
    );
    expect(data.flashcards[0]!.back).toBe('$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$');
    expect(data.topics[0]!.summary).toBe('Moles:\n$$n = \\frac{m}{M}$$\nDone.');
  });

  it('replaces a reader loop of consecutive code points with [unclear]', () => {
    const loop = Array.from({ length: 300 }, (_, i) => String.fromCodePoint(0x300 + i)).join('');
    expect(dropDegenerateRuns(`Given: m = 12 kg, ${loop}θ = 30°`)).toBe('Given: m = 12 kg, [unclear] θ = 30°');
    // Real text, even the alphabet, is kept.
    const alphabet = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 αβγδεζηθ';
    expect(dropDegenerateRuns(alphabet)).toBe(alphabet);
    expect(dropDegenerateRuns('Ang Niño ay nasa Parañaque')).toBe('Ang Niño ay nasa Parañaque');
  });
});

describe('HTML study guide math (D94)', () => {
  it('pre-renders every math string as allowlisted MathML data', () => {
    const data = engineering();
    const html = renderStudyHtml(data);
    const block = mathBlock(html);
    expect(block.v).toBe(1);
    const back = data.flashcards[1]!.back; // the quadratic formula
    const pieces = block.s[mathKey(back)]!;
    expect(pieces).toHaveLength(1);
    const [display, tree] = pieces[0] as [number, unknown];
    expect(display).toBe(1);
    expect(isMathTree(tree)).toBe(true);
    expect(JSON.stringify(tree)).toContain('"mfrac"');
    expect(JSON.stringify(tree)).toContain('"msqrt"');
    // Chemistry, matrices, integrals, sums.
    const text = JSON.stringify(block);
    for (const tag of ['"mtable"', '"msubsup"', '"munderover"', '⇌']) expect(text).toContain(tag);
    // Never any style, class, href or script.
    expect(text).not.toMatch(/"(style|class|href|onclick)"/);
    // Strings without math are not listed; money stays text.
    expect(block.s[mathKey(data.definitions[1]!.definition)]).toBeUndefined();
    const page1 = block.s[mathKey(data.pages[0]!.extractedText)]!;
    expect(page1[page1.length - 1]).toMatch(/Price of the kit: \$5 \(₱280\), not math\.$/);
  });

  it('stays free of network references and closes no elements early', () => {
    const html = renderStudyHtml(engineering());
    expect(html).not.toMatch(/https?:\/\//i);
    const block = /id="notesjpg-math">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(block).not.toMatch(/[<>]/);
    expect(html).toContain('<math id="notesjpg-math-ns" aria-hidden="true"></math>');
  });

  it('has an empty index for notes without math', () => {
    expect(buildMathIndex(sample())).toEqual({ v: 1, s: {} });
    expect(mathBlock(renderStudyHtml(sample()))).toEqual({ v: 1, s: {} });
  });

  it('keeps malformed LaTeX as its raw text', () => {
    expect(texToMathTree('\\frac{1}{', false)).toBeNull();
    expect(mathPieces('Broken $\\frac{1}{$ here and $x^2$')).toEqual([
      'Broken $\\frac{1}{$ here and ',
      [0, expect.arrayContaining(['math'])],
    ]);
    expect(mathPieces('No math, just ₱500 and $5')).toBeNull();
    expect(mathPieces('Escaped \\$5 only')).toEqual(['Escaped $5 only']);
  });

  it('computes the same key as the study guide app', () => {
    // app.js uses the identical FNV-1a over UTF-16 code units + length in base 36.
    const app = readFileSync(new URL('../src/exports/html-template/app.js', import.meta.url), 'utf8');
    expect(app).toContain("return h.toString(36) + '.' + text.length.toString(36);");
    expect(mathKey('')).toBe(`${(0x811c9dc5).toString(36)}.0`);
    expect(mathKey('$x$')).not.toBe(mathKey('$y$'));
  });
});

describe('PDF reviewer math (D94)', () => {
  it('writes math as readable Unicode, display equations on their own lines', async () => {
    const text = await pdfText(await renderPdf(engineering()));
    for (const expected of [
      'a = g(sin θ − μₖ cos θ)',
      '9.81 m/s²',
      'H₂SO₄ → 2H⁺ + SO₄²⁻',
      'N₂ + 3H₂ ⇌ 2NH₃',
      '∫₀² 3x² dx = [x³]₀² = 8',
      '√(b² − 4ac)',
      'Price of the kit: $5 (₱280), not math.',
      'Ang derivative ay slope ng tangent line.',
    ]) {
      expect(text.replace(/\s+/g, ' ')).toContain(expected);
    }
    expect(text).not.toMatch(/\\frac|\\mathrm|\$\$|\?\?/);
  });

  it('picks one face per word: Schibsted, else Inter, and the math face for symbols', () => {
    const fonts = loadPdfFonts();
    const { site, inter, has } = fonts;
    expect(inter('⇌'.codePointAt(0)!)).toBe(false);
    expect(has('⇌'.codePointAt(0)!)).toBe(true);
    expect(fontRuns('N₂ + 3H₂ ⇌ 2NH₃', 'regular', fonts)).toEqual([
      { font: 'inter-regular', text: 'N₂ ' },
      { font: 'regular', text: '+ ' },
      { font: 'inter-regular', text: '3H₂ ' },
      { font: 'math', text: '⇌' },
      { font: 'regular', text: ' ' },
      { font: 'inter-regular', text: '2NH₃' },
    ]);
    // A symbol on its own still gets the math face (it used to be an empty box).
    expect(fontRuns('⇌', 'regular', fonts)).toEqual([{ font: 'math', text: '⇌' }]);
    // Filipino, arrows and fractions are in Schibsted; Cyrillic, Vietnamese and ₱ are not.
    for (const ch of 'ñÑ→½é—’') expect(site(ch.codePointAt(0)!), ch).toBe(true);
    for (const ch of 'Жơ₱₂') expect([site(ch.codePointAt(0)!), inter(ch.codePointAt(0)!)], ch).toEqual([false, true]);
    expect(fontRuns('Ang Niño → Parañaque ½', 'italic', fonts)).toEqual([
      { font: 'italic', text: 'Ang Niño → Parañaque ½' },
    ]);
    // A word is never split between two text faces.
    expect(fontRuns('Ang phương Клетка ₱500', 'semibold', fonts)).toEqual([
      { font: 'semibold', text: 'Ang ' },
      { font: 'inter-semibold', text: 'phương Клетка ₱500' },
    ]);
  });

  it('splits a paragraph into prose and display blocks', () => {
    expect(mathBlocks('Solution:\n$$a = \\frac{F}{m}$$\nAnswer: $a = 2$')).toEqual([
      { display: false, text: 'Solution:' },
      { display: true, text: 'a = F/m' },
      { display: false, text: 'Answer: a = 2' },
    ]);
    expect(mathBlocks('No math ₱5')).toEqual([{ display: false, text: 'No math ₱5' }]);
  });
});

describe('Word math (D94)', () => {
  it('writes native, well-formed equations', async () => {
    const { entries } = readZip(await renderDocx(engineering()));
    const xml = entries.find((e) => e.name === 'word/document.xml')!.data.toString('utf8');
    assertWellFormedXml(xml, 'document.xml');
    for (const tag of ['<m:oMath>', '<m:f>', '<m:rad>', '<m:nary>', '<m:sSup>', '<m:acc>', '<m:m>', '<m:func>', '<m:limLow>']) {
      expect(xml, tag).toContain(tag);
    }
    expect(xml).not.toMatch(/\\frac|\\mathrm|\$\$/);
    expect(xml).toContain('Price of the kit: $5 (₱280), not math.');
  });

  it('has no equations for notes without math', async () => {
    const { entries } = readZip(await renderDocx(sample()));
    const xml = entries.find((e) => e.name === 'word/document.xml')!.data.toString('utf8');
    expect(xml).not.toContain('<m:oMath');
  });
});

describe('CSV math (D94)', () => {
  it('writes math as readable Unicode', () => {
    const csv = flashcardsCsv(engineering());
    expect(csv).toContain('a = g(sin θ − μₖ cos θ)');
    expect(csv).toContain('H₂SO₄ → 2H⁺ + SO₄²⁻');
    expect(csv).not.toContain('\\frac');
  });
});
