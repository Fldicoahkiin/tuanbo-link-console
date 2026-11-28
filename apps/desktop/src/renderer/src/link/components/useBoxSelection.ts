import { useEffect, type PointerEvent } from 'react';
import { contentPoint, scrollBoxOf, selectionRectangle, type Point, type Rectangle } from './program-grid-geometry';
import { useFramedDrag } from './useDragSession';
import { useDragEdgeScroll } from './useDragEdgeScroll';

export type BoxSelection = { ids: readonly string[]; limit?: number; change: (ids: string[]) => void };
type HitTest = (rect: Rectangle) => string[];
type Drag = { start: Point; rect: Rectangle | null; base: readonly string[]; limit: number; hit: HitTest };

function hits(drag: Drag): Set<string> {
  const selected = new Set(drag.base);
  if (drag.rect) for (const id of drag.hit(drag.rect)) {
    if (selected.size >= drag.limit) break;
    selected.add(id);
  }
  return selected;
}

export function useBoxSelection(selection: BoxSelection | undefined, snapshot: (element: HTMLElement) => HitTest) {
  const box = useFramedDrag<Drag, Point>();
  const { follow, stop } = useDragEdgeScroll(box.move);
  const dragging = box.drag !== null;
  useEffect(() => { if (!dragging) stop(); }, [dragging, stop]);
  return { preview: box.drag ? hits(box.drag) : null, rect: box.drag?.rect, handlers: {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (!selection || !event.isPrimary || event.button !== 0 || (event.target instanceof Element && event.target.closest('button,summary,input,.classification-cell'))) return;
      const element = event.currentTarget;
      const bounds = scrollBoxOf(element);
      if (event.clientX >= bounds.left + element.clientLeft + element.clientWidth || event.clientY >= bounds.top + element.clientTop + element.clientHeight) return;
      event.preventDefault();
      element.focus({ preventScroll: true });
      box.begin(event, { start: contentPoint(event.clientX, event.clientY, bounds), rect: null, hit: snapshot(element), limit: selection.limit ?? Infinity,
        base: event.ctrlKey || event.metaKey || event.shiftKey ? selection.ids : [] }, {
        target: (initial, point) => {
          const rect = selectionRectangle(initial.start, contentPoint(point.x, point.y, scrollBoxOf(element)));
          return { ...initial, rect: Math.max(rect.width, rect.height) >= 3 ? rect : null };
        },
        drawn: value => JSON.stringify(value.rect)
      });
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (!event.isPrimary || !box.current()) return;
      const point = { x: event.clientX, y: event.clientY };
      follow(event.currentTarget, point); box.move(point);
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      if (!event.isPrimary || event.button !== 0 || !box.current()) return;
      stop();
      const result = box.release({ x: event.clientX, y: event.clientY });
      if (result) selection?.change([...hits(result)]);
    },
    onPointerCancel() { if (box.current()) { stop(); box.end(); } }
  } };
}
