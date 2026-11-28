import { expect, it } from 'vitest';
import { areaCaptionPoint, nearestDragAxis, projectFloor, unprojectFloorDelta } from './stage-projection';

it('表演区文字避开中心灯号，密集或移到视口外时保留图形', () => {
  const outline = [{ x: 40, y: 160 }, { x: 240, y: 150 }, { x: 225, y: 30 }, { x: 25, y: 40 }];
  const center = { x: 132.5, y: 95 };
  expect(areaCaptionPoint(outline, [], 300, 200)).toEqual(center);
  expect(areaCaptionPoint(outline, [center], 300, 200)).toEqual({ x: 128.75, y: 65 });
  const occupied = [center, { x: 129, y: 65 }, { x: 136, y: 125 }, { x: 83, y: 98 }, { x: 183, y: 93 }];
  expect(areaCaptionPoint(outline, occupied, 300, 200)).toBeUndefined();
  expect(areaCaptionPoint(outline, [], 60, 30)).toBeUndefined();
});

it('轴测图沿斜网格拖动时只改变对应的舞台轴', () => {
  const origin = projectFloor({ x: 7, y: -3, z: 4 });
  for (const [x, y] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
    const point = projectFloor({ x: 7 + x, y: -3 + y, z: 4 });
    const dx = point.x - origin.x, dy = point.y - origin.y;
    const axis = nearestDragAxis(dx, dy, true);
    expect(axis.axis).toBe(x ? 'X' : 'Y');
    // Movement perpendicular to the locked line should not shift that axis.
    const along = (dx - axis.y * 0.3) * axis.x + (dy + axis.x * 0.3) * axis.y;
    const actual = unprojectFloorDelta({ x: along * axis.x, y: along * axis.y });
    expect(actual.x).toBeCloseTo(x);
    expect(actual.y).toBeCloseTo(y);
  }
  expect(nearestDragAxis(0.5, -2, false).axis).toBe('Y');
  expect(nearestDragAxis(-2, 0.5, false).axis).toBe('X');
});
