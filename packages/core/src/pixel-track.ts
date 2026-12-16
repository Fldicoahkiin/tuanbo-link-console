import { triggeredEffects, audioPixelEffects, proceduralEffects, type PixelMusicFrame } from '@tb/schema';
import { triggerFrame, triggerIntensity, morseFrame, paintRamp, proceduralValue } from './pixel-procedural';
import { compileDisplayMacro } from '@tb/schema';
import { applyPixelScript } from './pixel-script';
import { type NativePlayerStatus, pixelTrackSchema, type PixelOutputTrack, type PixelCanvasRect, type PixelCaption, type PixelVideo, type PixelImage, type PixelMaterial, type PixelCue, type PixelLayer, type PixelPaint, type PixelTrack, type LinkProject, type MtcFrameRate } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';

export const PIXELS_PER_UNIVERSE = 170;
export function pixelUniverseCount(track: Pick<PixelTrack, 'width' | 'height' | 'depth' | 'points'>, channels = 3): number {
  return Math.ceil((track.points?.length ?? track.width * track.height * (track.depth ?? 1)) / Math.floor(512 / channels));
}

const demands = new WeakMap<LinkProject, { title: string; pixels: number; usesStage: boolean } | null>();
export function projectPixelDemand(project: LinkProject | null, channels = 3): { title: string; universes: number; usesStage?: boolean } | null {
  if (!project || project.playbackSource !== 'internal') return null;
  let largest = demands.get(project);
  if (largest === undefined) {
    largest = null;
    let usesStage = false;
    for (const item of project.rundown) {
      const track = item.pixelTrack;
      if (!item.enabled || !track?.cues.length) continue;
      const pixels = track.useStage ? 0 : track.points?.length ?? track.width * track.height * (track.depth ?? 1);
      if (track.useStage) usesStage = true;
      if (!largest || largest.pixels < pixels) largest = { title: item.title, pixels, usesStage };
      else largest.usesStage = usesStage;
    }
    demands.set(project, largest);
  }
  return largest && { title: largest.title, ...(largest.usesStage ? { usesStage: true } : {}), universes: pixelUniverseCount({ width: largest.pixels, height: 1 }, channels) };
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

const lacksHit = (paint: PixelPaint) => triggeredEffects.some(effect => effect === paint.effect) && !paint.triggers?.hits.length && paint.entryHitMs === undefined;

export function needsPixelEntryHit(material: PixelMaterial): boolean {
  return lacksHit(material) || !!material.layers?.some(layer => !layer.hidden && (lacksHit(layer) || layer.mixLayers?.some(child => !child.hidden && lacksHit(child))));
}

/** Anchor the one-shot to the source clock so a trim or split never doubles a hit. */
export function addPixelEntryHit(material: PixelMaterial): PixelMaterial {
  const offset = material.sourceOffsetMs ?? 0;
  const patch = (paint: PixelPaint, ms: number) => lacksHit(paint) ? {entryHitMs:ms} : {};
  return {...material,...patch(material,offset), layers:material.layers?.map(layer=>{
    if (layer.hidden) return layer;
    const elapsed=Math.max(0,offset-(layer.timing?.startMs ?? 0));
    return {...layer,...patch(layer,elapsed),mixLayers:layer.mixLayers?.map(child=>child.hidden?child:{...child,...patch(child,elapsed)})};
  })};
}

export const emptyPixelTrack: PixelTrack = { width: 32, height: 8, cues: [] };

export function placePixelCue(track: PixelTrack, entries: PixelCue | PixelCue[], replaceId?: string): PixelTrack {
  const other = replaceId ? track.cues.filter(value => value.id !== replaceId) : track.cues;
  const cues = other.concat(entries).sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < cues.length; i++) {
    const previous = cues[i - 1]!;
    if (previous.startMs + previous.durationMs > cues[i]!.startMs)
      throw new Error('这段时间已有灯箱片段，请选择轨道上的空位');
  }
  return { ...track, cues };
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
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  const requests: [number, VideoPlayback, number][] = [];
  if (cue.video) requests.push([-1, { ...cue, video: cue.video }, elapsed]);
  cue.layers?.forEach((layer, index) => {
    const at = elapsed - (layer.timing?.startMs ?? 0);
    if (!layer.hidden && layer.opacity > 0 && layer.content?.kind === 'video' && (!layer.timing || (at >= 0 && at < layer.timing.durationMs))) requests.push([index, layer.content, at]);
  });
  if (!requests.length) return undefined;
  const frames: PixelVideoFrames = { layers: {} };
  const pending = new Map<string, Promise<T>>();
  return Promise.all(requests.map(async ([index, playback, at]) => {
    const position = pixelVideoFrame(playback, at);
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

const audioKinds: ReadonlySet<string> = new Set(audioPixelEffects);
export function usesPixelMusic(cue: Pick<PixelCue, 'effect' | 'layers' | 'script'> | null | undefined): boolean {
  const soundScript = (ops: PixelCue['script'])=>ops?.some(op=>op.op==='vectors' && op.source.includes('GetSoundLevel'));
  const reacts = (layer: PixelLayer) => soundScript(layer.postScript) || audioKinds.has(layer.effect) || !!layer.displayMacro?.source.includes('GetSoundLevel');
  return !!cue && (soundScript(cue.script) || audioKinds.has(cue.effect) || !!cue.layers?.some(layer => !layer.hidden && (reacts(layer) || layer.mixLayers?.some(child => !child.hidden && reacts(child)))));
}
export function pixelMusicFrame(analysis: NativePlayerStatus['analysis'], sampleRate: number): PixelMusicFrame | undefined {
  if (!analysis || sampleRate <= 0) return undefined;
  const bars = Array<number>(32).fill(0), binHz = sampleRate / analysis.fftSize;
  let loudest = 0, frequency = 0;
  for (let i = 1; i < analysis.spectrum.length; i++) {
    const hz = i * binHz;
    if (hz < 20 || hz > 20000) continue;
    const column = Math.min(31, Math.floor(32 * Math.log(hz / 20) / Math.log(1000)));
    const value = analysis.spectrum[i]!;
    bars[column] = Math.max(bars[column]!,value);
    if (hz >= 40 && hz <= 5000 && value > loudest) { loudest = value; frequency = hz; }
  }
  const note = frequency ? ((Math.round(69 + 12 * Math.log2(frequency / 440)) % 12) + 12) % 12 : 0;
  return { bars, note, stereo: analysis.peaks, envelope:analysis.envelope, waveLine:analysis.waveLine, peak: Math.max(...analysis.peaks) };
}
export function pixelVariesBySlice(cue: PixelCue | null): boolean {
  const spatial = (paint: PixelPaint) => paint.effect === 'depthChase';
  return !!cue && (spatial(cue) || !!cue.script?.some(op => (op.op === 'pixel' || op.op === 'vertexReveal' || op.op === 'vectors')) || !!cue.layers?.some(layer =>
    spatial(layer) || layer.postScript?.some(op => (op.op === 'pixel' || op.op === 'vertexReveal' || op.op === 'vectors')) || layer.mixLayers?.some(child => spatial(child) || child.postScript?.some(op => (op.op === 'pixel' || op.op === 'vertexReveal' || op.op === 'vectors')))));
}
/** Both inputs are already on the same timeline frame. A static colour can be held. */
export function pixelFrameKey(cue: PixelCue | null, ms: number): number {
  if (!cue) return -1;
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  const animates = (paint: PixelPaint) => paint.effect !== 'solid' && paint.effect !== 'gradient';
  const reveal = (ops: PixelCue['script']) => ops?.some(op => op.op === 'vertexReveal' || op.op === 'vectors');
  if (reveal(cue.script) || cue.layers?.some(layer => reveal(layer.postScript) || layer.mixLayers?.some(child => reveal(child.postScript)))) return elapsed;
  if (cue.layers?.some(layer => layer.timing && !layer.hidden) || cue.macro || cue.sound || elapsed < (cue.fadeInMs ?? 0) || (cue.sourceDurationMs ?? cue.durationMs) - elapsed <= (cue.fadeOutMs ?? 0)
    || (cue.caption?.speed ?? 0) > 0 || animates(cue) || cue.layers?.some(layer => !layer.hidden && layer.opacity > 0 && (layer.content
      ? layer.content.kind === 'video' || (layer.content.kind === 'text' && layer.content.caption.speed > 0)
      : animates(layer) || !!layer.credits || !!layer.displayMacro || !!layer.lettering?.speed || !!layer.textFrames || layer.mixLayers?.some(child => !child.hidden && child.opacity > 0 && (animates(child) || !!child.credits || !!child.displayMacro || !!child.lettering?.speed || !!child.textFrames))))) return elapsed;
  return cue.video ? pixelVideoFrame(cue, elapsed) : -1;
}

const burn = (b: number, v: number) => b >= 255 ? 255 : v <= 0 ? 0 : Math.max(0, 255 - (255 - b) * 255 / v);
const dodge = (b: number, v: number) => b <= 0 ? 0 : v >= 255 ? 255 : Math.min(255, b * 255 / (255 - v));
const overlay = (b: number, v: number) => b < 127.5 ? 2 * b * v / 255 : 255 - 2 * (255 - b) * (255 - v) / 255;

function blendChannel(background: number, value: number, mode: PixelLayer['blend'], opacity: number): number {
  let mixed: number;
  switch (mode) {
    case 'mask': case 'negativeMask': throw new Error('遮罩需要两层像素的透明度');
    case 'normal': mixed = value; break;
    case 'difference': mixed = Math.abs(background - value); break;
    case 'subtract': mixed = Math.max(0, background - value); break;
    case 'lighten': mixed = Math.max(background,value); break;
    case 'darken': mixed = Math.min(background,value); break;
    case 'add': mixed = Math.min(255,background + value); break;
    case 'multiply': mixed = background * value / 255; break;
    case 'screen': mixed = 255 - (255 - background) * (255 - value) / 255; break;
    case 'burn': mixed = burn(background,value); break;
    case 'dodge': mixed = dodge(background,value); break;
    case 'linearBurn': mixed = Math.max(0,background + value - 255); break;
    case 'overlay': mixed = overlay(background,value); break;
    case 'hardLight': mixed = overlay(value,background); break;
    case 'softLight': {
      const b = background / 255, v = value / 255;
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      mixed = 255 * (v <= 0.5 ? b - (1 - 2 * v) * b * (1 - b) : b + (2 * v - 1) * (d - b)); break;
    }
    case 'vivid': mixed = value < 127.5 ? burn(background,2 * value) : dodge(background,2 * value - 255); break;
    case 'linearLight': mixed = Math.min(255,Math.max(0,background + 2 * value - 255)); break;
    case 'pin': mixed = value < 127.5 ? Math.min(background,2 * value) : Math.max(background,2 * value - 255); break;
    case 'hardMix': mixed = value + background >= 255 ? 255 : 0; break;
    case 'exclusion': mixed = background + value - 2 * background * value / 255; break;
    case 'divide': mixed = value ? Math.min(255,background * 255 / value) : 255; break;
    case 'bitAnd': mixed = background & Math.round(value); break;
    case 'bitOr': mixed = background | Math.round(value); break;
    case 'bitXor': mixed = background ^ Math.round(value); break;
    case 'bitNor': mixed = 255 ^ (background | Math.round(value)); break;
  }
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

function drawPaint(track: PixelTrack, paint: PixelPaint, elapsed: number, pixels: Uint8ClampedArray, layer?: PixelLayer, slice = 0, music?: PixelMusicFrame): void {
  if (layer?.hidden || layer?.opacity === 0) return;
  let figure = paint.figure;
  if (figure && paint.positionPath) {
    let [cx,cy] = paint.positionPath.anchor;
    const frame = Math.floor(Math.max(0,elapsed) / 20);
    for (const {repeatFrom,points} of paint.positionPath.cycles) {
      const i = frame < points.length ? frame : repeatFrom + (frame-repeatFrom) % (points.length-repeatFrom);
      const [dx,dy] = points[i]!;
      cx += dx; cy += dy;
    }
    figure = {...figure,cx,cy};
  }
  const trigger = paint.triggers || paint.entryHitMs !== undefined ? triggerFrame(paint, elapsed) : undefined;
  const signal = paint.effect === 'morse' ? morseFrame(paint, elapsed) : undefined;
  const ramp = paint.palette && paintRamp(paint.palette);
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
  if (!layer && paint.paintRect) pixels.fill(0);
  const motion = paint.centerMotion;
  const angle = 2 * Math.PI * (motion === 'clockwise' ? -phase : phase);
  const centerX = width * (motion && motion !== 'vertical' ? (1 + Math.sin(angle)) / 2 : 0.5);
  const centerY = height * (motion && motion !== 'horizontal' ? (1 + Math.cos(angle)) / 2 : 0.5);
  const rings = !motion && !layer?.area && !paint.paintRect && paint.effect === 'rings' ? ringDistances(track) : null;
  const variesByRow = ['rings', 'vertical', 'checker', 'diagonal', 'wave', 'plasma', 'splitY', 'fillUp', 'scanY', 'spiral', 'diamonds', 'sparkle', 'rain', 'curtain', 'radar', 'waves2d', ...proceduralEffects, ...audioPixelEffects, ...triggeredEffects].includes(paint.effect);
  const copyRow = !layer && !paint.paintRect && !variesByRow && height > 1;
  const bottom = copyRow ? 1 : bounds.bottom;
  const travel = 1 - Math.abs(forward * 2 - 1);
  const edge = paint.reverse ? 1 - travel : travel;
  for (let row = bounds.top; row < bottom; row++) for (let column = bounds.left; column < bounds.right; column++) {
    const x = column - rect.x, y = row - rect.y;
    if (layer?.shape && !withinShape(layer.shape, (x + 0.5) / width, (y + 0.5) / height)) continue;
    const i = (row * track.width + column) * 4;
    let mix = 0, triggerGain = 1;
    switch (paint.effect) {
      case 'spiral': case 'radar': {
        const cx = (x + 0.5) / width - 0.5, cy = (y + 0.5) / height - 0.5;
        const angle = Math.atan2(cy, cx) / (2 * Math.PI);
        const radius = paint.effect === 'spiral' ? Math.hypot(cx, cy) * 2 : 0;
        mix = 1 - ((2 + (angle + 1 + radius) * repeat - phase) % 1) ** 3;
        break;
      }
      case 'diamonds': mix = (repeat * (Math.abs((x + 0.5) / width - 0.5) + Math.abs((y + 0.5) / height - 0.5)) * 2 + 1 - phase) % 1; break;
      case 'stripes': mix = ((x + 0.5) * repeat * 4 / width + 1 - phase) % 1 < 0.5 ? 0 : 1; break;
      case 'sparkle': {
        const seed = Math.imul(column + 1, 73856093) ^ Math.imul(row + 1, 19349663);
        const offset = ((seed ^ (seed >>> 13)) >>> 0) / 4294967296;
        mix = 1 - Math.max(0, Math.cos(2 * Math.PI * (offset * 53 + phase * repeat))) ** 12;
        break;
      }
      case 'rain': {
        const delay = ((Math.imul(column + 5, 2654435761) >>> 0) / 4294967296);
        mix = 1 - (1 - ((y / height * repeat + delay + 1 - phase) % 1)) ** 6;
        break;
      }
      case 'curtain': mix = Math.abs((x + 0.5) / width - 0.5) * 2 < (1 + Math.cos(2 * Math.PI * (phase + y / height * 0.12))) / 2 ? 0 : 1; break;
      case 'waves2d': mix = (1 + Math.sin(2 * Math.PI * (x / width * repeat + phase)) * Math.cos(2 * Math.PI * (y / height * repeat - phase))) / 2; break;
      case 'gradient': mix = Math.min(1, (x % Math.ceil(width / repeat)) / Math.max(1, Math.ceil(width / repeat) - 1)); if (paint.reverse) mix = 1 - mix; break;
      case 'chase': mix = (repeat * x / width - phase + 1) % 1; break;
      case 'vertical': mix = (repeat * y / height - phase + 1) % 1; break;
      case 'checker': mix = (Math.floor(x + 0.5) + Math.floor(y + 0.5) + Math.floor(phase * 2)) % 2; break;
      case 'rings': mix = (repeat * (rings ? rings[i / 4]! : Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY) * 2 / Math.max(width, height)) - phase + 1) % 1; break;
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
      case 'splitX': mix = Math.abs(2 * (((x + 0.5) * repeat / width) % 1) - 1) > phase ? 1 : 0; break;
      case 'alternate': mix = (Math.floor(2 * repeat * (x + 0.5) / width) + Math.floor(2 * phase)) % 2; break;
      case 'beatPulse': mix = Math.min(1, phase * 3); break;
      case 'scanY': mix = Math.min(1, Math.abs((((y + 0.5) * repeat / height - phase + 1.5) % 1) - 0.5) * 6); break;
      case 'splitY': mix = Math.abs(2 * (((y + 0.5) * repeat / height) % 1) - 1) >= edge ? 0 : 1; break;
      case 'fillUp': {
        const fromBottom = 1 - (((y + 0.5) * repeat / height) % 1);
        mix = fromBottom <= Math.min(1, phase * 8 / 7) ? 0 : 1;
        break;
      }
      case 'triggerColor': case 'triggerFlash': case 'triggerDrop': case 'triggerBlast': case 'triggerFluid':
      case 'triggerShape': case 'triggerSplit': case 'triggerTube': case 'triggerWater':
        mix = trigger?.color ?? 0;
        triggerGain = trigger ? triggerIntensity(paint.effect,(x + 0.5)/width,(y + 0.5)/height,trigger) : 0;
        break;
      case 'morse': mix = signal!.position; break;
      case 'audioTubes': case 'toneTubes': case 'audioDrops': case 'audioShapes': case 'toneShapes': case 'toneScroll': {
        const u = (x + 0.5) / width, v = (y + 0.5) / height;
        const bar = (music?.bars[Math.min(31, Math.floor(u * 32))] ?? 0) / 255;
        const note = (music?.note ?? 0) / 12, level = music?.peak ?? 0;
        switch (paint.effect) {
          case 'audioTubes': mix = 1 - bar * (0.5 + 0.5 * Math.cos(2 * Math.PI * (u * 8 + v * bar - phase))); break;
          case 'toneTubes': mix = 1 - level * (0.5 + 0.5 * Math.cos(2 * Math.PI * (u * (2 + note * 10) + v - phase))); break;
          case 'audioDrops': mix = 1 - level * (1 - proceduralValue('drops',u,v,(phase + bar / 2) % 1,repeat)); break;
          case 'audioShapes': mix = 1 - Math.max(0,1 - (Math.abs((u * 6) % 1 - 0.5) + Math.abs(v - 0.5)) / Math.max(0.001,bar)); break;
          case 'toneShapes': mix = Math.hypot((u * 4) % 1 - 0.5,(v * 4) % 1 - 0.5) < level / 2 ? note : 1; break;
          case 'toneScroll': mix = (u * repeat + note + 1 - phase) % 1; break;
        }
        break;
      }
      case 'frequencyFlash': {
        const strength = (music?.bars[paint.flashBand ?? 8] ?? 0) / 255;
        mix = 0; triggerGain = strength >= 0.35 ? strength : 0; break;
      }
      case 'noteFlash': mix = 0; triggerGain = music?.note === (paint.flashNote ?? 9) ? music.peak : 0; break;
      case 'audioColorScroll': {
        const history = music?.envelope, u = (x + 0.5)/width;
        const level = history?.[Math.min(31, Math.floor((paint.reverse ? 1-u : u)*32))] ?? 0;
        mix = 1-level/255; break;
      }
      case 'noteDrops': {
        const hit = {x:((music?.note ?? 0)+0.5)/12,color:0,age:phase};
        mix = (music?.note ?? 0)/11;
        triggerGain = (music?.peak ?? 0)*triggerIntensity('triggerDrop',(x+0.5)/width,(y+0.5)/height,hit);
        break;
      }
      case 'waveForm': case 'waveGraph': {
        const samples = paint.effect === 'waveForm' ? music?.envelope : music?.waveLine;
        const u = (x + 0.5) / width, v = (y + 0.5) / height;
        if (!samples || !samples.length) { mix = 1; break; }
        const at = (paint.reverse ? 1-u : u) * (samples.length - 1);
        const left = Math.floor(at), fraction = at - left;
        const value = (samples[left]! * (1-fraction) + samples[Math.ceil(at)]! * fraction) / 255;
        mix = paint.effect === 'waveForm' ? (Math.abs(v - 0.5) < value / 2 ? 0 : 1)
          : Math.min(1,Math.abs(v - (1-value)) * height);
        break;
      }
      case 'audioEQ': {
        const bar = music?.bars[Math.min(31, Math.floor((x + 0.5) / width * 32))] ?? 0;
        mix = 1 - (bar > 0 && 1 - (y + 0.5) / height <= bar / 255 ? (y + 0.5) / height : 0); break;
      }
      case 'levelMeter': mix = 1 - (1 - (y + 0.5) / height <= (music?.peak ?? 0) ? 1 : 0); break;
      case 'levelColor': mix = 1 - (music?.peak ?? 0); break;
      case 'levelShape': mix = Math.hypot((x + 0.5) / width - 0.5,(y + 0.5) / height - 0.5) < (music?.peak ?? 0) / 2 ? 0 : 1; break;
      case 'toneColor': case 'toneSpectrum': mix = (music?.note ?? 0) / 11; break;
      case 'solid': break;
      default: mix = proceduralValue(paint.effect, (x + 0.5) / width, (y + 0.5) / height, phase, repeat, figure);
    }
    const idx = Math.round(Math.max(0, Math.min(1, mix)) * 255) * 4;
    const audioGain = triggerGain !== 1 ? triggerGain : signal ? signal.gain : paint.effect === 'toneColor' || paint.effect === 'toneScroll' ? music?.peak ?? 0 : paint.effect === 'toneSpectrum'
      ? (Math.floor((x + 0.5) / width * 12) === music?.note && 1 - (y + 0.5) / height <= music.peak ? 1 : 0) : 1;
    const red = ramp ? ramp[idx]! : r + dr * mix, green = ramp ? ramp[idx + 1]! : g + dg * mix, bl = ramp ? ramp[idx + 2]! : blue + db * mix;
    const coverage = ramp ? ramp[idx + 3]! / 255 : paint.coverage ? paint.coverage[0] + (paint.coverage[1] - paint.coverage[0]) * mix : 1;
    if (layer) {
      const opacity = layer.opacity * coverage;
      pixels[i + 3] = pixels[i + 3]! + (255 - pixels[i + 3]!) * opacity;
      pixels[i] = blendChannel(pixels[i]!, red * audioGain, layer.blend, opacity);
      pixels[i + 1] = blendChannel(pixels[i + 1]!, green * audioGain, layer.blend, opacity);
      pixels[i + 2] = blendChannel(pixels[i + 2]!, bl * audioGain, layer.blend, opacity);
    } else {
      pixels[i] = red * audioGain * coverage; pixels[i + 1] = green * audioGain * coverage; pixels[i + 2] = bl * audioGain * coverage; pixels[i + 3] = 255 * coverage;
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
      pixels[i + 3] = pixels[i + 3]! + (255 - pixels[i + 3]!) * alpha;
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
function drawCaption(track: PixelTrack, caption: PixelCaption, elapsed: number, pixels: Uint8ClampedArray, layer?: PixelLayer, position?: PixelCanvasRect): void {
  let alpha = captionAlpha.get(caption);
  if (!alpha) {
    alpha = Uint8Array.from(atob(caption.alpha), char => char.charCodeAt(0)); captionAlpha.set(caption, alpha);
  }
  const rgb = parseInt(caption.color.slice(1), 16);
  const channels = [rgb >>> 16, rgb >>> 8 & 255, rgb & 255];
  const rect = position ?? pixelCaptionRect(track, layer?.paintRect ? { ...caption, rect: layer.paintRect } : caption, elapsed), bounds = visiblePixels(track, rect);
  for (let y = bounds.top; y < bounds.bottom; y++) {
    const sy = Math.min(caption.height - 1, Math.floor((y + 0.5 - rect.y) * caption.height / rect.height));
    for (let x = bounds.left; x < bounds.right; x++) {
      const sx = Math.min(caption.width - 1, Math.floor((x + 0.5 - rect.x) * caption.width / rect.width));
      const opacity = alpha[sy * caption.width + sx]! / 255 * (layer?.opacity ?? 1);
      const at = 4 * (y * track.width + x);
      pixels[at + 3] = pixels[at + 3]! + (255 - pixels[at + 3]!) * opacity;
      for (let c = 0; c < 3; c++) pixels[at + c] = blendChannel(pixels[at + c]!, channels[c]!, layer?.blend ?? 'normal', opacity);
    }
  }
}

// The scratch surface follows the output buffer lifetime, including worker and preview surfaces.
const mixBuffers = new WeakMap<Uint8ClampedArray, Uint8ClampedArray>();
function layerLetters(layer: PixelLayer, elapsed: number): PixelCaption | undefined {
  const frames = layer.textFrames;
  return frames?.length ? frames[Math.floor(Math.max(0,elapsed) / layer.periodMs) % frames.length] : layer.lettering;
}
function drawDeckLayers(track: PixelTrack, layer: PixelLayer, elapsed: number, pixels: Uint8ClampedArray, slice: number, music?: PixelMusicFrame): void {
  let right = mixBuffers.get(pixels);
  if (!right) { right = new Uint8ClampedArray(pixels.length); mixBuffers.set(pixels, right); }
  const lettering = layerLetters(layer,elapsed);
  if (layer.credits) {
    right.fill(0);
    const credits = layer.credits, pages = credits.pages;
    const lengths = pages.map(page => page.reduce((total,line) => total + [...line].length*layer.periodMs + 1000, 1000));
    const total = lengths.reduce((a,b) => a+b,0);
    let time = credits.loop ? elapsed % total : Math.min(elapsed,total-1);
    let index = 0;
    while (index < pages.length-1 && time >= lengths[index]!) time -= lengths[index++]!;
    const lines = pages[index]!, glyphs = credits.glyphs, rect = pixelPaintRect(track,layer);
    const height = Math.max(...glyphs.map(g=>g.rect?.height ?? g.height));
    let lineStart = 0;
    for (const [row,line] of lines.entries()) {
      const chars = [...line], count = Math.floor((time-lineStart)/layer.periodMs);
      if (count < 0) break;
      const width = chars.reduce((sum,ch)=>sum + (glyphs.find(g=>g.text===ch)?.rect?.width ?? 0),0);
      let x = rect.x+(rect.width-width)/2;
      for (let c=0;c<chars.length && c<=count;c++) {
        const ch = c === count ? glyphs[(Math.floor(time/40)+c*17)%glyphs.length]!.text : chars[c];
        const glyph = glyphs.find(g=>g.text===ch);
        if (!glyph?.rect) continue;
        drawCaption(track,glyph,elapsed,right,undefined,{...glyph.rect,x,y:rect.y+(rect.height-lines.length*height)/2+row*height});
        x += glyph.rect.width;
      }
      lineStart += chars.length*layer.periodMs + 1000;
    }
  } else if (layer.displayMacro) {
    right.fill(0);
    const display = layer.displayMacro;
    const text = compileDisplayMacro(display.source)(new Date(), music?.stereo ?? [0,0]);
    const glyphs = [...text].map(char => display.glyphs.find(g => g.text === char));
    const width = glyphs.reduce((sum,g) => sum + (g?.rect?.width ?? 0),0);
    const rect = pixelPaintRect(track,layer);
    let x = rect.x + (rect.width-width)/2;
    for (const glyph of glyphs) {
      if (!glyph?.rect) continue;
      drawCaption(track,glyph,elapsed,right,undefined,{...glyph.rect,x,y:rect.y+(rect.height-glyph.rect.height)/2});
      x += glyph.rect.width;
    }
  } else if (lettering) {
    right.fill(0);
    drawCaption(track, lettering, elapsed, right);
  } else drawPaint(track, layer, elapsed, right, undefined, slice, music);
  for (const child of layer.mixLayers ?? []) drawVisualLayer(track, child, elapsed, right, undefined, slice, music);
  if (layer.postScript) applyPixelScript(layer.postScript, track, slice, right, elapsed,music?.stereo);
  const rect = pixelPaintRect(track, layer), bounds = visiblePixels(track, rect);
  for (let y = bounds.top; y < bounds.bottom; y++) for (let x = bounds.left; x < bounds.right; x++) {
    if (layer.shape && !withinShape(layer.shape, (x + 0.5 - rect.x) / rect.width, (y + 0.5 - rect.y) / rect.height)) continue;
    const at = (y * track.width + x) * 4;
    const coverage = right[at + 3]! / 255;
    if (coverage > 0) {
      const opacity = coverage * layer.opacity;
      pixels[at + 3] = pixels[at + 3]! + (255 - pixels[at + 3]!) * opacity;
      for (let c = 0; c < 3; c++) pixels[at + c] = blendChannel(pixels[at + c]!, right[at + c]! / coverage, layer.blend, opacity);
    }
  }
}

function drawVisualLayer(track: PixelTrack, layer: PixelLayer, elapsed: number, pixels: Uint8ClampedArray, video: Uint8Array | undefined, slice: number, music?: PixelMusicFrame): void {
  if (layer.hidden || layer.opacity === 0) return;
  if (layer.timing) {
    elapsed -= layer.timing.startMs;
    if (elapsed < 0 || elapsed >= layer.timing.durationMs) return;
  }
  const { content } = layer;
  const lettering = layerLetters(layer,elapsed);
  if (layer.blend === 'mask' || layer.blend === 'negativeMask') {
    let mask = mixBuffers.get(pixels);
    if (!mask) { mask = new Uint8ClampedArray(pixels.length); mixBuffers.set(pixels, mask); }
    mask.fill(0);
    drawVisualLayer(track, { ...layer, timing: undefined, blend: 'normal', opacity: 1 }, elapsed, mask, video, slice, music);
    for (let i = 0; i < pixels.length; i += 4) {
      const foreground = mask[i + 3]! / 255, background = pixels[i + 3]! / 255;
      for (let c = 0; c < 4; c++) {
        const mixed = layer.blend === 'mask' ? mask[i + c]! * background : pixels[i + c]! * (1 - foreground);
        pixels[i + c] = pixels[i + c]! + (mixed - pixels[i + c]!) * layer.opacity;
      }
    }
    return;
  }
  switch (content?.kind) {
    case 'text': drawCaption(track, content.caption, elapsed, pixels, layer); break;
    case 'image': drawMedia(track, content.image, imageData(content.image), 4, { ...content, mediaRect: layer.paintRect }, pixels, layer); break;
    case 'video':
      if (video?.length !== content.video.width * content.video.height * 3) throw new Error('缺少当前灯箱视频帧');
      drawMedia(track, content.video, video, 3, { ...content, mediaRect: layer.paintRect }, pixels, layer);
      break;
    default:
      if (layer.credits || layer.displayMacro || layer.mixLayers?.length || layer.postScript) drawDeckLayers(track, layer, elapsed, pixels, slice, music);
      else if (lettering) drawCaption(track, lettering, elapsed, pixels, layer);
      else drawPaint(track, layer, elapsed, pixels, layer, slice, music);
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
export function renderPixelFrame(track: PixelOutputTrack, cue: PixelCue | null, ms: number, pixels: Uint8ClampedArray, videoFrames?: Uint8Array | PixelVideoFrames, slice = 0, soundLevel = 0, music?: PixelMusicFrame): void {
  if (pixels.length !== track.width * track.height * 4) throw new Error('灯箱尺寸与画面不一致');
  if (!cue) {
    clearPixelFrame(pixels);
    return;
  }
  const elapsed = ms - cue.startMs + (cue.sourceOffsetMs ?? 0);
  drawPaint(track, cue, elapsed, pixels, undefined, slice, music);
  if (cue.image) drawMedia(track, cue.image, imageData(cue.image), 4, cue, pixels);
  if (cue.video) {
    const videoFrame = videoFrames instanceof Uint8Array ? videoFrames : videoFrames?.legacy;
    if (videoFrame?.length !== cue.video.width * cue.video.height * 3) throw new Error('缺少当前灯箱视频帧');
    drawMedia(track, cue.video, videoFrame, 3, cue, pixels);
  }
  const layerFrames = videoFrames instanceof Uint8Array ? undefined : videoFrames?.layers;
  cue.layers?.forEach((layer, index) => drawVisualLayer(track, layer, elapsed, pixels, layerFrames?.[index], slice, music));
  if (cue.caption) drawCaption(track, cue.caption, elapsed, pixels);
  if (cue.script) applyPixelScript(cue.script, track, slice, pixels, elapsed,music?.stereo);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const gain = (cue.brightness ?? 1) * Math.max(0, Math.min(1, cue.fadeInMs ? elapsed / cue.fadeInMs : 1, cue.fadeOutMs ? ((cue.sourceDurationMs ?? cue.durationMs) - elapsed) / cue.fadeOutMs : 1));
  const sound = cue.sound;
  const level = sound ? Math.max(sound.floor, Math.min(1, soundLevel * sound.sensitivity)) : 1;
  const color = cue.macro ? macroFilter(cue.macro, elapsed) : null;
  const firstLitRow = sound?.mode === 'bar' ? track.height - Math.round(track.height * level) : 0;
  const intensity = gain * (sound?.mode === 'brightness' ? level : 1);
  const group = cue.targetGroup && track.groups?.find(entry => entry.id === cue.targetGroup);
  if (cue.targetGroup && !group) { clearPixelFrame(pixels); return; }
  if (intensity < 1 || color || firstLitRow || group) for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % track.width, y = Math.floor(i / (4 * track.width));
    const outside = group && (x < group.x || x >= group.x + group.width || y < group.y || y >= group.y + group.height);
    const amount = outside || i < firstLitRow * track.width * 4 ? 0 : intensity;
    pixels[i] = pixels[i]! * amount * (color?.[0] ?? 1);
    pixels[i + 1] = pixels[i + 1]! * amount * (color?.[1] ?? 1);
    pixels[i + 2] = pixels[i + 2]! * amount * (color?.[2] ?? 1);
  }
}
