import { studySetKey, type StudyData, type StudyProgress } from '@notes-jpg/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearProgressCache, PROGRESS_KEY_PREFIX } from '../src/state/progressStore';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const data: StudyData = {
  ...sampleStudyData,
  topics: [
    ...sampleStudyData.topics,
    { id: 't3', title: 'Area', summary: 'Circle area is $\\pi r^2$.', keyPoints: [] },
  ],
  definitions: [
    ...sampleStudyData.definitions,
    { id: 'd3', term: 'Cytoplasm', definition: 'Jelly inside the cell.' },
  ],
  flashcards: [
    { id: 'f1', front: 'Powerhouse of the cell?', back: 'The mitochondrion', topicId: 't2' },
    { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus', topicId: 't1' },
    { id: 'f3', front: 'What is ATP?', back: 'Energy currency', topicId: 't2' },
  ],
};

const storageKey = `${PROGRESS_KEY_PREFIX}${studySetKey(data)}`;
const stored = () => JSON.parse(localStorage.getItem(storageKey) ?? 'null') as StudyProgress;
const topicHeading = () =>
  within(screen.getByTestId('reviewer-topic')).getByRole('heading', { level: 2 });

function open(path = '/study/reviewer', studyData: StudyData = data) {
  return renderApp(path, { initialState: { studyData } });
}

/** Unmounts and forgets the in-memory progress: what a page reload does. */
function reload(path = '/study/reviewer') {
  cleanup();
  clearProgressCache();
  return open(path);
}

beforeEach(() => {
  localStorage.clear();
  clearProgressCache();
});
afterEach(() => {
  localStorage.clear();
  clearProgressCache();
});

describe('Reviewer', () => {
  it('redirects home without notes', () => {
    renderApp('/study/reviewer');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('reads topic by topic from the notes only, and saves marks and position', async () => {
    const user = userEvent.setup();
    open();
    expect(screen.getByRole('heading', { level: 1, name: 'Reviewer' })).toBeInTheDocument();
    expect(topicHeading()).toHaveTextContent('Cell structure');
    const topic = screen.getByTestId('reviewer-topic');
    expect(topic).toHaveTextContent('Cells have a membrane, cytoplasm and genetic material.');
    expect(topic).toHaveTextContent('Plasma membrane controls what enters');
    expect(topic).toHaveTextContent('Organelle');
    expect(topic).not.toHaveTextContent(/page \d/i); // topics have no page link: none claimed
    expect(within(topic).getByRole('link', { name: '1 flashcard' })).toHaveAttribute(
      'href',
      '/study/flashcards?mode=all&topic=t1',
    );
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Topic 1 of 4'));

    await user.click(screen.getByRole('button', { name: /^Reviewed/ }));
    expect(topicHeading()).toHaveTextContent('Energy');
    expect(topicHeading()).toHaveFocus();
    expect(stored().reviewer?.topics.t1?.mark).toBe('reviewed');
    expect(stored().reviewer?.lastTopicId).toBe('t2');
    expect(stored().lastStudiedAt).toBeDefined();

    await user.click(screen.getByRole('button', { name: /^Look again/ }));
    expect(topicHeading()).toHaveTextContent('Area');
    expect(screen.getByTestId('reviewer-counts')).toHaveTextContent('1 reviewed · 1 to look again');

    // Reload: marks kept, reading resumes at the same topic.
    reload();
    expect(topicHeading()).toHaveTextContent('Area');
    expect(screen.getByTestId('reviewer-counts')).toHaveTextContent('1 reviewed · 1 to look again');
  });

  it('gathers unlinked terms last and ends with a summary, recorded once', async () => {
    const user = userEvent.setup();
    open();
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: 'ArrowRight' }); // skip "Area"
    expect(topicHeading()).toHaveTextContent('Other terms');
    expect(screen.getByTestId('reviewer-topic')).toHaveTextContent('Cytoplasm');
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Reviewed/ }));

    const done = screen.getByRole('heading', { name: 'Read-through complete' });
    expect(done).toHaveFocus();
    const region = screen.getByRole('region', { name: 'Read-through complete' });
    const stat = (label: string) =>
      within(region).getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(stat('Reviewed')).toHaveTextContent('2');
    expect(stat('Look again')).toHaveTextContent('1');
    expect(stat('Not marked')).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: 'To look at again' })).toHaveTextContent('Energy');
    expect(stored().reviewer?.completedRuns).toBe(1);
    expect(stored().reviewer?.lastTopicId).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Look again at these (1)' }));
    expect(topicHeading()).toHaveTextContent('Energy');
    await user.click(screen.getByRole('button', { name: /^Reviewed/ }));
    expect(screen.getByRole('heading', { name: 'Read-through complete' })).toBeInTheDocument();
    expect(stored().reviewer?.completedRuns).toBe(2);
    expect(stored().reviewer?.topics.t2?.mark).toBe('reviewed');
  });

  it('hides key points and definitions for self-checking, and remembers the setting', async () => {
    const user = userEvent.setup();
    open();
    const toggle = screen.getByRole('button', { name: 'Hide answers' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const topic = screen.getByTestId('reviewer-topic');
    expect(topic).not.toHaveTextContent('Nucleus holds DNA');
    expect(topic).not.toHaveTextContent('A specialised structure inside a cell.');
    expect(topic).toHaveTextContent('Organelle'); // the term stays: it is the prompt
    await user.click(screen.getByRole('button', { name: 'Show key point 2' }));
    expect(topic).toHaveTextContent('Nucleus holds DNA');
    await user.click(screen.getByRole('button', { name: 'Show all (2)' }));
    expect(topic).toHaveTextContent('A specialised structure inside a cell.');
    // Next topic: hidden again.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('reviewer-topic')).not.toHaveTextContent(
      'Cellular respiration happens in mitochondria',
    );
    expect(stored().reviewer?.hideAnswers).toBe(true);
    reload();
    expect(screen.getByRole('button', { name: 'Hide answers' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.keyDown(window, { key: 'h' });
    expect(screen.getByRole('button', { name: 'Hide answers' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('jumps from the topic list and reviews only "look again" topics', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByText('All topics'));
    await user.click(screen.getByRole('button', { name: /Area/ }));
    expect(topicHeading()).toHaveTextContent('Area');
    await user.click(screen.getByRole('button', { name: /^Look again/ }));
    cleanup();
    open('/study/reviewer?mode=again');
    expect(topicHeading()).toHaveTextContent('Area');
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Topic 1 of 1'));
  });

  it('empty states: nothing marked, and notes without anything to read', async () => {
    const user = userEvent.setup();
    open('/study/reviewer?mode=again');
    expect(
      screen.getByRole('heading', { name: 'Nothing marked to look at again' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Read all topics' }));
    expect(topicHeading()).toHaveTextContent('Cell structure');
    cleanup();
    open('/study/reviewer', { ...data, topics: [], definitions: [] });
    expect(
      screen.getByRole('heading', { name: 'Nothing to read through yet' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide answers' })).toBeNull();
  });

  it('a topic link opens only that topic’s flashcards', async () => {
    const user = userEvent.setup();
    open('/study/flashcards?mode=all&topic=t2');
    expect(screen.getByText(/Only cards from/)).toHaveTextContent('Only cards from Energy');
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Card 1 of 2'));
    await user.click(screen.getByRole('button', { name: 'Show all cards' }));
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Card 1 of 3'));
  });
});

describe('Study page with the Reviewer', () => {
  it('suggests a read-through first and shows reviewer progress; reset can clear it alone', async () => {
    const user = userEvent.setup();
    open('/study');
    const next = screen.getByRole('region', { name: 'Start with a read-through' });
    expect(within(next).getByRole('link', { name: 'Start reading' })).toHaveAttribute(
      'href',
      '/study/reviewer',
    );
    const row = screen.getByRole('region', { name: 'Reviewer' });
    const stat = (label: string) =>
      within(row).getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(stat('topics')).toHaveTextContent('4');
    expect(stat('not reviewed yet')).toHaveTextContent('4');

    cleanup();
    open();
    await user.click(screen.getByRole('button', { name: /^Look again/ }));
    cleanup();
    open('/study');
    const row2 = screen.getByRole('region', { name: 'Reviewer' });
    expect(
      within(row2).getByText('to look at again', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('1');
    expect(within(row2).getByText(/You stopped at topic 2 of 4/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Needs more work' })).toHaveTextContent(
      'marked to look at again',
    );

    await user.click(screen.getByRole('button', { name: 'Reset progress…' }));
    await user.click(screen.getByRole('button', { name: 'Reviewer only' }));
    expect(stored().reviewer).toBeUndefined();
    expect(screen.queryByRole('region', { name: 'Needs more work' })).toBeNull();
  });
});
