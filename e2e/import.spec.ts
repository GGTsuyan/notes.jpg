/**
 * Phase 8: reopen a notes.jpg without AI, add a page (only the new page goes to /api/process),
 * export again under a new name, and check the new file holds the old AND the new content.
 *
 * There is no GEMINI_API_KEY here, so /api/process is mocked at the network layer with
 * page.route (test only) and answers with schema-valid StudyData for the one new page. The
 * import itself hits the real server (/api/import through the Vite proxy).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page, type Request } from '@playwright/test';
import { readZip } from '../server/test/zip-reader';
import { HTML_FIXTURES_DIR, PNG_FIXTURE, SCREENSHOTS_DIR, SERVER_DIR } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';
const T0 = '2026-12-15T08:00:00.000Z';

function seedDraft() {
  return {
    schemaVersion: 1,
    title: 'Biology Notes',
    subject: 'Biology',
    language: ['en'],
    createdAt: T0,
    updatedAt: T0,
    pages: [
      {
        id: 'p1',
        sourceName: 'cells-1.jpg',
        extractedText: 'The cell is the basic unit of life.',
        confidence: 'high',
        unclearSegments: [],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cell structure',
        summary: 'Cells have a membrane, cytoplasm and genetic material.',
        keyPoints: ['Membrane controls entry'],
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

/** Schema-valid answer of /api/process for ONE new page (ids restart at p1/t1… like the server's). */
function newPageData() {
  const now = '2026-12-16T09:00:00.000Z';
  return {
    schemaVersion: 1,
    title: 'Genetics',
    language: ['en', 'fil'],
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        sourceName: 'notes-page.png',
        extractedText: 'DNA is made of nucleotides. Ang gene ay bahagi ng DNA.',
        confidence: 'high',
        unclearSegments: [],
      },
    ],
    topics: [
      { id: 't1', title: 'Genetics', summary: 'DNA and genes.', keyPoints: ['DNA has 4 bases'] },
    ],
    definitions: [{ id: 'd1', term: 'Gene', definition: 'A unit of heredity.', topicId: 't1' }],
    flashcards: [
      { id: 'f1', front: 'What is DNA made of?', back: 'Nucleotides', topicId: 't1' },
      { id: 'f2', front: 'where is DNA stored?', back: 'duplicate of an existing card' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'How many bases does DNA have?',
        choices: ['2', '4', '8'],
        answerIndex: 1,
        explanation: 'A, T, G and C.',
        topicId: 't1',
      },
    ],
    mindMap: { id: 'm1', label: 'Genetics', children: [{ id: 'm2', label: 'DNA', children: [] }] },
    warnings: [],
  };
}

function verify(file: string): { ok: boolean; html: { title: string } } {
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const out = execFileSync(
    process.execPath,
    [tsxCli, '--conditions=source', 'scripts/verify-notes-jpg.ts', file],
    { cwd: SERVER_DIR, encoding: 'utf8' },
  );
  return JSON.parse(out);
}

async function download(page: Page, dir: string, expectedName: string): Promise<string> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toBe(expectedName);
  const file = path.join(dir, expectedName);
  await dl.saveAs(file);
  expect(await dl.failure()).toBeNull();
  return file;
}

function apiCalls(page: Page) {
  const calls: Request[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) calls.push(r);
  });
  return {
    to: (p: string) => calls.filter((r) => new URL(r.url()).pathname === p),
    reset: () => (calls.length = 0),
  };
}

test('export notes.jpg → reopen (no AI) → add a page → export biology-notes-v2.jpg with old + new content', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const shot = (name: string) =>
    page.screenshot({ path: `${SCREENSHOTS_DIR}${info.project.name}-${name}.png`, fullPage: true });
  const seeded = seedDraft();
  await page.addInitScript(
    ({ key, draft }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(draft));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, draft: seeded },
  );
  const api = apiCalls(page);
  const dir = mkdtempSync(path.join(tmpdir(), 'njpg-imp-'));

  // 1. Export the original notes.jpg.
  await page.goto('/export');
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes.jpg');
  const original = await download(page, dir, 'biology-notes.jpg');
  expect(verify(original).ok).toBe(true);

  // 2. Start from an empty browser state and open it from the home page.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Continue editing/ })).toHaveCount(0);
  await shot('import-home');
  api.reset();
  await page.getByLabel('Open a notes.jpg file').setInputFiles(original);
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('review-notice')).toContainText(
    'Opened biology-notes.jpg. Nothing was sent out to be read.',
  );
  await expect(page.getByText(/opened from biology-notes\.jpg/)).toBeVisible();
  await expect(page.getByLabel('Document title')).toHaveValue('Biology Notes');
  expect(api.to('/api/import')).toHaveLength(1);
  expect(api.to('/api/process')).toHaveLength(0);
  // The editor holds exactly the exported data.
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).not.toBeNull();
  const restored = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY))!);
  expect(restored).toEqual(seeded);
  await shot('import-opened');

  // 3. Add one page. /api/process is mocked (no key here) and must receive ONLY the new file.
  let processCalls = 0;
  let processBody = '';
  await page.route('**/api/process', async (route) => {
    processCalls += 1;
    processBody = route.request().postDataBuffer()?.toString('latin1') ?? '';
    await route.fulfill({ status: 200, json: { data: newPageData() } });
  });
  await page.getByRole('link', { name: 'Add pages' }).click();
  await expect(page.getByRole('heading', { name: 'Add pages' })).toBeVisible();
  await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
  await expect(page.getByText('notes-page.png')).toBeVisible();
  await shot('import-add-pages');
  await page.getByRole('button', { name: 'Read 1 new file' }).click();
  await expect(page).toHaveURL(/\/review$/);
  const notice = page.getByTestId('review-notice');
  await expect(notice).toContainText(
    'Added 1 page, 1 topic, 1 definition, 1 flashcard, 1 quiz question and 1 mind map item.',
  );
  await expect(notice).toContainText('Skipped 1 flashcard you already had.');
  await expect(page.getByText(/2 pages/)).toBeVisible();
  expect(processCalls).toBe(1);
  expect(processBody.match(/name="files"/g)).toHaveLength(1);
  expect(processBody).toContain('filename="notes-page.png"');
  expect(processBody).not.toContain('biology-notes');
  await shot('import-merged');

  // Old part intact, new part appended with fresh ids (the draft is saved after a short debounce).
  const readDraft = async () =>
    JSON.parse((await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)) ?? 'null');
  await expect.poll(async () => (await readDraft())?.pages?.length).toBe(2);
  const merged = await readDraft();
  expect(merged.pages.slice(0, 1)).toEqual(seeded.pages);
  expect(merged.flashcards.slice(0, 2)).toEqual(seeded.flashcards);
  expect(merged.topics.slice(0, 1)).toEqual(seeded.topics);
  expect(merged.pages.map((p: { id: string }) => p.id)).toEqual(['p1', 'p2']);
  expect(merged.createdAt).toBe(T0);

  // 4. Export again: a new name, never the original's.
  await page.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes-v2.jpg');
  await expect(page.getByText(/Opened from biology-notes\.jpg/)).toBeVisible();
  const v2 = await download(page, dir, 'biology-notes-v2.jpg');
  await shot('import-export-v2');
  const report = verify(v2);
  expect(report.ok).toBe(true);
  expect(report.html.title).toBe('Biology Notes');

  const zip = readZip(readFileSync(v2));
  const json = JSON.parse(
    zip.entries.find((e) => e.name === 'study-data.json')!.data.toString('utf8'),
  );
  expect(json.topics.map((t: { title: string }) => t.title)).toEqual([
    'Cell structure',
    'Genetics',
  ]);
  expect(json.flashcards.map((f: { front: string }) => f.front)).toEqual([
    'Powerhouse of the cell?',
    'Where is DNA stored?',
    'What is DNA made of?',
  ]);
  expect(json.quiz).toHaveLength(2);
  expect(json.pages.map((p: { sourceName: string }) => p.sourceName)).toEqual([
    'cells-1.jpg',
    'notes-page.png',
  ]);
  // The newly read page travels inside the package as an original, unchanged.
  const png = zip.entries.find((e) => e.name === 'originals/page-1.png');
  expect(png?.data.equals(readFileSync(PNG_FIXTURE))).toBe(true);
  // The guide inside still shows both parts.
  const guide = zip.entries.find((e) => e.name === 'study-guide.html')!.data.toString('utf8');
  expect(guide).toContain('What is DNA made of?');
  expect(guide).toContain('Powerhouse of the cell?');

  // 5. The v2 file renamed .zip, dropped on the normal upload area, is opened — not processed.
  const renamed = path.join(dir, 'biology-notes-v2.zip');
  copyFileSync(v2, renamed);
  await page.goto('/');
  api.reset();
  processCalls = 0;
  await page.getByLabel('Upload notes').setInputFiles(renamed);
  // A draft exists (the v2 notes), so the file is read first (one /api/import, no AI) and
  // previewed inline; nothing is replaced until "Replace current notes".
  const replace = page.getByTestId('replace-draft');
  await expect(replace).toContainText('replaces the notes you’re editing');
  await expect(replace).toContainText('1 original page');
  expect(api.to('/api/import')).toHaveLength(1);
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('button', { name: 'Replace current notes' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('review-notice')).toContainText('1 original page was restored');
  expect(api.to('/api/import')).toHaveLength(1);
  expect(processCalls).toBe(0);
  await page.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes-v3.jpg');
});

test('opens a standalone .html guide and a renamed notes.jpg; a normal photo is refused honestly', async ({
  page,
}) => {
  const api = apiCalls(page);
  await page.goto('/');
  await page
    .getByLabel('Open a notes.jpg file')
    .setInputFiles(path.join(HTML_FIXTURES_DIR, 'study.html'));
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByText(/opened from study\.html/)).toBeVisible();

  await page.goto('/');
  // study-jpg.html is a real notes.jpg renamed to .html.
  await page
    .getByLabel('Open a notes.jpg file')
    .setInputFiles(path.join(HTML_FIXTURES_DIR, 'study-jpg.html'));
  await page.getByRole('button', { name: 'Replace current notes' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByText(/opened from study-jpg\.html/)).toBeVisible();

  await page.goto('/');
  // The file is read before anything is offered, so a normal photo is refused straight away.
  await page.getByLabel('Open a notes.jpg file').setInputFiles(PNG_FIXTURE);
  await expect(page.getByRole('alert')).toContainText('This file isn’t a notes.jpg export.');
  await expect(page.getByTestId('replace-draft')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  // The refused file didn't replace anything: the opened guide is still there to continue.
  await expect(page.getByRole('link', { name: /Continue editing/ })).toBeVisible();
  expect(api.to('/api/process')).toHaveLength(0);
  expect(api.to('/api/import')).toHaveLength(3);
});
