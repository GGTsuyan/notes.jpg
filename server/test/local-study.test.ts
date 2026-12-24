import { describe, expect, it } from 'vitest';
import { linkLines, type DrawnLink } from '../src/ai/local/links.js';
import { buildLocalExtraction } from '../src/ai/local/study.js';

interface Raw {
  topics: { title: string; summary: string; keyPoints: string[] }[];
  definitions: { term: string; definition: string }[];
  flashcards: { front: string; back: string }[];
  quiz: { question: string; choices: string[]; answerIndex: number }[];
  mindMap: { label: string }[];
}
const study = (text: string, links?: DrawnLink[]) =>
  buildLocalExtraction({
    pages: [
      { pageNumber: 1, text, confidence: 'high', unclearSegments: [], ...(links ? { links } : {}) },
    ],
    fallbackTitle: 'photo',
  }) as Raw;
const arrow = (from: string, to: string): DrawnLink => ({ from, to, kind: 'arrow' });

describe('study sets from the rules', () => {
  const cells = study(
    `Cell Parts
Nucleus: controls the cell and holds the DNA
Ribosome: makes proteins for the cell
Vacuole: stores water and food`,
  );

  it('says each thing once', () => {
    expect(cells.topics).toHaveLength(1);
    expect(cells.topics[0]!.summary).toBe('Terms: Nucleus, Ribosome and Vacuole.');
    expect(cells.topics[0]!.keyPoints).toEqual([]);
    expect(cells.definitions).toHaveLength(3);
    const backs = cells.flashcards.map((c) => c.back);
    expect(new Set(backs).size).toBe(backs.length);
    expect(cells.mindMap.map((m) => m.label)).toEqual([
      'Cell Parts',
      'Nucleus',
      'Ribosome',
      'Vacuole',
    ]);
  });

  it('asks what something does, or what it means', () => {
    expect(cells.flashcards.map((c) => c.front)).toEqual([
      'What does “Nucleus” do?',
      'What does “Ribosome” do?',
      'What does “Vacuole” do?',
    ]);
    expect(study('Cell: the basic unit of life').flashcards[0]!.front).toBe(
      'What does “Cell” mean?',
    );
  });

  it('fills up with sentences that miss a word, taken from the notes', () => {
    const { flashcards } = study(
      `Kilusang Propaganda
Layunin: humingi ng pagbabago sa pamahalaan
Nagsimula ito noong 1872 sa Espanya.`,
    );
    expect(flashcards).toContainEqual({
      front: 'Fill in the blank: “Nagsimula ito noong _____ sa Espanya.”',
      back: '1872',
      topicKey: 't1',
    });
  });

  it('gives four different choices with one right answer', () => {
    const { quiz } = study(
      `Economics
Demand: how much people want to buy
Supply: how much sellers offer at a price
Equilibrium: supply and demand are equal
Shortage: demand is larger than supply
Lack: demand is larger than supply`,
    );
    expect(quiz.length).toBeGreaterThanOrEqual(4);
    for (const q of quiz) expect(new Set(q.choices).size).toBe(4);
    // Two terms with the same meaning are never both among the choices.
    for (const q of quiz.filter((x) => x.question.includes('larger than supply')))
      expect(q.choices.filter((c) => c === 'Shortage' || c === 'Lack')).toHaveLength(1);
    expect(new Set(quiz.map((q) => q.answerIndex)).size).toBeGreaterThan(1);
  });

  it('asks about the steps of a drawing, and does not take them for definitions', () => {
    const steps = ['Grass', 'Grasshopper', 'Frog', 'Snake', 'Eagle'];
    const links = steps.slice(1).map((to, i) => arrow(steps[i]!, to));
    const s = study(`Food Chain\n${linkLines(links).join('\n')}`, links);
    expect(s.definitions).toEqual([]);
    expect(s.topics[0]!.summary).toBe('Grass → Grasshopper → Frog → Snake → Eagle');
    expect(s.flashcards[0]).toMatchObject({
      front: 'In “Food Chain”, what comes after “Grass”?',
      back: 'Grasshopper',
    });
    expect(s.quiz).toHaveLength(4);
    for (const q of s.quiz) {
      const from = /after “(.+)”/.exec(q.question)![1]!;
      expect(q.choices[q.answerIndex]).toBe(steps[steps.indexOf(from) + 1]);
    }
  });

  it('a single arrow in the notes still explains a term', () => {
    expect(study('Notes\nInspection → look for problems').definitions).toHaveLength(1);
  });

  it('asks for formulas, not for results', () => {
    const { flashcards, definitions } = study(
      'Physics\n$v=\\frac{d}{t}$\n$x=6$\n$2x+5=17$\nLabels on the drawing: Force, Mass',
    );
    expect(definitions).toEqual([]);
    expect(flashcards.map((c) => c.front)).toEqual([
      'Complete the formula: $v=$ ?',
      'Name the labels on the drawing in “Physics”.',
    ]);
  });

  it('asks for each step of a worked solution, not of a list of formulas', () => {
    const { flashcards, quiz } = study(
      'Solving for x\n$2x+5=17$\n$2x=12$\n$x=\\frac{12}{2}$\n$x=6$\nPhysics\n$F=ma$\n$P=mgh$\n$m=4$',
    );
    const about = flashcards.filter((c) => /^Solv/.test(c.front));
    expect(about.map((c) => [c.front, c.back])).toEqual([
      ['Solve for $x$: $2x+5=17$', '$x=6$'],
      ['Solving $2x+5=17$: what comes after $2x+5=17$?', '$2x=12$'],
      ['Solving $2x+5=17$: what comes after $2x=12$?', '$x=\\frac{12}{2}$'],
      ['Solving $2x+5=17$: what comes after $x=\\frac{12}{2}$?', '$x=6$'],
    ]);
    expect(quiz).toHaveLength(3);
    for (const q of quiz) expect(about.map((c) => c.back)).toContain(q.choices[q.answerIndex]);
  });
});

describe('linkLines', () => {
  it('writes steps on one line, circles back to the start, and branches one by one', () => {
    expect(linkLines([arrow('B', 'C'), arrow('A', 'B')])).toEqual(['A → B → C']);
    expect(linkLines([arrow('A', 'B'), arrow('B', 'C'), arrow('C', 'A')])).toEqual([
      'A → B → C → A',
    ]);
    expect(linkLines([arrow('A', 'B'), arrow('A', 'C'), { from: 'B', to: 'D', kind: 'line' }]))
      .toMatchInlineSnapshot(`
        [
          "A → B",
          "A → C",
          "B — D",
        ]
      `);
  });
});
