import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';
import {
  FIXTURES_DIR,
  HTML_FIXTURES_DIR,
  PDF_FIXTURE,
  PNG_FIXTURE,
  SCREENSHOTS_DIR,
  SERVER_DIR,
} from './paths';

/** Draws a small "handwritten notes" page in Chromium and saves it as a real PNG and a 2-page PDF. */
export default async function globalSetup() {
  mkdirSync(FIXTURES_DIR, { recursive: true });
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  // Offline study guides (standalone + simulated notes.jpg polyglot) from the real renderer.
  const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  execFileSync(
    process.execPath,
    [tsxCli, '--conditions=source', 'scripts/render-fixtures.ts', HTML_FIXTURES_DIR],
    { cwd: SERVER_DIR, stdio: 'pipe' },
  );

  const notesHtml = (title: string, lines: string[]) => `
    <section style="width:600px;height:800px;padding:48px;box-sizing:border-box;background:#fffef6;
      font:24px/32px 'Segoe Print','Comic Sans MS',cursive;color:#1d2a6b;page-break-after:always">
      <h1 style="font-size:34px;margin:0 0 32px;color:#7a1f1f">${title}</h1>
      ${lines.map((l) => `<div style="border-bottom:1px solid #cfe0f0">${l}</div>`).join('')}
    </section>`;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
    await page.setContent(
      `<body style="margin:0">${notesHtml('Cells', [
        '• cell = basic unit of life',
        '• membrane → controls entry',
        '• nucleus holds DNA',
        '• mitochondria → ATP (energy)',
      ])}</body>`,
    );
    await page.locator('section').screenshot({ path: PNG_FIXTURE });

    await page.setContent(
      `<body style="margin:0">${notesHtml('Photosynthesis', [
        '6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂',
        '• happens in chloroplasts',
      ])}${notesHtml('Respiration', ['• glucose + O₂ → ATP', '• in mitochondria'])}</body>`,
    );
    await page.pdf({ path: PDF_FIXTURE, width: '600px', height: '800px', printBackground: true });
  } finally {
    await browser.close();
  }
}
