import { useEffect, useState, type HTMLAttributes, type MouseEvent } from 'react';
import { millisecondsToFrameNumber, playbackFramesPerSecond, resolveTimelineClipSpan, type ResolvedTimelineState } from '@tb/core/link';
import { useKeyCommands } from '../keys/useKeyCommands';
import type { ContentTracksProps } from './ContentTracks';

export function useBladeTool(itemId: ResolvedTimelineState['itemId'], enabled: boolean) {
  const [blade, setBlade] = useState(false);
  const cut = () => setBlade(true);
  const pointer = () => setBlade(false);
  useEffect(() => setBlade(false), [itemId, enabled]);
  useKeyCommands('editor', enabled ? { 'edit.blade': cut, 'edit.pointer': pointer } : null);
  return { blade, cut, pointer };
}

export function bladeEvents(props: ContentTracksProps): HTMLAttributes<HTMLElement> {
  const { blade, viewport, frameRate } = props;
  if (!blade) return {};
  const hit = (event: MouseEvent<HTMLElement>) => event.target instanceof Element &&
    event.target.closest<HTMLElement>('.timeline-clip:is(.video, .image)');
  const position = (event: MouseEvent<HTMLElement>) => {
    const part = hit(event);
    if (!part || part.classList.contains('is-locked')) return;
    const clip = props.clips.find(entry => entry.id === part.dataset.id);
    if (!clip) return;
    const span = resolveTimelineClipSpan(clip, frameRate);
    const frame = millisecondsToFrameNumber(viewport.timeAtClientX(event.clientX), frameRate);
    if (frame <= span.startFrame || frame >= span.endFrame) return;
    return { id: clip.id, ms: frame * 1000 / playbackFramesPerSecond(frameRate) };
  };
  const clear = (event: MouseEvent<HTMLElement>) => event.currentTarget.style.removeProperty('--blade-x');
  return {
    onPointerMoveCapture(event) {
      const point = position(event);
      if (!point) return clear(event);
      event.currentTarget.style.setProperty('--blade-x', point.ms * viewport.pixelsPerSecond / 1000 + 'px');
    },
    onPointerLeave: clear,
    onPointerDownCapture(event) {
      if (event.button !== 0 || !hit(event)) return;
      event.stopPropagation();
      event.preventDefault();
      props.focusTimeline();
    },
    onClickCapture(event) {
      if (!event.detail || !hit(event)) return;
      event.stopPropagation();
      const point = position(event);
      if (point) blade(point.id, point.ms);
    }
  };
}
