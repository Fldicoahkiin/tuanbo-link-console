import { createContext, useCallback, useContext, useEffect, useRef, useState, type PointerEvent } from 'react';
import { EdgeScroll } from './drag-preview';
import { useScrollPaint } from './timeline-scroll';
import type { TimelineViewport } from './useTimelineViewport';
import { useFramedDrag } from './useDragSession';
import { useDragEdgeScroll } from './useDragEdgeScroll';
import { intersects, selectionRectangle, type Point, type Rectangle } from './program-grid-geometry';

/** Only the explicit selection rectangle overrides single-item and inspector focus. */
export const TimelineBox = createContext<ReadonlySet<string> | null>(null);
export const useTimelineBox = () => useContext(TimelineBox);
export const audioBoxKey = (track: string, segment: string) => 'audio:' + JSON.stringify([track, segment]);

type Drag = { start: Point; rect: Rectangle | null; keys: Set<string>; pointer: number };
const cursor = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
const partSelector = '[data-box-key]';

export function boxPart(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(partSelector) : null;
}

/** Actual button bounds account for short cuts, point triggers, folded rows and narrow clips.
 * When the virtualized window moves, keep the old rectangles and add the new rows. */
function measure(content: HTMLElement, bounds: DOMRect, targets: Map<string, Rectangle>) {
  for (const element of content.querySelectorAll<HTMLElement>(partSelector)) {
    const key = element.dataset.boxKey;
    if (!key || element.dataset.boxLocked === 'true') continue;
    const rect = element.getBoundingClientRect();
    if (rect.width && rect.height) targets.set(key, {
      left: rect.left - bounds.left, top: rect.top - bounds.top, width: rect.width, height: rect.height
    });
  }
}

export function useTimelineMarquee(viewport: TimelineViewport, focus: () => void, selection: () => ReadonlySet<string>,
  commit: (keys: Set<string>) => void, seek: (x: number) => void) {
  const box = useFramedDrag<Drag, Point>();
  const { follow, stop } = useDragEdgeScroll(box.move);
  const latest = useRef(viewport);
  latest.current = viewport;
  const [horizontal] = useState(() => new EdgeScroll({
    read: () => latest.current.scroll.read().left, max: () => latest.current.maxScrollLeft(),
    to: x => latest.current.scrollLeftTo(x)
  }));
  const last = useRef<Point | null>(null);
  const { move } = box;
  useScrollPaint(viewport.scroll, useCallback(() => { if (last.current) move(last.current); }, [move]));
  const active = !!box.drag;
  useEffect(() => {
    if (active) return () => { horizontal.stop(); stop(); last.current = null; };
    return undefined;
  }, [active, horizontal, stop]);
  const handlers = {
    onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
      const blank = event.target.closest('.timeline-lane, .timeline-new-layer-drop, .desk-cue-lane');
      if (!blank || event.target.closest('button, input, [role="button"], .lighting-clip, [data-box-key]')) return;
      event.preventDefault();
      event.stopPropagation();
      focus();
      const content = event.currentTarget;
      let bounds = content.getBoundingClientRect();
      const start = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const targets = new Map<string, Rectangle>();
      measure(content, bounds, targets);
      const base = event.ctrlKey || event.metaKey || event.shiftKey ? selection() : [];
      box.begin(event, { start, rect: null, keys: new Set(base), pointer: event.pointerId }, {
        target(initial, point) {
          const next = content.getBoundingClientRect();
          if (next.top !== bounds.top || next.left !== bounds.left) measure(content, next, targets);
          bounds = next;
          const rect = selectionRectangle(start, {
            x: Math.min(bounds.width, Math.max(0, point.x - bounds.left)),
            y: Math.min(bounds.height, Math.max(0, point.y - bounds.top))
          });
          if (Math.max(rect.width, rect.height) < 3) return initial;
          const keys = new Set(base);
          for (const [key, target] of targets) if (intersects(rect, target)) keys.add(key);
          return { ...initial, rect, keys };
        },
        drawn: frame => JSON.stringify(frame.rect)
      });
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (event.pointerId !== box.current()?.pointer) return;
      const area = viewport.viewportRef.current;
      last.current = cursor(event);
      if (area) {
        follow(area, last.current);
        horizontal.follow(event.clientX, area.getBoundingClientRect());
      }
      box.move(last.current);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || event.pointerId !== box.current()?.pointer) return;
      stop(); horizontal.stop();
      const result = box.release(cursor(event));
      if (!result) return;
      commit(result.keys);
      if (!result.rect) seek(event.clientX);
    },
    onPointerCancel() { if (box.current()) { stop(); horizontal.stop(); box.end(); } }
  };
  return { handlers, rect: box.drag?.rect, preview: box.drag?.rect ? box.drag.keys : null };
}
