import { useEffect, type RefObject } from 'react';

import { canvasPoint } from './stage-projection';

export function useStageDrawingWheel(svg: RefObject<SVGSVGElement | null>, interactive: boolean,
  gesture: RefObject<unknown>, zoom: (factor: number, anchor: { x: number; y: number }) => void) {
  useEffect(() => {
    const node = svg.current;
    if (!interactive || !node) return;
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY) return;
      e.preventDefault();
      if (gesture.current) return;
      const p = canvasPoint(node, e);
      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? node.clientHeight
            : 1;
      if (p) zoom(Math.exp(-Math.max(-500, Math.min(500, e.deltaY * unit)) / 500), p);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [svg, interactive, gesture, zoom]);
}
