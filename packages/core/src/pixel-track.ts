import { pixelTrackSchema, type PixelImage, type PixelCue, type PixelLayer, type PixelPaint, type PixelTrack, type LinkProject, type MtcFrameRate } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';

export const PIXELS_PER_UNIVERSE = 170;
export function pixelUniverseCount(track: Pick<PixelTrack, 'width' | 'height'>): number {
  return Math.ceil(track.width * track.height / PIXELS_PER_UNIVERSE);
}

const demands = new WeakMap<LinkProject, { title: string; universes: number } | null>();
export function projectPixelDemand(project: LinkProject | null): { title: string; universes: number } | null {
  if (!project || project.playbackSource !== 'internal') return null;
  const cached = demands.get(project);
  if (cached !== undefined) return cached;
  let demand: { title: string; universes: number } | null = null;
  for (const item of project.rundown) {
    if (!item.enabled || !item.pixelTrack?.cues.length) continue;
    const universes = pixelUniverseCount(item.pixelTrack);
    if (!demand || demand.universes < universes) demand = { title: item.title, universes };
  }
  demands.set(project, demand);
  return demand;
}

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

export const emptyPixelTrack: PixelTrack = { width: 32, height: 8, cues: [] };

export function placePixelCue(track: PixelTrack, cue: PixelCue, replaceId?: string): PixelTrack {
  const other = replaceId ? track.cues.filter(value => value.id !== replaceId) : track.cues;
  if (other.some(value => value.startMs < cue.startMs + cue.durationMs && cue.startMs < value.startMs + value.durationMs)) {
    throw new Error('这段时间已有灯箱片段，请选择轨道上的空位');
  }
  return { ...track, cues: [...other, cue].sort((a, b) => a.startMs - b.startMs) };
}

export type PixelTimelineChange =
  | { kind: 'move' | 'trim'; startMs: number; durationMs: number }
  | { kind: 'split'; atMs: number; rightId: string }
  | { kind: 'remove' }
  | { kind: 'copy'; atMs: number; copyId: string };

/** The two sides of a split sample the same effect phase and fade envelope as the original. */
export function editPixelCue(track: PixelTrack, cue: PixelCue, change: PixelTimelineChange): PixelTrack {
  if (!track.cues.includes(cue)) throw new Error('灯箱片段已变化，请重新选择');
  const other = track.cues.filter(value => value !== cue);
  const end = cue.startMs + cue.durationMs;
  function trimmed(startMs: number, durationMs: number): PixelCue {
    const offset = (cue.sourceOffsetMs ?? 0) + startMs - cue.startMs;
    const envelope = cue.sourceDurationMs ?? cue.durationMs;
    return { ...cue, startMs, durationMs, sourceOffsetMs: Math.max(0, offset), sourceDurationMs: Math.max(envelope - Math.min(0, offset), Math.max(0, offset) + durationMs) };
  }
  switch (change.kind) {
    case 'remove': break;
    case 'copy': return placePixelCue(track, { ...cue, id: change.copyId, startMs: change.atMs });
    case 'move': return placePixelCue(track, { ...cue, startMs: change.startMs }, cue.id);
    case 'trim': return placePixelCue(track, trimmed(change.startMs, change.durationMs), cue.id);
    case 'split': {
      if (change.atMs <= cue.startMs || change.atMs >= end) throw new Error('请把播放头放在灯箱片段内部分割');
      other.push(trimmed(cue.startMs, change.atMs - cue.startMs), { ...trimmed(change.atMs, end - change.atMs), id: change.rightId });
      break;
    }
  }
  other.sort((a, b) => a.startMs - b.startMs);
  return { ...track, cues: other };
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

/** Song-relative millisecond represented by the current outgoing MIDI timecode frame.
 * As in the native timecode_frame_position, restore a frame selected in the editor
 * only if it round-trips through the project's millisecond storage. */
export function pixelTimelinePosition(ms: number, frameRate: MtcFrameRate, offsetMs: number): number {
  const numerator = frameRate === '29.97df' ? 30000 : Number(frameRate);
  const denominator = frameRate === '29.97df' ? 1001000 : 1000;
  const offsetFrames = offsetMs * numerator / denominator;
  const selected = Math.round(offsetFrames);
  const origin = Math.round(selected * denominator / numerator) === offsetMs ? selected : offsetFrames;
  const position = origin + ms * numerator / denominator;
  const nearest = Math.round(position);
  const tolerance = 4 * Number.EPSILON * Math.max(1, position);
  const frame = Math.abs(position - nearest) <= tolerance ? nearest : Math.floor(position);
  return Math.max(0, Math.round((frame - origin) * denominator / numerator));
}

/** Both inputs are already on the same timeline frame. A static colour can be held. */
export function pixelFrameKey(cue: PixelCue | null, ms: number): number {
  if (!cue) return -1;
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  const animates = (paint: PixelPaint) => paint.effect !== 'solid' && paint.effect !== 'gradient';
  if (elapsed < (cue.fadeInMs ?? 0) || (cue.sourceDurationMs ?? cue.durationMs) - elapsed <= (cue.fadeOutMs ?? 0)
    || animates(cue) || cue.layers?.some(layer => layer.opacity > 0 && animates(layer))) return elapsed;
  return -1;
}

function blendChannel(background: number, value: number, mode: PixelLayer['blend'], opacity: number): number {
  let mixed = value;
  if (mode === 'add') mixed = Math.min(255, background + value);
  if (mode === 'multiply') mixed = background * value / 255;
  if (mode === 'screen') mixed = 255 - (255 - background) * (255 - value) / 255;
  return background + (mixed - background) * opacity;
}

const distances = new WeakMap<PixelTrack, Float32Array>();
function ringDistances(track: PixelTrack): Float32Array {
  const known = distances.get(track);
  if (known) return known;
  const values = new Float32Array(track.width * track.height);
  const scale = 2 / Math.max(track.width, track.height);
  for (let y = 0; y < track.height; y++) for (let x = 0; x < track.width; x++) {
    values[y * track.width + x] = Math.hypot(x + 0.5 - track.width / 2, y + 0.5 - track.height / 2) * scale;
  }
  distances.set(track, values);
  return values;
}

function drawPaint(track: PixelTrack, paint: PixelPaint, elapsed: number, pixels: Uint8ClampedArray, layer?: PixelLayer): void {
  if (layer?.opacity === 0) return;
  const a = parseInt(paint.color.slice(1), 16), b = parseInt(paint.secondColor.slice(1), 16);
  const r = a >>> 16, g = a >>> 8 & 255, blue = a & 255;
  const dr = (b >>> 16) - r, dg = (b >>> 8 & 255) - g, db = (b & 255) - blue;
  const phase = (elapsed % paint.periodMs) / paint.periodMs;
  const pulse = (1 - Math.cos(phase * 2 * Math.PI)) / 2;
  const rings = paint.effect === 'rings' ? ringDistances(track) : null;
  const variesByRow = rings || paint.effect === 'vertical' || paint.effect === 'checker';
  const rows = layer || variesByRow ? track.height : 1;
  let i = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < track.width; x++, i += 4) {
    let mix = 0;
    switch (paint.effect) {
      case 'gradient': mix = x / Math.max(1, track.width - 1); break;
      case 'chase': mix = (x / track.width - phase + 1) % 1; break;
      case 'vertical': mix = (y / track.height - phase + 1) % 1; break;
      case 'checker': mix = (x + y + Math.floor(phase * 2)) % 2; break;
      case 'rings': mix = (rings![i / 4]! - phase + 1) % 1; break;
      case 'pulse': mix = pulse; break;
      case 'solid': break;
    }
    const red = r + dr * mix, green = g + dg * mix, bl = blue + db * mix;
    if (layer) {
      pixels[i] = blendChannel(pixels[i]!, red, layer.blend, layer.opacity);
      pixels[i + 1] = blendChannel(pixels[i + 1]!, green, layer.blend, layer.opacity);
      pixels[i + 2] = blendChannel(pixels[i + 2]!, bl, layer.blend, layer.opacity);
    } else {
      pixels[i] = red; pixels[i + 1] = green; pixels[i + 2] = bl; pixels[i + 3] = 255;
    }
  }
  if (rows === 1 && track.height > 1) {
    const stride = track.width * 4;
    for (let at = stride; at < pixels.length; at += stride) pixels.copyWithin(at, 0, stride);
  }
}

const imagePixels = new WeakMap<PixelImage, Uint8Array>();
function drawImage(track: PixelTrack, image: PixelImage, pixels: Uint8ClampedArray): void {
  let rgba = imagePixels.get(image);
  if (!rgba) {
    const bytes = atob(image.rgba);
    rgba = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) rgba[i] = bytes.charCodeAt(i);
    imagePixels.set(image, rgba);
  }
  for (let y = 0, i = 0; y < track.height; y++) {
    const row = Math.floor(y * image.height / track.height) * image.width;
    for (let x = 0; x < track.width; x++, i += 4) {
      const from = (row + Math.floor(x * image.width / track.width)) * 4;
      const alpha = rgba[from + 3]! / 255;
      for (let channel = 0; channel < 3; channel++) {
        const base = pixels[i + channel]!;
        pixels[i + channel] = base + (rgba[from + channel]! - base) * alpha;
      }
    }
  }
}

/** The clock is absolute, so a seek, pause or replay resolves the same layer mix and fades. */
export function renderPixelFrame(track: PixelTrack, cue: PixelCue | null, ms: number, pixels: Uint8ClampedArray): void {
  if (pixels.length !== track.width * track.height * 4) throw new Error('灯箱尺寸与画面不一致');
  if (!cue) {
    pixels.fill(0);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    return;
  }
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  drawPaint(track, cue, elapsed, pixels);
  if (cue.image) drawImage(track, cue.image, pixels);
  for (const layer of cue.layers ?? []) drawPaint(track, layer, elapsed, pixels, layer);
  const gain = Math.max(0, Math.min(1, cue.fadeInMs ? elapsed / cue.fadeInMs : 1, cue.fadeOutMs ? ((cue.sourceDurationMs ?? cue.durationMs) - elapsed) / cue.fadeOutMs : 1));
  if (gain < 1) for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = pixels[i]! * gain; pixels[i + 1] = pixels[i + 1]! * gain; pixels[i + 2] = pixels[i + 2]! * gain;
  }
}
