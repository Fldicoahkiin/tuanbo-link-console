import { describe, expect, it } from 'vitest';
import { renderPixelFrame } from '@tb/core/link';
import { pixelMaterialFileSchema, type PixelMaterial } from '@tb/schema';
import { matchesPixelPreset, pixelPresetCatalog, pixelPresetTiles, plainPixelMaterial } from './pixel-materials';

const width = 8, height = 4;
function rows(material: PixelMaterial, elapsed: number): string[] {
  const frame = new Uint8ClampedArray(width * height * 4);
  renderPixelFrame({ width, height, cues: [] }, { ...material, id: 'sample', startMs: 0 }, elapsed, frame);
  return Array.from({ length: height }, (_, y) => Array.from({ length: width },
    (_, x) => frame[(y * width + x) * 4] === 255 ? '#' : '.').join(''));
}

describe('灯箱几何预设', () => {
  it('纯色和三项几何动作可通过素材文件读回，旧自定义槽位保留自己的名字、颜色和效果', () => {
    expect([...pixelPresetCatalog.values()].map(material => material.name)).toEqual(['纯色', '左右滑动', '上下对开', '从下填满', '双色渐变', '单向追逐', '左右对开', '中心汇聚', '上下扫光', '分区交替', '呼吸', '按拍脉冲', '低频光柱']);
    for (const material of pixelPresetCatalog.values()) {
      expect(pixelMaterialFileSchema.parse({ version: 1, material }).material).toEqual(material);
    }
    const saved = { ...plainPixelMaterial, name: '我的声场', effect: 'rings' as const, color: '#00ff77' };
    const tiles = pixelPresetTiles(new Map([['preset:4', saved], ['preset:0', saved]]));
    expect(tiles.map(tile => tile.key)).toEqual([...pixelPresetCatalog.keys(), 'preset:4']);
    expect(tiles[0]!.material).toBe(saved);
    expect(tiles.at(-1)!.material).toBe(saved);
    expect(matchesPixelPreset(saved, '扩散光环')).toBe(true);
    expect(matchesPixelPreset(saved, '铺底')).toBe(false);
  });

  it('灯带左右往返、上下两半从中央打开、从底部逐行填满', () => {
    const slide = pixelPresetCatalog.get('preset:16')!;
    expect([0, 500, 1000, 1500, 2000].map(ms => rows(slide, ms)[0])).toEqual(['##......', '...##...', '......##', '...##...', '##......']);
    const split = pixelPresetCatalog.get('preset:17')!;
    expect(rows(split, 500)).toEqual(['########', '........', '........', '########']);
    expect(rows(split, 1000)).toEqual(Array(4).fill('........'));
    const fill = pixelPresetCatalog.get('preset:18')!;
    expect(rows(fill, 0)).toEqual(Array(4).fill('........'));
    expect(rows(fill, 875)).toEqual(['........', '........', '########', '########']);
    expect(rows(fill, 1750)).toEqual(Array(4).fill('########'));
  });
});
