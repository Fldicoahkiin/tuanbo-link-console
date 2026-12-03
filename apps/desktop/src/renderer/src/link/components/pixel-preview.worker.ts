import { renderPixelFrame } from '@tb/core/link';
import type { PixelCue, PixelTrack } from '@tb/schema';

export type PixelPreviewRequest = { ms: number; pixels: ArrayBuffer; video?: Uint8Array; setup?: { width: number; height: number; cue: PixelCue | null } };

let track: PixelTrack | undefined, cue: PixelCue | null = null;
self.onmessage = (event: MessageEvent<PixelPreviewRequest>) => {
  const { setup, ms, pixels } = event.data;
  if (setup) {
    if (!track || track.width !== setup.width || track.height !== setup.height) track = { width: setup.width, height: setup.height, cues: [] };
    cue = setup.cue;
  }
  if (!track) throw new Error('灯箱预览缺少矩阵尺寸');
  renderPixelFrame(track, cue, ms, new Uint8ClampedArray(pixels), event.data.video);
  self.postMessage(pixels, { transfer: [pixels] });
};
