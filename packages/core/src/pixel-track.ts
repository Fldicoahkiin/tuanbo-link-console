import { pixelTrackSchema, type PixelCue, type PixelTrack } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';

export function setPixelTrackCommand(itemId: string, track: PixelTrack): LinkCommand {
  const parsed = pixelTrackSchema.parse(track);
  return {
    id: crypto.randomUUID(), label: '编辑灯箱',
    execute(project) {
      const index = project.rundown.findIndex(item => item.id === itemId);
      if (index < 0) throw new Error('找不到灯箱所属的节目');
      const rundown = project.rundown.slice();
      rundown[index] = { ...rundown[index]!, pixelTrack: parsed };
      return withSchemaVersion({ ...project, rundown, updatedAt: new Date().toISOString() });
    },
    undo(before) { return before; }
  };
}

export function pixelCueAt(track: PixelTrack, ms: number): PixelCue | null {
  let low = 0, high = track.cues.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (track.cues[middle]!.startMs <= ms) low = middle + 1; else high = middle;
  }
  const cue = track.cues[low - 1];
  return cue && ms < cue.startMs + cue.durationMs ? cue : null;
}

/** RGBA display pixels. A frame depends only on song position, including after pause, seek and replay. */
export function renderPixelFrame(track: PixelTrack, cue: PixelCue | null, ms: number, pixels: Uint8ClampedArray): void {
  if (pixels.length !== track.width * track.height * 4) throw new Error('灯箱尺寸与画面不一致');
  const first = cue ? parseInt(cue.color.slice(1), 16) : 0;
  const last = cue ? parseInt(cue.secondColor.slice(1), 16) : 0;
  const phase = cue ? ((ms - cue.startMs) % cue.periodMs) / cue.periodMs : 0;
  const r = first >> 16, g = first >> 8 & 255, b = first & 255;
  for (let x = 0; x < track.width; x++) {
    const u = track.width === 1 ? 0 : x / (track.width - 1);
    const mix = cue?.effect === 'chase' ? ((x / track.width - phase + 1) % 1) : cue?.effect === 'gradient' ? u : 0;
    const i = x * 4;
    pixels[i] = r + ((last >> 16) - r) * mix;
    pixels[i + 1] = g + ((last >> 8 & 255) - g) * mix;
    pixels[i + 2] = b + ((last & 255) - b) * mix;
    pixels[i + 3] = 255;
  }
  const stride = track.width * 4;
  for (let offset = stride; offset < pixels.length; offset += stride) pixels.copyWithin(offset, 0, stride);
}
