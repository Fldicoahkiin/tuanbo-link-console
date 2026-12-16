import { useRef, useState, type PointerEvent } from 'react';
import type { VjRegion } from '@tb/schema';
import { MEDIA_DRAG_TYPE, readMediaDrag } from './resource-library-model';
import { VJ_BOX_HANDLES, vjAxisDrag, vjDragRectangle, vjPointer, type VjHandle, type VjPoint, type VjRectangle } from './vj-canvas-geometry';

type Rectangle = { id: string; rect: VjRectangle };
type PointerStart = (event: PointerEvent<SVGElement>, handle: VjHandle | null) => void;

export function VjRectangleShape({ rect, size, selected, name, part = 'both', start }: {
  rect: VjRectangle; size: VjPoint; selected: boolean; name?: string | undefined; part?: 'box' | 'handles' | 'both'; start: PointerStart;
}): JSX.Element {
  const x = rect.left * size.x / 100, y = rect.top * size.y / 100;
  const width = (rect.right - rect.left) * size.x / 100, height = (rect.bottom - rect.top) * size.y / 100;
  return <g className="vj-region-outline" data-selected={selected}>
    {part !== 'handles' && <rect className="vj-region-box" x={x} y={y} width={width} height={height} onPointerDown={event => start(event, null)} />}
    {part !== 'handles' && name && height >= 6 && <text x={x + 2} y={y + 4}>{name}</text>}
    {selected && part !== 'box' && VJ_BOX_HANDLES.map(handle => <circle className="vj-region-handle" data-x={handle.x} data-y={handle.y}
      key={handle.x + ':' + handle.y} cx={x + width * (handle.x + 1) / 2} cy={y + height * (handle.y + 1) / 2} r={1.7}
      onPointerDown={event => start(event, handle)} />)}
  </g>;
}

export function useVjRectangleDrag(size: VjPoint, commit: (id: string, next: VjRectangle) => void,
  preview?: (id: string, next: VjRectangle) => void, interrupted?: () => void) {
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; pointer: number; origin: VjPoint; rect: VjRectangle; handle: VjHandle | null; nearby: VjRectangle[] } | null>(null);
  const [draft, setDraft] = useState<{ id: string; rect: VjRectangle } | null>(null);
  const calculate = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    const point = vjPointer(event, canvas.current);
    if (!current || !point || current.pointer !== event.pointerId) return null;
    const dx = (point.x - current.origin.x) * 100 / size.x, dy = (point.y - current.origin.y) * 100 / size.y;
    if (Math.hypot(dx, dy) < 0.4) return null;
    const movement = vjAxisDrag(dx, dy, event.shiftKey && !current.handle);
    return { id: current.id, rect: vjDragRectangle(current.rect, movement, current.handle, current.nearby, !event.ctrlKey) };
  };
  const reset = (): void => { drag.current = null; setDraft(null); };
  return {
    canvas, draft,
    start(event: PointerEvent<SVGElement>, rectangle: Rectangle, handle: VjHandle | null, nearby: VjRectangle[]): void {
      const point = vjPointer(event, canvas.current);
      if (!point || event.button !== 0 || drag.current) return;
      drag.current = { id: rectangle.id, pointer: event.pointerId, origin: point, rect: rectangle.rect, handle, nearby };
      canvas.current?.setPointerCapture(event.pointerId);
    },
    move: (event: PointerEvent<SVGSVGElement>): void => {
      const active = drag.current;
      if (!active || active.pointer !== event.pointerId) return;
      const next = calculate(event);
      setDraft(next);
      if (next || draft) preview?.(active.id, next?.rect ?? active.rect);
    },
    finish: (event: PointerEvent<SVGSVGElement>): void => {
      const next = calculate(event);
      if (drag.current?.pointer !== event.pointerId) return;
      const original = drag.current.rect;
      reset();
      if (next && (['left', 'top', 'right', 'bottom'] as const).some(edge => original[edge] !== next.rect[edge])) commit(next.id, next.rect);
      else interrupted?.();
    },
    cancel: (event: PointerEvent<SVGSVGElement>): void => {
      if (drag.current?.pointer !== event.pointerId) return;
      reset();
      interrupted?.();
    }
  };
}

export function VjRegionCanvas({ regions, selected, select, commit, previewPosition, cancelDrag, disabled, size, assign }: {
  regions: readonly VjRegion[]; selected: string; select: (id: string) => void; disabled: boolean; size: VjPoint;
  commit: (id: string, destination: VjRectangle) => void; assign: (id: string, assetId: string) => void;
  previewPosition: (id: string, position: VjRectangle) => void; cancelDrag: () => void;
}): JSX.Element {
  const drag = useVjRectangleDrag(size, commit, previewPosition, cancelDrag);
  const focused = regions.find(region => region.id === selected);
  const start = (region: VjRegion): PointerStart => (event, handle) => {
    if (disabled || event.button !== 0) return;
    select(region.id);
    drag.start(event, { id: region.id, rect: region.destination }, handle, regions.filter(entry => entry.id !== region.id).map(entry => entry.destination));
  };
  return <svg className="vj-layout-canvas" viewBox={`0 0 ${size.x} ${size.y}`} role="img" aria-label="拖动大屏区域"
    ref={drag.canvas} onPointerMove={drag.move} onPointerUp={drag.finish} onLostPointerCapture={drag.cancel}
    onDragOver={event => {
      if (disabled || !event.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }}
    onDrop={event => {
      if (disabled) return;
      const payload = readMediaDrag(event.dataTransfer);
      const point = vjPointer(event, drag.canvas.current);
      if (!point || !payload) return;
      event.preventDefault();
      const x = point.x * 100 / size.x, y = point.y * 100 / size.y;
      const region = [...regions].reverse().find(({ destination }) => x >= destination.left && x <= destination.right && y >= destination.top && y <= destination.bottom);
      if (region) assign(region.id, payload.assetId);
    }}>
    {regions.map(region => <g key={region.id} data-region={region.id}>
      <VjRectangleShape size={size} name={region.name} selected={region.id === selected} rect={drag.draft?.id === region.id ? drag.draft.rect : region.destination}
        part="box" start={start(region)} />
    </g>)}
    {focused && <VjRectangleShape size={size} rect={drag.draft?.id === selected ? drag.draft.rect : focused.destination}
      part="handles" selected start={start(focused)} />}
  </svg>;
}
