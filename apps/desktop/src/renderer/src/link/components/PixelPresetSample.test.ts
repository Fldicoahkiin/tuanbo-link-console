import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { PixelMaterial } from '@tb/schema';
import { PresetSample, renderPresetSample } from './PixelPresetSample';

vi.stubGlobal('React', React);

const white: PixelMaterial = { name: '白光', effect: 'solid', color: '#ffffff', secondColor: '#000000', periodMs: 1000, durationMs: 4000 };
const pixels = (): Uint8ClampedArray => new Uint8ClampedArray(56 * 16 * 4);

it('声控光柱的缩略图同时包含亮区和暗区', () => {
  const frame = pixels();
  renderPresetSample({ ...white, sound: { band: 'bass', mode: 'bar', sensitivity: 1, floor: 0 } }, frame);
  expect(frame[0]).toBe(0);
  expect(frame[frame.length - 4]).toBe(255);
});

it('短片段和长淡入都在片段内部取样', () => {
  const frame = pixels();
  renderPresetSample({ ...white, durationMs: 80, fadeInMs: 50, fadeOutMs: 50 }, frame);
  expect(frame[0]).toBe(204);
  renderPresetSample({ ...white, periodMs: 100, fadeInMs: 2000 }, frame);
  expect(frame[0]).toBe(255);
});

it('没有内嵌封面的视频显示视频图标，卡片无需读取视频帧', () => {
  const video = { name: '演出.mp4', width: 32, height: 8, frames: 30, sha256: 'a'.repeat(64) };
  const html = renderToStaticMarkup(React.createElement(PresetSample, { material: { ...white, video } }));
  expect(html).toContain('aria-label="视频素材"');
  expect(html).not.toContain('<canvas');
});
