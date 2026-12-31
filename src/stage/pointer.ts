import type { Vector2 } from 'three';

/** 滑鼠位置換算成 raycaster 用的座標（-1 到 1），寫進 pointer；回傳元素目前的位置 */
export function setPointer(event: MouseEvent, el: HTMLElement, pointer: Vector2): DOMRect {
  const rect = el.getBoundingClientRect();
  pointer.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
  return rect;
}
