import { StudyDataSchema } from '@notes-jpg/shared';
import { describe, expect, it } from 'vitest';
import { normalizeStudyData } from '../src/ai/normalize.js';
import { withMorePractice } from '../src/ai/practice.js';

const base = {
  title: 'Water',
  pages: [{ pageNumber: 1, extractedText: 'x', confidence: 'high', unclearSegments: [] }],
  topics: [
    {
      key: 't1',
      title: 'Water',
      summary: 'Plants also release water through their leaves.',
      keyPoints: [
        'The first dam in the valley opened in 1931.',
        'The second dam in the valley opened in 1954.',
        'The last dam in the valley opened in 1972.',
        'Nobody knows [unclear] about the old dam there.',
      ],
    },
  ],
  definitions: [
    ['Evaporation', 'heat turns water into vapor'],
    ['Condensation', 'vapor cools and forms clouds'],
    ['Runoff', 'water flows over the land'],
    ['Aquifer', 'rock that holds water below the ground'],
  ].map(([term, definition]) => ({ term, definition, topicKey: 't1' })),
  flashcards: [{ front: 'What is evaporation?', back: 'Heat turns water into vapor' }],
  quiz: [
    {
      question: 'Which process forms clouds?',
      choices: ['Condensation', 'Runoff', 'Evaporation', 'Aquifer'],
      answerIndex: 0,
      explanation: '',
    },
  ],
  mindMap: [],
};
const make = (raw: object = base) =>
  normalizeStudyData(raw, { pages: [{ pageNumber: 1, sourceName: 'a.jpg' }] });

describe('withMorePractice', () => {
  const before = make();
  const after = withMorePractice(before);

  it('keeps what is there and adds what is missing', () => {
    expect(after.flashcards.slice(0, 1)).toEqual(before.flashcards);
    expect(after.quiz.slice(0, 1)).toEqual(before.quiz);
    expect(after.flashcards.map((c) => c.front)).toEqual([
      'What is evaporation?',
      'What does “Condensation” mean?',
      'What does “Runoff” mean?',
      'What does “Aquifer” mean?',
      expect.stringContaining('opened in _____.'),
      expect.stringContaining('opened in _____.'),
      expect.stringContaining('opened in _____.'),
      expect.stringContaining('Plants also release water'),
    ]);
    // 3 terms not asked for yet, 4 meanings, 3 years.
    expect(after.quiz).toHaveLength(1 + 3 + 4 + 3);
    expect(() => StudyDataSchema.parse(after)).not.toThrow();
  });

  it('every question has one right answer, and years are mixed with years', () => {
    for (const q of after.quiz) {
      expect(new Set(q.choices.map((c) => c.toLowerCase())).size).toBe(q.choices.length);
      expect(q.choices.length).toBeGreaterThanOrEqual(3);
    }
    const years = after.quiz.filter((q) => q.question.includes('opened in'));
    expect(years).toHaveLength(3);
    for (const q of years) {
      expect([...q.choices].sort()).toEqual(['1931', '1954', '1972']);
      expect(q.explanation).toContain(q.choices[q.answerIndex]);
    }
  });

  it('never asks about unclear words, and adds nothing the second time', () => {
    expect(JSON.stringify([after.flashcards, after.quiz])).not.toContain('unclear');
    expect(withMorePractice(after)).toEqual(after);
  });

  it('stops at a number people can get through', () => {
    const many = make({
      ...base,
      definitions: Array.from({ length: 200 }, (_, i) => ({
        term: `Term${i}`,
        definition: `meaning number ${i}`,
      })),
    });
    const { flashcards, quiz } = withMorePractice(many);
    expect([flashcards.length, quiz.length]).toEqual([150, 100]);
  });

  it('an empty set stays empty', () => {
    const none = make({ pages: [], topics: [] });
    expect(withMorePractice(none)).toEqual(none);
  });

  it('asks for each step of a worked solution, not of a list of formulas', () => {
    const extractedText =
      'Solving for x\n\n$2x + 5 = 17$\n\n$$2x=12$$\n$x=\\frac{12}{2}$\n3) $x=6$\nPhysics\n$F=ma$\n$P=mgh$\n$m=4$';
    const { flashcards, quiz } = withMorePractice(
      make({ pages: [{ ...base.pages[0], extractedText }], topics: [] }),
    );
    expect(flashcards.map((c) => [c.front, c.back])).toEqual([
      ['Solve for $x$: $2x+5=17$', '$x=6$'],
      ['Solving $2x+5=17$: what comes after $2x+5=17$?', '$2x=12$'],
      ['Solving $2x+5=17$: what comes after $2x=12$?', '$x=\\frac{12}{2}$'],
      ['Solving $2x+5=17$: what comes after $x=\\frac{12}{2}$?', '$x=6$'],
    ]);
    expect(quiz.map((q) => q.choices[q.answerIndex])).toEqual([
      '$2x=12$',
      '$x=\\frac{12}{2}$',
      '$x=6$',
    ]);
  });
});
