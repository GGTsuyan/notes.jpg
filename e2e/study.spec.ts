/**
 * Study companion, end to end against the production build: upload → preview → process (mocked)
 * → review + search → study hub → flashcards → quiz → reload (draft, progress and original
 * photos come back from localStorage / IndexedDB) → export notes.jpg → reopen it over the
 * draft (import preview → Replace) → edits and progress are still attached.
 *
 * There is no GEMINI_API_KEY here: /api/process is mocked with page.route (test only), exactly
 * like import.spec.ts. Export and import hit the real server.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PDF_FIXTURE, PNG_FIXTURE, SCREENSHOTS_DIR } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';
const PROGRESS_PREFIX = 'notesjpg:progress:v1:';
const CREATED = '2026-12-18T09:00:00.000Z';

const shot = (page: Page, name: string, project: string) =>
  page.screenshot({ path: `${SCREENSHOTS_DIR}${project}-${name}.png`, fullPage: true });

type Json = Record<string, unknown>;

/** Schema-valid StudyData answering /api/process for the PNG + 2-page PDF fixtures. */
function journeyData(): Json {
  return {
    schemaVersion: 1,
    title: 'Biology Notes',
    subject: 'Biology',
    language: ['en'],
    createdAt: CREATED,
    updatedAt: CREATED,
    pages: [
      {
        id: 'p1',
        sourceName: 'notes-page.png',
        extractedText: 'Cells\ncell = basic unit of life\nmembrane controls entry',
        confidence: 'high',
        unclearSegments: [],
      },
      {
        id: 'p2',
        sourceName: 'notes-2-pages.pdf (page 1)',
        extractedText: 'Photosynthesis happens in chloroplasts.',
        confidence: 'high',
        unclearSegments: [],
      },
      {
        id: 'p3',
        sourceName: 'notes-2-pages.pdf (page 2)',
        extractedText: 'Respiration: glucose + oxygen gives ATP, in mitochondria.',
        confidence: 'medium',
        unclearSegments: [],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cells',
        summary: 'The cell is the basic unit of life.',
        keyPoints: ['Membrane controls entry'],
      },
      {
        id: 't2',
        title: 'Photosynthesis',
        summary: 'Plants make glucose from light.',
        keyPoints: ['Happens in chloroplasts'],
      },
    ],
    definitions: [{ id: 'd1', term: 'ATP', definition: 'Energy currency of the cell.' }],
    flashcards: [
      { id: 'f1', front: 'Basic unit of life?', back: 'The cell', topicId: 't1' },
      { id: 'f2', front: 'What does the membrane do?', back: 'Controls entry', topicId: 't1' },
      { id: 'f3', front: 'Where does photosynthesis happen?', back: 'In the chloroplasts' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes ATP?',
        choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
        answerIndex: 1,
        explanation: 'Cellular respiration happens in mitochondria.',
        topicId: 't1',
      },
      {
        id: 'q2',
        question: 'What holds the DNA?',
        choices: ['Nucleus', 'Membrane'],
        answerIndex: 0,
        explanation: '',
      },
    ],
    mindMap: {
      id: 'm',
      label: 'Biology',
      children: [
        {
          id: 'm1',
          label: 'Cells',
          children: [
            { id: 'm11', label: 'Membrane', children: [] },
            { id: 'm12', label: 'Nucleus', children: [] },
          ],
        },
        {
          id: 'm2',
          label: 'Photosynthesis',
          children: [{ id: 'm21', label: 'Chloroplasts', children: [] }],
        },
      ],
    },
    warnings: [],
  };
}

/** 300 flashcards, 200 questions, 50 pages and a ~300-node mind map (the schema's caps). */
function largeData(): Json {
  const topics = Array.from({ length: 50 }, (_, i) => ({
    id: `t${i + 1}`,
    title: `Topic ${i + 1}`,
    summary: `Summary of topic ${i + 1}.`,
    keyPoints: [`Point A of topic ${i + 1}`, `Point B of topic ${i + 1}`],
  }));
  return {
    ...journeyData(),
    title: 'Huge Notes',
    pages: Array.from({ length: 50 }, (_, i) => ({
      id: `p${i + 1}`,
      sourceName: `scan-${i + 1}.jpg`,
      extractedText: `Page ${i + 1} text. `.repeat(40),
      confidence: 'high',
      unclearSegments: [],
    })),
    topics,
    definitions: Array.from({ length: 200 }, (_, i) => ({
      id: `d${i + 1}`,
      term: `Term ${i + 1}`,
      definition: `Definition number ${i + 1}.`,
    })),
    flashcards: Array.from({ length: 300 }, (_, i) => ({
      id: `f${i + 1}`,
      front: `Question card ${i + 1}?`,
      back: `Answer card ${i + 1}`,
      topicId: `t${(i % 50) + 1}`,
    })),
    quiz: Array.from({ length: 200 }, (_, i) => ({
      id: `q${i + 1}`,
      question: `Quiz question ${i + 1}?`,
      choices: ['Alpha', 'Beta', 'Gamma', 'Delta'],
      answerIndex: i % 4,
      explanation: `Because of reason ${i + 1}.`,
      topicId: `t${(i % 50) + 1}`,
    })),
    mindMap: {
      id: 'm',
      label: 'Huge',
      children: Array.from({ length: 14 }, (_, i) => ({
        id: `m${i}`,
        label: `Branch ${i + 1}`,
        children: Array.from({ length: 20 }, (_, k) => ({
          id: `m${i}-${k}`,
          label: `Leaf ${i + 1}.${k + 1}`,
          children: [],
        })),
      })),
    },
  };
}

/** Seeds a draft once per tab (sessionStorage survives reloads, so reloads keep edits). */
async function seed(page: Page, draft: Json) {
  await page.addInitScript(
    ({ key, value }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(value));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, value: draft },
  );
}

/**
 * Collects console errors, page errors and CSP violations. A CSP violation (e.g. an inline style
 * attribute) is a bug. "Failed to load resource" lines for deliberately failing mocked requests are
 * the browser's own network log, not app errors.
 */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Failed to load resource/.test(text)) return;
    errors.push(text);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return { check: () => expect(errors, errors.join('\n')).toEqual([]) };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The value shown under a label in one of the hub's <dl> blocks. */
function stat(scope: Locator, label: string): Locator {
  return scope
    .locator('dl > div')
    .filter({ has: scope.page().locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd');
}

async function uploadAndProcess(page: Page, data: Json, files = [PNG_FIXTURE, PDF_FIXTURE]) {
  await page.route('**/api/process', (route) => route.fulfill({ status: 200, json: { data } }));
  await page.goto('/');
  await page.getByLabel('Upload notes').setInputFiles(files);
  await expect(page).toHaveURL(/\/preview$/);
  await page.getByRole('button', { name: 'Process notes' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByLabel('Document title')).toHaveValue(String(data.title));
}

async function readDraft(page: Page): Promise<Json | null> {
  return JSON.parse((await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)) ?? 'null');
}

/** Phones fold the focus timer and activity into rows on the Study page: open one (no-op elsewhere). */
async function openFold(page: Page, name: 'Focus timer' | 'Activity' = 'Focus timer') {
  const fold = page.getByRole('button', { name, exact: true });
  if ((await fold.isVisible()) && (await fold.getAttribute('aria-expanded')) === 'false') {
    await fold.click();
  }
}

async function flipAndMark(page: Page, result: 'Know it' | 'Still learning') {
  await page.getByRole('button', { name: 'Flip' }).click();
  await expect(page.getByTestId('flashcard')).toContainText('Answer');
  await page.getByRole('button', { name: result, exact: true }).click();
}

test.describe('study companion', () => {
  test('full journey: process → search → study → reload → export → reopen', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const errors = watchErrors(page);
    const project = info.project.name;
    const mobile = project === 'mobile';

    // 1. Upload the PNG + 2-page PDF, preview, process (mocked).
    await uploadAndProcess(page, journeyData());
    await expectNoHorizontalOverflow(page);

    // 2. Search for a term and open the result: the flashcard opens with its field focused.
    const search = page.getByRole('combobox', { name: 'Search these notes' });
    await search.fill('chloroplast');
    const results = page.getByRole('listbox', { name: 'Search results' });
    await expect(results.getByRole('option')).toHaveCount(4);
    await results.getByRole('option', { name: /Flashcard · Flashcard 3/ }).click();
    await expect(page.getByRole('tab', { name: /Flashcards/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const back3 = page.locator('#edit-card-f3-back');
    await expect(back3).toBeFocused();
    await expect(search).toHaveValue('');
    // Edit it (this edit must survive reload, export and reopen).
    await back3.fill('Inside the chloroplasts');
    await shot(page, 'study-review-search', project);

    // 3. Study hub.
    await page.getByRole('link', { name: 'Study', exact: true }).click();
    await expect(page).toHaveURL(/\/study$/);
    const cards = page.getByRole('region', { name: 'Flashcards' });
    const quiz = page.getByRole('region', { name: 'Quiz' });
    await expect(stat(cards, 'cards')).toHaveText('3');
    await expect(stat(cards, 'not studied yet')).toHaveText('3');
    await expect(stat(quiz, 'questions')).toHaveText('2');
    await expect(stat(quiz, 'attempts')).toHaveText('0');
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-hub-empty', project);

    // 4. Flashcards: flip, Know it / Still learning, completion counts, review still learning.
    await page.getByRole('link', { name: 'Due cards (3)' }).click();
    await expect(page).toHaveURL(/\/study\/flashcards\?mode=due$/);
    await expect(page.getByText(/^Card\s+1\s+of\s+3$/)).toBeVisible();
    const card = page.getByTestId('flashcard');
    await expect(card).toContainText('Basic unit of life?');
    await expect(card).toContainText('Question');
    await expectNoHorizontalOverflow(page);
    await flipAndMark(page, 'Know it');
    await expect(page.getByText(/^Card\s+2\s+of\s+3$/)).toBeVisible();
    await flipAndMark(page, 'Still learning');
    await expect(card).toContainText('Where does photosynthesis happen?');
    // Flipping shows the edited back.
    await page.getByRole('button', { name: 'Flip' }).click();
    await expect(card).toContainText('Inside the chloroplasts');
    await page.getByRole('button', { name: 'Know it', exact: true }).click();
    const done = page.getByRole('heading', { name: 'Session complete' });
    await expect(done).toBeFocused();
    const summary = page.locator('div.panel', { has: done });
    await expect(stat(summary, 'Completed')).toHaveText('3');
    await expect(stat(summary, 'Know it')).toHaveText('2');
    await expect(stat(summary, 'Still learning')).toHaveText('1');
    await shot(page, 'study-flashcards-done', project);
    await page.getByRole('button', { name: 'Review still learning (1)' }).click();
    await expect(page.getByText(/^Card\s+1\s+of\s+1$/)).toBeVisible();
    await expect(card).toContainText('What does the membrane do?');
    await flipAndMark(page, 'Still learning');
    await expect(done).toBeVisible();
    await expect(stat(summary, 'Completed')).toHaveText('1');
    await expect(stat(summary, 'Still learning')).toHaveText('1');

    // 5. Quiz: select vs submit, feedback, explanation when present, score, retake incorrect.
    await page.getByRole('link', { name: 'Back to study' }).first().click();
    await page.getByRole('link', { name: 'Take the quiz (2)' }).click();
    await expect(page).toHaveURL(/\/study\/quiz\?mode=all$/);
    await expectNoHorizontalOverflow(page);
    const check = page.getByRole('button', { name: 'Check answer' });
    const feedback = page.getByTestId('quiz-feedback');
    await expect(check).toBeDisabled();
    await page.getByRole('radio', { name: 'Ribosome' }).check();
    await page.getByRole('radio', { name: 'Nucleus' }).check(); // changing a selection is free
    await expect(check).toBeEnabled();
    await expect(feedback).toHaveCount(0); // selecting is not submitting
    await expect(page.getByTestId('running-score')).toHaveText('0/0');
    await check.click();
    await expect(feedback).toContainText('Not quite');
    await expect(feedback).toContainText('Explanation');
    await expect(feedback).toContainText('Cellular respiration happens in mitochondria.');
    await expect(page.getByText('Your answer', { exact: true })).toBeVisible();
    await expect(page.getByText('Correct answer', { exact: true })).toBeVisible();
    await expect(page.getByRole('radio').first()).toBeDisabled();
    await expect(page.getByTestId('running-score')).toHaveText('0/1');
    await shot(page, 'study-quiz-feedback', project);
    await page.getByRole('button', { name: 'Next question' }).click();
    await page.getByRole('radio', { name: 'Nucleus' }).check();
    await check.click();
    await expect(feedback).toContainText('Correct');
    await expect(feedback).not.toContainText('Explanation'); // q2 has none
    await expect(page.getByTestId('running-score')).toHaveText('1/2');
    await page.getByRole('button', { name: 'See results' }).click();
    await expect(page.getByRole('heading', { name: 'Quiz complete' })).toBeFocused();
    await expect(page.getByText(/^1\s*of\s*2\s*correct$/)).toBeVisible();
    const toGoOver = page.getByRole('region', { name: 'To go over' });
    await expect(toGoOver).toContainText('Which organelle makes ATP?');
    await expect(toGoOver).toContainText('Mitochondrion');
    await page.getByRole('button', { name: 'Retake incorrect (1)' }).click();
    await expect(page.getByText(/^Question\s+1\s+of\s+1$/)).toBeVisible();
    await page.getByRole('radio', { name: 'Mitochondrion' }).check();
    await check.click();
    await expect(feedback).toContainText('Correct');
    await page.getByRole('button', { name: 'See results' }).click();
    await expect(page.getByText(/^1\s*of\s*1\s*correct$/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Retake incorrect/ })).toHaveCount(0);

    // 6. Hub shows progress.
    await page.getByRole('link', { name: 'Back to study' }).first().click();
    const expectHubProgress = async () => {
      await expect(stat(cards, 'know it')).toHaveText('2');
      await expect(stat(cards, 'still learning')).toHaveText('1');
      await expect(stat(cards, 'not studied yet')).toHaveText('0');
      await expect(stat(quiz, 'attempts')).toHaveText('2');
      await expect(stat(quiz, 'best')).toHaveText('1/1');
      await expect(stat(quiz, 'latest')).toHaveText('1/1');
      await expect(page.getByRole('region', { name: 'Needs more work' })).toContainText(
        '1 card still learning',
      );
      await expect(page.getByRole('link', { name: 'Still learning (1)' })).toBeVisible();
    };
    await expectHubProgress();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-hub-progress', project);

    // 7. Reload: draft, progress AND original photos are still there.
    await page.reload();
    await expectHubProgress();
    await page.getByRole('link', { name: 'Back to review' }).click();
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await page.getByRole('tab', { name: /Pages/ }).click();
    if (mobile) await page.getByRole('button', { name: 'Photo', exact: true }).click();
    const original = page.getByRole('img', { name: 'Original of page 1' });
    await expect(original).toBeVisible();
    expect(await original.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByText('Original photo not available in this session')).toHaveCount(0);
    // The PDF's second page is rendered from the stored PDF.
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByText('Page 3 of 3')).toBeVisible();
    const pdfPage = page.getByRole('img', { name: 'Original of page 3' });
    await expect(pdfPage).toBeVisible({ timeout: 20_000 });
    expect(await pdfPage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await shot(page, 'study-pages-original', project);
    // A page-text search result opens that page's text in the page-by-page view.
    await page.getByRole('button', { name: 'Previous page' }).click();
    await page.getByRole('button', { name: 'Previous page' }).click();
    await expect(page.getByText('Page 1 of 3')).toBeVisible();
    await page.getByRole('combobox', { name: 'Search these notes' }).fill('glucose');
    await page.getByRole('option', { name: /Page text · Page 3/ }).click();
    await expect(page.getByText('Page 3 of 3')).toBeVisible();
    await expect(page.locator('#edit-page-p3-text')).toBeFocused();
    await page.getByRole('tab', { name: /Flashcards/ }).click();
    await page.getByRole('button', { name: /^Edit Flashcard 3/ }).click();
    await expect(page.locator('#edit-card-f3-back')).toHaveValue('Inside the chloroplasts');
    await expectNoHorizontalOverflow(page);

    // 8. Export notes.jpg (with the two originals inside).
    const dir = mkdtempSync(path.join(tmpdir(), 'njpg-study-'));
    await page.getByRole('link', { name: 'Continue to export' }).click();
    await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes.jpg');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Generate' }).click();
    const dl = await downloadPromise;
    expect(dl.suggestedFilename()).toBe('biology-notes.jpg');
    const file = path.join(dir, 'biology-notes.jpg');
    await dl.saveAs(file);
    expect(await dl.failure()).toBeNull();

    // Change the draft after the export, so reopening visibly restores the exported version.
    await page.goto('/review');
    await page.getByLabel('Document title').fill('Changed after export');
    await expect(page.getByTestId('save-status')).toHaveText(
      'Changes are saved in this browser as you type.',
    );
    const progressKeysBefore = await page.evaluate(
      (prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)),
      PROGRESS_PREFIX,
    );
    expect(progressKeysBefore).toHaveLength(1);

    // 9. Reopen via Home: a draft exists, so the import preview appears first → Replace.
    await page.goto('/');
    await page.getByLabel('Open a notes.jpg file').setInputFiles(file);
    const preview = page.getByTestId('replace-draft');
    await expect(preview).toContainText('Open “biology-notes.jpg”?');
    await expect(preview).toContainText('Biology Notes');
    await expect(preview).toContainText('3 pages · 2 topics · 3 flashcards · 2 quiz questions');
    await expect(preview).toContainText('2 original pages');
    await expect(preview).toContainText('“Changed after export”');
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-import-preview', project);
    await page.getByRole('button', { name: 'Replace current notes' }).click();
    await expect(page).toHaveURL(/\/review$/);
    await expect(page.getByTestId('review-notice')).toContainText('2 original pages were restored');
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await page.getByRole('tab', { name: /Flashcards/ }).click();
    await page.getByRole('button', { name: /^Edit Flashcard 3/ }).click();
    await expect(page.locator('#edit-card-f3-back')).toHaveValue('Inside the chloroplasts');
    await expect.poll(async () => (await readDraft(page))?.createdAt).toBe(CREATED);

    // The restored originals (page-1.jpg, page-2.pdf inside the export) are matched to the pages
    // by their place in the export, also after a reload (kept in IndexedDB).
    const expectRestoredOriginals = async () => {
      await page.getByRole('tab', { name: /Pages/ }).click();
      if (mobile) await page.getByRole('button', { name: 'Photo', exact: true }).click();
      await expect(page.getByText('Page 1 of 3')).toBeVisible();
      const photo = page.getByRole('img', { name: 'Original of page 1' });
      await expect(photo).toBeVisible();
      expect(await photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await expect(page.getByText('Original photo not available in this session')).toHaveCount(0);
      await page.getByRole('button', { name: 'Next page' }).click();
      await page.getByRole('button', { name: 'Next page' }).click();
      await expect(page.getByText('Page 3 of 3')).toBeVisible();
      const restoredPdfPage = page.getByRole('img', { name: 'Original of page 3' });
      await expect(restoredPdfPage).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('Original photo not available in this session')).toHaveCount(0);
    };
    await expectRestoredOriginals();
    // Wait until the restored originals, with their place in the export, are stored.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise<unknown>((resolve) => {
              const open = indexedDB.open('notesjpg');
              open.onerror = () => resolve(null);
              open.onsuccess = () => {
                const db = open.result;
                const get = db.transaction('kv').objectStore('kv').get('originals');
                get.onsuccess = () => {
                  const items = (get.result as { items?: { importedIndex?: number }[] })?.items;
                  resolve(items?.map((i) => i.importedIndex) ?? null);
                  db.close();
                };
                get.onerror = () => {
                  resolve(null);
                  db.close();
                };
              };
            }),
        ),
      )
      .toEqual([1, 2]);
    await page.reload();
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    await expectRestoredOriginals();

    // Progress is reattached (same createdAt → same set key), not reset.
    await page.getByRole('link', { name: 'Study', exact: true }).click();
    await expectHubProgress();
    const progressKeysAfter = await page.evaluate(
      (prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)),
      PROGRESS_PREFIX,
    );
    expect(progressKeysAfter).toEqual(progressKeysBefore);

    // The previous draft ("Changed after export") is recoverable from Home.
    await page.goto('/');
    await expect(page.getByTestId('recovery')).toContainText('Changed after export');
    errors.check();
  });

  test('keyboard only: flashcards and quiz', async ({ page }) => {
    const errors = watchErrors(page);
    await seed(page, journeyData());
    await page.goto('/study/flashcards?mode=all');
    const card = page.getByTestId('flashcard');
    await expect(card).toContainText('Basic unit of life?');

    await page.keyboard.press('Space');
    await expect(card).toContainText('Answer');
    await expect(card).toContainText('The cell');
    await page.keyboard.press('Space'); // back to the question
    await expect(card).toContainText('Tap to show the answer');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText(/^Card\s+2\s+of\s+3$/)).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByText(/^Card\s+1\s+of\s+3$/)).toBeVisible();
    // A mark key does nothing before the answer is shown.
    await page.keyboard.press('2');
    await expect(page.getByText(/^Card\s+1\s+of\s+3$/)).toBeVisible();
    await page.keyboard.press('Space');
    await page.keyboard.press('2'); // Know it
    await expect(page.getByText(/^Card\s+2\s+of\s+3$/)).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('1'); // Still learning
    await page.keyboard.press('Space');
    await page.keyboard.press('k'); // Know it
    const done = page.getByRole('heading', { name: 'Session complete' });
    await expect(done).toBeFocused();
    // Tab from the heading reaches "Review still learning"; Enter activates it.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Review still learning (1)' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Card\s+1\s+of\s+1$/)).toBeVisible();
    await page.keyboard.press('Space');
    await page.keyboard.press('2');
    await expect(done).toBeFocused();

    // Quiz: number keys choose, Enter checks and continues.
    await page.goto('/study/quiz?mode=all');
    await expect(page.getByText('Which organelle makes ATP?')).toBeVisible();
    await page.keyboard.press('Enter'); // nothing selected: no submit
    await expect(page.getByTestId('quiz-feedback')).toHaveCount(0);
    await page.keyboard.press('3');
    await expect(page.getByRole('radio', { name: 'Ribosome' })).toBeChecked();
    await page.keyboard.press('2');
    await expect(page.getByRole('radio', { name: 'Mitochondrion' })).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('quiz-feedback')).toContainText('Correct');
    await expect(page.getByRole('button', { name: 'Next question' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('What holds the DNA?')).toBeVisible();
    await page.keyboard.press('5'); // only two choices: ignored
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await page.keyboard.press('2');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('quiz-feedback')).toContainText('Not quite');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Quiz complete' })).toBeFocused();
    await expect(page.getByText(/^1\s*of\s*2\s*correct$/)).toBeVisible();
    // Tab reaches "Retake incorrect"; Enter starts it.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Retake incorrect (1)' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('What holds the DNA?')).toBeVisible();
    await page.keyboard.press('1');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('quiz-feedback')).toContainText('Correct');
    errors.check();
  });

  test('reviewer: read through, refresh, progress kept', async ({ page }, info) => {
    const errors = watchErrors(page);
    const project = info.project.name;
    await seed(page, journeyData());
    await page.goto('/study');
    const upNext = page.getByRole('region', { name: 'Start with a read-through' });
    await expect(upNext).toContainText('Go through the 3 topics one at a time');
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-hub-new', project);

    await upNext.getByRole('link', { name: 'Start reading' }).click();
    await expect(page).toHaveURL(/\/study\/reviewer$/);
    const topic = page.getByTestId('reviewer-topic');
    await expect(topic.getByRole('heading', { level: 2 })).toHaveText('Cells');
    await expect(page.getByText(/^Topic\s+1\s+of\s+3$/)).toBeVisible();
    await expect(topic).toContainText('The cell is the basic unit of life.');

    // Practise links open only this topic's cards.
    await topic.getByRole('link', { name: '2 flashcards' }).click();
    await expect(page).toHaveURL(/\/study\/flashcards\?mode=all&topic=t1$/);
    await expect(page.getByText(/^Card\s+1\s+of\s+2$/)).toBeVisible();
    await page.goBack();

    // Self-check: key points hidden until shown.
    const hide = page.getByRole('button', { name: 'Hide answers' });
    await hide.click();
    await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(topic).not.toContainText('Membrane controls entry');
    await page.getByRole('button', { name: 'Show key point 1' }).click();
    await expect(topic).toContainText('Membrane controls entry');
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-reviewer-topic', project);

    await page.getByRole('button', { name: /^Reviewed/ }).click();
    await expect(topic.getByRole('heading', { level: 2 })).toHaveText('Photosynthesis');
    await page.getByRole('button', { name: /^Look again/ }).click();
    await expect(topic.getByRole('heading', { level: 2 })).toHaveText('Other terms');
    await expect(topic).toContainText('ATP');

    // Refresh: same topic, same marks, still hiding answers.
    await page.reload();
    await expect(topic.getByRole('heading', { level: 2 })).toHaveText('Other terms');
    await expect(page.getByTestId('reviewer-counts')).toHaveText(
      /1\s+reviewed · 1\s+to look again/,
    );
    await expect(page.getByRole('button', { name: 'Hide answers' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Show the definition of ATP' }).click();
    await expect(topic).toContainText('Energy currency of the cell.');
    await page.getByRole('button', { name: /^Reviewed/ }).click();

    const done = page.getByRole('heading', { name: 'Read-through complete' });
    await expect(done).toBeFocused();
    const summary = page.getByRole('region', { name: 'Read-through complete' });
    await expect(stat(summary, 'Reviewed')).toHaveText('2');
    await expect(stat(summary, 'Look again')).toHaveText('1');
    await expect(page.getByRole('region', { name: 'To look at again' })).toContainText(
      'Photosynthesis',
    );
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-reviewer-done', project);

    // The hub shows it, and so does a reload of the hub.
    await page.getByRole('link', { name: 'Back to study' }).first().click();
    const expectHub = async () => {
      const row = page.getByRole('region', { name: 'Reviewer' });
      await expect(stat(row, 'reviewed')).toHaveText('2');
      await expect(stat(row, 'to look at again')).toHaveText('1');
      await expect(stat(row, 'not reviewed yet')).toHaveText('0');
      await openFold(page, 'Activity');
      await expect(
        stat(page.getByRole('region', { name: 'Activity' }), 'Read-throughs'),
      ).toHaveText('1');
      await expect(page.getByRole('region', { name: 'Needs more work' })).toContainText(
        'marked to look at again',
      );
      await expect(page.getByRole('region', { name: '3 flashcards are due' })).toBeVisible();
    };
    await expectHub();
    await page.reload();
    await expectHub();
    await shot(page, 'study-hub-reviewed', project);

    // "Look-again topics" reads only those.
    await page.getByRole('link', { name: 'Look-again topics (1)' }).click();
    await expect(topic.getByRole('heading', { level: 2 })).toHaveText('Photosynthesis');
    await expect(page.getByText(/^Topic\s+1\s+of\s+1$/)).toBeVisible();
    errors.check();
  });

  test('empty set: no flashcards or questions → empty states', async ({ page }) => {
    const errors = watchErrors(page);
    await seed(page, { ...journeyData(), flashcards: [], quiz: [] });
    await page.goto('/study');
    // Topics are still there: the Reviewer is the way in.
    await expect(page.getByRole('region', { name: 'Start with a read-through' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Reviewer' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Flashcards' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Quiz' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.goto('/study/flashcards');
    await expect(page.getByRole('heading', { name: 'No flashcards to study yet' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add flashcards' })).toBeVisible();
    await page.goto('/study/quiz');
    await expect(page.getByRole('heading', { name: 'No quiz questions yet' })).toBeVisible();
    await page.getByRole('link', { name: 'Add questions' }).click();
    await expect(page).toHaveURL(/\/review\?section=quiz$/);
    await expect(page.getByRole('tab', { name: /Quiz/ })).toHaveAttribute('aria-selected', 'true');
    errors.check();
  });

  test('cards but no progress: "still learning" and "retake incorrect" empty states', async ({
    page,
  }) => {
    await seed(page, journeyData());
    await page.goto('/study/flashcards?mode=learning');
    await expect(
      page.getByRole('heading', { name: 'No cards marked still learning' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Study all cards' }).click();
    await expect(page).toHaveURL(/mode=all$/);
    await expect(page.getByText(/^Card\s+1\s+of\s+3$/)).toBeVisible();
    await page.goto('/study/quiz?mode=incorrect');
    await expect(
      page.getByRole('heading', { name: 'No incorrect answers to retake' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Take the full quiz' }).click();
    await expect(page.getByText(/^Question\s+1\s+of\s+2$/)).toBeVisible();
  });

  test('large set (300 cards, 200 questions, 50 pages) stays responsive', async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    await uploadAndProcess(page, largeData(), [PNG_FIXTURE]);

    /** Runs an interaction and asserts the UI settled within `ms`. */
    const timed = async (label: string, ms: number, fn: () => Promise<void>) => {
      const start = Date.now();
      await fn();
      const took = Date.now() - start;
      expect(took, `${label} took ${took} ms`).toBeLessThan(ms);
    };

    await timed('flashcards tab', 3000, async () => {
      await page.getByRole('tab', { name: /Flashcards/ }).click();
      await expect(page.getByRole('listitem', { name: 'Flashcard 300' })).toBeAttached();
    });
    await timed('quiz tab', 3000, async () => {
      await page.getByRole('tab', { name: /Quiz/ }).click();
      await expect(page.getByRole('listitem', { name: 'Question 200' })).toBeAttached();
    });
    await timed('search', 2000, async () => {
      await page.getByRole('combobox', { name: 'Search these notes' }).fill('card 29');
      await expect(page.getByText(/\d+\+? matches/)).toBeVisible();
    });
    await page.getByRole('combobox', { name: 'Search these notes' }).fill('');
    await timed('pages tab', 3000, async () => {
      await page.getByRole('tab', { name: /Pages/ }).click();
      await expect(page.getByLabel('Text of page 50')).toBeAttached();
    });
    await timed('mind map', 3000, async () => {
      await page.getByRole('tab', { name: /Mind map/ }).click();
      await page.getByRole('button', { name: 'Explore map' }).click();
      await expect(page.getByRole('group', { name: /Mind map, 295 concepts/ })).toBeVisible();
    });
    await expectNoHorizontalOverflow(page);

    await timed('study hub', 3000, async () => {
      await page.getByRole('link', { name: 'Study', exact: true }).click();
      await expect(stat(page.getByRole('region', { name: 'Flashcards' }), 'cards')).toHaveText(
        '300',
      );
    });
    await expectNoHorizontalOverflow(page);
    await page.getByRole('link', { name: 'All cards (300)' }).click();
    await expect(page.getByText(/^Card\s+1\s+of\s+300$/)).toBeVisible();
    await timed('20 marked cards', 10_000, async () => {
      for (let i = 0; i < 20; i++) {
        await page.getByRole('button', { name: 'Flip' }).click();
        await page
          .getByRole('button', { name: i % 2 ? 'Know it' : 'Still learning', exact: true })
          .click();
      }
      await expect(page.getByText(/^Card\s+21\s+of\s+300$/)).toBeVisible();
    });
    await page.goto('/study/quiz');
    await expect(page.getByText(/^Question\s+1\s+of\s+200$/)).toBeVisible();
    await timed('10 answered questions', 10_000, async () => {
      for (let i = 0; i < 10; i++) {
        await page.getByRole('radio', { name: 'Alpha' }).check();
        await page.getByRole('button', { name: 'Check answer' }).click();
        await page.getByRole('button', { name: 'Next question' }).click();
      }
      await expect(page.getByText(/^Question\s+11\s+of\s+200$/)).toBeVisible();
    });
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-large-quiz', info.project.name);

    // The large progress record was written and survives a reload.
    await page.goto('/study');
    await expect(
      stat(page.getByRole('region', { name: 'Flashcards' }), 'still learning'),
    ).toHaveText('10');
    errors.check();
  });

  test('failed processing keeps the pages and offers retry', async ({ page }) => {
    const errors = watchErrors(page);
    let calls = 0;
    await page.route('**/api/process', (route) => {
      calls += 1;
      if (calls <= 2) {
        return route.fulfill({
          status: 502,
          json: { error: { code: 'AI_ERROR', message: 'The notes couldn’t be read this time.' } },
        });
      }
      return route.fulfill({ status: 200, json: { data: journeyData() } });
    });
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
    await expect(page.getByText('2 files · 3 pages')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Process notes' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Your notes couldn’t be processed');
    await expect(alert).toContainText('The notes couldn’t be read this time.');
    await expect(alert).toContainText('Your pages are still here, in the same order.');
    await expect(page).toHaveURL(/\/preview$/);
    await expect(page.getByRole('img', { name: 'Preview of notes-page.png' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Preview of notes-2-pages.pdf' })).toBeVisible();
    // Retry is offered and really sends again (this attempt fails too).
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => calls).toBe(2);
    await expect(page.getByRole('alert')).toContainText('Your pages are still here');
    // A reload keeps the uploads (IndexedDB) and stays on the preview.
    await page.reload();
    await expect(page).toHaveURL(/\/preview$/);
    await expect(page.getByRole('img', { name: 'Preview of notes-page.png' })).toBeVisible();
    await expect(page.getByText('2 files · 3 pages')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Process notes' }).click();
    await expect(page).toHaveURL(/\/review$/);
    expect(calls).toBe(3);
    await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
    errors.check();
  });

  test('storage failure: visible warning, the app still works', async ({ page }) => {
    // Every localStorage/sessionStorage write throws like a full quota.
    await page.addInitScript(() => {
      Storage.prototype.setItem = function () {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      };
    });
    const errors = watchErrors(page);
    await uploadAndProcess(page, journeyData());
    // The draft falls back to IndexedDB, so Review can honestly say it's saved.
    await expect(page.getByTestId('save-status')).toHaveText(
      'Changes are saved in this browser as you type.',
    );

    await page.getByRole('link', { name: 'Study', exact: true }).click();
    await page.getByRole('link', { name: /^Due cards/ }).click();
    await flipAndMark(page, 'Know it');
    await expect(
      page.getByRole('status').filter({ hasText: 'It lasts until you reload or close this page.' }),
    ).toBeVisible();
    await flipAndMark(page, 'Still learning');
    await flipAndMark(page, 'Know it');
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();

    await page.getByRole('link', { name: 'Back to study' }).first().click();
    await expect(page.getByRole('alert')).toContainText(
      'Progress couldn’t be saved in this browser',
    );
    // Counts are kept for this tab.
    await expect(stat(page.getByRole('region', { name: 'Flashcards' }), 'know it')).toHaveText('2');
    // The focus timer still runs without storage.
    await openFold(page);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

    // After a reload the draft comes back from IndexedDB; the unsaved progress is gone, which
    // is what the warning says ("until you reload or close this page").
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Study', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/study$/);
    await expect(page.getByText('Biology Notes', { exact: true })).toBeVisible();
    await expect(stat(page.getByRole('region', { name: 'Flashcards' }), 'know it')).toHaveText('0');
    errors.check();
  });

  test('interactive mind map: explore, zoom, select a concept', async ({ page }, info) => {
    const errors = watchErrors(page);
    await seed(page, journeyData());
    await page.goto('/review?section=mindmap');
    await page.getByRole('button', { name: 'Explore map' }).click();
    const map = page.getByRole('group', { name: /Mind map, 6 concepts/ });
    await expect(map).toBeVisible();
    const scale = page.getByRole('toolbar', { name: 'Map view' }).locator('span.font-mono');
    const pct = async () => Number((await scale.textContent())!.replace('%', ''));
    // The map fits itself after it opens: wait until the scale has settled.
    let start = NaN;
    await expect
      .poll(async () => {
        const before = start;
        start = await pct();
        return start === before;
      })
      .toBe(true);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(pct).toBeGreaterThan(start);
    const zoomed = await pct();
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(pct).toBeLessThan(zoomed);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await expect.poll(pct).toBe(start);

    // Select a concept: details panel with its path and branches.
    const cells = map.getByRole('button', { name: 'Cells, 2 branches' });
    await cells.click();
    await expect(cells).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Biology', { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Membrane' })).toBeVisible();
    await page.getByRole('button', { name: 'Fold branch' }).click();
    await expect(map.getByRole('button', { name: 'Cells, 2 branches, folded' })).toBeVisible();
    await expect(map.getByRole('button', { name: 'Membrane' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Expand branch' }).click();
    await expect(map.getByRole('button', { name: 'Membrane' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'study-mindmap', info.project.name);

    // Keyboard: Enter selects a focused concept; Space folds it.
    await map.getByRole('button', { name: 'Photosynthesis, 1 branch' }).focus();
    await page.keyboard.press('Enter');
    await expect(map.getByRole('button', { name: 'Photosynthesis, 1 branch' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('Space');
    await expect(
      map.getByRole('button', { name: 'Photosynthesis, 1 branch, folded' }),
    ).toBeVisible();

    // "Edit in outline" opens the outline editor at that concept.
    await page.getByRole('button', { name: 'Edit in outline' }).click();
    await expect(page.locator('#edit-node-m2')).toBeFocused();
    errors.check();
  });

  test('focus timer: start, pause, resume, reset and completion', async ({ page }) => {
    const errors = watchErrors(page);
    await page.clock.install({ time: new Date('2026-12-20T10:00:00Z') });
    await seed(page, journeyData());
    await page.goto('/study');
    await openFold(page);
    const clock = page.getByTestId('timer-clock');
    await expect(clock).toHaveText('25:00');
    const reset = page.getByRole('button', { name: 'Reset', exact: true });
    await expect(reset).toBeDisabled();

    await page.getByRole('button', { name: 'Start' }).click();
    await page.clock.runFor(5_000);
    await expect(clock).toHaveText('24:55');
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.clock.runFor(30_000);
    await expect(clock).toHaveText('24:55'); // paused: no time passes
    await page.getByRole('button', { name: 'Resume' }).click();
    await page.clock.runFor(10_000);
    await expect(clock).toHaveText('24:45');
    await reset.click();
    await expect(clock).toHaveText('25:00');
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
    await expect(reset).toBeDisabled();

    // Break lengths.
    await page.getByRole('button', { name: /Short break/ }).click();
    await expect(clock).toHaveText('05:00');
    await page.getByRole('button', { name: /^Focus\s+25m/ }).click();
    await expect(clock).toHaveText('25:00');

    // A full focus session completes and is recorded in the hub.
    await page.getByRole('button', { name: 'Start' }).click();
    await page.clock.runFor(25 * 60_000 + 1_000);
    await expect(page.getByText('Focus session complete. Time for a break.')).toBeVisible();
    await expect(clock).toHaveText('00:00');
    await openFold(page, 'Activity');
    const activity = page.getByRole('region', { name: 'Activity' });
    await expect(stat(activity, 'Focus sessions')).toHaveText('1');
    await expect(stat(activity, 'Focus minutes')).toHaveText('25');
    await expect(page.getByRole('button', { name: 'Start short break' })).toBeVisible();
    errors.check();
  });

  test('math in choices renders in the quiz and fits the Review editor at 375px', async ({
    page,
  }, info) => {
    const errors = watchErrors(page);
    const nd = '$2^{\\text{nd}}$';
    const choices = [
      `${nd} right intercostal space`,
      `${nd} left intercostal space`,
      '$3^{\\text{rd}}$ left intercostal space',
      '$5^{\\text{th}}$ intercostal space at midclavicular line',
    ];
    await page.setViewportSize({ width: 375, height: 812 });
    await uploadAndProcess(page, {
      ...journeyData(),
      quiz: [
        {
          id: 'q1',
          question: 'Where is the Aortic heart sound auscultated?',
          choices,
          answerIndex: 0,
          explanation: `The aortic valve is heard best at the ${nd} right intercostal space.`,
        },
      ],
    });

    // Review → Quiz: choices with math show the rendered text ("2ⁿᵈ"), never the source,
    // until one is tapped. Nothing scrolls sideways.
    await page.getByRole('tab', { name: /Quiz/ }).click();
    await page.getByRole('button', { name: /^Edit Question 1/ }).click();
    const list = page.locator('#edit-question-q1-choice-0').locator('xpath=ancestor::ul[1]');
    const shown = list.getByTestId('math-field-view');
    await expect(shown).toHaveCount(4);
    await expect(shown.first().locator('math')).toBeVisible();
    // What is on screen (the source inputs are visually hidden until tapped).
    const onScreen = () => list.evaluate((el) => (el as HTMLElement).innerText);
    expect(await onScreen()).not.toMatch(/\$|\\text|preview/i);
    await expect(list.locator('textarea:not(.sr-only)')).toHaveCount(0);
    await expect(page.getByText(/Math is written as code here/)).toHaveCount(0);
    const [viewBox, listBox] = [await shown.first().boundingBox(), await list.boundingBox()];
    // The rendered text takes (nearly) the whole row: only the radio sits next to it.
    expect(viewBox!.width).toBeGreaterThan(listBox!.width - 48);
    await expect(page.getByRole('button', { name: 'Move choice 1 down' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // The footer status has a line of its own instead of a one-word column.
    const status = page.getByTestId('save-status');
    await expect(status).toHaveText('Changes are saved in this browser as you type.');
    const statusBox = await status.boundingBox();
    expect(statusBox!.width).toBeGreaterThanOrEqual(200);
    expect(statusBox!.height).toBeLessThan(48); // one or two lines, not four
    await shot(page, 'math-quiz-editor', info.project.name);

    // Tapping a choice opens the source editor (same field, found by its label) with a preview.
    await shown.first().click();
    const field = page.getByLabel('Question 1 choice 1');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(choices[0]!);
    await expect(page.locator('#edit-question-q1-choice-0-math math')).toBeVisible();
    await expect(
      page.getByText(/Math is written as code here; it shows as 2ⁿᵈ elsewhere/),
    ).toBeVisible();
    const fieldBox = await field.boundingBox();
    expect(fieldBox!.width).toBeGreaterThan(listBox!.width - 48);
    // Wrapped, not cut off: the box is as wide as its text.
    expect(
      await field.evaluate((el) => (el as HTMLTextAreaElement).scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expect(shown).toHaveCount(3);
    await expectNoHorizontalOverflow(page);
    await shot(page, 'math-quiz-editor-editing', info.project.name);
    await field.press('Escape');
    await expect(shown).toHaveCount(4);
    await expect(field).toBeFocused();
    // Keyboard: Tab into a math field opens it with the caret at the end of the source.
    await page.getByLabel('Choice 2 is correct').focus();
    await page.keyboard.press('Tab');
    const second = page.getByLabel('Question 1 choice 2');
    await expect(second).toBeFocused();
    await expect(shown).toHaveCount(3);
    expect(
      await second.evaluate((el) => {
        const t = el as HTMLTextAreaElement;
        return [t.selectionStart, t.selectionEnd, t.value.length];
      }),
    ).toEqual([choices[1]!.length, choices[1]!.length, choices[1]!.length]);
    await page.keyboard.press('Escape');
    expect(await onScreen()).not.toContain('$');

    // Study → Quiz: rendered math, never the LaTeX source.
    await page.goto('/study/quiz');
    const group = page.getByRole('radiogroup');
    await expect(group.locator('math')).toHaveCount(4);
    await expect(group).not.toContainText('$');
    await expect(group).not.toContainText('\\text');
    await expect(page.getByRole('radio', { name: /right intercostal space/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'math-quiz-session', info.project.name);
    await page.getByRole('radio', { name: /^2\s*nd\s+left intercostal space/ }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    const feedback = page.getByTestId('quiz-feedback');
    await expect(feedback.locator('math')).toHaveCount(1);
    await expect(feedback).not.toContainText('$');
    await expect(group).not.toContainText('\\text');
    await page.getByRole('button', { name: 'See results' }).click();
    const review = page.getByRole('region', { name: 'To go over' });
    await expect(review.locator('dd math')).toHaveCount(2);
    await expect(review).not.toContainText('$');
    await expectNoHorizontalOverflow(page);
    errors.check();
  });

  test('study pages have no horizontal scroll', async ({ page }) => {
    await seed(page, journeyData());
    for (const url of ['/study', '/study/flashcards?mode=all', '/study/quiz', '/review']) {
      await page.goto(url);
      await expect(
        page.getByRole('heading', { level: 1 }).or(page.getByLabel('Document title')).first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    // With the answer shown and with quiz feedback (the widest states).
    await page.goto('/study/flashcards?mode=all');
    await page.getByRole('button', { name: 'Flip' }).click();
    await expectNoHorizontalOverflow(page);
    await page.goto('/study/quiz');
    await page.getByRole('radio', { name: 'Nucleus' }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expectNoHorizontalOverflow(page);
  });
});
