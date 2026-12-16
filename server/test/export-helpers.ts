import { readFileSync } from 'node:fs';
import { SaxesParser } from 'saxes';
import { parseStudyData, type StudyData } from '@notes-jpg/shared';

export { readZip, type ZipFileEntry } from './zip-reader.js';

const SAMPLE = new URL('../../docs/samples/biology-notes.json', import.meta.url);

export function sample(): StudyData {
  const parsed = parseStudyData(JSON.parse(readFileSync(SAMPLE, 'utf8')));
  if (!parsed.success) throw new Error('docs/samples/biology-notes.json is not valid StudyData');
  return parsed.data;
}

export const FILIPINO = 'Ang Niño ay nasa Parañaque; Ñ, á é í ó ú — “siya’y” …';

/** Filipino + emoji + CJK + controls + a very long unbroken word in many fields. */
export function international(): StudyData {
  const data = sample();
  return {
    ...data,
    title: 'Kasaysayan ng Pilipinas — Señora Ñ 🇵🇭',
    subject: 'Araling Panlipunan · 漢字 🧬',
    topics: [
      {
        id: 't1',
        title: 'Ang Pamahalaan ng Parañaque',
        summary: `${FILIPINO}\nLine two\u2028separator 👩\u200D👩\u200D👧 and a control\u0007char.`,
        keyPoints: ['Mabuhay! 🎉', `x${'a'.repeat(400)}y`, '漢字かな'],
      },
    ],
    definitions: [
      { id: 'd1', term: 'Señorita', definition: 'Isang dalagang babae; “miss”.', topicId: 't1' },
      { id: 'd2', term: '=SUM(A1:A2)', definition: '+cmd|/C calc!A0, "quoted", multi\nline' },
    ],
    flashcards: [
      { id: 'f1', front: 'Saan ang Parañaque?', back: 'Metro Manila, Pilipinas 🇵🇭', topicId: 't1' },
      { id: 'f2', front: '@SUM(1,2)', back: '-2+3' },
      { id: 'f3', front: 'Comma, "quote"\r\nCRLF', back: '\tTabbed' },
    ],
  };
}

/** Bigger-than-typical document: every collection near its limit. */
export function large(): StudyData {
  const data = sample();
  return {
    ...data,
    flashcards: Array.from({ length: 300 }, (_, i) => ({
      id: `f${i}`,
      front: `Question ${i + 1}: ${'what is the function of this organelle '.repeat(3)}`,
      back: `Answer ${i + 1}: ${'it does important work in the cell '.repeat(4)}`,
    })),
    quiz: Array.from({ length: 200 }, (_, i) => ({
      id: `q${i}`,
      question: `Question ${i + 1}?`,
      choices: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
      answerIndex: i % 6,
      explanation: 'Because.',
    })),
  };
}

/** Throws if `xml` is not well-formed XML. */
export function assertWellFormedXml(xml: string, label = 'xml'): void {
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', (err) => {
    throw new Error(`${label}: ${err.message}`);
  });
  parser.write(xml).close();
}

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, CRLF/LF inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (c === '"') {
        quoted = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
      i++;
    } else if (c === ',') {
      row.push(field);
      field = '';
      i++;
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 2;
    } else if (c === '"') {
      throw new Error(`stray quote at ${i}`);
    } else {
      field += c;
      i++;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Every collection at its schema limit and every text field long (worst case for size and
 * PDF page/object count): 50 pages × 20 000 chars, 50 topics × 20 key points, 200 definitions,
 * 300 flashcards, 200 questions with 6 choices, 300 mind map nodes.
 */
export function maxed(): StudyData {
  const data = sample();
  const words = (n: number, seed: string) =>
    Array.from({ length: n }, (_, i) => `${seed}${(i * 7919) % 1000}`).join(' ');
  const text = (len: number, seed: string) => {
    let s = '';
    while (s.length < len) s += `${words(12, seed)}. Ang Niño ay nasa Parañaque.\n`;
    return s.slice(0, len);
  };
  // 300 nodes: root + 15 children × (1 + 18 grandchildren) = 1 + 15 × 19 = 286, + 13 more.
  const children = Array.from({ length: 15 }, (_, i) => ({
    id: `m${i}`,
    label: text(100, `n${i}`),
    children: Array.from({ length: i < 13 ? 19 : 18 }, (_, j) => ({
      id: `m${i}-${j}`,
      label: text(100, `l${j}`),
      children: [],
    })),
  }));
  return {
    ...data,
    title: text(200, 'Title'),
    subject: text(200, 'Subject'),
    pages: Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`,
      sourceName: `page-${i + 1}.jpg`,
      extractedText: text(20_000, `w${i}`),
      confidence: 'medium' as const,
      unclearSegments: [],
    })),
    topics: Array.from({ length: 50 }, (_, i) => ({
      id: `t${i}`,
      title: text(200, `topic${i}`),
      summary: text(2_000, `sum${i}`),
      keyPoints: Array.from({ length: 20 }, (_, j) => text(200, `k${i}-${j}`)),
    })),
    definitions: Array.from({ length: 200 }, (_, i) => ({
      id: `d${i}`,
      term: text(100, `term${i}`),
      definition: text(500, `def${i}`),
    })),
    flashcards: Array.from({ length: 300 }, (_, i) => ({
      id: `f${i}`,
      front: text(200, `front${i}`),
      back: text(400, `back${i}`),
    })),
    quiz: Array.from({ length: 200 }, (_, i) => ({
      id: `q${i}`,
      question: text(300, `question${i}`),
      choices: Array.from({ length: 6 }, (_, j) => text(120, `c${j}`)),
      answerIndex: i % 6,
      explanation: text(300, `why${i}`),
    })),
    mindMap: { id: 'root', label: 'Root', children },
  };
}
