import { LIMITS, StudyDataSchema, type MindMapNode } from '@notes-jpg/shared';
import { describe, expect, it } from 'vitest';
import { AiOutputError, buildMindMap, clip, normalizeStudyData } from '../src/ai/normalize.js';
import type { ExpectedPage } from '../src/upload/prepare.js';
import { aiAnswer } from './helpers.js';

const NOW = new Date('2026-12-15T08:00:00.000Z');
const pages = (n: number): ExpectedPage[] =>
  Array.from({ length: n }, (_, i) => ({ pageNumber: i + 1, sourceName: `page-${i + 1}.jpg` }));

function depth(node: MindMapNode): number {
  return 1 + Math.max(0, ...node.children.map(depth));
}
function count(node: MindMapNode): number {
  return 1 + node.children.reduce((sum, c) => sum + count(c), 0);
}

/** Realistic messy model output: wrong types, junk, duplicates, broken quiz items, bad refs. */
const messy = {
  title: '  Biology:\n Cells & Energy  ',
  subject: 'Biology',
  language: ['English', 'tl', 'Taglish', 'en', '???', 42],
  pages: [
    {
      pageNumber: '2', // string number, out of order
      extractedText: 'Mitochondria → ATP\r\nAng [unclear] ay powerhouse',
      confidence: 'MEDIUM',
      unclearSegments: ['Ang [unclear] ay', 'Ang [unclear] ay', '', 7],
    },
    {
      pageNumber: 1,
      extractedText: 'cell = basic unit of life\u0000',
      confidence: 'very high', // invalid → low
      unclearSegments: null,
    },
    { pageNumber: 1, extractedText: 'duplicate page 1', confidence: 'high', unclearSegments: [] },
  ],
  warnings: [
    { code: 'unclear text', message: 'Some words on page 2 are hard to read.', pageNumber: 2 },
    { code: 'unclear text', message: 'Some words on page 2 are hard to read.', pageNumber: 2 },
    { code: '!!', message: 'Weird code', pageNumber: 99 },
    { code: 'blank_page', message: '' },
  ],
  topics: [
    { key: 'cells', title: 'Cells', summary: 'Basic unit.', keyPoints: ['Unit of life', ''] },
    { key: 'energy', title: '', summary: 'no title → dropped', keyPoints: [] },
    { key: 'mito', title: 'Mitochondria', summary: 42, keyPoints: 'not an array' },
  ],
  definitions: [
    { term: 'Cell', definition: 'Basic unit of life', topicKey: 'cells' },
    { term: 'cell', definition: 'Duplicate term', topicKey: 'cells' },
    { term: 'ATP', definition: '', topicKey: 'mito' },
    { term: 'Mitochondria', definition: 'Powerhouse of the cell', topicKey: 'unknown' },
  ],
  flashcards: [
    { front: 'Basic unit of life?', back: 'Cell', topicKey: 'Cells' }, // title as key
    { front: 'Basic unit of life?', back: 'Cell' },
    { front: '', back: 'orphan' },
  ],
  quiz: [
    {
      question: 'Powerhouse of the cell?',
      choices: ['Nucleus', 'Mitochondria', 'Ribosome', 'Membrane'],
      answerIndex: 1,
      explanation: 'Notes: mitochondria → ATP.',
      topicKey: 'mito',
    },
    { question: 'Bad index', choices: ['A', 'B', 'C', 'D'], answerIndex: 4, explanation: '' },
    { question: 'Negative', choices: ['A', 'B', 'C', 'D'], answerIndex: -1, explanation: '' },
    { question: 'Dup choices', choices: ['Cell', 'cell', 'Atom', 'DNA'], answerIndex: 0 },
    { question: 'Empty choice', choices: ['Cell', '', 'Atom', 'DNA'], answerIndex: 0 },
    { question: 'Too few', choices: ['Only'], answerIndex: 0 },
    { question: 'Float idx', choices: ['A', 'B', 'C', 'D'], answerIndex: 1.5 },
    {
      question: 'String idx ok',
      choices: ['A', 'B', 'C', 'D'],
      answerIndex: '2',
      explanation: 'x',
    },
  ],
  mindMap: [
    { key: 'root', label: 'Biology', parentKey: null },
    { key: 'a', label: 'Cells', parentKey: 'root' },
    { key: 'b', label: 'Mitochondria', parentKey: 'a' },
    { key: 'c', label: 'Loop 1', parentKey: 'd' }, // cycle c↔d, unreachable
    { key: 'd', label: 'Loop 2', parentKey: 'c' },
    { key: 'e', label: '', parentKey: 'root' }, // empty label dropped
  ],
};

describe('normalizeStudyData', () => {
  it('turns a clean answer into schema-valid StudyData with server ids', () => {
    const data = normalizeStudyData(aiAnswer(2), { pages: pages(2), now: NOW });
    expect(StudyDataSchema.safeParse(data).success).toBe(true);
    expect(data.schemaVersion).toBe(1);
    expect(data.createdAt).toBe('2026-12-15T08:00:00.000Z');
    expect(data.updatedAt).toBe(data.createdAt);
    expect(data.pages.map((p) => [p.id, p.sourceName])).toEqual([
      ['p1', 'page-1.jpg'],
      ['p2', 'page-2.jpg'],
    ]);
    expect(data.topics[0]!.id).toBe('t1');
    expect(data.definitions[0]).toMatchObject({ id: 'd1', topicId: 't1' });
    expect(data.quiz[0]).toMatchObject({ id: 'q1', answerIndex: 0, topicId: 't1' });
    expect(data.mindMap).toEqual({
      id: 'm1',
      label: 'Biology',
      children: [
        { id: 'm2', label: 'Cells', children: [{ id: 'm3', label: 'Nucleus', children: [] }] },
      ],
    });
  });

  it('cleans up messy, partly invalid model output', () => {
    const data = normalizeStudyData(messy, { pages: pages(2), now: NOW });
    expect(StudyDataSchema.safeParse(data).success).toBe(true);

    expect(data.title).toBe('Biology: Cells & Energy');
    expect(data.language).toEqual(['en', 'fil']);

    // Pages matched by pageNumber (string "2" accepted), first duplicate wins, junk cleaned.
    expect(data.pages[0]).toMatchObject({
      id: 'p1',
      extractedText: 'cell = basic unit of life',
      confidence: 'low',
      unclearSegments: [],
    });
    expect(data.pages[1]).toMatchObject({
      id: 'p2',
      extractedText: 'Mitochondria → ATP\nAng [unclear] ay powerhouse',
      confidence: 'medium',
      unclearSegments: ['Ang [unclear] ay'],
    });

    expect(data.topics.map((t) => [t.id, t.title, t.summary, t.keyPoints])).toEqual([
      ['t1', 'Cells', 'Basic unit.', ['Unit of life']],
      ['t2', 'Mitochondria', '42', []],
    ]);
    expect(data.definitions).toEqual([
      { id: 'd1', term: 'Cell', definition: 'Basic unit of life', topicId: 't1' },
      { id: 'd2', term: 'Mitochondria', definition: 'Powerhouse of the cell' },
    ]);
    expect(data.flashcards).toEqual([
      { id: 'f1', front: 'Basic unit of life?', back: 'Cell', topicId: 't1' },
    ]);
    expect(data.quiz.map((q) => [q.id, q.question, q.answerIndex, q.topicId])).toEqual([
      ['q1', 'Powerhouse of the cell?', 1, 't2'],
      ['q2', 'String idx ok', 2, undefined],
    ]);
    expect(data.warnings).toEqual([
      {
        code: 'unclear_text',
        message: 'Some words on page 2 are hard to read.',
        pageId: 'p2',
      },
      { code: 'other', message: 'Weird code' },
    ]);
    // Cycle and empty label dropped.
    expect(data.mindMap).toEqual({
      id: 'm1',
      label: 'Biology',
      children: [
        { id: 'm2', label: 'Cells', children: [{ id: 'm3', label: 'Mitochondria', children: [] }] },
      ],
    });
  });

  it('fills pages the model skipped and warns about them', () => {
    const answer = aiAnswer(3);
    answer.pages = [answer.pages[0]!, answer.pages[2]!];
    const data = normalizeStudyData(answer, { pages: pages(3), now: NOW });
    expect(data.pages).toHaveLength(3);
    expect(data.pages[1]).toMatchObject({ id: 'p2', extractedText: '', confidence: 'low' });
    expect(data.warnings[0]).toMatchObject({ code: 'missing_page', pageId: 'p2' });
  });

  it('clips over-long strings and caps collection sizes to LIMITS', () => {
    const answer = aiAnswer(1) as Record<string, unknown>;
    answer.title = 'T'.repeat(500);
    answer.flashcards = Array.from({ length: LIMITS.maxFlashcards + 50 }, (_, i) => ({
      front: `Q${i}`,
      back: 'A'.repeat(LIMITS.mediumText + 100),
    }));
    answer.topics = Array.from({ length: 80 }, (_, i) => ({
      key: `t${i}`,
      title: `Topic ${i}`,
      summary: '',
      keyPoints: Array.from({ length: 40 }, (_, k) => `point ${k}`),
    }));
    const data = normalizeStudyData(answer, { pages: pages(1), now: NOW });
    expect(StudyDataSchema.safeParse(data).success).toBe(true);
    expect(data.title).toHaveLength(LIMITS.title);
    expect(data.flashcards).toHaveLength(LIMITS.maxFlashcards);
    expect(data.flashcards[0]!.back).toHaveLength(LIMITS.mediumText);
    expect(data.topics).toHaveLength(LIMITS.maxTopics);
    expect(data.topics[0]!.keyPoints).toHaveLength(LIMITS.maxKeyPoints);
  });

  it('falls back to a title from the topics or the file name', () => {
    const noTitle = { ...aiAnswer(1), title: '' };
    expect(normalizeStudyData(noTitle, { pages: pages(1) }).title).toBe('Cells');
    const bare = { pages: [], topics: [], mindMap: [] };
    const data = normalizeStudyData(bare, {
      pages: [{ pageNumber: 1, sourceName: 'biology_notes-week1.jpg' }],
    });
    expect(data.title).toBe('biology notes week1');
    expect(data.mindMap).toEqual({ id: 'm1', label: 'biology notes week1', children: [] });
    expect(StudyDataSchema.safeParse(data).success).toBe(true);
  });

  it('throws AiOutputError for output that is not a usable object', () => {
    for (const bad of [null, 'text', [1, 2], { title: 'no pages' }]) {
      expect(() => normalizeStudyData(bad, { pages: pages(1) })).toThrow(AiOutputError);
    }
  });
});

describe('buildMindMap', () => {
  it('adds a synthetic root when the model gives several roots', () => {
    const tree = buildMindMap(
      [
        { key: 'a', label: 'Cells' },
        { key: 'b', label: 'Energy', parentKey: 'missing' },
      ],
      'My Notes',
      [],
    );
    expect(tree.label).toBe('My Notes');
    expect(tree.children.map((c) => c.label)).toEqual(['Cells', 'Energy']);
  });

  it('enforces depth, children and total node limits', () => {
    // A 10-level chain → cut at mindMapMaxDepth.
    const chain = Array.from({ length: 10 }, (_, i) => ({
      key: `n${i}`,
      label: `Level ${i + 1}`,
      parentKey: i === 0 ? null : `n${i - 1}`,
    }));
    expect(depth(buildMindMap(chain, 'x', []))).toBe(LIMITS.mindMapMaxDepth);

    // 30 children under the root → capped.
    const wide = [
      { key: 'r', label: 'Root', parentKey: null },
      ...Array.from({ length: 30 }, (_, i) => ({
        key: `c${i}`,
        label: `Child ${i}`,
        parentKey: 'r',
      })),
    ];
    expect(buildMindMap(wide, 'x', []).children).toHaveLength(LIMITS.maxMindMapChildren);

    // Huge tree → total capped, ids unique.
    const huge: Array<{ key: string; label: string; parentKey: string | null }> = [
      { key: 'r', label: 'Root', parentKey: null },
    ];
    for (let i = 0; i < 20; i++) {
      huge.push({ key: `a${i}`, label: `A${i}`, parentKey: 'r' });
      for (let j = 0; j < 20; j++)
        huge.push({ key: `a${i}b${j}`, label: `B${j}`, parentKey: `a${i}` });
    }
    const tree = buildMindMap(huge, 'x', []);
    expect(count(tree)).toBeLessThanOrEqual(LIMITS.maxMindMapNodes);
    const ids: string[] = [];
    const walk = (n: MindMapNode) => {
      ids.push(n.id);
      n.children.forEach(walk);
    };
    walk(tree);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('falls back to topic titles when the model returned no mind map', () => {
    const tree = buildMindMap([], 'Biology', [
      { id: 't1', title: 'Cells', summary: '', keyPoints: [] },
      { id: 't2', title: 'Energy', summary: '', keyPoints: [] },
    ]);
    expect(tree.label).toBe('Biology');
    expect(tree.children.map((c) => c.label)).toEqual(['Cells', 'Energy']);
  });
});

describe('clip', () => {
  it('never splits a surrogate pair', () => {
    expect(clip('ab😀', 3)).toBe('ab');
    expect(clip('abc', 5)).toBe('abc');
  });
});
