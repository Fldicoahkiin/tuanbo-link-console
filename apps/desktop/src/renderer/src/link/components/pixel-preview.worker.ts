import { pixelVariesBySlice, renderPixelFrame, withPixelCueGeometry } from '@tb/core/link';
import type { PixelMusicFrame, PixelOutputTrack, PixelCue, PixelCueGeometry, PixelTrack } from '@tb/schema';

export type PixelPreviewRequest = { ms: number; music?: PixelMusicFrame | undefined; slice: number; level: number; depth: number; pixels: ArrayBuffer; video?: Parameters<typeof renderPixelFrame>[4]; cue?: PixelCue | null; geometry?: PixelCueGeometry; setup?: { width: number; height: number; volume: boolean; points: PixelTrack['points']; groups: PixelOutputTrack['groups']; cue: PixelCue | null } };

let track: PixelOutputTrack | undefined, cue: PixelCue | null = null;
type Dot = { src: number; x: number; y: number };
let patched: Uint8Array | null = null;
let dots: Dot[][] | null = null, plane = new Uint8ClampedArray(0);
function project(track: PixelTrack): Dot[][] {
  const depth = track.depth ?? 1;
  const layers: Dot[][] = Array.from({ length: depth }, () => []);
  const scale = Math.min(240 / (track.width + depth * 0.65), 114 / (track.height + depth * 0.45));
  const left = (256 - (track.width + depth * 0.65) * scale) / 2;
  const top = (128 - (track.height + depth * 0.45) * scale) / 2;
  function add(x: number, y: number, z: number): void {
    layers[z]!.push({ src: 4 * (y * track.width + x), x: Math.round(left + (x + z * 0.65) * scale), y: Math.round(top + (y + (depth - 1 - z) * 0.45) * scale) });
  }
  // Subsample only the monitor. Physical output always uses every patched fixture.
  if (track.points) {
    const step = Math.max(1, Math.ceil(track.points.length / 5000));
    for (let i = 0; i < track.points.length; i += step) add(...track.points[i]!);
  } else {
    const step = Math.max(1, Math.ceil(Math.cbrt(track.width * track.height * depth / 5000)));
    for (let z = 0; z < depth; z += step) for (let y = 0; y < track.height; y += step) for (let x = 0; x < track.width; x += step) add(x, y, z);
  }
  return layers;
}

self.onmessage = (event: MessageEvent<PixelPreviewRequest>) => {
  const { setup, ms, pixels } = event.data;
  if (setup) {
    track = { width: setup.width, height: setup.height, depth: event.data.depth, points: setup.points, groups: setup.groups, cues: [] };
    dots = setup.volume ? project(track) : null;
    patched = null;
    if (!setup.volume && track.points) {
      patched = new Uint8Array(track.width * track.height * (track.depth ?? 1));
      for (const [x, y, z] of track.points) patched[(z * track.height + y) * track.width + x] = 1;
    }
    if (dots && plane.length !== track.width * track.height * 4) plane = new Uint8ClampedArray(track.width * track.height * 4);
    cue = setup.cue;
  } else if (event.data.geometry) cue = withPixelCueGeometry(cue, event.data.geometry);
  else if (event.data.cue !== undefined) cue = event.data.cue;
  if (!track) throw new Error('灯箱预览缺少矩阵尺寸');
  track.depth = event.data.depth;
  const target = new Uint8ClampedArray(pixels);
  if (dots) {
    target.fill(0);
    for (let i = 3; i < target.length; i += 4) target[i] = 255;
    const size = Math.max(1, Math.min(5, Math.floor(95 / Math.max(track.height, track.width / 2))));
    const varies = pixelVariesBySlice(cue);
    let drawn = false;
    for (let z = dots.length - 1; z >= 0; z--) {
      if (!dots[z]!.length) continue;
      if (!drawn || varies) renderPixelFrame(track, cue, ms, plane, event.data.video, z, event.data.level, event.data.music);
      drawn = true;
      for (const dot of dots[z]!) for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
        const at = 4 * ((dot.y + dy) * 256 + dot.x + dx);
        target[at] = plane[dot.src]!; target[at + 1] = plane[dot.src + 1]!; target[at + 2] = plane[dot.src + 2]!;
      }
    }
  } else {
    renderPixelFrame(track, cue, ms, target, event.data.video, event.data.slice, event.data.level, event.data.music);
    if (patched) {
      const start = track.width * track.height * event.data.slice;
      for (let i = 0; i < target.length; i += 4) if (!patched[start + i / 4]) target[i] = target[i + 1] = target[i + 2] = 0;
    }
  }
  self.postMessage(pixels, { transfer: [pixels] });
};
