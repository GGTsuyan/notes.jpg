// Must run before any schema is created (Zod jitless in browsers, D82).
import './csp.js';
import { z } from 'zod';
import { IdSchema, TimestampSchema, type StudyData } from './schemas.js';

/**
 * Local study progress for one notes set (flashcard learning state, quiz attempts, sessions).
 *
 * Progress is NOT part of StudyData: StudyData is the study material (exported, imported, embedded
 * in notes.jpg); progress is what one student did with it in this browser. Keeping them apart means
 * the export format and the polyglot are untouched, and "reset progress" can never delete material.
 *
 * Progress is tied to a set by `studySetKey(data)`, derived from `createdAt`, which is fixed when
 * the notes are first read and survives edits, "Add pages" merges, exports and reopening.
 */
export const PROGRESS_VERSION = 1 as const;

/** Caps so progress stays small (it lives in localStorage). */
export const PROGRESS_LIMITS = {
  maxQuizAttempts: 50,
  maxFlashcardSessions: 50,
  maxFocusSessions: 200,
  /** Leitner boxes 0..maxBox. */
  maxBox: 5,
} as const;

export const CardResultSchema = z.enum(['known', 'learning']);
export type CardResult = z.infer<typeof CardResultSchema>;

/** Learning state of one flashcard (simple Leitner box; see shared/src/study.ts). */
export const CardProgressSchema = z.object({
  /** 0 = new / still learning, higher = known for longer. */
  box: z.number().int().min(0).max(PROGRESS_LIMITS.maxBox),
  lastResult: CardResultSchema,
  /** How many times the card was marked, in total and per answer. */
  seen: z.number().int().min(0),
  knownCount: z.number().int().min(0),
  learningCount: z.number().int().min(0),
  lastReviewedAt: TimestampSchema,
  /** When the card should come back. Cards with no entry are new and always due. */
  dueAt: TimestampSchema,
});
export type CardProgress = z.infer<typeof CardProgressSchema>;

/** Per-question quiz state (last answer + counts). */
export const QuestionProgressSchema = z.object({
  correct: z.number().int().min(0),
  incorrect: z.number().int().min(0),
  lastCorrect: z.boolean(),
  lastAnsweredAt: TimestampSchema,
});
export type QuestionProgress = z.infer<typeof QuestionProgressSchema>;

export const QuizModeSchema = z.enum(['all', 'incorrect']);
export type QuizMode = z.infer<typeof QuizModeSchema>;

export const QuizAttemptSchema = z.object({
  at: TimestampSchema,
  mode: QuizModeSchema,
  total: z.number().int().min(0),
  correct: z.number().int().min(0),
  /** Question ids answered incorrectly in this attempt. */
  incorrectIds: z.array(IdSchema),
});
export type QuizAttempt = z.infer<typeof QuizAttemptSchema>;

export const FlashcardModeSchema = z.enum(['all', 'learning', 'due']);
export type FlashcardMode = z.infer<typeof FlashcardModeSchema>;

export const FlashcardSessionRecordSchema = z.object({
  at: TimestampSchema,
  mode: FlashcardModeSchema,
  /** Cards marked in this session. */
  completed: z.number().int().min(0),
  known: z.number().int().min(0),
  learning: z.number().int().min(0),
});
export type FlashcardSessionRecord = z.infer<typeof FlashcardSessionRecordSchema>;

export const FocusSessionRecordSchema = z.object({
  at: TimestampSchema,
  minutes: z.number().int().min(1).max(180),
});
export type FocusSessionRecord = z.infer<typeof FocusSessionRecordSchema>;

/** Reviewer mark on one topic: read and understood, or flagged to look at again. */
export const ReviewMarkSchema = z.enum(['reviewed', 'again']);
export type ReviewMark = z.infer<typeof ReviewMarkSchema>;

export const TopicReviewSchema = z.object({
  mark: ReviewMarkSchema,
  markedAt: TimestampSchema,
  /** How many times the topic was marked, any mark. */
  times: z.number().int().min(0),
});
export type TopicReview = z.infer<typeof TopicReviewSchema>;

export const ReviewerModeSchema = z.enum(['all', 'again']);
export type ReviewerMode = z.infer<typeof ReviewerModeSchema>;

/** Reviewer (read-through) state of one set. Optional in StudyProgress: older progress has none. */
export const ReviewerProgressSchema = z.object({
  /** Marks by topic id (reviewer topic ids, see shared/src/reviewer.ts). */
  topics: z.record(IdSchema, TopicReviewSchema),
  /** Topic the student was reading last: the read-through resumes there. */
  lastTopicId: IdSchema.optional(),
  /** Finished read-throughs. */
  completedRuns: z.number().int().min(0),
  lastCompletedAt: TimestampSchema.optional(),
  /** "Hide answers" (self-check) was on last time. */
  hideAnswers: z.boolean().optional(),
});
export type ReviewerProgress = z.infer<typeof ReviewerProgressSchema>;

export const StudyProgressSchema = z.object({
  version: z.literal(PROGRESS_VERSION),
  setKey: z.string().min(1).max(120),
  cards: z.record(IdSchema, CardProgressSchema),
  questions: z.record(IdSchema, QuestionProgressSchema),
  quizAttempts: z.array(QuizAttemptSchema).max(PROGRESS_LIMITS.maxQuizAttempts),
  flashcardSessions: z
    .array(FlashcardSessionRecordSchema)
    .max(PROGRESS_LIMITS.maxFlashcardSessions),
  focusSessions: z.array(FocusSessionRecordSchema).max(PROGRESS_LIMITS.maxFocusSessions),
  lastStudiedAt: TimestampSchema.optional(),
  /** Added after v1 shipped; optional so progress saved before it still parses. */
  reviewer: ReviewerProgressSchema.optional(),
});
export type StudyProgress = z.infer<typeof StudyProgressSchema>;

/** Stable key of a notes set (see the module comment). */
export function studySetKey(data: Pick<StudyData, 'createdAt'>): string {
  return `set-${data.createdAt}`;
}

export function emptyProgress(setKey: string): StudyProgress {
  return {
    version: PROGRESS_VERSION,
    setKey,
    cards: {},
    questions: {},
    quizAttempts: [],
    flashcardSessions: [],
    focusSessions: [],
  };
}

/** Validates stored progress; anything invalid becomes empty progress for that set (never throws). */
export function parseStudyProgress(input: unknown, setKey: string): StudyProgress {
  const parsed = StudyProgressSchema.safeParse(input);
  if (parsed.success && parsed.data.setKey === setKey) return parsed.data;
  return emptyProgress(setKey);
}

/** Keeps a capped list's newest entries. */
export function capNewest<T>(list: readonly T[], max: number): T[] {
  return list.length <= max ? [...list] : list.slice(list.length - max);
}
