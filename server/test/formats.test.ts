import { describe, expect, it } from 'vitest';
import { StudyDataSchema, parseStudyData } from '@notes-jpg/shared';
import {
  CSV_BOM,
  csvField,
  flashcardsCsv,
  guardFormula,
  quizCsv,
  toCsv,
} from '../src/exports/csv.js';
import { renderDocx, xmlSafe } from '../src/exports/docx.js';
import { renderStudyJson } from '../src/exports/json.js';
import { PACKAGE_FILES, buildPackageEntries, readmeText } from '../src/exports/package.js';
import { renderStudyHtml } from '../src/exports/html.js';
import { assertWellFormedXml, international, parseCsv, readZip, sample } from './export-helpers.js';

describe('CSV', () => {
  it('guards formula injection', () => {
    for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])
      expect(guardFormula(v)).toBe(`'${v}`);
    for (const v of ['plain', ' =x', "'quoted", '']) expect(guardFormula(v)).toBe(v);
  });

  it('quotes per RFC 4180', () => {
    expect(csvField('a')).toBe('a');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
    expect(csvField('=1,2')).toBe('"\'=1,2"');
    expect(toCsv(['h'], [['x']])).toBe(`${CSV_BOM}h\r\nx\r\n`);
  });

  it('flashcards.csv round-trips commas, quotes, newlines, Filipino and emoji', () => {
    const data = international();
    const csv = flashcardsCsv(data);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(Buffer.from(csv, 'utf8').subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const rows = parseCsv(csv.slice(1));
    expect(rows[0]).toEqual(['front', 'back', 'topic']);
    expect(rows).toHaveLength(data.flashcards.length + 1);
    expect(rows.every((r) => r.length === 3)).toBe(true);
    expect(rows[1]).toEqual([
      'Saan ang Parañaque?',
      'Metro Manila, Pilipinas 🇵🇭',
      'Ang Pamahalaan ng Parañaque',
    ]);
    expect(rows[2]).toEqual(["'@SUM(1,2)", "'-2+3", '']);
    expect(rows[3]).toEqual(['Comma, "quote"\r\nCRLF', "'\tTabbed", '']);
  });

  it('quiz.csv has fixed columns, answer letters and empty unused choices', () => {
    const data = sample();
    const rows = parseCsv(quizCsv(data).slice(1));
    expect(rows[0]).toEqual([
      'question',
      'choice_a',
      'choice_b',
      'choice_c',
      'choice_d',
      'choice_e',
      'choice_f',
      'answer',
      'explanation',
      'topic',
    ]);
    expect(rows).toHaveLength(data.quiz.length + 1);
    data.quiz.forEach((q, i) => {
      const row = rows[i + 1]!;
      expect(row).toHaveLength(10);
      expect(row[0]).toBe(guardFormula(q.question));
      expect(row.slice(1, 7)).toEqual([
        ...q.choices.map(guardFormula),
        ...Array(6 - q.choices.length).fill(''),
      ]);
      expect(row[7]).toBe('ABCDEF'[q.answerIndex]);
      expect(row[8]).toBe(guardFormula(q.explanation));
      const topic = data.topics.find((t) => t.id === q.topicId);
      expect(row[9]).toBe(topic ? topic.title : '');
    });
  });
});

describe('JSON', () => {
  it('pretty-prints validated data with schemaVersion first and round-trips', () => {
    const data = international();
    const json = renderStudyJson(data);
    expect(json.startsWith('{\n  "schemaVersion": 1,\n')).toBe(true);
    expect(json.endsWith('}\n')).toBe(true);
    const back = parseStudyData(JSON.parse(json));
    expect(back.success).toBe(true);
    expect(back.data).toEqual(StudyDataSchema.parse(data)); // strict schema trims text
  });

  it('refuses invalid data', () => {
    expect(() => renderStudyJson({ ...sample(), title: '' })).toThrow();
  });
});

describe('DOCX', () => {
  it('is a valid OOXML package with the expected text', async () => {
    const data = sample();
    const docx = await renderDocx(data);
    expect(docx.subarray(0, 4)).toEqual(Buffer.from('PK\x03\x04', 'latin1'));
    const { entries } = readZip(docx);
    const files = new Map(entries.map((e) => [e.name, e.data.toString('utf8')]));
    for (const name of [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'docProps/core.xml',
    ]) {
      expect(files.has(name), name).toBe(true);
    }
    for (const [name, xml] of files) if (/\.(xml|rels)$/.test(name)) assertWellFormedXml(xml, name);
    expect(files.get('[Content_Types].xml')).toContain('wordprocessingml.document.main+xml');
    const doc = files.get('word/document.xml')!;
    const text = doc.replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '');
    for (const s of [
      data.title,
      data.topics[0]!.title,
      data.topics[0]!.keyPoints[0]!,
      data.definitions[0]!.term,
      data.flashcards[0]!.front,
      data.quiz[0]!.question,
      'Answer key',
      data.mindMap.label,
    ]) {
      expect(text).toContain(s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    }
    expect(doc).toContain('<w:tbl>'); // definitions + flashcards tables
    expect(files.get('docProps/core.xml')).toContain(data.title);
  });

  it('uses named Word styles, hairline tables and a footer with title and page number', async () => {
    const data = sample();
    const { entries } = readZip(await renderDocx(data));
    const file = (name: string) => entries.find((e) => e.name === name)!.data.toString('utf8');
    const styles = file('word/styles.xml');
    const doc = file('word/document.xml');
    // Every style a paragraph uses is defined, and no text falls back to Word's default blue.
    const defined = new Set([...styles.matchAll(/w:styleId="([^"]+)"/g)].map((m) => m[1]));
    const used = new Set([...doc.matchAll(/<w:pStyle w:val="([^"]+)"/g)].map((m) => m[1]!));
    for (const id of ['Title', 'Subtitle', 'Heading1', 'Heading2', 'Heading3', 'NotesQuestion'])
      expect(used.has(id), id).toBe(true);
    for (const id of used) expect(defined.has(id), id).toBe(true);
    for (const id of ['Title', 'Heading1', 'Heading2', 'Heading3'])
      expect(new RegExp(`w:styleId="${id}".*?</w:style>`).exec(styles)![0]).toContain('"171717"');
    // Tables: header rows repeat, no vertical lines, no fills.
    expect(doc.match(/<w:tblHeader\/>/g)).toHaveLength(2);
    expect(doc).toContain('<w:insideV w:val="none"');
    expect(doc).not.toMatch(/<w:tcPr>(?:(?!<\/w:tcPr>).)*<w:shd/);
    // A question stays with its choices.
    expect(/w:styleId="NotesQuestion".*?<\/w:style>/.exec(styles)![0]).toContain('<w:keepNext/>');
    const footer = file(entries.find((e) => /^word\/footer\d+\.xml$/.test(e.name))!.name);
    expect(footer).toContain(data.title);
    expect(footer).toMatch(/PAGE.*NUMPAGES/);
  });

  it('keeps Filipino/emoji and strips XML-illegal characters', async () => {
    const data = international();
    const { entries } = readZip(await renderDocx(data));
    const doc = entries.find((e) => e.name === 'word/document.xml')!.data.toString('utf8');
    assertWellFormedXml(doc, 'document.xml');
    expect(doc).toContain('Ang Niño ay nasa Parañaque; Ñ, á é í ó ú');
    expect(doc).toContain('🇵🇭');
    expect(doc).not.toContain('\u0007');
    expect(xmlSafe('a\u0000b\u0007c\uFFFEd\uD800e')).toBe('abcde');
    expect(xmlSafe('ok 🧬')).toBe('ok 🧬');
  });
});

describe('buildPackageEntries', () => {
  it('lists every file in order, with originals numbered', async () => {
    const data = sample();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const pdf = Buffer.from('%PDF-1.4\n...');
    const entries = await buildPackageEntries(data, [
      { kind: 'jpeg', data: jpeg },
      { kind: 'pdf', data: pdf },
    ]);
    expect(entries.map((e) => e.name)).toEqual([
      'study-guide.html',
      'reviewer.pdf',
      'notes.docx',
      'study-data.json',
      'flashcards.csv',
      'quiz.csv',
      'README.txt',
      'originals/page-1.jpg',
      'originals/page-2.pdf',
    ]);
    const get = (n: string) => entries.find((e) => e.name === n)!.data;
    expect(get(PACKAGE_FILES.html).toString('utf8')).toBe(renderStudyHtml(data));
    expect(get(PACKAGE_FILES.pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect(get(PACKAGE_FILES.docx).subarray(0, 2).toString()).toBe('PK');
    expect(JSON.parse(get(PACKAGE_FILES.json).toString('utf8'))).toEqual(data);
    expect(get('originals/page-1.jpg').equals(jpeg)).toBe(true);
    expect(get('originals/page-2.pdf').equals(pdf)).toBe(true);
    expect(get(PACKAGE_FILES.readme).toString('utf8')).toContain('originals/');
  });

  it('omits originals (and their README line) when none are given', async () => {
    const entries = await buildPackageEntries(sample());
    expect(entries).toHaveLength(7);
    expect(readmeText(sample(), 0)).not.toContain('originals/');
  });
});
