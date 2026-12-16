import { LIMITS } from './constants.js';
import { countMindMapNodes, type MindMapNode, type StudyData, type Topic } from './schemas.js';

/**
 * Merging a newly processed batch of pages into an existing StudyData (Phase 8 "Add pages").
 *
 * Rules (DECISIONS D71):
 * - The existing data is never changed, only appended to. Every existing item keeps its id, text
 *   and position; the one additive exception is a topic whose title matches an incoming topic:
 *   the incoming key points it doesn't have yet are appended to it (and its empty summary filled).
 * - Incoming items get fresh ids where they collide (`p1` → the next free `pN`, other ids → `-2`,
 *   `-3`…), and every reference (`topicId`, `warning.pageId`) follows the rename.
 * - Obvious duplicates are skipped: definitions with the same term, flashcards with the same
 *   front, quiz questions with the same question, warnings with the same message (compared
 *   case-insensitively with whitespace collapsed). Pages are never de-duplicated.
 * - The incoming mind map's root children go under the existing root; a child whose label matches
 *   an existing sibling is merged into it recursively.
 * - Collections are capped at `LIMITS`; whatever doesn't fit is reported in `report.trimmed`.
 * - title, subject and createdAt stay; languages are united; `updatedAt` = `now`.
 * Pure: no I/O, no randomness, inputs are not mutated.
 */

export interface MergeCounts {
  pages: number;
  topics: number;
  keyPoints: number;
  definitions: number;
  flashcards: number;
  quiz: number;
  mindMapNodes: number;
  warnings: number;
}

export interface MergeReport {
  /** Items appended (merged key points count under `keyPoints`). */
  added: MergeCounts;
  /** Incoming items skipped because an equal one already exists. */
  duplicates: MergeCounts;
  /** Incoming items dropped because a limit (`LIMITS`) was reached. */
  trimmed: MergeCounts;
}

export interface MergeResult {
  data: StudyData;
  report: MergeReport;
}

const zero = (): MergeCounts => ({
  pages: 0,
  topics: 0,
  keyPoints: 0,
  definitions: 0,
  flashcards: 0,
  quiz: 0,
  mindMapNodes: 0,
  warnings: 0,
});

/** Comparison key for duplicate detection: NFKC, lower case, whitespace collapsed. */
export function normalizeForCompare(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Returns `id` if unused, otherwise a fresh id derived from it: a trailing number is incremented
 * (`p1` → `p4` when p1–p3 exist), else `-2`, `-3`… is appended. Always ≤ `LIMITS.idLength` and
 * matching `IdSchema`. Adds the result to `used`.
 */
export function freshId(id: string, used: Set<string>): string {
  let result = id;
  if (used.has(id)) {
    const m = /^(.*?)(\d+)$/.exec(id);
    const stem = m ? m[1]! : `${id}-`;
    let n = m ? Number(m[2]) + 1 : 2;
    for (;;) {
      const suffix = String(n);
      const candidate = `${stem.slice(0, LIMITS.idLength - suffix.length)}${suffix}`;
      if (!used.has(candidate)) {
        result = candidate;
        break;
      }
      n += 1;
    }
  }
  used.add(result);
  return result;
}

function collectMindMapIds(root: MindMapNode, into: Set<string>) {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    into.add(node.id);
    stack.push(...node.children);
  }
}

function cloneNode(node: MindMapNode): MindMapNode {
  return { id: node.id, label: node.label, children: node.children.map(cloneNode) };
}

/** Depth of the deepest node below `node` (a leaf = 1). Iterative. */
function subtreeHeight(node: MindMapNode): number {
  let max = 0;
  const stack: [MindMapNode, number][] = [[node, 1]];
  while (stack.length > 0) {
    const [n, d] = stack.pop()!;
    if (d > max) max = d;
    for (const c of n.children) stack.push([c, d + 1]);
  }
  return max;
}

export function mergeStudyData(existing: StudyData, incoming: StudyData, now: string): MergeResult {
  const added = zero();
  const duplicates = zero();
  const trimmed = zero();

  // --- pages (always appended, re-IDed)
  const pageIds = new Set(existing.pages.map((p) => p.id));
  const pageMap = new Map<string, string>();
  const pages = existing.pages.map((p) => ({ ...p, unclearSegments: [...p.unclearSegments] }));
  for (const page of incoming.pages) {
    if (pages.length >= LIMITS.maxPages) {
      trimmed.pages += 1;
      continue;
    }
    const id = freshId(page.id, pageIds);
    pageMap.set(page.id, id);
    pages.push({ ...page, id, unclearSegments: [...page.unclearSegments] });
    added.pages += 1;
  }

  // --- topics (same title → additive merge into the existing topic)
  const topicIds = new Set(existing.topics.map((t) => t.id));
  const topicMap = new Map<string, string>();
  const topics: Topic[] = existing.topics.map((t) => ({ ...t, keyPoints: [...t.keyPoints] }));
  const topicByTitle = new Map<string, Topic>();
  for (const t of topics) {
    const key = normalizeForCompare(t.title);
    if (key && !topicByTitle.has(key)) topicByTitle.set(key, t);
  }
  for (const topic of incoming.topics) {
    const key = normalizeForCompare(topic.title);
    const match = key ? topicByTitle.get(key) : undefined;
    if (match) {
      duplicates.topics += 1;
      topicMap.set(topic.id, match.id);
      const have = new Set(match.keyPoints.map(normalizeForCompare));
      for (const point of topic.keyPoints) {
        const k = normalizeForCompare(point);
        if (have.has(k)) continue;
        if (match.keyPoints.length >= LIMITS.maxKeyPoints) {
          trimmed.keyPoints += 1;
          continue;
        }
        have.add(k);
        match.keyPoints.push(point);
        added.keyPoints += 1;
      }
      if (!match.summary.trim() && topic.summary.trim()) match.summary = topic.summary;
      continue;
    }
    if (topics.length >= LIMITS.maxTopics) {
      trimmed.topics += 1;
      continue;
    }
    const id = freshId(topic.id, topicIds);
    topicMap.set(topic.id, id);
    const copy = { ...topic, id, keyPoints: [...topic.keyPoints] };
    topics.push(copy);
    if (key) topicByTitle.set(key, copy);
    added.topics += 1;
  }
  const mapTopic = (topicId: string | undefined) => {
    if (topicId === undefined) return {};
    const mapped = topicMap.get(topicId);
    return mapped ? { topicId: mapped } : {};
  };

  // --- definitions / flashcards / quiz: dedupe by their main text, re-ID, remap topicId
  function mergeList<T extends { id: string; topicId?: string }>(
    oldItems: readonly T[],
    newItems: readonly T[],
    keyOf: (item: T) => string,
    max: number,
    counter: keyof MergeCounts,
    clone: (item: T) => T,
  ): T[] {
    const ids = new Set(oldItems.map((i) => i.id));
    const keys = new Set(oldItems.map((i) => normalizeForCompare(keyOf(i))));
    const out = oldItems.map(clone);
    for (const item of newItems) {
      const key = normalizeForCompare(keyOf(item));
      if (key && keys.has(key)) {
        duplicates[counter] += 1;
        continue;
      }
      if (out.length >= max) {
        trimmed[counter] += 1;
        continue;
      }
      keys.add(key);
      const { topicId, ...rest } = clone(item);
      out.push({ ...rest, ...mapTopic(topicId), id: freshId(item.id, ids) } as T);
      added[counter] += 1;
    }
    return out;
  }

  const definitions = mergeList(
    existing.definitions,
    incoming.definitions,
    (d) => d.term,
    LIMITS.maxDefinitions,
    'definitions',
    (d) => ({ ...d }),
  );
  const flashcards = mergeList(
    existing.flashcards,
    incoming.flashcards,
    (f) => f.front,
    LIMITS.maxFlashcards,
    'flashcards',
    (f) => ({ ...f }),
  );
  const quiz = mergeList(
    existing.quiz,
    incoming.quiz,
    (q) => q.question,
    LIMITS.maxQuiz,
    'quiz',
    (q) => ({ ...q, choices: [...q.choices] }),
  );

  // --- warnings: pageId follows the page rename; same message → skipped
  const warnings = existing.warnings.map((w) => ({ ...w }));
  const warningKeys = new Set(warnings.map((w) => normalizeForCompare(w.message)));
  for (const warning of incoming.warnings) {
    const key = normalizeForCompare(warning.message);
    if (warningKeys.has(key)) {
      duplicates.warnings += 1;
      continue;
    }
    if (warnings.length >= LIMITS.maxWarnings) {
      trimmed.warnings += 1;
      continue;
    }
    warningKeys.add(key);
    const { pageId, ...rest } = warning;
    const mapped = pageId === undefined ? undefined : pageMap.get(pageId);
    warnings.push(mapped ? { ...rest, pageId: mapped } : rest);
    added.warnings += 1;
  }

  // --- mind map: incoming root's children under the existing root
  const mindMap = cloneNode(existing.mindMap);
  const nodeIds = new Set<string>();
  collectMindMapIds(mindMap, nodeIds);
  let total = countMindMapNodes(mindMap);

  const reId = (node: MindMapNode): MindMapNode => ({
    id: freshId(node.id, nodeIds),
    label: node.label,
    children: node.children.map(reId),
  });

  /** Merges `incomingChildren` under `target` (at `depth`, root = 1). */
  const mergeChildren = (target: MindMapNode, incomingChildren: MindMapNode[], depth: number) => {
    for (const child of incomingChildren) {
      const key = normalizeForCompare(child.label);
      const sibling = target.children.find((c) => normalizeForCompare(c.label) === key);
      if (sibling) {
        duplicates.mindMapNodes += 1;
        mergeChildren(sibling, child.children, depth + 1);
        continue;
      }
      const size = countMindMapNodes(child);
      if (
        target.children.length >= LIMITS.maxMindMapChildren ||
        total + size > LIMITS.maxMindMapNodes ||
        depth + subtreeHeight(child) > LIMITS.mindMapMaxDepth
      ) {
        trimmed.mindMapNodes += size;
        continue;
      }
      target.children.push(reId(child));
      total += size;
      added.mindMapNodes += size;
    }
  };
  mergeChildren(mindMap, incoming.mindMap.children, 1);

  // --- languages (union, capped)
  const language = [...existing.language];
  const langKeys = new Set(language.map((l) => l.toLowerCase()));
  for (const lang of incoming.language) {
    if (language.length >= LIMITS.maxLanguages) break;
    if (langKeys.has(lang.toLowerCase())) continue;
    langKeys.add(lang.toLowerCase());
    language.push(lang);
  }

  const data: StudyData = {
    ...existing,
    language,
    updatedAt: now,
    pages,
    topics,
    definitions,
    flashcards,
    quiz,
    mindMap,
    warnings,
  };
  return { data, report: { added, duplicates, trimmed } };
}

/** Total of a count record. */
export function sumCounts(counts: MergeCounts): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}
