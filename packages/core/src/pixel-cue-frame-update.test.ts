import { expect, it } from 'vitest';
import type { PixelCue, PixelLayer } from '@tb/schema';
import { pixelCueFrameUpdate, withPixelCueGeometry } from './pixel-cue-frame-update';

const paint = { effect: 'wave', color: '#0055ff', secondColor: '#222222', periodMs: 900 } as const;
const layer: PixelLayer = { ...paint, opacity: 0.5, blend: 'add' };
const cue: PixelCue = {
  ...paint, name: '图片和文字', id: 'test', startMs: 0, durationMs: 5000,
  image: { name: '满幅', width: 512, height: 512, rgba: Buffer.alloc(512 * 512 * 4, 255).toString('base64') },
  caption: { text: '开场', color: '#ffffff', width: 1, height: 1, alpha: '/w==', speed: 0, backwards: false },
  layers: [layer, layer]
};
const rect = { x: -3.5, y: 20.5, width: 33, height: 19 };

it.each(['media', 'base', 'caption', 'layer'] as const)('连续拖动 %s 和还原时只发目标矩形', target => {
  const where = target === 'layer' ? { target, index: 1 } as const : { target };
  const move = { ...where, rect };
  const next = withPixelCueGeometry(cue, move);
  const update = pixelCueFrameUpdate(cue, next);
  expect(update).toEqual({ geometry: move });
  expect(next.image).toBe(cue.image);
  expect(next.caption?.alpha).toBe(cue.caption?.alpha);
  const clear = { ...where, rect: null };
  expect(pixelCueFrameUpdate(next, withPixelCueGeometry(next, clear))).toEqual({ geometry: clear });
});

it('新素材、切换画布、修改外观或同时移动多层都发完整内容', () => {
  const next = { ...cue, mediaRect: rect, brightness: 0.3 };
  expect(pixelCueFrameUpdate(null, next)).toEqual({ cue: next });
  expect(pixelCueFrameUpdate(cue, next)).toEqual({ cue: next });
  const layers = { ...cue, layers: [{ ...layer, paintRect: rect }, { ...layer, paintRect: rect }] };
  expect(pixelCueFrameUpdate(cue, layers)).toEqual({ cue: layers });
  expect(pixelCueFrameUpdate(cue, null)).toEqual({ cue: null });
});
