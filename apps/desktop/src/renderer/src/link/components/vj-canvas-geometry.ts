import type { VjRegion } from '@tb/schema';

export type VjPoint = { x: number; y: number };
export type VjRectangle = VjRegion['destination'];
export type VjHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
export const VJ_BOX_HANDLES: VjHandle[] = [
  { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 },
  { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 }
];

export function vjCanvasSize(width: number, height: number): VjPoint {
  const longest = Math.max(width, height);
  return { x: 100 * width / longest, y: 100 * height / longest };
}

export function vjPointer(event: { clientX: number; clientY: number }, canvas: SVGSVGElement | null): VjPoint | null {
  const matrix = canvas?.getScreenCTM();
  return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
}

export function vjBound(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)) * 10) / 10;
}

export function vjAxisDrag(x: number, y: number, restrict: boolean): VjPoint {
  return { x: restrict && Math.abs(y) > Math.abs(x) ? 0 : x, y: restrict && Math.abs(x) >= Math.abs(y) ? 0 : y };
}

function snapOffset(points: number[], targets: number[]): number {
  let best = Infinity;
  for (const point of points) for (const target of targets) {
    const delta = target - point;
    if (Math.abs(delta) < Math.abs(best)) best = delta;
  }
  return Math.abs(best) <= 1.5 ? best : 0;
}

function interval(start: number, end: number, delta: number, handle: -1 | 0 | 1, moving: boolean, targets: number[]): [number, number] {
  if (moving) {
    if (delta === 0) return [start, end];
    const offset = snapOffset([start + delta, (start + end) / 2 + delta, end + delta], targets);
    const distance = vjBound(delta + offset, -start, 100 - end);
    return [vjBound(start + distance, 0, 100), vjBound(end + distance, 0, 100)];
  }
  const minSize = Math.min(1, end - start);
  if (handle === -1) return [vjBound(start + delta + snapOffset([start + delta], targets), 0, end - minSize), end];
  if (handle === 1) return [start, vjBound(end + delta + snapOffset([end + delta], targets), start + minSize, 100)];
  return [start, end];
}

export function vjDragRectangle(original: VjRectangle, movement: VjPoint, handle: VjHandle | null, nearby: readonly VjRectangle[], snap: boolean): VjRectangle {
  const x = snap ? [0, 50, 100, ...nearby.flatMap(rect => [rect.left, (rect.left + rect.right) / 2, rect.right])] : [];
  const y = snap ? [0, 50, 100, ...nearby.flatMap(rect => [rect.top, (rect.top + rect.bottom) / 2, rect.bottom])] : [];
  const [left, right] = interval(original.left, original.right, movement.x, handle?.x ?? 0, !handle, x);
  const [top, bottom] = interval(original.top, original.bottom, movement.y, handle?.y ?? 0, !handle, y);
  return { left, top, right, bottom };
}
