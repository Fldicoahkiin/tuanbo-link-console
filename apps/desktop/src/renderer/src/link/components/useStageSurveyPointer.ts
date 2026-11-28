import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { canvasPoint } from './stage-projection';
import type { DrawingCamera } from './StageDrawingTools';
import { startFixtureDrag } from './stage-fixture-drag';
import { useDragSession } from './useDragSession';

type Point = { x: number; y: number };
type Actions = {
  onPoint?: ((p: Point) => void) | undefined;
  onMove?: ((id: number, p: Point) => void) | undefined;
  onSelect?: ((id: number) => void) | undefined;
};

export function useStageSurveyPointer(
  svg: RefObject<SVGSVGElement | null>, { onPoint, onMove, onSelect }: Actions,
  { cx, cy, scale }: DrawingCamera, pinCamera: (camera: DrawingCamera) => void,
  locate: (x: number, y: number) => Point | null,
) {
  const preview = useRef<ReturnType<typeof startFixtureDrag> | null>(null);
  const moving = useDragSession<{ pointer: number; fixture?: { id: number; x: number; y: number } }>(value => {
    if (!value) {
      preview.current?.cancel();
      preview.current = null;
    }
  });
  useLayoutEffect(() => () => preview.current?.cancel(), []);
  function pressFixture(e: PointerEvent<SVGGElement>, m: { id: number; selected: boolean; position: Point }) {
    if (e.button !== 0 || moving.current()) return;
    if (onSelect || (!onPoint && onMove && m.selected)) {
      if (!onPoint && onMove && m.selected && svg.current) {
        const start = canvasPoint(svg.current, e);
        if (!start) return;
        preview.current = startFixtureDrag(svg.current, start, scale, {
          ids: [m.id],
          commit(delta) {
            pinCamera({ cx, cy, scale });
            onMove(m.id, {
              x: Number((m.position.x + delta.x).toFixed(3)),
              y: Number((m.position.y + delta.y).toFixed(3)),
            });
          },
        });
      }
      e.stopPropagation();
      moving.begin(e, {
        pointer: e.pointerId,
        fixture: { id: m.id, x: e.clientX, y: e.clientY },
      });
    }
  }
  function release(e: PointerEvent<SVGSVGElement>) {
    const drag = moving.current();
    if (!drag || e.button !== 0 || drag.pointer !== e.pointerId) return;
    const active = preview.current;
    preview.current = null;
    moving.end();
    if (active) {
      const p = canvasPoint(e.currentTarget, e);
      if (!p) active.cancel();
      else if (!active.finish(p, e.shiftKey) && drag.fixture) onSelect?.(drag.fixture.id);
    } else if (drag.fixture) {
      const { id, x, y } = drag.fixture;
      if (Math.hypot(e.clientX - x, e.clientY - y) < 3) onSelect?.(id);
    } else {
      const p = locate(e.clientX, e.clientY);
      if (p) onPoint?.(p);
    }
  }
  return {
    pressFixture,
    events: {
      onPointerDown(e: PointerEvent<SVGSVGElement>) {
        if (e.button === 0 && onPoint && !moving.current()) moving.begin(e, { pointer: e.pointerId });
      },
      onPointerMove(e: PointerEvent<SVGSVGElement>) {
        if (preview.current && moving.current()?.pointer === e.pointerId) {
          const p = canvasPoint(e.currentTarget, e);
          if (p) preview.current.update(p, e.shiftKey);
        }
      },
      onPointerCancel(e: PointerEvent<SVGSVGElement>) {
        if (moving.current()?.pointer === e.pointerId) moving.end();
      },
      onPointerUp: release,
      onLostPointerCapture: moving.lostCapture,
    },
  };
}
