import { AlignStartVertical, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal } from 'lucide-react';
import type { OutputCanvas, ReferenceCanvasTransform } from '@tb/schema';
import { IconButton } from '../ui';
import { canvasHalfExtents } from './media-canvas-transform';

const options = [
  ['x', 'start', '左对齐', AlignStartVertical], ['x', 'center', '水平居中', AlignCenterVertical], ['x', 'end', '右对齐', AlignEndVertical],
  ['y', 'start', '顶端对齐', AlignStartHorizontal], ['y', 'center', '垂直居中', AlignCenterHorizontal], ['y', 'end', '底端对齐', AlignEndHorizontal]
] as const;

export function ClipAlignment({ transform, canvas, source, locked, onTransform }: {
  transform: ReferenceCanvasTransform; canvas: OutputCanvas; source: OutputCanvas;
  locked: boolean; onTransform: (value: ReferenceCanvasTransform) => void;
}) {
  const extent = canvasHalfExtents(transform, source, canvas);
  return <div className="clip-alignment" role="group" aria-label="对齐画布">
    {options.map(([axis, placement, label, icon]) => {
      const value = placement === 'center' ? 0.5 : placement === 'start' ? extent[axis] : 1 - extent[axis];
      const outside = value < -1 || value > 2;
      return <IconButton key={label} label={label} icon={icon} size="sm" disabled={locked || outside}
        title={outside ? '素材超出可移动范围，请先缩小画面' : label}
        onClick={() => { if (Math.abs(value - transform[axis]) > 1e-9) onTransform({ ...transform, [axis]: value }); }} />;
    })}
  </div>;
}
