import { nearestDragAxis } from './stage-projection';

type Point = { x: number; y: number };

// A nearby label can be painted over a fixture. Pick the visible symbol first, then text, then hit padding.
export function fixturesAtPointer(svg: SVGSVGElement, e: Pick<MouseEvent, 'clientX' | 'clientY'>) {
  const bodies = new Set<number>(), labels = new Set<number>(), padding = new Set<number>();
  for (const element of svg.ownerDocument.elementsFromPoint(e.clientX, e.clientY)) {
    const symbol = element.closest<SVGGElement>('g[data-fixture-id]');
    if (symbol?.ownerSVGElement !== svg) continue;
    const hits = element.matches('circle, path') ? bodies : element.matches('text') ? labels : padding;
    hits.add(Number(symbol.dataset.fixtureId));
  }
  return [...(bodies.size ? bodies : labels.size ? labels : padding)];
}

export function fixturePointerTarget(svg: SVGSVGElement, target: Element | null, e: Pick<MouseEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'>) {
  const handle = target?.closest<SVGElement>('[data-drag-row]')?.dataset.dragRow;
  const hits = target?.closest('[data-fixture-id]') ? fixturesAtPointer(svg, e) : [];
  const fixture = hits[0] ?? (handle === undefined ? undefined : Number(handle));
  // With Shift, grab only visible ink or a grip. Padding around a symbol still allows additive box selection.
  const draggable = !e.altKey && (!e.shiftKey || handle !== undefined || target?.matches('circle, path, text'));
  return { fixture, hits, rowHandle: handle !== undefined, draggable };
}

// Clicking the selected fixture cycles overlapping symbols. Dragging still uses the one originally grabbed.
export function fixtureOnTap(id: number, hits: number[], selected: boolean) {
  if (!selected || hits.length < 2) return id;
  const ordered = [...hits].sort((a, b) => a - b);
  return ordered[(ordered.indexOf(id) + 1) % ordered.length]!;
}

export type FixtureTranslation = {
  ids: number[];
  oblique?: boolean;
  describe?: (delta: Point, axis?: 'X' | 'Y') => string;
  preview?: (delta: Point) => void;
  commit: (delta: Point) => void;
  cancel?: () => void;
};

// Capture the drawing transform once. The screen preview follows the pointer every
// frame. Slower console verification has its own queue and never holds the pointer.
export function startFixtureDrag(svg: SVGSVGElement, start: Point, scale: number, move: FixtureTranslation,
  onMoving?: (active: boolean) => void) {
  const ids = new Set(move.ids);
  const readout = svg.parentElement?.querySelector<HTMLOutputElement>('[data-drag-readout]');
  const symbols = Array.from(svg.querySelectorAll<SVGGraphicsElement>('[data-fixture-id], [data-guide-fixture], [data-selection-anchor]'))
    .filter((node) => ids.has(Number(node.dataset.fixtureId ?? node.dataset.guideFixture ?? node.dataset.selectionAnchor)))
    .map((node) => ({ node, transform: node.getAttribute('transform') ?? '' }));
  const vertices = Array.from(svg.querySelectorAll<SVGPolylineElement>('polyline[data-rig-fixtures]')).flatMap((line) =>
    (line.dataset.rigFixtures ?? '').split(' ').flatMap((id, index) => {
      if (!ids.has(Number(id))) return [];
      const point = line.points.getItem(index);
      return [{ point, x: point.x, y: point.y }];
    }),
  );
  function positionVertices(dx: number, dy: number) {
    for (const vertex of vertices) {
      vertex.point.x = vertex.x + dx;
      vertex.point.y = vertex.y + dy;
    }
  }
  let point = start,
    frame = 0,
    timer: number | undefined,
    lastSent = -Infinity,
    moved = false,
    sent = false;
  const delta = () => ({ x: (point.x - start.x) / scale, y: (start.y - point.y) / scale });
  let lockedAxis: ReturnType<typeof nearestDragAxis> | null = null;
  function dragPoint(cursor: Point, constrain: boolean) {
    if (!constrain) {
      lockedAxis = null;
      return cursor;
    }
    const dx = cursor.x - start.x, dy = start.y - cursor.y;
    if (!lockedAxis && Math.hypot(dx, dy) < 3) return start;
    lockedAxis ??= nearestDragAxis(dx, dy, Boolean(move.oblique));
    const along = dx * lockedAxis.x + dy * lockedAxis.y;
    return { x: start.x + along * lockedAxis.x, y: start.y - along * lockedAxis.y };
  }
  const sendPreview = () => {
    clearTimeout(timer);
    timer = undefined;
    lastSent = performance.now();
    sent = true;
    move.preview?.(delta());
  };
  const reset = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (readout) readout.hidden = true;
    if (moved) onMoving?.(false);
    for (const { node, transform } of symbols) node.setAttribute('transform', transform);
    positionVertices(0, 0);
  };
  return {
    update(next: Point, constrain: boolean) {
      point = dragPoint(next, constrain);
      if (!moved) {
        if (Math.hypot(next.x - start.x, next.y - start.y) < 3) return;
        moved = true;
        onMoving?.(true);
      }
      if (frame) return;
      frame = requestAnimationFrame((now) => {
        frame = 0;
        if (readout && move.describe) {
          readout.hidden = false;
          readout.textContent = move.describe(delta(), lockedAxis?.axis);
        }
        const dx = point.x - start.x, dy = point.y - start.y;
        for (const { node, transform } of symbols)
          node.setAttribute('transform', `translate(${dx} ${dy}) ${transform}`);
        positionVertices(dx, dy);
        if (!move.preview) return;
        const delay = 100 - (now - lastSent);
        if (delay <= 0) sendPreview();
        else timer ??= window.setTimeout(sendPreview, delay);
      });
    },
    finish(next: Point, constrain: boolean) {
      point = dragPoint(next, constrain);
      moved ||= Math.hypot(next.x - start.x, next.y - start.y) >= 3;
      reset();
      if (moved && Math.hypot(point.x - start.x, point.y - start.y) >= 1) move.commit(delta());
      else if (sent) move.cancel?.();
      return moved;
    },
    cancel() {
      reset();
      if (sent) move.cancel?.();
    },
  };
}
