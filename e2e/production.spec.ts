/**
 * Phase 9 — the PRODUCTION build served by Express (client/dist + API, real CSP/helmet headers,
 * worker-thread builds), in every browser project:
 *
 * 1. Security headers + zero CSP violations through the whole app (pdf.js worker included).
 * 2. The core workflow end to end: upload real files → process → review/edit → export notes.jpg
 *    → verify all 4 layers (+ open it renamed .html in THIS browser, offline) → reopen → add a
 *    page → export v2 → verify. There is no GEMINI_API_KEY, so ONLY /api/process is mocked, at
 *    the network layer (page.route); every other request hits the real server.
 * 3. Error states: offline, 413, 415, 429, 503 busy, 5xx — on process, export and import.
 * 4. Responsive screenshots of every screen at 375 / 768 / 1280 (chromium desktop project).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '../server/test/zip-reader';
import { HTML_FIXTURES_DIR, PDF_FIXTURE, PNG_FIXTURE, SCREENSHOTS_DIR, SERVER_DIR } from './paths';

const DRAFT_KEY = 'notesjpg:draft:v1';

function verify(file: string): {
  ok: boolean;
  error?: string;
  jpeg: { width: number; height: number };
  html: { title: string };
  pdf: { objects: number; xrefInComment: boolean };
  zip: { entries: { name: string }[] };
} {
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const out = execFileSync(
    process.execPath,
    [tsxCli, '--conditions=source', 'scripts/verify-notes-jpg.ts', file],
    { cwd: SERVER_DIR, encoding: 'utf8' },
  );
  return JSON.parse(out);
}

/** What a real /api/process returns for PNG (1 page) + PDF (2 pages), schema-valid. */
function processAnswer(sources: string[]) {
  const now = '2026-12-16T09:00:00.000Z';
  return {
    schemaVersion: 1,
    title: 'Cells and Energy',
    subject: 'Biology',
    language: ['en', 'fil'],
    createdAt: now,
    updatedAt: now,
    pages: sources.map((sourceName, i) => ({
      id: `p${i + 1}`,
      sourceName,
      extractedText: `Page ${i + 1}: the cell is the basic unit of life. Ang mitochondria ay gumagawa ng ATP.`,
      confidence: i === 2 ? 'medium' : 'high',
      unclearSegments: [],
    })),
    topics: [
      {
        id: 't1',
        title: 'Cell structure',
        summary: 'Cells have a membrane, cytoplasm and DNA.',
        keyPoints: ['Membrane → controls entry', 'Nucleus holds DNA'],
      },
      {
        id: 't2',
        title: 'Energy --> ATP',
        summary: 'Photosynthesis and respiration.',
        keyPoints: ['6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂'],
      },
    ],
    definitions: [{ id: 'd1', term: 'ATP', definition: 'Energy currency.', topicId: 't2' }],
    flashcards: [
      { id: 'f1', front: 'Powerhouse of the cell?', back: 'Mitochondrion', topicId: 't1' },
      { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus', topicId: 't1' },
    ],
    quiz: [
      {
        id: 'q1',
        question: 'Which organelle makes ATP?',
        choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
        answerIndex: 1,
        explanation: 'Respiration happens in mitochondria.',
        topicId: 't2',
      },
    ],
    mindMap: {
      id: 'm',
      label: 'Biology',
      children: [
        { id: 'm1', label: 'Cells', children: [] },
        { id: 'm2', label: 'Energy', children: [] },
      ],
    },
    warnings: [{ code: 'unclear_text', message: 'Page 3 was a bit blurry.', pageId: 'p3' }],
  };
}

/** Records every CSP violation the page reports (DOM event, all browsers). */
async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const consoleCsp: string[] = [];
  page.on('console', (m) => {
    if (/Content[- ]Security[- ]Policy|CSP/i.test(m.text())) consoleCsp.push(m.text());
  });
  return async () => {
    const dom = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
    return [...dom, ...consoleCsp];
  };
}

async function generate(page: Page, dir: string, expected: string): Promise<string> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Generate' }).click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toBe(expected);
  const file = path.join(dir, expected);
  await dl.saveAs(file);
  expect(await dl.failure()).toBeNull();
  return file;
}

test('production server: security headers on every response, no CSP violation anywhere', async ({
  page,
  request,
}) => {
  const violations = await watchCsp(page);
  const res = await page.goto('/');
  const h = res!.headers();
  expect(h['content-security-policy']).toContain("script-src 'self'");
  expect(h['content-security-policy']).not.toMatch(/unsafe-inline|unsafe-eval/);
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['permissions-policy']).toContain('camera=()');
  expect(h['cache-control']).toBe('no-cache');
  const script = await page.locator('script[src^="/assets/"]').first().getAttribute('src');
  const asset = await request.get(script!);
  expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  // Client-side routes are served by the SPA fallback; unknown files and APIs are 404s.
  expect((await request.get('/review')).status()).toBe(200);
  expect((await request.get('/assets/nope-123.js')).status()).toBe(404);
  expect((await request.get('/api/nope')).status()).toBe(404);

  // Thumbnails: a PNG object URL (img-src blob:) and a PDF rendered by the pdf.js worker.
  await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
  await expect(page).toHaveURL(/\/preview$/);
  const pdfThumb = page.getByRole('img', { name: 'Preview of notes-2-pages.pdf' });
  await expect(pdfThumb).toBeVisible({ timeout: 20_000 });
  expect(await pdfThumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText('PDF · 2 pages')).toBeVisible();
  // Fonts (bundled Inter) actually load under font-src 'self'.
  expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);
  expect(await violations()).toEqual([]);
});

test('core workflow on the production build: upload → process → edit → notes.jpg → reopen → add page → v2', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180_000);
  const violations = await watchCsp(page);
  const dir = mkdtempSync(path.join(tmpdir(), 'njpg-core-'));
  const processBodies: string[] = [];
  let answer = processAnswer(['notes-page.png', 'notes-2-pages.pdf', 'notes-2-pages.pdf']);
  // The ONLY mock: no Gemini key exists here. The request still carries the real files.
  await page.route('**/api/process', async (route) => {
    processBodies.push(route.request().postDataBuffer()?.toString('latin1') ?? '');
    await route.fulfill({ status: 200, json: { data: answer } });
  });

  // 1. Upload real files.
  await page.goto('/');
  await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
  await expect(page).toHaveURL(/\/preview$/);
  await expect(page.getByText('2 files · 3 pages')).toBeVisible({ timeout: 20_000 });

  // 2. Process.
  await page.getByRole('button', { name: 'Process notes' }).click();
  await expect(page).toHaveURL(/\/review$/);
  expect(processBodies).toHaveLength(1);
  expect(processBodies[0]!.match(/name="files"/g)).toHaveLength(2);
  expect(processBodies[0]).toContain('filename="notes-2-pages.pdf"'); // the real files went up

  // 3. Review & edit (title + a flashcard).
  await page.getByLabel('Document title').fill('Biology Notes');
  await page.getByRole('tab', { name: /Flashcards/ }).click();
  await page.getByRole('button', { name: /^Edit Flashcard 1/ }).click();
  await page
    .getByRole('listitem', { name: 'Flashcard 1' })
    .getByLabel('Front')
    .fill('What is the powerhouse of the cell?');
  await expect
    .poll(async () =>
      JSON.parse((await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)) ?? '{}'),
    )
    .toMatchObject({ title: 'Biology Notes' });

  // 4. Export notes.jpg (with the uploaded originals).
  await page.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes.jpg');
  const jpg = await generate(page, dir, 'biology-notes.jpg');

  // 5. All four layers.
  const report = verify(jpg);
  expect(report.ok, report.error).toBe(true);
  expect(report.jpeg).toMatchObject({ width: 1200, height: 1500 });
  expect(report.html.title).toBe('Biology Notes');
  expect(report.pdf.objects).toBeGreaterThan(10);
  const zip = readZip(readFileSync(jpg));
  const names = zip.entries.map((e) => e.name);
  expect(names).toContain('originals/page-1.png');
  expect(names).toContain('originals/page-2.pdf');
  expect(zip.entries.find((e) => e.name === 'originals/page-1.png')!.data).toEqual(
    readFileSync(PNG_FIXTURE),
  );
  const json = JSON.parse(
    zip.entries.find((e) => e.name === 'study-data.json')!.data.toString('utf8'),
  );
  expect(json.flashcards[0].front).toBe('What is the powerhouse of the cell?');

  // The same bytes renamed .html work offline in THIS browser (quirks mode + runtime CSP).
  const html = path.join(dir, 'biology-notes.html');
  copyFileSync(jpg, html);
  const context = await browser.newContext({ offline: true });
  try {
    const errors: string[] = [];
    const guide = await context.newPage();
    guide.on('pageerror', (e) => errors.push(e.message));
    await guide.goto(pathToFileURL(html).href);
    await expect(guide.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
    expect(await guide.evaluate(() => document.compatMode)).toBe('BackCompat');
    await expect(guide.getByRole('heading', { level: 1 })).toHaveText('Biology Notes');
    await guide.getByRole('tab', { name: /Flashcards/ }).click();
    await expect(guide.getByText('What is the powerhouse of the cell?').first()).toBeVisible();
    // The runtime-installed CSP is in place (no network at all for the study guide).
    expect(
      await guide.evaluate(
        () =>
          document
            .querySelector('meta[http-equiv="Content-Security-Policy"]')
            ?.getAttribute('content') ?? '',
      ),
    ).toContain("default-src 'none'");
    expect(await guide.evaluate(() => document.body.innerText)).not.toContain('%PDF');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }

  // 6. Reopen it from the home page (a draft exists → inline confirm), no AI involved.
  await page.goto('/');
  await page.getByLabel('Open a notes.jpg file').setInputFiles(jpg);
  // The file is read first (no AI) and previewed; nothing is replaced until "Replace".
  await expect(page.getByTestId('replace-draft')).toContainText('2 original pages');
  await page.getByRole('button', { name: 'Replace current notes' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('review-notice')).toContainText('Nothing was sent out to be read.');
  await expect(page.getByTestId('review-notice')).toContainText('2 original pages were restored');
  expect(processBodies).toHaveLength(1);

  // 7. Add a page: only the new file goes to /api/process.
  answer = {
    ...processAnswer(['notes-page.png']),
    title: 'Genetics',
    topics: [{ id: 't1', title: 'Genetics', summary: 'DNA and genes.', keyPoints: ['4 bases'] }],
    flashcards: [{ id: 'f1', front: 'What is DNA made of?', back: 'Nucleotides', topicId: 't1' }],
    definitions: [],
    quiz: [],
    warnings: [],
  };
  await page.getByRole('link', { name: 'Add pages' }).click();
  // A NEW page: the fixture itself is already in these notes (restored as page-1.png), and the
  // content check skips a page added again under another name. Bytes after IEND make it differ.
  await page.getByLabel('Upload notes').setInputFiles({
    name: 'notes-page.png',
    mimeType: 'image/png',
    buffer: Buffer.concat([readFileSync(PNG_FIXTURE), Buffer.from('new page')]),
  });
  await page.getByRole('button', { name: 'Read 1 new file' }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('review-notice')).toContainText('Added 1 page');
  expect(processBodies).toHaveLength(2);
  expect(processBodies[1]!.match(/name="files"/g)).toHaveLength(1);

  // 8. Export v2 and verify it holds old + new content.
  await page.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page.getByTestId('filename-preview')).toHaveText('biology-notes-v2.jpg');
  const v2 = await generate(page, dir, 'biology-notes-v2.jpg');
  const report2 = verify(v2);
  expect(report2.ok, report2.error).toBe(true);
  const json2 = JSON.parse(
    readZip(readFileSync(v2))
      .entries.find((e) => e.name === 'study-data.json')!
      .data.toString('utf8'),
  );
  expect(json2.flashcards.map((f: { front: string }) => f.front)).toEqual([
    'What is the powerhouse of the cell?',
    'Where is DNA stored?',
    'What is DNA made of?',
  ]);
  expect(json2.pages).toHaveLength(4);
  expect(await violations()).toEqual([]);
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-core-v2-done.png`,
    fullPage: true,
  });
});

/** From the preview, or from an error panel (non-retryable errors only offer "Back to pages"). */
async function processAgain(page: Page) {
  const back = page.getByRole('button', { name: 'Back to pages' });
  if (await back.isVisible()) await back.click();
  await page.getByRole('button', { name: 'Process notes' }).click();
}

test.describe('error states', () => {
  const draft = () => processAnswer(['a.png']);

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

  const error = (status: number, code: string, message = 'The server says no.') => ({
    status,
    json: { error: { code, message } },
    headers: (status === 429 || status === 503 ? { 'Retry-After': '10' } : {}) as Record<
      string,
      string
    >,
  });

  test('processing: 413, 415, 429, 503 busy, 500 and offline each show a clear message', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
    await expect(page).toHaveURL(/\/preview$/);
    const cases: [number, string, RegExp][] = [
      [413, 'PAYLOAD_TOO_LARGE', /too large/],
      [415, 'UNSUPPORTED_MEDIA_TYPE', /Only JPG, PNG and PDF/],
      [429, 'RATE_LIMITED', /Too many requests/],
      [503, 'SERVER_BUSY', /busy with other requests/],
      [500, 'INTERNAL_ERROR', /Something went wrong/],
    ];
    for (const [status, code, message] of cases) {
      await page.route('**/api/process', (r) => r.fulfill(error(status, code)));
      await processAgain(page);
      await expect(page.getByRole('alert')).toContainText(message);
      await page.unroute('**/api/process');
    }
    await context.setOffline(true);
    await processAgain(page);
    await expect(page.getByRole('alert')).toContainText(/offline|Couldn’t reach the server/);
    await context.setOffline(false);
  });

  test('a sleeping server: says it is waking, retries, then reads the notes', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Upload notes').setInputFiles(PNG_FIXTURE);
    await expect(page).toHaveURL(/\/preview$/);
    let calls = 0;
    await page.route('**/api/process', (route) => {
      calls += 1;
      // The host answers with its own HTML page while the app starts, then the real answer.
      if (calls <= 2) {
        return route.fulfill({
          status: 503,
          contentType: 'text/html',
          body: '<html>waking</html>',
        });
      }
      return route.fulfill({ status: 200, json: { data: draft() } });
    });
    await page.getByRole('button', { name: 'Process notes' }).click();
    await expect(page.getByTestId('waking-note')).toBeVisible();
    await expect(page).toHaveURL(/\/review$/, { timeout: 30_000 });
    expect(calls).toBe(3);
  });

  test('export: 413, 429, 503 timeout, 500 and offline', async ({ page, context }) => {
    await seed(page);
    await page.goto('/export');
    const cases: [number, string, RegExp][] = [
      [413, 'PAYLOAD_TOO_LARGE', /too large to export/],
      [429, 'RATE_LIMITED', /Too many requests/],
      [503, 'EXPORT_TIMEOUT', /took too long/],
      [500, 'INTERNAL_ERROR', /couldn’t be made this time/],
    ];
    for (const [status, code, message] of cases) {
      await page.route('**/api/export/jpg', (r) => r.fulfill(error(status, code)));
      await page.getByRole('button', { name: 'Generate' }).click();
      await expect(page.getByRole('alert')).toContainText(message);
      await page.unroute('**/api/export/jpg');
    }
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Generate' }).click();
    await expect(page.getByRole('alert')).toContainText(/offline|Couldn’t reach the server/);
    await context.setOffline(false);
  });

  test('opening a file: 413 from the real server limit message, 429, 503 and offline', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    const cases: [number, string, RegExp][] = [
      [413, 'PAYLOAD_TOO_LARGE', /larger than the 40 MB limit/],
      [429, 'RATE_LIMITED', /Too many requests/],
      [503, 'SERVER_BUSY', /busy/],
    ];
    for (const [status, code, message] of cases) {
      await page.route('**/api/import', (r) =>
        r.fulfill(
          error(
            status,
            code,
            'The file is larger than the 40 MB limit for opening a notes.jpg file.',
          ),
        ),
      );
      await page.getByLabel('Open a notes.jpg file').setInputFiles(PNG_FIXTURE);
      await expect(page.getByRole('alert')).toContainText(message);
      await page.unroute('**/api/import');
    }
    await context.setOffline(true);
    await page.getByLabel('Open a notes.jpg file').setInputFiles(PNG_FIXTURE);
    await expect(page.getByRole('alert')).toContainText(/offline|Couldn’t reach the server/);
    await context.setOffline(false);
  });
});

test('responsive: every screen at 375 / 768 / 1280 without horizontal overflow', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'screenshots once, from the chromium desktop run');
  test.setTimeout(180_000);
  const shots: string[] = [];
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  const capture = async (width: number, name: string) => {
    await page.waitForTimeout(150);
    expect(await overflow(), `${name} @ ${width}`).toBeLessThanOrEqual(0);
    const file = `${SCREENSHOTS_DIR}responsive-${width}-${name}.png`;
    await page.screenshot({ path: file, fullPage: true });
    shots.push(file);
  };

  for (const [width, height] of [
    [375, 812],
    [768, 1024],
    [1280, 860],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    // Start empty: drafts live in localStorage, uploads/originals (and fallback drafts) in
    // IndexedDB. The app closes its connection on `versionchange`, so the delete isn't blocked.
    await page.evaluate(async () => {
      localStorage.clear();
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase('notesjpg');
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    });
    await page.goto('/');
    await capture(width, 'home');

    await page.getByLabel('Upload notes').setInputFiles([PNG_FIXTURE, PDF_FIXTURE]);
    await expect(page.getByRole('img', { name: 'Preview of notes-2-pages.pdf' })).toBeVisible({
      timeout: 20_000,
    });
    await capture(width, 'preview');

    await page.getByRole('button', { name: 'Process notes' }).click(); // real server: no key → 503
    await expect(page.getByRole('alert')).toContainText('isn’t set up on this server yet');
    await capture(width, 'process-error');

    await page.route('**/api/process', (r) =>
      r.fulfill({
        status: 200,
        json: { data: processAnswer(['notes-page.png', 'notes-2-pages.pdf', 'notes-2-pages.pdf']) },
      }),
    );
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page).toHaveURL(/\/review$/);
    await capture(width, 'review-summary');
    for (const tab of ['Flashcards', 'Quiz', 'Mind map', 'Pages']) {
      await page.getByRole('tab', { name: new RegExp(tab) }).click();
      await capture(width, `review-${tab.toLowerCase().replace(' ', '')}`);
    }
    await page.getByRole('link', { name: 'Add pages' }).click();
    await capture(width, 'add-pages');
    await page.goto('/export');
    await capture(width, 'export');
    await page.getByRole('button', { name: 'Generate' }).click();
    await expect(page.getByTestId('rename-help')).toBeVisible({ timeout: 30_000 });
    await capture(width, 'export-done');
    await page.unroute('**/api/process');

    await page.goto('/');
    // A real notes.jpg (renamed .html): the file is read first, then previewed over the draft.
    await page
      .getByLabel('Open a notes.jpg file')
      .setInputFiles(path.join(HTML_FIXTURES_DIR, 'study-jpg.html'));
    await expect(page.getByTestId('replace-draft')).toBeVisible();
    await capture(width, 'home-replace-confirm');

    await page.goto('/no-such-page');
    await capture(width, 'not-found');
  }
  expect(shots).toHaveLength(3 * 13);
});
