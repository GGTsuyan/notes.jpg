/**
 * App flow: a reviewed draft → /export → "Interactive study site" → the server renders the
 * file → the browser downloads it → the downloaded file works offline from disk.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { SCREENSHOTS_DIR, isPolyglotEncodingNotice, reportsFileRequests } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';

/** Test-only StudyData draft (the shipped UI never contains sample data). */
function seedDraft() {
  const now = '2026-12-15T08:00:00.000Z';
  return {
    schemaVersion: 1,
    title: 'Biology Notes',
    subject: 'Biology',
    language: ['en', 'fil'],
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        sourceName: 'cells-1.jpg',
        extractedText: 'The cell is the basic unit of life.\nAng mitochondria ay gumagawa ng ATP.',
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
    flashcards: [
      { id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion' },
      { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes ATP?',
        choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
        answerIndex: 1,
        explanation: 'Cellular respiration happens in mitochondria.',
      },
    ],
    mindMap: {
      id: 'm',
      label: 'Cells',
      children: [{ id: 'm1', label: 'Structure', children: [] }],
    },
    warnings: [],
  };
}

test('exports the reviewed notes as an offline study site', async ({
  page,
  browser,
  browserName,
}, info) => {
  await page.addInitScript(
    ({ key, draft }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(draft));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, draft: seedDraft() },
  );
  await page.goto('/review');
  // Edit the title so we know the export uses the edited draft.
  await page.getByLabel('Document title').fill('Biology Notes — Cells');
  await page.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();

  const html = page.getByRole('radio', { name: /Interactive study site/ });
  await expect(html).toBeEnabled();
  await html.check();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes-cells.html');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('biology-notes-cells.html');
  // A short path: the checkout is deep, and Chromium can't open file:// paths over MAX_PATH.
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'njpg-')), 'biology-notes-cells.html');
  await download.saveAs(file);
  expect(await download.failure()).toBeNull();
  await expect(page.getByText(/Downloaded biology-notes-cells\.html/)).toBeVisible();
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-export-html-done.png`,
    fullPage: true,
  });

  // Open the downloaded file in a fresh, fully offline context.
  const context = await browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    offline: true,
  });
  try {
    const requests: string[] = [];
    const errors: string[] = [];
    context.on('request', (r) => requests.push(r.url()));
    const url = pathToFileURL(file).href;
    await context.route('**/*', (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    const offline = await context.newPage();
    offline.on('console', (m) => {
      if (m.type() === 'error' && !isPolyglotEncodingNotice(m.text())) errors.push(m.text());
    });
    offline.on('pageerror', (e) => errors.push(e.message));
    await offline.goto(url);
    await expect(offline.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
    await expect(offline.getByRole('heading', { level: 1 })).toHaveText('Biology Notes — Cells');
    await offline.getByRole('tab', { name: /Flashcards/ }).click();
    await expect(offline.locator('.fc-pos')).toHaveText('1 / 2');
    await offline.locator('button.card').click();
    await expect(offline.locator('button.card')).toHaveAttribute(
      'aria-label',
      'Answer: Mitochondrion',
    );
    await offline.getByRole('tab', { name: /Quiz/ }).click();
    await offline.locator('button.choice[data-choice="1"]').click();
    await expect(offline.locator('.verdict')).toHaveText('Correct.');
    await offline.getByRole('tab', { name: /Mind map/ }).click();
    await expect(offline.locator('.mm-canvas g.mm-node')).toHaveCount(2);
    expect(requests).toEqual(reportsFileRequests(browserName) ? [url] : []);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
