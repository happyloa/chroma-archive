import { expect, test } from './fixtures';

/*
 * a11y.spec.ts 固定在減少動態下掃描，標題拆字動畫（src/app/reveal.ts）不會執行，
 * 這裡用預設動態偏好補測：動畫跑起來之後標題語意還在，鍵盤焦點框看得見。
 */
test.use({ reducedMotion: 'no-preference' });

const pages = [
  '/',
  '/archive/',
  '/space/',
  '/about/',
  '/zima/',
  '/years/2025/',
  '/en/',
  '/en/about/',
];

for (const path of pages) {
  test(`${path} 拆字動畫之後標題仍在無障礙樹裡`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('[data-split-label]').first()).toBeAttached();
    // getByRole 不會比對被 aria-hidden 的元素
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    const hidden = await page.evaluate(() =>
      [...document.querySelectorAll('h1, h2, h3')]
        .filter((h) => h.closest('[aria-hidden="true"]') && !h.closest('#stage'))
        .map((h) => h.textContent?.trim()),
    );
    expect(hidden).toEqual([]);
    // 拆字的內容隱藏、旁邊有同文字的替身，標題的名稱不是空的
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(/\S/);
  });
}

const parse = (rgb: string) => rgb.match(/\d+/g)!.slice(0, 3).map(Number);
const luminance = (rgb: string) => {
  const [r, g, b] = parse(rgb).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

test('典藏頁色票的鍵盤焦點框和頁面底色對比至少 3:1', async ({ page }) => {
  await page.goto('/archive/');
  await page.keyboard.press('Tab');
  const swatch = page.locator('main a.group').first();
  await swatch.focus();
  const { outline, background } = await swatch.evaluate((el) => ({
    outline: getComputedStyle(el).outlineColor,
    background: getComputedStyle(document.body).backgroundColor,
  }));
  expect(contrast(outline, background)).toBeGreaterThanOrEqual(3);
});

test('實驗室每一組選項的鍵盤焦點框都看得見，包含已選取的項目', async ({ page }) => {
  // 喇叭有輔色零件，輔色欄位才不會被停用
  await page.goto('/years/2025/lab/?p=speaker');
  await expect(page.locator('#lab-viewport')).toHaveAttribute('data-stage-ready', '');
  await expect(page.locator('fieldset[data-slot="accent"]')).toBeEnabled();
  await page.keyboard.press('Tab');
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // 場景、鏡頭、產品、表面處理、主色、輔色、燈光各取已選取的那一個
  for (const name of ['s', 'cam', 'p', 'f', 'c1', 'c2', 'l']) {
    const input = page.locator(`input[name="${name}"]:checked`);
    await input.focus();
    // label 有 transition-colors，焦點框的顏色會漸變，所以輪詢到穩定。沒有實線、寬度不到 2px 當成 0
    const ratio = async () => {
      const s = await input.evaluate((el) => {
        const cs = getComputedStyle(el.closest('label')!);
        return {
          style: cs.outlineStyle,
          width: parseFloat(cs.outlineWidth),
          color: cs.outlineColor,
        };
      });
      return s.style === 'solid' && s.width >= 2 ? contrast(s.color, background) : 0;
    };
    await expect.poll(ratio, { message: `${name} 的焦點框` }).toBeGreaterThanOrEqual(3);
  }
  const exportButton = page.locator('#lab-export');
  await expect(exportButton).toBeEnabled();
  await exportButton.focus();
  const color = await exportButton.evaluate((el) => getComputedStyle(el).outlineColor);
  expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
});

test('跳過連結的焦點框兩側都有顏色，落在中間色的年度 Hero 上也看得見', async ({ page }) => {
  // 2027 的水色和淺色框只有 1.6:1，外框單靠淺色會看不見，要有深色的內圈
  await page.goto('/years/2027/');
  await page.keyboard.press('Tab');
  const skip = page.locator('a[href="#content"]');
  await skip.focus();
  await expect(skip).toBeFocused();
  const { outline, shadow } = await skip.evaluate((el) => {
    const s = getComputedStyle(el);
    return { outline: s.outlineColor, shadow: s.boxShadow };
  });
  // 3D 就緒後 Hero 的背景是透明的，畫面上的底色是 canvas 畫出來的年度色（--coty）
  const coty = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--coty').trim(),
  );
  const hero = `rgb(${[1, 3, 5].map((i) => parseInt(coty.slice(i, i + 2), 16)).join(', ')})`;
  const inner = shadow.match(/rgb\([^)]*\)/)?.[0];
  expect(inner, '內圈的深色陰影').toBeTruthy();
  // 淺色外框對深色頁面、深色內圈對中間色 Hero，至少有一側對比 3:1 以上
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(contrast(outline, bodyBg)).toBeGreaterThanOrEqual(3);
  expect(contrast(inner!, hero)).toBeGreaterThanOrEqual(3);
});
