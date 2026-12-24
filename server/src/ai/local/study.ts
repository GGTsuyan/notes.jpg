/**
 * Rule-based study material from transcribed text. Pure and deterministic: it only rearranges
 * what is written in the notes (no outside facts), and returns the same raw JSON shape the AI
 * providers return, so normalize + StudyData validation apply unchanged.
 */

import { blankOut, choicesFor, DOES, lowerFirst } from '../questions.js';
import { LIMITS } from '@notes-jpg/shared';
import { CELL_GAP } from './layout.js';
import { linkLines, PARTS_LABEL, type DrawnLink } from './links.js';

export interface LocalPage {
  pageNumber: number;
  text: string;
  confidence: 'high' | 'medium' | 'low';
  unclearSegments: string[];
  /** What the arrows of a drawing connect; also told in the text. */
  links?: readonly DrawnLink[];
  /**
   * Why the page has no text: blank, a scan with no text layer, an error while reading it, or no
   * time left to read it.
   */
  problem?: 'blank_page' | 'unreadable_page' | 'failed_page' | 'no_time';
}

export const LOCAL_NOTICE =
  'Made by the server’s simpler reader because the usual one couldn’t read these pages. Check the text and the study items before exporting.';

/** For a backup service that only returns text: the study items come from the rules below. */
export const BACKUP_NOTICE =
  'Made by a simpler backup reader because the usual one couldn’t read these pages. Check the text and the study items before exporting.';

/** A line that is only a formula. */
const FORMULA = /^\$[^$]+\$$/;
/** A line that says what a letter is: "x = 6". */
const RESULT = /^\$[a-z]=-?(?:[\d.,]+|\\frac\{-?\d+\}\{\d+\})\$$/;

/**
 * Worked solutions: equations under each other with one unknown, down to "x = 6". A list of
 * different formulas has more letters, so it is not one.
 */
export function solutionsIn(lines: readonly string[]): string[][] {
  const found: string[][] = [];
  let steps: string[] = [];
  let unknown = '';
  lines.forEach((line, i) => {
    const letters = line.replace(/\\[A-Za-z]+/g, '').match(/[A-Za-z]/g) ?? [];
    const letter = new Set(letters).size === 1 ? letters[0]! : '';
    if (!FORMULA.test(line) || !line.includes('=') || !letter) {
      steps = [];
      return;
    }
    if (letter !== unknown) steps = [];
    unknown = letter;
    steps.push(line);
    // "x = 12/2" can still be followed by "x = 6".
    if (!RESULT.test(line) || RESULT.test(lines[i + 1] ?? '')) return;
    if (steps.length >= 2) found.push(steps);
    steps = [];
  });
  return found;
}

interface Section {
  title: string;
  lines: string[];
}

const BULLET = /^\s*(?:[-*•▪◦·)]|\d{1,2}[.)])\s*(?=\D)/;
const stripBullet = (l: string) => l.replace(BULLET, '').trim();

/** "Name: …" and the like at the top of school paper: not something to study. */
const PAPER_LABEL =
  /^(?:name|date|teacher|section|grade\s*(?:&|and|\/)\s*section|score|school|page|pangalan|petsa|guro|pahina)\s*:/i;
/** "Chapter 2: Plants", "Lesson: Cells": a title, although it looks like "term: definition". */
const TITLE_LABEL =
  /^(?:(?:chapter|lesson|unit|module|topic|part|week|quarter|lecture|aralin|yunit|kabanata)\s*(?:\d+|[IVX]+)|topic|lesson|title|aralin|paksa)\s*[:–—-]\s*\S/i;
/** "Check pupils are equal" tells what to do; it does not explain a term. */
const INSTRUCTION =
  /^(?:check|ensure|assess|test|make|use|keep|find|determine|inspect|see|show|know|knowing)\b/i;
/** Labels that introduce a remark, not a term. */
const REMARK =
  /^(?:note|notes|remember|reminder|tip|important|examples?|homework|assignment|answer|question)$/i;
/** "term: definition", also with = or a dash. Not the colon of 10:30 or https://. */
const EXPLICIT = /^([^:=\n]{2,50}?)\s*(?::(?![\d/])|=|—|–|→|\s?-\s|\t)\s*(\S.*)$/;
/** "Inspection →" with the explanation on the line below. */
const POINTS_BELOW = /^[^→:=]{2,40}→$/;
/** Signs of a formula or a sum: study items are made from words. */
const mostlyWords = (s: string, isSum = false) =>
  (!isSum && !/[=∑∂√∆Δσπ×+^]/.test(s)) ||
  (s.match(/\p{L}/gu)?.length ?? 0) >= 0.7 * s.replace(/\s/g, '').length;

function isHeading(line: string): boolean {
  const t = line.trim();
  if (t.length <= 80 && TITLE_LABEL.test(t)) return true;
  if (EXPLICIT.test(t)) return false;
  if (t.length < 3 || t.length > 60 || BULLET.test(t)) return false;
  if (/[.!?]$/.test(t)) return false;
  if (/^[A-Z0-9 \-–:&/(),'’]+$/.test(t) && /[A-Z]{3}/.test(t)) return true;
  if (/:$/.test(t) && t.split(/\s+/).length <= 6) return true;
  const words = t.split(/\s+/);
  return (
    words.length <= 6 &&
    words.every(
      (w) => /^(?:[A-Z0-9(]|[&+→/-]$)/.test(w) || /^(of|and|the|in|to|a|ng|sa|at|ang)$/i.test(w),
    ) &&
    !/\b(is|are|ay|means)\b/i.test(t)
  );
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

const IMPLICIT = /^([A-Za-zÀ-ÿ][^,.:;\n]{1,45}?)\s+(?:is|are|means|refers to|ay)\s+(.{6,})$/i;

const FILIPINO_VERB =
  /^(?:nag|mag|nang|mang|ipin|pina|na(?=[bdgklmnpst])|[bdgklmnpstw](?:um|in)[aeiou])\p{L}{3,}/iu;

export function findDefinition(line: string): { term: string; definition: string } | null {
  const t = stripBullet(line).replace(/[.]+$/, '');
  if (t.length > 450 || PAPER_LABEL.test(t) || TITLE_LABEL.test(t)) return null;
  // Steps of a process, or the labels of a drawing: no explanation of a word.
  if ((t.match(/[→↔]/g)?.length ?? 0) > 1 || t.startsWith(PARTS_LABEL)) return null;
  for (const re of [EXPLICIT, IMPLICIT]) {
    const m = re.exec(t);
    if (!m) continue;
    const term = m[1]!.trim().replace(/^(the|a|an|ang)\s+/i, '');
    const definition = m[2]!.trim();
    // "Ang mga kasapi ay sumulat": they did something; it is not what they are.
    if (re === IMPLICIT && /\s+ay\s+/i.test(t) && FILIPINO_VERB.test(definition)) continue;
    if (re === IMPLICIT && (term.split(/\s+/).length > 4 || INSTRUCTION.test(term))) continue;
    if (term.split(/\s+/).length > 5 || term.length < 2 || REMARK.test(term)) continue;
    if (!/\p{L}{2}/u.test(term) || !/\p{L}/u.test(definition) || definition.length < 3) continue;

    if (
      !mostlyWords(term) ||
      !mostlyWords(definition, t.includes('=')) ||
      /\[unclear\]|^[^(]*\)|\([^)]*$/.test(term)
    )
      continue;
    if (
      /^(who|what|when|where|which|why|how|do|does|did|it|this|that|there|these|those|they|he|she|we|i)\b/i.test(
        term,
      )
    )
      continue;
    return { term: term[0]!.toUpperCase() + term.slice(1), definition };
  }
  return null;
}

/** Lines shorter than this are not taken for a full, wrapped line. */
const MIN_WRAPPED_CHARS = 20;

/**
 * Puts sentences that wrap over several lines back together, so a definition isn't cut off at the
 * end of its first line. Only when it is clear: the text started with a capital or a bullet, the
 * line is about as long as the lines around it (its next word would not have fit), it has no end
 * mark, and the next line goes on in lower case. Notes written all in lower case stay as they are.
 */
export function joinWrapped(lines: readonly string[]): string[] {
  const out: string[] = [];
  let open = false; // the last entry of `out` may continue on the next line
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (
      line &&
      POINTS_BELOW.test(out.at(-1) ?? '') &&
      !POINTS_BELOW.test(line) &&
      !BULLET.test(line)
    ) {
      out.push(`${out.pop()!} ${line}`);
      open = false;
      return;
    }
    const previous = lines[i - 1]?.trim() ?? '';
    if (open && /^\p{Ll}/u.test(line) && !EXPLICIT.test(line)) {
      const around = lines.slice(Math.max(0, i - 6), i + 6).map((l) => l.trim().length);
      const firstWord = /^\S+/.exec(line)![0].length;
      const full =
        previous.length >= MIN_WRAPPED_CHARS &&
        previous.length + 1 + firstWord >= 0.85 * Math.max(...around);
      const split = /\p{L}-$/u.test(previous);
      if (full || split) {
        const last = out.pop()!;
        out.push(split ? last.slice(0, -1) + line : `${last} ${line}`);
        open = !/[.!?;:]$/.test(line);
        return;
      }
    }
    out.push(line);
    open =
      (BULLET.test(line) || /^[^\p{L}]*\p{Lu}/u.test(line)) &&
      !/[.!?;:]$/.test(line) &&
      !isHeading(line);
  });
  return out;
}

/** Rows needed before cells next to each other are taken for a table, not for a drawing's labels. */
const MIN_TABLE_ROWS = 3;

/** Keeps the gaps between cells only in tables. */
export function tableRowsOnly(lines: readonly string[]): string[] {
  const out = [...lines];
  let start = 0;
  for (let i = 0; i <= lines.length; i++) {
    if (lines[i]?.includes(CELL_GAP)) continue;
    if (i - start < MIN_TABLE_ROWS) {
      for (let k = start; k < i; k++) out[k] = lines[k]!.replaceAll(CELL_GAP, '   ');
    }
    start = i + 1;
  }
  return out;
}

function sectionsOf(
  lines: string[],
  fallbackTitle: string,
  isDrawn: (line: string) => boolean,
): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!isDrawn(line) && !FORMULA.test(line) && isHeading(line)) {
      cur = { title: line.replace(/\s*[:→]$/, ''), lines: [] };
      out.push(cur);
    } else {
      if (!cur) {
        cur = { title: fallbackTitle, lines: [] };
        out.push(cur);
      }
      cur.lines.push(line);
    }
  }
  const filled = out.filter((s) => s.lines.length > 0);
  // Only lines that look like headings (a list of names): still something to study.
  if (filled.length === 0 && out.length > 0) {
    return [{ title: fallbackTitle, lines: out.map((s) => s.title) }];
  }
  return filled;
}

const short = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

export interface LocalInput {
  pages: LocalPage[];
  /** Used as the title when no heading is found. */
  fallbackTitle: string;
  /** Shown with the result; null = none (the student typed the text). */
  notice?: string | null;
}

const list = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

interface Card {
  front: string;
  back: string;
  topicKey: string | null;
}

/** "v = d/t" as a question about its right side. Results ("x = 6") say nothing on their own. */
function formulaCard(line: string): { front: string; back: string } | null {
  const m = /^\$([^=$]{1,12})=([^=$]+)\$$/.exec(line);
  if (!m || !/[A-Za-z]/.test(m[1]!) || !/[A-Za-z]/.test(m[2]!.replace(/\\[A-Za-z]+/g, '')))
    return null;
  return { front: `Complete the formula: $${m[1]}=$ ?`, back: line };
}

/** What a drawing's arrows say, as questions. */
function linkCards(links: readonly DrawnLink[], title: string, topicKey: string | null): Card[] {
  const cards: Card[] = [];
  for (const from of new Set(links.map((l) => l.from))) {
    const out = links.filter((l) => l.from === from);
    const to = list(out.map((l) => l.to));
    const arrows = out.every((l) => l.kind === 'arrow');
    const front =
      arrows && out.length === 1
        ? `In “${title}”, what comes after “${from}”?`
        : arrows
          ? `In “${title}”, what does “${from}” lead to?`
          : `In “${title}”, what is connected to “${from}”?`;
    cards.push({ front, back: to, topicKey });
  }
  return cards;
}

export function buildLocalExtraction({
  pages,
  fallbackTitle,
  notice = LOCAL_NOTICE,
}: LocalInput): unknown {
  const allLines = pages
    .flatMap((p) => joinWrapped(tableRowsOnly(p.text.split('\n'))))
    .filter((l) => !PAPER_LABEL.test(l));
  // Further down, it is the title of a part, not of the page.
  const firstHeading = allLines
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5)
    .find((l) => isHeading(l));
  const title = short((firstHeading ?? fallbackTitle).replace(/\s*[:→]$/, ''), 120) || 'Notes';

  const links = pages.flatMap((p) => p.links ?? []);
  /** Lines that tell what a drawing connects, not what a word means. */
  const drawn = new Map(linkLines(links).map((line) => [line, true]));
  const sections = sectionsOf(allLines, title, (line) => drawn.has(line)).slice(0, 30);

  // Each line is used once: as an explanation of a term, or as a fact.
  const seen = new Set<string>();
  const definitions: { term: string; definition: string; topicKey: string | null }[] = [];
  const parts = sections.map((s, i) => {
    const topicKey = `t${i + 1}`;
    const terms: string[] = [];
    const facts: string[] = [];
    for (const line of s.lines) {
      const d = drawn.has(line) ? null : findDefinition(line);
      const key = d?.term.toLowerCase();
      if (d && key && !seen.has(key) && definitions.length < 100) {
        seen.add(key);
        terms.push(short(d.term, 60));
        definitions.push({
          term: short(d.term, 100),
          definition: short(d.definition, 400),
          topicKey,
        });
      } else {
        const fact = stripBullet(line);
        if (fact.length > 3 && !facts.includes(fact)) facts.push(fact);
      }
    }
    return { topicKey, title: short(s.title, 100), terms, facts };
  });

  const topics = parts.map(({ topicKey, title: name, terms, facts }) => {
    const shown = terms.length > 8 ? [...terms.slice(0, 8), 'more'] : terms;
    const about = terms.length > 0 ? `Terms: ${list(shown)}.` : '';
    // Sentences sum a part up best. They are not repeated below it.
    const prose = facts.filter((f) => /[.!?]$/.test(f) && f.split(/\s+/).length >= 4);
    const told = facts.length > 2 || about ? prose.slice(0, about ? 1 : 2) : [];
    const summary =
      [about, ...told].filter(Boolean).join(' ') ||
      list(facts.slice(0, 4).map((f) => short(f, 140)));
    const keyPoints = facts
      .filter((f) => !told.includes(f) && f !== summary)
      .slice(0, LIMITS.maxKeyPoints)
      .map((f) => short(f, 300));
    return { key: topicKey, title: name, summary: short(summary, 600), keyPoints };
  });

  const flashcards: Card[] = definitions.map((d) => ({
    front: DOES.test(d.definition) ? `What does “${d.term}” do?` : `What does “${d.term}” mean?`,
    back: d.definition,
    topicKey: d.topicKey,
  }));
  const drawnIn = parts.find((p) => p.facts.some((f) => drawn.has(f)));
  flashcards.push(...linkCards(links, drawnIn?.title ?? title, drawnIn?.topicKey ?? null));
  for (const { topicKey, facts, title: name } of parts) {
    for (const fact of facts) {
      const labels = fact.startsWith(`${PARTS_LABEL}: `) && fact.slice(PARTS_LABEL.length + 2);
      const card = labels
        ? { front: `Name the labels on the drawing in “${name}”.`, back: labels }
        : FORMULA.test(fact)
          ? formulaCard(fact)
          : null;
      if (card) flashcards.push({ ...card, topicKey });
    }
  }
  const steps: { question: string; right: string; others: string[]; topicKey: string }[] = [];
  for (const { topicKey, facts } of parts) {
    for (const solution of solutionsIn(facts)) {
      const [first, last] = [solution[0]!, solution.at(-1)!];
      flashcards.push({ front: `Solve for $${last[1]}$: ${first}`, back: last, topicKey });
      if (solution.length < 3) continue;
      for (const [i, step] of solution.slice(0, -1).entries()) {
        const right = solution[i + 1]!;
        const question = `Solving ${first}: what comes after ${step}?`;
        flashcards.push({ front: question, back: right, topicKey });
        steps.push({ question, right, others: solution.filter((x) => x !== step), topicKey });
      }
    }
  }
  for (const { topicKey, facts } of parts) {
    for (const fact of facts.flatMap(sentences)) {
      if (flashcards.length >= 100) break;
      if (
        drawn.has(fact) ||
        fact.startsWith(PARTS_LABEL) ||
        REMARK.test(fact.split(/\s*[:–—-]/)[0]!)
      )
        continue;
      const card = blankOut(fact, [...seen]);
      if (card) flashcards.push({ ...card, topicKey });
    }
  }

  // A part with only short notes, like a list of names.
  for (const { topicKey, title: name, facts } of parts) {
    if (flashcards.some((c) => c.topicKey === topicKey)) continue;
    const back = short(facts.slice(0, 6).join('; '), 400);
    flashcards.push({ front: `What do your notes list under “${name}”?`, back, topicKey });
  }

  const quiz: unknown[] = [];
  const ask = (
    question: string,
    right: string,
    others: string[],
    explanation: string,
    topicKey: string | null,
  ) => {
    const choices = choicesFor(question, right, others, quiz.length);
    if (choices && quiz.length < 100) quiz.push({ question, ...choices, explanation, topicKey });
  };
  for (const d of definitions) {
    // Terms of the same part are the hardest to tell apart; the rest only fills up.
    const same = definitions.filter((o) => o !== d && o.topicKey === d.topicKey);
    const rest = definitions.filter((o) => o !== d && o.topicKey !== d.topicKey);
    const others = (same.length >= 3 ? same : [...same, ...rest])
      // Two terms with the same explanation would both be right.
      .filter((o) => o.definition.toLowerCase() !== d.definition.toLowerCase())
      .map((o) => o.term);
    const said = short(d.definition, 200);
    ask(
      DOES.test(d.definition) ? `Which one ${lowerFirst(said)}?` : `Which term means “${said}”?`,
      d.term,
      others,
      `Your notes say: ${short(d.term, 80)} — ${said}`,
      d.topicKey,
    );
  }
  for (const s of steps) {
    ask(s.question, s.right, s.others, `Your notes show: ${s.right}`, s.topicKey);
  }
  const labels = [...new Set(links.flatMap((l) => [l.from, l.to]))];
  for (const l of links) {
    if (l.kind !== 'arrow' || links.filter((o) => o.from === l.from).length > 1) continue;
    ask(
      `In “${drawnIn?.title ?? title}”, what comes after “${l.from}”?`,
      l.to,
      labels.filter((x) => x !== l.from),
      `Your notes show: ${l.from} → ${l.to}`,
      drawnIn?.topicKey ?? null,
    );
  }

  const mindMap: { key: string; label: string; parentKey: string | null }[] = [
    { key: 'm0', label: short(title, 60), parentKey: null },
  ];
  topics.forEach((t, i) => {
    // One part with the title of the page: its points belong to the middle.
    const alone = topics.length === 1 && short(t.title, 60) === short(title, 60);
    const key = alone ? 'm0' : `m${i + 1}`;
    if (!alone) mindMap.push({ key, label: short(t.title, 60), parentKey: 'm0' });
    const { terms } = parts[i]!;
    [...terms.slice(0, 5), ...t.keyPoints.slice(0, terms.length > 0 ? 1 : 3)].forEach((kp, j) => {
      if (mindMap.length < 40) {
        mindMap.push({ key: `${key}_${j}`, label: short(kp, 60), parentKey: key });
      }
    });
  });

  const warnings: { code: string; message: string; pageNumber: number | null }[] =
    notice === null ? [] : [{ code: 'other', message: notice, pageNumber: null }];
  for (const p of pages) {
    if (p.problem === 'blank_page') {
      warnings.push({
        code: 'blank_page',
        message: 'No text was found on this page.',
        pageNumber: p.pageNumber,
      });
    } else if (p.problem === 'unreadable_page') {
      warnings.push({
        code: 'unreadable_page',
        message: 'This page is a scan without readable text, so it was skipped.',
        pageNumber: p.pageNumber,
      });
    } else if (p.problem === 'failed_page') {
      warnings.push({
        code: 'unreadable_page',
        message: 'This page couldn’t be read, so it was skipped.',
        pageNumber: p.pageNumber,
      });
    } else if (p.problem === 'no_time') {
      warnings.push({
        code: 'unreadable_page',
        message: 'There wasn’t enough time to read this page. Upload it again on its own.',
        pageNumber: p.pageNumber,
      });
    } else if (p.unclearSegments.length > 0 || p.confidence === 'low') {
      warnings.push({
        code: 'unclear_text',
        message: 'Some words on this page were hard to read. Check the text.',
        pageNumber: p.pageNumber,
      });
    }
  }

  return {
    title,
    subject: '',
    language: /\b(ang|ng|sa|ay|mga|na|ito)\b/i.test(allLines.join(' ')) ? ['en', 'fil'] : ['en'],
    pages: pages.map((p) => ({
      pageNumber: p.pageNumber,
      extractedText: p.text.replaceAll(CELL_GAP, '   '),
      confidence: p.confidence,
      unclearSegments: p.unclearSegments,
    })),
    warnings,
    topics,
    definitions,
    flashcards: flashcards.slice(0, 150),
    quiz,
    mindMap,
  };
}
