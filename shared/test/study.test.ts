import { describe, expect, it } from 'vitest';
import {
  INTERVAL_DAYS,
  PROGRESS_LIMITS,
  SCHEDULE_DESCRIPTION,
  applyCardResult,
  buildFlashcardQueue,
  emptyProgress,
  flashcardSessionReducer,
  incorrectQuestionIds,
  isStudyableQuestion,
  quizReducer,
  quizResults,
  recordFlashcardSession,
  recordQuizAttempt,
  scoreQuiz,
  shuffle,
  startFlashcardSession,
  startQuiz,
  summarizeProgress,
  summarizeSession,
  topicTitle,
  StudyProgressSchema,
  type Flashcard,
  type QuizAttempt,
  type QuizQuestion,
  type StudyProgress,
  type Topic,
} from '../src/index.js';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);

/** Deterministic rng (mulberry32). */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const card = (id: string, topicId?: string): Flashcard => ({
  id,
  front: `Front ${id}`,
  back: `Back ${id}`,
  ...(topicId ? { topicId } : {}),
});

const question = (id: string, answerIndex = 0, topicId?: string): QuizQuestion => ({
  id,
  question: `Question ${id}?`,
  choices: ['A', 'B', 'C'],
  answerIndex,
  explanation: '',
  ...(topicId ? { topicId } : {}),
});

const topics: Topic[] = [
  { id: 't1', title: 'Cells', summary: '', keyPoints: [] },
  { id: 't2', title: 'Energy', summary: '', keyPoints: [] },
];

const fresh = () => emptyProgress('set-test');

describe('applyCardResult (Leitner)', () => {
  it('moves a card up one box on "known" and schedules it by the table', () => {
    let p = applyCardResult(fresh(), 'c1', 'known', NOW);
    expect(p.cards.c1).toMatchObject({ box: 1, lastResult: 'known', seen: 1, knownCount: 1 });
    expect(p.cards.c1?.dueAt).toBe(later(INTERVAL_DAYS[1]).toISOString());
    expect(p.cards.c1?.lastReviewedAt).toBe(NOW.toISOString());
    expect(p.lastStudiedAt).toBe(NOW.toISOString());
    for (let i = 0; i < 6; i++) p = applyCardResult(p, 'c1', 'known', NOW);
    expect(p.cards.c1?.box).toBe(PROGRESS_LIMITS.maxBox);
    expect(p.cards.c1?.dueAt).toBe(later(30).toISOString());
    expect(p.cards.c1?.knownCount).toBe(7);
  });

  it('sends a card back to box 0, due now, on "learning"', () => {
    let p = applyCardResult(fresh(), 'c1', 'known', NOW);
    p = applyCardResult(p, 'c1', 'known', NOW);
    p = applyCardResult(p, 'c1', 'learning', later(5));
    expect(p.cards.c1).toMatchObject({
      box: 0,
      lastResult: 'learning',
      seen: 3,
      knownCount: 2,
      learningCount: 1,
      dueAt: later(5).toISOString(),
    });
  });

  it('does not mutate the input and stays schema-valid', () => {
    const before = fresh();
    const after = applyCardResult(before, 'c1', 'learning', NOW);
    expect(before.cards).toEqual({});
    expect(StudyProgressSchema.safeParse(after).success).toBe(true);
  });

  it('exports a schedule table and description', () => {
    expect(INTERVAL_DAYS).toEqual([0, 1, 3, 7, 14, 30]);
    expect(SCHEDULE_DESCRIPTION).toMatch(/Still learning/);
  });
});

describe('shuffle', () => {
  it('is deterministic for a seed, non-mutating and a permutation', () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const one = shuffle(list, seeded(42));
    const two = shuffle(list, seeded(42));
    expect(one).toEqual(two);
    expect([...one].sort()).toEqual(list);
    expect(list).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(shuffle(list, seeded(7))).not.toEqual(list);
  });

  it('handles empty and single lists', () => {
    expect(shuffle([], seeded(1))).toEqual([]);
    expect(shuffle(['x'], seeded(1))).toEqual(['x']);
  });
});

describe('buildFlashcardQueue', () => {
  const cards = ['a', 'b', 'c', 'd', 'e'].map((id) => card(id));
  // a: known, due in 3 days; b: new; c: learning twice; d: known, overdue; e: learning once.
  function progress(): StudyProgress {
    let p = fresh();
    p = applyCardResult(p, 'a', 'known', later(-1)); // box 1 → due NOW (later(-1)+1 day)
    p = applyCardResult(p, 'a', 'known', NOW); // box 2 → due in 3 days
    p = applyCardResult(p, 'c', 'learning', later(-2));
    p = applyCardResult(p, 'c', 'learning', later(-1));
    p = applyCardResult(p, 'd', 'known', later(-3)); // due 2 days ago
    p = applyCardResult(p, 'e', 'learning', later(-1));
    p = applyCardResult(p, 'gone', 'learning', later(-1)); // removed card
    return p;
  }

  it('all: still learning, then new, then due, then the rest by due date', () => {
    expect(buildFlashcardQueue(cards, progress(), 'all', NOW)).toEqual(['c', 'e', 'b', 'd', 'a']);
  });

  it('learning: only cards last marked still learning, ignoring removed cards', () => {
    expect(buildFlashcardQueue(cards, progress(), 'learning', NOW)).toEqual(['c', 'e']);
  });

  it('due: new and overdue cards, most struggled-with first', () => {
    expect(buildFlashcardQueue(cards, progress(), 'due', NOW)).toEqual(['c', 'e', 'b', 'd']);
  });

  it('skips cards with a blank side', () => {
    const withBlank = [
      ...cards,
      { id: 'x', front: '  ', back: 'B' },
      { id: 'y', front: 'F', back: '' },
    ];
    expect(buildFlashcardQueue(withBlank, fresh(), 'all', NOW)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('shuffles deterministically with an injected rng', () => {
    const one = buildFlashcardQueue(cards, fresh(), 'all', NOW, { shuffle: true, rng: seeded(3) });
    const two = buildFlashcardQueue(cards, fresh(), 'all', NOW, { shuffle: true, rng: seeded(3) });
    expect(one).toEqual(two);
    expect([...one].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('flashcard session reducer', () => {
  it('flips, navigates within bounds and unflips on move', () => {
    let s = startFlashcardSession(['a', 'b', 'c']);
    s = flashcardSessionReducer(s, { type: 'prev' });
    expect(s.index).toBe(0);
    s = flashcardSessionReducer(s, { type: 'flip' });
    expect(s.flipped).toBe(true);
    s = flashcardSessionReducer(s, { type: 'next' });
    expect(s).toMatchObject({ index: 1, flipped: false });
    s = flashcardSessionReducer(s, { type: 'next' });
    s = flashcardSessionReducer(s, { type: 'next' });
    expect(s.index).toBe(2);
    expect(s.done).toBe(false);
    s = flashcardSessionReducer(s, { type: 'prev' });
    expect(s.index).toBe(1);
  });

  it('marks, advances and ends on the last card', () => {
    let s = startFlashcardSession(['a', 'b', 'c']);
    s = flashcardSessionReducer(s, { type: 'flip' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    expect(s).toMatchObject({ index: 1, flipped: false, results: { a: 'known' } });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'learning' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'learning' });
    expect(s.done).toBe(true);
    expect(summarizeSession(s)).toEqual({ completed: 3, known: 1, learning: 2 });
    // Further marks are ignored once done.
    expect(flashcardSessionReducer(s, { type: 'mark', result: 'known' })).toBe(s);
  });

  it('reviewLearning starts a session with only the still-learning cards', () => {
    let s = startFlashcardSession(['a', 'b', 'c']);
    s = flashcardSessionReducer(s, { type: 'mark', result: 'learning' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'learning' });
    s = flashcardSessionReducer(s, { type: 'reviewLearning' });
    expect(s).toEqual({ queue: ['a', 'c'], index: 0, flipped: false, results: {}, done: false });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    // Nothing left to review: no-op.
    expect(flashcardSessionReducer(s, { type: 'reviewLearning' })).toBe(s);
  });

  it('restart clears results and keeps the queue', () => {
    let s = startFlashcardSession(['a', 'b']);
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    s = flashcardSessionReducer(s, { type: 'restart' });
    expect(s).toEqual(startFlashcardSession(['a', 'b']));
  });

  it('re-marking a card after going back overwrites its result', () => {
    let s = startFlashcardSession(['a', 'b']);
    s = flashcardSessionReducer(s, { type: 'mark', result: 'learning' });
    s = flashcardSessionReducer(s, { type: 'prev' });
    s = flashcardSessionReducer(s, { type: 'mark', result: 'known' });
    expect(summarizeSession(s)).toEqual({ completed: 1, known: 1, learning: 0 });
  });

  it('an empty session is done at once', () => {
    expect(startFlashcardSession([]).done).toBe(true);
  });
});

describe('quiz reducer', () => {
  it('select only before submit; submit only with a selection', () => {
    let s = startQuiz(['q1', 'q2']);
    expect(quizReducer(s, { type: 'submit', answerIndex: 1 })).toBe(s);
    s = quizReducer(s, { type: 'select', index: 2 });
    s = quizReducer(s, { type: 'select', index: 1 });
    expect(s.selected).toBe(1);
    expect(s.submitted).toBe(false);
    s = quizReducer(s, { type: 'submit', answerIndex: 1 });
    expect(s.answers.q1).toEqual({ choice: 1, correct: true });
    const locked = quizReducer(s, { type: 'select', index: 0 });
    expect(locked.selected).toBe(1);
    expect(quizReducer(s, { type: 'submit', answerIndex: 0 })).toBe(s);
  });

  it('next requires a submitted answer and ends after the last question', () => {
    let s = startQuiz(['q1', 'q2']);
    expect(quizReducer(s, { type: 'next' })).toBe(s);
    s = quizReducer(s, { type: 'select', index: 0 });
    s = quizReducer(s, { type: 'submit', answerIndex: 0 });
    s = quizReducer(s, { type: 'next' });
    expect(s).toMatchObject({ index: 1, selected: null, submitted: false });
    s = quizReducer(s, { type: 'select', index: 2 });
    s = quizReducer(s, { type: 'submit', answerIndex: 1 });
    s = quizReducer(s, { type: 'next' });
    expect(s.done).toBe(true);
    const questions = [question('q1', 0), question('q2', 1)];
    expect(scoreQuiz(s, questions)).toEqual({ total: 2, correct: 1, incorrectIds: ['q2'] });
    expect(quizResults(s)).toEqual({ q1: true, q2: false });
    // Removed questions are not counted.
    expect(scoreQuiz(s, [question('q1', 0)])).toEqual({ total: 1, correct: 1, incorrectIds: [] });
  });

  it('retakeIncorrect keeps only wrong answers; restart keeps the order', () => {
    let s = startQuiz(['q1', 'q2', 'q3']);
    for (const pick of [0, 2, 1]) {
      s = quizReducer(s, { type: 'select', index: pick });
      s = quizReducer(s, { type: 'submit', answerIndex: 0 });
      s = quizReducer(s, { type: 'next' });
    }
    expect(s.done).toBe(true);
    expect(quizReducer(s, { type: 'retakeIncorrect' })).toEqual(startQuiz(['q2', 'q3']));
    expect(quizReducer(s, { type: 'restart' })).toEqual(startQuiz(['q1', 'q2', 'q3']));
    const perfect = { ...s, answers: { q1: { choice: 0, correct: true } }, order: ['q1'] };
    expect(quizReducer(perfect, { type: 'retakeIncorrect' })).toBe(perfect);
  });
});

describe('quiz progress', () => {
  const attempt = (correct: number, total: number, at = NOW.toISOString()): QuizAttempt => ({
    at,
    mode: 'all',
    total,
    correct,
    incorrectIds: [],
  });

  it('records per-question stats and the attempt', () => {
    let p = recordQuizAttempt(fresh(), attempt(1, 2), { q1: true, q2: false }, NOW);
    p = recordQuizAttempt(p, attempt(2, 2), { q1: true, q2: true }, later(1));
    expect(p.questions.q1).toEqual({
      correct: 2,
      incorrect: 0,
      lastCorrect: true,
      lastAnsweredAt: later(1).toISOString(),
    });
    expect(p.questions.q2).toMatchObject({ correct: 1, incorrect: 1, lastCorrect: true });
    expect(p.quizAttempts).toHaveLength(2);
    expect(p.lastStudiedAt).toBe(later(1).toISOString());
    expect(StudyProgressSchema.safeParse(p).success).toBe(true);
  });

  it('caps attempts and sessions to the newest', () => {
    let p = fresh();
    for (let i = 0; i < PROGRESS_LIMITS.maxQuizAttempts + 5; i++) {
      p = recordQuizAttempt(p, attempt(i, 100), {}, NOW);
      p = recordFlashcardSession(p, {
        at: NOW.toISOString(),
        mode: 'all',
        completed: i,
        known: 0,
        learning: 0,
      });
    }
    expect(p.quizAttempts).toHaveLength(PROGRESS_LIMITS.maxQuizAttempts);
    expect(p.quizAttempts[0]?.correct).toBe(5);
    expect(p.flashcardSessions).toHaveLength(PROGRESS_LIMITS.maxFlashcardSessions);
    expect(p.flashcardSessions.at(-1)?.completed).toBe(PROGRESS_LIMITS.maxQuizAttempts + 4);
  });

  it('incorrectQuestionIds uses the last answer and skips removed or blank questions', () => {
    let p = recordQuizAttempt(fresh(), attempt(0, 3), { q1: false, q2: false, gone: false }, NOW);
    p = recordQuizAttempt(p, attempt(1, 1), { q2: true }, NOW);
    const quiz = [question('q1'), question('q2'), { ...question('q3'), question: ' ' }];
    p = recordQuizAttempt(p, attempt(0, 1), { q3: false }, NOW);
    expect(incorrectQuestionIds(p, quiz)).toEqual(['q1']);
  });

  it('isStudyableQuestion rejects blank text, blank choices and bad answers', () => {
    expect(isStudyableQuestion(question('q'))).toBe(true);
    expect(isStudyableQuestion({ ...question('q'), choices: ['A', ''] })).toBe(false);
    expect(isStudyableQuestion({ ...question('q'), choices: ['A'] })).toBe(false);
    expect(isStudyableQuestion({ ...question('q'), answerIndex: 3 })).toBe(false);
  });
});

describe('topicTitle', () => {
  it('resolves ids and returns null otherwise', () => {
    expect(topicTitle(topics, 't1')).toBe('Cells');
    expect(topicTitle(topics, 'nope')).toBeNull();
    expect(topicTitle(topics, undefined)).toBeNull();
  });
});

describe('summarizeProgress', () => {
  const data = {
    topics,
    flashcards: [card('a', 't1'), card('b', 't1'), card('c', 't2'), card('d'), card('e', 'tX')],
    quiz: [question('q1', 0, 't2'), question('q2', 0, 't2'), question('q3', 0)],
  };

  it('summarises an empty progress', () => {
    const s = summarizeProgress(data, fresh(), NOW);
    expect(s.flashcards).toEqual({ total: 5, known: 0, learning: 0, unseen: 5, due: 5 });
    expect(s.quiz).toEqual({ total: 3, attempts: 0, best: null, latest: null, lastIncorrect: 0 });
    expect(s.difficultTopics).toEqual([]);
    expect(s.recentSessions).toEqual([]);
    expect(s.lastStudiedAt).toBeNull();
    expect(s.focus).toEqual({ sessions: 0, minutes: 0 });
  });

  it('counts only existing items and groups difficult topics', () => {
    let p = fresh();
    p = applyCardResult(p, 'a', 'learning', NOW);
    p = applyCardResult(p, 'b', 'learning', NOW);
    p = applyCardResult(p, 'c', 'known', NOW);
    p = applyCardResult(p, 'e', 'learning', NOW); // unresolved topic → "No topic"
    p = applyCardResult(p, 'removed', 'learning', NOW);
    p = recordQuizAttempt(
      p,
      { at: later(-2).toISOString(), mode: 'all', total: 4, correct: 3, incorrectIds: [] },
      { q1: false, q2: false, q3: false, removed: false },
      NOW,
    );
    p = recordQuizAttempt(
      p,
      { at: later(-1).toISOString(), mode: 'all', total: 4, correct: 3, incorrectIds: [] },
      {},
      NOW,
    );
    p = recordQuizAttempt(
      p,
      { at: NOW.toISOString(), mode: 'incorrect', total: 2, correct: 1, incorrectIds: [] },
      {},
      NOW,
    );
    p = {
      ...p,
      focusSessions: [
        { at: NOW.toISOString(), minutes: 25 },
        { at: NOW.toISOString(), minutes: 10 },
      ],
    };
    for (let i = 0; i < 7; i++) {
      p = recordFlashcardSession(p, {
        at: later(i).toISOString(),
        mode: 'due',
        completed: i,
        known: 0,
        learning: 0,
      });
    }

    const s = summarizeProgress(data, p, later(0.5));
    expect(s.flashcards).toEqual({ total: 5, known: 1, learning: 3, unseen: 1, due: 4 });
    expect(s.quiz.total).toBe(3);
    expect(s.quiz.attempts).toBe(3);
    expect(s.quiz.best?.at).toBe(later(-1).toISOString()); // tie → latest
    expect(s.quiz.latest?.mode).toBe('incorrect');
    expect(s.quiz.lastIncorrect).toBe(3);
    expect(s.difficultTopics).toEqual([
      { topicId: 't1', title: 'Cells', learningCards: 2, incorrectQuestions: 0 },
      { topicId: 't2', title: 'Energy', learningCards: 0, incorrectQuestions: 2 },
      { topicId: null, title: 'No topic', learningCards: 1, incorrectQuestions: 1 },
    ]);
    expect(s.recentSessions.map((r) => r.completed)).toEqual([6, 5, 4, 3, 2]);
    expect(s.lastStudiedAt).toBe(later(6).toISOString());
    expect(s.focus).toEqual({ sessions: 2, minutes: 35 });
  });

  it('ignores attempts with no questions when picking the best', () => {
    const p = recordQuizAttempt(
      fresh(),
      { at: NOW.toISOString(), mode: 'all', total: 0, correct: 0, incorrectIds: [] },
      {},
      NOW,
    );
    expect(summarizeProgress(data, p, NOW).quiz.best).toBeNull();
  });
});
