import { type StudyData } from '@notes-jpg/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MathText } from '../src/components/MathText';
import { MindMapView } from '../src/components/review/MindMapView';
import { buildSearchIndex, foldForSearch, searchIndex } from '../src/lib/search';
import { clearProgressCache } from '../src/state/progressStore';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

/**
 * Math in the study companion: every surface shows `$2^{\text{nd}}$` as rendered math (MathML)
 * or, where MathML can't be shown (SVG text, aria-labels, search snippets), as readable Unicode
 * ("2ⁿᵈ"). Never the LaTeX source.
 */

const ND = '$2^{\\text{nd}}$';
const RIGHT = `${ND} right intercostal space`;
const LEFT = `${ND} left intercostal space`;
const RD = '$3^{\\text{rd}}$ left intercostal space';

const data: StudyData = {
  ...sampleStudyData,
  topics: [
    { ...sampleStudyData.topics[0]!, id: 't1', title: `Heart sounds at the ${ND} space` },
    sampleStudyData.topics[1]!,
  ],
  flashcards: [
    {
      id: 'f1',
      front: 'Where is the Aortic sound heard?',
      back: RIGHT,
      topicId: 't1',
    },
  ],
  quiz: [
    {
      id: 'q1',
      question: 'Where is the Aortic heart sound auscultated?',
      choices: [RIGHT, LEFT, RD],
      answerIndex: 0,
      explanation: `Aortic: ${RIGHT}.`,
      topicId: 't1',
    },
  ],
  mindMap: {
    id: 'm',
    label: 'Heart',
    children: [
      {
        id: 'm1',
        label: `Aortic: ${ND} right ICS`,
        children: [{ id: 'm11', label: `Pulmonic: ${LEFT}`, children: [] }],
      },
    ],
  },
};

/** Text with no LaTeX source left in it. */
function expectNoLatex(el: Element | null) {
  expect(el).not.toBeNull();
  expect(el!.textContent).not.toMatch(/\$|\\text|\^\{/);
}

beforeEach(() => {
  localStorage.clear();
  clearProgressCache();
});

describe('MathText fallback', () => {
  it('shows readable Unicode, never LaTeX, until the renderer is ready', async () => {
    const { container } = render(
      <p>
        <MathText text={RIGHT} />
      </p>,
    );
    // Whatever the moment (renderer loading or loaded), the source is never shown.
    expectNoLatex(container);
    expect(container.textContent).toMatch(/^2(ⁿᵈ|nd) right intercostal space$/);
    await waitFor(() => expect(container.querySelector('math')).not.toBeNull());
    expectNoLatex(container);
  });
});

describe('quiz session', () => {
  it('renders math in the question, choices, marks, explanation and summary', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/study/quiz?mode=all', { initialState: { studyData: data } });
    const group = screen.getByRole('radiogroup');
    await waitFor(() => expect(group.querySelectorAll('math')).toHaveLength(3));
    expectNoLatex(group);
    // The topic label above the question too.
    expect(screen.getByText(/Heart sounds at the/).querySelector('math')).not.toBeNull();

    // Pick a wrong answer: both marks are on rendered choices.
    const wrong = screen.getAllByRole('radio')[1]!;
    await user.click(wrong);
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    const right = screen.getByText('Correct answer').closest('label')!;
    const mine = screen.getByText('Your answer').closest('label')!;
    expect(right.querySelector('math')).not.toBeNull();
    expect(mine.querySelector('math')).not.toBeNull();
    expectNoLatex(group);
    const feedback = screen.getByTestId('quiz-feedback');
    expect(feedback.querySelector('math')).not.toBeNull();
    expectNoLatex(feedback);
    // The screen reader announcement is words, not LaTeX.
    expect(container.querySelector('[aria-live]')!.textContent).toBe(
      'Not quite. The correct answer is 2ⁿᵈ right intercostal space.',
    );

    await user.click(screen.getByRole('button', { name: 'See results' }));
    const review = screen.getByRole('region', { name: 'To go over' });
    await waitFor(() => expect(review.querySelectorAll('dd math')).toHaveLength(2));
    expectNoLatex(review);
    expect(within(review).getByText('Correct answer:').nextElementSibling!.textContent).toMatch(
      /right intercostal space/,
    );
  });
});

describe('flashcard session', () => {
  it('renders math on the front, the back and the topic', async () => {
    const user = userEvent.setup();
    renderApp('/study/flashcards?mode=all', { initialState: { studyData: data } });
    const card = screen.getByTestId('flashcard');
    await waitFor(() => expect(card.querySelector('math')).not.toBeNull()); // topic label
    await user.click(screen.getByRole('button', { name: 'Flip' }));
    await waitFor(() => expect(card.querySelectorAll('math').length).toBeGreaterThanOrEqual(2));
    expectNoLatex(card);
    expect(card.textContent).toMatch(/right intercostal space/);
    await user.click(screen.getByRole('button', { name: 'Still learning' }));
    expect(screen.getByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expectNoLatex(screen.getByRole('heading', { name: 'Session complete' }).parentElement);

    // The hub's "Needs more work" list shows the topic title rendered.
    await user.click(screen.getAllByRole('link', { name: 'Back to study' })[0]!);
    const needs = screen.getByRole('region', { name: 'Needs more work' });
    await waitFor(() => expect(needs.querySelector('math')).not.toBeNull());
    expectNoLatex(needs);
  });
});

describe('search', () => {
  const index = buildSearchIndex(data);

  it('shows math as readable text in results', () => {
    const results = searchIndex(index, 'intercostal');
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(`${r.before}${r.match}${r.after}`).not.toMatch(/\$|\\text|\^\{/);
    }
    expect(results.some((r) => r.before.includes('2ⁿᵈ'))).toBe(true);
  });

  it('finds $2^{\\text{nd}}$ when typing "2nd" and highlights the readable text', () => {
    const results = searchIndex(index, '2nd right');
    const choice = results.find((r) => r.entry.fieldId === 'edit-question-q1-choice-0');
    expect(choice).toBeDefined();
    expect(choice!.match).toBe('2ⁿᵈ right');
    expect(searchIndex(index, '3RD').some((r) => r.match === '3ʳᵈ')).toBe(true);
  });

  it('folds one character for one character', () => {
    for (const s of ['2ⁿᵈ', 'H₂O', 'x²', 'İstanbul', 'ﬁne', 'Straße']) {
      expect(foldForSearch(s)).toHaveLength(s.length);
    }
    expect(foldForSearch('H₂O x² 2ⁿᵈ')).toBe('h2o x2 2nd');
  });

  it('the search box lists readable snippets', async () => {
    const user = userEvent.setup();
    renderApp('/review', { initialState: { studyData: data } });
    await user.type(screen.getByRole('combobox', { name: 'Search these notes' }), '2nd');
    const list = screen.getByRole('listbox', { name: 'Search results' });
    expect(within(list).getAllByRole('option').length).toBeGreaterThan(0);
    expectNoLatex(list);
    expect(list.querySelector('mark')!.textContent).toBe('2ⁿᵈ');
  });
});

describe('interactive mind map', () => {
  it('labels concepts with readable text and renders math in the details', async () => {
    const user = userEvent.setup();
    const { container } = render(<MindMapView root={data.mindMap} onEdit={() => {}} />);
    const svg = container.querySelector('svg[role="group"]')!;
    expectNoLatex(svg);
    const aortic = screen.getByRole('button', { name: 'Aortic: 2ⁿᵈ right ICS, 1 branch' });
    expect(aortic.querySelector('text')!.textContent).toMatch(/^Aortic: 2ⁿᵈ right ICS/);
    expect(screen.getByRole('button', { name: 'Pulmonic: 2ⁿᵈ left intercostal space' }));

    await user.click(aortic);
    const details = container.querySelector('[aria-live="polite"]')!;
    await waitFor(() => expect(details.querySelectorAll('math')).toHaveLength(2));
    expectNoLatex(details);
  });
});

describe('review editor', () => {
  it('gives cards and topic options readable names', async () => {
    const user = userEvent.setup();
    renderApp('/review', { initialState: { studyData: data } });
    expect(
      screen.getByRole('button', { name: 'Edit Topic 1: Heart sounds at the 2ⁿᵈ space' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Quiz/ }));
    await user.click(screen.getByRole('button', { name: /^Edit Question 1/ }));
    const option = screen.getByRole('option', { name: 'Heart sounds at the 2ⁿᵈ space' });
    expect(option).toBeInTheDocument();
    // The choice field keeps the raw text (that is what is edited) and wraps.
    const field = screen.getByLabelText('Question 1 choice 1');
    expect(field.tagName).toBe('TEXTAREA');
    expect(field).toHaveValue(RIGHT);
  });
});
