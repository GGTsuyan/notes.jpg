/**
 * Math-heavy notes (D94): the Review page renders `$…$` / `$$…$$` as MathML (card previews and a
 * live preview under the field being edited, which is raw text while edited) under the app's
 * strict CSP, and the exported study site shows the equations offline.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { SCREENSHOTS_DIR, isPolyglotEncodingNotice, reportsFileRequests } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';
const SAMPLE = fileURLToPath(new URL('../docs/samples/engineering-notes.json', import.meta.url));
const draft = () => JSON.parse(readFileSync(SAMPLE, 'utf8')) as Record<string, unknown>;

async function seed(page: Page) {
  await page.addInitScript(
    ({ key, value }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(value));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, value: draft() },
  );
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !isPolyglotEncodingNotice(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('Review renders equations as MathML and edits them as raw text', async ({ page }, info) => {
  const errors = collectErrors(page);
  await seed(page);
  await page.goto('/review');

  // The closed topic card shows the summary rendered.
  const topicCard = page.getByRole('button', { name: /^Edit Topic 1/ });
  await expect(topicCard.locator('math').first()).toBeAttached();
  await topicCard.click();
  // Topic summary editor: raw LaTeX in the field while editing, the rendered preview under it.
  const summary = page.locator('#edit-topic-t1-summary');
  await expect(summary).toHaveValue(/a = g\(\\sin\\theta - \\mu_k\\cos\\theta\)/);
  // Until it is tapped the field shows the rendered text, not the source.
  const shown = page.locator('#edit-topic-t1-summary-view');
  await expect(shown.locator('math').first()).toBeVisible();
  await expect(shown).not.toContainText('\\theta');
  await shown.click();
  await expect(summary).toBeFocused();
  const preview = page.locator(`#${await summary.getAttribute('id')}-math`);
  await expect(preview.locator('math').first()).toBeVisible();
  await expect(preview.locator('mfrac, msub').first()).toBeAttached();

  // Flashcard previews (closed cards) are rendered too; plain cards stay plain.
  await page.getByRole('tab', { name: /Flashcards/ }).click();
  const quadratic = page.getByRole('button', { name: /^Edit Flashcard 2/ });
  await expect(quadratic.locator('math msqrt')).toBeAttached();
  await expect(page.getByRole('button', { name: /^Edit Flashcard 4/ }).locator('math')).toHaveCount(
    0,
  );
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-math-review.png`,
    fullPage: true,
  });

  // Editing: still the raw text; the preview follows as you type.
  await quadratic.click();
  const back = page.getByLabel('Back');
  await expect(back).toHaveValue('$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$');
  await back.fill('$\\frac{1}{2}mv^2$');
  await expect(page.locator(`#${await back.getAttribute('id')}-math math mfrac`)).toBeAttached();
  await back.fill('Kinetic energy, no math');
  await expect(page.locator(`#${await back.getAttribute('id')}-math`)).toHaveCount(0);

  // The strict CSP (style-src 'self') saw nothing to block.
  expect(errors).toEqual([]);
});

test('the exported study site shows equations offline', async ({
  page,
  browser,
  browserName,
}, info) => {
  await seed(page);
  await page.goto('/export');
  await page.getByRole('radio', { name: /Interactive study site/ }).check();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const download = await downloadPromise;
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'njpg-')), 'math.html');
  await download.saveAs(file);

  const context = await browser.newContext({
    viewport: page.viewportSize() ?? undefined,
    offline: true,
  });
  try {
    const requests: string[] = [];
    context.on('request', (r) => requests.push(r.url()));
    const url = pathToFileURL(file).href;
    await context.route('**/*', (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    const offline = await context.newPage();
    const errors = collectErrors(offline);
    await offline.goto(url);
    await expect(offline.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();

    // Summary: inline and display equations, chemistry, money left alone.
    await expect(offline.locator('.topic-summary .math math').first()).toBeVisible();
    await expect(offline.locator('.topic-summary .math-display math')).toHaveCount(1);
    expect(await offline.locator('.math math').count()).toBeGreaterThan(10);
    await offline.evaluate(() =>
      document.querySelectorAll('details').forEach((d) => (d.open = true)),
    );
    await expect(offline.locator('.source-text mtable')).toHaveCount(1); // the matrix
    await expect(offline.locator('.source-text').first()).toContainText(
      'Price of the kit: $5 (₱280)',
    );
    await offline.screenshot({
      path: `${SCREENSHOTS_DIR}${info.project.name}-math-study-site.png`,
      fullPage: true,
    });

    // Flashcards and quiz.
    await offline.getByRole('tab', { name: /Flashcards/ }).click();
    await expect(offline.locator('.face-text .math math').first()).toBeAttached();
    await offline.getByRole('tab', { name: /Quiz/ }).click();
    await expect(offline.locator('.qz-question .math math')).toHaveCount(1);
    await expect(offline.locator('button.choice .math math')).toHaveCount(4);

    // Results: missed answers show equations, never raw TeX.
    await offline.locator('button.choice').nth(0).click();
    await offline.getByRole('button', { name: 'Next question' }).click();
    await offline.locator('button.choice').nth(0).click();
    await offline.getByRole('button', { name: 'See results' }).click();
    const missed = offline.locator('.missed-a');
    await expect(missed.locator('.bad .math math').first()).toBeVisible();
    await expect(missed.locator('.good .math math').first()).toBeVisible();
    for (const text of await missed.allTextContents()) expect(text).not.toContain('$');

    expect(requests).toEqual(reportsFileRequests(browserName) ? [url] : []);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
