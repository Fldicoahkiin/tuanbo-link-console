import { describe, expect, it } from 'vitest';
import { canvasHalfExtents, centerMediaCanvasTransform, fitMediaCanvasTransform, originalMediaCanvasTransform } from './media-canvas-transform';

describe('media canvas transforms', () => {
  it('restores the native-size transform at canvas center', () => {
    expect(originalMediaCanvasTransform()).toEqual({ x: 0.5, y: 0.5, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 });
  });

  it('centers without changing size or rotation', () => {
    expect(centerMediaCanvasTransform({ x: 1.2, y: -0.2, scale: 2, scaleX: 0.8, scaleY: 1.1, rotation: 12 }))
      .toEqual({ x: 0.5, y: 0.5, scale: 2, scaleX: 0.8, scaleY: 1.1, rotation: 12 });
  });

  it('按实际横屏画布换算，极大和极小素材不越过工程的缩放范围', () => {
    const canvas = { width: 1920, height: 1080 };
    expect(fitMediaCanvasTransform(960, 540, canvas).scale).toBe(2);
    expect(fitMediaCanvasTransform(720, 1280, { width: 2160, height: 3840 }).scale).toBe(3);
    expect(fitMediaCanvasTransform(1920, 1080, canvas, { top: .25, bottom: .25, left: .25, right: .25 }).scale).toBe(2);
    expect(fitMediaCanvasTransform(16, 16, canvas).scale).toBe(8);
    expect(fitMediaCanvasTransform(100000, 100000, canvas).scale).toBe(0.05);
  });

  it('对齐依据旋转后的可见边缘，裁剪以源像素取整，镜像不影响宽高', () => {
    const source = { width: 1000, height: 500 }, canvas = { width: 1920, height: 1080 };
    const look = { ...originalMediaCanvasTransform(), flipX: true, scaleX: 1.5, scaleY: 2,
      crop: { left: 0.1, right: 0.1001, top: 0.2, bottom: 0.1 } };
    const rotated = canvasHalfExtents({ ...look, rotation: -90 }, source, canvas);
    expect(rotated.x).toBeCloseTo(350 / 1920);
    expect(rotated.y).toBeCloseTo(600 / 1080);
    const diagonal = canvasHalfExtents({ ...look, rotation: 45 }, source, canvas);
    expect(diagonal.x).toBeCloseTo(950 * Math.SQRT1_2 / 1920);
    expect(diagonal.y).toBeCloseTo(950 * Math.SQRT1_2 / 1080);
  });

  it('fits landscape media inside the vertical application canvas without deformation', () => {
    expect(fitMediaCanvasTransform(1920, 1080)).toEqual({ x: 0.5, y: 0.5, scale: 0.5625, scaleX: 1, scaleY: 1, rotation: 0 });
  });
});
