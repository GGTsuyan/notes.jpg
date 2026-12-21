import {
  capNewest,
  PROGRESS_LIMITS,
  type CardResult,
  type FlashcardMode,
  type FlashcardSessionRecord,
  type QuizAttempt,
  type StudyProgress,
} from './progress.js';
import type { Flashcard, QuizQuestion, StudyData, Topic } from './schemas.js';

/**
 * Study engine: flashcard scheduling and queues, flashcard and quiz session reducers, and the
 * progress summary. Everything here is pure and deterministic: time (`now`) and randomness
 * (`rng`) are passed in, so the same inputs always give the same result.
 */

/** A random number source in [0, 1), like `Math.random`. */
export type Rng = () => number;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days until a card comes back, by Leitner box (index = box). "Still learning" puts a card back in
 * box 0 (due again now); each "Know it" moves it up one box, up to the last.
 */
export const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const;

/** Plain-language description of the schedule, for the UI. */
export const SCHEDULE_DESCRIPTION =
  'Cards you mark "Still learning" come back right away. Each time you mark a card "Know it", ' +
  'it waits longer before coming back: 1 day, then 3, 7, 14 and 30 days.';

// ---------------------------------------------------------------------------------------------
// Item helpers

const isBlank = (s: string | undefined) => !s || s.trim() === '';

/** A card can be studied when both sides have text. */
export function isStudyableCard(card: Flashcard): boolean {
  return !isBlank(card.front) && !isBlank(card.back);
}

/** A question can be studied when it has text, at least two non-empty choices and a valid answer. */
export function isStudyableQuestion(q: QuizQuestion): boolean {
  return (
    !isBlank(q.question) &&
    q.choices.length >= 2 &&
    q.choices.every((c) => !isBlank(c)) &&
    Number.isInteger(q.answerIndex) &&
    q.answerIndex >= 0 &&
    q.answerIndex < q.choices.length
  );
}

/** Title of a topic by id, or null when the id is missing or no longer resolves. */
export function topicTitle(topics: readonly Topic[], topicId: string | undefined): string | null {
  if (!topicId) return null;
  const topic = topics.find((t) => t.id === topicId);
  return topic && !isBlank(topic.title) ? topic.title : null;
}

// ---------------------------------------------------------------------------------------------
// Scheduling

/** Records one flashcard answer (Leitner box, counts, due date). */
export function applyCardResult(
  progress: StudyProgress,
  cardId: string,
  result: CardResult,
  now: Date,
): StudyProgress {
  const at = now.toISOString();
  const prev = progress.cards[cardId];
  const box = result === 'known' ? Math.min((prev?.box ?? 0) + 1, PROGRESS_LIMITS.maxBox) : 0;
  const days = INTERVAL_DAYS[box] ?? 0;
  return {
    ...progress,
    cards: {
      ...progress.cards,
      [cardId]: {
        box,
        lastResult: result,
        seen: (prev?.seen ?? 0) + 1,
        knownCount: (prev?.knownCount ?? 0) + (result === 'known' ? 1 : 0),
        learningCount: (prev?.learningCount ?? 0) + (result === 'learning' ? 1 : 0),
        lastReviewedAt: at,
        dueAt: new Date(now.getTime() + days * DAY_MS).toISOString(),
      },
    },
    lastStudiedAt: at,
  };
}

/** Fisher–Yates shuffle; returns a new array and leaves `list` untouched. */
export function shuffle<T>(list: readonly T[], rng: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

function isDue(progress: StudyProgress, id: string, nowMs: number): boolean {
  const entry = progress.cards[id];
  return !entry || Date.parse(entry.dueAt) <= nowMs;
}

export interface QueueOptions {
  shuffle?: boolean;
  /** Used only when `shuffle` is set. Defaults to Math.random. */
  rng?: Rng;
}

/**
 * Card ids to study, in order.
 * - `all`: every card; still learning first, then new, then due, then the rest by due date.
 * - `learning`: cards last marked "Still learning".
 * - `due`: new cards and cards whose due date has passed, the most struggled-with first.
 * Cards with an empty side are skipped; progress of removed cards is ignored.
 */
export function buildFlashcardQueue(
  cards: readonly Flashcard[],
  progress: StudyProgress,
  mode: FlashcardMode,
  now: Date,
  options: QueueOptions = {},
): string[] {
  const nowMs = now.getTime();
  const usable = cards.filter(isStudyableCard);
  let ids: string[];
  if (mode === 'learning') {
    ids = usable.filter((c) => progress.cards[c.id]?.lastResult === 'learning').map((c) => c.id);
  } else if (mode === 'due') {
    const due = usable.filter((c) => isDue(progress, c.id, nowMs));
    // Array.prototype.sort is stable: equal counts keep the notes order.
    ids = due
      .map((c) => ({ id: c.id, struggle: progress.cards[c.id]?.learningCount ?? 0 }))
      .sort((a, b) => b.struggle - a.struggle)
      .map((x) => x.id);
  } else {
    const rank = (c: Flashcard): number => {
      const entry = progress.cards[c.id];
      if (!entry) return 1;
      if (entry.lastResult === 'learning') return 0;
      return Date.parse(entry.dueAt) <= nowMs ? 2 : 3;
    };
    ids = usable
      .map((c) => ({ id: c.id, rank: rank(c), due: Date.parse(progress.cards[c.id]?.dueAt ?? '') }))
      .sort((a, b) => a.rank - b.rank || (a.rank >= 2 ? a.due - b.due : 0))
      .map((x) => x.id);
  }
  return options.shuffle ? shuffle(ids, options.rng ?? Math.random) : ids;
}

// ---------------------------------------------------------------------------------------------
// Flashcard session

export interface FlashcardSessionState {
  queue: string[];
  index: number;
  flipped: boolean;
  results: Record<string, CardResult>;
  done: boolean;
}

export type FlashcardSessionAction =
  | { type: 'flip' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'mark'; result: CardResult }
  | { type: 'restart' }
  | { type: 'reviewLearning' };

export function startFlashcardSession(ids: readonly string[]): FlashcardSessionState {
  return { queue: [...ids], index: 0, flipped: false, results: {}, done: ids.length === 0 };
}

export function flashcardSessionReducer(
  state: FlashcardSessionState,
  action: FlashcardSessionAction,
): FlashcardSessionState {
  const last = state.queue.length - 1;
  switch (action.type) {
    case 'flip':
      return state.done ? state : { ...state, flipped: !state.flipped };
    case 'next':
      if (state.done || state.index >= last) return state;
      return { ...state, index: state.index + 1, flipped: false };
    case 'prev':
      if (state.done || state.index <= 0) return state;
      return { ...state, index: state.index - 1, flipped: false };
    case 'mark': {
      const id = state.queue[state.index];
      if (state.done || id === undefined) return state;
      const results = { ...state.results, [id]: action.result };
      if (state.index >= last) return { ...state, results, flipped: false, done: true };
      return { ...state, results, index: state.index + 1, flipped: false };
    }
    case 'restart':
      return startFlashcardSession(state.queue);
    case 'reviewLearning': {
      const ids = state.queue.filter((id) => state.results[id] === 'learning');
      return ids.length === 0 ? state : startFlashcardSession(ids);
    }
  }
}

export interface FlashcardSessionSummary {
  completed: number;
  known: number;
  learning: number;
}

export function summarizeSession(state: FlashcardSessionState): FlashcardSessionSummary {
  const values = state.queue
    .map((id) => state.results[id])
    .filter((r): r is CardResult => r !== undefined);
  return {
    completed: values.length,
    known: values.filter((r) => r === 'known').length,
    learning: values.filter((r) => r === 'learning').length,
  };
}

/** Appends a finished flashcard session (keeps the newest PROGRESS_LIMITS.maxFlashcardSessions). */
export function recordFlashcardSession(
  progress: StudyProgress,
  record: FlashcardSessionRecord,
): StudyProgress {
  return {
    ...progress,
    flashcardSessions: capNewest(
      [...progress.flashcardSessions, record],
      PROGRESS_LIMITS.maxFlashcardSessions,
    ),
    lastStudiedAt: record.at,
  };
}

// ---------------------------------------------------------------------------------------------
// Quiz

export interface QuizAnswer {
  choice: number;
  correct: boolean;
}

export interface QuizState {
  order: string[];
  index: number;
  selected: number | null;
  submitted: boolean;
  answers: Record<string, QuizAnswer>;
  done: boolean;
}

export type QuizAction =
  | { type: 'select'; index: number }
  /** `answerIndex` is the correct choice of the current question. */
  | { type: 'submit'; answerIndex: number }
  | { type: 'next' }
  | { type: 'restart' }
  | { type: 'retakeIncorrect' };

export function startQuiz(ids: readonly string[]): QuizState {
  return {
    order: [...ids],
    index: 0,
    selected: null,
    submitted: false,
    answers: {},
    done: ids.length === 0,
  };
}

export function quizReducer(state: QuizState, action: QuizAction): QuizState {
  switch (action.type) {
    case 'select':
      if (state.done || state.submitted || action.index < 0) return state;
      return { ...state, selected: action.index };
    case 'submit': {
      const id = state.order[state.index];
      if (state.done || state.submitted || state.selected === null || id === undefined) {
        return state;
      }
      return {
        ...state,
        submitted: true,
        answers: {
          ...state.answers,
          [id]: { choice: state.selected, correct: state.selected === action.answerIndex },
        },
      };
    }
    case 'next':
      if (state.done || !state.submitted) return state;
      if (state.index >= state.order.length - 1) return { ...state, done: true };
      return { ...state, index: state.index + 1, selected: null, submitted: false };
    case 'restart':
      return startQuiz(state.order);
    case 'retakeIncorrect': {
      const ids = state.order.filter((id) => state.answers[id]?.correct === false);
      return ids.length === 0 ? state : startQuiz(ids);
    }
  }
}

export interface QuizScore {
  total: number;
  correct: number;
  incorrectIds: string[];
}

/** Score of a quiz run, counting only questions that still exist. */
export function scoreQuiz(state: QuizState, questions: readonly QuizQuestion[]): QuizScore {
  const existing = new Set(questions.map((q) => q.id));
  const ids = state.order.filter((id) => existing.has(id));
  return {
    total: ids.length,
    correct: ids.filter((id) => state.answers[id]?.correct === true).length,
    incorrectIds: ids.filter((id) => state.answers[id]?.correct === false),
  };
}

/** Per-question results of a quiz run (question id → answered correctly). */
export function quizResults(state: QuizState): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const id of state.order) {
    const answer = state.answers[id];
    if (answer) out[id] = answer.correct;
  }
  return out;
}

/** Records a finished quiz attempt: per-question stats and the attempt (capped, newest kept). */
export function recordQuizAttempt(
  progress: StudyProgress,
  attempt: QuizAttempt,
  perQuestion: Readonly<Record<string, boolean>>,
  now: Date,
): StudyProgress {
  const at = now.toISOString();
  const questions = { ...progress.questions };
  for (const [id, correct] of Object.entries(perQuestion)) {
    const prev = questions[id];
    questions[id] = {
      correct: (prev?.correct ?? 0) + (correct ? 1 : 0),
      incorrect: (prev?.incorrect ?? 0) + (correct ? 0 : 1),
      lastCorrect: correct,
      lastAnsweredAt: at,
    };
  }
  return {
    ...progress,
    questions,
    quizAttempts: capNewest([...progress.quizAttempts, attempt], PROGRESS_LIMITS.maxQuizAttempts),
    lastStudiedAt: at,
  };
}

/** Ids (in quiz order) of studyable questions whose last answer was wrong. */
export function incorrectQuestionIds(
  progress: StudyProgress,
  quiz: readonly QuizQuestion[],
): string[] {
  return quiz
    .filter((q) => isStudyableQuestion(q) && progress.questions[q.id]?.lastCorrect === false)
    .map((q) => q.id);
}

// ---------------------------------------------------------------------------------------------
// Summary for the study dashboard

export interface ProgressSummary {
  flashcards: { total: number; known: number; learning: number; unseen: number; due: number };
  quiz: {
    total: number;
    attempts: number;
    best: QuizAttempt | null;
    latest: QuizAttempt | null;
    lastIncorrect: number;
  };
  /** Sorted by difficulty (desc), max 5, only topics with something to review. null = "No topic". */
  difficultTopics: Array<{
    topicId: string | null;
    title: string;
    learningCards: number;
    incorrectQuestions: number;
  }>;
  /** Newest first, max 5. */
  recentSessions: FlashcardSessionRecord[];
  lastStudiedAt: string | null;
  focus: { sessions: number; minutes: number };
}

export const NO_TOPIC_TITLE = 'No topic';
const MAX_DIFFICULT_TOPICS = 5;
const MAX_RECENT_SESSIONS = 5;

export function summarizeProgress(
  data: Pick<StudyData, 'flashcards' | 'quiz' | 'topics'>,
  progress: StudyProgress,
  now: Date,
): ProgressSummary {
  const nowMs = now.getTime();
  const cards = data.flashcards.filter(isStudyableCard);
  const questions = data.quiz.filter(isStudyableQuestion);

  let known = 0;
  let learning = 0;
  let unseen = 0;
  let due = 0;
  for (const c of cards) {
    const entry = progress.cards[c.id];
    if (!entry) unseen++;
    else if (entry.lastResult === 'known') known++;
    else learning++;
    if (isDue(progress, c.id, nowMs)) due++;
  }

  const attempts = progress.quizAttempts;
  let best: QuizAttempt | null = null;
  for (const a of attempts) {
    if (a.total <= 0) continue;
    if (!best || a.correct / a.total >= best.correct / best.total) best = a;
  }

  // Difficult topics: unresolvable topic ids count as "No topic".
  const topicIds = new Set(data.topics.map((t) => t.id));
  const keyOf = (topicId: string | undefined) =>
    topicId && topicIds.has(topicId) ? topicId : null;
  const tally = new Map<string | null, { learningCards: number; incorrectQuestions: number }>();
  const bump = (key: string | null, field: 'learningCards' | 'incorrectQuestions') => {
    const entry = tally.get(key) ?? { learningCards: 0, incorrectQuestions: 0 };
    entry[field]++;
    tally.set(key, entry);
  };
  for (const c of cards) {
    if (progress.cards[c.id]?.lastResult === 'learning') bump(keyOf(c.topicId), 'learningCards');
  }
  for (const q of questions) {
    if (progress.questions[q.id]?.lastCorrect === false) {
      bump(keyOf(q.topicId), 'incorrectQuestions');
    }
  }
  const order = (key: string | null) =>
    key === null ? data.topics.length : data.topics.findIndex((t) => t.id === key);
  const difficultTopics = [...tally.entries()]
    .map(([topicId, counts]) => ({
      topicId,
      title:
        topicId === null ? NO_TOPIC_TITLE : (topicTitle(data.topics, topicId) ?? NO_TOPIC_TITLE),
      ...counts,
    }))
    .filter((t) => t.learningCards + t.incorrectQuestions > 0)
    .sort(
      (a, b) =>
        b.learningCards + b.incorrectQuestions - (a.learningCards + a.incorrectQuestions) ||
        order(a.topicId) - order(b.topicId),
    )
    .slice(0, MAX_DIFFICULT_TOPICS);

  return {
    flashcards: { total: cards.length, known, learning, unseen, due },
    quiz: {
      total: questions.length,
      attempts: attempts.length,
      best,
      latest: attempts[attempts.length - 1] ?? null,
      lastIncorrect: incorrectQuestionIds(progress, questions).length,
    },
    difficultTopics,
    recentSessions: progress.flashcardSessions.slice(-MAX_RECENT_SESSIONS).reverse(),
    lastStudiedAt: progress.lastStudiedAt ?? null,
    focus: {
      sessions: progress.focusSessions.length,
      minutes: progress.focusSessions.reduce((sum, s) => sum + s.minutes, 0),
    },
  };
}
