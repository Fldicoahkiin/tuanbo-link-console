import { expect, it } from 'vitest';
import type { PixelMaterial, PixelTrack } from '@tb/schema';
import { canvasRectPatch, dragCanvasRect, fitCanvasObject, pixelCanvasObjects, scaleCanvasObject } from './pixel-canvas-geometry';

const track: PixelTrack = { width: 32, height: 8, cues: [] };
const rect = { x: 4, y: 2, width: 8, height: 4 };
const material: PixelMaterial = { name: '样片', effect: 'solid', color: '#ffffff', secondColor: '#000000', periodMs: 1000, durationMs: 4000,
  video: { name: '竖屏', sha256: 'a'.repeat(64), frames: 30, width: 10, height: 20 },
  layers: [{ effect: 'slideX', color: '#aa0011', secondColor: '#000000', opacity: 1, blend: 'normal', periodMs: 500, paintRect: rect }]
};

it('边柄、角柄以对边为锚，等比时保持物件中心线，可自由拖出灯箱', () => {
  expect(dragCanvasRect(rect, 'nw', -4, -2, true)).toEqual({ x: 0, y: 0, width: 12, height: 6 });
  expect(dragCanvasRect(rect, 'w', -8, 6, true)).toEqual({ x: -4, y: 0, width: 16, height: 8 });
  expect(dragCanvasRect(rect, 's', 10, 2, false)).toEqual({ x: 4, y: 2, width: 8, height: 6 });
  expect(dragCanvasRect(rect, 'move', -10, 1.25, false)).toEqual({ x: -6, y: 3.25, width: 8, height: 4 });
  expect(scaleCanvasObject(scaleCanvasObject(rect, 1.25), 0.8)).toEqual(rect);
});

it('适合与铺满根据旋转后媒体原比例计算，编辑叠加的几何只改选中层', () => {
  const objects = pixelCanvasObjects(track, { ...material, mediaRotation: 90 });
  expect(objects.map(object => object.id)).toEqual(['base', 'media', 0]);
  expect(fitCanvasObject(track, objects[1]!, 'fit')).toEqual({ x: 8, y: 0, width: 16, height: 8 });
  expect(fitCanvasObject(track, objects[1]!, 'fill')).toEqual({ x: 0, y: -4, width: 32, height: 16 });
  const centered = fitCanvasObject(track, objects[2]!, 'center');
  const patch = canvasRectPatch(material, 0, centered);
  expect(patch).toEqual({ layers: [{ ...material.layers![0], paintRect: { x: 12, y: 2, width: 8, height: 4 } }] });
});
