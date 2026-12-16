import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ReferenceTimelineProps } from './ReferenceTimeline';
import { useFrameValue } from './useFrameValue';
import { timelineMotion } from './timeline-motion';
import { DragSession } from './drag-session';
import { keyRouter } from '../keys/key-router';

export function useRulerDrag(props: Pick<ReferenceTimelineProps, 'lightingWorkspace' | 'onPlayingChange' | 'onPlayheadChange' | 'timelineState'>,
  focus: () => void, seek: (clientX: number, phase: 'moving' | 'released') => void) {
  const latest = useRef(props);
  latest.current = props;
  const [drag] = useState(() => new DragSession<number>(globalThis, pointer => {
    if (pointer === null && !latest.current.lightingWorkspace) latest.current.onPlayheadChange(0, 'cancelled');
  }, keyRouter));
  const frame = useFrameValue((x: number) => { if (drag.current() !== null) seek(x, 'moving'); });
  const cancel = frame.cancel;
  useEffect(() => { cancel(); drag.end(); }, [props.timelineState.itemId, cancel, drag]);
  useEffect(() => () => { drag.dispose(); }, [drag]);
  return {
    onPointerDown(event: PointerEvent<HTMLElement>): void {
      if (event.button !== 0) return;
      if (props.lightingWorkspace) props.onPlayingChange(false);
      focus(); drag.begin(event.currentTarget, event.pointerId, event.pointerId); frame.flush(event.clientX);
    },
    onPointerMove(event: PointerEvent<HTMLElement>): void {
      if (drag.current() !== event.pointerId) return;
      timelineMotion.moved(); frame.push(event.clientX);
    },
    onPointerUp(event: PointerEvent<HTMLElement>): void {
      if (drag.current() !== event.pointerId) return;
      cancel(); seek(event.clientX, 'released'); drag.end();
    },
    onPointerCancel(event: PointerEvent<HTMLElement>): void {
      if (drag.current() === event.pointerId) { cancel(); drag.end(); }
    }
  };
}

/** Where the playhead line and the time above it go: the time keeps `inset` inside the
 * visible part and hides when the playhead is scrolled out of view. */
export function playheadPlace(playheadMs: number, pixelsPerSecond: number, scrollLeft: number, viewportWidth: number, inset: number): { left: number; timeLeft: number; visible: boolean } {
  const left = playheadMs / 1_000 * pixelsPerSecond;
  return { left, timeLeft: Math.min(Math.max(left, scrollLeft + inset), scrollLeft + viewportWidth - inset),
    visible: left >= scrollLeft && left <= scrollLeft + viewportWidth };
}
