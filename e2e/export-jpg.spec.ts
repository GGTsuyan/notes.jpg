/**
 * The flagship flow: a reviewed draft → /export → notes.jpg (selected by default) → the server
 * builds the polyglot → the browser downloads `<slug>.jpg` → every layer is verified, the file
 * shows as a picture, and the SAME bytes renamed to .html run the study guide offline.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { SCREENSHOTS_DIR, SERVER_DIR, isPolyglotEncodingNotice, guideScreenshot } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';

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
      {
        id: 't2',
        title: 'Energy --> ATP',
        summary: 'Arrows like --> must never break the file.',
        keyPoints: [],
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

function verify(file: string): {
  ok: boolean;
  html: { title: string };
  zip: { entries: unknown[] };
} {
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const out = execFileSync(
    process.execPath,
    [tsxCli, '--conditions=source', 'scripts/verify-notes-jpg.ts', file],
    { cwd: SERVER_DIR, encoding: 'utf8' },
  );
  return JSON.parse(out);
}

test('downloads notes.jpg and the same file works as picture and offline study guide', async ({
  page,
  browser,
}, info) => {
  await page.addInitScript(
    ({ key, draft }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(draft));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, draft: seedDraft() },
  );
  await page.goto('/export');
  await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();

  // The flagship leads and is selected by default.
  const radios = page.getByRole('radio');
  await expect(radios.first()).toHaveAccessibleName(/notes\.jpg/);
  await expect(radios.first()).toBeChecked();
  await expect(page.getByText('Recommended')).toBeVisible();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes.jpg');
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-export-jpg.png`,
    fullPage: true,
  });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('biology-notes.jpg');
  const dir = mkdtempSync(path.join(tmpdir(), 'njpg-'));
  const jpg = path.join(dir, 'biology-notes.jpg');
  await download.saveAs(jpg);
  expect(await download.failure()).toBeNull();
  await expect(page.getByText('Downloaded biology-notes.jpg.')).toBeVisible();
  const help = page.getByTestId('rename-help');
  await expect(help).toContainText('biology-notes.html');
  await expect(help).toContainText('biology-notes.pdf');
  await expect(help).toContainText('biology-notes.zip');
  await expect(help).toContainText('File name extensions');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-export-jpg-done.png`,
    fullPage: true,
  });

  // All four layers + invariants (server verifier, run on the downloaded bytes).
  const report = verify(jpg);
  expect(report.ok).toBe(true);
  expect(report.html.title).toBe('Biology Notes');
  expect(report.zip.entries).toHaveLength(7);

  const context = await browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    offline: true,
  });
  try {
    const requests: string[] = [];
    const errors: string[] = [];
    context.on('request', (r) => requests.push(r.url()));
    await context.route('**/*', (route) =>
      route.request().url().startsWith('file://') ? route.continue() : route.abort(),
    );

    // As downloaded: a picture.
    const imagePage = await context.newPage();
    await imagePage.goto(pathToFileURL(jpg).href);
    const size = await imagePage.evaluate(() => {
      const img = document.images[0];
      return img ? [img.naturalWidth, img.naturalHeight] : [0, 0];
    });
    expect(size).toEqual([1200, 1500]);

    // Renamed to .html: the study guide, offline.
    const html = path.join(dir, 'biology-notes.html');
    copyFileSync(jpg, html);
    const url = pathToFileURL(html).href;
    const offline = await context.newPage();
    offline.on('console', (m) => {
      if (m.type() === 'error' && !isPolyglotEncodingNotice(m.text())) errors.push(m.text());
    });
    offline.on('pageerror', (e) => errors.push(e.message));
    requests.length = 0;
    await offline.goto(url);
    await expect(offline.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
    expect(await offline.evaluate(() => document.compatMode)).toBe('BackCompat');
    await expect(offline.getByRole('heading', { level: 1 })).toHaveText('Biology Notes');
    await expect(offline.getByText('Energy --> ATP').first()).toBeVisible();
    const text = await offline.evaluate(() => document.body.innerText);
    expect(text).not.toContain('%PDF');
    expect(text).not.toContain('\uFFFD');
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
    // Progress persists across a reload of the renamed file.
    await offline.reload();
    await expect(offline.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
    await expect(offline.getByRole('tab', { name: /Mind map/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await guideScreenshot(offline, {
      path: `${SCREENSHOTS_DIR}${info.project.name}-export-jpg-as-html.png`,
    });
    expect(requests.every((u) => u === url)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
