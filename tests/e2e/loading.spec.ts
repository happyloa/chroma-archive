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

test('首頁不必等所有資源到齊才開始繪製，load 後也不會重建', async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  await page.route('**/slow-image.svg', async (route) => {
    await gate.promise;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    });
  });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const image = new Image();
      image.hidden = true;
      image.src = '/slow-image.svg';
      document.body.append(image);
    });
  });
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-webgl', /^(on|off)$/);
    test.skip((await page.locator('html').getAttribute('data-webgl')) !== 'on', '需要 WebGL');
    await expect(page.locator('[data-view="hero"]')).toHaveAttribute('data-stage-painted', '');
    expect(await page.evaluate(() => document.readyState)).toBe('interactive');
  } finally {
    gate.resolve();
  }
  await page.waitForLoadState('load');
  expect(await page.evaluate(() => window.__chroma?.())).toMatchObject({
    pageLoads: 1,
    stageInstances: 1,
    views: 1,
    tickerCallbacks: 1,
  });
});

test('跨年度換頁只下載對應的補充字型', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fonts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font') fonts.push(request.url());
  });
  await page.goto('/years/2025/');
  await page.evaluate(() => document.fonts.ready);
  expect(fonts.some((url) => url.includes('-tc-2024.'))).toBe(true);
  await page.getByTestId('next-year').click();
  await expect(page).toHaveURL(/\/years\/2026\/$/);
  await expect(page.locator('[data-testid="next-year"]')).toHaveAttribute('href', '/years/2027/');
  await page.evaluate(() => document.fonts.ready);
  expect(fonts.some((url) => url.includes('-tc-2026.'))).toBe(true);
  expect(fonts.filter((url) => url.includes('-tc-more.'))).toEqual([]);
});

test('瀏覽器不支援背景畫布時仍能顯示年度頁', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'OffscreenCanvas', { value: undefined }),
  );
  await page.goto('/years/2025/');
  await expect(page.locator('html')).toHaveAttribute('data-webgl', /^(on|off)$/);
  await expect(page.locator('#year-title')).toBeVisible();
  if ((await page.locator('html').getAttribute('data-webgl')) === 'on') {
    await expect(page.locator('[data-view="hero"]')).toHaveAttribute('data-stage-painted', '');
  }
});

test('手機捲到年度頁下方時，配色和產品都能顯示', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/years/2016/');
  const palette = page.locator('[aria-labelledby="palette-title"] figure').last();
  // WebKit 的自動化捲動會忽略尚未排版的子元素，改用瀏覽器原生捲動。
  await palette.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(palette).toBeInViewport();
  const product = page.locator('[data-view="product"]').first();
  await product.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(product).toBeInViewport();
  await expect(page.locator('html')).toHaveAttribute('data-webgl', /^(on|off)$/);
  if ((await page.locator('html').getAttribute('data-webgl')) === 'on') {
    await expect(product).toHaveAttribute('data-stage-painted', '');
  }
  await page.getByTestId('next-year').click();
  await expect(page).toHaveURL(/\/years\/2017\/$/);
  await expect(page.locator('#year-title')).toBeInViewport();
});
