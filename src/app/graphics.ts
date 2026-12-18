import GraphicsProbe from './graphics.worker?worker&inline';

let pending: Promise<void> | undefined;

// 冷啟動時，第一次 getContext 可能同步等候 GPU 程序數百毫秒。
// 讓 worker 先建立極小的 context，真正的畫布仍由 Stage 持有。
export function warmGraphics(): Promise<void> {
  if (pending) return pending;
  pending = new Promise<void>((resolve) => {
    if (typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') {
      resolve();
      return;
    }
    try {
      const worker = new GraphicsProbe();
      const finish = () => {
        clearTimeout(timer);
        worker.terminate();
        resolve();
      };
      const timer = setTimeout(finish, 1200);
      worker.onmessage = finish;
      worker.onerror = (event) => {
        event.preventDefault();
        finish();
      };
    } catch {
      // CSP 或瀏覽器限制 worker 時，沿用主畫布的 WebGL 檢查。
      resolve();
    }
  });
  return pending;
}
