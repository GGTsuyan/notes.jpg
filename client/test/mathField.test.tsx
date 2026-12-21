import { type StudyData } from '@notes-jpg/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearProgressCache } from '../src/state/progressStore';
import { sampleStudyData } from './fixtures/studyData';
import { renderApp } from './helpers';

/**
 * Review fields with math show the rendered text ("2ⁿᵈ") until they are being edited; the
 * LaTeX source only appears while the field is focused. Fields without math are unchanged.
 */

const ND = '$2^{\\text{nd}}$';
const RIGHT = `${ND} right intercostal space`;
const PLAIN = 'Apex of the heart';

const data: StudyData = {
  ...sampleStudyData,
  quiz: [
    {
      id: 'q1',
      question: 'Where is the Aortic heart sound auscultated?',
      choices: [RIGHT, PLAIN, '$3^{\\text{rd}}$ left intercostal space'],
      answerIndex: 0,
      explanation: `Heard best at the ${RIGHT}.`,
    },
  ],
};

const view = (id: string) => document.getElementById(`${id}-view`);
const preview = (id: string) => document.getElementById(`${id}-math`);

async function openQuiz() {
  const user = userEvent.setup();
  renderApp('/review?section=quiz', { initialState: { studyData: data } });
  await user.click(screen.getByRole('button', { name: /^Edit Question 1/ }));
  return user;
}

beforeEach(() => {
  localStorage.clear();
  clearProgressCache();
});

describe('math fields in the Review editor', () => {
  it('shows the rendered text, not the source, until the field is edited', async () => {
    const user = await openQuiz();
    const field = screen.getByLabelText('Question 1 choice 1');
    const id = field.id;
    expect(id).toBe('edit-question-q1-choice-0');
    // Idle: rendered view, no `$`, no preview box, no hint.
    expect(view(id)).not.toBeNull();
    expect(view(id)!.textContent).not.toMatch(/\$|\\text/);
    expect(view(id)!.textContent).toMatch(/right intercostal space/);
    expect(view(id)).toHaveAttribute('aria-hidden', 'true');
    expect(field).toHaveClass('sr-only');
    expect(preview(id)).toBeNull();
    expect(screen.queryByText(/Math is written as code here/)).toBeNull();
    // Screen readers: the input describes the rendered text.
    expect(field).toHaveAccessibleDescription(/Shows as: 2ⁿᵈ right intercostal space/);

    // Tapping the rendered text opens the source editor on the same element, caret at the end.
    await user.click(view(id)!);
    expect(field).toHaveFocus();
    expect(field).not.toHaveClass('sr-only');
    expect(field).toHaveValue(RIGHT);
    expect((field as HTMLTextAreaElement).selectionStart).toBe(RIGHT.length);
    expect(view(id)).toBeNull();
    expect(preview(id)).not.toBeNull();
    expect(
      screen.getByText('Math is written as code here; it shows as 2ⁿᵈ elsewhere.'),
    ).toBeInTheDocument();

    // Blur: back to the rendered view.
    await user.click(document.body);
    expect(field).not.toHaveFocus();
    expect(view(id)).not.toBeNull();
    expect(preview(id)).toBeNull();
  });

  it('opens on Tab and closes on Escape, keeping focus on the field', async () => {
    const user = await openQuiz();
    const question = screen.getByLabelText('Question');
    const choice = screen.getByLabelText('Question 1 choice 1');
    question.focus();
    // Tab moves through the radio of choice 1 to the choice field.
    for (let i = 0; i < 6 && document.activeElement !== choice; i++) await user.tab();
    expect(choice).toHaveFocus();
    expect(choice).not.toHaveClass('sr-only');
    expect(view(choice.id)).toBeNull();

    await user.keyboard('{Escape}');
    expect(choice).toHaveFocus();
    expect(view(choice.id)).not.toBeNull();
    expect(preview(choice.id)).toBeNull();
    // Enter opens it again; typing edits the source.
    await user.keyboard('{Enter}');
    expect(view(choice.id)).toBeNull();
    // (user-event's Tab selects the whole text; a real textarea keeps the caret, see e2e.)
    (choice as HTMLTextAreaElement).setSelectionRange(RIGHT.length, RIGHT.length);
    await user.keyboard(' (2nd ICS)');
    expect(choice).toHaveValue(`${RIGHT} (2nd ICS)`);
  });

  it('leaves fields without math exactly as before', async () => {
    const user = await openQuiz();
    const plain = screen.getByLabelText('Question 1 choice 2');
    expect(plain).not.toHaveClass('sr-only');
    expect(view(plain.id)).toBeNull();
    expect(plain).not.toHaveAccessibleDescription();
    await user.click(plain);
    expect(plain).toHaveFocus();
    expect(screen.queryByText(/Math is written as code here/)).toBeNull();
    expect(preview(plain.id)).toBeNull();
  });

  it('typing math into a plain field shows it rendered once you leave it', async () => {
    const user = await openQuiz();
    const plain = screen.getByLabelText('Question 1 choice 2');
    await user.click(plain);
    await user.clear(plain);
    await user.type(plain, 'x^2'); // no $ yet: not math
    expect(preview(plain.id)).toBeNull();
    await user.clear(plain);
    await user.type(plain, '$x^2$ ');
    expect(preview(plain.id)).not.toBeNull();
    expect(view(plain.id)).toBeNull(); // still editing
    await user.click(document.body);
    expect(view(plain.id)).not.toBeNull();
    expect(view(plain.id)!.textContent).not.toContain('$');
  });

  it('search results focus the editable field with the same id', async () => {
    const user = userEvent.setup();
    renderApp('/review', { initialState: { studyData: data } });
    await user.type(screen.getByRole('combobox', { name: 'Search these notes' }), '3rd left');
    const list = screen.getByRole('listbox', { name: 'Search results' });
    await user.click(within(list).getAllByRole('option')[0]!);
    const field = screen.getByLabelText('Question 1 choice 3');
    await waitFor(() => expect(field).toHaveFocus());
    expect(field.id).toBe('edit-question-q1-choice-2');
    expect(field).not.toHaveClass('sr-only');
    expect(field).toHaveValue('$3^{\\text{rd}}$ left intercostal space');
  });

  it('still shows the empty-field error on required fields', async () => {
    const user = await openQuiz();
    const field = screen.getByLabelText('Question 1 choice 1');
    await user.click(view(field.id)!);
    await user.clear(field);
    await user.click(document.body);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/can’t be empty/)).toBeInTheDocument();
    expect(view(field.id)).toBeNull();
  });
});

describe('math fields and IME composition', () => {
  it('Escape or Enter while composing (IME) leaves the field open', async () => {
    await openQuiz();
    const field = screen.getByLabelText('Question 1 choice 1');
    act(() => field.focus());
    expect(field).not.toHaveClass('sr-only');
    // Escape that cancels an IME candidate list must not hide the field mid-composition.
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(field).not.toHaveClass('sr-only');
    expect(field).toHaveFocus();
    fireEvent.compositionEnd(field);
    // A real Escape afterwards still goes back to the rendered view.
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveClass('sr-only');
  });
});
