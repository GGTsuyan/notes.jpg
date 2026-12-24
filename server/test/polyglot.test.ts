import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { StudyData } from '@notes-jpg/shared';
import {
  cleanZipBody,
  cleanZlibStream,
  findCommentTerminator,
  fixedHuffmanDeflateRaw,
} from '../src/exports/comment-safe.js';
import {
  COVER_HEIGHT,
  COVER_WIDTH,
  coverContent,
  coverSvg,
  renderCoverJpeg,
} from '../src/exports/cover.js';
import { renderPolyglotHtmlLayer } from '../src/exports/html.js';
import { buildPackageEntries, PACKAGE_FILES, type OriginalFile } from '../src/exports/package.js';
import { splitPdf, type SplitPdf } from '../src/exports/pdf-split.js';
import { renderPdf } from '../src/exports/pdf.js';
import {
  assembleNotesJpg,
  buildNotesJpg,
  extractEmbeddedStudyData,
  jpegEnd,
  NotesJpgVerifyError,
  PolyglotError,
  scrubPdfBody,
  verifyNotesJpg,
} from '../src/exports/polyglot.js';
import { readZip } from '../src/exports/zip-read.js';
import { FILIPINO, international, maxed, sample } from './export-helpers.js';

GlobalWorkerOptions.workerSrc = new URL(
  '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;

async function pdfJs(buf: Buffer) {
  const task = getDocument({ data: new Uint8Array(buf) });
  const doc = await task.promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items) if ('str' in item) text += `${item.str} `;
  }
  const meta = await doc.getMetadata();
  const pages = doc.numPages;
  await task.destroy();
  return { pages, text: text.replace(/\s+/g, ' '), title: (meta.info as { Title?: string }).Title };
}

/** Deterministic pseudo-random bytes (xorshift32). */
function prng(n: number, seed = 1): Buffer {
  const out = Buffer.alloc(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

/** Random bytes with `-->` and `--!>` sprinkled in (incompressible → zlib stores them raw). */
function poisoned(n: number, seed = 7): Buffer {
  const b = prng(n, seed);
  for (let i = 100; i + 4 < n; i += 997) b.write(i % 2 ? '-->' : '--!>', i, 'latin1');
  return b;
}

const hostile = (): StudyData => {
  const d = sample();
  return {
    ...d,
    title: 'Arrows --> and --!> everywhere <!-- -->',
    subject: 'Subject --> <!-->',
    topics: d.topics.map((t) => ({ ...t, title: `${t.title} -->`, summary: '--> --!> <!--' })),
    flashcards: d.flashcards.map((c) => ({ ...c, front: `${c.front} -->` })),
  };
};

describe('cover', () => {
  it('renders a 1200×1500 JPEG deterministically from glyph outlines (no <text>)', async () => {
    const data = sample();
    const svg = coverSvg(data);
    expect(svg).not.toContain('<text');
    expect(svg).not.toMatch(/font-family/);
    const a = await renderCoverJpeg(data);
    const b = await renderCoverJpeg(data);
    expect(a.equals(b)).toBe(true);
    const meta = await sharp(a).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', COVER_WIDTH, COVER_HEIGHT]);
    const c = coverContent(data);
    expect(c.title).toEqual([data.title]);
    expect(c.subject).toBe(data.subject);
    expect(c.topics).toEqual(data.topics.slice(0, 5).map((t) => t.title));
    expect(c.terms.map((t) => t.term.join(' '))).toEqual(
      data.definitions.slice(0, 5).map((d) => d.term),
    );
    expect(c.terms[0]!.meaning.join(' ')).toBe(data.definitions[0]!.definition);
    expect(c.points).toEqual([]);
    expect(c.footer).toBe('Rename to .html · .pdf · .zip');
    expect(c.counts).toBe('4 topics · 10 flashcards · 6 questions');
  });

  it('wraps and truncates long titles, keeps Filipino, replaces missing glyphs', () => {
    const data = international();
    const long = {
      ...data,
      title: `${'Kasaysayan ng Pilipinas at ang Parañaque '.repeat(6)}end`,
      topics: Array.from({ length: 9 }, (_, i) => ({
        id: `t${i}`,
        title: `Paksa ${i + 1}: ${'Señorita '.repeat(i * 3)}`,
        summary: 's',
        keyPoints: [],
      })),
    };
    const c = coverContent(long);
    expect(c.title).toHaveLength(3);
    expect(c.title[2]!.endsWith('…')).toBe(true);
    expect(c.title.join(' ')).toContain('Parañaque');
    expect(c.topics).toHaveLength(5);
    expect(c.moreTopics).toBe(4);
    expect(c.topics.some((t) => t.endsWith('…'))).toBe(true);
    // Emoji dropped, CJK → "?" (no face has the glyphs), Ñ kept.
    expect(coverContent(data).title.join(' ')).toBe('Kasaysayan ng Pilipinas — Señora Ñ');
    expect(coverContent(data).subject).toBe('Araling Panlipunan · ??');
    // A title with no drawable letters gets a neutral label instead of "???".
    expect(coverContent({ ...data, title: '漢字漢字 🧬' }).title).toEqual(['Study notes']);
    // An unbreakable word is broken by character.
    expect(coverContent({ ...data, title: 'x'.repeat(200) }).title.length).toBe(3);
  });
});

describe('study sheet content (D106)', () => {
  const base = sample();
  const words = (n: number) => 'kahulugan ng salita '.repeat(n).trim();

  it('writes math readably and cuts a long meaning after two lines', () => {
    const c = coverContent({
      ...base,
      definitions: [
        { id: 'a', term: 'Moles $n$', definition: '$n = \\frac{m}{M}$ of H₂SO₄ 🧪' },
        { id: 'b', term: 'Long', definition: words(40) },
        { id: 'c', term: '漢字', definition: 'nothing readable in the term' },
      ],
    });
    expect(c.terms).toHaveLength(2);
    expect(c.terms[0]).toEqual({ term: ['Moles n'], meaning: ['n = m/M of H₂SO₄'] });
    expect(c.terms[1]!.meaning).toHaveLength(2);
    expect(c.terms[1]!.meaning[1]!.endsWith('…')).toBe(true);
  });

  it('falls back to key points, more terms, or a clean title', () => {
    const noTerms = coverContent({ ...base, definitions: [] });
    expect(noTerms.terms).toEqual([]);
    expect(noTerms.points[0]!.join(' ')).toBe(base.topics[0]!.keyPoints[0]);
    expect(noTerms.points.length).toBeGreaterThan(4);

    const noTopics = coverContent({ ...base, topics: [] });
    expect(noTopics.topics).toEqual([]);
    expect(noTopics.terms).toHaveLength(base.definitions.length);

    const bare = coverContent({ ...base, topics: [], definitions: [] });
    expect([bare.topics, bare.terms, bare.points]).toEqual([[], [], []]);
    expect(bare.title).toEqual([base.title]);
  });

  it('never runs into the footer or past the right edge', () => {
    const topic = (i: number) => ({
      id: `t${i}`,
      title: words(1 + (i % 9)),
      summary: '',
      keyPoints: [words(30)],
    });
    const term = (i: number) => ({
      id: `d${i}`,
      term: words(4),
      definition: words(1 + (i % 2) * 20),
    });
    for (const title of ['A', words(3), 'W'.repeat(200)])
      for (const topics of [0, 1, 5, 50])
        for (const terms of [0, 1, 5, 40]) {
          const svg = coverSvg({
            ...base,
            title,
            subject: words(20),
            topics: Array.from({ length: topics }, (_, i) => topic(i)),
            definitions: Array.from({ length: terms }, (_, i) => term(i)),
          });
          const label = `${title.slice(0, 5)} ${topics} ${terms}`;
          const at = [...svg.matchAll(/translate\(([\d.-]+) ([\d.-]+)\)/g)];
          const ys = at.map((m) => Number(m[2]));
          // Baselines end above the footer rule (1374); the footer itself sits on 1430.
          expect(Math.max(...ys.filter((y) => y !== 1430)), label).toBeLessThan(1345);
          expect(Math.max(...at.map((m) => Number(m[1]))), label).toBeLessThan(COVER_WIDTH - 88);
        }
  });
});

describe('comment-safe encoders', () => {
  it('finds terminators', () => {
    expect(findCommentTerminator(Buffer.from('ab-->'))).toBe(2);
    expect(findCommentTerminator(Buffer.from('ab--!>c-->'))).toBe(2);
    expect(findCommentTerminator(Buffer.from('<!-- -- > - ->'))).toBe(-1);
    expect(findCommentTerminator(Buffer.from('-->x-->'), 1)).toBe(4);
  });

  it('fixed-Huffman fallback round-trips and never emits a terminator, even adversarially', () => {
    // Literals 132 and 76 encode (byte-aligned) to "-" and ">": a naive encoder emits "-->".
    let shifts = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = prng(20_000, seed);
      const data = Buffer.from(r.map((v) => (v & 1 ? 132 : v & 2 ? 76 : v)));
      const stats = { shifts: 0, splits: 0 };
      const out = fixedHuffmanDeflateRaw(data, Buffer.from('--'), stats);
      shifts += stats.shifts;
      expect(findCommentTerminator(Buffer.concat([Buffer.from('--'), out]))).toBe(-1);
      expect(zlib.inflateRawSync(out).equals(data)).toBe(true);
    }
    expect(shifts).toBeGreaterThan(0); // the avoidance path really ran
    expect(zlib.inflateRawSync(fixedHuffmanDeflateRaw(Buffer.alloc(0))).length).toBe(0);
  });

  it('ZIP bodies: normal encoding when clean, fallbacks when not', () => {
    const text = Buffer.from('hello '.repeat(100));
    expect(cleanZipBody(text)).toMatchObject({ method: 8, via: 'zlib', normal: true });
    const bad = poisoned(50_000);
    expect(findCommentTerminator(zlib.deflateRawSync(bad, { level: 9 }))).toBeGreaterThan(-1);
    const enc = cleanZipBody(bad);
    expect(enc).toMatchObject({ method: 8, via: 'fixed', normal: false });
    expect(findCommentTerminator(enc.body)).toBe(-1);
    expect(zlib.inflateRawSync(enc.body).equals(bad)).toBe(true);
    // Different variants → different bytes (used by layout retries).
    const json = Buffer.from(JSON.stringify(sample()));
    expect(cleanZipBody(json, 2).body.equals(cleanZipBody(json, 0).body)).toBe(false);
  });

  it('zlib streams for PDF /FlateDecode', () => {
    const bad = poisoned(30_000, 3);
    const out = cleanZlibStream(bad);
    expect(findCommentTerminator(out)).toBe(-1);
    expect(zlib.inflateSync(out).equals(bad)).toBe(true);
  });
});

/** Adds an unreferenced FlateDecode stream object (whose bytes contain "-->") to a split PDF. */
function addPoisonedStream(split: SplitPdf, dictExtra = ''): { split: SplitPdf; data: Buffer } {
  const data = poisoned(4000, 11);
  const compressed = zlib.deflateSync(data, { level: 9 }); // incompressible → stored block
  expect(findCommentTerminator(compressed)).toBeGreaterThan(-1);
  const n = split.xrefEntries.at(-1)!.objectNumber + 1;
  const obj = Buffer.concat([
    Buffer.from(
      `${n} 0 obj\n<<\n/Length ${compressed.length}\n/Filter /FlateDecode${dictExtra}\n>>\nstream\n`,
      'latin1',
    ),
    compressed,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]);
  return {
    data,
    split: {
      ...split,
      bodyBlock: Buffer.concat([split.bodyBlock, obj]),
      xrefOffset: split.xrefOffset + obj.length,
      xrefEntries: [
        ...split.xrefEntries,
        {
          objectNumber: n,
          offset: split.firstObjOffset + split.bodyBlock.length,
          generation: 0,
          inUse: true,
        },
      ],
      trailerDict: split.trailerDict.replace(/\/Size \d+/, `/Size ${n + 1}`),
    },
  };
}

describe('buildNotesJpg', () => {
  it('is a JPEG, HTML, PDF and ZIP at once (sample)', async () => {
    const data = sample();
    const { file, stats, report } = await assembleNotesJpg(data);
    expect(stats).toMatchObject({ coverAttempts: 1, layoutAttempts: 1, xrefInComment: true });

    // Byte layout.
    expect([...file.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xfe]);
    expect(file.toString('latin1', 6, 6 + 49)).toBe(
      '<!DOCTYPE html><html><head><meta charset="utf-8">',
    );
    expect(file.indexOf('%PDF-1.7')).toBeLessThan(1024);
    expect(file.subarray(report.jpeg.end - 2, report.jpeg.end + 3).toString('latin1')).toBe(
      '\xff\xd9-->',
    );
    expect(file.toString('latin1', report.html.end - 12, report.html.end)).toBe('</html>\n<!--');
    expect(file.toString('latin1').endsWith('%%EOF\n')).toBe(true);
    expect(file.length).toBeLessThan(1_000_000);

    // JPEG: the cover, decodable from the whole file.
    const meta = await sharp(file).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1200, 1500]);
    const pixels = await sharp(file).resize(60, 75).raw().toBuffer();
    expect(pixels.length).toBe(60 * 75 * 3);
    expect(jpegEnd(file)).toBe(report.jpeg.end);

    // HTML: the exact polyglot layer, embedded data validates.
    const layer = renderPolyglotHtmlLayer(data);
    expect(file.subarray(report.html.start, report.html.end).toString('utf8')).toBe(
      layer.afterImage,
    );
    expect(extractEmbeddedStudyData(file)).toEqual(report.html.data);
    expect(report.html.data.title).toBe(data.title);

    // PDF: pdf.js reads the whole file; pdf-lib from the header.
    const pdf = await pdfJs(file);
    expect(pdf.pages).toBeGreaterThan(1);
    expect(pdf.text).toContain(data.title);
    expect(pdf.title).toBe(data.title);
    const lib = await PDFDocument.load(file.subarray(report.pdf.headerPos));
    expect(lib.getPageCount()).toBe(pdf.pages);
    expect(lib.getTitle()).toBe(data.title);

    // ZIP: the full package, byte-equal to the standalone entries (reviewer.pdf is the PDF
    // layer's own render, hex document info included — rendered once, D78).
    const zip = readZip(file);
    const expected = await buildPackageEntries(data, [], {
      pdf: await renderPdf(data, { hexInfo: true }),
    });
    expect(zip.entries.map((e) => e.name)).toEqual(expected.map((e) => e.name));
    zip.entries.forEach((e, i) => expect(e.data.equals(expected[i]!.data)).toBe(true));
    expect(zip.comment.toString('latin1')).toMatch(
      /^\nxref\n0 \d+\n[\s\S]*startxref\n\d+\n%%EOF\n$/,
    );
    // The nested reviewer.pdf and study-guide.html are themselves valid.
    expect((await pdfJs(zip.entries[1]!.data)).text).toContain(data.title);
    expect(extractEmbeddedStudyData(zip.entries[0]!.data)).toEqual(report.html.data);
  }, 60_000);

  it('is deterministic for the same input', async () => {
    const a = await buildNotesJpg(sample());
    const b = await buildNotesJpg(sample());
    expect(a.equals(b)).toBe(true);
  }, 60_000);

  it('Filipino text survives in every layer; hostile "-->" text never leaks into the bytes', async () => {
    const intl = international();
    const { file } = await assembleNotesJpg(intl);
    expect((await pdfJs(file)).text).toContain(FILIPINO);
    expect(extractEmbeddedStudyData(file)!.topics[0]!.summary).toContain(FILIPINO);

    const data = hostile();
    const { file: f2, report } = await assembleNotesJpg(data);
    expect(findCommentTerminator(f2, report.html.end - 2)).toBe(-1);
    const pdf = await pdfJs(f2);
    expect(pdf.title).toBe(data.title); // written as UTF-16 hex, not raw bytes
    expect(report.html.data.title).toBe(data.title);
  }, 60_000);

  it('includes originals byte-for-byte (PNG, JPEG, PDF)', async () => {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#abc' } })
      .png()
      .toBuffer();
    const jpg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#cba' } })
      .jpeg()
      .toBuffer();
    const doc = await PDFDocument.create();
    doc.addPage();
    const pdf = Buffer.from(await doc.save());
    const originals: OriginalFile[] = [
      { kind: 'png', data: png },
      { kind: 'jpeg', data: jpg },
      { kind: 'pdf', data: pdf },
    ];
    const file = await buildNotesJpg(sample(), originals);
    const zip = readZip(file);
    expect(zip.entries.slice(7).map((e) => e.name)).toEqual([
      'originals/page-1.png',
      'originals/page-2.jpg',
      'originals/page-3.pdf',
    ]);
    zip.entries.slice(7).forEach((e, i) => expect(e.data.equals(originals[i]!.data)).toBe(true));
  }, 60_000);

  it('large incompressible originals that contain "-->" are re-encoded, not rejected', async () => {
    const originals: OriginalFile[] = [0, 1, 2].map((i) => ({
      kind: 'jpeg',
      data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), poisoned(1_500_000, 100 + i)]),
    }));
    const { file, stats } = await assembleNotesJpg(sample(), originals);
    expect(stats.zipFallbacks).toBe(3);
    const zip = readZip(file);
    zip.entries.slice(7).forEach((e, i) => expect(e.data.equals(originals[i]!.data)).toBe(true));
  }, 60_000);

  describe('collision retries (forced with test hooks)', () => {
    /** Puts a COM segment with "-->" right after SOI (kept by jpegBody, so it lands in the scan region). */
    const poisonJpeg = (jpeg: Buffer) =>
      Buffer.concat([
        jpeg.subarray(0, 2),
        Buffer.from([0xff, 0xfe, 0x00, 0x07]),
        Buffer.from('-->ab', 'latin1'),
        jpeg.subarray(2),
      ]);

    it('re-encodes the cover at another quality', async () => {
      const { stats } = await assembleNotesJpg(sample(), [], {
        hooks: { cover: (j, attempt) => (attempt < 2 ? poisonJpeg(j) : j) },
      });
      expect(stats.coverAttempts).toBe(3);
      expect(stats.coverQuality).toBe(87);
    }, 60_000);

    it('gives up after a bounded number of cover encodings', async () => {
      await expect(
        assembleNotesJpg(sample(), [], { maxCoverAttempts: 4, hooks: { cover: poisonJpeg } }),
      ).rejects.toThrow(/Cover JPEG contained "-->" in 4 encodings/);
    }, 60_000);

    it('re-encodes a PDF stream that contains "-->"', async () => {
      let added: Buffer | null = null;
      const { file, stats, report } = await assembleNotesJpg(sample(), [], {
        hooks: {
          pdf: (split) => {
            const r = addPoisonedStream(split);
            added = r.data;
            return r.split;
          },
        },
      });
      expect(stats).toMatchObject({ rewrittenPdfStreams: 1, pdfAttempts: 0 });
      const pdf = await pdfJs(file);
      expect(pdf.text).toContain(sample().title);
      // The re-encoded object still inflates to the same data.
      const s = file.toString('latin1');
      const n = report.pdf.objects; // the added object is the last in-use number
      const objAt = s.indexOf(`\n${n} 0 obj\n`, report.html.end);
      const len = Number(/\/Length (\d+)/.exec(s.slice(objAt, objAt + 200))![1]);
      const start = s.indexOf('stream\n', objAt) + 7;
      expect(zlib.inflateSync(file.subarray(start, start + len)).equals(added!)).toBe(true);
    }, 60_000);

    it('falls back to the uncompressed PDF when "-->" is outside a stream; errors if still there', async () => {
      const outside = (split: SplitPdf) => addPoisonedStream(split, '\n/Note (-->)').split;
      const { stats } = await assembleNotesJpg(sample(), [], {
        hooks: { pdf: (split, attempt) => (attempt === 0 ? outside(split) : split) },
      });
      expect(stats.pdfAttempts).toBe(1);
      await expect(assembleNotesJpg(sample(), [], { hooks: { pdf: outside } })).rejects.toThrow(
        PolyglotError,
      );
      // scrubPdfBody alone: refuses streams it can't re-encode.
      const plain = splitPdf(await renderPdf(sample(), { hexInfo: true }));
      expect(() => scrubPdfBody(outside(plain))).toThrow(PolyglotError);
      expect(scrubPdfBody(plain)).toEqual({ split: plain, rewritten: 0 });
    }, 60_000);

    it('ZIP: retries the layout when header bytes + data form "-->"', async () => {
      // Name ends with "--" and the (stored, clean) data starts with ">": only visible once laid out.
      const data = Buffer.concat([Buffer.from('>'), prng(3000, 5)]);
      expect(findCommentTerminator(data)).toBe(-1);
      const { file, stats } = await assembleNotesJpg(sample(), [], {
        hooks: { entries: (e) => [...e, { name: 'extra--', data }] },
      });
      expect(stats.layoutAttempts).toBe(2);
      expect(readZip(file).entries.at(-1)!.data.equals(data)).toBe(true);
    }, 60_000);

    it('ZIP: errors when a terminator is in bytes no encoding can change', async () => {
      await expect(
        assembleNotesJpg(sample(), [], {
          maxLayoutAttempts: 3,
          hooks: { entries: (e) => [...e, { name: 'bad-->.txt', data: Buffer.from('x') }] },
        }),
      ).rejects.toThrow(/Could not lay out notes\.jpg without a comment terminator/);
    }, 60_000);
  });

  it('can keep the PDF xref before the ZIP (reviewers with too many objects)', async () => {
    const data = sample();
    const { file, report, stats } = await assembleNotesJpg(data, [], { pdfXref: 'before-zip' });
    expect(stats.xrefInComment).toBe(false);
    expect(report.pdf.xrefInComment).toBe(false);
    expect(readZip(file).comment.toString('latin1')).toMatch(/^\nstartxref\n\d+\n%%EOF\n$/);
    const pdf = await pdfJs(file);
    expect(pdf.text).toContain(data.title);
    expect((await PDFDocument.load(file.subarray(report.pdf.headerPos))).getPageCount()).toBe(
      pdf.pages,
    );
  }, 60_000);

  it('maximum-size study data stays within the size budget', async () => {
    const { file, report, stats } = await assembleNotesJpg(maxed());
    expect(file.length).toBeLessThan(8 * 1024 * 1024);
    expect(stats.xrefInComment).toBe(true);
    expect(report.zip.commentLength).toBeLessThan(65_535);
    expect(report.pdf.objects).toBeGreaterThan(1000);
  }, 180_000);
});

describe('verifyNotesJpg', () => {
  it('rejects broken files', async () => {
    const { file, report } = await assembleNotesJpg(sample());
    await expect(verifyNotesJpg(file)).resolves.toMatchObject({ bytes: file.length });

    const mutate = (at: number, bytes: string) => {
      const copy = Buffer.from(file);
      copy.write(bytes, at, 'latin1');
      return copy;
    };
    // "-->" in the JPEG scan data.
    await expect(verifyNotesJpg(mutate(report.jpeg.end - 40, '-->'))).rejects.toThrow();
    // "-->" in the PDF/ZIP region.
    await expect(verifyNotesJpg(mutate(report.html.end + 10, '-->'))).rejects.toThrow(
      NotesJpgVerifyError,
    );
    // Truncated (no EOCD / %%EOF).
    await expect(verifyNotesJpg(file.subarray(0, file.length - 10))).rejects.toThrow();
    // Wrong startxref.
    const s = file.toString('latin1');
    const sx = s.lastIndexOf('startxref\n') + 10;
    await expect(verifyNotesJpg(mutate(sx, '1'))).rejects.toThrow();
    // Not a notes.jpg at all.
    await expect(verifyNotesJpg(await renderCoverJpeg(sample()))).rejects.toThrow(
      NotesJpgVerifyError,
    );
    // The ZIP layer lists the package.
    expect(report.zip.entries.map((e) => e.name)).toEqual(Object.values(PACKAGE_FILES));
  }, 60_000);
});
