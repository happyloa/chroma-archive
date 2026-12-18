import { expect, test } from './fixtures';

test('首屏提早下載共用腳本，減少動態效果時不下載舞台', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const links = await page
    .locator('link[rel="modulepreload"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('href')));
  expect(links.some((link) => link?.includes('/client.'))).toBe(true);
  expect(links.some((link) => link?.includes('/Stage.'))).toBe(false);
  const urls = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((r) => r.name),
  );
  expect(urls.some((url) => url.includes('/Stage.'))).toBe(false);
  expect(urls.filter((url) => url.endsWith('.woff2')).length).toBeLessThanOrEqual(5);
});

test('腳本晚到時，已經出現的標題不會重新隱藏', async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  await page.route('**/Base.*.js', async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('#preloader')).toHaveCount(0);
    await expect(page.locator('#hero-title [data-split]').first()).toBeVisible();
    expect(await page.evaluate(() => typeof window.__chroma)).toBe('undefined');
    await page.evaluate(() => {
      const title = document.querySelector('#hero-title')!;
      new MutationObserver(() => {
        for (const el of title.querySelectorAll('div')) {
          if (Number(getComputedStyle(el).opacity) < 0.9)
            title.setAttribute('data-hidden-again', '');
        }
      }).observe(title, { subtree: true, attributes: true, attributeFilter: ['style'] });
    });
  } finally {
    gate.resolve();
  }
  await expect(
    page.locator('#hero-title [data-split-exit]').first().locator('div').first(),
  ).toBeVisible();
  await expect(page.locator('#hero-title')).not.toHaveAttribute('data-hidden-again', '');
});
