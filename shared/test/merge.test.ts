import { describe, expect, it } from 'vitest';
import {
  EXPORT_SCHEMA_VERSION,
  LIMITS,
  countMindMapNodes,
  freshId,
  mergeStudyData,
  normalizeForCompare,
  parseStudyData,
  sumCounts,
  type MindMapNode,
  type StudyData,
} from '../src/index.js';

const T0 = '2026-12-15T08:00:00.000Z';
const NOW = '2026-12-16T09:30:00.000Z';

function existing(): StudyData {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    title: 'Biology Notes',
    subject: 'Biology',
    language: ['en'],
    createdAt: T0,
    updatedAt: T0,
    pages: [
      {
        id: 'p1',
        sourceName: 'cells-1.jpg',
        extractedText: 'The cell is the basic unit of life.',
        confidence: 'high',
        unclearSegments: [],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cell structure',
        summary: 'Edited by the student.',
        keyPoints: ['Membrane controls entry'],
      },
    ],
    definitions: [{ id: 'd1', term: 'ATP', definition: 'Energy currency.', topicId: 't1' }],
    flashcards: [{ id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion' }],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes ATP?',
        choices: ['Nucleus', 'Mitochondrion'],
        answerIndex: 1,
        explanation: '',
      },
    ],
    mindMap: {
      id: 'm1',
      label: 'Biology',
      children: [
        { id: 'm2', label: 'Cells', children: [{ id: 'm3', label: 'Membrane', children: [] }] },
      ],
    },
    warnings: [{ code: 'unclear_text', message: 'Page 1 is blurry.', pageId: 'p1' }],
  };
}

/** What the AI returns for ONE new page: ids restart at p1/t1/… (they collide). */
function incoming(): StudyData {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    title: 'Genetics',
    language: ['en', 'fil'],
    createdAt: NOW,
    updatedAt: NOW,
    pages: [
      {
        id: 'p1',
        sourceName: 'genetics.jpg',
        extractedText: 'DNA is made of nucleotides.',
        confidence: 'medium',
        unclearSegments: ['nucl…'],
      },
    ],
    topics: [
      { id: 't1', title: 'Genetics', summary: 'DNA and genes.', keyPoints: ['DNA has 4 bases'] },
      {
        id: 't2',
        title: '  CELL   structure ',
        summary: 'Different summary.',
        keyPoints: ['membrane controls ENTRY', 'Nucleus holds DNA'],
      },
    ],
    definitions: [
      { id: 'd1', term: 'Gene', definition: 'A unit of heredity.', topicId: 't1' },
      { id: 'd2', term: 'atp', definition: 'Duplicate term.', topicId: 't2' },
    ],
    flashcards: [
      { id: 'f1', front: 'What is DNA made of?', back: 'Nucleotides', topicId: 't1' },
      { id: 'f2', front: 'POWERHOUSE of the   cell?', back: 'dup' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'How many DNA bases are there?',
        choices: ['2', '4', '8'],
        answerIndex: 1,
        explanation: 'A, T, G, C.',
        topicId: 't1',
      },
      {
        id: 'q2',
        question: 'which organelle makes atp?',
        choices: ['a', 'b'],
        answerIndex: 0,
        explanation: '',
      },
    ],
    mindMap: {
      id: 'm1',
      label: 'Genetics',
      children: [
        { id: 'm2', label: 'cells', children: [{ id: 'm3', label: 'Nucleus', children: [] }] },
        { id: 'm4', label: 'DNA', children: [] },
      ],
    },
    warnings: [{ code: 'unclear_text', message: 'A word is unclear.', pageId: 'p1' }],
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function allMindMapIds(root: MindMapNode): string[] {
  const ids: string[] = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    ids.push(n.id);
    stack.push(...n.children);
  }
  return ids;
}

describe('mergeStudyData', () => {
  it('appends new content with fresh ids and keeps the result strictly valid', () => {
    const { data, report } = mergeStudyData(deepFreeze(existing()), deepFreeze(incoming()), NOW);
    expect(parseStudyData(data).success).toBe(true);
    expect(data.pages.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(data.pages[1]!.sourceName).toBe('genetics.jpg');
    expect(data.topics.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(data.topics[1]!.title).toBe('Genetics');
    expect(data.definitions.map((d) => [d.id, d.term, d.topicId])).toEqual([
      ['d1', 'ATP', 't1'],
      ['d2', 'Gene', 't2'], // incoming t1 → t2
    ]);
    expect(data.flashcards.map((f) => [f.id, f.topicId])).toEqual([
      ['f1', undefined],
      ['f2', 't2'],
    ]);
    expect(data.quiz.map((q) => q.id)).toEqual(['q1', 'q2']);
    expect(data.quiz[1]!.question).toBe('How many DNA bases are there?');
    // warning pageId follows the renamed page
    expect(data.warnings[1]).toEqual({
      code: 'unclear_text',
      message: 'A word is unclear.',
      pageId: 'p2',
    });
    const ids = allMindMapIds(data.mindMap);
    expect(new Set(ids).size).toBe(ids.length);
    expect(report.added).toMatchObject({
      pages: 1,
      topics: 1,
      keyPoints: 1,
      definitions: 1,
      flashcards: 1,
      quiz: 1,
      warnings: 1,
    });
    expect(report.duplicates).toMatchObject({ topics: 1, definitions: 1, flashcards: 1, quiz: 1 });
    expect(sumCounts(report.trimmed)).toBe(0);
  });

  it('keeps title, subject, createdAt; unites languages; sets updatedAt', () => {
    const { data } = mergeStudyData(existing(), incoming(), NOW);
    expect(data.title).toBe('Biology Notes');
    expect(data.subject).toBe('Biology');
    expect(data.createdAt).toBe(T0);
    expect(data.updatedAt).toBe(NOW);
    expect(data.language).toEqual(['en', 'fil']);
  });

  it('leaves every existing item intact (deep-equal old part) and mutates no input', () => {
    const old = existing();
    const oldCopy = structuredClone(old);
    const inc = incoming();
    const incCopy = structuredClone(inc);
    const { data } = mergeStudyData(old, inc, NOW);
    expect(old).toEqual(oldCopy);
    expect(inc).toEqual(incCopy);
    expect(data.pages.slice(0, old.pages.length)).toEqual(old.pages);
    expect(data.definitions.slice(0, old.definitions.length)).toEqual(old.definitions);
    expect(data.flashcards.slice(0, old.flashcards.length)).toEqual(old.flashcards);
    expect(data.quiz.slice(0, old.quiz.length)).toEqual(old.quiz);
    expect(data.warnings.slice(0, old.warnings.length)).toEqual(old.warnings);
    // The matching topic is only added to: same id/title/summary, old key points first.
    const t1 = data.topics[0]!;
    expect(t1.id).toBe('t1');
    expect(t1.title).toBe('Cell structure');
    expect(t1.summary).toBe('Edited by the student.');
    expect(t1.keyPoints.slice(0, 1)).toEqual(old.topics[0]!.keyPoints);
    expect(t1.keyPoints).toEqual(['Membrane controls entry', 'Nucleus holds DNA']);
    // Mind map: old nodes unchanged; "cells" merged into "Cells", "DNA" appended.
    expect(data.mindMap.id).toBe('m1');
    expect(data.mindMap.label).toBe('Biology');
    const cells = data.mindMap.children[0]!;
    expect(cells).toMatchObject({ id: 'm2', label: 'Cells' });
    expect(cells.children.map((c) => c.label)).toEqual(['Membrane', 'Nucleus']);
    expect(cells.children[0]).toEqual({ id: 'm3', label: 'Membrane', children: [] });
    expect(data.mindMap.children.map((c) => c.label)).toEqual(['Cells', 'DNA']);
  });

  it('merging with an identical copy adds nothing but the pages', () => {
    const old = existing();
    const { data, report } = mergeStudyData(old, structuredClone(old), NOW);
    expect(report.added).toMatchObject({ topics: 0, definitions: 0, flashcards: 0, quiz: 0 });
    expect(report.added.pages).toBe(1);
    expect(data.pages.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(data.definitions).toEqual(old.definitions);
    expect(data.mindMap).toEqual(old.mindMap);
  });

  it('trims at LIMITS and reports what was dropped', () => {
    const old = existing();
    old.flashcards = Array.from({ length: LIMITS.maxFlashcards - 1 }, (_, i) => ({
      id: `f${i + 1}`,
      front: `Old ${i}`,
      back: 'x',
    }));
    old.pages = Array.from({ length: LIMITS.maxPages - 1 }, (_, i) => ({
      id: `p${i + 1}`,
      sourceName: `old-${i}.jpg`,
      extractedText: '',
      confidence: 'high' as const,
      unclearSegments: [],
    }));
    old.warnings = [];
    const inc = incoming();
    inc.flashcards = Array.from({ length: 5 }, (_, i) => ({
      id: `f${i + 1}`,
      front: `New ${i}`,
      back: 'y',
    }));
    inc.pages = Array.from({ length: 3 }, (_, i) => ({
      id: `p${i + 1}`,
      sourceName: `new-${i}.jpg`,
      extractedText: '',
      confidence: 'low' as const,
      unclearSegments: [],
    }));
    const { data, report } = mergeStudyData(old, inc, NOW);
    expect(data.flashcards).toHaveLength(LIMITS.maxFlashcards);
    expect(data.flashcards.at(-1)!.front).toBe('New 0');
    expect(data.flashcards.at(-1)!.id).toBe(`f${LIMITS.maxFlashcards}`);
    expect(report.trimmed.flashcards).toBe(4);
    expect(data.pages).toHaveLength(LIMITS.maxPages);
    expect(report.trimmed.pages).toBe(2);
    expect(parseStudyData(data).success).toBe(true);
  });

  it('respects mind map child, total and depth limits', () => {
    const old = existing();
    old.mindMap = {
      id: 'root',
      label: 'Root',
      children: Array.from({ length: LIMITS.maxMindMapChildren - 1 }, (_, i) => ({
        id: `c${i}`,
        label: `Child ${i}`,
        children: [],
      })),
    };
    const inc = incoming();
    inc.mindMap = {
      id: 'root',
      label: 'Other root',
      children: [
        { id: 'c0', label: 'New A', children: [{ id: 'x', label: 'Leaf', children: [] }] },
        { id: 'c1', label: 'New B', children: [] },
      ],
    };
    const { data, report } = mergeStudyData(old, inc, NOW);
    expect(data.mindMap.children).toHaveLength(LIMITS.maxMindMapChildren);
    expect(data.mindMap.children.at(-1)!.label).toBe('New A');
    expect(report.added.mindMapNodes).toBe(2);
    expect(report.trimmed.mindMapNodes).toBe(1);
    expect(parseStudyData(data).success).toBe(true);

    // Total node cap.
    const big = existing();
    const chain = (n: number, prefix: string): MindMapNode[] =>
      Array.from({ length: n }, (_, i) => ({
        id: `${prefix}${i}`,
        label: `${prefix} ${i}`,
        children: Array.from({ length: 14 }, (_, j) => ({
          id: `${prefix}${i}-${j}`,
          label: `${prefix} ${i}.${j}`,
          children: [],
        })),
      }));
    big.mindMap = { id: 'r', label: 'R', children: chain(19, 'a') }; // 1 + 19*15 = 286
    const inc2 = incoming();
    inc2.mindMap = { id: 'r', label: 'R', children: chain(1, 'b') }; // 15 nodes → 301 > 300
    const merged = mergeStudyData(big, inc2, NOW);
    expect(countMindMapNodes(merged.data.mindMap)).toBe(286);
    expect(merged.report.trimmed.mindMapNodes).toBe(15);
  });

  it('re-IDs incoming ids that collide anywhere, also inside the incoming data', () => {
    const used = new Set(['p1', 'p2', 'p3', 'x', 'x-2']);
    expect(freshId('p1', used)).toBe('p4');
    expect(freshId('x', used)).toBe('x-3');
    expect(freshId('new', used)).toBe('new');
    const long = `${'a'.repeat(63)}1`;
    const u2 = new Set([long]);
    const next = freshId(long, u2);
    expect(next.length).toBeLessThanOrEqual(LIMITS.idLength);
    expect(next).not.toBe(long);
  });

  it('dedupes case- and whitespace-insensitively (NFKC)', () => {
    expect(normalizeForCompare('  Ｃell   STRUCTURE\n')).toBe('cell structure');
  });

  it('property: random batches always give strictly valid data with the old part intact', () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
    const words = ['Cell', 'cell', 'DNA', 'Gene', 'ATP', 'atp ', 'Ribosome', 'Nucleus', 'Lipid'];
    const make = (tag: string): StudyData => {
      const d = existing();
      const n = (k: number) => Math.floor(rand() * k);
      d.pages = Array.from({ length: 1 + n(4) }, (_, i) => ({
        id: `p${i + 1}`,
        sourceName: `${tag}-${i}.jpg`,
        extractedText: '',
        confidence: 'high' as const,
        unclearSegments: [],
      }));
      d.topics = Array.from({ length: n(5) }, (_, i) => ({
        id: `t${i + 1}`,
        title: `${pick(words)} ${n(3)}`,
        summary: '',
        keyPoints: Array.from({ length: n(4) }, () => `${pick(words)} ${n(5)}`),
      }));
      const topicId = () =>
        d.topics.length && rand() < 0.5 ? `t${1 + n(d.topics.length)}` : undefined;
      const withTopic = <T extends object>(o: T) => {
        const t = topicId();
        return t ? { ...o, topicId: t } : o;
      };
      d.definitions = Array.from({ length: n(6) }, (_, i) =>
        withTopic({ id: `d${i + 1}`, term: `${pick(words)} ${i}`, definition: 'x' }),
      );
      d.flashcards = Array.from({ length: n(6) }, (_, i) =>
        withTopic({ id: `f${i + 1}`, front: `${pick(words)}?${i}`, back: 'y' }),
      );
      d.quiz = Array.from({ length: n(4) }, (_, i) =>
        withTopic({
          id: `q${i + 1}`,
          question: `${pick(words)} ${i}?`,
          choices: ['a', 'b', 'c'],
          answerIndex: n(3),
          explanation: '',
        }),
      );
      d.mindMap = {
        id: 'm1',
        label: 'Root',
        children: Array.from({ length: n(4) }, (_, i) => ({
          id: `m${i + 2}`,
          label: pick(words),
          children: [{ id: `m${i + 2}x`, label: pick(words), children: [] }],
        })),
      };
      d.warnings = d.pages.map((p) => ({
        code: 'unclear_text',
        message: `${tag} ${p.id}`,
        pageId: p.id,
      }));
      return d;
    };
    for (let run = 0; run < 60; run++) {
      const old = make('old');
      const inc = make('new');
      expect(parseStudyData(old).success).toBe(true);
      const { data } = mergeStudyData(old, inc, NOW);
      const parsed = parseStudyData(data);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      expect(data.pages.slice(0, old.pages.length)).toEqual(old.pages);
      expect(data.definitions.slice(0, old.definitions.length)).toEqual(old.definitions);
      expect(data.flashcards.slice(0, old.flashcards.length)).toEqual(old.flashcards);
      expect(data.quiz.slice(0, old.quiz.length)).toEqual(old.quiz);
      expect(data.pages).toHaveLength(old.pages.length + inc.pages.length);
      const topicIds = new Set(data.topics.map((t) => t.id));
      for (const item of [...data.definitions, ...data.flashcards, ...data.quiz]) {
        if (item.topicId) expect(topicIds.has(item.topicId)).toBe(true);
      }
      const pageIds = new Set(data.pages.map((p) => p.id));
      for (const w of data.warnings) if (w.pageId) expect(pageIds.has(w.pageId)).toBe(true);
      const mm = allMindMapIds(data.mindMap);
      expect(new Set(mm).size).toBe(mm.length);
      const fronts = data.flashcards.map((f) => normalizeForCompare(f.front));
      expect(new Set(fronts).size).toBe(fronts.length);
    }
  });
});
