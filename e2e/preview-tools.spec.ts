/**
 * Preview tools: rotate a photo (really re-encoded, so the tile's image changes size), remove
 * several pages then undo, and the content check that catches the same file picked again with
 * a new date (what the iPhone photo picker does).
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PNG_FIXTURE } from './paths';

const naturalSize = (page: Page, name: string) =>
  page
    .getByRole('img', { name: `Preview of ${name}` })
    .evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);

async function pageOrder(page: Page): Promise<string[]> {
  return page
    .getByRole('list', { name: 'Pages' })
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map((li) => li.getAttribute('aria-label') ?? '').filter((label) => label !== ''),
    );
}

const png = readFileSync(PNG_FIXTURE);
/** The fixture PNG under another name. */
const named = (name: string) => ({ name, mimeType: 'image/png', buffer: png });
/** A different PNG per name: bytes after IEND are ignored by decoders but change the content. */
const distinct = (name: string) => ({
  name,
  mimeType: 'image/png',
  buffer: Buffer.concat([png, Buffer.from(name)]),
});

test.describe('preview tools', () => {
  test('rotates an uploaded PNG clockwise', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
    await expect(page).toHaveURL(/\/preview$/);
    const thumb = page.getByRole('img', { name: 'Preview of notes-page.png' });
    await expect(thumb).toBeVisible();
    await expect.poll(() => naturalSize(page, 'notes-page.png')).toEqual([600, 800]);

    await page.getByRole('button', { name: 'Rotate notes-page.png clockwise' }).click();
    await expect.poll(() => naturalSize(page, 'notes-page.png')).toEqual([800, 600]);
    await expect(page.getByText('Rotating…')).toHaveCount(0);
    // Still a PNG with the same name, in the same place.
    await expect(page.getByText(/^PNG · /)).toBeVisible();
    expect(await pageOrder(page)).toEqual(['Page 1 of 1: notes-page.png']);

    // And from the larger view: a second quarter turn brings it back to portrait.
    await page.getByRole('button', { name: 'View notes-page.png larger' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Rotate page clockwise' }).click();
    await expect
      .poll(() =>
        dialog
          .getByRole('img')
          .evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
      )
      .toEqual([600, 800]);
  });

  test('removes two selected pages, then Undo puts them back in order', async ({ page }) => {
    await page.goto('/');
    await page
      .getByLabel('Upload notes')
      .setInputFiles([distinct('one.png'), distinct('two.png'), distinct('three.png')]);
    await expect(page).toHaveURL(/\/preview$/);
    const order = ['Page 1 of 3: one.png', 'Page 2 of 3: two.png', 'Page 3 of 3: three.png'];
    await expect.poll(() => pageOrder(page)).toEqual(order);

    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Select one.png' }).check();
    await page.getByRole('checkbox', { name: 'Select three.png' }).check();
    await page.getByRole('button', { name: 'Remove selected (2)' }).click();
    await expect.poll(() => pageOrder(page)).toEqual(['Page 1 of 1: two.png']);
    await expect(page.getByText('2 pages removed', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => pageOrder(page)).toEqual(order);
    // The restored pages still show their images (object URLs weren't revoked).
    for (const name of ['one.png', 'three.png']) {
      await expect.poll(async () => (await naturalSize(page, name))[0]).toBeGreaterThan(0);
    }
  });

  test('skips the same file picked again with a new date', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles(named('IMG_0042.png'));
    await expect(page).toHaveURL(/\/preview$/);
    const firstDate = await page.evaluate(() => Date.now());
    // Same bytes and name, picked again later: the picker gives it a new lastModified.
    await expect.poll(() => page.evaluate(() => Date.now())).toBeGreaterThan(firstDate + 5);
    await page.getByLabel('Add more files').setInputFiles(named('IMG_0042.png'));
    await expect(page.getByRole('alert')).toContainText(
      'IMG_0042.png looks like a page you already added — skipped.',
    );
    await expect(page.getByTestId('added-note')).toHaveText(
      'No files added · 1 file already added, skipped',
    );
    expect(await pageOrder(page)).toEqual(['Page 1 of 1: IMG_0042.png']);
  });
});
