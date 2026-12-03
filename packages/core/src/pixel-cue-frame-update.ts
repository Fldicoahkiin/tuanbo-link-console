import type { PixelCue, PixelCueGeometry } from '@tb/schema';

function equalExcept<T extends object>(a: T, b: T, excluded: keyof T): boolean {
  const fields = Object.keys({ ...a, ...b }) as (keyof T)[];
  return fields.every(key => key === excluded || a[key] === b[key]);
}

/** Drag edits preserve unchanged material references. Send only the moved rectangle;
 * when anything else changed (including the asset), send a complete replacement. */
export function pixelCueFrameUpdate(previous: PixelCue | null, next: PixelCue | null): { cue: PixelCue | null } | { geometry: PixelCueGeometry } {
  if (previous && next) {
    if (previous.mediaRect !== next.mediaRect && equalExcept(previous, next, 'mediaRect')) {
      return { geometry: { target: 'media', rect: next.mediaRect ?? null } };
    }
    if (previous.paintRect !== next.paintRect && equalExcept(previous, next, 'paintRect')) {
      return { geometry: { target: 'base', rect: next.paintRect ?? null } };
    }
    if (previous.caption && next.caption && previous.caption.rect !== next.caption.rect
      && equalExcept(previous, next, 'caption') && equalExcept(previous.caption, next.caption, 'rect')) {
      return { geometry: { target: 'caption', rect: next.caption.rect ?? null } };
    }
    const layers = previous.layers, changed = next.layers;
    if (layers && changed && layers !== changed && layers.length === changed.length && equalExcept(previous, next, 'layers')) {
      const index = changed.findIndex((layer, i) => layer !== layers[i]);
      if (index >= 0 && equalExcept(layers[index]!, changed[index]!, 'paintRect') && changed.every((layer, i) => i === index || layer === layers[i])) {
        return { geometry: { target: 'layer', index, rect: changed[index]!.paintRect ?? null } };
      }
    }
  }
  return { cue: next };
}

export function withPixelCueGeometry(cue: PixelCue | null, patch: PixelCueGeometry): PixelCue {
  if (!cue) throw new Error('尚未收到要移动的灯箱素材');
  const rect = patch.rect ?? undefined;
  switch (patch.target) {
    case 'media': return { ...cue, mediaRect: rect };
    case 'base': return { ...cue, paintRect: rect };
    case 'caption':
      if (!cue.caption) throw new Error('灯箱素材中没有要移动的文字');
      return { ...cue, caption: { ...cue.caption, rect } };
    case 'layer':
      if (!cue.layers?.[patch.index]) throw new Error('灯箱素材中没有要移动的图层');
      return { ...cue, layers: cue.layers.map((layer, i) => i === patch.index ? { ...layer, paintRect: rect } : layer) };
  }
}
