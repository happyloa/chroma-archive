import { latest, yearCount, colorCount, unpublished } from './archive-data';
import { expect, test } from './fixtures';

test.use({ reducedMotion: 'reduce' });

test('首頁顯示最新年度色並能進入年度頁', async ({ page }) => {
  await page.goto('/');
  const title = page.locator('#hero-title');
  await expect(title).toContainText(String(latest.year));
  await expect(title).toContainText(latest.colors[0]!.name);
  await page.getByRole('link', { name: `看 ${latest.year} 年度色` }).click();
  await expect(page).toHaveURL(`/years/${latest.year}/`);
  await expect(page.locator('h1')).toContainText(latest.colors[0]!.name);
});

test('典藏頁列出所有年份', async ({ page }) => {
  await page.goto('/archive/');
  await expect(page.getByRole('navigation', { name: '年份' }).getByRole('link')).toHaveCount(
    yearCount,
  );
  await expect(page.locator('section[aria-label="全部年度色"] li')).toHaveCount(yearCount);
});

test('雙色年份顯示兩個顏色的色值', async ({ page }) => {
  await page.goto('/years/2016/');
  await expect(page.locator('h1')).toContainText('Rose Quartz & Serenity');
  await expect(page.locator('#values-title + div dl')).toHaveCount(2);
});

test('複製按鈕把色值寫進剪貼簿並通知螢幕閱讀器', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', '剪貼簿權限只在 Chromium 設定');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/years/2025/');
  const button = page.getByRole('button', { name: /複製 Mocha Mousse HEX #A47864/ });
  await button.click();
  await expect(button).toContainText('已複製');
  await expect(page.locator('#announcer')).toHaveText(/已複製 Mocha Mousse HEX #A47864/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('#A47864');
});

test('年份導覽可用鍵盤操作', async ({ page }) => {
  await page.goto('/years/2020/');
  const current = page.getByRole('navigation', { name: '年份' }).locator('[aria-current="page"]');
  await expect(current).toHaveAttribute('href', '/years/2020/');
  // WebKit 和 Safari 一樣預設不用 Tab 聚焦連結，所以直接聚焦下一個年份再按 Enter
  await current.locator('xpath=../following-sibling::li[1]/a').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/years\/2021\/$/);
});

test('產品實驗室頁預設選取當年度色', async ({ page }) => {
  await page.goto('/years/2019/lab/');
  await expect(page.locator('input[name="c1"]:checked')).toHaveValue('2019-0');
  await expect(page.locator('input[name="p"]:checked')).toHaveValue('chair');
});

test('色彩空間表格列出所有年度色', async ({ page }) => {
  await page.goto('/space/');
  await expect(page.locator('tbody tr')).toHaveCount(colorCount);
});

test('未公布的年份顯示 404 頁', async ({ page }) => {
  const res = await page.goto(unpublished);
  expect(res?.status()).toBe(404);
  await expect(page.locator('h1')).toContainText('這個顏色不在色票裡');
});

test('404 頁的語言切換連到英文首頁，不輸出 canonical 與 hreflang', async ({ page }) => {
  await page.goto(unpublished);
  await expect(page.locator('[data-lang-switch]')).toHaveAttribute('href', '/en/');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  await expect(page.locator('link[rel="alternate"]')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
});

test('沒有 3D 視窗的頁面不載入 three.js', async ({ page }) => {
  const three: string[] = [];
  page.on('request', (r) => {
    if (/\/(Stage|three\.core)\.[^/]+\.js$/.test(r.url())) three.push(r.url());
  });
  await page.goto('/about/');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  expect(three).toEqual([]);
  expect(await page.evaluate(() => window.__chroma!().stageInstances)).toBe(0);
});
