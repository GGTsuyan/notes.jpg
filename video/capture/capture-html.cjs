/**
 * The exported study site (notes.html) as the original's notes.html window shows it:
 * Summary at the top, then Quiz (scrolled so the title is half under the window's top edge,
 * as in the original) and answer B checked.   node capture/capture-html.cjs <outDir>
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.resolve(process.argv[2] || 'hq');
fs.mkdirSync(path.join(OUT, 'html'), { recursive: true });
(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const site = await browser.newPage({ viewport: { width: 700, height: 591 }, deviceScaleFactor: 3.2 });
  await site.goto('file://' + path.join(OUT, 'exports', 'notes.html'));
  await site.waitForTimeout(800);
  const shot = async (name) => {
    await site.mouse.move(-10, -10);
    await site.waitForTimeout(300);
    await site.screenshot({ path: path.join(OUT, 'html', `${name}.png`) });
  };
  await shot('summary');
  const boxes = {};
  const qtab = site.getByRole('tab', { name: /Quiz/ }).first();
  boxes.quizTab = await qtab.boundingBox();
  await qtab.click();
  const h1 = await site.locator('h1').first().boundingBox();
  const y = Math.round(h1.y + h1.height * 0.62 + 38);
  await site.evaluate((v) => window.scrollTo(0, v), y);
  await shot('quiz');
  const optB = site.getByText('v = fλ', { exact: true }).filter({ visible: true }).first();
  boxes.optB = await optB.boundingBox();
  boxes.scroll = y;
  await optB.click();
  await shot('quiz-answered');
  fs.writeFileSync(path.join(OUT, 'html', 'boxes.json'), JSON.stringify(boxes, null, 1));
  await browser.close();
})();
