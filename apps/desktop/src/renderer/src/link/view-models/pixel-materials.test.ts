import { describe, expect, it } from 'vitest';
import { renderPixelFrame } from '@tb/core/link';
import { pixelMaterialFileSchema, type PixelMaterial } from '@tb/schema';
import { matchesPixelPreset, pixelPresets, pixelPresetUses } from './pixel-materials';

function frame(material: PixelMaterial, ms: number, soundLevel = 0, height = 8): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(32 * height * 4);
  renderPixelFrame({ width: 32, height, cues: [] }, { ...material, startMs: 0, id: 'cue' }, ms, pixels, undefined, 0, soundLevel);
  return pixels;
}

describe('灯箱出厂预设', () => {
  it('预设都可按现场用途查找，自定义副本按自己的名称与实际图层查找', () => {
    expect(pixelPresets.every(material => pixelPresetUses(material).length > 0)).toBe(true);
    const blue = pixelPresets[4]!;
    expect(matchesPixelPreset(blue, '副歌')).toBe(true);
    expect(matchesPixelPreset({ ...blue }, '副歌')).toBe(false);
    const copy = { ...blue, name: '银色过门' };
    expect(matchesPixelPreset(copy, '过门')).toBe(true);
    expect(matchesPixelPreset(copy, '横向追光')).toBe(true);
    expect(matchesPixelPreset(copy, '冰蓝')).toBe(false);
  });

  it('十六个槽位都能作为普通素材保存和重新取帧，导入媒体的默认底层仍是纯色', () => {
    expect(pixelPresets).toHaveLength(16);
    expect(Object.keys(pixelPresets[0]!).sort()).toEqual(['color', 'durationMs', 'effect', 'name', 'periodMs', 'secondColor']);
    expect(pixelPresets[0]!.effect).toBe('solid');
    for (const material of pixelPresets) {
      const file = pixelMaterialFileSchema.parse(JSON.parse(JSON.stringify({ version: 1, material })));
      for (const height of [1, 8]) {
        const pixels = frame(file.material, 667, 0.6, height);
        expect(pixels).toEqual(frame(material, 667, 0.6, height));
        expect(pixels.some((channel, i) => i % 4 !== 3 && channel > 40)).toBe(true);
      }
    }
  });

  it('冰蓝亮束从中间分别向左右移出，循环回到原帧', () => {
    const material = pixelPresets[4]!;
    function beam(ms: number, side: number): number {
      const pixels = frame(material, ms);
      const brightness = Array.from({ length: 16 }, (_, x) => pixels[(x + side * 16) * 4 + 1]!);
      return brightness.indexOf(Math.max(...brightness));
    }
    expect(beam(750, 0)).toBeLessThan(beam(250, 0));
    expect(beam(750, 1)).toBeGreaterThan(beam(250, 1));
    expect(frame(material, 250)).toEqual(frame(material, 2250));
  });

  it('金线上下错向滚动，中间留暗；低音光柱随输入提升并保留列间隔', () => {
    const gold = frame(pixelPresets[11]!, 250);
    const later = frame(pixelPresets[11]!, 750);
    const row = (image: Uint8ClampedArray, y: number) => image.slice(y * 128, (y + 1) * 128);
    expect(row(gold, 1)).not.toEqual(row(later, 1));
    expect(row(gold, 5)).not.toEqual(row(later, 5));
    expect(row(gold, 4)).toEqual(row(later, 4));

    const bass = pixelPresets[14]!;
    const lit = (image: Uint8ClampedArray) => image.filter((red, i) => i % 4 === 0 && red > 0).length;
    expect(lit(frame(bass, 0, 0))).toBe(0);
    expect(lit(frame(bass, 0, 0.8))).toBeGreaterThan(lit(frame(bass, 0, 0.4)));
    expect(lit(row(frame(bass, 0, 0.8), 7))).toBeLessThan(32);
  });
});
