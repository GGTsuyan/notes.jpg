import { PDFDocument } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import {
  LOST_NOTICE,
  countLostCharacters,
  loadPdfFonts,
  pdfSafeText,
  renderPdf,
} from '../src/exports/pdf.js';
import {
  PdfSplitError,
  formatPdfTail,
  formatXrefTable,
  relocatePdf,
  splitPdf,
} from '../src/exports/pdf-split.js';
import { buildPackageEntries } from '../src/exports/package.js';
import { prepareZip } from '../src/exports/zip.js';
import { readZip } from './zip-reader.js';
import { FILIPINO, international, large, sample } from './export-helpers.js';

GlobalWorkerOptions.workerSrc = new URL(
  '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;

/** pdf.js text of every page (items joined; lines separated by \n). */
async function pdfText(buf: Buffer): Promise<{ pages: number; text: string }> {
  const task = getDocument({ data: new Uint8Array(buf) });
  const doc = await task.promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
    }
    text += '\n';
  }
  const pages = doc.numPages;
  await task.destroy();
  return { pages, text };
}

const flat = (s: string) => s.replace(/\s+/g, ' ');

function assertClassicXref(buf: Buffer): void {
  const s = buf.toString('latin1');
  expect(s.startsWith('%PDF-1.7')).toBe(true);
  expect(s).not.toContain('/ObjStm');
  expect(s).not.toMatch(/\/Type\s*\/XRef/);
  expect(s).toMatch(/\nxref\n0 \d+\n0000000000 65535 f \n/);
  expect(s).toMatch(/trailer\n<<[\s\S]*\/Root [\s\S]*>>\nstartxref\n\d+\n%%EOF\n?$/);
  const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
  expect(s.slice(startxref, startxref + 4)).toBe('xref');
}

describe('renderPdf', () => {
  it('writes a parseable A4 reviewer with a classic xref table', async () => {
    const data = sample();
    const pdf = await renderPdf(data);
    assertClassicXref(pdf);

    const lib = await PDFDocument.load(pdf);
    expect(lib.getPageCount()).toBeGreaterThan(1);
    const { width, height } = lib.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842]);
    expect(lib.getTitle()).toBe(data.title);
    expect(lib.getCreator()).toBe('notes.jpg');

    const { pages, text } = await pdfText(pdf);
    expect(pages).toBe(lib.getPageCount());
    const t = flat(text);
    expect(t).toContain(data.title);
    expect(t).toContain(data.definitions[0]!.term);
    expect(t).toContain(flat(data.definitions[0]!.definition));
    expect(t).toContain(data.flashcards[1]!.front.split(' ')[0]!);
    for (const heading of [
      'Topics',
      'Definitions',
      'Flashcards',
      'Mind map',
      'Quiz',
      'Answer key',
      'Original text',
    ]) {
      expect(t).toContain(heading);
    }
    expect(t).toContain(`1 / ${pages}`);
    expect(t).toContain(`${pages} / ${pages}`);
    expect(t).toContain('Check against your notes'); // the sample has a warning
    expect(t).not.toContain(LOST_NOTICE.slice(0, 30));
  });

  it('puts the answer key after every quiz question', async () => {
    const data = sample();
    const { text } = await pdfText(await renderPdf(data));
    const t = flat(text);
    const key = t.indexOf('Answer key');
    const lastQuestion = t.indexOf(flat(data.quiz.at(-1)!.question));
    expect(lastQuestion).toBeGreaterThan(0);
    expect(key).toBeGreaterThan(lastQuestion);
    const q = data.quiz[0]!;
    expect(t.slice(key)).toMatch(
      new RegExp(`Answer key ?1 ?${'ABCDEF'[q.answerIndex]} ?${q.choices[q.answerIndex]}`),
    );
  });

  it('embeds Schibsted Grotesk (and Inter where needed) so Filipino text survives, and degrades emoji / CJK without crashing', async () => {
    const data = international();
    const pdf = await renderPdf(data);
    assertClassicXref(pdf);
    expect(pdf.toString('latin1')).toMatch(/\/FontName \/[A-Z]{6}\+Schibsted/); // subset font
    expect(pdf.toString('latin1')).not.toMatch(/\+Inter/); // nothing here needs the fallback
    const mixed = await renderPdf({ ...data, title: 'Клетка ⇌ ₱500' });
    expect(mixed.toString('latin1')).toMatch(
      /\+Inter[\s\S]*\+NotoSansMath|\+NotoSansMath[\s\S]*\+Inter/,
    );
    expect(flat((await pdfText(mixed)).text)).toContain('Клетка ⇌ ₱500');
    const { text } = await pdfText(pdf);
    const t = flat(text);
    expect(t).toContain('Kasaysayan ng Pilipinas — Señora Ñ');
    expect(t).toContain('Ang Niño ay nasa Parañaque; Ñ, á é í ó ú — “siya’y” …');
    expect(t).toContain('Señorita');
    expect(t).toContain('??'); // 漢字 replaced
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(t).toContain(LOST_NOTICE.slice(0, 40));
    // The 402-char unbroken word is wrapped, not cut: all of it is still there.
    expect(text.replace(/\s/g, '')).toContain(`x${'a'.repeat(400)}y`);
  });

  it('handles a large document quickly and paginates it', async () => {
    const started = Date.now();
    const pdf = await renderPdf(large());
    const ms = Date.now() - started;
    const lib = await PDFDocument.load(pdf);
    expect(lib.getPageCount()).toBeGreaterThan(20);
    expect(ms).toBeLessThan(10_000);
    const { text } = await pdfText(pdf);
    expect(text).toContain('Question 300:');
    expect(flat(text)).toMatch(/200 ?B ?Two/); // answerIndex 199 % 6 = 1
  }, 30_000);

  it('repeats the Question/Answer header on every flashcard page and keeps rows whole', async () => {
    const pdf = await renderPdf(large());
    const task = getDocument({ data: new Uint8Array(pdf) });
    const doc = await task.promise;
    let cardPages = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const { items } = await (await doc.getPage(i)).getTextContent();
      const lines = items.flatMap((it) => ('str' in it && it.str.trim() ? [it] : []));
      const starts = (kind: string) =>
        lines.filter((l) => new RegExp(`^${kind} \\d+: `).test(l.str)).length;
      if (starts('Answer') === 0) continue;
      cardPages++;
      const head = lines.findIndex((l) => l.str === 'Question');
      expect(head, `page ${i}`).toBeGreaterThanOrEqual(0);
      expect(lines.slice(head).some((l) => l.str === 'Answer')).toBe(true);
      expect(starts('Question'), `page ${i}`).toBe(starts('Answer'));
      // Nothing is set below the bottom margin except the footer.
      for (const l of lines) expect(l.transform[5] > 60 || l.transform[5] < 45).toBe(true);
    }
    expect(cardPages).toBeGreaterThan(5);
    await task.destroy();
  }, 30_000);

  it('copes with the longest and the emptiest documents', async () => {
    const data = sample();
    const text = 'Mahabang salita ⇌ Клетка '.repeat(800);
    const tall = await renderPdf({
      ...data,
      title: 'W'.repeat(200),
      definitions: [{ id: 'd', term: text.slice(0, 300), definition: text }],
      flashcards: [{ id: 'f', front: text, back: text }],
    });
    const { text: all } = await pdfText(tall);
    expect(all.replace(/\s/g, '').split('Клетка').length).toBeGreaterThan(800 * 3);

    const empty = await renderPdf({
      ...data,
      topics: [],
      definitions: [],
      flashcards: [],
      quiz: [],
      warnings: [],
      pages: data.pages.map((p) => ({
        ...p,
        extractedText: '',
        unclearSegments: [],
        confidence: 'high',
      })),
      mindMap: { id: 'r', label: ' ', children: [] },
    });
    expect((await PDFDocument.load(empty)).getPageCount()).toBe(1);
  });

  it('is deterministic for the same data', async () => {
    const a = await renderPdf(sample());
    const b = await renderPdf(sample());
    expect(a.equals(b)).toBe(true);
  });

  it('can write uncompressed streams (for Phase 7 retries)', async () => {
    const pdf = await renderPdf(sample(), { compress: false });
    assertClassicXref(pdf);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
  });
});

describe('pdfSafeText', () => {
  const { has } = loadPdfFonts();

  it('keeps Filipino and typographic punctuation', () => {
    expect(pdfSafeText(FILIPINO, has)).toEqual({ text: FILIPINO, lost: 0 });
  });

  it('NFC-normalises combining accents', () => {
    expect(pdfSafeText('Niño', has).text).toBe('Niño');
  });

  it('drops emoji sequences, replaces other missing glyphs, strips controls', () => {
    expect(pdfSafeText('DNA 🧬 here', has).text).toBe('DNA here');
    expect(pdfSafeText('fam 👩\u200D👩\u200D👧 x', has).text).toBe('fam x');
    expect(pdfSafeText('flag 🇵🇭!', has).text).toBe('flag !');
    expect(pdfSafeText('漢字', has)).toEqual({ text: '??', lost: 2 });
    expect(pdfSafeText('a\u0007b\u200Bc', has).text).toBe('abc');
    expect(pdfSafeText('a\tb\u00A0c\r\nd\u2028e', has).text).toBe('a b c\nd e');
  });

  it('counts lost characters across the whole document', () => {
    expect(countLostCharacters(sample(), has)).toBe(0);
    expect(countLostCharacters(international(), has)).toBeGreaterThan(0);
  });
});

/** Hand-written PDF with a sparse xref (object 4 unused → two subsections). */
const STREAM = 'BT /F1 12 Tf 20 100 Td (Sparse xref) Tj ET';
function sparsePdf(): Buffer {
  const objs: Array<[number, string]> = [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [
      3,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 5 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>',
    ],
    [5, `<< /Length ${STREAM.length} >>\nstream\n${STREAM}\nendstream`],
  ];
  let s = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = new Map<number, number>();
  for (const [n, body] of objs) {
    offsets.set(n, Buffer.byteLength(s, 'latin1'));
    s += `${n} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(s, 'latin1');
  const e = (n: number) => `${String(offsets.get(n)).padStart(10, '0')} 00000 n \n`;
  s += `xref\n0 4\n0000000000 65535 f \n${e(1)}${e(2)}${e(3)}5 1\n${e(5)}`;
  s += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}

describe('splitPdf / relocatePdf (Phase 7 helper)', () => {
  it('splits the reviewer into header version, body, xref entries and trailer', async () => {
    const pdf = await renderPdf(sample());
    const split = splitPdf(pdf);
    expect(split.headerVersion).toBe('1.7');
    expect(split.bodyBlock.subarray(0, 12).toString('latin1')).toMatch(/^\d+ 0 obj/);
    expect(pdf.subarray(split.firstObjOffset, split.xrefOffset).equals(split.bodyBlock)).toBe(true);
    expect(split.xrefEntries[0]).toEqual({
      objectNumber: 0,
      offset: 0,
      generation: 65535,
      inUse: false,
    });
    expect(split.xrefEntries.filter((e) => e.inUse).length).toBe(split.xrefEntries.length - 1);
    expect(split.trailerDict).toMatch(/^<<[\s\S]*\/Root \d+ 0 R[\s\S]*>>$/);
    // Re-emitting with shift 0 reproduces the original table byte for byte.
    const s = pdf.toString('latin1');
    expect(s.slice(split.xrefOffset)).toContain(formatXrefTable(split.xrefEntries));
  });

  it('relocated reviewer (arbitrary prefix and gap) still opens in pdf.js and pdf-lib', async () => {
    const data = sample();
    const split = splitPdf(await renderPdf(data));
    const prefix = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x40]),
      Buffer.from('<!DOCTYPE html><!--\n'),
    ]);
    const gap = Buffer.from(`${'junk bytes that are not PDF\n'.repeat(500)}`);
    const moved = relocatePdf(split, prefix, gap);
    expect(moved.indexOf('%PDF-')).toBe(prefix.length);
    const { pages, text } = await pdfText(moved);
    expect(pages).toBeGreaterThan(1);
    expect(flat(text)).toContain(data.title);
    // pdf-lib needs the header at byte 0; strip the prefix (offsets are header-relative).
    const lib = await PDFDocument.load(moved.subarray(prefix.length));
    expect(lib.getPageCount()).toBe(pages);
    // The relocated file splits again to the same object block.
    const again = splitPdf(moved.subarray(prefix.length));
    expect(again.bodyBlock.equals(split.bodyBlock)).toBe(true);
  });

  it('HANDOFF recipe: PDF body + ZIP whose EOCD comment is the PDF tail opens as both', async () => {
    const data = sample();
    const split = splitPdf(await renderPdf(data));
    const head = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x30]),
      Buffer.from('<!DOCTYPE html><!--\n%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1'),
      Buffer.from('-->html layer<!--\n'),
    ]);
    const headerPos = head.indexOf('%PDF-');
    const pdfStart = head.length;
    const shift = pdfStart - headerPos - split.firstObjOffset;
    const entries = await buildPackageEntries(data);
    const zip = prepareZip(entries, { baseOffset: pdfStart + split.bodyBlock.length });
    const xrefPos = zip.commentOffset + 1 - headerPos;
    const tail = Buffer.from('\n' + formatPdfTail(split, shift, xrefPos), 'latin1');
    const file = Buffer.concat([head, split.bodyBlock, zip.finish(tail)]);

    const { pages, text } = await pdfText(file);
    expect(pages).toBeGreaterThan(1);
    expect(flat(text)).toContain(data.title);
    expect((await PDFDocument.load(file.subarray(headerPos))).getPageCount()).toBe(pages);
    const { entries: got, comment } = readZip(file);
    expect(comment.equals(tail)).toBe(true);
    expect(got.map((e) => e.name)).toEqual(entries.map((e) => e.name));
  });

  it('handles multiple xref subsections', async () => {
    const split = splitPdf(sparsePdf());
    expect(split.xrefEntries.map((e) => e.objectNumber)).toEqual([0, 1, 2, 3, 5]);
    expect(formatXrefTable(split.xrefEntries, 7)).toMatch(
      /^xref\n0 4\n0000000000 65535 f \n[\s\S]*\n5 1\n\d{10} 00000 n \n$/,
    );
    const moved = relocatePdf(split, Buffer.from('PREFIX-'), Buffer.from('gap'));
    const { pages, text } = await pdfText(moved);
    expect(pages).toBe(1);
    expect(text).toContain('Sparse xref');
    expect((await PDFDocument.load(moved.subarray(7))).getPageCount()).toBe(1);
  });

  it('accepts pdf-lib output without object streams', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const split = splitPdf(Buffer.from(await doc.save({ useObjectStreams: false })));
    expect(split.xrefEntries.length).toBeGreaterThan(2);
  });

  it('rejects PDFs whose offsets cannot be shifted', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const withStreams = Buffer.from(await doc.save({ useObjectStreams: true }));
    expect(() => splitPdf(withStreams)).toThrow(PdfSplitError);

    const base = sparsePdf();
    const s = base.toString('latin1');
    // incremental update: a second revision appended
    const updated = Buffer.from(
      `${s}1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 6 /Root 1 0 R /Prev 1 >>\nstartxref\n${s.length + 50}\n%%EOF\n`,
      'latin1',
    );
    expect(() => splitPdf(updated)).toThrow(PdfSplitError);
    expect(() => splitPdf(Buffer.from('hello'))).toThrow(/missing %PDF-/);
    expect(() => splitPdf(Buffer.from(s.replace('%%EOF', '')))).toThrow(PdfSplitError);
    const badOffset = s.replace(/startxref\n\d+/, 'startxref\n20');
    expect(() => splitPdf(Buffer.from(badOffset, 'latin1'))).toThrow(PdfSplitError);
  });
});

describe('memory of long reviewers (D107)', () => {
  it('joins the drawing commands of finished pages and empties a full word cache', async () => {
    const PDFDocument = (await import('pdfkit')).default;
    const { applyFastLayout, compactFinishedPages, loadPdfFonts } =
      await import('../src/exports/pdf.js');
    const doc = new PDFDocument({ bufferPages: true });
    doc.registerFont('regular', loadPdfFonts().buffers.regular);
    applyFastLayout(doc, ['regular']);
    compactFinishedPages(doc);
    // If a pdfkit update renames these internals this fails loudly (output would still be correct).
    const chunks = (page: unknown) => (page as { content: { buffer: unknown[] } }).content.buffer;
    const first = doc.page;
    doc.font('regular').text('one').text('two');
    expect(chunks(first).length).toBeGreaterThan(1);
    doc.addPage();
    expect(chunks(first)).toHaveLength(1);

    const font = (doc as unknown as { _font: { layoutCache: object } })._font;
    for (let i = 0; i < 3500; i++) doc.widthOfString(`w${i}`);
    expect(Object.keys(font.layoutCache).length).toBeLessThanOrEqual(3000);
    doc.end();
  });
});

describe('fast text layout (D78)', () => {
  it('turns off contextual alternates on every face, keeping pdfkit’s word cache', async () => {
    const PDFDocument = (await import('pdfkit')).default;
    const { applyFastLayout, loadPdfFonts, PDF_LAYOUT_FEATURES } =
      await import('../src/exports/pdf.js');
    const fonts = loadPdfFonts();
    const doc = new PDFDocument();
    const names = Object.keys(fonts.buffers) as Array<keyof typeof fonts.buffers>;
    expect(names).toHaveLength(7); // Schibsted and Inter in three faces each, and math
    for (const name of names) doc.registerFont(name, fonts.buffers[name]);
    // If a pdfkit update renames its internals this fails loudly (output would still be correct).
    expect(applyFastLayout(doc, names)).toBe(7);
    expect(applyFastLayout(doc, ['regular'])).toBe(0); // idempotent
    expect(PDF_LAYOUT_FEATURES).toEqual({ calt: false, rclt: false });
    doc.font('regular');
    // "->" stays two glyphs (calt would draw an arrow); text still lays out normally.
    const run = (
      doc as unknown as { _font: { layout(t: string): { glyphs: unknown[] } } }
    )._font.layout('a->b');
    expect(run.glyphs).toHaveLength(4);
    doc.end();
  });
});
