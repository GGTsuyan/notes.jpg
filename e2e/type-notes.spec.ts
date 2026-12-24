import { expect, test } from '@playwright/test';
import { PDF_FIXTURE, PNG_FIXTURE, SCREENSHOTS_DIR } from './paths';

// Only the reading is mocked (it fails); the study set comes from the real server.
test('every reader fails → type the text → study set with the original pages', async ({
  page,
}, info) => {
  await page.route('**/api/process', (route) =>
    route.fulfill({
      status: 502,
      json: { error: { code: 'AI_ERROR', message: 'The notes couldn’t be read this time.' } },
    }),
  );
  await page.goto('/');
  await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
  await expect(page.getByText('2 files · 3 pages')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Process notes' }).click();
  await page.getByRole('button', { name: 'Type the text' }).click();

  await expect(page.getByRole('heading', { name: 'Type your notes' })).toBeVisible();
  await expect(page.getByLabel('Pages 2–3')).toBeVisible();
  await page
    .getByLabel('Page 1', { exact: true })
    .fill(
      'CELL PARTS\nNucleus: holds the DNA\nRibosome: makes proteins\nVacuole: stores water\nMembrane: controls entry',
    );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.locator('body')).not.toContainText(/\bAI\b/);
  await page.screenshot({ path: `${SCREENSHOTS_DIR}${info.project.name}-type-notes.png` });

  // The larger view opens and returns focus.
  const view = page.getByRole('button', { name: 'View notes-page.png larger' });
  await view.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view).toBeFocused();

  await page.getByRole('button', { name: 'Make study set' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByLabel('Document title')).toHaveValue('CELL PARTS');
  // The draft is saved shortly after it changes.
  const draft = () =>
    page.evaluate(() => {
      const raw = localStorage.getItem('notesjpg:draft:v1');
      const data = raw
        ? (JSON.parse(raw) as { pages: { sourceName: string }[]; quiz: unknown[] })
        : null;
      return data && { pages: data.pages.map((p) => p.sourceName), questions: data.quiz.length };
    });
  await expect.poll(draft).toEqual({
    pages: ['notes-page.png', 'notes-2-pages.pdf (page 1)', 'notes-2-pages.pdf (page 2)'],
    questions: 8,
  });
});
