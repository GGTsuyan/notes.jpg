import { expect, test } from '@playwright/test';
import { SCREENSHOTS_DIR } from './paths';

test('about page: owner intro renders without horizontal overflow', async ({ page }, info) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'Who’s behind this' })).toBeVisible();
  const img = page.getByAltText('Gabriel Suyan in a graduation cap and gown');
  await img.scrollIntoViewIfNeeded();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
  const link = page.getByRole('link', { name: 'Instagram @gabsuyann (opens in a new tab)' });
  await expect(link).toHaveAttribute('href', 'https://www.instagram.com/gabsuyann');
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: `${SCREENSHOTS_DIR}${info.project.name}-about.png`,
    fullPage: true,
  });
});
