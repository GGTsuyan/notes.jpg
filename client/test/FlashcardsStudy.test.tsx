import { studySetKey, type StudyData, type StudyProgress } from '@notes-jpg/shared';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearProgressCache, PROGRESS_KEY_PREFIX } from '../src/state/progressStore';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const data: StudyData = {
  ...sampleStudyData,
  flashcards: [
    {
      id: 'f1',
      front: 'What is the powerhouse of the cell?',
      back: 'The mitochondrion',
      topicId: 't2',
    },
    { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus', topicId: 't1' },
    { id: 'f3', front: 'What controls what enters a cell?', back: 'The plasma membrane' },
  ],
};

const storageKey = `${PROGRESS_KEY_PREFIX}${studySetKey(data)}`;

function stored(): StudyProgress {
  return JSON.parse(localStorage.getItem(storageKey) ?? 'null') as StudyProgress;
}

/** Matches the "Card 2 of 3" counter (its numbers sit in their own spans). */
function counter(text: string) {
  return screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === text);
}

function open(path = '/study/flashcards?mode=all', studyData: StudyData = data) {
  return renderApp(path, { initialState: { studyData } });
}

beforeEach(() => {
  localStorage.clear();
  clearProgressCache();
});
afterEach(() => {
  localStorage.clear();
  clearProgressCache();
});

describe('Flashcards study page', () => {
  it('redirects home without notes', () => {
    renderApp('/study/flashcards');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('flips, marks and shows completion counts, saving progress', async () => {
    const user = userEvent.setup();
    open();
    expect(counter('Card 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to study' })).toHaveAttribute('href', '/study');
    const card = screen.getByTestId('flashcard');
    expect(card).toHaveTextContent('What is the powerhouse of the cell?');
    expect(card).toHaveTextContent('Energy'); // topic title, never a page number
    expect(screen.queryByRole('button', { name: 'Know it' })).not.toBeInTheDocument();

    await user.click(card);
    expect(card).toHaveTextContent('The mitochondrion');
    await user.click(screen.getByRole('button', { name: 'Know it' }));
    expect(stored().cards.f1).toMatchObject({ box: 1, lastResult: 'known', seen: 1 });
    expect(counter('Card 2 of 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Flip/ }));
    await user.click(screen.getByRole('button', { name: 'Still learning' }));
    expect(stored().cards.f2).toMatchObject({ box: 0, lastResult: 'learning' });

    await user.click(screen.getByRole('button', { name: /^Flip/ }));
    await user.click(screen.getByRole('button', { name: 'Know it' }));

    expect(screen.getByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    const completed = screen.getByText('Completed').nextElementSibling;
    expect(completed).toHaveTextContent('3');
    expect(screen.getByText('Know it', { selector: 'dt' }).nextElementSibling).toHaveTextContent(
      '2',
    );
    expect(
      screen.getByText('Still learning', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('1');
    expect(stored().flashcardSessions).toEqual([
      expect.objectContaining({ mode: 'all', completed: 3, known: 2, learning: 1 }),
    ]);
  });

  it('reviews the still-learning cards and restarts', async () => {
    const user = userEvent.setup();
    open();
    for (const result of ['Still learning', 'Know it', 'Still learning']) {
      await user.click(screen.getByRole('button', { name: /^Flip/ }));
      await user.click(screen.getByRole('button', { name: result }));
    }
    await user.click(screen.getByRole('button', { name: 'Review still learning (2)' }));
    expect(counter('Card 1 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('flashcard')).toHaveTextContent('What is the powerhouse');
    await user.click(screen.getByRole('button', { name: /^Flip/ }));
    await user.click(screen.getByRole('button', { name: 'Know it' }));
    await user.click(screen.getByRole('button', { name: /^Flip/ }));
    await user.click(screen.getByRole('button', { name: 'Know it' }));
    expect(screen.getByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Review still learning/ })).not.toBeInTheDocument();
    expect(stored().flashcardSessions.map((s) => s.mode)).toEqual(['all', 'learning']);
    expect(stored().cards.f1).toMatchObject({ lastResult: 'known', seen: 2, learningCount: 1 });

    await user.click(screen.getByRole('button', { name: 'Restart' }));
    expect(counter('Card 1 of 2')).toBeInTheDocument();
  });

  it('restores progress after a reload', async () => {
    const user = userEvent.setup();
    const view = open();
    await user.click(screen.getByRole('button', { name: /^Flip/ }));
    await user.click(screen.getByRole('button', { name: 'Still learning' }));
    view.unmount();
    clearProgressCache();

    open('/study/flashcards?mode=learning');
    expect(counter('Card 1 of 1')).toBeInTheDocument();
    expect(screen.getByTestId('flashcard')).toHaveTextContent('What is the powerhouse');
    expect(screen.getByRole('button', { name: /Still learning 1/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('defaults to due cards and offers all cards when nothing is due', async () => {
    const user = userEvent.setup();
    const view = open();
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getByRole('button', { name: /^Flip/ }));
      await user.click(screen.getByRole('button', { name: 'Know it' }));
    }
    view.unmount();
    clearProgressCache();

    open('/study/flashcards');
    // Nothing due: the default is all cards.
    expect(counter('Card 1 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Due/ }));
    expect(screen.getByRole('heading', { name: 'Nothing is due right now' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Study all cards' }));
    expect(counter('Card 1 of 3')).toBeInTheDocument();
  });

  it('supports keyboard shortcuts, ignoring them in text fields', async () => {
    const user = userEvent.setup();
    open();
    const card = screen.getByTestId('flashcard');
    await user.keyboard('{ArrowRight}');
    expect(counter('Card 2 of 3')).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(counter('Card 1 of 3')).toBeInTheDocument();
    await user.keyboard('k'); // not flipped yet: ignored
    expect(counter('Card 1 of 3')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(card).toHaveTextContent('The mitochondrion');
    await user.keyboard('l');
    expect(stored().cards.f1?.lastResult).toBe('learning');
    expect(counter('Card 2 of 3')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('flashcard')).toHaveTextContent('In the nucleus');
    await user.keyboard('2');
    expect(stored().cards.f2?.lastResult).toBe('known');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    await user.keyboard('{ArrowLeft}');
    expect(counter('Card 3 of 3')).toBeInTheDocument();
    input.remove();
  });

  it('keeps keyboard focus usable after "Review still learning" and "Restart"', async () => {
    const user = userEvent.setup();
    open();
    for (const key of ['l', 'k', 'k']) {
      await user.keyboard(' ');
      await user.keyboard(key);
    }
    const done = screen.getByRole('heading', { name: 'Session complete' });
    expect(done).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Review still learning (1)' })).toHaveFocus();
    await user.keyboard('{Enter}');
    // Regression: focus used to stay on a reused, disabled "Previous" button.
    expect(screen.getByTestId('flashcard')).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByTestId('flashcard')).toHaveTextContent('The mitochondrion');
    await user.keyboard('k');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Restart' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('flashcard')).toHaveFocus();
    expect(document.activeElement).not.toBeDisabled();
  });

  it('navigates with swipes and flips on taps', () => {
    open();
    const card = screen.getByTestId('flashcard');
    fireEvent.pointerDown(card, { clientX: 200, clientY: 100 });
    fireEvent.pointerUp(card, { clientX: 80, clientY: 105 });
    fireEvent.click(card);
    expect(counter('Card 2 of 3')).toBeInTheDocument();
    expect(screen.getByTestId('flashcard')).toHaveTextContent('Where is DNA stored?');
    expect(screen.getByTestId('flashcard')).not.toHaveTextContent('In the nucleus');

    fireEvent.pointerDown(card, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(card, { clientX: 104, clientY: 100 });
    fireEvent.click(card);
    expect(screen.getByTestId('flashcard')).toHaveTextContent('In the nucleus');

    fireEvent.pointerDown(card, { clientX: 80, clientY: 100 });
    fireEvent.pointerUp(card, { clientX: 220, clientY: 100 });
    expect(counter('Card 1 of 3')).toBeInTheDocument();
  });

  it('shows an empty state linking to the flashcard editor', () => {
    open('/study/flashcards', { ...data, flashcards: [] });
    expect(screen.getByRole('heading', { name: 'No flashcards to study yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add flashcards' })).toHaveAttribute(
      'href',
      '/review?section=flashcards',
    );
  });
});
