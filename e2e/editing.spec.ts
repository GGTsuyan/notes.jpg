import { expect, test, type Page } from '@playwright/test';
import { SCREENSHOTS_DIR } from './paths';

const shot = (name: string, project: string) => `${SCREENSHOTS_DIR}${project}-${name}.png`;
const DRAFT_KEY = 'notesjpg:draft:v1';

/** Test-only StudyData draft (the shipped UI never contains sample data). */
function seedDraft() {
  const now = '2026-12-15T08:00:00.000Z';
  return {
    schemaVersion: 1,
    title: 'Biology Notes',
    subject: 'Biology',
    language: ['en'],
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        sourceName: 'cells-1.jpg',
        extractedText: 'The cell is the basic unit of life.\nMitochondria produce [unclear] ATP.',
        confidence: 'medium',
        unclearSegments: ['word before ATP'],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cell structure',
        summary: 'Cells have a membrane, cytoplasm and genetic material.',
        keyPoints: ['Membrane controls entry', 'Nucleus holds DNA'],
      },
      {
        id: 't2',
        title: 'Energy',
        summary: 'Mitochondria convert glucose into ATP.',
        keyPoints: ['Cellular respiration happens in mitochondria'],
      },
    ],
    definitions: [
      { id: 'd1', term: 'ATP', definition: 'Energy currency of the cell.', topicId: 't2' },
    ],
    flashcards: [
      { id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion', topicId: 't2' },
      { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes ATP?',
        choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
        answerIndex: 1,
        explanation: 'Cellular respiration.',
      },
    ],
    mindMap: {
      id: 'm',
      label: 'Cells',
      children: [
        {
          id: 'm1',
          label: 'Structure',
          children: [{ id: 'm11', label: 'Membrane', children: [] }],
        },
        { id: 'm2', label: 'Energy', children: [] },
      ],
    },
    warnings: [
      { code: 'unclear_text', message: 'A word on page 1 was hard to read.', pageId: 'p1' },
    ],
  };
}

async function seed(page: Page) {
  // Seed once per tab: sessionStorage survives the reload, so the reload keeps our edits.
  await page.addInitScript(
    ({ key, draft }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(draft));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, draft: seedDraft() },
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Item cards start closed; open every one on the current tab. */
async function openCards(page: Page) {
  const buttons = page.getByRole('button', { name: /^Edit / });
  while ((await buttons.count()) > 0) await buttons.first().click();
}

test.describe('review editing', () => {
  test('edits a flashcard and a quiz answer, and the edits survive a reload', async ({
    page,
  }, info) => {
    await seed(page);
    await page.goto('/review');
    await openCards(page);
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await expect(page.getByLabel('Topic 1 title')).toHaveValue('Cell structure');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: shot('edit-summary', info.project.name), fullPage: true });

    // Flashcard: edit the front of card 1.
    await page.getByRole('tab', { name: /Flashcards/ }).click();
    await openCards(page);
    const card1 = page.getByRole('listitem', { name: 'Flashcard 1' });
    await card1.getByLabel('Front').fill('What is the powerhouse of the cell?');

    // An empty new card is flagged inline and in the footer.
    await page.getByRole('button', { name: 'Add flashcard' }).click();
    await expect(
      page.getByRole('listitem', { name: 'Flashcard 3' }).getByLabel('Front'),
    ).toBeFocused();
    // The new, untouched card is counted in the footer; "Show" reveals the inline errors.
    await expect(
      page.getByText('2 fields are empty. Fill them in before exporting.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(
      page.getByRole('listitem', { name: 'Flashcard 3' }).getByLabel('Front'),
    ).toBeFocused();
    await expect(page.getByText('Front can’t be empty.')).toBeVisible();
    await expect(page.getByText('Back can’t be empty.')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: shot('edit-flashcards', info.project.name), fullPage: true });

    // Remove it again → "Removed · Undo" toast.
    await page.getByRole('button', { name: 'Remove flashcard 3' }).click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await page.screenshot({ path: shot('edit-undo', info.project.name) });

    // Quiz: make "Ribosome" (choice 3) the correct answer.
    await page.getByRole('tab', { name: /Quiz/ }).click();
    await openCards(page);
    await page.getByRole('radio', { name: 'Choice 3 is correct' }).check();
    await expect(page.getByRole('radio', { name: 'Choice 3 is correct' })).toBeChecked();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: shot('edit-quiz', info.project.name), fullPage: true });

    await page.getByRole('tab', { name: /Mind map/ }).click();
    await page.getByLabel('Branch 1.1', { exact: true }).focus();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: shot('edit-mindmap', info.project.name), fullPage: true });

    await page.getByRole('tab', { name: /Pages/ }).click();
    await expect(page.getByLabel('Text of page 1')).toHaveValue(/\[unclear\]/);
    await page.screenshot({ path: shot('edit-pages', info.project.name), fullPage: true });

    // Reload immediately (pending debounced write must be flushed on pagehide).
    await page.reload();
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await page.getByRole('tab', { name: /Flashcards/ }).click();
    await openCards(page);
    await expect(
      page.getByRole('listitem', { name: 'Flashcard 1' }).getByLabel('Front'),
    ).toHaveValue('What is the powerhouse of the cell?');
    await expect(page.getByRole('listitem', { name: 'Flashcard 3' })).toHaveCount(0);
    await page.getByRole('tab', { name: /Quiz/ }).click();
    await openCards(page);
    await expect(page.getByRole('radio', { name: 'Choice 3 is correct' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Choice 2 is correct' })).not.toBeChecked();

    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DRAFT_KEY);
    expect(saved.flashcards[0].front).toBe('What is the powerhouse of the cell?');
    expect(saved.quiz[0].answerIndex).toBe(2);
    expect(saved.updatedAt).not.toBe('2026-12-15T08:00:00.000Z');

    // Export uses the edited data; nothing is blocking.
    await page.getByRole('link', { name: 'Continue to export' }).click();
    await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();
    await expect(page.getByText('Some fields are empty')).toHaveCount(0);
  });

  test('export lists empty fields and links back to them', async ({ page }, info) => {
    await seed(page);
    await page.goto('/review');
    await page.getByRole('tab', { name: /Quiz/ }).click();
    await openCards(page);
    await page.getByLabel('Question 1 choice 2').fill('');
    await page.getByRole('link', { name: 'Continue to export' }).click();
    await expect(page.getByText('Some fields are empty')).toBeVisible();
    await page.screenshot({ path: shot('export-issues', info.project.name), fullPage: true });
    await page.getByRole('link', { name: 'Question 1: choice 2 is empty' }).click();
    await expect(page.getByLabel('Question 1 choice 2')).toBeFocused();
    await expect(page.getByText('Choice can’t be empty.')).toBeVisible();
  });
});
