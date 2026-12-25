import { expect, test, type Page } from './fixtures';

// 3D 視窗的輸入處理、閒置時不重畫、載入失敗與 WebGL context 還原

const draws = (page: Page) => page.evaluate(() => window.__chroma!().draws);

/** 等畫面靜止：半秒內沒有再畫新的一格 */
async function expectIdle(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const before = await draws(page);
      await page.waitForTimeout(500);
      return (await draws(page)) - before;
    })
    .toBe(0);
}

/** 捲到時間軸中段並等 3D 畫好 */
async function openTimeline(page: Page): Promise<void> {
  await page.goto('/archive/');
  const timeline = page.locator('[data-view="timeline"]');
  await expect(timeline).toHaveAttribute('data-stage-ready', '');
  await timeline.evaluate((el) => {
    const track = el.parentElement!;
    const top = track.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top + (track.offsetHeight - innerHeight) / 2, behavior: 'instant' });
  });
  await expect(timeline).toHaveAttribute('data-stage-painted', '');
}

test('時間軸靜止時不重畫，捲動後恢復', async ({ page }) => {
  await openTimeline(page);
  await expectIdle(page);
  const before = await draws(page);
  await page.evaluate(() => scrollBy({ top: 200, behavior: 'instant' }));
  await expect.poll(() => draws(page)).toBeGreaterThan(before);
});

test.describe('觸控', () => {
  test.use({ hasTouch: true });

  test('點 3D 時間軸的色卡會進入年度頁', async ({ page }) => {
    await openTimeline(page);
    await expectIdle(page);
    const box = (await page.locator('[data-view="timeline"]').boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/years\/\d{4}\/$/);
  });
});

test('色彩空間拖曳後在色球上放開不換頁，直接點才會', async ({ page }) => {
  await page.goto('/space/');
  const space = page.locator('[data-view="space"]');
  await expect(space).toHaveAttribute('data-stage-painted', '');
  /** 色球會自轉，所以在同一個工作裡找到球的位置並送出整組事件 */
  const press = (dragFrom: number) =>
    space.evaluate((el, offset) => {
      const rect = el.getBoundingClientRect();
      const tooltip = el.querySelector<HTMLElement>('[data-space-tooltip]')!;
      const fire = (type: string, clientX: number, clientY: number) =>
        el.dispatchEvent(
          new (type === 'click' ? MouseEvent : PointerEvent)(type, {
            clientX,
            clientY,
            bubbles: true,
          }),
        );
      for (let y = rect.top + 8; y < rect.bottom; y += 8) {
        for (let x = rect.left + 8; x < rect.right; x += 8) {
          fire('pointermove', x, y);
          if (tooltip.hidden || !/^\d{4} /.test(tooltip.textContent ?? '')) continue;
          fire('pointerdown', x - offset, y);
          fire('pointerup', x, y);
          // 觸控裝置在 click 之前會先離開
          fire('pointerleave', x, y);
          fire('click', x, y);
          return true;
        }
      }
      return false;
    }, dragFrom);

  expect(await press(80)).toBe(true);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/space\/$/);
  expect(await press(0)).toBe(true);
  await expect(page).toHaveURL(/\/years\/\d{4}\/$/);
});

test('捲動慣性不會帶到下一頁', async ({ page }) => {
  await page.goto('/years/2025/');
  await expect(page.locator('[data-view="hero"]')).toHaveAttribute('data-stage-painted', '');
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 2500);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  await page.evaluate(() =>
    document.querySelector<HTMLAnchorElement>('[data-testid="next-year"]')!.click(),
  );
  await expect(page).toHaveURL(/\/years\/2026\/$/);
  await expect(page.locator('#year-title')).toContainText('2026');
  // 原本的慣性約 1 秒內跑完
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('在實驗室的 3D 視窗上滾動滾輪只縮放，不捲動頁面', async ({ page }) => {
  await page.goto('/years/2025/lab/?spin=0');
  const viewport = page.locator('#lab-viewport');
  await expect(viewport).toHaveAttribute('data-stage-painted', '');
  await viewport.hover();
  await expectIdle(page);
  const scroll = await page.evaluate(() => scrollY);
  const before = await draws(page);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => draws(page)).toBeGreaterThan(before);
  await expectIdle(page);
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
});

test('從網址開啟實驗室時只下載指定的模型', async ({ page }) => {
  const models: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/models/')) models.push(new URL(r.url()).pathname);
  });
  await page.goto('/years/2025/lab/?p=vase&spin=0');
  await expect(page.locator('#lab-viewport')).toHaveAttribute('data-stage-painted', '');
  expect(models).toEqual(['/models/vase.glb']);
});

test('模型下載完之前保留替代圖', async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  await page.route('**/models/chair.glb', async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/years/2025/lab/');
    const viewport = page.locator('#lab-viewport');
    await expect(viewport).toHaveAttribute('data-stage-ready', '');
    await expect.poll(() => draws(page)).toBeGreaterThan(0);
    await expect(viewport.locator('svg[data-fallback]')).toBeVisible();
    // 瀏覽器支援 WebGL，只是還在下載，不能說不支援
    await expect(viewport.locator('[data-no-webgl]')).toBeHidden();
    gate.resolve();
    await expect(viewport.locator('svg[data-fallback]')).toBeHidden();
  } finally {
    gate.resolve();
  }
});

test('沒有三角形的 STL 顯示錯誤，不換上空的模型', async ({ page }) => {
  await page.goto('/years/2025/lab/');
  await expect(page.locator('#lab-viewport')).toHaveAttribute('data-stage-ready', '');
  await page.locator('#lab-upload').setInputFiles({
    name: 'empty.stl',
    mimeType: 'model/stl',
    buffer: Buffer.alloc(84),
  });
  await expect(page.locator('#lab-upload-status')).toContainText('沒有');
  await expect(page.locator('#lab-custom-option')).toBeHidden();
});

test('3D 模組下載失敗時不留下空白的 3D 區塊', async ({ page }) => {
  await page.route('**/_astro/TimelineView.*.js', (route) => route.abort());
  await page.goto('/archive/');
  await expect(page.locator('html')).toHaveAttribute('data-webgl', 'off');
  await expect(page.locator('[data-view="timeline"]')).toBeHidden();
});

test('網址列收合讓 innerHeight 變小時，3D 不會被拉伸', async ({ page }) => {
  // 模擬手機：100vh 的 canvas 比 window.innerHeight 高
  await page.addInitScript(() => {
    const full = innerHeight;
    Object.defineProperty(window, 'innerHeight', { get: () => full - 120 });
  });
  await page.goto('/years/2025/');
  await expect(page.locator('[data-view="hero"]')).toHaveAttribute('data-stage-painted', '');
  const scale = await page.locator('#stage').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    return {
      x: canvas.width / canvas.clientWidth,
      y: canvas.height / canvas.clientHeight,
    };
  });
  expect(scale.y).toBeCloseTo(scale.x, 2);
});

test('WebGL context 還原後重新畫出 3D，保留匯入的模型', async ({ page }) => {
  await page.goto('/years/2025/lab/?p=vase&spin=0');
  const viewport = page.locator('#lab-viewport');
  await expect(viewport).toHaveAttribute('data-stage-painted', '');
  await page.locator('#lab-upload').setInputFiles({
    name: 'triangle.obj',
    mimeType: 'model/obj',
    buffer: Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'),
  });
  await expect(page.locator('#lab-upload-status')).toContainText('已載入 triangle.obj');
  await expectIdle(page);
  // 視窗被重建的話會再發出這個事件，匯入的模型也會不見
  await viewport.evaluate((el) =>
    el.addEventListener('stage:view-ready', () => el.setAttribute('data-rebuilt', '')),
  );
  await page.locator('#stage').evaluate(async (el) => {
    const gl = (el as HTMLCanvasElement).getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    const lost = new Promise((r) => el.addEventListener('webglcontextlost', r, { once: true }));
    ext.loseContext();
    await lost;
    await new Promise((r) => setTimeout(r, 0));
    const restored = new Promise((r) =>
      el.addEventListener('webglcontextrestored', r, { once: true }),
    );
    ext.restoreContext();
    await restored;
  });
  // context 還原時 three.js 的計數會歸零，有重畫才會大於 0
  await expect.poll(() => draws(page)).toBeGreaterThan(0);
  await expect(viewport).not.toHaveAttribute('data-rebuilt', '');
  await expect(page.locator('input[name="p"]:checked')).toHaveValue('custom');
  expect(await page.evaluate(() => window.__chroma!())).toMatchObject({
    stageInstances: 1,
    views: 1,
  });
});

test('英文頁不下載中文字型', async ({ page }) => {
  const fonts: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'font') fonts.push(r.url());
  });
  for (const path of ['/en/', '/en/years/2025/', '/en/years/2025/lab/', '/en/zima/']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
  }
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.filter((url) => url.includes('-tc-'))).toEqual([]);
});
