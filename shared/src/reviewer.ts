import type { ReviewerMode, ReviewerProgress, ReviewMark, StudyProgress } from './progress.js';
import type { Definition, StudyData } from './schemas.js';
import { isStudyableCard, isStudyableQuestion, type ProgressSummary } from './study.js';

/**
 * Reviewer: a focused read-through of the notes, one topic at a time, built only from what the
 * study data already holds (topic summary, key points, definitions linked to the topic). Nothing
 * is generated or invented here, and topics carry no page link, so no page is claimed either.
 *
 * Like the rest of the study engine this is pure: time is passed in, nothing is stored here
 * (client/src/state/progressStore.ts stores `StudyProgress.reviewer`).
 */

/**
 * Id of the extra item that gathers definitions not linked to any topic. Real topic ids come from
 * the reading pipeline (`t1`, `t2`, …) or nanoid; a leading underscore keeps this one apart.
 */
export const UNLINKED_TERMS_ID = '_other-terms';
export const UNLINKED_TERMS_TITLE = 'Other terms';

export interface ReviewTerm {
  id: string;
  term: string;
  definition: string;
}

export interface ReviewTopic {
  id: string;
  title: string;
  summary: string;
  keyPoints: string[];
  terms: ReviewTerm[];
  /** Studyable flashcards / quiz questions linked to this topic (0 for "Other terms"). */
  cards: number;
  questions: number;
}

const blank = (s: string | undefined) => !s || s.trim() === '';

const usableTerm = (d: Definition) => !blank(d.term) && !blank(d.definition);

/**
 * The read-through, in notes order. A topic is included when it has a title and something to
 * read (summary, a key point or a term). Definitions whose topic is missing or unknown are
 * gathered at the end under "Other terms".
 */
export function buildReviewTopics(
  data: Pick<StudyData, 'topics' | 'definitions' | 'flashcards' | 'quiz'>,
): ReviewTopic[] {
  const ids = new Set(data.topics.map((t) => t.id));
  const terms = data.definitions.filter(usableTerm);
  const toTerm = (d: Definition): ReviewTerm => ({
    id: d.id,
    term: d.term.trim(),
    definition: d.definition.trim(),
  });
  const cards = data.flashcards.filter(isStudyableCard);
  const questions = data.quiz.filter(isStudyableQuestion);

  const out: ReviewTopic[] = [];
  for (const t of data.topics) {
    if (blank(t.title) || t.id === UNLINKED_TERMS_ID) continue;
    const topic: ReviewTopic = {
      id: t.id,
      title: t.title.trim(),
      summary: t.summary.trim(),
      keyPoints: t.keyPoints.map((k) => k.trim()).filter((k) => k !== ''),
      terms: terms.filter((d) => d.topicId === t.id).map(toTerm),
      cards: cards.filter((c) => c.topicId === t.id).length,
      questions: questions.filter((q) => q.topicId === t.id).length,
    };
    if (topic.summary || topic.keyPoints.length > 0 || topic.terms.length > 0) out.push(topic);
  }
  const unlinked = terms.filter((d) => !d.topicId || !ids.has(d.topicId));
  if (unlinked.length > 0) {
    out.push({
      id: UNLINKED_TERMS_ID,
      title: UNLINKED_TERMS_TITLE,
      summary: '',
      keyPoints: [],
      terms: unlinked.map(toTerm),
      cards: 0,
      questions: 0,
    });
  }
  return out;
}

export function emptyReviewer(): ReviewerProgress {
  return { topics: {}, completedRuns: 0 };
}

function reviewerOf(progress: StudyProgress): ReviewerProgress {
  return progress.reviewer ?? emptyReviewer();
}

/** Topic ids for a read-through: every topic, or those marked "look again". */
export function buildReviewQueue(
  topics: readonly ReviewTopic[],
  progress: StudyProgress,
  mode: ReviewerMode,
): string[] {
  const marks = reviewerOf(progress).topics;
  return topics.filter((t) => mode === 'all' || marks[t.id]?.mark === 'again').map((t) => t.id);
}

/** Where to start reading: the saved position when it is in the queue, else the first topic. */
export function resumeIndex(queue: readonly string[], progress: StudyProgress): number {
  const id = progress.reviewer?.lastTopicId;
  const i = id ? queue.indexOf(id) : -1;
  return i < 0 ? 0 : i;
}

// ---------------------------------------------------------------------------------------------
// Progress updates

/** Records a mark on a topic; also saves the position and the study time. */
export function applyTopicMark(
  progress: StudyProgress,
  topicId: string,
  mark: ReviewMark,
  now: Date,
): StudyProgress {
  const at = now.toISOString();
  const reviewer = reviewerOf(progress);
  const prev = reviewer.topics[topicId];
  return {
    ...progress,
    reviewer: {
      ...reviewer,
      topics: {
        ...reviewer.topics,
        [topicId]: { mark, markedAt: at, times: (prev?.times ?? 0) + 1 },
      },
      lastTopicId: topicId,
    },
    lastStudiedAt: at,
  };
}

/** Saves the reading position only (navigating isn't studying: lastStudiedAt is untouched). */
export function setReviewPosition(progress: StudyProgress, topicId: string): StudyProgress {
  const reviewer = reviewerOf(progress);
  if (reviewer.lastTopicId === topicId) return progress;
  return { ...progress, reviewer: { ...reviewer, lastTopicId: topicId } };
}

export function setHideAnswers(progress: StudyProgress, hide: boolean): StudyProgress {
  const reviewer = reviewerOf(progress);
  if ((reviewer.hideAnswers ?? false) === hide) return progress;
  return { ...progress, reviewer: { ...reviewer, hideAnswers: hide } };
}

/** A finished read-through: counted, and the next one starts from the top. */
export function recordReviewerRun(progress: StudyProgress, now: Date): StudyProgress {
  const at = now.toISOString();
  const { lastTopicId: _dropped, ...reviewer } = reviewerOf(progress);
  return {
    ...progress,
    reviewer: { ...reviewer, completedRuns: reviewer.completedRuns + 1, lastCompletedAt: at },
    lastStudiedAt: at,
  };
}

/** Clears the reviewer's marks and position only; cards, quiz and focus progress stay. */
export function resetReviewer(progress: StudyProgress): StudyProgress {
  if (!progress.reviewer) return progress;
  const { reviewer: _dropped, ...rest } = progress;
  return rest;
}

// ---------------------------------------------------------------------------------------------
// Session (one read-through)

export interface ReviewerSessionState {
  queue: string[];
  index: number;
  /** Marks made in this read-through (progress keeps the lasting ones). */
  marks: Record<string, ReviewMark>;
  done: boolean;
}

export type ReviewerSessionAction =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'goto'; index: number }
  | { type: 'mark'; mark: ReviewMark }
  | { type: 'finish' }
  | { type: 'restart' }
  | { type: 'reviewAgain' };

/**
 * Starts a read-through at `index`. `marks` carries saved marks of the queue's topics into a
 * resumed read-through, so its end summary still counts what was marked before a reload.
 */
export function startReviewerSession(
  ids: readonly string[],
  index = 0,
  marks: Readonly<Record<string, ReviewMark>> = {},
): ReviewerSessionState {
  const last = ids.length - 1;
  const kept: Record<string, ReviewMark> = {};
  for (const id of ids) {
    const mark = marks[id];
    if (mark) kept[id] = mark;
  }
  return {
    queue: [...ids],
    index: Math.max(0, Math.min(index, last)),
    marks: kept,
    done: ids.length === 0,
  };
}

/** Saved marks by topic id (for resuming a read-through). */
export function savedMarks(progress: StudyProgress): Record<string, ReviewMark> {
  const out: Record<string, ReviewMark> = {};
  for (const [id, entry] of Object.entries(reviewerOf(progress).topics)) out[id] = entry.mark;
  return out;
}

export function reviewerSessionReducer(
  state: ReviewerSessionState,
  action: ReviewerSessionAction,
): ReviewerSessionState {
  const last = state.queue.length - 1;
  switch (action.type) {
    case 'next':
      if (state.done || state.index >= last) return state;
      return { ...state, index: state.index + 1 };
    case 'prev':
      if (state.done || state.index <= 0) return state;
      return { ...state, index: state.index - 1 };
    case 'goto':
      if (
        state.done ||
        !Number.isInteger(action.index) ||
        action.index < 0 ||
        action.index > last ||
        action.index === state.index
      ) {
        return state;
      }
      return { ...state, index: action.index };
    case 'mark': {
      const id = state.queue[state.index];
      if (state.done || id === undefined) return state;
      const marks = { ...state.marks, [id]: action.mark };
      // Marking the last topic ends the read-through, even if earlier ones were skipped.
      if (state.index >= last) return { ...state, marks, done: true };
      return { ...state, marks, index: state.index + 1 };
    }
    case 'finish':
      return state.done || state.queue.length === 0 ? state : { ...state, done: true };
    case 'restart':
      return startReviewerSession(state.queue);
    case 'reviewAgain': {
      const ids = state.queue.filter((id) => state.marks[id] === 'again');
      return ids.length === 0 ? state : startReviewerSession(ids);
    }
  }
}

export interface ReviewerSessionSummary {
  total: number;
  reviewed: number;
  again: number;
  /** Topics passed over without a mark in this read-through. */
  unmarked: number;
  againIds: string[];
}

export function summarizeReviewerSession(state: ReviewerSessionState): ReviewerSessionSummary {
  const reviewed = state.queue.filter((id) => state.marks[id] === 'reviewed').length;
  const againIds = state.queue.filter((id) => state.marks[id] === 'again');
  return {
    total: state.queue.length,
    reviewed,
    again: againIds.length,
    unmarked: state.queue.length - reviewed - againIds.length,
    againIds,
  };
}

// ---------------------------------------------------------------------------------------------
// Overview

export interface ReviewerSummary {
  total: number;
  reviewed: number;
  again: number;
  /** Topics never marked. */
  unmarked: number;
  /** Saved position (1-based) when a read-through is under way and not at the first topic. */
  resumeAt: number | null;
  completedRuns: number;
  /** Topics marked "look again", in notes order. */
  againTopics: Array<{ id: string; title: string }>;
}

/** Reviewer counts for the overview. Marks of topics that no longer exist are ignored. */
export function summarizeReviewer(
  topics: readonly ReviewTopic[],
  progress: StudyProgress,
): ReviewerSummary {
  const reviewer = reviewerOf(progress);
  let reviewed = 0;
  const againTopics: ReviewerSummary['againTopics'] = [];
  for (const t of topics) {
    const mark = reviewer.topics[t.id]?.mark;
    if (mark === 'reviewed') reviewed++;
    else if (mark === 'again') againTopics.push({ id: t.id, title: t.title });
  }
  const position = reviewer.lastTopicId
    ? topics.findIndex((t) => t.id === reviewer.lastTopicId)
    : -1;
  return {
    total: topics.length,
    reviewed,
    again: againTopics.length,
    unmarked: topics.length - reviewed - againTopics.length,
    resumeAt: position > 0 ? position + 1 : null,
    completedRuns: reviewer.completedRuns,
    againTopics,
  };
}

// ---------------------------------------------------------------------------------------------
// What to study next (Study page)

export type NextStep =
  | { kind: 'start-reviewer'; topics: number }
  | { kind: 'due-cards'; count: number }
  | { kind: 'retake-missed'; count: number }
  | { kind: 'look-again'; count: number }
  | { kind: 'continue-reviewer'; at: number; total: number }
  | { kind: 'take-quiz'; count: number }
  | { kind: 'caught-up' }
  | { kind: 'nothing' };

/**
 * One suggestion for the Study page, from counts the student can see on the same page:
 * 1. Nothing studied yet and there are topics → read through first.
 * 2. Flashcards due → study them (spaced repetition is time-sensitive).
 * 3. Quiz questions missed last time → retake them.
 * 4. Topics flagged "look again" → read those.
 * 5. A read-through under way → continue it.
 * 6. Quiz never taken → take it.
 * Otherwise everything is caught up. (Cards marked "Still learning" are due again at once, so
 * they are covered by step 2.)
 */
export function nextStep(summary: ProgressSummary, reviewer: ReviewerSummary): NextStep {
  const fc = summary.flashcards;
  const quiz = summary.quiz;
  if (fc.total === 0 && quiz.total === 0 && reviewer.total === 0) return { kind: 'nothing' };
  const untouched =
    fc.unseen === fc.total &&
    quiz.attempts === 0 &&
    reviewer.reviewed + reviewer.again === 0 &&
    reviewer.completedRuns === 0 &&
    reviewer.resumeAt === null;
  if (untouched && reviewer.total > 0) return { kind: 'start-reviewer', topics: reviewer.total };
  if (fc.due > 0) return { kind: 'due-cards', count: fc.due };
  if (quiz.lastIncorrect > 0) return { kind: 'retake-missed', count: quiz.lastIncorrect };
  if (reviewer.again > 0) return { kind: 'look-again', count: reviewer.again };
  const started = reviewer.reviewed + reviewer.again > 0 || reviewer.resumeAt !== null;
  if (started && reviewer.unmarked > 0) {
    return { kind: 'continue-reviewer', at: reviewer.resumeAt ?? 1, total: reviewer.total };
  }
  if (quiz.total > 0 && quiz.attempts === 0) return { kind: 'take-quiz', count: quiz.total };
  return { kind: 'caught-up' };
}
