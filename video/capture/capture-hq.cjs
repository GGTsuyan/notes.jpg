/**
 * Captures every real-app image the HQ video uses, from a local build of the deployed `main`
 * branch (run it on http://localhost:4400 with no reading-service key; /api/process is
 * answered with wave-motion-assignment.json, as the e2e tests do).
 *
 *   node capture/capture-hq.cjs <outDir>
 *
 * 1. Upload the Wave Motion page, process, and download the real exports (.html .pdf .docx
 *    .zip .jpg) from the Export page.
 * 2. Earlier study sessions (one flashcard round, one quiz attempt), clock fixed.
 * 3. The filmed part, at 90% browser zoom (844 x 758 CSS px, 2.7x pixels), one screenshot per
 *    UI state, plus the click target boxes.
 * 4. The exported study site (notes.html) states shown in the original's notes.html window.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const data = require('./wave-motion-assignment.json');

const OUT = path.resolve(process.argv[2] || 'hq');
const APP = 'http://localhost:4400';
fs.mkdirSync(path.join(OUT, 'app'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'exports'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'html'), { recursive: true });
const boxes = {};

(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 758 },
    deviceScaleFactor: 2.7,
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  await page.route('**/api/process', (r) => r.fulfill({ status: 200, json: { data } }));
  await page.clock.setFixedTime(new Date('2026-12-18T15:40:00'));

  const settle = () => page.waitForTimeout(350);
  const shot = async (name, dir = 'app') => {
    await settle();
    await page.mouse.move(-10, -10).catch(() => {});
    await page.screenshot({ path: path.join(OUT, dir, `${name}.png`) });
    boxes['scroll:' + name] = await page.evaluate(() => window.scrollY);
  };
  const box = async (name, loc) => {
    const b = await loc.first().boundingBox();
    if (!b) throw new Error('no box for ' + name);
    boxes[name] = b;
    return b;
  };
  /** Scroll in K steps to `target`, one screenshot per step. */
  const scrollSteps = async (prefix, target, K = 12, dir = 'app') => {
    await page.mouse.move(-10, -10).catch(() => {});
    const from = await page.evaluate(() => window.scrollY);
    for (let k = 0; k <= K; k++) {
      await page.evaluate((y) => window.scrollTo(0, y), Math.round(from + ((target - from) * k) / K));
      await page.waitForTimeout(110);
      await page.screenshot({ path: path.join(OUT, dir, `${prefix}-${String(k).padStart(2, '0')}.png`) });
    }
    boxes['scroll:' + prefix] = await page.evaluate(() => window.scrollY);
  };
  /** Document y of an element's top. */
  const topOf = (loc) => loc.first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

  // ---- 1. Upload, process, real exports ----
  await page.goto(APP + '/');
  await page.getByLabel('Upload notes').setInputFiles(path.join(__dirname, 'wave-motion-page.jpg'));
  await page.waitForURL(/preview/);
  await page.getByRole('button', { name: 'Process notes' }).click();
  await page.waitForURL(/review/);
  await page.getByRole('button', { name: 'Continue to export' }).or(page.getByRole('link', { name: 'Continue to export' })).first().click();
  await page.waitForURL(/export/);
  for (const ext of ['jpg', 'html', 'pdf', 'docx', 'zip']) {
    await page.locator(`input[name="format"][value="${ext}"]`).check();
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.getByRole('button', { name: /^Generate/ }).click(),
    ]);
    await dl.saveAs(path.join(OUT, 'exports', `notes.${ext}`));
    await page.waitForTimeout(500);
  }

  // ---- 2. Earlier study sessions ----
  await page.goto(APP + '/study/flashcards?mode=all');
  for (const r of ['Know it', 'Still learning', 'Still learning', 'Know it']) {
    await page.getByRole('button', { name: 'Flip' }).click();
    await page.getByRole('button', { name: r, exact: true }).click();
  }
  await page.goto(APP + '/study/quiz?mode=all');
  for (const ans of ['v = fλ', '80 Hz', 'Meters (m)']) {
    await page.getByRole('radio', { name: ans }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await page.getByRole('button', { name: /Next question|See results/ }).click();
  }

  // ---- 3. Filmed part ----
  await page.clock.setFixedTime(new Date('2026-12-18T16:05:00'));
  await page.goto(APP + '/review');
  await shot('r-summary');
  const tab = (n) => page.getByRole('tab', { name: new RegExp('^' + n) });
  await box('tab-definitions', tab('Definitions'));
  await tab('Definitions').click();
  await shot('r-defs');
  await box('def1card', page.getByText('How fast a wave travels'));
  await page.getByText('How fast a wave travels').click();
  await shot('r-def-open');
  const field = page.locator('#edit-definition-d1-text');
  await box('def1field', field);
  await field.click();
  await page.keyboard.press('Control+End');
  await shot('r-type-00');
  const add = ' Found with v = fλ.';
  for (let k = 0; k < add.length; k++) {
    await page.keyboard.type(add[k]);
    await page.waitForTimeout(40);
    await page.screenshot({ path: path.join(OUT, 'app', `r-type-${String(k + 1).padStart(2, '0')}.png`) });
  }
  boxes.typeCount = add.length;
  await page.waitForTimeout(600);
  await shot('r-typed');
  const done = page.getByRole('button', { name: /^Close / });
  await box('btn-done', done);
  await done.first().click();
  await shot('r-def-done');
  await box('tab-flashcards', tab('Flashcards'));
  await tab('Flashcards').click();
  await shot('r-cards');
  await box('tab-quiz', tab('Quiz'));
  await tab('Quiz').click();
  await shot('r-quiz');
  await box('tab-mindmap', tab('Mind map'));
  await tab('Mind map').click();
  await page.waitForTimeout(500);
  await shot('r-mind');
  const explore = page.getByRole('tab', { name: 'Explore map' }).or(page.getByRole('button', { name: 'Explore map' }));
  await box('btn-explore', explore);
  await explore.first().click();
  await page.waitForTimeout(900);
  await shot('r-mind-map');
  // Scroll so the map's zoom controls sit just under the window's top edge (no half-cut text).
  const mapTop = await topOf(page.getByRole('button', { name: /Fit/ }));
  await scrollSteps('r-mind-scroll', Math.max(0, Math.round(mapTop - 22)));
  await scrollSteps('r-mind-unscroll', 0);
  const studyBtn = page.getByRole('link', { name: 'Study', exact: true }).or(page.getByRole('button', { name: 'Study', exact: true }));
  await box('btn-study', studyBtn);
  await studyBtn.first().click();
  await page.waitForURL(/\/study$/);
  await shot('h-before');
  const due = page.getByRole('link', { name: /Study due cards/ }).first();
  await box('btn-due', due);
  boxes.dueLabel = await due.innerText();
  await due.click();
  await shot('f-q1');
  await box('btn-flip', page.getByRole('button', { name: 'Flip' }));
  await page.getByRole('button', { name: 'Flip' }).click();
  await shot('f-a1');
  await box('btn-know', page.getByRole('button', { name: 'Know it', exact: true }));
  await page.getByRole('button', { name: 'Know it', exact: true }).click();
  await shot('f-q2');
  boxes.cardLabel2 = await page.getByText(/^Card\s+\d+\s+of\s+\d+$/).first().innerText().catch(() => '');
  await box('btn-back1', page.getByRole('link', { name: 'Back to study' }));
  await page.getByRole('link', { name: 'Back to study' }).first().click();
  await shot('h-mid');
  const take = page.getByRole('link', { name: /Take the quiz/ }).first();
  await box('btn-quiz', take);
  await take.click();
  await shot('q-1');
  await box('opt-b', page.getByRole('radio', { name: 'v = fλ' }).locator('xpath=ancestor::label[1]'));
  await page.getByRole('radio', { name: 'v = fλ' }).check();
  await shot('q-1-sel');
  await box('btn-check', page.getByRole('button', { name: 'Check answer' }));
  await page.getByRole('button', { name: 'Check answer' }).click();
  await shot('q-1-fb');
  await box('btn-back2', page.getByRole('link', { name: 'Back to study' }));
  await page.getByRole('link', { name: 'Back to study' }).first().click();
  await shot('h-after');
  await page.screenshot({ path: path.join(OUT, 'app', 'h-after-full.png'), fullPage: true });
  // Two clean stops: the Reviewer / Flashcards / Quiz rows, then Needs more work + Activity.
  const rowsTop = await topOf(page.getByRole('heading', { name: 'Reviewer' }));
  await scrollSteps('h-scroll1', Math.round(rowsTop - 26));
  // The page can't scroll far enough to put "Needs more work" at the top, so the second stop
  // puts the window's top edge in the whitespace above "Focus timer": timer, Needs more work and
  // Activity are then all in view and nothing is cut in half under the title bar.
  const focusTop = await topOf(page.getByRole('heading', { name: 'Focus timer' }));
  const stop2 = Math.round(focusTop - 26);
  boxes.hubStops = { focusTop, stop2 };
  await scrollSteps('h-scroll2', stop2, 14);

  // ---- 4. The exported study site, in the original's notes.html window (620 CSS px wide) ----
  const site = await browser.newPage({ viewport: { width: 620, height: 524 }, deviceScaleFactor: 3.6 });
  await site.goto('file://' + path.join(OUT, 'exports', 'notes.html'));
  await site.waitForTimeout(800);
  await site.screenshot({ path: path.join(OUT, 'html', 'summary.png') });
  await site.screenshot({ path: path.join(OUT, 'html', 'summary-full.png'), fullPage: true });
  const qtab = site.getByRole('tab', { name: /Quiz/ }).first();
  boxes['html-tab-quiz'] = await qtab.boundingBox();
  await qtab.click();
  await site.waitForTimeout(400);
  await site.mouse.move(-10, -10);
  await site.screenshot({ path: path.join(OUT, 'html', 'quiz.png') });
  boxes['scroll:html-quiz'] = await site.evaluate(() => window.scrollY);
  const optB = site.getByText('v = fλ', { exact: true }).filter({ visible: true }).first();
  boxes['html-opt-b'] = await optB.boundingBox();
  await optB.click();
  await site.waitForTimeout(400);
  await site.mouse.move(-10, -10);
  await site.screenshot({ path: path.join(OUT, 'html', 'quiz-answered.png') });
  boxes['scroll:html-quiz-answered'] = await site.evaluate(() => window.scrollY);

  fs.writeFileSync(path.join(OUT, 'boxes.json'), JSON.stringify(boxes, null, 1));
  await browser.close();
})();
