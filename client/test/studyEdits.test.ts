import {
  IdSchema,
  LIMITS,
  countMindMapNodes,
  parseStudyData,
  parseStudyDataDraft,
  type MindMapNode,
  type StudyData,
} from '@notes-jpg/shared';
import { describe, expect, it } from 'vitest';
import { createId } from '../src/lib/files';
import { findIssues, prepareExportData } from '../src/lib/issues';
import {
  applyStudyEdit,
  findNodePath,
  mindMapAbilities,
  type StudyEdit,
} from '../src/state/studyEdits';
import { sampleStudyData } from './fixtures/studyData';

const NOW = '2026-12-16T12:00:00.000Z';
const apply = (data: StudyData, ...edits: StudyEdit[]) =>
  edits.reduce((d, e) => applyStudyEdit(d, e, NOW), data);

/** Every result must stay structurally valid; strict-valid exactly when there are no issues. */
function expectConsistent(data: StudyData) {
  const draft = parseStudyDataDraft(data);
  expect(draft.success, JSON.stringify(draft.error?.issues)).toBe(true);
  expect(parseStudyData(data).success).toBe(findIssues(data).length === 0);
}

describe('applyStudyEdit — document', () => {
  it('sets the title, clips it to the limit and bumps updatedAt', () => {
    const next = apply(sampleStudyData, { type: 'setTitle', title: 'x'.repeat(LIMITS.title + 50) });
    expect(next.title).toHaveLength(LIMITS.title);
    expect(next.updatedAt).toBe(NOW);
    expect(sampleStudyData.title).toBe('Biology Notes: Cells'); // input not mutated
    expectConsistent(next);
  });

  it('allows an empty title in the draft but reports it as an issue', () => {
    const next = apply(sampleStudyData, { type: 'setTitle', title: '   ' });
    expect(findIssues(next).map((i) => i.message)).toEqual(['The document title is empty']);
    expectConsistent(next);
  });

  it('sets and clears the subject', () => {
    const set = apply(sampleStudyData, { type: 'setSubject', subject: 'Science' });
    expect(set.subject).toBe('Science');
    const cleared = apply(set, { type: 'setSubject', subject: ' ' });
    expect('subject' in cleared).toBe(false);
    expectConsistent(cleared);
  });

  it('edits page text (clipped) and ignores unknown pages', () => {
    const next = apply(sampleStudyData, {
      type: 'setPageText',
      pageId: 'p2',
      text: 'Fixed [unclear]',
    });
    expect(next.pages[1]!.extractedText).toBe('Fixed [unclear]');
    const long = apply(sampleStudyData, {
      type: 'setPageText',
      pageId: 'p1',
      text: 'a'.repeat(LIMITS.extractedText + 1),
    });
    expect(long.pages[0]!.extractedText).toHaveLength(LIMITS.extractedText);
    expect(apply(sampleStudyData, { type: 'setPageText', pageId: 'nope', text: 'x' })).toBe(
      sampleStudyData,
    );
  });

  it('dismisses warnings by index', () => {
    const next = apply(sampleStudyData, { type: 'dismissWarning', index: 0 });
    expect(next.warnings).toEqual([]);
    expect(apply(sampleStudyData, { type: 'dismissWarning', index: 5 })).toBe(sampleStudyData);
  });

  it('returns the same object (no updatedAt bump) for no-ops', () => {
    expect(
      apply(sampleStudyData, { type: 'moveItem', collection: 'topics', id: 't1', delta: -1 }),
    ).toBe(sampleStudyData);
    expect(apply(sampleStudyData, { type: 'removeItem', collection: 'quiz', id: 'zz' })).toBe(
      sampleStudyData,
    );
  });
});

describe('applyStudyEdit — topics', () => {
  it('adds, edits, reorders and removes topics', () => {
    let d = apply(sampleStudyData, { type: 'addItem', collection: 'topics', id: 't-new' });
    expect(d.topics.map((t) => t.id)).toEqual(['t1', 't2', 't-new']);
    expect(d.topics[2]).toEqual({ id: 't-new', title: '', summary: '', keyPoints: [] });
    expectConsistent(d);
    d = apply(d, { type: 'updateTopic', id: 't-new', title: 'Transport', summary: 'Diffusion' });
    expect(d.topics[2]).toMatchObject({ title: 'Transport', summary: 'Diffusion' });
    d = apply(d, { type: 'moveItem', collection: 'topics', id: 't-new', delta: -1 });
    expect(d.topics.map((t) => t.id)).toEqual(['t1', 't-new', 't2']);
    d = apply(d, { type: 'removeItem', collection: 'topics', id: 't-new' });
    expect(d.topics.map((t) => t.id)).toEqual(['t1', 't2']);
    expectConsistent(d);
  });

  it('removing a topic clears topicId on definitions, flashcards and quiz', () => {
    let d = apply(
      sampleStudyData,
      { type: 'updateFlashcard', id: 'f1', topicId: 't2' },
      { type: 'updateQuestion', id: 'q1', topicId: 't2' },
    );
    expect(d.flashcards[0]!.topicId).toBe('t2');
    d = apply(d, { type: 'removeItem', collection: 'topics', id: 't2' });
    expect(d.definitions.find((x) => x.id === 'd2')).not.toHaveProperty('topicId');
    expect(d.definitions.find((x) => x.id === 'd1')!.topicId).toBe('t1');
    expect(d.flashcards[0]).not.toHaveProperty('topicId');
    expect(d.quiz[0]).not.toHaveProperty('topicId');
    expectConsistent(d);
  });

  it('uniquifies a duplicate id and rejects an invalid one', () => {
    const d = apply(sampleStudyData, { type: 'addItem', collection: 'topics', id: 't1' });
    expect(d.topics[2]!.id).toBe('t1-2');
    expect(apply(sampleStudyData, { type: 'addItem', collection: 'topics', id: 'bad id!' })).toBe(
      sampleStudyData,
    );
    expectConsistent(d);
  });

  it('stops adding at the topic cap', () => {
    let d = sampleStudyData;
    for (let i = 0; i < LIMITS.maxTopics + 5; i++) {
      d = apply(d, { type: 'addItem', collection: 'topics', id: `x${i}` });
    }
    expect(d.topics).toHaveLength(LIMITS.maxTopics);
    expectConsistent(d);
  });

  it('adds, edits, reorders and removes key points within limits', () => {
    let d = apply(sampleStudyData, { type: 'addKeyPoint', topicId: 't1' });
    expect(d.topics[0]!.keyPoints).toHaveLength(3);
    expect(findIssues(d).map((i) => i.message)).toEqual(['Topic 1: key point 3 is empty']);
    d = apply(d, {
      type: 'updateKeyPoint',
      topicId: 't1',
      index: 2,
      text: 'Cytoplasm is gel-like',
    });
    d = apply(d, { type: 'moveKeyPoint', topicId: 't1', index: 2, delta: -1 });
    expect(d.topics[0]!.keyPoints).toEqual([
      'Plasma membrane controls what enters',
      'Cytoplasm is gel-like',
      'Nucleus holds DNA',
    ]);
    d = apply(d, { type: 'removeKeyPoint', topicId: 't1', index: 0 });
    expect(d.topics[0]!.keyPoints).toEqual(['Cytoplasm is gel-like', 'Nucleus holds DNA']);
    expect(apply(d, { type: 'moveKeyPoint', topicId: 't1', index: 1, delta: 1 })).toBe(d);
    expect(apply(d, { type: 'updateKeyPoint', topicId: 't1', index: 9, text: 'x' })).toBe(d);
    for (let i = 0; i < LIMITS.maxKeyPoints + 3; i++) {
      d = apply(d, { type: 'addKeyPoint', topicId: 't1' });
    }
    expect(d.topics[0]!.keyPoints).toHaveLength(LIMITS.maxKeyPoints);
    expectConsistent(d);
  });
});

describe('applyStudyEdit — definitions and flashcards', () => {
  it('adds, edits, links, reorders and removes definitions', () => {
    let d = apply(sampleStudyData, { type: 'addItem', collection: 'definitions', id: 'd-x' });
    expect(d.definitions[2]).toEqual({ id: 'd-x', term: '', definition: '' });
    expect(findIssues(d)).toHaveLength(2);
    d = apply(d, {
      type: 'updateDefinition',
      id: 'd-x',
      term: 'Osmosis',
      definition: 'Movement of water across a membrane.',
      topicId: 't1',
    });
    expect(d.definitions[2]).toMatchObject({ term: 'Osmosis', topicId: 't1' });
    expect(findIssues(d)).toEqual([]);
    d = apply(d, { type: 'updateDefinition', id: 'd-x', topicId: 'missing-topic' });
    expect(d.definitions[2]).not.toHaveProperty('topicId');
    d = apply(d, { type: 'updateDefinition', id: 'd1', topicId: null });
    expect(d.definitions[0]).not.toHaveProperty('topicId');
    d = apply(d, { type: 'moveItem', collection: 'definitions', id: 'd-x', delta: -1 });
    expect(d.definitions.map((x) => x.id)).toEqual(['d1', 'd-x', 'd2']);
    d = apply(d, { type: 'removeItem', collection: 'definitions', id: 'd1' });
    expect(d.definitions.map((x) => x.id)).toEqual(['d-x', 'd2']);
    expectConsistent(d);
  });

  it('adds, edits, links, reorders and removes flashcards', () => {
    let d = apply(sampleStudyData, { type: 'addItem', collection: 'flashcards', id: 'fc-1' });
    d = apply(d, { type: 'updateFlashcard', id: 'fc-1', front: 'Q', back: 'A', topicId: 't2' });
    expect(d.flashcards[2]).toEqual({ id: 'fc-1', front: 'Q', back: 'A', topicId: 't2' });
    d = apply(d, { type: 'moveItem', collection: 'flashcards', id: 'fc-1', delta: -1 });
    d = apply(d, { type: 'moveItem', collection: 'flashcards', id: 'fc-1', delta: -1 });
    expect(d.flashcards.map((x) => x.id)).toEqual(['fc-1', 'f1', 'f2']);
    expect(apply(d, { type: 'moveItem', collection: 'flashcards', id: 'fc-1', delta: -1 })).toBe(d);
    d = apply(d, { type: 'updateFlashcard', id: 'f1', front: '' });
    expect(findIssues(d)).toEqual([
      {
        section: 'flashcards',
        fieldId: 'edit-card-f1-front',
        message: 'Flashcard 2: front is empty',
      },
    ]);
    expectConsistent(d);
    d = apply(d, { type: 'removeItem', collection: 'flashcards', id: 'f1' });
    expect(findIssues(d)).toEqual([]);
    expectConsistent(d);
  });

  it('clips flashcard text to the schema limit', () => {
    const d = apply(sampleStudyData, {
      type: 'updateFlashcard',
      id: 'f1',
      back: 'b'.repeat(LIMITS.mediumText * 2),
    });
    expect(d.flashcards[0]!.back).toHaveLength(LIMITS.mediumText);
    expectConsistent(d);
  });
});

describe('applyStudyEdit — quiz', () => {
  const q = (d: StudyData) => d.quiz[0]!;

  it('adds a blank question with two empty choices', () => {
    const d = apply(sampleStudyData, { type: 'addItem', collection: 'quiz', id: 'q-new' });
    expect(d.quiz[1]).toEqual({
      id: 'q-new',
      question: '',
      choices: ['', ''],
      answerIndex: 0,
      explanation: '',
    });
    expect(findIssues(d)).toHaveLength(3);
    expectConsistent(d);
  });

  it('edits question, explanation and topic', () => {
    const d = apply(sampleStudyData, {
      type: 'updateQuestion',
      id: 'q1',
      question: 'Which organelle makes ATP?',
      explanation: '',
      topicId: 't2',
    });
    expect(q(d)).toMatchObject({
      question: 'Which organelle makes ATP?',
      explanation: '',
      topicId: 't2',
    });
    expectConsistent(d);
  });

  it('chooses the correct answer only within range', () => {
    const d = apply(sampleStudyData, { type: 'setAnswer', questionId: 'q1', index: 2 });
    expect(q(d).answerIndex).toBe(2);
    expect(apply(d, { type: 'setAnswer', questionId: 'q1', index: 3 })).toBe(d);
    expect(apply(d, { type: 'setAnswer', questionId: 'q1', index: -1 })).toBe(d);
  });

  it('keeps answerIndex on the same choice when an earlier choice is removed', () => {
    // choices: Nucleus, Mitochondrion (correct), Ribosome
    const d = apply(sampleStudyData, { type: 'removeChoice', questionId: 'q1', index: 0 });
    expect(q(d).choices).toEqual(['Mitochondrion', 'Ribosome']);
    expect(q(d).answerIndex).toBe(0);
    expectConsistent(d);
  });

  it('keeps answerIndex when a later choice is removed', () => {
    const d = apply(sampleStudyData, { type: 'removeChoice', questionId: 'q1', index: 2 });
    expect(q(d).choices).toEqual(['Nucleus', 'Mitochondrion']);
    expect(q(d).answerIndex).toBe(1);
  });

  it('falls back to the first choice when the correct one is removed', () => {
    const d = apply(sampleStudyData, { type: 'removeChoice', questionId: 'q1', index: 1 });
    expect(q(d).choices).toEqual(['Nucleus', 'Ribosome']);
    expect(q(d).answerIndex).toBe(0);
    expectConsistent(d);
  });

  it('keeps answerIndex valid when the last choice is correct and removed', () => {
    let d = apply(sampleStudyData, { type: 'setAnswer', questionId: 'q1', index: 2 });
    d = apply(d, { type: 'removeChoice', questionId: 'q1', index: 2 });
    expect(q(d).answerIndex).toBeLessThan(q(d).choices.length);
    expectConsistent(d);
  });

  it('never goes below 2 or above 6 choices', () => {
    let d = apply(sampleStudyData, { type: 'removeChoice', questionId: 'q1', index: 0 });
    expect(q(d).choices).toHaveLength(2);
    expect(apply(d, { type: 'removeChoice', questionId: 'q1', index: 0 })).toBe(d);
    for (let i = 0; i < 10; i++) d = apply(d, { type: 'addChoice', questionId: 'q1' });
    expect(q(d).choices).toHaveLength(LIMITS.maxChoices);
    expectConsistent(d);
  });

  it('moves choices and the answer follows the correct choice', () => {
    // Move the correct choice (index 1) down → it becomes index 2.
    let d = apply(sampleStudyData, { type: 'moveChoice', questionId: 'q1', index: 1, delta: 1 });
    expect(q(d).choices).toEqual(['Nucleus', 'Ribosome', 'Mitochondrion']);
    expect(q(d).answerIndex).toBe(2);
    // Move a neighbour across the correct choice → answer index shifts the other way.
    d = apply(d, { type: 'moveChoice', questionId: 'q1', index: 1, delta: 1 });
    expect(q(d).choices).toEqual(['Nucleus', 'Mitochondrion', 'Ribosome']);
    expect(q(d).answerIndex).toBe(1);
    // Moving an unrelated choice keeps the index.
    d = apply(d, { type: 'moveChoice', questionId: 'q1', index: 0, delta: 1 });
    expect(q(d).choices[q(d).answerIndex]).toBe('Mitochondrion');
    expect(apply(d, { type: 'moveChoice', questionId: 'q1', index: 2, delta: 1 })).toBe(d);
    expectConsistent(d);
  });

  it('edits a choice (clipped to the short text limit)', () => {
    const d = apply(sampleStudyData, {
      type: 'updateChoice',
      questionId: 'q1',
      index: 0,
      text: 'n'.repeat(LIMITS.shortText + 10),
    });
    expect(q(d).choices[0]).toHaveLength(LIMITS.shortText);
    expect(apply(d, { type: 'updateChoice', questionId: 'q1', index: 7, text: 'x' })).toBe(d);
  });
});

/** A straight chain of `depth` nodes below the root's first child. */
function deepMap(depth: number): MindMapNode {
  let node: MindMapNode = { id: `n${depth}`, label: `L${depth}`, children: [] };
  for (let d = depth - 1; d >= 1; d--) node = { id: `n${d}`, label: `L${d}`, children: [node] };
  return node;
}

describe('applyStudyEdit — mind map', () => {
  it('renames, adds children and siblings, moves and removes nodes', () => {
    let d = apply(sampleStudyData, { type: 'renameNode', nodeId: 'm0', label: 'The cell' });
    expect(d.mindMap.label).toBe('The cell');
    d = apply(d, { type: 'addChildNode', parentId: 'm2', id: 'm21' });
    expect(d.mindMap.children[1]!.children).toEqual([{ id: 'm21', label: '', children: [] }]);
    d = apply(d, { type: 'renameNode', nodeId: 'm21', label: 'ATP' });
    d = apply(d, { type: 'addSiblingNode', nodeId: 'm1', id: 'm15' });
    expect(d.mindMap.children.map((c) => c.id)).toEqual(['m1', 'm15', 'm2']);
    d = apply(d, { type: 'moveNode', nodeId: 'm2', delta: -1 });
    expect(d.mindMap.children.map((c) => c.id)).toEqual(['m1', 'm2', 'm15']);
    expect(findIssues(d).map((i) => i.fieldId)).toEqual(['edit-node-m15']);
    d = apply(d, { type: 'removeNode', nodeId: 'm1' }); // removes its subtree (m11) too
    expect(findNodePath(d.mindMap, 'm11')).toBeNull();
    expect(countMindMapNodes(d.mindMap)).toBe(4);
    expectConsistent(d);
  });

  it('cannot remove, move or add a sibling to the root', () => {
    expect(apply(sampleStudyData, { type: 'removeNode', nodeId: 'm0' })).toBe(sampleStudyData);
    expect(apply(sampleStudyData, { type: 'moveNode', nodeId: 'm0', delta: 1 })).toBe(
      sampleStudyData,
    );
    expect(apply(sampleStudyData, { type: 'addSiblingNode', nodeId: 'm0', id: 'x' })).toBe(
      sampleStudyData,
    );
    expect(mindMapAbilities(sampleStudyData.mindMap, 'm0')).toMatchObject({
      isRoot: true,
      canRemove: false,
      canAddSibling: false,
    });
  });

  it('respects the depth limit', () => {
    const data = { ...sampleStudyData, mindMap: deepMap(LIMITS.mindMapMaxDepth) };
    const deepest = `n${LIMITS.mindMapMaxDepth}`;
    expect(mindMapAbilities(data.mindMap, deepest)).toMatchObject({
      depth: LIMITS.mindMapMaxDepth,
      canAddChild: false,
      addChildReason: 'Deepest level reached (5 levels)',
      canAddSibling: true,
    });
    expect(apply(data, { type: 'addChildNode', parentId: deepest, id: 'x' })).toBe(data);
    expectConsistent(apply(data, { type: 'addSiblingNode', nodeId: deepest, id: 'x' }));
  });

  it('respects the children-per-node limit', () => {
    let d = sampleStudyData;
    for (let i = 0; i < LIMITS.maxMindMapChildren + 5; i++) {
      d = apply(d, { type: 'addChildNode', parentId: 'm0', id: `c${i}` });
    }
    expect(d.mindMap.children).toHaveLength(LIMITS.maxMindMapChildren);
    expect(mindMapAbilities(d.mindMap, 'm0')!.addChildReason).toBe('At most 20 branches per node');
    expect(mindMapAbilities(d.mindMap, 'm1')!.canAddSibling).toBe(false);
    expect(apply(d, { type: 'addSiblingNode', nodeId: 'm1', id: 'z' })).toBe(d);
  });

  it('respects the total node limit', () => {
    let d = sampleStudyData;
    // Fill: root has 2 children; give each of 20 branches up to 20 children until full.
    let n = 0;
    outer: for (let b = 0; b < LIMITS.maxMindMapChildren; b++) {
      const branch = `b${b}`;
      d = apply(d, { type: 'addChildNode', parentId: 'm0', id: branch });
      for (let c = 0; c < LIMITS.maxMindMapChildren; c++) {
        const before = d;
        d = apply(d, { type: 'addChildNode', parentId: branch, id: `${branch}-${c}` });
        if (d === before) break outer;
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(countMindMapNodes(d.mindMap)).toBe(LIMITS.maxMindMapNodes);
    expect(mindMapAbilities(d.mindMap, 'm2')!.addChildReason).toBe('Mind map is full (300 nodes)');
    expect(apply(d, { type: 'addChildNode', parentId: 'm2', id: 'over' })).toBe(d);
    expectConsistent(d);
  });

  it('keeps node ids unique', () => {
    const d = apply(sampleStudyData, { type: 'addChildNode', parentId: 'm0', id: 'm1' });
    expect(d.mindMap.children[2]!.id).toBe('m1-2');
  });
});

describe('client ids', () => {
  it('createId produces unique ids that match IdSchema', () => {
    const ids = new Set<string>();
    for (const prefix of ['t', 'd', 'fc', 'q', 'm']) {
      for (let i = 0; i < 200; i++) {
        const id = createId(prefix);
        expect(IdSchema.safeParse(id).success).toBe(true);
        ids.add(id);
      }
    }
    expect(ids.size).toBe(1000);
  });
});

describe('prepareExportData', () => {
  it('returns trimmed, strictly valid data when there are no issues', () => {
    const d = apply(sampleStudyData, { type: 'setTitle', title: '  Cells  ' });
    const ready = prepareExportData(d);
    expect(ready.ok).toBe(true);
    if (ready.ok) expect(ready.data.title).toBe('Cells');
  });

  it('blocks export and lists the empty fields', () => {
    const d = apply(
      sampleStudyData,
      { type: 'addItem', collection: 'flashcards', id: 'fc-9' },
      { type: 'updateFlashcard', id: 'fc-9', front: 'Front only' },
    );
    const ready = prepareExportData(d);
    expect(ready).toEqual({
      ok: false,
      issues: [
        {
          section: 'flashcards',
          fieldId: 'edit-card-fc-9-back',
          message: 'Flashcard 3: back is empty',
        },
      ],
    });
  });
});

// ---------- property-style test: random edit sequences ----------

/** Small deterministic PRNG (mulberry32) so failures are reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function allNodes(root: MindMapNode): MindMapNode[] {
  const out: MindMapNode[] = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    out.push(n);
    stack.push(...n.children);
  }
  return out;
}

function randomEdit(d: StudyData, r: () => number, blanks: boolean): StudyEdit {
  const int = (n: number) => Math.floor(r() * n);
  const pick = <T>(list: readonly T[]): T | undefined => list[int(list.length)];
  const text = (): string => {
    const k = int(10);
    if (blanks && k === 0) return '';
    if (blanks && k === 1) return '   ';
    if (k === 2) return 'z'.repeat(LIMITS.extractedText + 5); // over every limit → clipped
    return `text ${int(1000)}`;
  };
  const id = (): string => (r() < 0.1 ? 'bad id!' : r() < 0.2 ? 't1' : createId('r'));
  const collection = pick(['topics', 'definitions', 'flashcards', 'quiz'] as const)!;
  const itemId = () => pick(d[collection].map((x) => x.id)) ?? 'missing';
  const topicId = () => pick(d.topics.map((t) => t.id)) ?? 'missing';
  const qId = () => pick(d.quiz.map((q) => q.id)) ?? 'missing';
  const nodeId = () => pick(allNodes(d.mindMap).map((n) => n.id))!;
  const delta = (): -1 | 1 => (r() < 0.5 ? -1 : 1);
  const index = () => int(8) - 1;
  const link = () => (r() < 0.3 ? null : r() < 0.5 ? 'missing' : topicId());

  switch (int(24)) {
    case 0:
      return { type: 'setTitle', title: text() };
    case 1:
      return { type: 'setSubject', subject: text() };
    case 2:
      return { type: 'setPageText', pageId: pick(d.pages.map((p) => p.id)) ?? 'x', text: text() };
    case 3:
      return { type: 'dismissWarning', index: index() };
    case 4:
    case 5:
      return { type: 'addItem', collection, id: id() };
    case 6:
      return { type: 'removeItem', collection, id: itemId() };
    case 7:
      return { type: 'moveItem', collection, id: itemId(), delta: delta() };
    case 8:
      return { type: 'updateTopic', id: topicId(), title: text(), summary: text() };
    case 9:
      return { type: 'addKeyPoint', topicId: topicId() };
    case 10:
      return { type: 'updateKeyPoint', topicId: topicId(), index: index(), text: text() };
    case 11:
      return { type: 'removeKeyPoint', topicId: topicId(), index: index() };
    case 12:
      return { type: 'moveKeyPoint', topicId: topicId(), index: index(), delta: delta() };
    case 13:
      return {
        type: 'updateDefinition',
        id: pick(d.definitions.map((x) => x.id)) ?? 'x',
        term: text(),
        definition: text(),
        topicId: link(),
      };
    case 14:
      return {
        type: 'updateFlashcard',
        id: pick(d.flashcards.map((x) => x.id)) ?? 'x',
        front: text(),
        back: text(),
        topicId: link(),
      };
    case 15:
      return {
        type: 'updateQuestion',
        id: qId(),
        question: text(),
        explanation: text(),
        topicId: link(),
      };
    case 16:
      return { type: 'addChoice', questionId: qId() };
    case 17:
      return { type: 'updateChoice', questionId: qId(), index: index(), text: text() };
    case 18:
      return { type: 'removeChoice', questionId: qId(), index: index() };
    case 19:
      return { type: 'moveChoice', questionId: qId(), index: index(), delta: delta() };
    case 20:
      return { type: 'setAnswer', questionId: qId(), index: index() };
    case 21:
      return { type: 'renameNode', nodeId: nodeId(), label: text() };
    case 22:
      return r() < 0.5
        ? { type: 'addChildNode', parentId: nodeId(), id: id() }
        : { type: 'addSiblingNode', nodeId: nodeId(), id: id() };
    default:
      return r() < 0.5
        ? { type: 'removeNode', nodeId: nodeId() }
        : { type: 'moveNode', nodeId: nodeId(), delta: delta() };
  }
}

/** Fills every empty required field the way a student would before exporting. */
function fillBlanks(d: StudyData): StudyData {
  let out = d;
  for (const issue of findIssues(d)) {
    const m = issue.fieldId;
    let edit: StudyEdit | null = null;
    let match: RegExpMatchArray | null;
    if (m === 'edit-title') edit = { type: 'setTitle', title: 'Filled' };
    else if ((match = m.match(/^edit-topic-(.+)-title$/)))
      edit = { type: 'updateTopic', id: match[1]!, title: 'Filled' };
    else if ((match = m.match(/^edit-topic-(.+)-point-(\d+)$/)))
      edit = {
        type: 'updateKeyPoint',
        topicId: match[1]!,
        index: Number(match[2]),
        text: 'Filled',
      };
    else if ((match = m.match(/^edit-definition-(.+)-term$/)))
      edit = { type: 'updateDefinition', id: match[1]!, term: 'Filled' };
    else if ((match = m.match(/^edit-definition-(.+)-text$/)))
      edit = { type: 'updateDefinition', id: match[1]!, definition: 'Filled' };
    else if ((match = m.match(/^edit-card-(.+)-front$/)))
      edit = { type: 'updateFlashcard', id: match[1]!, front: 'Filled' };
    else if ((match = m.match(/^edit-card-(.+)-back$/)))
      edit = { type: 'updateFlashcard', id: match[1]!, back: 'Filled' };
    else if ((match = m.match(/^edit-question-(.+)-choice-(\d+)$/)))
      edit = {
        type: 'updateChoice',
        questionId: match[1]!,
        index: Number(match[2]),
        text: 'Filled',
      };
    else if ((match = m.match(/^edit-question-(.+)-text$/)))
      edit = { type: 'updateQuestion', id: match[1]!, question: 'Filled' };
    else if ((match = m.match(/^edit-node-(.+)$/)))
      edit = { type: 'renameNode', nodeId: match[1]!, label: 'Filled' };
    if (!edit) throw new Error(`unmapped field ${m}`);
    out = applyStudyEdit(out, edit, NOW);
  }
  return out;
}

describe('random edit sequences (property-style)', () => {
  it('always yield a structurally valid draft; strict-valid exactly when there are no issues', () => {
    const applied = new Set<string>();
    let withIssues = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      let d: StudyData = sampleStudyData;
      for (let step = 0; step < 150; step++) {
        const edit = randomEdit(d, r, true);
        const before = d;
        d = applyStudyEdit(d, edit, NOW);
        if (d !== before) applied.add(edit.type);
        if (findIssues(d).length > 0) withIssues++;
        const draft = parseStudyDataDraft(d);
        if (!draft.success) {
          throw new Error(
            `seed ${seed} step ${step} ${JSON.stringify(edit).slice(0, 200)}: ${JSON.stringify(draft.error.issues)}`,
          );
        }
        expect(parseStudyData(d).success, `seed ${seed} step ${step}`).toBe(
          findIssues(d).length === 0,
        );
      }
      // After filling in every flagged field the draft passes the strict schema and can be exported.
      const filled = fillBlanks(d);
      expect(findIssues(filled)).toEqual([]);
      expect(parseStudyData(filled).success, `seed ${seed} filled`).toBe(true);
      expect(prepareExportData(filled).ok).toBe(true);
    }
    // Sanity: the generator really exercised every kind of edit and produced invalid drafts.
    expect([...applied].sort()).toHaveLength(25);
    expect(withIssues).toBeGreaterThan(100);
  });

  it('without blank text and without adds, the draft always passes parseStudyData', () => {
    for (let seed = 100; seed < 120; seed++) {
      const r = rng(seed);
      let d: StudyData = sampleStudyData;
      for (let step = 0; step < 150; step++) {
        const edit = randomEdit(d, r, false);
        if (edit.type === 'addItem' || edit.type === 'addKeyPoint' || edit.type === 'addChoice')
          continue;
        if (edit.type === 'addChildNode' || edit.type === 'addSiblingNode') continue;
        d = applyStudyEdit(d, edit, NOW);
        expect(parseStudyData(d).success, `seed ${seed} step ${step}`).toBe(true);
      }
    }
  });
});
