import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, type LinkMediaAsset } from '@tb/schema';
import { TimelineClip } from './TimelineItems';

vi.stubGlobal('React', React);

function renderClip(kind: LinkMediaAsset['kind'], scale = 32, viewLeft = 0) {
  return renderToStaticMarkup(React.createElement(TimelineClip, {
    asset: { id: 'a', name: '素材', kind, relativePath: 'video.mp4', folderId: null, sha256: 'a'.repeat(64),
      durationMs: 53_010, byteLength: 10, width: 1920, height: 1080 },
    clip: { id: 'cut', assetId: 'a', label: '片段', startTimecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
      sourceOffsetMs: 2000, durationMs: 1100, canvasTransform: DEFAULT_REFERENCE_CANVAS_TRANSFORM },
    projectPath: 'test.tblink', frameRate: '30', pixelsPerSecond: scale, viewLeft, viewWidth: 350,
    playing: false, selected: false, active: false, pending: null, locked: false, onAir: undefined, held: null
  }));
}

describe('时间线短片段', () => {
  it('短视频仍挂载连续预览，低倍缩放和图片显示单张缩略图', () => {
    expect(renderClip('video')).toContain('clip-filmstrip');
    expect(renderClip('video')).not.toContain('media-thumbnail');
    expect(renderClip('video', 4)).toContain('media-thumbnail');
    expect(renderClip('image')).toContain('media-thumbnail');
  });

  it('不为屏幕外的片段和音频加载缩略图', () => {
    expect(renderClip('video', 32, 36)).not.toContain('clip-filmstrip');
    expect(renderClip('image', 32, 36)).not.toContain('clip-filmstrip');
    expect(renderClip('audio', 80)).not.toContain('clip-filmstrip');
  });
});
