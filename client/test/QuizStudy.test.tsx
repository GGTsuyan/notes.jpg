import { studySetKey, type StudyData, type StudyProgress } from '@notes-jpg/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearProgressCache, PROGRESS_KEY_PREFIX } from '../src/state/progressStore';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const data: StudyData = {
  ...sampleStudyData,
  quiz: [
    {
      id: 'q1',
      question: 'Which organelle produces ATP?',
      choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
      answerIndex: 1,
      explanation: 'Mitochondria carry out cellular respiration.',
      topicId: 't2',
    },
    {
      id: 'q2',
      question: 'Where is DNA stored?',
      choices: ['Nucleus', 'Cell wall'],
      answerIndex: 0,
      explanation: '',
      topicId: 't1',
    },
    {
      id: 'q3',
      question: 'What controls what enters a cell?',
      choices: ['Plasma membrane', 'Cytoplasm', 'Vacuole'],
      answerIndex: 0,
      explanation: '',
    },
  ],
};

const storageKey = `${PROGRESS_KEY_PREFIX}${studySetKey(data)}`;

function stored(): StudyProgress {
  return JSON.parse(localStorage.getItem(storageKey) ?? 'null') as StudyProgress;
}

function counter(text: string) {
  return screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === text);
}

function open(path = '/study/quiz?mode=all', studyData: StudyData = data) {
  return renderApp(path, { initialState: { studyData } });
}

async function answer(user: ReturnType<typeof userEvent.setup>, choice: string, last = false) {
  await user.click(screen.getByRole('radio', { name: choice }));
  await user.click(screen.getByRole('button', { name: 'Check answer' }));
  await user.click(screen.getByRole('button', { name: last ? 'See results' : 'Next question' }));
}

beforeEach(() => {
  localStorage.clear();
  clearProgressCache();
});
afterEach(() => {
  localStorage.clear();
  clearProgressCache();
});

describe('Quiz study page', () => {
  it('redirects home without notes', () => {
    renderApp('/study/quiz');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('separates selecting from submitting and gives clear feedback', async () => {
    const user = userEvent.setup();
    open();
    expect(counter('Question 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('Energy')).toBeInTheDocument(); // topic title
    const check = screen.getByRole('button', { name: 'Check answer' });
    expect(check).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Ribosome' }));
    expect(screen.getByRole('radio', { name: 'Ribosome' })).toBeChecked();
    expect(screen.queryByTestId('quiz-feedback')).not.toBeInTheDocument();
    // Changing the selection before checking is allowed.
    await user.click(screen.getByRole('radio', { name: 'Nucleus' }));
    expect(screen.getByRole('radio', { name: 'Nucleus' })).toBeChecked();
    await user.click(check);

    const feedback = screen.getByTestId('quiz-feedback');
    expect(feedback).toHaveTextContent('Not quite');
    expect(feedback).toHaveTextContent('Explanation');
    expect(feedback).toHaveTextContent('Mitochondria carry out cellular respiration.');
    expect(screen.getByText('Your answer').closest('label')).toHaveTextContent('Nucleus');
    expect(screen.getByText('Correct answer').closest('label')).toHaveTextContent('Mitochondrion');
    expect(screen.getByTestId('running-score')).toHaveTextContent('0/1');
    // Locked after checking.
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next question' }));
    expect(counter('Question 2 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Nucleus' }));
    await user.click(screen.getByRole('button', { name: 'Check answer' }));
    expect(screen.getByTestId('quiz-feedback')).toHaveTextContent('Correct');
    // No explanation for an empty one.
    expect(screen.getByTestId('quiz-feedback')).not.toHaveTextContent('Explanation');
    expect(screen.getByTestId('running-score')).toHaveTextContent('1/2');
  });

  it('scores the quiz, records the attempt once and retakes incorrect questions', async () => {
    const user = userEvent.setup();
    open();
    await answer(user, 'Ribosome');
    await answer(user, 'Nucleus');
    await answer(user, 'Vacuole', true);

    expect(screen.getByRole('heading', { name: 'Quiz complete' })).toBeInTheDocument();
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '1 of 3correct'),
    ).toBeInTheDocument();
    const review = screen.getByRole('heading', { name: 'To go over' }).closest('section')!;
    const items = within(review).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Your answer:Ribosome');
    expect(items[0]).toHaveTextContent('Correct answer:Mitochondrion');
    expect(items[1]).toHaveTextContent('Correct answer:Plasma membrane');

    expect(stored().quizAttempts).toEqual([
      expect.objectContaining({ mode: 'all', total: 3, correct: 1, incorrectIds: ['q1', 'q3'] }),
    ]);
    expect(stored().questions.q1).toMatchObject({ incorrect: 1, lastCorrect: false });
    expect(stored().questions.q2).toMatchObject({ correct: 1, lastCorrect: true });

    await user.click(screen.getByRole('button', { name: 'Retake incorrect (2)' }));
    expect(counter('Question 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Which organelle produces ATP?')).toBeInTheDocument();
    await answer(user, 'Mitochondrion');
    await answer(user, 'Plasma membrane', true);
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '2 of 2correct'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retake incorrect/ })).not.toBeInTheDocument();
    expect(stored().quizAttempts).toHaveLength(2);
    expect(stored().quizAttempts[1]).toMatchObject({ mode: 'incorrect', total: 2, correct: 2 });

    await user.click(screen.getByRole('button', { name: 'Retake all' }));
    expect(counter('Question 1 of 3')).toBeInTheDocument();
  });

  it('starts from the last incorrect answers after a reload', async () => {
    const user = userEvent.setup();
    const view = open();
    await answer(user, 'Ribosome');
    await answer(user, 'Nucleus');
    await answer(user, 'Plasma membrane', true);
    view.unmount();
    clearProgressCache();

    open('/study/quiz?mode=incorrect');
    expect(counter('Question 1 of 1')).toBeInTheDocument();
    expect(screen.getByText('Which organelle produces ATP?')).toBeInTheDocument();
  });

  it('says so when there is nothing incorrect and offers the full quiz', async () => {
    const user = userEvent.setup();
    open('/study/quiz?mode=incorrect');
    expect(
      screen.getByRole('heading', { name: 'No incorrect answers to retake' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take the full quiz' }));
    expect(counter('Question 1 of 3')).toBeInTheDocument();
  });

  it('supports number keys and Enter', async () => {
    const user = userEvent.setup();
    open();
    await user.keyboard('{Enter}'); // nothing selected: ignored
    expect(screen.queryByTestId('quiz-feedback')).not.toBeInTheDocument();
    await user.keyboard('3');
    expect(screen.getByRole('radio', { name: 'Ribosome' })).toBeChecked();
    await user.keyboard('2');
    expect(screen.getByRole('radio', { name: 'Mitochondrion' })).toBeChecked();
    await user.keyboard('9'); // no such choice
    expect(screen.getByRole('radio', { name: 'Mitochondrion' })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('quiz-feedback')).toHaveTextContent('Correct');
    await user.keyboard('1'); // locked after checking
    expect(screen.getByRole('radio', { name: /^Mitochondrion/ })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(counter('Question 2 of 3')).toBeInTheDocument();

    // Arrow keys move within the radio group once it has focus.
    await user.click(screen.getByRole('radio', { name: 'Nucleus' }));
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: 'Cell wall' })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('quiz-feedback')).toHaveTextContent('Not quite');
  });

  it('shows an empty state linking to the quiz editor', () => {
    open('/study/quiz', { ...data, quiz: [] });
    expect(screen.getByRole('link', { name: 'Add questions' })).toHaveAttribute(
      'href',
      '/review?section=quiz',
    );
  });
});
