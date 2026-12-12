import { stagePlacement } from '@tb/core/link';
import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, type OutputCanvas, type ReferenceCanvasTransform } from '@tb/schema';

const REFERENCE_CANVAS = { width: 1080, height: 1920 };

export function originalMediaCanvasTransform(): ReferenceCanvasTransform {
  return { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM };
}

export function centerMediaCanvasTransform(current: ReferenceCanvasTransform): ReferenceCanvasTransform {
  return { ...current, x: 0.5, y: 0.5 };
}

export function fitMediaCanvasTransform(sourceWidth: number, sourceHeight: number, canvas = REFERENCE_CANVAS, crop?: ReferenceCanvasTransform['crop']): ReferenceCanvasTransform {
  const visible = stagePlacement({ ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, ...(crop && { crop }) },
    { width: sourceWidth, height: sourceHeight }, canvas);
  const scale = 1 / Math.max(visible.width, visible.height);
  return { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, scale: Math.min(8, Math.max(0.05, scale)) };
}

/** The axis-aligned half extents of the visible, cropped image. Rotate in pixels before normalising. */
export function canvasHalfExtents(transform: ReferenceCanvasTransform, source: OutputCanvas, canvas: OutputCanvas) {
  const placed = stagePlacement(transform, source, canvas);
  const radians = placed.rotation * Math.PI / 180;
  const sin = Math.abs(Math.sin(radians)), cos = Math.abs(Math.cos(radians));
  const width = placed.width * canvas.width, height = placed.height * canvas.height;
  return {
    x: (width * cos + height * sin) / (2 * canvas.width),
    y: (height * cos + width * sin) / (2 * canvas.height)
  };
}
