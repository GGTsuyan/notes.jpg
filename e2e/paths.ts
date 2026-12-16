import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Generated at test time by global-setup (gitignored). */
export const FIXTURES_DIR = here('./fixtures/');
export const PNG_FIXTURE = here('./fixtures/notes-page.png');
export const PDF_FIXTURE = here('./fixtures/notes-2-pages.pdf');
/** Screenshots for manual design review (gitignored). */
export const SCREENSHOTS_DIR = here('./screenshots/');
/** Offline study-guide files rendered by server/scripts/render-fixtures.ts (gitignored). */
export const HTML_FIXTURES_DIR = here('./fixtures/html/');
export const SERVER_DIR = here('../server/');

/**
 * Firefox logs this console error for every notes.jpg opened as HTML: the JPEG/PDF/ZIP bytes
 * hidden inside HTML comments are not valid UTF-8. It is cosmetic (comments render nothing, the
 * app's text is valid UTF-8) and unavoidable for a polyglot, so tests ignore exactly this text.
 */
export function isPolyglotEncodingNotice(text: string): boolean {
  return /byte stream was erroneous according to the character encoding that was declared/.test(
    text,
  );
}

/** Chromium and WebKit report file:// navigations as Playwright `request` events; Firefox doesn't. */
export function reportsFileRequests(browserName: string): boolean {
  return browserName !== 'firefox';
}

/**
 * Screenshot of a page that runs under the study guide's strict CSP. In WebKit, Playwright's
 * screenshot injects a <style> (caret/animation control) that the page's CSP refuses — a console
 * error and a CSP violation caused by the test harness, not the app. Those pages are therefore
 * not screenshotted in WebKit (Chromium/Firefox still produce the design screenshots).
 */
export async function guideScreenshot(
  page: Page,
  options: Parameters<Page['screenshot']>[0],
): Promise<void> {
  if (page.context().browser()?.browserType().name() === 'webkit') return;
  await page.screenshot(options);
}
