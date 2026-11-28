import { useRef, type PointerEvent } from 'react';
import type { StageArea } from '@tb/schema';
import { useDragSession } from './useDragSession';

type Point = StageArea['frontLeft'];
export type AreaHandles = {
  points: { index: number; name: string; position: Point }[];
  fitArea: StageArea | undefined;
  move: ((index: number, position: Point) => void) | undefined;
};
type Locate = (x: number, y: number) => Point | null;

export function StageAreaHandles({ handles, x, y, locate }: {
  handles: AreaHandles;
  x: (v: number) => number;
  y: (v: number) => number;
  locate: Locate;
}) {
  type Drag = { pointer: number; index: number; start: Point; origin: Point; locate: Locate };
  const drag = useRef<Drag | null>(null);
  const session = useDragSession<Drag>((value) => {
    if (!value && drag.current) handles.move?.(drag.current.index, drag.current.origin);
    drag.current = value;
  });
  function update(event: PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    const p = d.locate(event.clientX, event.clientY);
    if (p) handles.move?.(d.index, {
      x: Number((d.origin.x + p.x - d.start.x).toFixed(3)),
      y: Number((d.origin.y + p.y - d.start.y).toFixed(3)),
    });
  }
  function cancel(event: PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    session.end();
  }
  return handles.points.map(({ index, name, position }) => (
    <g key={index} className="stage-area-handle" data-area-point={index}
      transform={`translate(${x(position.x)} ${y(position.y)})`}
      onPointerDown={(e) => {
        if (e.button !== 0 || !handles.move || drag.current) return;
        const start = locate(e.clientX, e.clientY);
        if (!start) return;
        e.stopPropagation();
        session.begin(e, { pointer: e.pointerId, index, start, origin: position, locate });
      }}
      onPointerMove={update}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (drag.current?.pointer !== e.pointerId) return;
        update(e);
        drag.current = null;
        session.end();
      }}
      onPointerCancel={cancel} onLostPointerCapture={session.lostCapture}
    >
      <title>{name}</title>
      <circle r="13" className="stage-area-hit" />
      <circle r="5" className="stage-anchor" />
      <text x="9" y="-6">{name}</text>
    </g>
  ));
}
