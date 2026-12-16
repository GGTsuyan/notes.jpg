// Must run before any schema is created (Zod jitless in browsers, D82).
import './csp.js';
import { z } from 'zod';
import { EXPORT_SCHEMA_VERSION, LIMITS } from './constants.js';

const text = (max: number) => z.string().max(max);
const nonEmpty = (max: number) => z.string().trim().min(1).max(max);

/** Short opaque identifier (e.g. "p1", "t-3", nanoid). */
export const IdSchema = z
  .string()
  .min(1)
  .max(LIMITS.idLength)
  .regex(/^[A-Za-z0-9_-]+$/, 'IDs may only contain letters, digits, "_" and "-"');

export const ConfidenceSchema = z.enum(['high', 'medium', 'low']);

/** ISO-8601 timestamp string. */
export const TimestampSchema = z.iso.datetime({ offset: true });

/** Recursive mind map node. */
export interface MindMapNode {
  id: string;
  label: string;
  children: MindMapNode[];
}

/** Total number of nodes in a mind map tree (iterative, no recursion). */
export function countMindMapNodes(root: MindMapNode): number {
  let count = 0;
  const stack: MindMapNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    count += 1;
    stack.push(...node.children);
  }
  return count;
}

export const WarningSchema = z.object({
  /** Machine-readable kind, e.g. "unclear_text", "unreadable_page". */
  code: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_]+$/),
  message: nonEmpty(LIMITS.mediumText),
  pageId: IdSchema.optional(),
});

/**
 * Schema set factory. `strict` is the real StudyData contract (AI output, import, export input).
 * `draft` is identical except that required text may be empty: it describes an in-progress edit
 * in the review editor (e.g. a flashcard whose front the student just cleared). Everything else —
 * ids, lengths, counts, quiz answerIndex, mind map depth/size — is enforced the same way.
 */
function buildSchemas(mode: 'strict' | 'draft') {
  const required = (max: number) => (mode === 'strict' ? nonEmpty(max) : text(max));

  const PageSchema = z.object({
    id: IdSchema,
    sourceName: nonEmpty(LIMITS.shortText),
    extractedText: text(LIMITS.extractedText),
    confidence: ConfidenceSchema,
    unclearSegments: z.array(text(LIMITS.mediumText)).max(LIMITS.maxUnclearSegments),
  });

  const TopicSchema = z.object({
    id: IdSchema,
    title: required(LIMITS.title),
    summary: text(LIMITS.longText),
    keyPoints: z.array(required(LIMITS.mediumText)).max(LIMITS.maxKeyPoints),
  });

  const DefinitionSchema = z.object({
    id: IdSchema,
    term: required(LIMITS.term),
    definition: required(LIMITS.mediumText),
    topicId: IdSchema.optional(),
  });

  const FlashcardSchema = z.object({
    id: IdSchema,
    front: required(LIMITS.mediumText),
    back: required(LIMITS.mediumText),
    topicId: IdSchema.optional(),
  });

  const QuizQuestionSchema = z
    .object({
      id: IdSchema,
      question: required(LIMITS.mediumText),
      choices: z.array(required(LIMITS.shortText)).min(LIMITS.minChoices).max(LIMITS.maxChoices),
      answerIndex: z.number().int().min(0),
      explanation: text(LIMITS.mediumText),
      topicId: IdSchema.optional(),
    })
    .refine((q) => q.answerIndex < q.choices.length, {
      message: 'answerIndex must point at one of the choices',
      path: ['answerIndex'],
    });

  /**
   * Builds the node schema for a given depth. The depth limit is structural: a node at
   * `mindMapMaxDepth` must have no children, so parsing never recurses deeper than the
   * limit (no stack blow-up on hostile, deeply nested input).
   */
  const mindMapNodeAtDepth = (depth: number): z.ZodType<MindMapNode> => {
    const children =
      depth >= LIMITS.mindMapMaxDepth
        ? z.array(z.never()).max(0, `Mind map is too deep (max depth ${LIMITS.mindMapMaxDepth})`)
        : z.array(mindMapNodeAtDepth(depth + 1)).max(LIMITS.maxMindMapChildren);
    return z.object({
      id: IdSchema,
      label: required(LIMITS.label),
      children,
    }) as z.ZodType<MindMapNode>;
  };

  /** Mind map tree: depth-limited (root = depth 1) and capped in total node count. */
  const MindMapSchema = mindMapNodeAtDepth(1).superRefine((root, ctx) => {
    if (countMindMapNodes(root) > LIMITS.maxMindMapNodes) {
      ctx.addIssue({
        code: 'custom',
        message: `Mind map has too many nodes (max ${LIMITS.maxMindMapNodes})`,
      });
    }
  });

  const StudyDataSchema = z
    .object({
      schemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
      title: required(LIMITS.title),
      subject: text(LIMITS.shortText).optional(),
      /** BCP-47-ish language hints detected in the notes, e.g. ["en", "fil"]. */
      language: z.array(nonEmpty(LIMITS.languageCode)).max(LIMITS.maxLanguages),
      createdAt: TimestampSchema,
      updatedAt: TimestampSchema,
      pages: z.array(PageSchema).max(LIMITS.maxPages),
      topics: z.array(TopicSchema).max(LIMITS.maxTopics),
      definitions: z.array(DefinitionSchema).max(LIMITS.maxDefinitions),
      flashcards: z.array(FlashcardSchema).max(LIMITS.maxFlashcards),
      quiz: z.array(QuizQuestionSchema).max(LIMITS.maxQuiz),
      mindMap: MindMapSchema,
      warnings: z.array(WarningSchema).max(LIMITS.maxWarnings),
    })
    .superRefine((data, ctx) => {
      const checkUnique = (key: string, items: ReadonlyArray<{ id: string }>) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          if (seen.has(item.id)) {
            ctx.addIssue({
              code: 'custom',
              message: `Duplicate id "${item.id}"`,
              path: [key, index, 'id'],
            });
          }
          seen.add(item.id);
        });
      };
      checkUnique('pages', data.pages);
      checkUnique('topics', data.topics);
      checkUnique('definitions', data.definitions);
      checkUnique('flashcards', data.flashcards);
      checkUnique('quiz', data.quiz);
    });

  return {
    PageSchema,
    TopicSchema,
    DefinitionSchema,
    FlashcardSchema,
    QuizQuestionSchema,
    MindMapSchema,
    StudyDataSchema,
  };
}

const strict = buildSchemas('strict');
const draft = buildSchemas('draft');

export const PageSchema = strict.PageSchema;
export const TopicSchema = strict.TopicSchema;
export const DefinitionSchema = strict.DefinitionSchema;
export const FlashcardSchema = strict.FlashcardSchema;
export const QuizQuestionSchema = strict.QuizQuestionSchema;
export const MindMapSchema = strict.MindMapSchema;
export const StudyDataSchema = strict.StudyDataSchema;

/**
 * Lenient variant for the editor's saved draft: same structure and limits, but required text
 * fields may be empty (in-progress edits). Never use it for AI output, imports or exports.
 */
export const StudyDataDraftSchema = draft.StudyDataSchema;

export type Confidence = z.infer<typeof ConfidenceSchema>;
export type Page = z.infer<typeof PageSchema>;
export type Topic = z.infer<typeof TopicSchema>;
export type Definition = z.infer<typeof DefinitionSchema>;
export type Flashcard = z.infer<typeof FlashcardSchema>;
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;
export type StudyWarning = z.infer<typeof WarningSchema>;
export type StudyData = z.infer<typeof StudyDataSchema>;

/** Validate unknown input as StudyData without throwing. */
export function parseStudyData(input: unknown) {
  return StudyDataSchema.safeParse(input);
}

/** Validate an editor draft (required text may be empty) without throwing. */
export function parseStudyDataDraft(input: unknown) {
  return StudyDataDraftSchema.safeParse(input);
}
