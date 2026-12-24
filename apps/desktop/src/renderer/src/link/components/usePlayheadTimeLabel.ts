import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { usePlayheadPaint } from './editor-playhead';
import { playheadPlace } from './useRulerDrag';
import { useScrollPaint } from './timeline-scroll';
import { formatTimelineTimecode } from './timeline-geometry';
import type { ReferenceTimelineProps } from './ReferenceTimeline';
import type { TimelineViewport } from './useTimelineViewport';

export function usePlayheadTimeLabel(ref: RefObject<HTMLElement>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = (event: PointerEvent): void => {
      const target = event.target;
      setVisible(target instanceof Element && Boolean(ref.current?.contains(target))
        && !target.closest('.waveform-cue-point')
        && Boolean(target.closest('.waveform-lane,.timeline-ruler,.timeline-playhead,.waveform-cue-points')));
    };
    window.addEventListener('pointerdown', update, true);
    return () => window.removeEventListener('pointerdown', update, true);
  }, [ref]);
  return visible;
}

// Animate the two overlays without laying out the timeline on every playback frame.
function movePlayheadOverlay(element: HTMLElement, x: number, playing: boolean): void {
  if (playing) {
    if (element.style.left !== '0px') element.style.left = '0px';
    element.style.translate = `${x}px 0`;
  } else {
    element.style.translate = '';
    element.style.left = `${x}px`;
  }
}

export function usePlayheadOverlay(props: Pick<ReferenceTimelineProps, 'playhead' | 'frameRate' | 'playing'>, viewport: TimelineViewport) {
  const revealTimelineTime = viewport.revealTime;
  // The playhead line, the time above it and the page turning while playing follow the playhead straight into the DOM.
  const playheadLine = useRef<HTMLSpanElement>(null);
  const playheadTime = useRef<HTMLElement>(null);
  const { pixelsPerSecond, scroll, viewportWidth } = viewport;
  const timeInset = 60;
  const { frameRate, playing, playhead } = props;
  // Painted on every move of the playhead and of the scroll (the time keeps inside the visible part), not by React.
  const paintPlayhead = useCallback((playheadMs: number) => {
    const at = playheadPlace(playheadMs, pixelsPerSecond, scroll.read().left, viewportWidth, timeInset);
    if (playheadLine.current) movePlayheadOverlay(playheadLine.current, at.left, playing);
    const time = playheadTime.current;
    if (time) {
      movePlayheadOverlay(time, at.timeLeft, playing);
      time.style.visibility = at.visible ? 'visible' : 'hidden';
      const label = formatTimelineTimecode(playheadMs, frameRate);
      if (time.textContent !== label) time.textContent = label;
    }
    if (playing) revealTimelineTime(playheadMs);
  }, [frameRate, pixelsPerSecond, playing, revealTimelineTime, scroll, timeInset, viewportWidth]);
  usePlayheadPaint(playhead, paintPlayhead);
  useScrollPaint(scroll, useCallback(() => paintPlayhead(playhead.read()), [paintPlayhead, playhead]));
  const drawnPlayhead = playheadPlace(playhead.read(), pixelsPerSecond, scroll.read().left, viewportWidth, timeInset);
  return { playheadLine, playheadTime, drawnPlayhead };
}
