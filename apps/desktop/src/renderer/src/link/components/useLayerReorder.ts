import type { PointerEvent } from 'react';
import { useDragEdgeScroll } from './useDragEdgeScroll';
import type { EdgeScroller } from './drag-edge-scroll';
import { useDragSession } from './useDragSession';

type Held = {
  key: string; order: readonly string[]; pointerId: number; y: number; index: number; target: number;
  centers: number[]; scrollTop: number; viewport: EdgeScroller;
};

/** Only measure the rows once. The heading viewport follows the lane viewport during vertical scrolling. */
export function useLayerReorder(order: string[], move: (id: string, target: number) => void, trackScroller?: () => EdgeScroller | null) {
  const session = useDragSession<Held>(next => { if (!next) edge.stop(); });
  const targetAt = (clientY: number, hold: Held) => {
    const y = clientY + hold.viewport.scrollTop - hold.scrollTop;
    if (Math.abs(y - hold.y) < 4) return hold.index;
    let index = hold.index;
    while (index > 0 && y <= hold.centers[index - 1]! + 1) index--;
    while (index < hold.order.length - 1 && y >= hold.centers[index + 1]! - 1) index++;
    return index;
  };
  const update = (y: number) => {
    const hold = session.current();
    if (!hold) return;
    const target = targetAt(y, hold);
    if (target !== hold.target) session.update({ ...hold, target });
  };
  const edge = useDragEdgeScroll(point => update(point.y));
  const bind = (key: string, locked: boolean) => ({
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || locked || session.current() || (event.target as Element).closest('button:not(.track-kind)')) return;
      const node = event.currentTarget, viewport = node.parentElement?.parentElement;
      const index = order.indexOf(key);
      if (!viewport || index < 0) return;
      const centers: number[] = [];
      for (const row of viewport.querySelectorAll<HTMLElement>('[data-track-position]')) {
        const rect = row.getBoundingClientRect();
        centers[Number(row.dataset.trackPosition) - 1] = rect.top + rect.height / 2;
      }
      event.stopPropagation();
      const grip = (event.target as Element).closest('.track-kind');
      const scroller = trackScroller?.() ?? viewport;
      session.begin(event, { key, order, pointerId: event.pointerId, index, target: index, y: event.clientY,
        centers, viewport: scroller, scrollTop: scroller.scrollTop }, grip ?? node);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const hold = session.current();
      if (!hold || hold.pointerId !== event.pointerId) return;
      update(event.clientY);
      if (trackScroller && (hold.index !== hold.target || Math.abs(event.clientY - hold.y) >= 4)) {
        edge.follow(hold.viewport, { x: event.clientX, y: event.clientY });
      } else edge.stop();
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const hold = session.current();
      if (!hold || hold.pointerId !== event.pointerId) return;
      session.end();
      if (hold.key !== key || locked || hold.order.length !== order.length || hold.order.some((id, i) => id !== order[i])) return;
      const target = targetAt(event.clientY, hold);
      if (target !== hold.index) move(key, target);
    },
    onPointerCancel: session.end, onLostPointerCapture: session.lostCapture
  });
  return { bind, drag: session.drag };
}
