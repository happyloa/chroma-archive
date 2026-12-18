// Worker 結束時釋放這個暫用的 context。
const canvas = new OffscreenCanvas(1, 1);
const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' });
self.postMessage(!!gl);
export {};
