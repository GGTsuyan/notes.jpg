/**
 * Rule-based study material from transcribed text. Pure and deterministic: it only rearranges
 * what is written in the notes (no outside facts), and returns the same raw JSON shape the AI
 * providers return, so normalize + StudyData validation apply unchanged.
 */

import { CELL_GAP } from './layout.js';

export interface LocalPage {
  pageNumber: number;
  text: string;
  confidence: 'high' | 'medium' | 'low';
  unclearSegments: string[];
  /** What the arrows of a drawing connect; also told in the text. */
  links?: readonly { from: string; to: string; kind: 'arrow' | 'both' | 'line' }[];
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

export function findDefinition(line: string): { term: string; definition: string } | null {
  const t = stripBullet(line).replace(/[.]+$/, '');
  if (t.length > 450 || PAPER_LABEL.test(t) || TITLE_LABEL.test(t)) return null;
  for (const re of [EXPLICIT, IMPLICIT]) {
    const m = re.exec(t);
    if (!m) continue;
    const term = m[1]!.trim().replace(/^(the|a|an|ang)\s+/i, '');
    const definition = m[2]!.trim();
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

function sectionsOf(lines: string[], fallbackTitle: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (isHeading(line)) {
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

  const sections = sectionsOf(allLines, title);
  const topics = sections.slice(0, 12).map((s, i) => {
    const body = s.lines.map(stripBullet);
    const keyPoints = body
      .filter((l) => l.length > 3)
      .slice(0, 8)
      .map((l) => short(l, 300));
    const summary = short(sentences(body.join(' ')).slice(0, 3).join(' ') || body.join(' '), 600);
    return { key: `t${i + 1}`, title: short(s.title, 100), summary, keyPoints };
  });

  const seen = new Set<string>();
  const definitions: { term: string; definition: string; topicKey: string | null }[] = [];
  sections.slice(0, 12).forEach((s, i) => {
    for (const line of s.lines) {
      const d = findDefinition(line);
      const key = d?.term.toLowerCase();
      if (!d || !key || seen.has(key)) continue;
      seen.add(key);
      definitions.push({
        term: short(d.term, 100),
        definition: short(d.definition, 400),
        topicKey: `t${i + 1}`,
      });
    }
  });
  const defs = definitions.slice(0, 40);

  const flashcards: { front: string; back: string; topicKey: string | null }[] = defs.map((d) => ({
    front: `What is ${d.term}?`,
    back: d.definition,
    topicKey: d.topicKey,
  }));
  if (flashcards.length < 6) {
    for (const t of topics) {
      for (const kp of t.keyPoints.slice(0, 3)) {
        if (flashcards.length >= 12) break;
        flashcards.push({ front: `${t.title}: recall this point`, back: kp, topicKey: t.key });
      }
    }
  }

  const quiz: unknown[] = [];
  if (defs.length >= 4) {
    defs.slice(0, 20).forEach((d, i) => {
      const others = defs.filter((_, j) => j !== i).map((x) => x.term);
      const wrong = [...others.slice(i % others.length), ...others].slice(0, 3);
      const pos = i % 4;
      const choices = [...wrong];
      choices.splice(pos, 0, d.term);
      quiz.push({
        question: `Which term matches this description from your notes? “${short(d.definition, 200)}”`,
        choices,
        answerIndex: pos,
        explanation: `Your notes say: ${short(d.term, 80)} — ${short(d.definition, 200)}`,
        topicKey: d.topicKey,
      });
    });
  }

  const mindMap: { key: string; label: string; parentKey: string | null }[] = [
    { key: 'm0', label: short(title, 60), parentKey: null },
  ];
  topics.forEach((t, i) => {
    const key = `m${i + 1}`;
    mindMap.push({ key, label: short(t.title, 60), parentKey: 'm0' });
    t.keyPoints.slice(0, 3).forEach((kp, j) => {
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
    definitions: defs,
    flashcards: flashcards.slice(0, 40),
    quiz,
    mindMap,
  };
}
