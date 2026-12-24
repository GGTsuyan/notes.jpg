import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { PNG_FIXTURE, SCREENSHOTS_DIR } from './paths';

/** The waiting line (D108): the app asks for its place, moves up, and starts by itself. */

const answer = {
  schemaVersion: 1,
  title: 'Cell notes',
  language: ['en'],
  createdAt: '2026-12-24T08:00:00.000Z',
  updatedAt: '2026-12-24T08:00:00.000Z',
  pages: [
    {
      id: 'p1',
      sourceName: path.basename(PNG_FIXTURE),
      extractedText: 'Nucleus: controls the cell',
      confidence: 'high',
      unclearSegments: [],
    },
  ],
  topics: [{ id: 't1', title: 'Cells', summary: 'Parts of a cell.', keyPoints: [] }],
  definitions: [{ id: 'd1', term: 'Nucleus', definition: 'controls the cell', topicId: 't1' }],
  flashcards: [{ id: 'f1', front: 'Nucleus?', back: 'controls the cell', topicId: 't1' }],
  quiz: [],
  mindMap: { id: 'm', label: 'Cells', children: [] },
  warnings: [],
};

/** A line that moves up by one place each time the app asks. */
async function line(page: Page, from: number, moves = true) {
  const seen = { asked: 0, left: 0, uploads: [] as (string | undefined)[] };
  let position = from;
  const waiting = () => ({ id: 'place-1', state: 'waiting', position, waitSeconds: position * 10 });
  await page.route('**/api/queue', (r) => r.fulfill({ status: 201, json: waiting() }));
  await page.route('**/api/queue/*', (r) => {
    if (r.request().method() === 'DELETE') {
      seen.left += 1;
      return r.fulfill({ status: 204 });
    }
    seen.asked += 1;
    if (moves) position -= 1;
    return r.fulfill({ json: position > 0 ? waiting() : { id: 'place-1', state: 'ready' } });
  });
  await page.route('**/api/process', (r) => {
    seen.uploads.push(r.request().headers()['x-queue-place']);
    return r.fulfill({ json: { data: answer } });
  });
  await page.goto('/');
  await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
  await expect(page).toHaveURL(/\/preview$/);
  await page.getByRole('button', { name: 'Process notes' }).click();
  return seen;
}

test('waiting in line: moves up, then reads the notes by itself', async ({ page }, info) => {
  const seen = await line(page, 3);
  await expect(page.getByText('You’re number 3 in line')).toBeVisible();
  await expect(page.getByText(/About 30 seconds\. It starts by itself/)).toBeVisible();
  expect(seen.uploads).toEqual([]);
  const width = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(width[0]).toBeLessThanOrEqual(width[1]!);
  await page.screenshot({ path: `${SCREENSHOTS_DIR}${info.project.name}-waiting-line.png` });
  await expect(page.getByText('You’re number 2 in line')).toBeVisible();
  await expect(page.getByText('You’re number 1 in line')).toBeVisible();
  await expect(page).toHaveURL(/\/review$/, { timeout: 15_000 });
  // Sent once, with the place whose turn it was.
  expect(seen.uploads).toEqual(['place-1']);
});

test('cancel while waiting: gives the place back and sends nothing', async ({ page }) => {
  const seen = await line(page, 5, false);
  await expect(page.getByText('You’re number 5 in line')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Process notes' })).toBeVisible();
  await expect.poll(() => seen.left).toBe(1);
  const { asked } = seen;
  await page.waitForTimeout(2_500);
  expect(seen).toEqual({ asked, left: 1, uploads: [] });
});
