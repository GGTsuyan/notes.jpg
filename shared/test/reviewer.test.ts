import { describe, expect, it } from 'vitest';
import {
  applyCardResult,
  applyTopicMark,
  buildReviewQueue,
  buildReviewTopics,
  emptyProgress,
  nextStep,
  parseStudyProgress,
  recordQuizAttempt,
  recordReviewerRun,
  resetReviewer,
  resumeIndex,
  savedMarks,
  reviewerSessionReducer,
  setHideAnswers,
  setReviewPosition,
  startReviewerSession,
  StudyProgressSchema,
  summarizeProgress,
  summarizeReviewer,
  summarizeReviewerSession,
  UNLINKED_TERMS_ID,
  type Definition,
  type Flashcard,
  type QuizQuestion,
  type StudyProgress,
  type Topic,
} from '../src/index.js';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const fresh = () => emptyProgress('set-test');

const topics: Topic[] = [
  { id: 't1', title: 'Cells', summary: 'The basic unit of life.', keyPoints: ['Membrane', ' '] },
  { id: 't2', title: 'Energy', summary: '', keyPoints: [] }, // only a term → kept
  { id: 't3', title: 'Empty', summary: '  ', keyPoints: [] }, // nothing to read → skipped
  { id: 't4', title: 'Math', summary: 'Area is $\\pi r^2$.', keyPoints: ['$E = mc^2$'] },
];
const definitions: Definition[] = [
  { id: 'd1', term: 'ATP', definition: 'Energy currency.', topicId: 't2' },
  { id: 'd2', term: 'Cell', definition: 'Basic unit.', topicId: 't1' },
  { id: 'd3', term: 'Loose', definition: 'No topic.' },
  { id: 'd4', term: 'Lost', definition: 'Unknown topic.', topicId: 'gone' },
];
const flashcards: Flashcard[] = [
  { id: 'f1', front: 'a', back: 'b', topicId: 't1' },
  { id: 'f2', front: 'a', back: '', topicId: 't1' }, // not studyable
  { id: 'f3', front: 'a', back: 'b', topicId: 't4' },
];
const quiz: QuizQuestion[] = [
  { id: 'q1', question: 'Q?', choices: ['A', 'B'], answerIndex: 0, explanation: '', topicId: 't1' },
];
const data = { topics, definitions, flashcards, quiz };

describe('buildReviewTopics', () => {
  it('uses only what the notes hold, in notes order, with unlinked terms last', () => {
    const list = buildReviewTopics(data);
    expect(list.map((t) => t.id)).toEqual(['t1', 't2', 't4', UNLINKED_TERMS_ID]);
    expect(list[0]).toEqual({
      id: 't1',
      title: 'Cells',
      summary: 'The basic unit of life.',
      keyPoints: ['Membrane'],
      terms: [{ id: 'd2', term: 'Cell', definition: 'Basic unit.' }],
      cards: 1,
      questions: 1,
    });
    expect(list[1]?.terms.map((t) => t.term)).toEqual(['ATP']);
    expect(list[2]).toMatchObject({ summary: 'Area is $\\pi r^2$.', keyPoints: ['$E = mc^2$'] });
    expect(list[3]).toMatchObject({ title: 'Other terms', cards: 0, questions: 0 });
    expect(list[3]?.terms.map((t) => t.id)).toEqual(['d3', 'd4']);
  });

  it('has no "Other terms" item when every term has a topic, and nothing for empty notes', () => {
    expect(
      buildReviewTopics({ ...data, definitions: [definitions[0] as Definition] }).map((t) => t.id),
    ).toEqual(['t1', 't2', 't4']);
    expect(buildReviewTopics({ topics: [], definitions: [], flashcards: [], quiz: [] })).toEqual(
      [],
    );
  });
});

describe('reviewer progress', () => {
  const list = buildReviewTopics(data);

  it('records marks, position and study time, and survives the schema', () => {
    let p = applyTopicMark(fresh(), 't1', 'reviewed', NOW);
    p = applyTopicMark(p, 't2', 'again', NOW);
    p = applyTopicMark(p, 't2', 'reviewed', NOW);
    expect(p.reviewer?.topics.t1).toEqual({
      mark: 'reviewed',
      markedAt: NOW.toISOString(),
      times: 1,
    });
    expect(p.reviewer?.topics.t2?.times).toBe(2);
    expect(p.reviewer?.lastTopicId).toBe('t2');
    expect(p.lastStudiedAt).toBe(NOW.toISOString());
    expect(StudyProgressSchema.safeParse(p).success).toBe(true);
    // Stored and read back (what a reload does).
    expect(parseStudyProgress(JSON.parse(JSON.stringify(p)), 'set-test')).toEqual(p);
  });

  it('keeps progress saved before the reviewer existed', () => {
    const old = JSON.parse(JSON.stringify(applyCardResult(fresh(), 'f1', 'known', NOW)));
    expect(old.reviewer).toBeUndefined();
    expect(parseStudyProgress(old, 'set-test').cards.f1?.box).toBe(1);
  });

  it('saves the position without counting it as study, and the hide setting', () => {
    const p = setReviewPosition(fresh(), 't4');
    expect(p.reviewer?.lastTopicId).toBe('t4');
    expect(p.lastStudiedAt).toBeUndefined();
    expect(setReviewPosition(p, 't4')).toBe(p);
    expect(setHideAnswers(p, true).reviewer?.hideAnswers).toBe(true);
    expect(setHideAnswers(p, false)).toBe(p);
  });

  it('builds queues and resumes at the saved topic', () => {
    let p = applyTopicMark(fresh(), 't2', 'again', NOW);
    p = applyTopicMark(p, UNLINKED_TERMS_ID, 'again', NOW);
    p = applyTopicMark(p, 'gone', 'again', NOW); // removed topic: ignored
    expect(buildReviewQueue(list, p, 'all')).toEqual(['t1', 't2', 't4', UNLINKED_TERMS_ID]);
    expect(buildReviewQueue(list, p, 'again')).toEqual(['t2', UNLINKED_TERMS_ID]);
    const queue = buildReviewQueue(list, setReviewPosition(p, 't4'), 'all');
    expect(resumeIndex(queue, setReviewPosition(p, 't4'))).toBe(2);
    expect(resumeIndex(queue, setReviewPosition(p, 'gone'))).toBe(0);
    expect(resumeIndex(queue, fresh())).toBe(0);
  });

  it('records a finished run and starts the next one from the top', () => {
    let p = setReviewPosition(fresh(), 't4');
    p = recordReviewerRun(p, NOW);
    expect(p.reviewer).toEqual({
      topics: {},
      completedRuns: 1,
      lastCompletedAt: NOW.toISOString(),
    });
    expect(p.lastStudiedAt).toBe(NOW.toISOString());
  });

  it('resets only the reviewer', () => {
    let p: StudyProgress = applyCardResult(fresh(), 'f1', 'learning', NOW);
    p = applyTopicMark(p, 't1', 'again', NOW);
    const r = resetReviewer(p);
    expect(r.reviewer).toBeUndefined();
    expect(r.cards.f1?.lastResult).toBe('learning');
    expect(resetReviewer(r)).toBe(r);
  });

  it('summarizes existing topics only', () => {
    let p = applyTopicMark(fresh(), 't1', 'reviewed', NOW);
    p = applyTopicMark(p, 't4', 'again', NOW);
    p = applyTopicMark(p, 'gone', 'reviewed', NOW);
    p = setReviewPosition(p, 't2');
    expect(summarizeReviewer(list, p)).toEqual({
      total: 4,
      reviewed: 1,
      again: 1,
      unmarked: 2,
      resumeAt: 2,
      completedRuns: 0,
      againTopics: [{ id: 't4', title: 'Math' }],
    });
    // At the first topic there is nothing to "continue at".
    expect(summarizeReviewer(list, setReviewPosition(fresh(), 't1')).resumeAt).toBeNull();
  });
});

describe('reviewer session', () => {
  const ids = ['a', 'b', 'c'];

  it('moves, marks and finishes on the last mark', () => {
    let s = startReviewerSession(ids);
    expect(s).toEqual({ queue: ids, index: 0, marks: {}, done: false });
    expect(reviewerSessionReducer(s, { type: 'prev' })).toBe(s);
    s = reviewerSessionReducer(s, { type: 'mark', mark: 'reviewed' });
    expect(s.index).toBe(1);
    s = reviewerSessionReducer(s, { type: 'next' }); // skip b
    expect(reviewerSessionReducer(s, { type: 'next' })).toBe(s);
    s = reviewerSessionReducer(s, { type: 'mark', mark: 'again' });
    expect(s.done).toBe(true);
    expect(summarizeReviewerSession(s)).toEqual({
      total: 3,
      reviewed: 1,
      again: 1,
      unmarked: 1,
      againIds: ['c'],
    });
    expect(reviewerSessionReducer(s, { type: 'mark', mark: 'reviewed' })).toBe(s);
  });

  it('carries saved marks of its own topics into a resumed read-through', () => {
    let p = applyTopicMark(fresh(), 'a', 'reviewed', NOW);
    p = applyTopicMark(p, 'zz', 'again', NOW); // not in this queue
    let s = startReviewerSession(ids, 1, savedMarks(p));
    expect(s.marks).toEqual({ a: 'reviewed' });
    s = reviewerSessionReducer(s, { type: 'mark', mark: 'again' });
    s = reviewerSessionReducer(s, { type: 'mark', mark: 'reviewed' });
    expect(summarizeReviewerSession(s)).toMatchObject({ reviewed: 2, again: 1, unmarked: 0 });
    expect(reviewerSessionReducer(s, { type: 'restart' }).marks).toEqual({});
  });

  it('jumps, finishes early, restarts and reviews "look again" topics', () => {
    let s = startReviewerSession(ids, 5);
    expect(s.index).toBe(2); // clamped
    s = reviewerSessionReducer(s, { type: 'goto', index: 0 });
    expect(s.index).toBe(0);
    expect(reviewerSessionReducer(s, { type: 'goto', index: 9 })).toBe(s);
    expect(reviewerSessionReducer(s, { type: 'goto', index: 1.5 })).toBe(s);
    s = reviewerSessionReducer(s, { type: 'mark', mark: 'again' });
    expect(reviewerSessionReducer(s, { type: 'reviewAgain' }).queue).toEqual(['a']);
    s = reviewerSessionReducer(s, { type: 'finish' });
    expect(s.done).toBe(true);
    s = reviewerSessionReducer(s, { type: 'reviewAgain' });
    expect(s).toEqual({ queue: ['a'], index: 0, marks: {}, done: false });
    expect(reviewerSessionReducer(s, { type: 'restart' })).toEqual(s);
    expect(startReviewerSession([]).done).toBe(true);
  });
});

describe('nextStep', () => {
  const list = buildReviewTopics(data);
  const step = (p: StudyProgress, d = data, l = list) =>
    nextStep(summarizeProgress(d, p, NOW), summarizeReviewer(l, p));

  it('starts with a read-through, then follows what is due or missed', () => {
    expect(step(fresh())).toEqual({ kind: 'start-reviewer', topics: 4 });
    // No topics: due (new) cards first.
    expect(step(fresh(), { ...data, topics: [], definitions: [] }, [])).toEqual({
      kind: 'due-cards',
      count: 2,
    });
    let p = applyTopicMark(fresh(), 't1', 'again', NOW);
    expect(step(p)).toEqual({ kind: 'due-cards', count: 2 });
    p = applyCardResult(p, 'f1', 'known', NOW);
    p = applyCardResult(p, 'f3', 'known', NOW);
    p = recordQuizAttempt(
      p,
      { at: NOW.toISOString(), mode: 'all', total: 1, correct: 0, incorrectIds: ['q1'] },
      { q1: false },
      NOW,
    );
    expect(step(p)).toEqual({ kind: 'retake-missed', count: 1 });
    p = recordQuizAttempt(
      p,
      { at: NOW.toISOString(), mode: 'all', total: 1, correct: 1, incorrectIds: [] },
      { q1: true },
      NOW,
    );
    expect(step(p)).toEqual({ kind: 'look-again', count: 1 });
    p = applyTopicMark(p, 't1', 'reviewed', NOW);
    expect(step(p)).toEqual({ kind: 'continue-reviewer', at: 1, total: 4 });
    for (const id of ['t2', 't4', UNLINKED_TERMS_ID]) p = applyTopicMark(p, id, 'reviewed', NOW);
    expect(step(p)).toEqual({ kind: 'caught-up' });
  });

  it('suggests the quiz, then cards still learning, and nothing for empty notes', () => {
    let p = applyCardResult(fresh(), 'f1', 'known', NOW);
    p = applyCardResult(p, 'f3', 'known', NOW);
    for (const t of list) p = applyTopicMark(p, t.id, 'reviewed', NOW);
    expect(step(p)).toEqual({ kind: 'take-quiz', count: 1 });
    const noQuiz = { ...data, quiz: [] };
    p = applyCardResult(p, 'f1', 'learning', NOW);
    // "learning" cards are due again right away, so they show up as due.
    expect(step(p, noQuiz)).toEqual({ kind: 'due-cards', count: 1 });
    const empty = { topics: [], definitions: [], flashcards: [], quiz: [] };
    expect(step(fresh(), empty, [])).toEqual({ kind: 'nothing' });
  });
});
