import { parseStudyData, type MindMapNode, type StudyData } from '@notes-jpg/shared';

/** Review screen sections (tabs). */
export type ReviewSection = 'summary' | 'definitions' | 'flashcards' | 'quiz' | 'mindmap' | 'pages';

export const REVIEW_SECTIONS: readonly ReviewSection[] = [
  'summary',
  'definitions',
  'flashcards',
  'quiz',
  'mindmap',
  'pages',
];

export function isReviewSection(value: string | null): value is ReviewSection {
  return value !== null && (REVIEW_SECTIONS as readonly string[]).includes(value);
}

/** DOM ids of editor fields — shared by the editors and the issue list so "Show" can focus them. */
export const fieldId = {
  title: () => 'edit-title',
  topicTitle: (id: string) => `edit-topic-${id}-title`,
  keyPoint: (topicId: string, index: number) => `edit-topic-${topicId}-point-${index}`,
  term: (id: string) => `edit-definition-${id}-term`,
  definition: (id: string) => `edit-definition-${id}-text`,
  front: (id: string) => `edit-card-${id}-front`,
  back: (id: string) => `edit-card-${id}-back`,
  question: (id: string) => `edit-question-${id}-text`,
  choice: (questionId: string, index: number) => `edit-question-${questionId}-choice-${index}`,
  node: (id: string) => `edit-node-${id}`,
};

export interface DraftIssue {
  /** Tab that holds the field; `null` for the document title (always visible). */
  section: ReviewSection | null;
  fieldId: string;
  message: string;
}

/**
 * Required fields that are empty in the draft. A draft with no issues passes `parseStudyData`
 * (the reducer guarantees everything else), so this list is exactly what blocks export.
 */
export function findIssues(data: StudyData): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const blank = (s: string) => s.trim() === '';

  if (blank(data.title)) {
    issues.push({
      section: null,
      fieldId: fieldId.title(),
      message: 'The document title is empty',
    });
  }
  data.topics.forEach((t, i) => {
    const name = `Topic ${i + 1}`;
    if (blank(t.title))
      issues.push({
        section: 'summary',
        fieldId: fieldId.topicTitle(t.id),
        message: `${name}: title is empty`,
      });
    t.keyPoints.forEach((p, pi) => {
      if (blank(p))
        issues.push({
          section: 'summary',
          fieldId: fieldId.keyPoint(t.id, pi),
          message: `${name}: key point ${pi + 1} is empty`,
        });
    });
  });
  data.definitions.forEach((d, i) => {
    const name = `Definition ${i + 1}`;
    if (blank(d.term))
      issues.push({
        section: 'definitions',
        fieldId: fieldId.term(d.id),
        message: `${name}: term is empty`,
      });
    if (blank(d.definition))
      issues.push({
        section: 'definitions',
        fieldId: fieldId.definition(d.id),
        message: `${name}: definition is empty`,
      });
  });
  data.flashcards.forEach((f, i) => {
    const name = `Flashcard ${i + 1}`;
    if (blank(f.front))
      issues.push({
        section: 'flashcards',
        fieldId: fieldId.front(f.id),
        message: `${name}: front is empty`,
      });
    if (blank(f.back))
      issues.push({
        section: 'flashcards',
        fieldId: fieldId.back(f.id),
        message: `${name}: back is empty`,
      });
  });
  data.quiz.forEach((q, i) => {
    const name = `Question ${i + 1}`;
    if (blank(q.question))
      issues.push({
        section: 'quiz',
        fieldId: fieldId.question(q.id),
        message: `${name}: question is empty`,
      });
    q.choices.forEach((c, ci) => {
      if (blank(c))
        issues.push({
          section: 'quiz',
          fieldId: fieldId.choice(q.id, ci),
          message: `${name}: choice ${ci + 1} is empty`,
        });
    });
  });
  // Mind map: depth-first in display order (iterative).
  const stack: MindMapNode[] = [data.mindMap];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (blank(node.label)) {
      issues.push({
        section: 'mindmap',
        fieldId: fieldId.node(node.id),
        message:
          node === data.mindMap
            ? 'Mind map: the central idea is empty'
            : 'Mind map: a branch has no label',
      });
    }
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return issues;
}

export type ExportReady = { ok: true; data: StudyData } | { ok: false; issues: DraftIssue[] };

/**
 * The StudyData that exports must use: the edited draft, validated with the strict schema
 * (text trimmed by Zod). Blocks export while required fields are empty.
 */
export function prepareExportData(draft: StudyData): ExportReady {
  const issues = findIssues(draft);
  if (issues.length > 0) return { ok: false, issues };
  const parsed = parseStudyData(draft);
  if (!parsed.success) {
    // Shouldn't happen (the reducer keeps every other rule); report it rather than export bad data.
    return {
      ok: false,
      issues: [
        { section: null, fieldId: fieldId.title(), message: 'These notes have invalid data' },
      ],
    };
  }
  return { ok: true, data: parsed.data };
}
