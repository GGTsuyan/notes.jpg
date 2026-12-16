/**
 * App flow for the Phase 6 formats: a reviewed draft → /export → PDF / DOCX / ZIP → the
 * browser downloads each file → the downloaded BYTES are checked (magic numbers + parsed).
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readZip } from '../server/test/zip-reader';
import { PNG_FIXTURE, SCREENSHOTS_DIR } from './paths';

GlobalWorkerOptions.workerSrc = new URL(
  '../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url,
).href;

const DRAFT_KEY = 'notesjpg:draft:v1';
const FILIPINO = 'Ang Niño ay nasa Parañaque';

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
        extractedText: `The cell is the basic unit of life.\n${FILIPINO}.`,
        confidence: 'high',
        unclearSegments: [],
      },
    ],
    topics: [
      {
        id: 't1',
        title: 'Cell structure',
        summary: `Cells have a membrane. ${FILIPINO}.`,
        keyPoints: ['Membrane controls entry', 'Nucleus holds DNA'],
      },
    ],
    definitions: [{ id: 'd1', term: 'Señorita cell', definition: 'Energy currency, sort of.' }],
    flashcards: [
      { id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion', topicId: 't1' },
      { id: 'f2', front: '=1+1, "quoted"', back: 'In the nucleus' },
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

async function seed(page: Page) {
  await page.addInitScript(
    ({ key, draft }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      localStorage.setItem(key, JSON.stringify(draft));
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: DRAFT_KEY, draft: seedDraft() },
  );
}

/** Generate the selected format and return the downloaded bytes (saved to a short temp path). */
async function generate(page: Page, radio: RegExp, filename: string): Promise<Buffer> {
  await page.getByRole('radio', { name: radio }).check();
  await expect(page.getByTestId('filename-preview')).toHaveText(filename);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(filename);
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'njf-')), filename);
  await download.saveAs(file);
  expect(await download.failure()).toBeNull();
  await expect(
    page.getByText(new RegExp(`Downloaded ${filename.replace('.', '\\.')}`)),
  ).toBeVisible();
  return readFileSync(file);
}

async function pdfText(buf: Buffer): Promise<{ pages: number; text: string }> {
  const task = getDocument({ data: new Uint8Array(buf) });
  const doc = await task.promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items)
      if ('str' in item) text += `${item.str}${item.hasEOL ? '\n' : ''}`;
  }
  const pages = doc.numPages;
  await task.destroy();
  return { pages, text: text.replace(/\s+/g, ' ') };
}

test('downloads PDF, DOCX and ZIP through the export page', async ({ page }, info) => {
  await seed(page);
  await page.goto('/export');
  await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();

  // PDF
  const pdf = await generate(page, /Printable reviewer/, 'biology-notes.pdf');
  expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(pdf.toString('latin1')).not.toContain('/ObjStm');
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
  const { pages, text } = await pdfText(pdf);
  expect(pages).toBeGreaterThan(0);
  expect(text).toContain('Biology Notes');
  expect(text).toContain('Señorita cell');
  expect(text).toContain(FILIPINO);

  // DOCX
  const docx = await generate(page, /Word document/, 'biology-notes.docx');
  expect(docx.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const docxFiles = new Map(readZip(docx).entries.map((e) => [e.name, e.data.toString('utf8')]));
  expect(docxFiles.get('[Content_Types].xml')).toContain('wordprocessingml');
  expect(docxFiles.get('word/document.xml')).toContain(FILIPINO);

  // ZIP (no originals after a reload)
  const zip = await generate(page, /Complete package/, 'biology-notes.zip');
  expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const entries = readZip(zip).entries;
  expect(entries.map((e) => e.name)).toEqual([
    'study-guide.html',
    'reviewer.pdf',
    'notes.docx',
    'study-data.json',
    'flashcards.csv',
    'quiz.csv',
    'README.txt',
  ]);
  const get = (n: string) => entries.find((e) => e.name === n)!.data;
  expect(JSON.parse(get('study-data.json').toString('utf8')).title).toBe('Biology Notes');
  const csv = get('flashcards.csv').toString('utf8');
  expect(csv.startsWith('\uFEFFfront,back,topic\r\n')).toBe(true);
  expect(csv).toContain(`"'=1+1, ""quoted""",In the nucleus,`);
  expect(get('study-guide.html').toString('utf8')).toContain('notesjpg-data');
  expect((await PDFDocument.load(get('reviewer.pdf'))).getPageCount()).toBeGreaterThan(0);

  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-export-formats-done.png`,
    fullPage: true,
  });
});

test('the package includes the uploaded originals while they are in memory', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
  await expect(page).toHaveURL(/\/preview$/);
  // Client-side navigation keeps the File objects (a reload would drop them, D23).
  await page.evaluate(() => {
    window.history.pushState({}, '', '/export');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { name: 'Choose a format' })).toBeVisible();
  await expect(page.getByText(/uploaded photos aren’t included/)).toHaveCount(0);
  const zip = await generate(page, /Complete package/, 'biology-notes.zip');
  await expect(page.getByText(/with your 1 original file\./)).toBeVisible();
  const original = readZip(zip).entries.find((e) => e.name === 'originals/page-1.png');
  expect(original?.data.equals(readFileSync(PNG_FIXTURE))).toBe(true);
});
