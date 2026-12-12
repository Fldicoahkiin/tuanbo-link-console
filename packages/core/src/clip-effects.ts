import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, type LinkMediaAsset, type MtcFrameRate, type ReferenceCanvasTransform, type ReferenceMediaClip } from '@tb/schema';
import { firstAfter } from './interval-index';
import { quarterTurn, withLookParts } from './media-obs-transform';
import { millisecondsToFrameNumber } from './mtc-timecode';

type Effect = NonNullable<ReferenceMediaClip['effects']>[number];
export type ClipEffect = Effect['kind'];
export type EffectEdit = { id: string; change: 'remove' | 'toggle' | { offsetMs: number; durationMs: number } };

/** Effect time is relative to its parent, independent of the file's source trim. */
export function cropEffects(clip: ReferenceMediaClip, deltaMs: number, durationMs: number): void {
  if (!clip.effects) return;
  clip.effects = clip.effects.flatMap(effect => {
    const start = Math.max(0, effect.offsetMs - deltaMs);
    const end = Math.min(durationMs, effect.offsetMs + effect.durationMs - deltaMs);
    return end > start ? [{ ...effect, offsetMs: start, durationMs: end - start }] : [];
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
    Object.assign(effect, change);
  }
}

function effectLook(effect: ClipEffect, base: ReferenceCanvasTransform, asset: LinkMediaAsset): ReferenceCanvasTransform {
  switch (effect) {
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

type Step = { frame: number; transform: ReferenceCanvasTransform | undefined };
/** Resolve overlapping effects only on their boundaries. Playback uses a binary lookup, never a per-frame scan. */
export function compileClipLooks(clip: ReferenceMediaClip, asset: LinkMediaAsset, start: number, rate: MtcFrameRate) {
  const changes = new Map<number, { index: number; enter: boolean }[]>();
  const add = (frame: number, index: number, enter: boolean) => {
    if (!changes.has(frame)) changes.set(frame, []);
    changes.get(frame)!.push({ index, enter });
  };
  const effects = clip.effects ?? [];
  effects.forEach((effect, index) => {
    if (effect.disabled || effect.trackHidden) return;
    const from = start + millisecondsToFrameNumber(effect.offsetMs, rate);
    const to = start + millisecondsToFrameNumber(effect.offsetMs + effect.durationMs, rate);
    add(from, index, true);
    add(Math.max(from + 1, to), index, false);
  });
  const frames = [...changes.keys()].sort((a, b) => a - b);
  const active = new Set<number>();
  const steps = frames.map((frame): Step => {
    for (const change of changes.get(frame)!) {
      if (change.enter) active.add(change.index);
      else active.delete(change.index);
    }
    const transform = active.size ? [...active].sort((a, b) => a - b)
      .reduce((look, index) => effectLook(effects[index]!.kind, look, asset), clip.canvasTransform) : undefined;
    return { frame, transform };
  });
  const size = asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
  return { frames, size, at: (frame: number) => steps[firstAfter(frames, frame) - 1]?.transform };
}
