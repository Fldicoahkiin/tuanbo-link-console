import { danceLayers, danceFrames, rhythmProgress } from './picture-choreography';
import { isChoreography, DEFAULT_REFERENCE_CANVAS_TRANSFORM, detailEffectKinds, gradeEffectKinds, isClipTransition, isFrameRatio, pictureTuningSchema, type PictureTuning, isShutterEffect, isParticleEffect, textureEffectKinds, splitEffectKinds, type ClipFrameTransform, type ClipTransition, type LinkMediaAsset, type MtcFrameRate, type ReferenceCanvasTransform, type ReferenceMediaClip } from '@tb/schema';
import { firstAfter } from './interval-index';
import { NEUTRAL_ADJUSTMENT, quarterTurn, withLookParts, type PictureAdjustment } from './media-obs-transform';
import { millisecondsToFrameNumber, playbackFramesPerSecond } from './mtc-timecode';

type Effect = NonNullable<ReferenceMediaClip['effects']>[number];
export type ClipEffect = Effect['kind'];
export type EffectEdit = { id: string; change: 'remove' | 'toggle' | { offsetMs: number; durationMs: number } | { kind: ClipEffect; tuning: PictureTuning } };

/** Effect time is relative to its parent, independent of the file's source trim. */
export function cropEffects(clip: Pick<ReferenceMediaClip, 'effects'>, deltaMs: number, durationMs: number, splitRight = false): void {
  if (!clip.effects) return;
  clip.effects = clip.effects.flatMap(effect => {
    if (isClipTransition(effect.kind)) return splitRight ? [] : [{ ...effect, durationMs: Math.min(durationMs, effect.durationMs) }];
    const start = Math.max(0, effect.offsetMs - deltaMs);
    const end = Math.min(durationMs, effect.offsetMs + effect.durationMs - deltaMs);
    if (end <= start) return [];
    const cropped = { ...effect, offsetMs: start, durationMs: end - start };
    if ((isChoreography(effect.kind) || isMotion(effect.kind) || isHeld(effect.kind)) && cropped.durationMs !== effect.durationMs) {
      cropped.motionSource = {
        offsetMs: (effect.motionSource?.offsetMs ?? 0) + start + deltaMs - effect.offsetMs,
        durationMs: effect.motionSource?.durationMs ?? effect.durationMs
      };
    }
    return [cropped];
  });
  if (!clip.effects.length) delete clip.effects;
}

export function editEffect(clip: Pick<ReferenceMediaClip, 'effects' | 'durationMs'>, { id, change }: EffectEdit): void {
  const effect = clip.effects?.find(entry => entry.id === id);
  if (!effect) throw new Error('找不到这个特效，请重新选择');
  if (change === 'remove') {
    clip.effects = clip.effects?.filter(entry => entry.id !== id);
    if (!clip.effects?.length) delete clip.effects;
  } else if (change === 'toggle') effect.disabled = !effect.disabled;
  else if ('kind' in change) {
    if (isClipTransition(effect.kind) !== isClipTransition(change.kind)) throw new Error('特效和转场不能互换');
    const tuning = pictureTuningSchema.parse(change.tuning);
    effect.kind = change.kind;
    if (Object.keys(tuning).length) effect.tuning = tuning;
    else delete effect.tuning;
  } else {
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
  indigo: { temperature: -73, tint: 92, saturation: 45, contrast: 20, gamma: 12 },
  mint: { temperature: -54, tint: -85, saturation: -22, contrast: -12, gamma: 29 },
  midnight: { temperature: -100, tint: 12, saturation: -48, contrast: 28, brightness: -12, gamma: -27 },
  faded: { saturation: -42, contrast: -28, brightness: 5, gamma: 18, temperature: 24 }
} satisfies Record<typeof gradeEffectKinds[number], Partial<PictureAdjustment>>;

function isSplit(kind: ClipEffect): kind is typeof splitEffectKinds[number] {
  return splitEffectKinds.some(value => value === kind);
}
function isGrade(kind: ClipEffect): kind is typeof gradeEffectKinds[number] {
  return Object.hasOwn(grades, kind);
}
function isDetail(kind: ClipEffect): kind is typeof detailEffectKinds[number] {
  return detailEffectKinds.some(value => value === kind);
}
function isTexture(kind: ClipEffect): kind is typeof textureEffectKinds[number] {
  return textureEffectKinds.some(value => value === kind);
}
function isHeld(kind: ClipEffect) { return isFrameRatio(kind) || isSplit(kind) || isGrade(kind) || isTexture(kind) || isParticleEffect(kind) || isDetail(kind); }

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
type Motion = (base: ReferenceCanvasTransform, progress: number, seconds: number) => ClipFrameTransform;
// Keep a visible tail up to the block boundary, including on long stretches.
// The initial hit still decays faster than the remainder of the motion.
const release = (t: number, exponent: number) => 0.55 * (1 - t) ** exponent + 0.45 * (1 - t);
const stepIn = (t: number, start: number) => smooth(clamp((t - start) / 0.1, 0, 1));
const fade = (base: ReferenceCanvasTransform, fraction: number) =>
  withLookParts(base, { opacity: (base.opacity ?? 1) * fraction });
const exits = new Set<ClipEffect>(['irisClose', 'curtainClose', 'boxClose', 'fadeOut', 'slideOut', 'spinOut', 'shrinkOut', 'tvOff']);
const motions = {
  punchHold: (base, t) => {
    const power = 1 - (1 - t) ** 13;
    return move(base, 1 + 0.5 * power + 0.12 * pulse(t, 0.14, 0.055), 0, 0.055 * power);
  },
  pullReveal: (base, t) => {
    const close = 1 - smooth(clamp((t - 0.22) / 0.35, 0, 1));
    return move(base, 1 + 0.65 * close + 0.12 * (1 - t), 0, 0.09 * close);
  },
  whipPan: (base, t) => {
    const slide = Math.tanh(12 * (0.5 - t));
    const speed = 1 - slide ** 2;
    return move(base, 1.6 + 0.19 * speed, 0.27 * slide, 0, -7 * speed);
  },
  glide: (base, t) => {
    const travel = smooth(t) - 0.5;
    return move(base, 1.33, -0.25 * travel, 0.17 * travel, 3 * travel);
  },
  stageBreath: (base, t) => {
    const light = wave(t) ** 2;
    return gradedLook(move(base, 1 + 0.07 * light), { gamma: -37, contrast: 22, saturation: -33 }, 1 - light);
  },
  silentFilm: (base, _t, seconds) => {
    const frame = Math.floor(seconds * 12);
    const old = move(base, 1.02, 0.003 * wave(frame * 0.34), 0.007 * wave(frame * 0.17));
    return { ...gradedLook(old, { ...grades.sepia, contrast: 40, brightness: 4 * wave(frame * 0.21) }, 1), texture: 'grain' };
  },
  crt: (base, t) => {
    const tear = pulse(t, 0.18, 0.05) - pulse(t, 0.7, 0.07);
    return { ...gradedLook(move(base, 1.13, tear * 0.05, wave(3 * t) * 0.012), grades.mint, 0.88), texture: 'scanlines' };
  },
  cinema: (base, t) => {
    const top = 0.24 + 0.76 * (1 - t) ** 5;
    return { ...shutter(move(base, 1 + smooth(t) * 0.13), 0, top, true), texture: 'spotlight' };
  },
  triplePunch: (base, t) => move(base, 1 + 0.17 * stepIn(t, 0.05) + 0.24 * stepIn(t, 0.34) + 0.32 * stepIn(t, 0.63)),
  monoBeat: (base, t) => {
    const accent = (1 - (t * 4) % 1) ** 3;
    return gradedLook(move(base, 1 + 0.22 * accent), grades.noir, accent);
  },
  cameraFlash: (base, t) => {
    const click = pulse(t, 0.28, 0.055);
    const photo = move(base, 1 + 0.13 * smooth(t) + 0.16 * click, 0, 0, -5 * click);
    return gradedLook(photo, { ...grades.mono, brightness: 86 * click }, stepIn(t, 0.2) * (1 - smooth(t)));
  },
  elasticBeat: (base, t) => {
    const stretch = wave(4 * t) * (1 - (4 * t) % 1) ** 2;
    return { ...base, scaleX: clamp(base.scaleX * (1 - 0.24 * stretch), 0.05, 8),
      scaleY: clamp(base.scaleY * (1 + 0.38 * stretch), 0.05, 8) };
  },
  sideBeat: (base, t) => {
    const side = Math.tanh(4 * wave(t * 2));
    return move(base, 1.35 + 0.12 * wave(t * 2) ** 2, 0.15 * side, 0, 3 * side);
  },
  splitBurst: (base, t) => ({ ...move(base, 1 + 1.6 * t ** 4, 0, 0, 12 * t ** 3), split: 'quad' }),
  triplePulse: (base, t) => ({ ...move(base, 1 + 0.3 * wave(2 * t) ** 2, 0, 0.06 * wave(4 * t)), split: 'tripleRows' }),
  gridCascade: (base, t) => {
    const step = Math.min(3, Math.floor(4 * t));
    const look = move(base, 1 + 0.24 * (1 - (4 * t) % 1) ** 3);
    return step === 0 ? look : { ...look, split: step === 1 ? 'doubleColumns' : step === 2 ? 'quad' : 'nine' };
  },
  splitSwing: (base, t) => ({
    ...move(base, 1.12 + 0.14 * Math.abs(wave(t * 2)), 0, 0, 6 * wave(2 * t)), split: Math.floor(4 * t) % 2 ? 'doubleRows' : 'doubleColumns'
  }),
  fadeIn: (base, t) => fade(base, smooth(t)),
  fadeOut: (base, t) => fade(base, 1 - closing(t)),
  slideIn: (base, t) => fade(move(base, 1, 0, 0.65 * (1 - t) ** 3), smooth(Math.min(1, 2 * t))),
  slideOut: (base, t) => fade(move(base, 1, 0, 0.65 * t ** 3), 1 - closing(t ** 2)),
  spinOut: (base, t) => fade(move(base, 1 - 0.9 * t ** 2, 0, 0, 270 * t ** 2), 1 - closing(t ** 2)),
  popIn: (base, t) => fade(move(base, 1 - 0.93 * (1 - t) ** 5 * Math.cos(4 * Math.PI * t)), stepIn(t, 0)),
  shrinkOut: (base, t) => fade(move(base, 1 + 0.08 * pulse(t, 0.4, 0.16) - 0.93 * t ** 4), 1 - closing(t ** 3)),
  tvOff: (base, t) => {
    const line = gradedLook(base, { ...grades.mono, brightness: 65 * t ** 2 }, t);
    return fade(shutter(line, smooth(clamp((t - 0.67) / 0.3, 0, 1)), smooth(Math.min(1, t / 0.68))), 1 - stepIn(t, 0.9));
  },
  handheld: (base, _t, seconds) => move(base, 1.08, 0.012 * wave(seconds * 0.8) + 0.004 * wave(seconds * 2.3),
    0.017 * wave(seconds * 0.64) + 0.006 * wave(seconds * 1.9), 1.2 * wave(seconds * 0.51)),
  crane: (base, t) => move(base, 1.35, 0, (smooth(t) - 0.5) * 0.32),
  pan: (base, t) => move(base, 1.4, (0.5 - smooth(t)) * 0.37),
  dutchPush: (base, t) => move(base, 1 + smooth(t) * 0.72, 0, 0, -16 * smooth(t)),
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

export type TransitionSide = { kind: ClipTransition; tuning?: PictureTuning | undefined; outgoing: boolean; offsetMs: number; durationMs: number; disabled: boolean };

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

export function pictureControls(kind: ClipEffect) {
  const animated = isClipTransition(kind) || isMotion(kind);
  return {
    rhythm: animated || isChoreography(kind), layers: isChoreography(kind),
    strength: isChoreography(kind) || animated || isGrade(kind) || isTexture(kind) || isParticleEffect(kind), curve: animated,
    particleSpeed: isParticleEffect(kind),
    framing: isFrameRatio(kind), dimensions: isFrameRatio(kind), manualCrop: isFrameRatio(kind),
    exposures: isShutterEffect(kind), zoom: isSplit(kind),
    focus: isFrameRatio(kind) || (isSplit(kind) && kind !== 'quad' && kind !== 'nine')
  };
}

function animatedEffect(effect: Effect | TransitionSide) {
  return isChoreography(effect.kind) || isMotion(effect.kind) || isClipTransition(effect.kind) ||
    (isFrameRatio(effect.kind) && (effect.tuning?.framing ?? 'hold') !== 'hold');
}

function timed(t: number, curve: PictureTuning['curve']) {
  switch (curve) {
    case 'easeIn': return t * t;
    case 'easeOut': return t * (2 - t);
    case 'smooth': return smooth(t);
    default: return t;
  }
}

// Blend against the incoming look, so reducing one effect never weakens an earlier one.
function blendMotion(base: ClipFrameTransform, next: ClipFrameTransform, amount: number, spin?: number): ClipFrameTransform {
  if (amount === 1) return next;
  if (!amount) return base;
  const mix = (a: number, b: number) => a + (b - a) * amount;
  const angle = spin ?? (next.rotation - base.rotation + 540) % 360 - 180;
  let look: ClipFrameTransform = {
    ...next, x: mix(base.x, next.x), y: mix(base.y, next.y), scale: mix(base.scale, next.scale),
    scaleX: mix(base.scaleX, next.scaleX), scaleY: mix(base.scaleY, next.scaleY),
    rotation: (base.rotation + angle * amount + 540) % 360 - 180
  };
  if (next.opacity !== base.opacity) look = withLookParts(look, { opacity: mix(base.opacity ?? 1, next.opacity ?? 1) });
  if (next.crop && next.crop !== base.crop) {
    const a = base.crop, b = next.crop;
    look = withLookParts(look, { crop: { top: mix(a?.top ?? 0, b.top), left: mix(a?.left ?? 0, b.left),
      bottom: mix(a?.bottom ?? 0, b.bottom), right: mix(a?.right ?? 0, b.right) } });
  }
  if (next.adjustment && next.adjustment !== base.adjustment) {
    const adjusted = gradedLook(base, next.adjustment, amount);
    look.adjustment = adjusted.adjustment;
  }
  if (next.texture && next.texture !== base.texture) look.textureStrength = Math.round(amount * 100);
  return look;
}

function effectLook(effect: Effect | TransitionSide, base: ClipFrameTransform, asset: Pick<LinkMediaAsset, 'kind' | 'width' | 'height'>, elapsedMs: number, lastFrame: boolean): ClipFrameTransform {
  const tuning = effect.tuning;
  const amount = (tuning?.strength ?? 100) / 100;
  if ('outgoing' in effect) {
    const phase = timed(clamp(elapsedMs / effect.durationMs, 0, 1), tuning?.curve);
    const t = effect.outgoing ? 1 - phase : phase;
    return blendMotion(base, transitionLook(effect.kind, base, t, effect.outgoing), amount,
      effect.kind === 'cutRoll' ? (effect.outgoing ? -1 : 1) * 180 * (1 - t) ** 2 : undefined);
  }
  if (isClipTransition(effect.kind)) throw new Error('素材转场缺少切点');
  if (isShutterEffect(effect.kind) && asset.kind !== 'video') return base;
  if (isDetail(effect.kind)) return { ...base, detail: effect.kind, exposures: tuning?.exposures };
  if (isParticleEffect(effect.kind)) return amount ? { ...base, particles: effect.kind,
    particleStrength: tuning?.strength, particleSpeed: tuning?.particleSpeed } : base;
  if (isTexture(effect.kind)) return amount ? { ...base, texture: effect.kind, textureStrength: tuning?.strength } : base;
  if (isSplit(effect.kind)) return { ...(tuning?.zoom ? move(base, tuning.zoom / 100) : base), split: effect.kind, splitFocus: tuning?.focus };
  if (isGrade(effect.kind)) return amount ? gradedLook(base, grades[effect.kind], amount) : base;
  const time = elapsedMs + (effect.motionSource?.offsetMs ?? 0);
  const duration = effect.motionSource?.durationMs ?? effect.durationMs;
  const t = rhythmProgress(clamp(time / duration, 0, 1), tuning?.rhythm);
  if (isChoreography(effect.kind)) {
    const layers = tuning?.layers ?? danceLayers(effect.kind);
    const frames = danceFrames(effect.id, layers, t, duration, amount);
    return frames.length ? { ...base, choreography: [...(base.choreography ?? []), ...frames] } : base;
  }
  if (isFrameRatio(effect.kind)) {
    const end = lastFrame && (effect.motionSource?.offsetMs ?? 0) + effect.durationMs >= duration;
    const progress = end && time > 0 ? 1 : t;
    const framing = tuning?.framing;
    const fraction = framing === 'narrow' ? smooth(progress) : framing === 'open' ? 1 - smooth(progress)
      : framing === 'both' ? smooth(Math.min(1, Math.min(progress, 1 - progress) * 4)) : 1;
    return { ...base, frameCrop: { kind: effect.kind, amount: fraction, focus: tuning?.focus ?? 50,
      ...(tuning?.dimensions && { dimensions: tuning.dimensions }), ...(tuning?.manualCrop && { manualCrop: tuning.manualCrop }) } };
  }
  if (isMotion(effect.kind)) {
    // A short shutter may have no sample in the final 6%. Seal its last frame, never a cut through the middle.
    const seal = lastFrame && exits.has(effect.kind)
      && (effect.motionSource?.offsetMs ?? 0) + effect.durationMs >= duration;
    const progress = seal ? 1 : timed(t, tuning?.curve);
    const seconds = tuning?.curve && tuning.curve !== 'normal' ? progress * duration / 1000 : time / 1000;
    return blendMotion(base, motions[effect.kind](base, progress, seconds), amount,
      effect.kind === 'spinOut' ? 270 * progress ** 2 : undefined);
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
export function compileClipLooks(clip: Pick<ReferenceMediaClip, 'effects' | 'canvasTransform'>, asset: Pick<LinkMediaAsset, 'kind' | 'width' | 'height'>, start: number, rate: MtcFrameRate, sides?: TransitionSide[]) {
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
    if (animatedEffect(effect)) motionRanges.push(range);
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
    const dynamic = indices.some(index => animatedEffect(effects[index]!));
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
