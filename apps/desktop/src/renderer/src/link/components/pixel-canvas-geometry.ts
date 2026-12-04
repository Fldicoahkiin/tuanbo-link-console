import { pixelCaptionRect, pixelMediaRect, pixelPaintRect } from '@tb/core/link';
import { pixelCanvasRectLimit, type PixelCanvasRect, type PixelMaterial, type PixelTrack } from '@tb/schema';

import { pixelLayerName } from './pixel-layer-edit';

export type CanvasObjectId = 'base' | 'media' | 'caption' | number;
export type CanvasHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type CanvasObject = { id: CanvasObjectId; name: string; rect: PixelCanvasRect; aspect: number; hidden?: boolean };
type Size = Pick<PixelCanvasRect, 'width' | 'height'>;

export function pixelCanvasObjects(track: PixelTrack, material: PixelMaterial): CanvasObject[] {
  const base = pixelPaintRect(track, material);
  const objects: CanvasObject[] = [{ id: 'base', name: '底层灯效', rect: base, aspect: base.width / base.height }];
  const media = material.video ?? material.image;
  if (media) {
    const turned = material.mediaRotation === 90 || material.mediaRotation === 270;
    const aspect = turned ? media.height / media.width : media.width / media.height;
    objects.push({ id: 'media', name: material.video ? '视频' : '图片', rect: pixelMediaRect(track, material), aspect });
  }
  material.layers?.forEach((layer, index) => {
    const content = layer.content;
    const media = content?.kind === 'image' ? content.image : content?.kind === 'video' ? content.video : undefined;
    const caption = content?.kind === 'text' ? content.caption : undefined;
    const rect = layer.paintRect ?? (caption ? pixelCaptionRect(track, caption) : pixelPaintRect(track, layer));
    const turned = content && content.kind !== 'text' && (content.mediaRotation === 90 || content.mediaRotation === 270);
    const size = media ?? caption ?? rect;
    const aspect = turned ? size.height / size.width : size.width / size.height;
    objects.push({ id: index, name: pixelLayerName(layer, index), rect, aspect, ...(layer.hidden ? { hidden: true } : {}) });
  });
  if (material.caption) objects.push({ id: 'caption', name: '文字', rect: pixelCaptionRect(track, material.caption), aspect: material.caption.width / material.caption.height });
  return objects;
}

export function objectCaption(material: PixelMaterial, id: CanvasObjectId) {
  if (id === 'caption') return material.caption;
  const layer = typeof id === 'number' ? material.layers?.[id] : undefined;
  return layer?.content?.kind === 'text' ? { ...layer.content.caption, rect: layer.paintRect ?? layer.content.caption.rect } : undefined;
}

export function canvasRectPatch(material: PixelMaterial, id: CanvasObjectId, rect: PixelCanvasRect): Partial<PixelMaterial> {
  if (id === 'base') return { paintRect: rect };
  if (id === 'media') return { mediaRect: rect };
  if (id === 'caption') return { caption: material.caption && { ...material.caption, rect } };
  return { layers: material.layers?.map((layer, index) => index === id ? { ...layer, paintRect: rect } : layer) };
}

function roundRect(x: number, y: number, width: number, height: number): PixelCanvasRect {
  const round = (n: number, min: number) => Math.max(min, Math.min(pixelCanvasRectLimit, Math.round(n * 100) / 100));
  return { x: round(x, -pixelCanvasRectLimit), y: round(y, -pixelCanvasRectLimit), width: round(width, 0.01), height: round(height, 0.01) };
}

export function centerCanvasSize(rect: PixelCanvasRect, width: number, height: number): PixelCanvasRect {
  return roundRect(rect.x + (rect.width - width) / 2, rect.y + (rect.height - height) / 2, width, height);
}

export function scaleCanvasObject(rect: PixelCanvasRect, factor: number): PixelCanvasRect {
  const scale = Math.max(0.01 / Math.min(rect.width, rect.height), Math.min(pixelCanvasRectLimit / Math.max(rect.width, rect.height), factor));
  return centerCanvasSize(rect, rect.width * scale, rect.height * scale);
}

export function fitCanvasObject(canvas: Size, object: CanvasObject, command: 'center' | 'fit' | 'fill'): PixelCanvasRect {
  let { width, height } = object.rect;
  if (command !== 'center') {
    width = (command === 'fit' ? Math.min : Math.max)(canvas.width, canvas.height * object.aspect);
    width = Math.min(width, pixelCanvasRectLimit, pixelCanvasRectLimit * object.aspect);
    height = width / object.aspect;
  }
  return roundRect((canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

export function dragCanvasRect(rect: PixelCanvasRect, handle: CanvasHandle, dx: number, dy: number, keepRatio: boolean): PixelCanvasRect {
  if (handle === 'move') return roundRect(rect.x + dx, rect.y + dy, rect.width, rect.height);
  const left = handle.includes('w'), top = handle.includes('n');
  const horizontal = left || handle.includes('e'), vertical = top || handle.includes('s');
  let width = horizontal ? Math.max(0.01, rect.width + (left ? -dx : dx)) : rect.width;
  let height = vertical ? Math.max(0.01, rect.height + (top ? -dy : dy)) : rect.height;
  if (keepRatio) {
    const useWidth = horizontal && (!vertical || Math.abs(dx / rect.width) >= Math.abs(dy / rect.height));
    const scale = Math.max(0.01 / Math.min(rect.width, rect.height), Math.min(pixelCanvasRectLimit / Math.max(rect.width, rect.height), useWidth ? width / rect.width : height / rect.height));
    width = rect.width * scale; height = rect.height * scale;
  }
  width = Math.min(pixelCanvasRectLimit, width); height = Math.min(pixelCanvasRectLimit, height);
  const x = left ? rect.x + rect.width - width : horizontal ? rect.x : rect.x + (rect.width - width) / 2;
  const y = top ? rect.y + rect.height - height : vertical ? rect.y : rect.y + (rect.height - height) / 2;
  return roundRect(x, y, width, height);
}
