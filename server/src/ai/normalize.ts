import {
  EXPORT_SCHEMA_VERSION,
  LIMITS,
  repairLatexEscapes,
  repairMathDelimiters,
  StudyDataSchema,
  wrapBareLatex,
  type Confidence,
  type Definition,
  type Flashcard,
  type MindMapNode,
  type Page,
  type QuizQuestion,
  type StudyData,
  type StudyWarning,
  type Topic,
} from '@notes-jpg/shared';
import type { ExpectedPage } from '../upload/prepare.js';

/** The AI output could not be turned into valid StudyData. Details are for logs only. */
export class AiOutputError extends Error {
  override name = 'AiOutputError';
  constructor(
    message: string,
    readonly issues: unknown = undefined,
  ) {
    super(message);
  }
}

export interface NormalizeContext {
  /** Pages of the upload, in order (one per image / PDF page). */
  pages: readonly ExpectedPage[];
  now?: Date;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Cuts to `max` UTF-16 units without leaving a dangling surrogate half. */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  let cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/**
 * A reader stuck in a loop sometimes emits long runs of combining marks or of consecutive code
 * points (U+0300, U+0301, U+0302 …) in place of one symbol. Such a run is never real writing:
 * it becomes "[unclear]".
 */
export function dropDegenerateRuns(s: string): string {
  if (s.length < 24) return s;
  let out = s.replace(/\p{M}{12,}/gu, '[unclear]');
  const cps = [...out];
  let result = '';
  let i = 0;
  while (i < cps.length) {
    let j = i + 1;
    while (j < cps.length) {
      const step = cps[j]!.codePointAt(0)! - cps[j - 1]!.codePointAt(0)!;
      if (step < 1 || step > 8) break; // small gaps: unassigned code points are skipped
      j++;
    }
    // "abcdefghijklmnopqrstuvwxyz" is 26 long: only longer runs (or non-Latin ones) are noise.
    const run = j - i;
    if (run >= 30 || (run >= 16 && cps[i]!.codePointAt(0)! > 0x2ff)) {
      result += '[unclear]';
      i = j;
    } else {
      result += cps[i];
      i += 1;
    }
  }
  out = result;
  return out.replace(/(\[unclear\]\s*){2,}/g, '[unclear] ');
}

/** Trimmed, clipped string ('' for anything that isn't a string or number). */
function text(v: unknown, max: number, { singleLine = false } = {}): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  // LaTeX whose backslash a JSON escape swallowed (\frac → form feed + "rac") is repaired first.
  let s = repairMathDelimiters(repairLatexEscapes(String(v).replace(/\r\n?/g, '\n')));
  s = dropDegenerateRuns(s);
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (singleLine) s = s.replace(/\s+/g, ' ');
  return clip(wrapBareLatex(s.trim()), max).trim();
}

function stringList(v: unknown, maxItems: number, maxLength: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list(v)) {
    if (typeof item !== 'string') continue;
    const s = text(item, maxLength);
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function int(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : undefined;
}

const CONFIDENCE: readonly Confidence[] = ['high', 'medium', 'low'];
function confidence(v: unknown): Confidence {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return (CONFIDENCE as readonly string[]).includes(s) ? (s as Confidence) : 'low';
}

const LANGUAGE_ALIASES: Record<string, string> = {
  english: 'en',
  filipino: 'fil',
  tagalog: 'fil',
  tl: 'fil',
  taglish: 'fil',
};

function languages(v: unknown): string[] {
  const out = new Set<string>();
  const raw = typeof v === 'string' ? v.split(/[,\s/]+/) : list(v);
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    let code = item.trim().toLowerCase();
    code = LANGUAGE_ALIASES[code] ?? code;
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(code)) continue;
    out.add(code);
    if (out.size >= LIMITS.maxLanguages) break;
  }
  return [...out];
}

function warningCode(v: unknown): string {
  const s =
    typeof v === 'string'
      ? v
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_')
      : '';
  return /^[a-z0-9_]{1,64}$/.test(s) ? s : 'other';
}

function buildPages(raw: unknown, expected: readonly ExpectedPage[]) {
  const aiPages = list(raw).filter(isObj);
  const byNumber = new Map<number, Obj>();
  for (const p of aiPages) {
    const n = int(p.pageNumber);
    if (n !== undefined && !byNumber.has(n)) byNumber.set(n, p);
  }
  // If the model numbered pages badly (e.g. 0-based) but returned the right count, use order.
  const matched = expected.filter((e) => byNumber.has(e.pageNumber)).length;
  const useOrder = matched < expected.length && aiPages.length === expected.length;

  const pages: Page[] = [];
  const missing: number[] = [];
  const pageIdByNumber = new Map<number, string>();
  expected.slice(0, LIMITS.maxPages).forEach((exp, index) => {
    const ai = useOrder ? aiPages[index] : byNumber.get(exp.pageNumber);
    const id = `p${index + 1}`;
    pageIdByNumber.set(exp.pageNumber, id);
    if (!ai) {
      missing.push(exp.pageNumber);
      pages.push({
        id,
        sourceName: exp.sourceName,
        extractedText: '',
        confidence: 'low',
        unclearSegments: [],
      });
      return;
    }
    pages.push({
      id,
      sourceName: exp.sourceName,
      extractedText: text(ai.extractedText, LIMITS.extractedText),
      confidence: confidence(ai.confidence),
      unclearSegments: stringList(ai.unclearSegments, LIMITS.maxUnclearSegments, LIMITS.mediumText),
    });
  });
  return { pages, missing, pageIdByNumber };
}

function buildTopics(raw: unknown) {
  const topics: Topic[] = [];
  const keyToId = new Map<string, string>();
  for (const t of list(raw).filter(isObj)) {
    if (topics.length >= LIMITS.maxTopics) break;
    const title = text(t.title, LIMITS.title, { singleLine: true });
    if (!title) continue;
    const id = `t${topics.length + 1}`;
    const key = text(t.key, 64);
    if (key && !keyToId.has(key)) keyToId.set(key, id);
    if (!keyToId.has(title.toLowerCase())) keyToId.set(title.toLowerCase(), id);
    topics.push({
      id,
      title,
      summary: text(t.summary, LIMITS.longText),
      keyPoints: stringList(t.keyPoints, LIMITS.maxKeyPoints, LIMITS.mediumText),
    });
  }
  const resolve = (v: unknown): string | undefined => {
    const k = text(v, 200);
    if (!k) return undefined;
    return keyToId.get(k) ?? keyToId.get(k.toLowerCase());
  };
  return { topics, resolveTopic: resolve };
}

function withTopic<T extends object>(item: T, topicId: string | undefined): T {
  return topicId ? { ...item, topicId } : item;
}

function buildDefinitions(raw: unknown, resolveTopic: (v: unknown) => string | undefined) {
  const out: Definition[] = [];
  const seen = new Set<string>();
  for (const d of list(raw).filter(isObj)) {
    if (out.length >= LIMITS.maxDefinitions) break;
    const term = text(d.term, LIMITS.term, { singleLine: true });
    const definition = text(d.definition, LIMITS.mediumText);
    if (!term || !definition || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(withTopic({ id: `d${out.length + 1}`, term, definition }, resolveTopic(d.topicKey)));
  }
  return out;
}

function buildFlashcards(raw: unknown, resolveTopic: (v: unknown) => string | undefined) {
  const out: Flashcard[] = [];
  const seen = new Set<string>();
  for (const f of list(raw).filter(isObj)) {
    if (out.length >= LIMITS.maxFlashcards) break;
    const front = text(f.front, LIMITS.mediumText);
    const back = text(f.back, LIMITS.mediumText);
    const key = `${front.toLowerCase()}\u0000${back.toLowerCase()}`;
    if (!front || !back || seen.has(key)) continue;
    seen.add(key);
    out.push(withTopic({ id: `f${out.length + 1}`, front, back }, resolveTopic(f.topicKey)));
  }
  return out;
}

/** Keeps only well-formed questions: 2–6 distinct non-empty choices and a valid answerIndex. */
function buildQuiz(raw: unknown, resolveTopic: (v: unknown) => string | undefined) {
  const out: QuizQuestion[] = [];
  const seenQuestions = new Set<string>();
  for (const q of list(raw).filter(isObj)) {
    if (out.length >= LIMITS.maxQuiz) break;
    const question = text(q.question, LIMITS.mediumText);
    if (!question || seenQuestions.has(question.toLowerCase())) continue;
    const rawChoices = list(q.choices);
    const choices = rawChoices.map((c) => text(c, LIMITS.shortText, { singleLine: true }));
    if (choices.length < LIMITS.minChoices || choices.length > LIMITS.maxChoices) continue;
    if (choices.some((c) => !c)) continue; // dropping one would shift answerIndex
    if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) continue;
    const answerIndex = int(q.answerIndex);
    if (answerIndex === undefined || answerIndex < 0 || answerIndex >= choices.length) continue;
    seenQuestions.add(question.toLowerCase());
    out.push(
      withTopic(
        {
          id: `q${out.length + 1}`,
          question,
          choices,
          answerIndex,
          explanation: text(q.explanation, LIMITS.mediumText),
        },
        resolveTopic(q.topicKey),
      ),
    );
  }
  return out;
}

/**
 * Builds the mind map tree from a flat `{ key, label, parentKey }` list: one root (a synthetic
 * root titled after the notes if the model gave none or several), breadth-first so the size
 * limits keep the most important levels, cycles and orphans dropped, depth/children/total capped.
 */
export function buildMindMap(raw: unknown, rootLabel: string, topics: readonly Topic[]) {
  interface FlatNode {
    key: string;
    label: string;
    parentKey: string;
  }
  const nodes: FlatNode[] = [];
  const keys = new Set<string>();
  for (const n of list(raw).filter(isObj)) {
    const label = text(n.label, LIMITS.label, { singleLine: true });
    let key = text(n.key, 64);
    if (!label) continue;
    if (!key || keys.has(key)) key = `__auto${nodes.length}`;
    keys.add(key);
    nodes.push({ key, label, parentKey: text(n.parentKey, 64) });
  }

  const childrenOf = new Map<string, FlatNode[]>();
  const roots: FlatNode[] = [];
  for (const node of nodes) {
    if (!node.parentKey || node.parentKey === node.key || !keys.has(node.parentKey)) {
      roots.push(node);
    } else {
      const siblings = childrenOf.get(node.parentKey) ?? [];
      siblings.push(node);
      childrenOf.set(node.parentKey, siblings);
    }
  }

  let nextId = 1;
  const newNode = (label: string): MindMapNode => ({ id: `m${nextId++}`, label, children: [] });

  const single = roots.length === 1 ? roots[0]! : undefined;
  const root = newNode(single ? single.label : clip(rootLabel, LIMITS.label).trim() || 'Notes');
  const queue: Array<{ flat: FlatNode; parent: MindMapNode; depth: number }> = (
    single ? (childrenOf.get(single.key) ?? []) : roots
  ).map((flat) => ({ flat, parent: root, depth: 2 }));
  const visited = new Set<string>(single ? [single.key] : []);
  let total = 1;
  while (queue.length > 0 && total < LIMITS.maxMindMapNodes) {
    const { flat, parent, depth } = queue.shift()!;
    if (visited.has(flat.key)) continue;
    visited.add(flat.key);
    if (depth > LIMITS.mindMapMaxDepth) continue;
    if (parent.children.length >= LIMITS.maxMindMapChildren) continue;
    const node = newNode(flat.label);
    parent.children.push(node);
    total += 1;
    for (const child of childrenOf.get(flat.key) ?? []) {
      queue.push({ flat: child, parent: node, depth: depth + 1 });
    }
  }

  // Nothing usable from the model: fall back to the topics (grounded, not invented).
  if (root.children.length === 0 && nodes.length <= 1 && topics.length > 0) {
    for (const topic of topics.slice(0, LIMITS.maxMindMapChildren)) {
      root.children.push(newNode(clip(topic.title, LIMITS.label).trim()));
    }
  }
  return root;
}

function deriveTitle(raw: Obj, topics: readonly Topic[], pages: readonly ExpectedPage[]): string {
  const fromAi = text(raw.title, LIMITS.title, { singleLine: true });
  if (fromAi) return fromAi;
  if (topics[0]) return topics[0].title;
  const first = pages[0]?.sourceName.replace(/\s+\(page \d+\)$/, '').replace(/\.[^.]+$/, '');
  const fromFile = first ? text(first.replace(/[-_]+/g, ' '), LIMITS.title) : '';
  return fromFile || 'My notes';
}

/**
 * Turns raw, untrusted AI JSON into schema-valid StudyData: server-side ids, clipped/trimmed
 * strings, LIMITS-capped collections, invalid quiz items dropped, a real mind map tree, metadata.
 * Throws AiOutputError if the result still fails `StudyDataSchema` (never returns invalid data).
 */
export function normalizeStudyData(raw: unknown, context: NormalizeContext): StudyData {
  if (!isObj(raw)) throw new AiOutputError('AI output is not a JSON object');
  if (!Array.isArray(raw.pages)) throw new AiOutputError('AI output has no pages array');
  const now = (context.now ?? new Date()).toISOString();

  const { pages, missing, pageIdByNumber } = buildPages(raw.pages, context.pages);
  const { topics, resolveTopic } = buildTopics(raw.topics);
  const title = deriveTitle(raw, topics, context.pages);

  const warnings: StudyWarning[] = [];
  const pushWarning = (w: StudyWarning) => {
    if (warnings.length < LIMITS.maxWarnings) warnings.push(w);
  };
  for (const pageNumber of missing) {
    pushWarning({
      code: 'missing_page',
      message: `Page ${pageNumber} couldn’t be read. You can type its text in yourself.`,
      pageId: pageIdByNumber.get(pageNumber)!,
    });
  }
  const seenWarnings = new Set<string>();
  for (const w of list(raw.warnings).filter(isObj)) {
    const message = text(w.message, LIMITS.mediumText);
    if (!message) continue;
    const code = warningCode(w.code);
    const pageNumber = int(w.pageNumber);
    const pageId = pageNumber !== undefined ? pageIdByNumber.get(pageNumber) : undefined;
    const key = `${code}|${pageId ?? ''}|${message.toLowerCase()}`;
    if (seenWarnings.has(key)) continue;
    seenWarnings.add(key);
    pushWarning(pageId ? { code, message, pageId } : { code, message });
  }

  const subject = text(raw.subject, LIMITS.shortText, { singleLine: true });
  const data: StudyData = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    title,
    ...(subject ? { subject } : {}),
    language: languages(raw.language),
    createdAt: now,
    updatedAt: now,
    pages,
    topics,
    definitions: buildDefinitions(raw.definitions, resolveTopic),
    flashcards: buildFlashcards(raw.flashcards, resolveTopic),
    quiz: buildQuiz(raw.quiz, resolveTopic),
    mindMap: buildMindMap(raw.mindMap, title, topics),
    warnings,
  };

  const parsed = StudyDataSchema.safeParse(data);
  if (!parsed.success) {
    throw new AiOutputError(
      'Normalised AI output failed StudyData validation',
      parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return parsed.data;
}
