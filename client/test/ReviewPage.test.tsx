import { parseStudyData, type StudyData } from '@notes-jpg/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

const DRAFT_KEY = 'notesjpg:draft:v1';
const renderReview = (path = '/review', studyData: StudyData = sampleStudyData) =>
  renderApp(path, { initialState: { studyData }, draftDebounceMs: 0 });
const savedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as StudyData | null;

/** Item cards start closed; open them all to reach their fields. */
async function openCards(user: ReturnType<typeof userEvent.setup>) {
  for (const b of screen.queryAllByRole('button', { name: /^Edit / })) await user.click(b);
}

describe('ReviewPage', () => {
  it('uses a fixture that is valid StudyData', () => {
    expect(parseStudyData(sampleStudyData).success).toBe(true);
  });

  it('renders title, subject, meta, warnings and the summary editor', async () => {
    const user = userEvent.setup();
    renderReview();
    await openCards(user);
    expect(screen.getByLabelText('Document title')).toHaveValue('Biology Notes: Cells');
    expect(screen.getByLabelText('Subject')).toHaveValue('Biology');
    expect(screen.getByText('· 2 pages · en')).toBeInTheDocument();
    expect(screen.getByText('An arrow on page 2 was hard to read.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Summary\s*2$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText('Topic 1 title')).toHaveValue('Cell structure');
    expect(screen.getByLabelText('Key point 2')).toHaveValue('Nucleus holds DNA');
    expect(screen.getByText('Changes are saved in this browser as you type.')).toBeInTheDocument();
  });

  it('switches between all sections with clicks and arrow keys', async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole('tab', { name: /Definitions/ }));
    await openCards(user);
    expect(screen.getByLabelText('Term', { selector: '#edit-definition-d1-term' })).toHaveValue(
      'Organelle',
    );
    screen.getByRole('tab', { name: /Definitions/ }).focus(); // opening cards moved focus

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Flashcards/ })).toHaveFocus();
    await openCards(user);
    screen.getByRole('tab', { name: /Flashcards/ }).focus();
    expect(screen.getAllByLabelText('Front')[0]).toHaveValue('What is the powerhouse of the cell?');

    await user.keyboard('{ArrowRight}');
    await openCards(user);
    screen.getByRole('tab', { name: /Quiz/ }).focus();
    expect(screen.getByLabelText('Question')).toHaveValue('Which organelle produces ATP?');
    expect(screen.getByRole('radio', { name: 'Choice 2 is correct' })).toBeChecked();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByLabelText('Central idea')).toHaveValue('Cells');
    expect(screen.getByLabelText('Branch 1.1')).toHaveValue('Membrane');

    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: /Pages/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Text of page 2')).toHaveValue('Mitochondria produce ATP.');
    expect(screen.getByText('arrow near ribosome')).toBeInTheDocument();
    expect(screen.getByText('Partly unclear')).toBeInTheDocument();
  });

  it('edits the title, flags an empty title on blur and persists the draft', async () => {
    const user = userEvent.setup();
    renderReview();
    const input = screen.getByLabelText('Document title');
    await user.clear(input);
    await user.tab();
    expect(screen.getByText('The title can’t be empty.')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(
      screen.getByText(/The document title is empty\. Fill it in before exporting\./),
    ).toBeInTheDocument();
    await user.type(input, 'Cells Midterm');
    expect(input).toHaveValue('Cells Midterm');
    expect(screen.queryByText('The title can’t be empty.')).not.toBeInTheDocument();
    await waitFor(() => expect(savedDraft()?.title).toBe('Cells Midterm'));
  });

  it('edits and clears the subject', async () => {
    const user = userEvent.setup();
    renderReview();
    const subject = screen.getByLabelText('Subject');
    await user.clear(subject);
    await waitFor(() => expect(savedDraft()).not.toHaveProperty('subject'));
    await user.type(subject, 'Science');
    await waitFor(() => expect(savedDraft()?.subject).toBe('Science'));
  });

  it('dismisses a warning and can undo it', async () => {
    const user = userEvent.setup();
    renderReview();
    await user.click(
      screen.getByRole('button', { name: 'Dismiss warning: An arrow on page 2 was hard to read.' }),
    );
    expect(screen.queryByText('An arrow on page 2 was hard to read.')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Removed');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('An arrow on page 2 was hard to read.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('flags tabs with empty fields and "Show" jumps to the first one', async () => {
    const user = userEvent.setup();
    const data: StudyData = {
      ...sampleStudyData,
      flashcards: [
        { id: 'f1', front: '', back: 'The mitochondrion' },
        sampleStudyData.flashcards[1]!,
      ],
    };
    renderReview('/review', data);
    expect(screen.getByRole('tab', { name: /Flashcards.*has empty fields/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^Summary\s*2$/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('tab', { name: /Flashcards/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const front = within(screen.getByRole('listitem', { name: 'Flashcard 1' })).getByLabelText(
      'Front',
    );
    expect(front).toHaveFocus();
    expect(screen.getByText('Front can’t be empty.')).toBeInTheDocument();
  });

  it('opens the section and focuses the field from ?section=&focus=', () => {
    const data: StudyData = {
      ...sampleStudyData,
      quiz: [{ ...sampleStudyData.quiz[0]!, choices: ['Nucleus', ''], answerIndex: 0 }],
    };
    renderReview('/review?section=quiz&focus=edit-question-q1-choice-1', data);
    expect(screen.getByRole('tab', { name: /Quiz/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Question 1 choice 2')).toHaveFocus();
    expect(screen.getByText('Choice can’t be empty.')).toBeInTheDocument();
  });

  it('keeps edits after a reload (draft restored from localStorage, incl. empty fields)', async () => {
    const user = userEvent.setup();
    const first = renderReview();
    await user.click(screen.getByRole('tab', { name: /Flashcards/ }));
    await openCards(user);
    const card = within(screen.getByRole('listitem', { name: 'Flashcard 2' }));
    await user.clear(card.getByLabelText('Back'));
    await user.type(card.getByLabelText('Back'), 'Inside the nucleus');
    await user.clear(card.getByLabelText('Front'));
    await waitFor(() => expect(savedDraft()?.flashcards[1]!.front).toBe(''));
    first.unmount();

    // A fresh provider without injected state loads the saved draft.
    renderApp('/review', { draftDebounceMs: 0 });
    await user.click(screen.getByRole('tab', { name: /Flashcards/ }));
    await openCards(user);
    const reloaded = within(screen.getByRole('listitem', { name: 'Flashcard 2' }));
    expect(reloaded.getByLabelText('Back')).toHaveValue('Inside the nucleus');
    expect(reloaded.getByLabelText('Front')).toHaveValue('');
    expect(screen.getByText(/Flashcard 2: front is empty/)).toBeInTheDocument();
  });

  it('links to export', () => {
    renderReview();
    expect(screen.getByRole('link', { name: 'Continue to export' })).toHaveAttribute(
      'href',
      '/export',
    );
  });
});
