/**
 * Rule-based study material from transcribed text. Pure and deterministic: it only rearranges
 * what is written in the notes (no outside facts), and returns the same raw JSON shape the AI
 * providers return, so normalize + StudyData validation apply unchanged.
 */

export interface LocalPage {
  pageNumber: number;
  text: string;
  confidence: 'high' | 'medium' | 'low';
  unclearSegments: string[];
  /** Set when the page had no readable text (blank, or a scan with no text layer). */
  problem?: 'blank_page' | 'unreadable_page';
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

const BULLET = /^\s*(?:[-*•▪◦·]|\d{1,2}[.)])\s+/;
const stripBullet = (l: string) => l.replace(BULLET, '').trim();

function isHeading(line: string): boolean {
  const t = line.trim();
  if (t.length < 3 || t.length > 60 || BULLET.test(t)) return false;
  if (/[.!?]$/.test(t)) return false;
  if (/^[A-Z0-9 \-–:&/(),'’]+$/.test(t) && /[A-Z]{3}/.test(t)) return true;
  if (/:$/.test(t) && t.split(/\s+/).length <= 6) return true;
  const words = t.split(/\s+/);
  return (
    words.length <= 6 &&
    words.every((w) => /^[A-Z0-9(]/.test(w) || /^(of|and|the|in|to|a|ng|sa|at|ang)$/i.test(w)) &&
    !/\b(is|are|ay|means)\b/i.test(t)
  );
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

const DEF_PATTERNS: RegExp[] = [
  /^([^:=\n]{2,50}?)\s*(?::|=|—|–|\s-\s)\s*(.{6,})$/,
  /^([A-Za-zÀ-ÿ][^,.:;\n]{1,45}?)\s+(?:is|are|means|refers to|ay)\s+(.{6,})$/i,
];

export function findDefinition(line: string): { term: string; definition: string } | null {
  const t = stripBullet(line).replace(/[.]+$/, '');
  if (t.length > 220 || t.split(/\s+/).length < 3) return null;
  for (const re of DEF_PATTERNS) {
    const m = re.exec(t);
    if (!m) continue;
    const term = m[1]!.trim().replace(/^(the|a|an|ang)\s+/i, '');
    const definition = m[2]!.trim();
    if (term.split(/\s+/).length > 5 || term.length < 2) continue;
    if (/^(it|this|that|there|these|those|they|he|she|we|i)\b/i.test(term)) continue;
    return { term: term[0]!.toUpperCase() + term.slice(1), definition };
  }
  return null;
}

function sectionsOf(lines: string[], fallbackTitle: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (isHeading(line)) {
      cur = { title: line.replace(/:$/, '').trim(), lines: [] };
      out.push(cur);
    } else {
      if (!cur) {
        cur = { title: fallbackTitle, lines: [] };
        out.push(cur);
      }
      cur.lines.push(line);
    }
  }
  return out.filter((s) => s.lines.length > 0);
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
  const allLines = pages.flatMap((p) => p.text.split('\n'));
  const firstHeading = allLines.map((l) => l.trim()).find((l) => isHeading(l));
  const title = short((firstHeading ?? fallbackTitle).replace(/:$/, ''), 120) || 'Notes';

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
      extractedText: p.text,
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
