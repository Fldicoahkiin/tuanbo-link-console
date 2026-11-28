type Point = { x: number; y: number };

export function canvasPoint(svg: SVGSVGElement, event: { clientX: number; clientY: number }) {
  const matrix = svg.getScreenCTM();
  return matrix && new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
}

/** Keep the area name inside the drawing, clear of fixture symbols and the numbers above them. */
export function areaCaptionPoint(outline: Point[], fixtures: Point[], width: number, height: number) {
  const [left, right, , back] = outline;
  if (!left || !right || !back) return;
  for (const [along, deep] of [[0.5, 0.5], [0.5, 0.75], [0.5, 0.25], [0.25, 0.5], [0.75, 0.5]] as const) {
    const x = left.x + (right.x - left.x) * along + (back.x - left.x) * deep;
    const y = left.y + (right.y - left.y) * along + (back.y - left.y) * deep;
    if (x < 20 || x > width - 20 || y < 14 || y > height - 4) continue;
    if (!fixtures.some(p => Math.abs(p.x - x) < 42 && Math.abs(p.y - y) < 26)) return { x, y };
  }
}

// Drawing coordinates point upwards in Y. Each projected floor axis has unit length.
const horizontal = Math.sqrt(3) / 2;
const floorAxes = [{ axis: 'X', x: horizontal, y: -0.5 }, { axis: 'Y', x: horizontal, y: 0.5 }] as const;
const flatAxes = [{ axis: 'X', x: 1, y: 0 }, { axis: 'Y', x: 0, y: 1 }] as const;

export function projectFloor({ x, y, z }: Point & { z: number }) {
  return { x: horizontal * (x + y), y: (y - x) / 2 + z };
}

export function unprojectFloorDelta({ x, y }: Point) {
  const halfSum = x / (2 * horizontal);
  return { x: halfSum - y, y: halfSum + y };
}

export function nearestDragAxis(dx: number, dy: number, oblique: boolean) {
  const [a, b] = oblique ? floorAxes : flatAxes;
  return Math.abs(dx * a.x + dy * a.y) >= Math.abs(dx * b.x + dy * b.y) ? a : b;
}
