import { expect, test } from '@playwright/test';
import { PDF_FIXTURE, PNG_FIXTURE, SCREENSHOTS_DIR } from './paths';

const shot = (name: string, project: string) => `${SCREENSHOTS_DIR}${project}-${name}.png`;

test.describe('smoke: upload → preview → processing error', () => {
  test('home page renders the upload area', async ({ page }, info) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your notes, ready to study.');
    await expect(
      page.getByText('Turn your handwritten notes into useful study materials.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible();
    await expect(page.getByText(/don’t upload anything sensitive/)).toBeVisible();
    // No horizontal overflow (mobile-friendly layout).
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: shot('home', info.project.name), fullPage: true });

    // Keyboard: Tab reaches the primary button and shows a visible focus ring. (WebKit follows
    // the macOS default where Tab skips buttons unless "Press Tab to highlight each item" is on.)
    if (info.project.name === 'webkit') return;
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Choose files' })).toBeFocused();
    await page.screenshot({ path: shot('home-focus', info.project.name) });
  });

  test('rejects an unsupported file inline', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    });
    await expect(page.getByRole('alert')).toContainText('notes.txt isn’t a JPG, PNG or PDF.');
    await expect(page).toHaveURL(/\/$/);
  });

  test('uploads a PNG and a PDF, shows thumbnails, reorders and shows the processing error', async ({
    page,
  }, info) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
    await expect(page).toHaveURL(/\/preview$/);
    await expect(page.getByRole('heading', { name: 'Preview pages' })).toBeVisible();

    const pngThumb = page.getByRole('img', { name: 'Preview of notes-page.png' });
    await expect(pngThumb).toBeVisible();
    expect(await pngThumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    // PDF thumbnail rendered by pdfjs (bundled worker) + page count.
    const pdfThumb = page.getByRole('img', { name: 'Preview of notes-2-pages.pdf' });
    await expect(pdfThumb).toBeVisible({ timeout: 20_000 });
    expect(await pdfThumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByText('PDF · 2 pages')).toBeVisible();
    await expect(page.getByText('2 files · 3 pages')).toBeVisible();
    await page.screenshot({ path: shot('preview', info.project.name), fullPage: true });

    // Keyboard-accessible reorder.
    await page.getByRole('button', { name: 'Move notes-2-pages.pdf earlier' }).click();
    const labels = await page
      .getByRole('list', { name: 'Pages' })
      .locator('li[aria-label]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    expect(labels).toEqual(['Page 1 of 2: notes-2-pages.pdf', 'Page 2 of 2: notes-page.png']);

    // No GEMINI_API_KEY in the test environment → the real /api/process answers 503
    // AI_NOT_CONFIGURED → honest error with retry, no fake data.
    await page.getByRole('button', { name: 'Process notes' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Your notes couldn’t be processed');
    await expect(alert).toContainText('isn’t set up on this server yet');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page).toHaveURL(/\/preview$/);
    await page.screenshot({ path: shot('process-error', info.project.name), fullPage: true });
  });

  test('review and export screens render a saved draft', async ({ page }, info) => {
    // Seed a StudyData draft through localStorage (test-only; the shipped UI has no sample data).
    await page.goto('/');
    await page.evaluate(() => {
      const now = new Date().toISOString();
      localStorage.setItem(
        'notesjpg:draft:v1',
        JSON.stringify({
          schemaVersion: 1,
          title: 'Biology Notes',
          subject: 'Biology',
          language: ['en'],
          createdAt: now,
          updatedAt: now,
          pages: [
            {
              id: 'p1',
              sourceName: 'a.png',
              extractedText: 'x',
              confidence: 'high',
              unclearSegments: [],
            },
          ],
          topics: [
            {
              id: 't1',
              title: 'Cell structure',
              summary: 'Cells have a membrane, cytoplasm and genetic material.',
              keyPoints: ['Membrane controls entry', 'Nucleus holds DNA'],
            },
          ],
          definitions: [{ id: 'd1', term: 'ATP', definition: 'Energy currency of the cell.' }],
          flashcards: [{ id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion' }],
          quiz: [
            {
              id: 'q1',
              question: 'Which organelle makes ATP?',
              choices: ['Nucleus', 'Mitochondrion'],
              answerIndex: 1,
              explanation: 'Cellular respiration.',
            },
          ],
          mindMap: {
            id: 'm',
            label: 'Cells',
            children: [{ id: 'm1', label: 'Structure', children: [] }],
          },
          warnings: [],
        }),
      );
    });
    await page.goto('/review');
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await page.getByRole('button', { name: /^Edit Topic 1/ }).click();
    await expect(page.getByLabel('Topic 1 title')).toHaveValue('Cell structure');
    await page.screenshot({ path: shot('review', info.project.name), fullPage: true });

    await page.getByRole('link', { name: 'Continue to export' }).click();
    await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();
    await expect(page.getByRole('radio', { name: /notes\.jpg/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Interactive study site/ })).toBeEnabled();
    await expect(page.getByRole('radio', { name: /Printable reviewer/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Generate' })).toBeEnabled();
    await page.screenshot({ path: shot('export', info.project.name), fullPage: true });
  });
});
