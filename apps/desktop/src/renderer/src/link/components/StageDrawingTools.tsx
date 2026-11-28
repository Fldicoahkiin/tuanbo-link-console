import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { Hand, Maximize, MousePointer2, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from '../ui';
import { fixtureOnTap, fixturePointerTarget, fixturesAtPointer, startFixtureDrag, type FixtureTranslation } from './stage-fixture-drag';
import { canvasPoint } from './stage-projection';
import { useStageDrawingWheel } from './useStageDrawingWheel';
import { useDragSession } from './useDragSession';

type Point = { x: number; y: number };
export type DrawingCamera = { cx: number; cy: number; scale: number };
type DrawingView = DrawingCamera & { midX: number; midY: number; width: number; height: number };
type Mark = { id: number; position: Point; selected: boolean };
type BoxMode = 'replace' | 'add' | 'remove';
type Gesture =
  | {
      mode: 'select';
      start: Point;
      id: number;
      boxMode: BoxMode;
      selectedCount: number;
      fixture: number | null;
      marks: Mark[];
    }
  | { mode: 'pan'; id: number; start: Point; camera: DrawingCamera; menuOnTap: boolean; moved: boolean }
  | { mode: 'move'; id: number; tapFixture: number | null; tapMode: 'add' | 'replace'; drag: ReturnType<typeof startFixtureDrag> };
export type DrawingOptions = {
  caption: string;
  views: Map<string, DrawingCamera>;
  viewKey: string;
  layer: string;
  selectedCount: number;
  select: (ids: number[], mode: BoxMode) => void;
  translate: (id: number) => FixtureTranslation | null;
  placing: boolean;
  reveal?: { id: number; done: () => void } | undefined;
};

function useDrawingCamera(base: DrawingView, marks: Mark[], options?: DrawingOptions) {
  const views = options?.views, viewKey = options?.viewKey;
  const [camera, setCamera] = useState<DrawingCamera | null>(() => options?.views.get(options.viewKey) ?? null);
  const panFrame = useRef(0);
  const nextCamera = useRef<DrawingCamera | null>(null);
  const panTo = useCallback((next: DrawingCamera, final: boolean) => {
    nextCamera.current = next;
    if (final) {
      cancelAnimationFrame(panFrame.current);
      panFrame.current = 0;
      setCamera(next);
    } else if (!panFrame.current) {
      panFrame.current = requestAnimationFrame(() => {
        panFrame.current = 0;
        setCamera(nextCamera.current);
      });
    }
  }, []);
  useEffect(() => () => cancelAnimationFrame(panFrame.current), []);
  useLayoutEffect(() => {
    if (!views || !viewKey) return;
    if (camera) views.set(viewKey, camera);
    else views.delete(viewKey);
  }, [camera, views, viewKey]);
  const view = useMemo(() => camera ?? { cx: base.cx, cy: base.cy, scale: base.scale }, [camera, base.cx, base.cy, base.scale]);
  const layer = options?.layer;
  const priorLayer = useRef({ layer, view, populated: marks.length > 0 });
  useLayoutEffect(() => {
    // Filtering one drawing should leave the visible fixtures under the same pointer.
    const prior = priorLayer.current;
    if (layer !== prior.layer && prior.populated && !camera) setCamera(prior.view);
    priorLayer.current = { layer, view, populated: marks.length > 0 };
  }, [layer, camera, view, marks.length]);
  const reveal = options?.reveal;
  useLayoutEffect(() => {
    if (!reveal) return;
    const mark = marks.find(m => m.id === reveal.id);
    if (mark) setCamera({ cx: mark.position.x, cy: mark.position.y, scale: view.scale });
    reveal.done();
  }, [reveal, marks, view.scale]);
  const selected = marks.filter((m) => m.selected);
  const { cx, cy, midX, midY, scale: initialScale } = base;
  const zoom = useCallback(
    (factor: number, anchor?: Point) => {
      setCamera((previous) => {
        const current = previous ?? { cx, cy, scale: initialScale };
        const scale = Math.min(initialScale * 32, Math.max(initialScale / 8, current.scale * factor));
        const offset = 1 / current.scale - 1 / scale;
        return {
          cx: current.cx + ((anchor?.x ?? midX) - midX) * offset,
          cy: current.cy + (midY - (anchor?.y ?? midY)) * offset,
          scale,
        };
      });
    },
    [cx, cy, initialScale, midX, midY],
  );
  function fitSelected() {
    if (!selected.length) return;
    const xs = selected.map((m) => m.position.x),
      ys = selected.map((m) => m.position.y);
    const minX = Math.min(...xs),
      maxX = Math.max(...xs),
      minY = Math.min(...ys),
      maxY = Math.max(...ys);
    setCamera({
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      scale: Math.min(
        (base.width - 95) / Math.max(maxX - minX, 0.001),
        (base.height - 72) / Math.max(maxY - minY, 0.001),
        base.scale * 4,
      ),
    });
  }
  return {
    camera,
    setCamera,
    panTo,
    view,
    zoom,
    fitSelected,
    percent: Math.round((view.scale / base.scale) * 100),
    hasSelection: selected.length > 0,
    fitAll: () => setCamera(null),
  };
}

function boxHits(marks: Mark[], start: Point, end: Point, mode: BoxMode) {
  const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
  const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
  return marks.filter(({ position: p, selected }) => left <= p.x && p.x <= right && top <= p.y && p.y <= bottom &&
    canSelect(selected, mode));
}

function canSelect(selected: boolean, mode: BoxMode) {
  return mode === 'replace' || selected === (mode === 'remove');
}

function overlapAtPointer(svg: SVGSVGElement, point: { clientX: number; clientY: number }) {
  const ids = fixturesAtPointer(svg, point);
  return ids.length ? { x: point.clientX, y: point.clientY, ids } : null;
}

function useSelectionMarquee() {
  const marquee = useRef<SVGRectElement>(null);
  const boxLabel = useRef<SVGGElement>(null);
  const frame = useRef(0);
  const boxEnd = useRef<Point>({ x: 0, y: 0 });
  const symbols = useRef<Map<number, SVGGElement> | null>(null);
  const highlighted = useRef(new Set<number>());
  const clearBox = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    marquee.current?.setAttribute('visibility', 'hidden');
    boxLabel.current?.setAttribute('visibility', 'hidden');
    for (const id of highlighted.current) symbols.current?.get(id)?.removeAttribute('data-box-toggle');
    highlighted.current.clear();
    symbols.current = null;
  }, []);
  function drawBox(active: Extract<Gesture, { mode: 'select' }>, end: Point, bounds: DrawingView) {
    // The selection changes on release. Moving the rectangle needs no fixture re-render.
    boxEnd.current = end;
    const { start, marks, boxMode, selectedCount } = active;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const rect = marquee.current, cursor = boxEnd.current;
      if (!rect) return;
      rect.x.baseVal.value = Math.min(start.x, cursor.x);
      rect.y.baseVal.value = Math.min(start.y, cursor.y);
      rect.width.baseVal.value = Math.abs(start.x - cursor.x);
      rect.height.baseVal.value = Math.abs(start.y - cursor.y);
      rect.setAttribute('visibility', 'visible');
      const hits = boxHits(marks, start, cursor, boxMode);
      if (!symbols.current && rect.ownerSVGElement) {
        symbols.current = new Map(Array.from(rect.ownerSVGElement.querySelectorAll<SVGGElement>('g[data-fixture-id]'),
          node => [Number(node.dataset.fixtureId), node]));
      }
      // Preview only the symbols whose selection would change. The inspector and onPC keep their committed state.
      const changed = new Set(hits.map(m => m.id));
      if (boxMode === 'replace') {
        for (const m of marks) if (m.selected) {
          if (changed.has(m.id)) changed.delete(m.id);
          else changed.add(m.id);
        }
      }
      for (const id of highlighted.current) if (!changed.has(id)) symbols.current?.get(id)?.removeAttribute('data-box-toggle');
      for (const id of changed) if (!highlighted.current.has(id)) symbols.current?.get(id)?.setAttribute('data-box-toggle', '');
      highlighted.current = changed;
      const badge = boxLabel.current;
      const label = badge?.querySelector('text'), background = badge?.querySelector('rect');
      if (badge && label && background) {
        const count = hits.length;
        const caption = boxMode === 'replace' ? '框内 ' + count + ' 台' : boxMode === 'add'
          ? '加选 ' + count + ' 台，共 ' + (selectedCount + count) + ' 台'
          : '减选 ' + count + ' 台，剩 ' + (selectedCount - count) + ' 台';
        if (caption !== label.textContent) {
          label.textContent = caption;
          background.width.baseVal.value = Math.ceil(label.getComputedTextLength()) + 12;
        }
        const width = background.width.baseVal.value, height = background.height.baseVal.value;
        const left = cursor.x > bounds.width / 2 ? cursor.x - width - 8 : cursor.x + 8;
        const top = cursor.y > height + 16 ? cursor.y - height - 16 : cursor.y + 16;
        badge.setAttribute('transform', `translate(${Math.max(0, Math.min(left, bounds.width - width))} ${Math.max(0, Math.min(top, bounds.height - height))})`);
        badge.setAttribute('visibility', 'visible');
      }
    });
  }
  return { marquee, boxLabel, clearBox, drawBox };
}

export function useStageDrawing(
  svg: RefObject<SVGSVGElement | null>,
  options: DrawingOptions | undefined,
  base: DrawingView,
  marks: Mark[],
) {
  const controls = useDrawingCamera(base, marks, options);
  const { setCamera, panTo, view, zoom } = controls;
  const [pan, setPan] = useState(false);
  const [singleDrag, setSingleDrag] = useState<number | null>(null);
  const [overlap, setOverlap] = useState<ReturnType<typeof overlapAtPointer>>(null);
  const { marquee, boxLabel, clearBox, drawBox } = useSelectionMarquee();
  const gesture = useRef<Gesture | null>(null);
  const cancel = useCallback(() => {
    if (gesture.current?.mode === 'move') gesture.current.drag.cancel();
    if (gesture.current?.mode === 'pan') panTo(gesture.current.camera, true);
    gesture.current = null;
    clearBox();
  }, [clearBox, panTo]);
  const session = useDragSession<Gesture>((active) => {
    if (active) gesture.current = active;
    else cancel();
  });
  useEffect(() => cancel, [cancel]);
  const isPan = pan && !options?.placing;
  useStageDrawingWheel(svg, Boolean(options), gesture, zoom);
  function start(e: PointerEvent<SVGSVGElement>) {
    const panButton = e.button === 1 || e.button === 2;
    if (!options || (!panButton && e.button !== 0) || gesture.current) return;
    if (!panButton && options.placing) {
      // A new endpoint changes the auto-fit bounds. Keep the drawing under the pointer.
      setCamera(view);
      return;
    }
    const p = canvasPoint(e.currentTarget, e);
    if (!p) return;
    if (panButton || isPan) {
      e.preventDefault();
      e.stopPropagation();
      session.begin(e, { mode: 'pan', id: e.pointerId, start: p, camera: view, moved: false,
        menuOnTap: e.button === 2 && !options.placing && !isPan });
      return;
    }
    const target = e.target instanceof Element ? e.target : null;
    const { rowHandle, hits, fixture, draggable } = fixturePointerTarget(e.currentTarget, target, e);
    const boxMode = e.altKey ? 'remove' : e.shiftKey ? 'add' : 'replace';
    const eligible = hits.length && boxMode !== 'replace' ? new Set(marks.filter(m => canSelect(m.selected, boxMode)).map(m => m.id)) : null;
    const eligibleTap = hits.find(id => eligible?.has(id)) ?? null;
    const move = draggable && fixture !== undefined ? options.translate(fixture) : null;
    if (draggable && fixture !== undefined && !move && !e.shiftKey) return;
    if (move && fixture !== undefined) {
      // Keep the drawing still while a fixture at the edge of the current view moves.
      setCamera(view);
      e.preventDefault();
      e.stopPropagation();
      const selected = marks.some(m => m.id === fixture && m.selected);
      session.begin(e, {
        mode: 'move',
        id: e.pointerId,
        tapMode: e.shiftKey ? 'add' : 'replace',
        tapFixture: rowHandle ? null : e.shiftKey ? eligibleTap : fixtureOnTap(fixture, hits, selected && options.selectedCount === 1),
        drag: startFixtureDrag(e.currentTarget, p, view.scale, move,
          move.ids.length === 1 && !selected
            ? active => setSingleDrag(active ? fixture : null) : undefined),
      });
      return;
    }
    if (e.altKey) e.preventDefault();
    e.stopPropagation();
    session.begin(e, {
      mode: 'select',
      start: p,
      id: e.pointerId,
      boxMode,
      selectedCount: options.selectedCount,
      fixture: eligibleTap,
      marks: marks.map((m) => ({
        ...m, position: { x: base.midX + (m.position.x - view.cx) * view.scale, y: base.midY - (m.position.y - view.cy) * view.scale },
      })),
    });
  }
  function update(e: PointerEvent<SVGSVGElement>, end: boolean) {
    const active = session.current();
    if (!active || active.id !== e.pointerId) return;
    e.stopPropagation();
    const p = canvasPoint(e.currentTarget, e);
    if (end) {
      gesture.current = null;
      session.end();
    }
    if (!p) {
      if (active.mode === 'move' && end) active.drag.cancel();
      return;
    }
    if (active.mode === 'move') {
      if (!end) active.drag.update(p, e.shiftKey);
      else if (!active.drag.finish(p, e.shiftKey) && active.tapFixture !== null) options?.select([active.tapFixture], active.tapMode);
      return;
    }
    const { start } = active;
    if (active.mode === 'pan') {
      const { camera } = active;
      if (!active.moved && Math.hypot(start.x - p.x, start.y - p.y) < 3) {
        if (end && active.menuOnTap) setOverlap(overlapAtPointer(e.currentTarget, e));
        return;
      }
      active.moved = true;
      panTo({
        ...camera,
        cx: camera.cx - (p.x - start.x) / camera.scale,
        cy: camera.cy + (p.y - start.y) / camera.scale,
      }, end);
    } else if (!end) {
      drawBox(active, p, base);
    } else {
      const tap = Math.hypot(start.x - p.x, start.y - p.y) < 3;
      if (tap) {
        if (active.boxMode === 'replace') options?.select([], 'replace');
        else if (active.fixture !== null) options?.select([active.fixture], active.boxMode);
        return;
      }
      const hits = boxHits(active.marks, start, p, active.boxMode);
      if (hits.length || active.boxMode === 'replace')
        options?.select(
          hits.map((m) => m.id),
          active.boxMode,
        );
    }
  }
  return {
    ...controls,
    isPan,
    panning: session.drag?.mode === 'pan',
    singleDrag,
    setPan,
    overlap,
    closeOverlap: () => setOverlap(null),
    openOverlap: (e: MouseEvent<SVGSVGElement>) => {
      e.preventDefault();
      e.stopPropagation();
      // A right press can become a pan. Resolve mouse menus on release, keyboard menus here.
      if (e.button !== 2 && !options?.placing && !gesture.current && !isPan)
        setOverlap(overlapAtPointer(e.currentTarget, e));
    },
    marquee,
    boxLabel,
    events: {
      onPointerDownCapture: start,
      onPointerMoveCapture: (e: PointerEvent<SVGSVGElement>) => update(e, false),
      onPointerUpCapture: (e: PointerEvent<SVGSVGElement>) => update(e, true),
      onPointerCancelCapture: (e: PointerEvent<SVGSVGElement>) => {
        if (session.current()?.id === e.pointerId) session.end();
      },
      onLostPointerCapture: session.lostCapture,
    },
  };
}

export function StageDrawingTools({
  drawing,
  placing,
}: {
  drawing: ReturnType<typeof useStageDrawing>;
  placing: boolean;
}) {
  return (
    <div className="stage-drawing-tools" role="group" aria-label="绘图工具" title="左键在空白处框选，拖灯或选框边缘移动所选灯具。右键或中键拖动画布，滚轮缩放。">
      <IconButton
        size="sm"
        icon={MousePointer2}
        label="选择与框选"
        title="拖框选灯，Shift 加选，Alt 减选。右键点重叠的灯可按灯号选一台。按 Esc 取消拖框。"
        aria-pressed={!drawing.isPan}
        disabled={placing}
        onClick={() => drawing.setPan(false)}
      />
      <IconButton
        size="sm"
        icon={Hand}
        label="平移视图"
        title="左键拖动画布。选灯时也可直接用右键或中键拖动。"
        aria-pressed={drawing.isPan}
        disabled={placing}
        onClick={() => drawing.setPan(true)}
      />
      <IconButton size="sm" icon={ZoomOut} label="缩小视图" onClick={() => drawing.zoom(1 / 1.5)} />
      <span>{drawing.percent}%</span>
      <IconButton size="sm" icon={ZoomIn} label="放大视图" onClick={() => drawing.zoom(1.5)} />
      <IconButton size="sm" icon={Maximize} label="显示全部灯位" onClick={drawing.fitAll} />
      <IconButton label="聚焦所选" size="sm" icon={Scan} disabled={!drawing.hasSelection} onClick={drawing.fitSelected} />
    </div>
  );
}
