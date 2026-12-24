import { LIMITS, type StudyData } from '@notes-jpg/shared';
import { blankOut, choicesFor, DOES, lowerFirst, solutionsIn } from './questions.js';

/** More would only be a pile nobody gets through, and slow a phone down. */
const MAX_CARDS = 150;
const MAX_QUIZ = 100;

const wordsIn = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .match(/[\p{L}\p{N}]{4,}|\p{N}+/gu)
      ?.filter((w) => w !== 'what') ?? [],
  );

/**
 * Adds a flashcard and quiz questions for everything in the study set that has none yet: each
 * term, and each sentence of the summaries and key points. By rules, from the same words, so it
 * adds no facts, takes no extra time and works the same for every reader.
 */
export function withMorePractice(data: StudyData): StudyData {
  const flashcards = [...data.flashcards];
  const quiz = [...data.quiz];
  const ids = new Set([...flashcards, ...quiz].map((x) => x.id));
  const newId = (letter: string, n: number): string => {
    const id = `${letter}${n}`;
    return ids.has(id) ? newId(letter, n + 1) : (ids.add(id), id);
  };
  const topic = (topicId?: string) => (topicId ? { topicId } : {});

  const cardWords = flashcards.map((c) => wordsIn(`${c.front} ${c.back}`));
  const fronts = new Set(flashcards.map((c) => c.front.toLowerCase()));
  const addCard = (front: string, back: string, topicId?: string) => {
    if (flashcards.length >= MAX_CARDS || fronts.has(front.toLowerCase())) return;
    fronts.add(front.toLowerCase());
    flashcards.push({ id: newId('f', flashcards.length + 1), front, back, ...topic(topicId) });
    cardWords.push(wordsIn(`${front} ${back}`));
  };
  const asked = new Set(quiz.map((q) => q.question.toLowerCase()));
  const addQuestion = (
    question: string,
    right: string,
    others: readonly string[],
    explanation: string,
    topicId?: string,
  ) => {
    if (quiz.length >= MAX_QUIZ || asked.has(question.toLowerCase())) return;
    const short = others.filter((o) => o.length <= LIMITS.shortText);
    if (right.length > LIMITS.shortText || question.length > LIMITS.mediumText) return;
    const choices = choicesFor(question, right, short, quiz.length);
    if (!choices) return;
    asked.add(question.toLowerCase());
    quiz.push({
      id: newId('q', quiz.length + 1),
      question,
      ...choices,
      explanation: explanation.slice(0, LIMITS.mediumText),
      ...topic(topicId),
    });
  };

  const { definitions } = data;
  const clear = definitions.filter((d) => !/\[unclear\]/i.test(`${d.term} ${d.definition}`));
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const includes = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase());
  const given = [...quiz];

  for (const { term, definition, topicId } of clear) {
    if (!flashcards.some((c) => includes(c.front, term) || same(c.back, term))) {
      const verb = DOES.test(definition) ? 'do' : 'mean';
      addCard(`What does “${term}” ${verb}?`, definition, topicId);
    }
  }
  /** The other terms, those of the same topic first: they are the hardest to tell apart. */
  const othersOf = (d: (typeof clear)[number]) => {
    const others = clear.filter((o) => !same(o.definition, d.definition) && !same(o.term, d.term));
    const near = others.filter((o) => o.topicId === d.topicId);
    return near.length >= 3 ? near : [...near, ...others.filter((o) => !near.includes(o))];
  };
  for (const d of clear) {
    const right = (q: StudyData['quiz'][number]) => q.choices[q.answerIndex] ?? '';
    if (given.some((q) => same(right(q), d.term)) || includes(d.definition, d.term)) continue;
    addQuestion(
      DOES.test(d.definition)
        ? `Which one ${lowerFirst(d.definition).replace(/[.;]$/, '')}?`
        : `Which term means “${d.definition}”?`,
      d.term,
      othersOf(d).map((o) => o.term),
      `Your notes say: ${d.term} — ${d.definition}`,
      d.topicId,
    );
  }
  for (const d of clear) {
    if (given.some((q) => includes(q.question, d.term))) continue;
    addQuestion(
      `What do your notes say about “${d.term}”?`,
      d.definition,
      othersOf(d).map((o) => o.definition),
      `Your notes say: ${d.term} — ${d.definition}`,
      d.topicId,
    );
  }

  // Worked solutions, from the pages: readers rarely ask about each step.
  const only = data.topics.length === 1 ? data.topics[0]!.id : undefined;
  for (const page of data.pages) {
    const lines = page.extractedText
      .split('\n')
      // "$$2x = 12$$", "1) $2x = 12$" and "$2x=12$" are the same step.
      .map((l) =>
        l
          .trim()
          .replace(/^\d+[.)]\s*/, '')
          .replaceAll('$$', '$'),
      )
      .map((l) => (/^\$[^$]+\$$/.test(l) ? l.replace(/(?<!\\[A-Za-z]+)\s+/g, '') : l))
      .filter(Boolean);
    for (const solution of solutionsIn(lines)) {
      const [first, last] = [solution[0]!, solution.at(-1)!];
      addCard(`Solve for $${last[1]}$: ${first}`, last, only);
      if (solution.length < 3) continue;
      for (const [i, step] of solution.slice(0, -1).entries()) {
        const right = solution[i + 1]!;
        const question = `Solving ${first}: what comes after ${step}?`;
        const others = solution.filter((x) => x !== step);
        addCard(question, right, only);
        addQuestion(question, right, others, `Your notes show: ${right}`, only);
      }
    }
  }

  const terms = definitions.map((d) => d.term);
  const blanks = data.topics.flatMap((t) =>
    [...t.keyPoints, ...t.summary.split(/(?<=[.!?])\s+(?=\p{Lu})/u)].flatMap((sentence) => {
      const said = sentence.trim();
      if (/^Terms: /.test(said)) return [];
      const blank = blankOut(said, terms);
      return blank ? [{ ...blank, said, topicId: t.id }] : [];
    }),
  );
  for (const b of blanks) {
    const words = wordsIn(b.said);
    // Most of its words are on one card already: that card asks the same.
    const known = cardWords.some((c) => {
      const shared = [...words].filter((w) => c.has(w)).length;
      return shared >= 0.7 * words.size;
    });
    if (!known) addCard(b.front, b.back, b.topicId);
  }
  // Years with years, amounts with amounts, words with words.
  const kindOf = (s: string) =>
    /^\d{4}$/.test(s) ? 'year' : /^\d/.test(s) ? 'number' : /^\p{Lu}/u.test(s) ? 'name' : 'word';
  for (const b of blanks) {
    const others = blanks.filter(
      (o) => kindOf(o.back) === kindOf(b.back) && !includes(b.said.replace(b.back, ''), o.back),
    );
    addQuestion(
      b.front,
      b.back,
      others.map((o) => o.back),
      `Your notes say: ${b.said}`,
      b.topicId,
    );
  }
  return { ...data, flashcards, quiz };
}
