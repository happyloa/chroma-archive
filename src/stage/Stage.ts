import {
  NeutralToneMapping,
  NoToneMapping,
  SRGBColorSpace,
  VSMShadowMap,
  WebGLRenderer,
} from 'three';
import { onTick } from '../app/ticker';
import { FpsGuard, TIERS, detectTier, lowerTier, type Tier } from './quality';
import type { StageContext, StageView, ViewFactory, ViewKind, ViewReadyDetail } from './types';

/** data-view 對應的工廠，延遲載入 */
const REGISTRY: Record<ViewKind, () => Promise<ViewFactory>> = {
  product: () => import('./views/ProductView').then((m) => m.createProductView),
  hero: () => import('./views/HeroView').then((m) => m.createHeroView),
  timeline: () => import('./views/TimelineView').then((m) => m.createTimelineView),
  space: () => import('./views/SpaceView').then((m) => m.createSpaceView),
};

/**
 * 全站共用的 WebGL 舞台。canvas 透過 transition:persist 跨頁保留，
 * renderer 只建立一次；每頁的 3D 視窗在 mount 時建立、unmount 時釋放。
 */
export class Stage {
  static instances = 0;
  private static current: Stage | null = null;

  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGLRenderer;
  private tier: Tier;
  private readonly views = new Map<HTMLElement, StageView>();
  private readonly visible = new Set<HTMLElement>();
  private readonly seen = new WeakSet<StageView>();
  private observer: IntersectionObserver | null = null;
  /** 還沒建立的視窗，捲近時才建立 */
  private lazy: IntersectionObserver | null = null;
  private running = true;
  private reducedMotion = false;
  private mountToken = 0;
  /** WebGL context 剛還原，下一格要通知視窗並重畫 */
  private contextRestored = false;
  private readonly fps = new FpsGuard(() => this.downgrade());
  /** 上一次繪製時各視窗的位置；位置變了（捲動、版面改變）就要重畫 */
  private drawn = new Map<StageView, DOMRect>();
  /** canvas 尺寸改變、換頁等情況，下一格一定要重畫 */
  private forceDraw = true;
  private resizePending = false;
  private downgradePending = false;
  private readonly stopTick: () => void;
  /** canvas 尺寸變化時更新 renderer，節流 100 毫秒 */
  private resizeTimer = 0;
  private readonly resizeObserver = new ResizeObserver(() => {
    if (this.resizeTimer) return;
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = 0;
      this.resizePending = true;
    }, 100);
  });
  frames = 0;

  static get(canvas: HTMLCanvasElement): Stage {
    if (Stage.current && Stage.current.canvas === canvas) return Stage.current;
    // canvas 被換掉代表 persist 失效；釋放舊的 renderer，避免洩漏
    Stage.current?.dispose();
    Stage.current = new Stage(canvas);
    return Stage.current;
  }

  private constructor(canvas: HTMLCanvasElement) {
    Stage.instances += 1;
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    // shader 錯誤檢查會同步等編譯結果，只在開發時開啟
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    // Khronos PBR Neutral：盡量保留產品的原色，色票顏色才不會被洗淡
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.setClearColor(0x000000, 0);
    // 每個視窗的背景由下面的 render 自己清除（見 StageView.clearColor）
    this.renderer.autoClear = false;
    // 柔和陰影
    this.renderer.shadowMap.type = VSMShadowMap;
    this.tier = detectTier(this.renderer);
    this.applyTier();

    this.resizeObserver.observe(canvas);
    // three.js 的監聽器在建構時已經註冊，會先重建自己的 GL 狀態
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.stopTick = onTick(this.render);
  }

  get context(): StageContext {
    return {
      renderer: this.renderer,
      tier: this.tier,
      settings: TIERS[this.tier],
      reducedMotion: this.reducedMotion,
    };
  }

  get viewCount(): number {
    return this.views.size;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    for (const v of this.views.values()) v.setReducedMotion(reduced);
  }

  /** 觀察這一頁需要繪製的視窗，捲近時才建立。 */
  mount(els: Iterable<HTMLElement>): void {
    const token = ++this.mountToken;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement;
          if (e.isIntersecting) {
            this.visible.add(el);
            const view = this.views.get(el);
            if (view && !this.seen.has(view)) {
              this.seen.add(view);
              view.onFirstVisible?.();
            }
          } else this.visible.delete(el);
        }
      },
      { rootMargin: '10% 0px' },
    );

    // 離畫面一個視窗高度以內才建立；更遠的（例如年度頁下方的設計發想）捲近時才建立，進站時不必一次付出成本
    this.lazy = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          this.lazy?.unobserve(e.target);
          this.create(e.target as HTMLElement, token).catch((error: unknown) => {
            console.error('3D 視窗建立失敗，改用靜態內容', error);
            if (token === this.mountToken) document.documentElement.dataset.webgl = 'off';
          });
        }
      },
      { rootMargin: '100% 0px' },
    );
    for (const el of els) {
      if (!REGISTRY[el.dataset.view as ViewKind]) continue;
      this.lazy.observe(el);
    }
  }

  private async create(el: HTMLElement, token: number): Promise<void> {
    const factory = await REGISTRY[el.dataset.view as ViewKind]();
    // 載入期間使用者已經換頁，就不再建立
    if (token !== this.mountToken) return;
    const view = await factory(el, this.context);
    // 先平行編譯 shader 再開始繪製，第一格才不會同步等編譯（行動裝置上會卡住主執行緒）
    await this.renderer.compileAsync(view.scene, view.camera).catch(() => undefined);
    if (token !== this.mountToken) {
      view.dispose();
      return;
    }
    this.views.set(el, view);
    this.observer?.observe(el);
    el.dataset.stageReady = '';
    el.dispatchEvent(
      new CustomEvent<ViewReadyDetail>('stage:view-ready', { detail: { view }, bubbles: true }),
    );
  }

  /** 換頁前呼叫：釋放這一頁的 3D 視窗 */
  unmount(): void {
    this.mountToken += 1;
    this.observer?.disconnect();
    this.observer = null;
    this.lazy?.disconnect();
    this.lazy = null;
    for (const [el, view] of this.views) {
      view.dispose();
      // 元素可能還在頁面上（例如中途切換動態偏好時重建），拿掉就緒標記，靜態替代內容才會回來
      delete el.dataset.stageReady;
      delete el.dataset.stagePainted;
      el.removeAttribute('aria-busy');
    }
    this.fps.reset();
    this.downgradePending = false;
    this.views.clear();
    this.drawn.clear();
    this.visible.clear();
    this.renderer.clear();
    this.forceDraw = true;
  }

  private applyTier(): void {
    const settings = TIERS[this.tier];
    this.resizePending = true;
    this.renderer.shadowMap.enabled = settings.shadows;
    this.canvas.dataset.tier = this.tier;
  }

  private downgrade(): void {
    const next = lowerTier(this.tier);
    if (next === this.tier) return;
    // 改變像素比會清空 canvas，留到下一格繪製前再套用。
    this.downgradePending = true;
  }

  private resize = (): void => {
    // 用 canvas 自己的尺寸，不用 window.innerHeight：手機網址列收合時後者會變，100vh 的 canvas 不會，
    // 兩者不一致時 3D 會被拉伸，和頁面上的位置對不起來
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const dpr = Math.min(window.devicePixelRatio, TIERS[this.tier].maxDpr);
    this.resizePending = false;
    if (
      this.renderer.getPixelRatio() === dpr &&
      this.canvas.width === Math.floor(w * dpr) &&
      this.canvas.height === Math.floor(h * dpr)
    )
      return;
    this.renderer.setDrawingBufferSize(w, h, dpr);
    this.forceDraw = true;
  };

  private onVisibility = (): void => {
    this.running = document.visibilityState === 'visible';
    this.fps.reset();
    this.forceDraw = true;
  };

  /** three.js 會自己重新上傳幾何與貼圖；等所有監聽器都跑完，下一格再處理其餘的部分 */
  private onContextRestored = (): void => {
    this.contextRestored = true;
  };

  /**
   * 每一格：先更新看得到的視窗，再決定要不要重畫。
   * 沒有任何變化時整格跳過，連清除都不做：WebGL canvas 這一格沒有被畫過，瀏覽器就繼續顯示上一格，
   * 例如實驗室關掉自轉後放著不動、或換到沒有 3D 的頁面時，GPU 不必每秒清 60 次全螢幕。
   * 只要有一個視窗要重畫，就清掉整個 canvas、全部重畫（preserveDrawingBuffer 為 false，
   * 上一格的內容在畫新的一格時不保證還在）。
   */
  private render = (time: number, delta: number): void => {
    if (!this.running) return;
    this.frames += 1;
    if (this.downgradePending) {
      this.downgradePending = false;
      this.tier = lowerTier(this.tier);
      this.applyTier();
      this.forceDraw = true;
    }
    if (this.contextRestored) {
      this.contextRestored = false;
      for (const view of this.views.values()) view.onContextRestored?.();
      this.forceDraw = true;
    }
    if (this.resizePending) this.resize();
    const r = this.renderer;
    const h = this.canvas.clientHeight;

    const targets: { view: StageView; rect: DOMRect }[] = [];
    let dirty = this.forceDraw;
    for (const el of this.visible) {
      const view = this.views.get(el);
      if (!view) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > h || rect.width === 0 || rect.height === 0) continue;
      view.resize(rect.width, rect.height);
      view.update(time, delta);
      const last = this.drawn.get(view);
      if (
        (view.needsRender?.() ?? true) ||
        !last ||
        last.left !== rect.left ||
        last.top !== rect.top ||
        last.width !== rect.width ||
        last.height !== rect.height
      ) {
        dirty = true;
      }
      targets.push({ view, rect });
    }
    // 有視窗離開畫面：它上一格的內容要清掉
    if (targets.length !== this.drawn.size) dirty = true;
    if (!dirty) return;

    this.forceDraw = false;
    this.drawn = new Map();
    r.setScissorTest(false);
    r.setClearColor(0x000000, 0);
    r.clear();
    if (!targets.length) return;

    r.setScissorTest(true);
    for (const { view, rect } of targets) {
      const y = h - rect.bottom;
      r.setViewport(rect.left, y, rect.width, rect.height);
      r.setScissor(rect.left, y, rect.width, rect.height);
      r.setScissorTest(true);
      if (view.clearColor) {
        r.setClearColor(view.clearColor, 1);
        r.clear();
      } else {
        r.clearDepth();
      }
      view.beforeRender?.(r);
      r.render(view.scene, view.camera);
      // 視窗初始化後還得等可見性通知。第一格畫好才讓靜態背景退場；模型還在下載時先留著替代圖。
      if (!view.el.hasAttribute('data-stage-painted') && (view.isReady?.() ?? true))
        view.el.dataset.stagePainted = '';
      this.drawn.set(view, rect);
    }
    r.setScissorTest(false);
    this.fps.sample(delta);
  };

  private dispose(): void {
    this.stopTick();
    this.unmount();
    this.resizeObserver.disconnect();
    window.clearTimeout(this.resizeTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.dispose();
  }
}
