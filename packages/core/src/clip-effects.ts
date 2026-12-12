import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, isClipTransition, type ClipTransition, type LinkMediaAsset, type MtcFrameRate, type ReferenceCanvasTransform, type ReferenceMediaClip } from '@tb/schema';
import { firstAfter } from './interval-index';
import { NEUTRAL_ADJUSTMENT, quarterTurn, withLookParts, type PictureAdjustment } from './media-obs-transform';
import { millisecondsToFrameNumber, playbackFramesPerSecond } from './mtc-timecode';

type Effect = NonNullable<ReferenceMediaClip['effects']>[number];
export type ClipEffect = Effect['kind'];
export type EffectEdit = { id: string; change: 'remove' | 'toggle' | { offsetMs: number; durationMs: number } };

/** Effect time is relative to its parent, independent of the file's source trim. */
export function cropEffects(clip: ReferenceMediaClip, deltaMs: number, durationMs: number, splitRight = false): void {
  if (!clip.effects) return;
  clip.effects = clip.effects.flatMap(effect => {
    if (isClipTransition(effect.kind)) return splitRight ? [] : [{ ...effect, durationMs: Math.min(durationMs, effect.durationMs) }];
    const start = Math.max(0, effect.offsetMs - deltaMs);
    const end = Math.min(durationMs, effect.offsetMs + effect.durationMs - deltaMs);
    if (end <= start) return [];
    const cropped = { ...effect, offsetMs: start, durationMs: end - start };
    if (isMotion(effect.kind) && cropped.durationMs !== effect.durationMs) {
      cropped.motionSource = {
        offsetMs: (effect.motionSource?.offsetMs ?? 0) + start + deltaMs - effect.offsetMs,
        durationMs: effect.motionSource?.durationMs ?? effect.durationMs
      };
    }
    return [cropped];
  });
  if (!clip.effects.length) delete clip.effects;
}

export function editEffect(clip: ReferenceMediaClip, { id, change }: EffectEdit): void {
  const effect = clip.effects?.find(entry => entry.id === id);
  if (!effect) throw new Error('找不到这个特效，请重新选择');
  if (change === 'remove') {
    clip.effects = clip.effects?.filter(entry => entry.id !== id);
    if (!clip.effects?.length) delete clip.effects;
  } else if (change === 'toggle') effect.disabled = !effect.disabled;
  else {
    if (!Number.isInteger(change.offsetMs) || !Number.isInteger(change.durationMs) || change.offsetMs < 0 ||
        change.durationMs < 1 || change.offsetMs + change.durationMs > clip.durationMs) throw new Error('特效不能超出所属片段');
    if (effect.durationMs !== change.durationMs) delete effect.motionSource;
    Object.assign(effect, change);
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const wave = (cycles: number) => Math.sin(2 * Math.PI * cycles);
const pulse = (phase: number, center: number, width: number) => Math.exp(-(((phase - center) / width) ** 2));

function move(base: ReferenceCanvasTransform, zoom: number, x = 0, y = 0, angle = 0): ReferenceCanvasTransform {
  return { ...base, scale: clamp(base.scale * zoom, 0.05, 8), x: clamp(base.x + x, -1, 2),
    y: clamp(base.y + y, -1, 2), rotation: ((base.rotation + angle + 540) % 360) - 180 };
}

// Bake the existing strength into its channels so a preset only replaces the channels it controls.
function gradedLook(base: ReferenceCanvasTransform, preset: Partial<PictureAdjustment>, blend: number): ReferenceCanvasTransform {
  const adjustment = { ...(base.adjustment ?? NEUTRAL_ADJUSTMENT) };
  const weight = adjustment.strength / 100;
  for (const key of ['temperature', 'tint', 'saturation', 'hue', 'brightness', 'contrast', 'gamma'] as const) {
    const before = adjustment[key] * weight;
    adjustment[key] = before + ((preset[key] ?? before) - before) * blend;
  }
  adjustment.strength = 100;
  return { ...base, adjustment };
}

// Absolute progress keeps a seek, playback and a split clip on the same animation. No timers or random state.
type Motion = (base: ReferenceCanvasTransform, progress: number, seconds: number) => ReferenceCanvasTransform;
// Keep a visible tail up to the block boundary, including on long stretches.
// The initial hit still decays faster than the remainder of the motion.
const release = (t: number, exponent: number) => 0.55 * (1 - t) ** exponent + 0.45 * (1 - t);
const motions = {
  impact: (base, t) => move(base, 1 + 0.42 * release(t, 6) + 0.09 * pulse(t, 0.23, 0.065)),
  shake: (base, t, seconds) => {
    const amount = 1 - 0.65 * t;
    return move(base, 1 + 0.18 * amount, 0.044 * amount * wave(seconds * 6.3 + 0.25),
      0.028 * amount * wave(seconds * 8.1), 1.8 * amount * wave(seconds * 4.7));
  },
  heartbeat: (base, t) => {
    const phase = (t * 3) % 1;
    return move(base, 1 + 0.2 * pulse(phase, 0.15, 0.085) + 0.12 * pulse(phase, 0.39, 0.09));
  },
  glitch: (base, t, seconds) => {
    const jump = [1, -0.7, 0, 0, 0.35, -1, 0.6, 0, -0.4, 0.25][Math.floor(seconds * 12) % 10]! * (1 - 0.65 * t);
    return move(base, 1 + 0.16 * Math.abs(jump), jump * 0.07, -jump * 0.012);
  },
  breathe: (base, t) => move(base, 1 + 0.15 * wave(t) ** 2),
  sway: (base, t) => {
    const strength = Math.sin(Math.PI * t);
    const pan = strength * wave(t * 2);
    return move(base, 1 + 0.28 * strength, pan * 0.065, 0, -3.5 * pan);
  },
  spin: (base, t) => move(base, 1 + 0.55 * release(t, 3), 0, 0, -135 * release(t, 4)),
  bounce: (base, t) => move(base, 1 - 0.35 * release(t, 4), 0, 0.8 * release(t, 5) * Math.cos(5 * Math.PI * t)),
  flash: (base, t) => gradedLook(base, { brightness: 100 }, release(t, 9)),
  blackout: (base, t) => gradedLook(base, { brightness: -100 }, release(t, 7)),
  neon: (base, t) => gradedLook(base, { hue: 165 * wave(t), saturation: 65 }, Math.sin(Math.PI * t)),
  iris: (base, t) => {
    const crop = base.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const edge = (1 - crop.top - crop.bottom) * 0.49 * release(t, 3);
    return withLookParts(base, { crop: { ...crop, top: crop.top + edge, bottom: crop.bottom + edge } });
  }
} satisfies Partial<Record<ClipEffect, Motion>>;

function isMotion(kind: ClipEffect): kind is keyof typeof motions {
  return Object.hasOwn(motions, kind);
}

export type TransitionSide = { kind: ClipTransition; outgoing: boolean; offsetMs: number; durationMs: number; disabled: boolean };

// The two halves meet at the cut without overlapping decoders or changing the audio.
function transitionLook(kind: ClipTransition, base: ReferenceCanvasTransform, t: number, outgoing: boolean): ReferenceCanvasTransform {
  const power = (1 - t) ** 2;
  const direction = outgoing ? -1 : 1;
  switch (kind) {
    case 'cutZoom': return move(base, 1 + 0.75 * power);
    case 'cutPull': return move(base, 1 - 0.88 * power);
    case 'cutWhite': return gradedLook(base, { brightness: 100 }, power);
    case 'cutBlack': return gradedLook(base, { brightness: -100 }, power);
    case 'cutShake': return move(base, 1 + 0.24 * power, direction * 0.075 * (1 - t) * wave(t * 2 + 0.25), 0, 3 * power * direction);
    case 'cutGlitch': return gradedLook(move(base, 1 + 0.22 * power, Math.sign(wave(t * 2 + 0.25)) * direction * 0.1 * power),
      { hue: direction * 120, contrast: 75 }, 1 - t);
    case 'cutLeft': return move(base, 1, direction * power);
    case 'cutRight': return move(base, 1, -direction * power);
    case 'cutUp': return move(base, 1, 0, direction * power);
    case 'cutDown': return move(base, 1, 0, -direction * power);
    case 'cutSpin': return move(base, 1 + 0.8 * power, 0, 0, -direction * 92 * power);
    case 'cutStretch': return { ...base, scaleX: Math.min(8, base.scaleX * (1 + 2.4 * power)) };
    case 'cutCurtain': case 'cutShutter': {
      const crop = base.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
      const x = kind === 'cutCurtain' ? (1 - crop.left - crop.right) * 0.49 * power : 0;
      const y = kind === 'cutShutter' ? (1 - crop.top - crop.bottom) * 0.49 * power : 0;
      return withLookParts(base, { crop: { left: crop.left + x, right: crop.right + x, top: crop.top + y, bottom: crop.bottom + y } });
    }
  }
}

function effectLook(effect: Effect | TransitionSide, base: ReferenceCanvasTransform, asset: LinkMediaAsset, elapsedMs: number): ReferenceCanvasTransform {
  if ('outgoing' in effect) {
    const phase = clamp(elapsedMs / effect.durationMs, 0, 1);
    return transitionLook(effect.kind, base, effect.outgoing ? 1 - phase : phase, effect.outgoing);
  }
  if (isClipTransition(effect.kind)) return transitionLook(effect.kind, base, clamp(elapsedMs / effect.durationMs, 0, 1), false);
  if (isMotion(effect.kind)) {
    const time = elapsedMs + (effect.motionSource?.offsetMs ?? 0);
    return motions[effect.kind](base, clamp(time / (effect.motionSource?.durationMs ?? effect.durationMs), 0, 1), time / 1000);
  }
  switch (effect.kind) {
    case 'mirror': return withLookParts(base, { flipX: !base.flipX });
    case 'flip': return withLookParts(base, { flipY: !base.flipY });
    case 'haze': return withLookParts(base, { opacity: 0.5 });
    case 'wide': return withLookParts(base, { crop: { top: 0.12, bottom: 0.12, left: 0, right: 0 } });
    case 'close': return { ...base, scale: Math.min(8, base.scale * 1.25) };
    case 'turn': return quarterTurn(base, 1);
    case 'inset': {
      const scale = Math.min(8, Math.max(0.05, Math.min(1080 / (asset.width ?? 1080), 1920 / (asset.height ?? 1920)) * 0.32));
      return { ...base, x: 0.78, y: 0.22, scaleX: 1, scaleY: 1, scale, rotation: 0 };
    }
    case 'reset': return { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM };
  }
}

/** Compile only effect boundaries. A long animation never allocates one entry per frame. */
export function compileClipLooks(clip: ReferenceMediaClip, asset: LinkMediaAsset, start: number, rate: MtcFrameRate, sides?: TransitionSide[]) {
  const changes = new Map<number, { index: number; enter: boolean }[]>();
  const add = (frame: number, index: number, enter: boolean) => {
    if (!changes.has(frame)) changes.set(frame, []);
    changes.get(frame)!.push({ index, enter });
  };
  const effects = sides ? [...(clip.effects ?? []).filter(effect => !isClipTransition(effect.kind)), ...sides] : clip.effects ?? [];
  const fps = playbackFramesPerSecond(rate);
  const origins = new Map<number, number>();
  const motionRanges: { start: number; end: number }[] = [];
  effects.forEach((effect, index) => {
    if (effect.disabled || ('trackHidden' in effect && effect.trackHidden)) return;
    const from = start + millisecondsToFrameNumber(effect.offsetMs, rate);
    const to = start + millisecondsToFrameNumber(effect.offsetMs + effect.durationMs, rate);
    origins.set(index, from);
    if (isMotion(effect.kind) || isClipTransition(effect.kind)) motionRanges.push({ start: from, end: Math.max(from + 1, to) });
    add(from, index, true);
    add(Math.max(from + 1, to), index, false);
  });
  const frames = [...changes.keys()].sort((a, b) => a - b);
  const active = new Set<number>();
  const steps = frames.map(frame => {
    for (const change of changes.get(frame)!) {
      if (change.enter) active.add(change.index);
      else active.delete(change.index);
    }
    if (!active.size) return undefined;
    const indices = [...active].sort((a, b) => a - b);
    const dynamic = indices.some(index => isMotion(effects[index]!.kind) || isClipTransition(effects[index]!.kind));
    let lastFrame: number | undefined, transform: ReferenceCanvasTransform;
    return (at: number) => {
      if (lastFrame === undefined || (dynamic && at !== lastFrame)) {
        transform = indices.reduce((look, index) => effectLook(effects[index]!, look, asset,
          (at - origins.get(index)!) * 1000 / fps), clip.canvasTransform);
        lastFrame = at;
      }
      return transform;
    };
  });
  const size = asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
  return { frames, size, motionRanges, at: (frame: number) => steps[firstAfter(frames, frame) - 1]?.(frame) };
}
