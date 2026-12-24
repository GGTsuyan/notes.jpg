/**
 * The exported offline study guide, opened from disk (file://) with the network blocked.
 * Files come from the real renderer (global-setup → server/scripts/render-fixtures.ts):
 * a standalone .html, the same app inside a simulated notes.jpg polyglot (quirks mode) and the
 * real notes.jpg (JPEG + HTML + PDF + ZIP, from buildNotesJpg) renamed to .html.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import {
  HTML_FIXTURES_DIR,
  SCREENSHOTS_DIR,
  isPolyglotEncodingNotice,
  reportsFileRequests,
  guideScreenshot,
} from './paths';

interface MindNode {
  label: string;
  children: MindNode[];
}
interface Sample {
  title: string;
  topics: unknown[];
  definitions: unknown[];
  pages: { extractedText: string }[];
  flashcards: { front: string; back: string }[];
  quiz: { question: string; choices: string[]; answerIndex: number; explanation: string }[];
  mindMap: MindNode;
}

const sample = JSON.parse(readFileSync(`${HTML_FIXTURES_DIR}study-data.json`, 'utf8')) as Sample;
const countNodes = (n: MindNode): number => 1 + n.children.reduce((s, c) => s + countNodes(c), 0);
const XSS = '</script><script>window.__pwned=1</script>';

const MODES = [
  { name: 'standalone', file: 'study.html', compat: 'CSS1Compat' },
  { name: 'quirks', file: 'study-quirks.html', compat: 'BackCompat' },
  { name: 'jpg', file: 'study-jpg.html', compat: 'BackCompat' },
] as const;

const shot = (project: string, name: string) => `${SCREENSHOTS_DIR}${project}-html-${name}.png`;

interface Violation {
  directive: string;
  blocked: string;
}

/** Opens a fixture offline and records every request, console error and CSP violation. */
async function openGuide(page: Page, file: string) {
  const context = page.context();
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  const url = pathToFileURL(`${HTML_FIXTURES_DIR}${file}`).href;
  await context.setOffline(true);
  // Only the guide file itself may load; anything else would be aborted (and recorded).
  await context.route('**/*', (route) =>
    route.request().url() === url ? route.continue() : route.abort(),
  );
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !isPolyglotEncodingNotice(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: Violation[] };
    w.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__violations.push({ directive: e.violatedDirective, blocked: e.blockedURI });
    });
  });
  await page.goto(url);
  await expect(page.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
  const violations = () =>
    page.evaluate(() => (window as unknown as { __violations: Violation[] }).__violations);
  return { url, requests, errors, violations };
}

/** Nothing outside the app root is visible or even left in the DOM. */
async function expectNoStrayContent(page: Page) {
  const stray = await page.evaluate(() => {
    const root = document.getElementById('notesjpg-root')!;
    const found: string[] = [];
    const walker = document.createTreeWalker(
      document,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (root.contains(n)) continue;
      const parent = n.parentNode as Element | null;
      const tag = parent && 'tagName' in parent ? parent.tagName : '';
      if (n.nodeType === Node.TEXT_NODE && /^(SCRIPT|STYLE|TITLE)$/.test(tag)) continue;
      if (n.nodeType === Node.COMMENT_NODE || (n.textContent ?? '').trim()) {
        found.push(`${n.nodeName} in ${tag || 'document'}: ${(n.textContent ?? '').slice(0, 40)}`);
      }
    }
    for (const el of Array.from(document.body.children)) {
      if (
        !/^(notesjpg-root|notesjpg-style|notesjpg-data|notesjpg-math|notesjpg-app)$/.test(el.id)
      ) {
        if (!/^(META|TITLE)$/.test(el.tagName)) found.push(`element ${el.tagName}#${el.id}`);
      }
    }
    return { found, text: document.body.innerText };
  });
  expect(stray.found).toEqual([]);
  expect(stray.text).not.toContain('�');
  expect(stray.text).not.toContain('%PDF');
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name });

for (const mode of MODES) {
  test.describe(`offline study guide (${mode.name})`, () => {
    test('every tab works offline, progress persists, nothing leaks', async ({
      page,
      browserName,
    }, info) => {
      const project = info.project.name;
      const guide = await openGuide(page, mode.file);
      expect(await page.evaluate(() => document.compatMode)).toBe(mode.compat);
      await expectNoStrayContent(page);
      await expect(page).toHaveTitle(sample.title);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');

      // ---- Summary
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(sample.title);
      await expect(tab(page, /Summary/)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#panel-summary article.topic')).toHaveCount(sample.topics.length);
      await expect(page.locator('.glossary-row')).toHaveCount(sample.definitions.length);
      await expect(page.locator('details.source')).toHaveCount(sample.pages.length);
      await expectNoHorizontalOverflow(page);
      // The embedded typeface is really used, and the four tabs fit without scrolling.
      expect(
        await page.evaluate(() => [...document.fonts].some((f) => f.status === 'loaded')),
      ).toBe(true);
      expect(
        await page.locator('.tablist').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(0);
      await guideScreenshot(page, { path: shot(project, `${mode.name}-summary`), fullPage: true });
      const firstSource = page.locator('details.source').first();
      await firstSource.locator('summary').click();
      await expect(firstSource.locator('pre')).toBeVisible();
      await expect(firstSource.locator('pre')).toContainText(
        sample.pages[0]!.extractedText.split('\n')[0]!,
      );

      // ---- Tabs: keyboard (ARIA tabs pattern)
      await tab(page, /Summary/).focus();
      await page.keyboard.press('ArrowRight');
      await expect(tab(page, /Flashcards/)).toHaveAttribute('aria-selected', 'true');
      await expect(tab(page, /Flashcards/)).toBeFocused();
      await page.keyboard.press('End');
      await expect(tab(page, /Mind map/)).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Home');
      await expect(tab(page, /Summary/)).toHaveAttribute('aria-selected', 'true');

      // ---- Flashcards
      await tab(page, /Flashcards/).click();
      const total = sample.flashcards.length;
      const pos = page.locator('.fc-pos');
      const card = page.locator('button.card');
      await expect(pos).toHaveText(`1 / ${total}`);
      await expect(card).toHaveAttribute('aria-label', `Question: ${sample.flashcards[0]!.front}`);
      await guideScreenshot(page, { path: shot(project, `${mode.name}-flashcards`) });
      await card.click();
      await expect(card).toHaveClass(/flipped/);
      await expect(card).toHaveAttribute('aria-label', `Answer: ${sample.flashcards[0]!.back}`);
      await page.waitForTimeout(600); // let the flip finish for the screenshot
      await guideScreenshot(page, { path: shot(project, `${mode.name}-flashcards-back`) });
      await card.focus();
      await page.keyboard.press('Space');
      await expect(card).not.toHaveClass(/flipped/);
      await page.keyboard.press('Enter');
      await expect(card).toHaveClass(/flipped/);
      await page.keyboard.press('ArrowRight');
      await expect(pos).toHaveText(`2 / ${total}`);
      await expect(card).not.toHaveClass(/flipped/);
      await page.getByRole('button', { name: 'Next card' }).click();
      await expect(pos).toHaveText(`3 / ${total}`);
      await page.getByRole('button', { name: 'Previous card' }).click();
      await expect(pos).toHaveText(`2 / ${total}`);
      await page.keyboard.press('ArrowLeft');
      await expect(pos).toHaveText(`1 / ${total}`);
      await expect(page.getByRole('button', { name: 'Previous card' })).toBeDisabled();
      await page.keyboard.press('ArrowRight');

      // Mark card 2 "Needs review" (moves on), card 3 "Known".
      await page.getByRole('button', { name: 'Needs review' }).click();
      await expect(pos).toHaveText(`3 / ${total}`);
      await page.getByRole('button', { name: 'Known', exact: true }).click();
      await expect(pos).toHaveText(`4 / ${total}`);
      const counts = page.locator('.fc-counts');
      await expect(counts).toHaveText(`1 known · 1 to review · ${total - 2} not marked`);

      // Review only → just card 2.
      await page.getByLabel('Review only').check();
      await expect(pos).toHaveText('1 / 1');
      await expect(card).toHaveAttribute('aria-label', `Question: ${sample.flashcards[1]!.front}`);
      await expect(page.getByRole('button', { name: 'Needs review' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await guideScreenshot(page, { path: shot(project, `${mode.name}-flashcards-review`) });
      await page.getByLabel('Review only').uncheck();
      await expect(pos).toHaveText(`1 / ${total}`);

      // Shuffle, then back in order.
      await page.getByRole('button', { name: 'Shuffle' }).click();
      await expect(pos).toHaveText(`1 / ${total}`);
      await expect(page.getByRole('button', { name: 'In order' })).toBeVisible();
      await page.getByRole('button', { name: 'In order' }).click();
      await expect(card).toHaveAttribute('aria-label', `Question: ${sample.flashcards[0]!.front}`);
      await expect(page.getByRole('button', { name: 'In order' })).toBeHidden();
      await expectNoHorizontalOverflow(page);

      // ---- Quiz
      await tab(page, /Quiz/).click();
      const q = sample.quiz;
      const head = page.locator('.qz-head');
      await expect(head).toContainText(`Question 1 of ${q.length}`);
      await expect(page.locator('#qz-question')).toHaveText(q[0]!.question);
      await guideScreenshot(page, { path: shot(project, `${mode.name}-quiz`) });
      // Wrong answer → feedback reveals the right one + explanation.
      const wrong = (q[0]!.answerIndex + 1) % q[0]!.choices.length;
      await page.locator(`button.choice[data-choice="${wrong}"]`).click();
      await expect(page.locator('.verdict')).toHaveText(
        `Not quite. The answer is ${String.fromCharCode(65 + q[0]!.answerIndex)}: ${q[0]!.choices[q[0]!.answerIndex]}.`,
      );
      await expect(page.locator('.explanation')).toHaveText(q[0]!.explanation);
      await expect(page.locator('button.choice.is-correct')).toHaveCount(1);
      await expect(page.locator('button.choice.is-wrong')).toHaveCount(1);
      await expect(page.locator('button.choice').first()).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Next question' })).toBeFocused();
      await guideScreenshot(page, { path: shot(project, `${mode.name}-quiz-feedback`) });
      await page.getByRole('button', { name: 'Next question' }).click();
      // The rest correctly, alternating click and keyboard (A–F).
      for (let i = 1; i < q.length; i++) {
        await expect(head).toContainText(`Question ${i + 1} of ${q.length}`);
        if (i % 2) await page.keyboard.press(String.fromCharCode(97 + q[i]!.answerIndex));
        else await page.locator(`button.choice[data-choice="${q[i]!.answerIndex}"]`).click();
        await expect(page.locator('.verdict')).toHaveText('Correct.');
        await page
          .getByRole('button', { name: i === q.length - 1 ? 'See results' : 'Next question' })
          .click();
      }
      await expect(page.locator('.result-score')).toHaveText(`${q.length - 1} / ${q.length}`);
      await expect(page.locator('.missed li')).toHaveCount(1);
      await guideScreenshot(page, {
        path: shot(project, `${mode.name}-quiz-result`),
        fullPage: true,
      });
      await page.getByRole('button', { name: 'Retry missed (1)' }).click();
      await expect(head).toContainText('Question 1 of 1 · missed only');
      await page.locator(`button.choice[data-choice="${q[0]!.answerIndex}"]`).click();
      await page.getByRole('button', { name: 'See results' }).click();
      await expect(page.locator('.result-score')).toHaveText('1 / 1');
      await expect(page.locator('.result-line')).toHaveText('Every answer correct this round.');
      await page.getByRole('button', { name: 'Retry all' }).click();
      await expect(head).toContainText(`Question 1 of ${q.length}`);
      await page.locator(`button.choice[data-choice="${q[0]!.answerIndex}"]`).click();
      await expect(head).toContainText('1 correct of 1');
      await expectNoHorizontalOverflow(page);

      // ---- Mind map
      await tab(page, /Mind map/).click();
      const nodes = countNodes(sample.mindMap);
      const map = page.locator('.mm-canvas svg');
      await expect(map).toBeVisible();
      await expect(page.locator('.mm-canvas g.mm-node')).toHaveCount(nodes);
      await expect(page.locator('.mm-canvas g.mm-node.d1 text')).toHaveText(sample.mindMap.label);
      const canvasBox = (await page.locator('.mm-canvas').boundingBox())!;
      expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await expectNoHorizontalOverflow(page);
      await guideScreenshot(page, { path: shot(project, `${mode.name}-mindmap`) });
      await page.getByRole('button', { name: 'Outline' }).click();
      const outline = page.getByRole('list', { name: 'Mind map outline' });
      await expect(outline).toBeVisible();
      await expect(outline.locator('li')).toHaveCount(nodes);
      await expect(map).toBeHidden();
      await guideScreenshot(page, {
        path: shot(project, `${mode.name}-mindmap-outline`),
        fullPage: true,
      });
      await page.getByRole('button', { name: 'Map', exact: true }).click();
      await expect(map).toBeVisible();
      await page.getByRole('button', { name: 'Zoom in' }).click();
      await expect(page.locator('.mm-scale')).not.toHaveText('');

      // ---- Reload: last tab, marks and quiz state come back.
      await page.reload();
      await expect(page.locator('#notesjpg-root[data-ready="true"]')).toBeAttached();
      await expect(tab(page, /Mind map/)).toHaveAttribute('aria-selected', 'true');
      await tab(page, /Flashcards/).click();
      await expect(counts).toHaveText(`1 known · 1 to review · ${total - 2} not marked`);
      await tab(page, /Quiz/).click();
      await expect(head).toContainText('1 correct of 1');
      await expect(page.locator('.verdict')).toHaveText('Correct.');
      await expectNoStrayContent(page);

      // ---- Reset progress (quiet confirm in the footer).
      await page.getByRole('button', { name: 'Reset progress' }).click();
      await expect(page.getByText('Clear flashcard marks and quiz answers?')).toBeVisible();
      await guideScreenshot(page, { path: shot(project, `${mode.name}-reset`), fullPage: true });
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await expect(head).toContainText(`Question 1 of ${q.length}`);
      await expect(page.locator('.verdict')).toHaveCount(0);
      await tab(page, /Flashcards/).click();
      await expect(counts).toHaveText(`${total} not marked`);
      await page.reload();
      await expect(tab(page, /Flashcards/)).toHaveAttribute('aria-selected', 'true');
      await expect(counts).toHaveText(`${total} not marked`);
      await expect(page.locator('.footer')).toContainText('Made with notes.jpg');
      await expect(page.locator('.footer')).not.toContainText('schema');

      // ---- Nothing went to the network, nothing errored, nothing was blocked.
      expect(guide.requests.every((u) => u === guide.url)).toBe(true);
      if (reportsFileRequests(browserName)) expect(guide.requests.length).toBeGreaterThan(0);
      expect(guide.errors).toEqual([]);
      expect(await guide.violations()).toEqual([]);
    });

    test('hostile text is shown as text and never executed', async ({ page }, info) => {
      const guide = await openGuide(page, mode.file.replace('study', 'hostile'));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${XSS} Tala <!-- --> 🧬`);
      await expect(page.locator('.subject')).toContainText('<img src=x onerror=');
      await expect(page.locator('#panel-summary h3').first()).toHaveText(
        '<svg onload="window.__pwned=3">Ang selula',
      );
      await tab(page, /Flashcards/).click();
      await expect(page.locator('button.card')).toHaveAttribute('aria-label', `Question: ${XSS}`);
      await tab(page, /Quiz/).click();
      await expect(page.locator('#qz-question')).toHaveText(`${XSS} Alin?`);
      const injected = await page.evaluate(() => ({
        pwned: (window as unknown as { __pwned?: number }).__pwned,
        elements: document.querySelectorAll(
          '#notesjpg-root img, #notesjpg-root iframe, #notesjpg-root b, #notesjpg-root i, #notesjpg-root script, #notesjpg-root style',
        ).length,
        scripts: document.scripts.length,
        styles: document.querySelectorAll('style').length,
      }));
      expect(injected).toEqual({ pwned: undefined, elements: 0, scripts: 3, styles: 1 });
      await expectNoStrayContent(page);
      await guideScreenshot(page, { path: shot(info.project.name, `${mode.name}-hostile`) });
      expect(guide.errors).toEqual([]);
      expect(await guide.violations()).toEqual([]);
      expect(guide.requests.every((u) => u === guide.url)).toBe(true);
    });
  });
}

test('quirks (polyglot) and real notes.jpg layouts are pixel-identical to the standalone file', async ({
  page,
}, info) => {
  const tabs = [/Summary/, /Flashcards/, /Quiz/, /Mind map/];
  const capture = async (file: string) => {
    await openGuide(page, file);
    const shots: Buffer[] = [];
    for (const name of tabs) {
      await tab(page, name).click();
      await page.mouse.move(0, 0);
      shots.push(await page.screenshot({ fullPage: true, animations: 'disabled' }));
    }
    return shots;
  };
  const standard = await capture('study.html');
  // Same origin (file://) → same saved progress; start the second file from the same state.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const standardAgain = await capture('study.html');
  await page.evaluate(() => localStorage.clear());
  const quirks = await capture('study-quirks.html');
  await page.evaluate(() => localStorage.clear());
  // The real notes.jpg (renamed .html) must look exactly the same too.
  const jpg = await capture('study-jpg.html');
  for (const [label, other] of [
    ['quirks', quirks],
    ['notes.jpg', jpg],
  ] as const) {
    for (let i = 0; i < tabs.length; i++) {
      const [a, b] = await Promise.all(
        [standardAgain[i]!, other[i]!].map((png) =>
          sharp(png).raw().toBuffer({ resolveWithObject: true }),
        ),
      );
      expect(b!.info.width, `${label} tab ${i} width`).toBe(a!.info.width);
      expect(b!.info.height, `${label} tab ${i} height`).toBe(a!.info.height);
      let diff = 0;
      for (let p = 0; p < a!.data.length; p++) if (a!.data[p] !== b!.data[p]) diff++;
      expect(diff, `${label} tab ${i} differing bytes`).toBe(0);
    }
  }
  expect(standard.length).toBe(tabs.length);
  await guideScreenshot(page, { path: shot(info.project.name, 'quirks-compare-last') });
});

test('stray markup after </html> in the polyglot is blocked and removed', async ({
  page,
  browserName,
}, info) => {
  const guide = await openGuide(page, 'stray-quirks.html');
  await page.waitForLoadState('load');
  expect(await page.evaluate(() => document.compatMode)).toBe('BackCompat');
  const state = await page.evaluate(() => ({
    pwned: (window as unknown as { __pwned?: number }).__pwned,
    stray: document.getElementById('stray') !== null,
    text: document.body.innerText.includes('STRAY'),
    cspInHead: Array.from(document.head.querySelectorAll('meta')).some(
      (m) => m.httpEquiv.toLowerCase() === 'content-security-policy',
    ),
  }));
  expect(state).toEqual({ pwned: undefined, stray: false, text: false, cspInHead: true });
  await expectNoStrayContent(page);
  // The policy the app installed did the blocking (inline script, handler, style attribute).
  const directives = new Set((await guide.violations()).map((v) => v.directive));
  // WebKit blocks the stray onload= handler too (__pwned stays undefined above) but fires no
  // securitypolicyviolation event for it.
  expect([...directives].sort()).toEqual(
    browserName === 'webkit'
      ? ['script-src-elem', 'style-src-attr']
      : ['script-src-attr', 'script-src-elem', 'style-src-attr'],
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(sample.title);
  await guideScreenshot(page, { path: shot(info.project.name, 'quirks-stray') });
});

test('works when localStorage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage is disabled', 'SecurityError');
      },
    });
  });
  const guide = await openGuide(page, 'study.html');
  await expect(page.locator('.footer')).toContainText('progress isn’t saved in this browser');
  await tab(page, /Flashcards/).click();
  await page.getByRole('button', { name: 'Known', exact: true }).click();
  await expect(page.locator('.fc-counts')).toContainText('1 known');
  await tab(page, /Quiz/).click();
  await page.locator('button.choice').first().click();
  await expect(page.locator('.verdict')).toBeVisible();
  expect(guide.errors).toEqual([]);
});

test('reduced motion: the card swaps faces without the 3D flip', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGuide(page, 'study-quirks.html');
  await tab(page, /Flashcards/).click();
  const card = page.locator('button.card');
  await card.click();
  const faces = await page.evaluate(() => {
    const inner = getComputedStyle(document.querySelector('.card-inner')!);
    const front = getComputedStyle(document.querySelector('.face.front')!);
    const back = getComputedStyle(document.querySelector('.face.back')!);
    return {
      transform: inner.transform,
      front: front.visibility,
      back: back.visibility,
    };
  });
  expect(faces).toEqual({ transform: 'none', front: 'hidden', back: 'visible' });
});
