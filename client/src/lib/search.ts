import { mathToPlainText, type MindMapNode, type StudyData } from '@notes-jpg/shared';
import { fieldId, type ReviewSection } from './issues';

/**
 * Local search over the notes set (no network, never triggers processing). The index is built once
 * per StudyData object (memoised by the caller); each query is a linear scan over plain strings,
 * which is instant for the schema's caps (a few thousand short strings at most).
 *
 * Math is indexed and shown as readable text ({@link mathToPlainText}): a result never shows
 * `$2^{\text{nd}}$`, it shows "2ⁿᵈ", and typing "2nd" finds it ({@link foldForSearch}).
 */

export type SearchKind =
  'topic' | 'definition' | 'flashcard' | 'question' | 'explanation' | 'concept' | 'page';

export const KIND_LABEL: Record<SearchKind, string> = {
  topic: 'Summary',
  definition: 'Definition',
  flashcard: 'Flashcard',
  question: 'Quiz question',
  explanation: 'Quiz explanation',
  concept: 'Mind map',
  page: 'Page text',
};

export interface SearchEntry {
  kind: SearchKind;
  section: ReviewSection;
  /** Field to focus when the result is opened. */
  fieldId: string;
  /** Where it is, e.g. "Flashcard 3" or "Page 2". */
  where: string;
  /** Readable text (math as Unicode, whitespace collapsed). */
  text: string;
  /** `text` folded by {@link foldForSearch}, precomputed (same length as `text`). */
  haystack: string;
}

export interface SearchResult {
  entry: SearchEntry;
  /** Short excerpt around the first match, split for highlighting. */
  before: string;
  match: string;
  after: string;
}

function entry(
  kind: SearchKind,
  section: ReviewSection,
  id: string,
  where: string,
  text: string,
): SearchEntry | null {
  const clean = mathToPlainText(text).replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return { kind, section, fieldId: id, where, text: clean, haystack: foldForSearch(clean) };
}

const foldCache = new Map<string, string>();

/**
 * Lower-cases and folds compatibility characters to their plain form ("2ⁿᵈ" → "2nd", "H₂O" →
 * "h2o", "x²" → "x2"), one character for one character so match positions in the folded text
 * are the same in the original text. Characters whose plain form is longer stay as they are.
 */
export function foldForSearch(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    let folded = foldCache.get(ch);
    if (folded === undefined) {
      const lower = ch.toLowerCase();
      const plain = lower.normalize('NFKC').toLowerCase();
      folded = plain.length === 1 ? plain : lower.length === 1 ? lower : ch;
      foldCache.set(ch, folded);
    }
    out += folded;
  }
  return out;
}

export function buildSearchIndex(data: StudyData): SearchEntry[] {
  const out: Array<SearchEntry | null> = [];
  data.topics.forEach((t, i) => {
    const where = `Topic ${i + 1}`;
    out.push(entry('topic', 'summary', fieldId.topicTitle(t.id), where, t.title));
    out.push(entry('topic', 'summary', `edit-topic-${t.id}-summary`, where, t.summary));
    t.keyPoints.forEach((p, k) =>
      out.push(entry('topic', 'summary', fieldId.keyPoint(t.id, k), where, p)),
    );
  });
  data.definitions.forEach((d, i) => {
    const where = `Definition ${i + 1}`;
    out.push(entry('definition', 'definitions', fieldId.term(d.id), where, d.term));
    out.push(entry('definition', 'definitions', fieldId.definition(d.id), where, d.definition));
  });
  data.flashcards.forEach((c, i) => {
    const where = `Flashcard ${i + 1}`;
    out.push(entry('flashcard', 'flashcards', fieldId.front(c.id), where, c.front));
    out.push(entry('flashcard', 'flashcards', fieldId.back(c.id), where, c.back));
  });
  data.quiz.forEach((q, i) => {
    const where = `Question ${i + 1}`;
    out.push(entry('question', 'quiz', fieldId.question(q.id), where, q.question));
    q.choices.forEach((c, k) =>
      out.push(entry('question', 'quiz', fieldId.choice(q.id, k), where, c)),
    );
    out.push(
      entry('explanation', 'quiz', `edit-question-${q.id}-explanation`, where, q.explanation),
    );
  });
  const stack: MindMapNode[] = [data.mindMap];
  while (stack.length > 0) {
    const node = stack.pop()!;
    out.push(entry('concept', 'mindmap', fieldId.node(node.id), 'Mind map', node.label));
    stack.push(...node.children);
  }
  data.pages.forEach((p, i) =>
    out.push(entry('page', 'pages', `edit-page-${p.id}-text`, `Page ${i + 1}`, p.extractedText)),
  );
  return out.filter((e): e is SearchEntry => e !== null);
}

const CONTEXT = 40;

export function searchIndex(
  index: readonly SearchEntry[],
  query: string,
  limit = 50,
): SearchResult[] {
  const q = foldForSearch(query.replace(/\s+/g, ' ').trim());
  if (q.length < 2) return [];
  const results: SearchResult[] = [];
  for (const e of index) {
    const at = e.haystack.indexOf(q);
    if (at < 0) continue;
    const start = Math.max(0, at - CONTEXT);
    const end = Math.min(e.text.length, at + q.length + CONTEXT);
    results.push({
      entry: e,
      before: (start > 0 ? '…' : '') + e.text.slice(start, at),
      match: e.text.slice(at, at + q.length),
      after: e.text.slice(at + q.length, end) + (end < e.text.length ? '…' : ''),
    });
    if (results.length >= limit) break;
  }
  return results;
}
