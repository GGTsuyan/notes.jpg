import { describe, expect, it } from 'vitest';
import {
  EXPORT_SCHEMA_VERSION,
  LIMITS,
  MindMapSchema,
  StudyDataSchema,
  countMindMapNodes,
  parseStudyData,
  parseStudyDataDraft,
  type MindMapNode,
  type StudyData,
} from '../src/index.js';

function validStudyData(): StudyData {
  const now = '2026-12-15T10:00:00.000Z';
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    title: 'Biology — Cell Structure',
    subject: 'Biology',
    language: ['en', 'fil'],
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        sourceName: 'biology-notes.jpg',
        extractedText: 'The cell is the basic unit of life.',
        confidence: 'high',
        unclearSegments: [],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cell organelles',
        summary: 'Organelles perform specialised functions.',
        keyPoints: ['Mitochondria produce ATP', 'Ribosomes make proteins'],
      },
    ],
    definitions: [
      { id: 'd1', term: 'Mitochondria', definition: 'Powerhouse of the cell', topicId: 't1' },
    ],
    flashcards: [{ id: 'f1', front: 'What makes ATP?', back: 'Mitochondria' }],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes proteins?',
        choices: ['Ribosome', 'Nucleus', 'Vacuole'],
        answerIndex: 0,
        explanation: 'Ribosomes translate mRNA into proteins.',
        topicId: 't1',
      },
    ],
    mindMap: {
      id: 'root',
      label: 'Cells',
      children: [{ id: 'm1', label: 'Organelles', children: [] }],
    },
    warnings: [{ code: 'unclear_text', message: 'Line 4 was hard to read', pageId: 'p1' }],
  };
}

function chain(depth: number): MindMapNode {
  let node: MindMapNode = { id: `n${depth}`, label: `Level ${depth}`, children: [] };
  for (let d = depth - 1; d >= 1; d--) {
    node = { id: `n${d}`, label: `Level ${d}`, children: [node] };
  }
  return node;
}

describe('StudyDataSchema', () => {
  it('accepts a valid StudyData document', () => {
    const result = parseStudyData(validStudyData());
    expect(result.success).toBe(true);
  });

  it('accepts minimal data with empty collections and no optional fields', () => {
    const data = validStudyData();
    const minimal = {
      ...data,
      subject: undefined,
      language: [],
      pages: [],
      topics: [],
      definitions: [],
      flashcards: [],
      quiz: [],
      warnings: [],
      mindMap: { id: 'root', label: 'Notes', children: [] },
    };
    expect(StudyDataSchema.safeParse(minimal).success).toBe(true);
  });

  it('rejects a wrong schemaVersion', () => {
    expect(parseStudyData({ ...validStudyData(), schemaVersion: 2 }).success).toBe(false);
  });

  it('rejects missing required fields', () => {
    const { title: _title, ...rest } = validStudyData();
    expect(parseStudyData(rest).success).toBe(false);
  });

  it('rejects an empty title and over-long strings', () => {
    expect(parseStudyData({ ...validStudyData(), title: '   ' }).success).toBe(false);
    expect(
      parseStudyData({ ...validStudyData(), title: 'x'.repeat(LIMITS.title + 1) }).success,
    ).toBe(false);
  });

  it('rejects invalid confidence values', () => {
    const data = validStudyData();
    const bad = { ...data, pages: [{ ...data.pages[0], confidence: 'certain' }] };
    expect(parseStudyData(bad).success).toBe(false);
  });

  it('rejects unsafe or over-long ids', () => {
    const data = validStudyData();
    expect(
      parseStudyData({ ...data, flashcards: [{ ...data.flashcards[0], id: '<script>' }] }).success,
    ).toBe(false);
    expect(
      parseStudyData({ ...data, flashcards: [{ ...data.flashcards[0], id: 'a'.repeat(65) }] })
        .success,
    ).toBe(false);
  });

  it('rejects duplicate ids within a collection', () => {
    const data = validStudyData();
    const card = data.flashcards[0]!;
    const result = parseStudyData({ ...data, flashcards: [card, { ...card }] });
    expect(result.success).toBe(false);
  });

  it('rejects quiz questions with too few / too many choices', () => {
    const data = validStudyData();
    const q = data.quiz[0]!;
    expect(parseStudyData({ ...data, quiz: [{ ...q, choices: ['Only one'] }] }).success).toBe(
      false,
    );
    expect(
      parseStudyData({
        ...data,
        quiz: [{ ...q, choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
      }).success,
    ).toBe(false);
  });

  it('rejects an answerIndex outside the choices', () => {
    const data = validStudyData();
    const q = data.quiz[0]!;
    expect(parseStudyData({ ...data, quiz: [{ ...q, answerIndex: 3 }] }).success).toBe(false);
    expect(parseStudyData({ ...data, quiz: [{ ...q, answerIndex: -1 }] }).success).toBe(false);
  });

  it('rejects invalid timestamps', () => {
    expect(parseStudyData({ ...validStudyData(), createdAt: 'yesterday' }).success).toBe(false);
  });

  it('rejects non-object input', () => {
    expect(parseStudyData(null).success).toBe(false);
    expect(parseStudyData('{}').success).toBe(false);
  });
});

describe('MindMapSchema', () => {
  it('accepts a tree at the maximum depth', () => {
    expect(MindMapSchema.safeParse(chain(LIMITS.mindMapMaxDepth)).success).toBe(true);
  });

  it('rejects a tree deeper than the limit', () => {
    expect(MindMapSchema.safeParse(chain(LIMITS.mindMapMaxDepth + 1)).success).toBe(false);
  });

  it('does not overflow the stack on hostile deeply nested input', () => {
    expect(MindMapSchema.safeParse(chain(10_000)).success).toBe(false);
  });

  it('rejects trees with too many nodes', () => {
    const wide = (prefix: string, n: number): MindMapNode[] =>
      Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, label: 'x', children: [] }));
    const root: MindMapNode = {
      id: 'root',
      label: 'Root',
      children: wide('a', 20).map((c) => ({ ...c, children: wide(`${c.id}-`, 20) })),
    };
    // 1 + 20 + 400 = 421 nodes > maxMindMapNodes
    expect(MindMapSchema.safeParse(root).success).toBe(false);
  });
});

describe('StudyDataDraftSchema (editor drafts)', () => {
  it('accepts empty required text that the strict schema rejects', () => {
    const data = validStudyData();
    data.title = '';
    data.topics[0]!.keyPoints[0] = '';
    data.flashcards[0]!.front = '  ';
    data.quiz[0]!.choices[1] = '';
    data.mindMap.children[0]!.label = '';
    expect(parseStudyData(data).success).toBe(false);
    expect(parseStudyDataDraft(data).success).toBe(true);
  });

  it('still enforces structure, limits, ids and answerIndex', () => {
    const tooLong = validStudyData();
    tooLong.flashcards[0]!.front = 'x'.repeat(LIMITS.mediumText + 1);
    expect(parseStudyDataDraft(tooLong).success).toBe(false);

    const badAnswer = validStudyData();
    badAnswer.quiz[0]!.answerIndex = 3;
    expect(parseStudyDataDraft(badAnswer).success).toBe(false);

    const oneChoice = validStudyData();
    oneChoice.quiz[0]!.choices = ['only'];
    oneChoice.quiz[0]!.answerIndex = 0;
    expect(parseStudyDataDraft(oneChoice).success).toBe(false);

    const dup = validStudyData();
    dup.flashcards.push({ ...dup.flashcards[0]! });
    expect(parseStudyDataDraft(dup).success).toBe(false);

    const badId = validStudyData();
    badId.topics[0]!.id = 'has space';
    expect(parseStudyDataDraft(badId).success).toBe(false);

    const deep = validStudyData();
    deep.mindMap = chain(LIMITS.mindMapMaxDepth + 1);
    expect(parseStudyDataDraft(deep).success).toBe(false);
  });

  it('counts mind map nodes', () => {
    expect(countMindMapNodes(validStudyData().mindMap)).toBe(2);
    expect(countMindMapNodes(chain(5))).toBe(5);
  });
});
