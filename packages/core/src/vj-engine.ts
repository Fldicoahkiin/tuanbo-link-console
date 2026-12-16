import { DEFAULT_VJ_MIX, FULL_VJ_SLICE, type ObsProjectorDisplays, type ObsProjectorSelection, type VjDeckState, type VjDeck, type VjEffect, type VjMapOutput, type VjMix, type VjRegion, type VjScreen, type VjSlice, type VjSourceLook } from '@tb/schema';

export const VJ_OBS_PREFIX = '团播联动台·VJ·';
export const VJ_MIXER_LABEL = '独立输出';

type Monitor = ObsProjectorSelection['monitor'];
export function sameObsProjectorMonitor(left: Monitor, right: Monitor): boolean {
  return left.monitorIndex === right.monitorIndex && left.monitorName === right.monitorName
    && left.monitorWidth === right.monitorWidth && left.monitorHeight === right.monitorHeight
    && left.monitorPositionX === right.monitorPositionX && left.monitorPositionY === right.monitorPositionY;
}

export function vjScreenTarget(screen: VjScreen, displays: ObsProjectorDisplays, outputs: VjDeckState['outputs']): VjMapOutput {
  const bound = outputs.filter(entry => entry.confirmed && entry.logicalIndex === screen.index);
  const identity = bound.length === 1 ? bound[0]?.monitor : undefined;
  if (!identity) throw new Error('请在屏幕设置识别并确认舞台屏 ' + (screen.index + 1));
  const monitor = displays.monitors.find(entry => sameObsProjectorMonitor(entry, identity));
  if (!monitor) {
    throw new Error(`显示器 ${screen.index + 1} 与工程记录不同，请在 LED 输出重新选择`);
  }
  return { connection: displays.connection, monitor, slice: screen.regions[0]?.slice ?? FULL_VJ_SLICE, regions: screen.regions, open: false };
}

const blendModes = {
  normal: 'OBS_BLEND_NORMAL', additive: 'OBS_BLEND_ADDITIVE',
  screen: 'OBS_BLEND_SCREEN', multiply: 'OBS_BLEND_MULTIPLY'
} as const;

export function vjLayerSettings(mix: VjMix, deck: VjDeck): VjEffect | undefined {
  return deck === 'A' || deck === 'B' ? mix[deck] : mix.extra?.find(layer => layer.deck === deck)?.settings;
}

export function withVjLayerSettings(mix: VjMix, deck: VjDeck, settings: VjEffect): VjMix {
  return deck === 'A' || deck === 'B' ? { ...mix, [deck]: settings }
    : { ...mix, extra: mix.extra?.map(layer => layer.deck === deck ? { ...layer, settings } : layer) };
}

export const vjOutputSceneName = (index: number) => VJ_OBS_PREFIX + `屏幕 ${index + 1}`;

export function vjLayerOrder(mix: VjMix): VjDeck[] {
  return mix.order ?? ['A', 'B', ...(mix.extra ?? []).map(layer => layer.deck)];
}

export function vjLayerLabel(mix: VjMix, deck: VjDeck): string {
  return mix.extra?.find(layer => layer.deck === deck)?.name ?? `图层 ${deck}`;
}

export function vjFaderWeight(deck: VjDeck, mix: VjMix): number {
  if (mix.layered) return 1;
  return deck === 'B' ? mix.crossfade : deck === 'A' ? 1 - mix.crossfade : 1;
}

export function vjLayerPresentation(deck: VjDeck, mix: VjMix, audio = 0, solo = false) {
  const { level, hue, brightness, contrast, saturation, blend, sound } = vjLayerSettings(mix, deck) ?? DEFAULT_VJ_MIX.A;
  const weight = solo ? 1 : vjFaderWeight(deck, mix);
  const signal = Math.max(0, Math.min(1, audio)) * (sound?.amount ?? 0);
  const animatedHue = hue + (sound?.parameter === 'hue' ? 180 * signal : 0);
  return {
    blendMode: blendModes[blend],
    filter: {
      opacity: mix.blackout ? 0 : level * weight * (sound?.parameter === 'level' ? 1 - sound.amount + signal : 1),
      hue_shift: animatedHue > 180 ? animatedHue - 360 : animatedHue,
      brightness: Math.min(1, brightness + (sound?.parameter === 'brightness' ? signal : 0)), contrast, saturation
    }
  };
}

/** A mapped monitor samples a rectangle of the VJ mix, then stretches it to its own full-screen scene. */
export function vjSliceTransform(slice: VjSlice, width: number, height: number) {
  const left = Math.round(slice.left * width / 100);
  const top = Math.round(slice.top * height / 100);
  const right = Math.round(slice.right * width / 100);
  const bottom = Math.round(slice.bottom * height / 100);
  if (right <= left || bottom <= top) throw new Error('这个取景范围太小，请扩大后再试');
  const sideways = slice.rotation === 90 || slice.rotation === 270;
  return {
    cropLeft: left, cropTop: top, cropRight: width - right, cropBottom: height - bottom,
    alignment: 5, boundsAlignment: 0, boundsType: 'OBS_BOUNDS_STRETCH',
    boundsWidth: sideways ? height : width, boundsHeight: sideways ? width : height,
    rotation: slice.rotation,
    positionX: slice.rotation === 90 || slice.rotation === 180 ? width : 0,
    positionY: slice.rotation === 180 || slice.rotation === 270 ? height : 0
  };
}

export function vjRegionTransform({ left, top, right, bottom }: VjRegion['destination'], width: number, height: number) {
  return { positionX: left * width / 100, positionY: top * height / 100, alignment: 5, boundsAlignment: 0,
    boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: (right - left) * width / 100, boundsHeight: (bottom - top) * height / 100, rotation: 0 };
}

export function vjSourceTransform(look: VjSourceLook, width: number, height: number) {
  return { positionX: (0.5 + look.x / 100) * width, positionY: (0.5 + look.y / 100) * height,
    alignment: 0, boundsType: 'OBS_BOUNDS_NONE', rotation: look.rotation,
    scaleX: look.scaleX / 100 * (look.flipX ? -1 : 1), scaleY: look.scaleY / 100 * (look.flipY ? -1 : 1) };
}
