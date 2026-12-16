import { LIMITS, parseStudyDataDraft, type MindMapNode, type StudyData } from '@notes-jpg/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const DRAFT_KEY = 'notesjpg:draft:v1';
const savedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as StudyData;

/** Item cards start closed; the editing tests need their fields. */
async function openAllCards(user: ReturnType<typeof userEvent.setup>) {
  for (const button of screen.queryAllByRole('button', { name: /^Edit / }))
    await user.click(button);
}

async function openSection(name: RegExp, studyData: StudyData = sampleStudyData) {
  const user = userEvent.setup();
  renderApp('/review', { initialState: { studyData }, draftDebounceMs: 0 });
  await user.click(screen.getByRole('tab', { name }));
  await openAllCards(user);
  return user;
}

const item = (name: string) => within(screen.getByRole('listitem', { name }));

/** Every saved draft must stay structurally valid. */
async function expectSaved(check: (d: StudyData) => void) {
  await waitFor(() => {
    const d = savedDraft();
    expect(parseStudyDataDraft(d).success).toBe(true);
    check(d);
  });
}

describe('TopicsEditor', () => {
  it('edits title, summary and key points', async () => {
    const user = await openSection(/Summary/);
    const title = screen.getByLabelText('Topic 1 title');
    await user.clear(title);
    await user.type(title, 'Cell parts');
    const summary = screen.getAllByLabelText('Summary')[0]!;
    await user.clear(summary);
    await user.type(summary, 'Short summary');
    await user.type(item('Topic 1').getByLabelText('Key point 1'), ' only');
    await expectSaved((d) => {
      expect(d.topics[0]!.title).toBe('Cell parts');
      expect(d.topics[0]!.summary).toBe('Short summary');
      expect(d.topics[0]!.keyPoints[0]).toBe('Plasma membrane controls what enters only');
    });
  });

  it('adds a topic (focusing its title), reorders and removes topics with undo', async () => {
    const user = await openSection(/Summary/);
    await user.click(screen.getByRole('button', { name: 'Add topic' }));
    const newTitle = screen.getByLabelText('Topic 3 title');
    expect(newTitle).toHaveFocus();
    await user.type(newTitle, 'Transport');
    await user.click(screen.getByRole('button', { name: 'Move topic 3 up' }));
    expect(screen.getByLabelText('Topic 2 title')).toHaveValue('Transport');
    // Focus follows the moved topic.
    expect(screen.getByRole('button', { name: 'Move topic 2 up' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Remove topic 1' }));
    expect(screen.getByLabelText('Topic 1 title')).toHaveValue('Transport');
    expect(screen.queryByDisplayValue('Cell structure')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await openAllCards(user); // a restored card comes back closed
    expect(screen.getByLabelText('Topic 1 title')).toHaveValue('Cell structure');
    await expectSaved((d) =>
      expect(d.topics.map((t) => t.title)).toEqual(['Cell structure', 'Transport', 'Energy']),
    );
  });

  it('adds, moves and removes key points', async () => {
    const user = await openSection(/Summary/);
    const topic = item('Topic 1');
    await user.click(topic.getByRole('button', { name: 'Add key point' }));
    const point = topic.getByLabelText('Key point 3');
    expect(point).toHaveFocus();
    await user.type(point, 'Cytoplasm');
    await user.click(topic.getByRole('button', { name: 'Move key point 3 up' }));
    expect(topic.getByLabelText('Key point 2')).toHaveValue('Cytoplasm');
    await user.click(topic.getByRole('button', { name: 'Remove key point 1' }));
    await expectSaved((d) =>
      expect(d.topics[0]!.keyPoints).toEqual(['Cytoplasm', 'Nucleus holds DNA']),
    );
  });

  it('shows "Key point can’t be empty" after leaving an empty point', async () => {
    const user = await openSection(/Summary/);
    await user.clear(item('Topic 1').getByLabelText('Key point 1'));
    await user.tab();
    expect(screen.getByText('Key point can’t be empty.')).toBeInTheDocument();
    expect(screen.getByText(/Topic 1: key point 1 is empty/)).toBeInTheDocument();
  });

  it('disables "Add key point" at the cap with a reason', async () => {
    const full: StudyData = {
      ...sampleStudyData,
      topics: [
        {
          ...sampleStudyData.topics[0]!,
          keyPoints: Array.from({ length: LIMITS.maxKeyPoints }, (_, i) => `p${i}`),
        },
      ],
    };
    await openSection(/Summary/, full);
    expect(screen.getByRole('button', { name: 'Add key point' })).toBeDisabled();
    expect(screen.getByText('Up to 20 key points')).toBeInTheDocument();
  });
});

describe('DefinitionsEditor', () => {
  it('edits term, definition and topic link; adds, moves and removes', async () => {
    const user = await openSection(/Definitions/);
    const first = item('Definition 1');
    await user.clear(first.getByLabelText('Term'));
    await user.type(first.getByLabelText('Term'), 'Organelles');
    await user.type(first.getByLabelText('Definition'), ' Like tiny organs.');
    await user.selectOptions(first.getByLabelText('Topic'), 'Energy');

    await user.click(screen.getByRole('button', { name: 'Add definition' }));
    expect(item('Definition 3').getByLabelText('Term')).toHaveFocus();
    await user.type(item('Definition 3').getByLabelText('Term'), 'Osmosis');
    await user.type(item('Definition 3').getByLabelText('Definition'), 'Water movement.');
    await user.click(screen.getByRole('button', { name: 'Move definition 3 up' }));
    await user.click(screen.getByRole('button', { name: 'Remove definition 1' }));
    await expectSaved((d) => {
      expect(d.definitions.map((x) => x.term)).toEqual(['Osmosis', 'ATP']);
    });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await expectSaved((d) => {
      expect(d.definitions[0]).toMatchObject({
        term: 'Organelles',
        definition: 'A specialised structure inside a cell. Like tiny organs.',
        topicId: 't2',
      });
    });
  });

  it('unlinks items when their topic is removed', async () => {
    const user = await openSection(/Summary/);
    await user.click(screen.getByRole('button', { name: 'Remove topic 2' }));
    await user.click(screen.getByRole('tab', { name: /Definitions/ }));
    await openAllCards(user);
    expect(item('Definition 2').getByLabelText('Topic')).toHaveValue('');
    expect(item('Definition 1').getByLabelText('Topic')).toHaveValue('t1');
  });
});

describe('FlashcardsEditor', () => {
  it('edits front/back, adds, moves and removes cards', async () => {
    const user = await openSection(/Flashcards/);
    const card = item('Flashcard 1');
    await user.clear(card.getByLabelText('Back'));
    await user.type(card.getByLabelText('Back'), 'Mitochondria');
    await user.click(screen.getByRole('button', { name: 'Add flashcard' }));
    const front = item('Flashcard 3').getByLabelText('Front');
    expect(front).toHaveFocus();
    await user.type(front, 'What holds DNA?');
    await user.type(item('Flashcard 3').getByLabelText('Back'), 'Nucleus');
    await user.click(screen.getByRole('button', { name: 'Move flashcard 1 down' }));
    expect(item('Flashcard 2').getByLabelText('Back')).toHaveValue('Mitochondria');
    await user.click(screen.getByRole('button', { name: 'Remove flashcard 1' }));
    await expectSaved((d) =>
      expect(d.flashcards.map((f) => [f.front, f.back])).toEqual([
        ['What is the powerhouse of the cell?', 'Mitochondria'],
        ['What holds DNA?', 'Nucleus'],
      ]),
    );
  });

  it('flags an empty front inline and in the footer', async () => {
    const user = await openSection(/Flashcards/);
    await user.clear(item('Flashcard 1').getByLabelText('Front'));
    await user.tab();
    expect(screen.getByText('Front can’t be empty.')).toBeInTheDocument();
    expect(screen.getByText(/Flashcard 1: front is empty/)).toBeInTheDocument();
  });

  it('first/last move buttons are disabled', async () => {
    await openSection(/Flashcards/);
    expect(screen.getByRole('button', { name: 'Move flashcard 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move flashcard 2 down' })).toBeDisabled();
  });
});

describe('QuizEditor', () => {
  it('edits question/explanation, picks the answer and edits choices', async () => {
    const user = await openSection(/Quiz/);
    await user.type(screen.getByLabelText('Question'), ' (cell)');
    await user.clear(screen.getByLabelText('Explanation'));
    await user.type(screen.getByLabelText('Explanation'), 'Respiration.');
    await user.click(screen.getByRole('radio', { name: 'Choice 3 is correct' }));
    await user.clear(screen.getByLabelText('Question 1 choice 3'));
    await user.type(screen.getByLabelText('Question 1 choice 3'), 'Mitochondria');
    await expectSaved((d) =>
      expect(d.quiz[0]).toMatchObject({
        question: 'Which organelle produces ATP? (cell)',
        explanation: 'Respiration.',
        answerIndex: 2,
        choices: ['Nucleus', 'Mitochondrion', 'Mitochondria'],
      }),
    );
  });

  it('moves and removes choices keeping the correct answer', async () => {
    const user = await openSection(/Quiz/);
    // Correct = "Mitochondrion" (choice 2). Move it up → choice 1.
    await user.click(screen.getByRole('button', { name: 'Move choice 2 up' }));
    expect(screen.getByRole('radio', { name: 'Choice 1 is correct' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Remove choice 2' }));
    await expectSaved((d) =>
      expect(d.quiz[0]).toMatchObject({ choices: ['Mitochondrion', 'Ribosome'], answerIndex: 0 }),
    );
    // Two choices left: removing is disabled.
    expect(screen.getByRole('button', { name: 'Remove choice 1' })).toBeDisabled();
  });

  it('adds choices up to 6 and then disables "Add choice"', async () => {
    const user = await openSection(/Quiz/);
    for (let i = 0; i < 3; i++)
      await user.click(screen.getByRole('button', { name: 'Add choice' }));
    expect(screen.getByLabelText('Question 1 choice 6')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Add choice' })).toBeDisabled();
    expect(screen.getByText('Up to 6 choices')).toBeInTheDocument();
  });

  it('adds a question with two empty choices and removes questions', async () => {
    const user = await openSection(/Quiz/);
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const q2 = item('Question 2');
    expect(q2.getByLabelText('Question')).toHaveFocus();
    expect(q2.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText(/3 fields are empty/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove question 2' }));
    expect(screen.getByText('Changes are saved in this browser as you type.')).toBeInTheDocument();
  });
});

describe('MindMapEditor', () => {
  it('renames, adds a branch, a child and a sibling', async () => {
    const user = await openSection(/Mind map/);
    await user.clear(screen.getByLabelText('Central idea'));
    await user.type(screen.getByLabelText('Central idea'), 'The cell');
    await user.click(screen.getByRole('button', { name: 'Add branch' }));
    expect(screen.getByLabelText('Branch 3')).toHaveFocus();
    await user.type(screen.getByLabelText('Branch 3'), 'Transport');
    await user.click(screen.getByRole('button', { name: 'Add a branch under 3' }));
    expect(screen.getByLabelText('Branch 3.1')).toHaveFocus();
    await user.type(screen.getByLabelText('Branch 3.1'), 'Osmosis');
    await user.click(screen.getByRole('button', { name: 'Add a branch after 3.1' }));
    await user.type(screen.getByLabelText('Branch 3.2'), 'Diffusion');
    await expectSaved((d) => {
      expect(d.mindMap.label).toBe('The cell');
      expect(d.mindMap.children[2]).toMatchObject({
        label: 'Transport',
        children: [{ label: 'Osmosis' }, { label: 'Diffusion' }],
      });
    });
  });

  it('moves and removes branches (with subtree) and can undo', async () => {
    const user = await openSection(/Mind map/);
    await user.click(screen.getByRole('button', { name: 'Move branch 2 up' }));
    expect(screen.getByLabelText('Branch 1')).toHaveValue('Energy');
    await user.click(screen.getByRole('button', { name: 'Remove branch 2' }));
    expect(screen.queryByDisplayValue('Membrane')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByLabelText('Branch 2.1')).toHaveValue('Membrane');
  });

  it('disables adding below the deepest level and shows the limits', async () => {
    let node: MindMapNode = { id: 'n5', label: 'L5', children: [] };
    for (let d = 4; d >= 1; d--) node = { id: `n${d}`, label: `L${d}`, children: [node] };
    await openSection(/Mind map/, { ...sampleStudyData, mindMap: node });
    expect(screen.getByRole('button', { name: 'Add a branch under 1.1.1.1' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Add a branch under 1.1.1.1' }).parentElement,
    ).toHaveAttribute('title', 'Deepest level reached (5 levels)');
    expect(screen.getByRole('button', { name: 'Add a branch under 1.1.1' })).toBeEnabled();
    expect(screen.getByText(/5 of 300 nodes/)).toBeInTheDocument();
  });

  it('disables "Add branch" when the root has 20 branches', async () => {
    const children = Array.from({ length: LIMITS.maxMindMapChildren }, (_, i) => ({
      id: `c${i}`,
      label: `C${i}`,
      children: [],
    }));
    await openSection(/Mind map/, {
      ...sampleStudyData,
      mindMap: { id: 'r', label: 'R', children },
    });
    expect(screen.getByRole('button', { name: 'Add branch' })).toBeDisabled();
    expect(screen.getByText('At most 20 branches per node')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a branch after 1' })).toBeDisabled();
  });
});

describe('PagesEditor', () => {
  it('edits the extracted text of a page', async () => {
    const user = await openSection(/Pages/);
    const text = screen.getByLabelText('Text of page 2');
    await user.clear(text);
    await user.type(text, 'Mitochondria produce [[unclear] ATP.');
    await expectSaved((d) =>
      expect(d.pages[1]!.extractedText).toBe('Mitochondria produce [unclear] ATP.'),
    );
  });
});
