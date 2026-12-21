const { chromium } = require('playwright');
const fs = require('fs');
const data = require('./data.json');
const OUT = process.argv[2] || 'shots';
fs.mkdirSync(OUT, { recursive: true });
const boxes = {};
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 760, height: 682 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.route('**/api/process', (r) => r.fulfill({ status: 200, json: { data } }));
  const settle = () => page.waitForTimeout(350);
  const shot = async (name, full = false) => { await settle(); await page.mouse.move(-10, -10).catch(()=>{}); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); boxes['scroll:'+name] = await page.evaluate(() => window.scrollY); };
  const scrollSteps = async (prefix, target, K = 12) => {
    await page.mouse.move(-10, -10).catch(()=>{});
    const from = await page.evaluate(() => window.scrollY);
    for (let k = 0; k <= K; k++) {
      await page.evaluate((y) => window.scrollTo(0, y), Math.round(from + (target - from) * k / K));
      await page.waitForTimeout(120);
      await page.screenshot({ path: `${OUT}/${prefix}-${String(k).padStart(2, '0')}.png` });
    }
    boxes['scroll:' + prefix] = await page.evaluate(() => window.scrollY);
  };
  const box = async (name, loc) => { const bb = await loc.first().boundingBox(); boxes[name] = bb; return bb; };
  await page.clock.setFixedTime(new Date('2026-12-18T15:40:00'));
  await page.goto('http://localhost:4400/');
  await page.getByLabel('Upload notes').setInputFiles('../cap/wave-motion-page.jpg');
  await page.waitForURL(/preview/);
  await page.getByRole('button', { name: 'Process notes' }).click();
  await page.waitForURL(/review/);
  // ---- earlier study sessions (real use of the app before the filmed part) ----
  await page.goto('http://localhost:4400/study/flashcards?mode=all');
  for (const r of ['Know it', 'Still learning', 'Still learning', 'Know it']) {
    await page.getByRole('button', { name: 'Flip' }).click();
    await page.getByRole('button', { name: r, exact: true }).click();
  }
  await page.goto('http://localhost:4400/study/quiz?mode=all');
  for (const ans of ['v = fλ', '80 Hz', 'Meters (m)']) {
    await page.getByRole('radio', { name: ans }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    const next = page.getByRole('button', { name: /Next question|See results/ });
    await next.click();
  }
  // ---- filmed part ----
  await page.clock.setFixedTime(new Date('2026-12-18T16:05:00'));
  await page.goto('http://localhost:4400/review');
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
    await page.waitForTimeout(30);
    await page.screenshot({ path: `${OUT}/r-type-${String(k + 1).padStart(2, '0')}.png` });
  }
  boxes.typeCount = add.length;
  await box('tab-flashcards', tab('Flashcards'));
  await tab('Flashcards').click();
  await shot('r-cards');
  await box('tab-quiz', tab('Quiz'));
  await tab('Quiz').click();
  await shot('r-quiz');
  await box('tab-mindmap', tab('Mind map'));
  await tab('Mind map').click();
  await page.waitForTimeout(600);
  await shot('r-mind');
  const explore = page.getByRole('tab', { name: 'Explore map' }).or(page.getByRole('button', { name: 'Explore map' }));
  await box('btn-explore', explore);
  await explore.first().click();
  await page.waitForTimeout(900);
  await shot('r-mind-map');
  await scrollSteps('r-mind-scroll', 330);
  await scrollSteps('r-mind-unscroll', 0);
  await box('btn-study-scrolled', page.getByRole('link', { name: 'Study', exact: true }).or(page.getByRole('button', { name: 'Study', exact: true })));
  await box('btn-study', page.getByRole('link', { name: 'Study', exact: true }).or(page.getByRole('button', { name: 'Study', exact: true })));
  await page.getByRole('link', { name: 'Study', exact: true }).or(page.getByRole('button', { name: 'Study', exact: true })).first().click();
  await page.waitForURL(/\/study$/);
  await shot('h-before');
  const due = page.getByRole('link', { name: /Study due cards/ });
  await box('btn-due', due);
  boxes.dueLabel = await due.first().innerText();
  await due.first().click();
  await shot('f-q1');
  await box('btn-flip', page.getByRole('button', { name: 'Flip' }));
  await page.getByRole('button', { name: 'Flip' }).click();
  await shot('f-a1');
  await box('btn-know', page.getByRole('button', { name: 'Know it', exact: true }));
  await page.getByRole('button', { name: 'Know it', exact: true }).click();
  await shot('f-q2');
  boxes.cardLabel2 = await page.getByText(/^Card\s+\d+\s+of\s+\d+$/).first().innerText().catch(()=>'');
  await box('btn-back1', page.getByRole('link', { name: 'Back to study' }));
  await page.getByRole('link', { name: 'Back to study' }).first().click();
  await shot('h-mid');
  const take = page.getByRole('link', { name: /Take the quiz/ });
  await box('btn-quiz', take);
  await take.first().click();
  await shot('q-1');
  await box('opt-b', page.getByRole('radio', { name: 'v = fλ' }).locator('xpath=ancestor::label[1]'));
  await page.getByRole('radio', { name: 'v = fλ' }).check();
  await shot('q-1-sel');
  await box('btn-check', page.getByRole('button', { name: 'Check answer' }));
  await page.getByRole('button', { name: 'Check answer' }).click();
  await shot('q-1-fb');
  await shot('q-1-fb-full', true);
  await scrollSteps('q-fb-scroll', 70, 8);
  await box('btn-back2', page.getByRole('link', { name: 'Back to study' }));
  await page.getByRole('link', { name: 'Back to study' }).first().click();
  await shot('h-after');
  await shot('h-after-full', true);
  await scrollSteps('h-scroll', 380);
  fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1));
  await b.close();
})();
