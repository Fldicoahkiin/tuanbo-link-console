import { applyPixelScript } from './pixel-script';
import { type NativePlayerStatus, pixelTrackSchema, type PixelCanvasRect, type PixelCaption, type PixelVideo, type PixelImage, type PixelMaterial, type PixelCue, type PixelLayer, type PixelPaint, type PixelTrack, type LinkProject, type MtcFrameRate } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';

export const PIXELS_PER_UNIVERSE = 170;
export function pixelUniverseCount(track: Pick<PixelTrack, 'width' | 'height' | 'depth' | 'points'>, channels = 3): number {
  return Math.ceil((track.points?.length ?? track.width * track.height * (track.depth ?? 1)) / Math.floor(512 / channels));
}

const demands = new WeakMap<LinkProject, { title: string; pixels: number } | null>();
export function projectPixelDemand(project: LinkProject | null, channels = 3): { title: string; universes: number } | null {
  if (!project || project.playbackSource !== 'internal') return null;
  let largest = demands.get(project);
  if (largest === undefined) {
    largest = null;
    for (const item of project.rundown) {
      const track = item.pixelTrack;
      if (!item.enabled || !track?.cues.length) continue;
      const pixels = track.points?.length ?? track.width * track.height * (track.depth ?? 1);
      if (!largest || largest.pixels < pixels) largest = { title: item.title, pixels };
    }
    demands.set(project, largest);
  }
  return largest && { title: largest.title, universes: pixelUniverseCount({ width: largest.pixels, height: 1 }, channels) };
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

/** First whole-millisecond seek whose outgoing MTC frame samples this clip. */
export function pixelCueSeekPosition(cue: Pick<PixelCue, 'startMs' | 'durationMs'>, frameRate: MtcFrameRate, offsetMs: number): number | null {
  const end = cue.startMs + cue.durationMs;
  let from = cue.startMs, to = end;
  if (pixelTimelinePosition(from, frameRate, offsetMs) === from) return from;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (pixelTimelinePosition(middle, frameRate, offsetMs) < cue.startMs) from = middle + 1;
    else to = middle;
  }
  const sampled = pixelTimelinePosition(from, frameRate, offsetMs);
  return sampled >= cue.startMs && sampled < end ? from : null;
}

type VideoPlayback = Pick<PixelCue, 'videoSpeed' | 'videoLoop' | 'videoReverse'> & { video: PixelVideo };
export function pixelVideoFrame(cue: Pick<PixelCue, 'video' | 'videoSpeed' | 'videoLoop' | 'videoReverse'>, elapsed: number): number {
  const video = cue.video!;
  const speed = cue.videoSpeed ?? 1;
  const position = Math.max(0, elapsed) * speed * 30 / 1000;
  const nearest = Math.round(position);
  const frame = Math.round(nearest * 1000 / (30 * speed)) === elapsed ? nearest : Math.floor(position);
  const at = cue.videoLoop === false ? Math.min(frame, video.frames - 1) : frame % video.frames;
  return cue.videoReverse ? video.frames - 1 - at : at;
}

export function pixelMaterialVideos(material: Pick<PixelMaterial, 'video' | 'layers'>): PixelVideo[] {
  const videos = new Map<string, PixelVideo>();
  if (material.video) videos.set(material.video.sha256, material.video);
  for (const layer of material.layers ?? []) {
    if (layer.content?.kind === 'video') videos.set(layer.content.video.sha256, layer.content.video);
  }
  return [...videos.values()];
}

type PixelVideoFrames = { legacy?: Uint8Array; layers: Record<number, Uint8Array> };
export function readPixelMaterialFrames<T extends Uint8Array>(cue: PixelCue | null, ms: number,
  read: (video: PixelVideo, frame: number) => Promise<T>): Promise<PixelVideoFrames> | undefined {
  if (!cue) return undefined;
  const requests: [number, VideoPlayback][] = [];
  if (cue.video) requests.push([-1, { ...cue, video: cue.video }]);
  cue.layers?.forEach((layer, index) => {
    if (!layer.hidden && layer.opacity > 0 && layer.content?.kind === 'video') requests.push([index, layer.content]);
  });
  if (!requests.length) return undefined;
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  const frames: PixelVideoFrames = { layers: {} };
  const pending = new Map<string, Promise<T>>();
  return Promise.all(requests.map(async ([index, playback]) => {
    const position = pixelVideoFrame(playback, elapsed);
    const key = playback.video.sha256 + ':' + position;
    let promise = pending.get(key);
    if (!promise) {
      promise = read(playback.video, position);
      pending.set(key, promise);
    }
    const data = await promise;
    if (index < 0) frames.legacy = data;
    else frames.layers[index] = data;
  })).then(() => frames);
}

export function pixelVideoRelativePath(video: PixelVideo): string {
  return 'assets/pixel-video/' + video.sha256 + '.rgb';
}

/** Both inputs are already on the same timeline frame. A static colour can be held. */
export function pixelFrameKey(cue: PixelCue | null, ms: number): number {
  if (!cue) return -1;
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  const animates = (paint: PixelPaint) => paint.effect !== 'solid' && paint.effect !== 'gradient';
  if (cue.macro || cue.sound || elapsed < (cue.fadeInMs ?? 0) || (cue.sourceDurationMs ?? cue.durationMs) - elapsed <= (cue.fadeOutMs ?? 0)
    || (cue.caption?.speed ?? 0) > 0 || animates(cue) || cue.layers?.some(layer => !layer.hidden && layer.opacity > 0 && (layer.content
      ? layer.content.kind === 'video' || (layer.content.kind === 'text' && layer.content.caption.speed > 0)
      : animates(layer)))) return elapsed;
  return cue.video ? pixelVideoFrame(cue, elapsed) : -1;
}

function blendChannel(background: number, value: number, mode: PixelLayer['blend'], opacity: number): number {
  let mixed = value;
  if (mode === 'difference') mixed = Math.abs(background - value);
  if (mode === 'subtract') mixed = Math.max(0, background - value);
  if (mode === 'lighten') mixed = Math.max(background, value);
  if (mode === 'darken') mixed = Math.min(background, value);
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

type CanvasSize = Pick<PixelTrack, 'width' | 'height'>;

export function pixelMediaRect(track: CanvasSize, material: Pick<PixelMaterial, 'mediaRect'>): PixelCanvasRect {
  return material.mediaRect ?? { x: 0, y: 0, width: track.width, height: track.height };
}

export function pixelPaintRect(track: CanvasSize, paint: PixelPaint & Pick<PixelLayer, 'area'>): PixelCanvasRect {
  if (paint.paintRect) return paint.paintRect;
  const area = paint.area;
  if (!area) return { x: 0, y: 0, width: track.width, height: track.height };
  const x = Math.floor(track.width * area.x / 100), y = Math.floor(track.height * area.y / 100);
  return { x, y, width: Math.min(track.width - x, Math.max(1, Math.round(track.width * area.width / 100))),
    height: Math.min(track.height - y, Math.max(1, Math.round(track.height * area.height / 100))) };
}

export function pixelCaptionRect(track: CanvasSize, caption: PixelCaption, elapsed = 0): PixelCanvasRect {
  const rect = caption.rect ?? { x: 0, y: Math.floor((track.height - caption.height) / 2), width: caption.width, height: caption.height };
  if (caption.speed === 0 || elapsed <= 0) return rect;
  const first = Math.min(-rect.width, rect.x), last = Math.max(track.width, rect.x);
  const span = last - first;
  const shift = Math.floor(elapsed * caption.speed / 1000) % span;
  const position = rect.x + (caption.backwards ? shift : -shift);
  return { ...rect, x: position < first ? position + span : position > last ? position - span : position };
}

// An LED belongs to the rectangle when its centre lies inside the half-open bounds.
function visiblePixels(track: CanvasSize, rect: PixelCanvasRect) {
  return { left: Math.max(0, Math.ceil(rect.x - 0.5)), top: Math.max(0, Math.ceil(rect.y - 0.5)),
    right: Math.min(track.width, Math.ceil(rect.x + rect.width - 0.5)), bottom: Math.min(track.height, Math.ceil(rect.y + rect.height - 0.5)) };
}

function drawPaint(track: PixelTrack, paint: PixelPaint, elapsed: number, pixels: Uint8ClampedArray, layer?: PixelLayer, slice = 0): void {
  if (layer?.hidden || layer?.opacity === 0) return;
  const a = parseInt(paint.color.slice(1), 16), b = parseInt(paint.secondColor.slice(1), 16);
  const r = a >>> 16, g = a >>> 8 & 255, blue = a & 255;
  const dr = (b >>> 16) - r, dg = (b >>> 8 & 255) - g, db = (b & 255) - blue;
  const forward = (elapsed % paint.periodMs) / paint.periodMs;
  const phase = paint.reverse ? (1 - forward) % 1 : forward;
  const repeat = paint.repeat ?? 1;
  const pulse = (1 - Math.cos(phase * 2 * Math.PI)) / 2;
  const rect = pixelPaintRect(track, layer ?? paint);
  const { width, height } = rect;
  const bounds = visiblePixels(track, rect);
  if (!layer && paint.paintRect) clearPixelFrame(pixels);
  const rings = !layer?.area && !paint.paintRect && paint.effect === 'rings' ? ringDistances(track) : null;
  const variesByRow = ['rings', 'vertical', 'checker', 'diagonal', 'wave', 'plasma', 'splitY', 'fillUp'].includes(paint.effect);
  const copyRow = !layer && !paint.paintRect && !variesByRow && height > 1;
  const bottom = copyRow ? 1 : bounds.bottom;
  const travel = 1 - Math.abs(forward * 2 - 1);
  const edge = paint.reverse ? 1 - travel : travel;
  for (let row = bounds.top; row < bottom; row++) for (let column = bounds.left; column < bounds.right; column++) {
    const x = column - rect.x, y = row - rect.y;
    if (layer?.shape && !withinShape(layer.shape, (x + 0.5) / width, (y + 0.5) / height)) continue;
    const i = (row * track.width + column) * 4;
    let mix = 0;
    switch (paint.effect) {
      case 'gradient': mix = Math.min(1, (x % Math.ceil(width / repeat)) / Math.max(1, Math.ceil(width / repeat) - 1)); if (paint.reverse) mix = 1 - mix; break;
      case 'chase': mix = (repeat * x / width - phase + 1) % 1; break;
      case 'vertical': mix = (repeat * y / height - phase + 1) % 1; break;
      case 'checker': mix = (Math.floor(x + 0.5) + Math.floor(y + 0.5) + Math.floor(phase * 2)) % 2; break;
      case 'rings': mix = (repeat * (rings ? rings[i / 4]! : Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) * 2 / Math.max(width, height)) - phase + 1) % 1; break;
      case 'pulse': mix = pulse; break;
      case 'diagonal': mix = ((x / width + y / height) * repeat + 1 - phase) % 1; break;
      case 'wave': mix = (1 + Math.sin(2 * Math.PI * ((x / width + y / height) * repeat - phase))) / 2; break;
      case 'plasma': mix = (2 + Math.sin(2 * Math.PI * (x * repeat / width - phase)) + Math.cos(2 * Math.PI * (y * repeat / height + phase))) / 4; break;
      case 'wipe': mix = (x * repeat / width) % 1 <= phase ? 1 : 0; break;
      case 'depthChase': mix = (repeat * slice / (track.depth ?? 1) + 1 - phase) % 1; break;
      case 'slideX': {
        const position = ((x + 0.5) * repeat / width) % 1;
        const band = Math.min(1, Math.max(0.25, repeat / width)), start = edge * (1 - band);
        mix = position >= start && position < start + band ? 0 : 1;
        break;
      }
      case 'splitY': mix = Math.abs(2 * (((y + 0.5) * repeat / height) % 1) - 1) >= edge ? 0 : 1; break;
      case 'fillUp': {
        const fromBottom = 1 - (((y + 0.5) * repeat / height) % 1);
        mix = fromBottom <= Math.min(1, phase * 8 / 7) ? 0 : 1;
        break;
      }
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
  if (copyRow) {
    const stride = track.width * 4;
    for (let at = stride; at < pixels.length; at += stride) pixels.copyWithin(at, 0, stride);
  }
}

function withinShape(shape: NonNullable<PixelLayer['shape']>, x: number, y: number): boolean {
  return shape === 'ellipse' ? (2 * x - 1) ** 2 + (2 * y - 1) ** 2 <= 1 : Math.abs(2 * x - 1) <= y;
}

const imagePixels = new WeakMap<PixelImage, Uint8Array>();
function imageData(image: PixelImage): Uint8Array {
  let rgba = imagePixels.get(image);
  if (!rgba) {
    const bytes = atob(image.rgba);
    rgba = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) rgba[i] = bytes.charCodeAt(i);
    imagePixels.set(image, rgba);
  }
  return rgba;
}

type MediaAppearance = Pick<PixelCue, 'mediaRect' | 'mediaTint' | 'mediaOpacity' | 'mediaRotation' | 'mediaMirrorX' | 'mediaMirrorY' | 'mediaGray'>;
function drawMedia(track: PixelTrack, image: Pick<PixelImage, 'width' | 'height'>, data: Uint8Array, stride: 3 | 4,
  cue: MediaAppearance, pixels: Uint8ClampedArray, layer?: PixelLayer): void {
  const tint = parseInt((cue.mediaTint ?? '#ffffff').slice(1), 16);
  const filter = [tint >>> 16, tint >>> 8 & 255, tint & 255];
  const opacity = (cue.mediaOpacity ?? 1) * (layer?.opacity ?? 1);
  const rotation = cue.mediaRotation ?? 0;
  const rect = pixelMediaRect(track, cue), bounds = visiblePixels(track, rect);
  for (let y = bounds.top; y < bounds.bottom; y++) {
    const relativeY = y + 0.5 - rect.y;
    const v = (cue.mediaMirrorY ? rect.height - relativeY : relativeY) / rect.height;
    for (let x = bounds.left; x < bounds.right; x++) {
      const i = (y * track.width + x) * 4;
      const relativeX = x + 0.5 - rect.x;
      const u = (cue.mediaMirrorX ? rect.width - relativeX : relativeX) / rect.width;
      const sx = rotation === 90 ? v : rotation === 180 ? 1 - u : rotation === 270 ? 1 - v : u;
      const sy = rotation === 90 ? 1 - u : rotation === 180 ? 1 - v : rotation === 270 ? u : v;
      const from = (Math.min(image.height - 1, Math.floor(sy * image.height)) * image.width + Math.min(image.width - 1, Math.floor(sx * image.width))) * stride;
      const alpha = stride === 4 ? opacity * data[from + 3]! / 255 : opacity;
      const gray = cue.mediaGray ? 0.2126 * data[from]! + 0.7152 * data[from + 1]! + 0.0722 * data[from + 2]! : null;
      for (let channel = 0; channel < 3; channel++) {
        const base = pixels[i + channel]!;
        const source = (gray ?? data[from + channel]!) * filter[channel]! / 255;
        pixels[i + channel] = blendChannel(base, source, layer?.blend ?? 'normal', alpha);
      }
    }
  }
}

const captionAlpha = new WeakMap<PixelCaption, Uint8Array>();
function drawCaption(track: PixelTrack, caption: PixelCaption, elapsed: number, pixels: Uint8ClampedArray, layer?: PixelLayer): void {
  let alpha = captionAlpha.get(caption);
  if (!alpha) {
    alpha = Uint8Array.from(atob(caption.alpha), char => char.charCodeAt(0)); captionAlpha.set(caption, alpha);
  }
  const rgb = parseInt(caption.color.slice(1), 16);
  const channels = [rgb >>> 16, rgb >>> 8 & 255, rgb & 255];
  const rect = pixelCaptionRect(track, layer?.paintRect ? { ...caption, rect: layer.paintRect } : caption, elapsed), bounds = visiblePixels(track, rect);
  for (let y = bounds.top; y < bounds.bottom; y++) {
    const sy = Math.min(caption.height - 1, Math.floor((y + 0.5 - rect.y) * caption.height / rect.height));
    for (let x = bounds.left; x < bounds.right; x++) {
      const sx = Math.min(caption.width - 1, Math.floor((x + 0.5 - rect.x) * caption.width / rect.width));
      const opacity = alpha[sy * caption.width + sx]! / 255 * (layer?.opacity ?? 1);
      const at = 4 * (y * track.width + x);
      for (let c = 0; c < 3; c++) pixels[at + c] = blendChannel(pixels[at + c]!, channels[c]!, layer?.blend ?? 'normal', opacity);
    }
  }
}

function drawVisualLayer(track: PixelTrack, layer: PixelLayer, elapsed: number, pixels: Uint8ClampedArray, video: Uint8Array | undefined, slice: number): void {
  if (layer.hidden || layer.opacity === 0) return;
  const { content } = layer;
  switch (content?.kind) {
    case 'text': drawCaption(track, content.caption, elapsed, pixels, layer); break;
    case 'image': drawMedia(track, content.image, imageData(content.image), 4, { ...content, mediaRect: layer.paintRect }, pixels, layer); break;
    case 'video':
      if (video?.length !== content.video.width * content.video.height * 3) throw new Error('缺少当前灯箱视频帧');
      drawMedia(track, content.video, video, 3, { ...content, mediaRect: layer.paintRect }, pixels, layer);
      break;
    default: drawPaint(track, layer, elapsed, pixels, layer, slice);
  }
}

// The native audio engine already measures stereo peaks and a 2048-point FFT.
export class PixelSoundInput {
  private held: { session: string; item: string; band: string; ms: number; value: number } | null = null;
  private pausedMs: number | null = null;
  read(status: Pick<NativePlayerStatus, 'status' | 'itemId' | 'sessionId' | 'analysis' | 'sampleRate' | 'positionMs'> | null, item: string, band: NonNullable<PixelCue['sound']>['band']): number {
    if (!status || status.itemId !== item) { this.held = null; this.pausedMs = null; return 0; }
    if (status.status === 'paused') {
      const held = this.held;
      const samePosition = this.pausedMs === null ? held && Math.abs(held.ms - status.positionMs) < 60 : status.positionMs === this.pausedMs;
      this.pausedMs = status.positionMs;
      if (samePosition && held?.session === status.sessionId && held.item === item && held.band === band) return held.value;
      this.held = null; return 0;
    }
    this.pausedMs = null;
    const analysis = status.analysis;
    if (status.status !== 'playing' || !analysis) { this.held = null; return 0; }
    let value = Math.max(...analysis.peaks);
    if (band !== 'level') {
      const low = band === 'bass' ? 20 : band === 'mid' ? 250 : 4000;
      const high = band === 'bass' ? 250 : band === 'mid' ? 4000 : 20000;
      const binHz = status.sampleRate / analysis.fftSize;
      let peak = 0;
      for (let i = Math.ceil(low / binHz); i < Math.min(analysis.spectrum.length, Math.ceil(high / binHz)); i++) peak = Math.max(peak, analysis.spectrum[i]!);
      value = peak / 255;
    }
    this.held = { session: status.sessionId, item, band, ms: status.positionMs, value };
    return value;
  }
}

function macroFilter(macro: NonNullable<PixelCue['macro']>, elapsed: number): number[] {
  const steps = macro.steps;
  const length = steps.reduce((total, step) => total + step.durationMs, 0);
  let t = macro.loop ? elapsed % length : Math.min(elapsed, length);
  let i = 0;
  while (i < steps.length - 1 && t >= steps[i]!.durationMs) t -= steps[i++]!.durationMs;
  const step = steps[i]!, next = steps[i + 1] ?? (macro.loop ? steps[0]! : step);
  const a = parseInt(step.color.slice(1), 16), b = parseInt(next.color.slice(1), 16);
  const mix = step.fade ? t / step.durationMs : 0;
  return [16, 8, 0].map(shift => (((a >> shift & 255) * step.gain * (1 - mix)) + ((b >> shift & 255) * next.gain * mix)) / 255);
}

function clearPixelFrame(pixels: Uint8ClampedArray): void {
  pixels.fill(0);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
}

/** The clock is absolute, so a seek, pause or replay resolves the same layer mix and fades. */
export function renderPixelFrame(track: PixelTrack, cue: PixelCue | null, ms: number, pixels: Uint8ClampedArray, videoFrames?: Uint8Array | PixelVideoFrames, slice = 0, soundLevel = 0): void {
  if (pixels.length !== track.width * track.height * 4) throw new Error('灯箱尺寸与画面不一致');
  if (!cue) {
    clearPixelFrame(pixels);
    return;
  }
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  drawPaint(track, cue, elapsed, pixels, undefined, slice);
  if (cue.image) drawMedia(track, cue.image, imageData(cue.image), 4, cue, pixels);
  if (cue.video) {
    const videoFrame = videoFrames instanceof Uint8Array ? videoFrames : videoFrames?.legacy;
    if (videoFrame?.length !== cue.video.width * cue.video.height * 3) throw new Error('缺少当前灯箱视频帧');
    drawMedia(track, cue.video, videoFrame, 3, cue, pixels);
  }
  const layerFrames = videoFrames instanceof Uint8Array ? undefined : videoFrames?.layers;
  cue.layers?.forEach((layer, index) => drawVisualLayer(track, layer, elapsed, pixels, layerFrames?.[index], slice));
  if (cue.caption) drawCaption(track, cue.caption, elapsed, pixels);
  if (cue.script) applyPixelScript(cue.script, track, slice, pixels);
  const gain = (cue.brightness ?? 1) * Math.max(0, Math.min(1, cue.fadeInMs ? elapsed / cue.fadeInMs : 1, cue.fadeOutMs ? ((cue.sourceDurationMs ?? cue.durationMs) - elapsed) / cue.fadeOutMs : 1));
  const sound = cue.sound;
  const level = sound ? Math.max(sound.floor, Math.min(1, soundLevel * sound.sensitivity)) : 1;
  const color = cue.macro ? macroFilter(cue.macro, elapsed) : null;
  const firstLitRow = sound?.mode === 'bar' ? track.height - Math.round(track.height * level) : 0;
  const intensity = gain * (sound?.mode === 'brightness' ? level : 1);
  if (intensity < 1 || color || firstLitRow) for (let i = 0; i < pixels.length; i += 4) {
    const amount = i < firstLitRow * track.width * 4 ? 0 : intensity;
    pixels[i] = pixels[i]! * amount * (color?.[0] ?? 1);
    pixels[i + 1] = pixels[i + 1]! * amount * (color?.[1] ?? 1);
    pixels[i + 2] = pixels[i + 2]! * amount * (color?.[2] ?? 1);
  }
}
