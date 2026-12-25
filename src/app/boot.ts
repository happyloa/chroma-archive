import type { Stage } from '../stage/Stage';
import { warmGraphics } from './graphics';
import { initCopy } from './copy';
import { initCursor } from './cursor';
import { cleanupReveal, initReveal } from './reveal';
import { initSortTable } from './sortTable';
import { initTransitions } from './transitions';
import { initLab } from './lab';
import { initMotion, onMotionChange, prefersReducedMotion } from './motion';
import { initTicker, tickerCallbackCount } from './ticker';

/**
 * 瀏覽器端進入點。Astro 打包後的模組 script 在 ClientRouter 換頁時不會重新執行，
 * 全站共用的事件只註冊一次，每頁的視窗與動畫由 initPage 處理。
 */
initMotion();
initTicker();
initCopy();
initCursor();
initTransitions();
initSortTable();

let stage: Stage | null = null;
let StageClass: typeof Stage | null = null;
let pageLoads = 0;
let mountToken = 0;

async function mountStage(): Promise<void> {
  const token = ++mountToken;
  const canvas = document.getElementById('stage');
  const main = document.querySelector('main');
  if (!(canvas instanceof HTMLCanvasElement) || !main) return;
  // 靜態模式只載入互動視窗，例如產品實驗室。
  const staticOnly = prefersReducedMotion() || document.documentElement.dataset.lite === 'on';
  const selector = staticOnly ? '[data-view]:not([data-motion-only])' : '[data-view]';
  const views = main.querySelectorAll<HTMLElement>(selector);
  if (!views.length) return;

  // 先讓瀏覽器畫出首屏，再建立可能同步等待 GPU 的 WebGL context。
  if (window.__chromaWebgl === undefined && views[0]?.dataset.view === 'hero') {
    await Promise.all([
      warmGraphics(),
      new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    ]);
    if (token !== mountToken || !main.isConnected) return;
  }
  if (!window.__chromaInitWebgl()) return;
  if (window.__chromaLite && !main.querySelector('[data-view]:not([data-motion-only])')) return;

  // three.js 延遲載入，不算進首頁初始 JS 預算
  if (!StageClass) {
    // 第一次載入：等瀏覽器閒置（最多 1.2 秒）才載入 three.js、建立 3D，首屏文字先畫出來
    await new Promise<void>((resolve) =>
      'requestIdleCallback' in window
        ? requestIdleCallback(() => resolve(), { timeout: 1200 })
        : setTimeout(resolve, 300),
    );
    if (token !== mountToken || !main.isConnected) return;
    // 首屏模組和 renderer 同時下載，不必等建立舞台、收到可見性通知後才開始。
    const kind = views[0]?.dataset.view;
    const [{ Stage }] = await Promise.all([
      import('../stage/Stage'),
      kind === 'hero'
        ? import('../stage/views/HeroView')
        : kind === 'space'
          ? import('../stage/views/SpaceView')
          : kind === 'timeline'
            ? import('../stage/views/TimelineView')
            : undefined,
    ]);
    StageClass = Stage;
    // 把模組解析和 WebGL 初始化拆成兩個工作，讓瀏覽器先處理輸入和繪製。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  // 等待期間已經換頁：新頁面的 mountStage 會處理，舊的 <main> 不再建立
  if (token !== mountToken || !main.isConnected) return;
  stage = StageClass.get(canvas);
  stage.setReducedMotion(prefersReducedMotion());
  stage.mount(views);
}

/** 3D 模組下載失敗（網路不穩、部署後舊檔案已移除）時改用靜態內容，不留下空白的 3D 區塊 */
function startStage(): void {
  const main = document.querySelector('main');
  mountStage().catch((error: unknown) => {
    console.error('3D 載入失敗，改用靜態內容', error);
    // 已經換頁的話不影響新頁面
    if (main?.isConnected) document.documentElement.dataset.webgl = 'off';
  });
}

// Zima Blue 彩蛋：色彩空間的隱藏球發出這個事件，動畫程式第一次觸發時才載入
document.addEventListener('chroma:zima', () => {
  void import('./zima').then((m) => m.openZimaReveal());
});

// 首次進站的 astro:page-load 會等到 window.load，字型慢時會連帶卡住 3D。
// 同一個 main 只初始化一次，後續換頁則由 Astro 通知。
let activeMain: HTMLElement | null = null;
function initPage(): void {
  const main = document.querySelector('main');
  if (!main || main === activeMain) return;
  activeMain = main;
  pageLoads += 1;
  initReveal();
  initLab();
  startStage();
}

document.addEventListener('astro:page-load', initPage);
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPage, { once: true });
} else {
  initPage();
}

document.addEventListener('astro:before-swap', cleanupReveal);
document.addEventListener('astro:before-swap', () => stage?.unmount());
// 瀏覽中途切換動態偏好：重建這一頁的 3D 視窗，靜態替代內容與 3D 互換
onMotionChange((reduced) => {
  if (reduced) {
    cleanupReveal();
    document.getElementById('preloader')?.remove();
  }
  // 實驗室只有互動視窗，保留已匯入的模型、鏡頭和零件配色。
  if (stage && document.getElementById('lab-viewport')) {
    stage.setReducedMotion(reduced);
    return;
  }
  stage?.unmount();
  startStage();
});

declare global {
  interface Window {
    /** Base layout 的 inline script 在首次繪製前寫入的旗標 */
    __chromaInitWebgl: () => boolean;
    __chromaWebgl?: boolean;
    __chromaLite?: boolean;
    __chromaForceFull?: boolean;
    __chromaNavigated?: boolean;
    __chromaHeadInit?: boolean;
    __chroma?: () => {
      stageInstances: number;
      pageLoads: number;
      tickerCallbacks: number;
      frames: number;
      sameCanvas: boolean;
      views: number;
      geometries: number;
      textures: number;
      programs: number;
      /** renderer 實際畫過幾次（畫面沒變化時 Stage 不畫） */
      draws: number;
    };
  }
}

// 偵錯資訊，e2e 測試會讀取
window.__chroma = () => ({
  stageInstances: StageClass?.instances ?? 0,
  pageLoads,
  tickerCallbacks: tickerCallbackCount(),
  frames: stage?.frames ?? 0,
  sameCanvas: stage?.canvas === document.getElementById('stage'),
  views: stage?.viewCount ?? 0,
  geometries: stage?.renderer.info.memory.geometries ?? 0,
  textures: stage?.renderer.info.memory.textures ?? 0,
  programs: stage?.renderer.info.programs?.length ?? 0,
  draws: stage?.renderer.info.render.frame ?? 0,
});
