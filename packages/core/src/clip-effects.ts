import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, gradeEffectKinds, isClipTransition, splitEffectKinds, type ClipFrameTransform, type ClipTransition, type LinkMediaAsset, type MtcFrameRate, type ReferenceCanvasTransform, type ReferenceMediaClip } from '@tb/schema';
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
    if ((isMotion(effect.kind) || isHeld(effect.kind)) && cropped.durationMs !== effect.durationMs) {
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

// A held look needs just two boundary updates, including when a song is scrubbed.
const grades = {
  mono: { saturation: -100, temperature: 0, tint: 0, hue: 0 },
  noir: { saturation: -100, temperature: 0, tint: 0, hue: 0, contrast: 62, brightness: -8, gamma: -18 },
  sepia: { saturation: -90, temperature: 96, tint: 28, contrast: 16, gamma: 12 },
  ice: { temperature: -85, tint: -14, saturation: -32, contrast: 25 },
  rose: { temperature: 22, tint: 65, saturation: -14, gamma: 22 },
  sunset: { temperature: 100, tint: 18, saturation: 36, contrast: 14 },
  faded: { saturation: -42, contrast: -28, brightness: 5, gamma: 18, temperature: 24 }
} satisfies Record<typeof gradeEffectKinds[number], Partial<PictureAdjustment>>;

function isSplit(kind: ClipEffect): kind is typeof splitEffectKinds[number] {
  return splitEffectKinds.some(value => value === kind);
}
function isGrade(kind: ClipEffect): kind is typeof gradeEffectKinds[number] {
  return Object.hasOwn(grades, kind);
}
function isHeld(kind: ClipEffect) { return isSplit(kind) || isGrade(kind); }

const smooth = (t: number) => t * t * (3 - 2 * t);
function shutter(base: ReferenceCanvasTransform, x: number, y: number, seal = false): ReferenceCanvasTransform {
  const crop = base.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const dx = (1 - crop.left - crop.right) * 0.49 * x;
  const dy = (1 - crop.top - crop.bottom) * 0.49 * y;
  // Leave a valid crop even when the blades touch. Hide the last sliver with opacity.
  const opacity = seal ? (base.opacity ?? 1) * clamp((1 - Math.max(x, y)) * 16, 0, 1) : undefined;
  return withLookParts(base, { crop: { left: crop.left + dx, right: crop.right + dx, top: crop.top + dy, bottom: crop.bottom + dy },
    ...(opacity !== undefined && { opacity }) });
}
const closing = (t: number) => smooth(Math.min(1, t / 0.94));
const lightLeak = (base: ReferenceCanvasTransform, warm: boolean, amount: number) =>
  gradedLook(base, { temperature: warm ? 100 : -100, tint: warm ? 32 : -20, brightness: 55, gamma: 40 }, amount);

// Absolute progress keeps a seek, playback and a split clip on the same animation. No timers or random state.
type Motion = (base: ReferenceCanvasTransform, progress: number, seconds: number) => ReferenceCanvasTransform;
// Keep a visible tail up to the block boundary, including on long stretches.
// The initial hit still decays faster than the remainder of the motion.
const release = (t: number, exponent: number) => 0.55 * (1 - t) ** exponent + 0.45 * (1 - t);
const motions = {
  irisClose: (base, t) => shutter(base, 0, closing(t), true),
  curtainOpen: (base, t) => shutter(base, 1 - smooth(t), 0, true),
  curtainClose: (base, t) => shutter(base, closing(t), 0, true),
  boxOpen: (base, t) => shutter(base, 1 - smooth(t), 1 - smooth(t), true),
  boxClose: (base, t) => shutter(base, closing(t), closing(t), true),
  toMono: (base, t) => gradedLook(base, grades.mono, smooth(t)),
  toColor: (base, t) => gradedLook(base, grades.mono, 1 - smooth(t)),
  warmFlash: (base, t) => lightLeak(base, true, release(t, 4)),
  coldFlash: (base, t) => lightLeak(base, false, release(t, 4)),
  push: (base, t) => move(base, 1 + 0.45 * smooth(t)),
  pull: (base, t) => move(base, 1 + 0.45 * (1 - smooth(t))),
  orbit: (base, t) => {
    const amount = Math.sin(Math.PI * t);
    return move(base, 1 + 0.2 * amount, 0.074 * amount * wave(t), 0.055 * amount * wave(t + 0.25));
  },
  stomp: (base, t) => {
    const step = (t * 4) % 1;
    return move(base, 1 + 0.22 * (1 - step) ** 3, 0, 0.07 * (1 - step) ** 2 * wave(step + 0.25));
  },
  tilt: (base, t) => {
    const lean = wave(t * 1.5) * Math.sin(Math.PI * t);
    return move(base, 1 + 0.42 * Math.abs(lean), 0, 0, 12 * lean);
  },
  snap: (base, t) => {
    const side = Math.floor(t * 4) % 2 ? -1 : 1;
    const power = 1 - smooth((t * 4) % 1);
    return move(base, 1 + 0.32 * power, side * 0.12 * power, 0, side * 3 * power);
  },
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
  iris: (base, t) => shutter(base, 0, release(t, 3))
} satisfies Partial<Record<ClipEffect, Motion>>;

function isMotion(kind: ClipEffect): kind is keyof typeof motions {
  return Object.hasOwn(motions, kind);
}

export type TransitionSide = { kind: ClipTransition; outgoing: boolean; offsetMs: number; durationMs: number; disabled: boolean };

// The two halves meet at the cut without overlapping decoders or changing the audio.
function transitionLook(kind: ClipTransition, base: ReferenceCanvasTransform, t: number, outgoing: boolean): ClipFrameTransform {
  const power = (1 - t) ** 2;
  const direction = outgoing ? -1 : 1;
  switch (kind) {
    case 'cutFade': return withLookParts(base, { opacity: (base.opacity ?? 1) * smooth(t) });
    case 'cutMono': return gradedLook(base, grades.noir, 1 - smooth(t));
    case 'cutWarm': return lightLeak(base, true, power);
    case 'cutCold': return lightLeak(base, false, power);
    case 'cutNeon': return gradedLook(base, { hue: direction * 160, saturation: 90, contrast: 30 }, 1 - t);
    case 'cutPunch': return gradedLook(move(base, 1 + 1.15 * power), { brightness: 78, contrast: 32 }, power);
    case 'cutWhip': return move(base, 1 + 0.85 * power, direction * 0.34 * power, 0, -direction * 6 * power);
    case 'cutLift': return move(base, 1 + 0.82 * power, 0, direction * 0.38 * power);
    case 'cutRoll': return move(base, 1 + 1.12 * Math.sin(Math.PI * power), 0, 0, direction * 180 * power);
    case 'cutBounce': return move(base, 1 + 0.32 * power, 0, direction * 0.84 * power * Math.cos(t * 2 * Math.PI));
    case 'cutTall': return { ...base, scaleY: Math.min(8, base.scaleY * (1 + 2.4 * power)) };
    case 'cutFoldX': return { ...base, scaleX: Math.max(0.05, base.scaleX * (1 - 0.94 * power)) };
    case 'cutFoldY': return { ...base, scaleY: Math.max(0.05, base.scaleY * (1 - 0.94 * power)) };
    case 'cutBox': return shutter(base, 1 - smooth(t), 1 - smooth(t), true);
    case 'cutTV': return shutter(gradedLook(base, grades.mono, 1 - t), power ** 3, 1 - t ** 3, true);
    case 'cutSplit': return { ...move(base, 1 + 0.24 * power, 0, direction * 0.1 * power), split: 'tripleRows' };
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
    case 'cutCurtain': return shutter(base, power, 0);
    case 'cutShutter': return shutter(base, 0, power);
  }
}

function effectLook(effect: Effect | TransitionSide, base: ReferenceCanvasTransform, asset: LinkMediaAsset, elapsedMs: number, lastFrame: boolean): ClipFrameTransform {
  if ('outgoing' in effect) {
    const phase = clamp(elapsedMs / effect.durationMs, 0, 1);
    return transitionLook(effect.kind, base, effect.outgoing ? 1 - phase : phase, effect.outgoing);
  }
  if (isClipTransition(effect.kind)) throw new Error('素材转场缺少切点');
  if (isSplit(effect.kind)) return { ...base, split: effect.kind };
  if (isGrade(effect.kind)) return gradedLook(base, grades[effect.kind], 1);
  if (isMotion(effect.kind)) {
    const time = elapsedMs + (effect.motionSource?.offsetMs ?? 0);
    const duration = effect.motionSource?.durationMs ?? effect.durationMs;
    // A short shutter may have no sample in the final 6%. Seal its last frame, never a cut through the middle.
    const seal = lastFrame && (effect.kind === 'irisClose' || effect.kind === 'curtainClose' || effect.kind === 'boxClose')
      && (effect.motionSource?.offsetMs ?? 0) + effect.durationMs >= duration;
    return motions[effect.kind](base, seal ? 1 : clamp(time / duration, 0, 1), time / 1000);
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
  const effects = [...(clip.effects ?? []).filter(effect => !isClipTransition(effect.kind)), ...(sides ?? [])];
  const fps = playbackFramesPerSecond(rate);
  const bounds = new Map<number, { start: number; end: number }>();
  const motionRanges: { start: number; end: number }[] = [];
  effects.forEach((effect, index) => {
    if (effect.disabled || ('trackHidden' in effect && effect.trackHidden)) return;
    const from = start + millisecondsToFrameNumber(effect.offsetMs, rate);
    const to = start + millisecondsToFrameNumber(effect.offsetMs + effect.durationMs, rate);
    const range = { start: from, end: Math.max(from + 1, to) };
    bounds.set(index, range);
    if (isMotion(effect.kind) || isClipTransition(effect.kind)) motionRanges.push(range);
    add(from, index, true);
    add(range.end, index, false);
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
    let lastFrame: number | undefined, transform: ClipFrameTransform;
    return (at: number) => {
      if (lastFrame === undefined || (dynamic && at !== lastFrame)) {
        transform = indices.reduce((look, index) => {
          const range = bounds.get(index)!;
          return effectLook(effects[index]!, look, asset, (at - range.start) * 1000 / fps, at === range.end - 1);
        }, clip.canvasTransform);
        lastFrame = at;
      }
      return transform;
    };
  });
  const size = asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
  return { frames, size, motionRanges, at: (frame: number) => steps[firstAfter(frames, frame) - 1]?.(frame) };
}
