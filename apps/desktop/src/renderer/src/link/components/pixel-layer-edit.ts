import type { PixelLayer, PixelLayerContent, PixelMaterial } from '@tb/schema';
import { pixelEffects } from '../view-models/pixel-materials';

export const defaultLampLayer: PixelLayer = {
  effect: 'solid', color: '#ffffff', secondColor: '#000000', periodMs: 2000, blend: 'normal', opacity: 1
};

export function pixelLayerName(layer: PixelLayer, index: number): string {
  const { content } = layer;
  if (layer.label) return layer.label;
  if (content?.kind === 'text') return '文字 · ' + content.caption.text;
  if (content?.kind === 'image') return '图片 · ' + content.image.name;
  if (content?.kind === 'video') return '视频 · ' + content.video.name;
  return '图层 ' + (index + 1) + ' · ' + pixelEffects[layer.effect];
}

function lampMediaSettings(material: PixelMaterial) {
  const { mediaMirrorX, mediaMirrorY, mediaGray, mediaTint, mediaOpacity, mediaRotation } = material;
  return { mediaMirrorX, mediaMirrorY, mediaGray, mediaTint, mediaOpacity, mediaRotation };
}

export function lampMediaLayer(material: PixelMaterial, kind?: 'image' | 'video'): PixelLayer | undefined {
  const settings = lampMediaSettings(material);
  let content: PixelLayerContent;
  if (kind !== 'image' && material.video) {
    const { video, videoSpeed, videoLoop, videoReverse } = material;
    content = { kind: 'video', video, videoSpeed, videoLoop, videoReverse, ...settings };
  } else if (kind !== 'video' && material.image) content = { kind: 'image', image: material.image, ...settings };
  else return undefined;
  return { ...defaultLampLayer, paintRect: material.mediaRect, content };
}

/** The legacy composition drew image then video below all effects, with the caption above them. */
export function lampOrderedLayers(material: PixelMaterial): PixelLayer[] {
  const image = lampMediaLayer(material, 'image');
  const video = lampMediaLayer(material, 'video');
  const layers = [...(image ? [image] : []), ...(video ? [video] : []), ...material.layers ?? []];
  if (material.caption) layers.push({ ...defaultLampLayer, content: { kind: 'text', caption: material.caption } });
  return layers;
}

export function orderedLayersPatch(layers: PixelLayer[]): Partial<PixelMaterial> {
  return { layers, image: undefined, video: undefined, caption: undefined, mediaRect: undefined,
    mediaMirrorX: undefined, mediaMirrorY: undefined, mediaGray: undefined, mediaTint: undefined,
    mediaOpacity: undefined, mediaRotation: undefined, videoSpeed: undefined, videoLoop: undefined, videoReverse: undefined };
}

export function orderedLayerIndex(material: PixelMaterial, id: number | 'media' | 'caption'): number {
  if (id === 'media') return material.image && material.video ? 1 : 0;
  const offset = Number(!!material.image) + Number(!!material.video);
  return id === 'caption' ? offset + (material.layers?.length ?? 0) : offset + id;
}
