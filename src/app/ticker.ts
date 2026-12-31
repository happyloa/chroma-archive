import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { onMotionChange, prefersReducedMotion } from './motion';

gsap.registerPlugin(ScrollTrigger);

type Callback = (time: number, delta: number) => void;

let lenis: Lenis | null = null;
const callbacks = new Set<Callback>();

/**
 * GSAP ticker 是全站唯一的時鐘。
 * 模組只會執行一次，重複呼叫 initTicker 不會重複註冊。
 */
export function initTicker(): Lenis {
  if (lenis) return lenis;

  // 減少動態效果時保留原生捲動，不做平滑；瀏覽中途切換設定也要跟著改
  lenis = new Lenis({ autoRaf: false, smoothWheel: !prefersReducedMotion() });
  onMotionChange((reduced) => {
    if (lenis) lenis.options.smoothWheel = !reduced;
  });
  lenis.on('scroll', ScrollTrigger.update);

  gsap.ticker.add((time, deltaTime) => {
    lenis?.raf(time * 1000);
    for (const cb of callbacks) cb(time, deltaTime / 1000);
  });
  gsap.ticker.lagSmoothing(0);
  // 換頁前停掉還沒跑完的平滑捲動，否則新頁面會被捲到上一頁的目標位置
  document.addEventListener('astro:before-swap', () => lenis?.reset());
  // 首次載入由 ScrollTrigger 的 load 監聽器量測，站內換頁才需要手動更新。
  document.addEventListener('astro:page-load', () => {
    lenis?.resize();
    if (window.__chromaNavigated) ScrollTrigger.refresh();
  });

  return lenis;
}

export function onTick(cb: Callback): () => void {
  callbacks.add(cb);
  return () => callbacks.delete(cb);
}

export function tickerCallbackCount(): number {
  return callbacks.size;
}
