import { useEffect, useRef } from 'react';
import type { EditorPlayhead } from './editor-playhead';

export function useTimelinePlaybackClock(props: {
  playing: boolean;
  /** Where playing starts from: the playhead when play is pressed. */
  playhead: EditorPlayhead;
  durationMs: number;
  itemId: string | null;
  onPlayheadChange: (milliseconds: number) => void;
  onPlayingChange: (playing: boolean) => void;
}): void {
  const { durationMs, itemId, onPlayheadChange, onPlayingChange, playhead, playing } = props;
  const callbacks = useRef({ onPlayheadChange, onPlayingChange });
  useEffect(() => { callbacks.current = { onPlayheadChange, onPlayingChange }; }, [onPlayheadChange, onPlayingChange]);
  useEffect(() => {
    if (!playing) return;
    const originMs = playhead.read();
    const startedAt = performance.now();
    // This is the editor-only cursor without an audio transport. The timecode format
    // determines the labels and edit boundaries, never the screen's refresh interval.
    let frame = 0;
    const update = (now: number): void => {
      const nextMs = Math.min(durationMs, originMs + Math.max(0, now - startedAt));
      callbacks.current.onPlayheadChange(nextMs);
      if (nextMs >= durationMs) {
        callbacks.current.onPlayingChange(false);
        return;
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [durationMs, itemId, playhead, playing]);
}
