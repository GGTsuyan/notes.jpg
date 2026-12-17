import { expect, test } from '@playwright/test';
import { SCREENSHOTS_DIR } from './paths';

for (const [path, heading] of [
  ['/about', 'Good to know'],
  ['/about/privacy', 'Where your notes go'],
  ['/about/maker', 'Who’s behind this'],
] as const) {
  test(`about page ${path}: renders without horizontal overflow`, async ({ page }, info) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `${SCREENSHOTS_DIR}${info.project.name}-about-${path.split('/')[2] ?? 'good'}.png`,
      fullPage: true,
    });
  });
}

test('about page: tabs navigate; maker page has photo and Instagram link', async ({ page }) => {
  await page.goto('/about');
  await page.getByRole('link', { name: 'Who’s behind this' }).click();
  await expect(page).toHaveURL(/\/about\/maker$/);
  const img = page.getByAltText('Gabriel Suyan in a graduation cap and gown');
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
  const link = page.getByRole('link', { name: 'Instagram @gabsuyann (opens in a new tab)' });
  await expect(link).toHaveAttribute('href', 'https://www.instagram.com/gabsuyann');
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('link', { name: 'Your privacy' }).click();
  await expect(page.getByText(/sent to Google’s Gemini API/)).toBeVisible();
});
