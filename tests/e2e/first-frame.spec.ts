import { expect, test } from './fixtures';

test('主視覺第一次繪製之前保留靜態背景', async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const hero = document.querySelector('[data-view="hero"]');
      if (!hero || window.__chroma?.().draws) return;
      if (getComputedStyle(hero).backgroundColor === 'rgba(0, 0, 0, 0)') {
        document.documentElement.dataset.earlyClear = 'true';
      }
    });
    observer.observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-stage-ready', 'data-stage-painted'],
    });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-webgl', /^(on|off)$/);
  test.skip((await page.locator('html').getAttribute('data-webgl')) !== 'on', '需要 WebGL');
  await expect(page.locator('[data-view="hero"]')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  expect(await page.evaluate(() => window.__chroma?.().draws)).toBeGreaterThan(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-early-clear', 'true');
});

test('減少動態效果時略過舞台，恢復動態後才載入', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__chroma?.().pageLoads)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__chroma?.().stageInstances)).toBe(0);
  expect(await page.evaluate(() => window.__chromaWebgl)).toBeUndefined();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => page.evaluate(() => window.__chromaWebgl)).toBeDefined();
  test.skip((await page.locator('html').getAttribute('data-webgl')) !== 'on', '需要 WebGL');
  await expect(page.locator('[data-view="hero"]')).toHaveAttribute('data-stage-painted', '');
});
