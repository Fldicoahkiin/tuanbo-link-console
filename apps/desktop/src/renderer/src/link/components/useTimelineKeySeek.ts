import { useLayoutEffect, useRef } from 'react';
import type { ResolvedTimelineState } from '@tb/core/link';
import type { EditorPlayhead } from './editor-playhead';
import type { TimelineSeek } from './timeline-commands';
import { useFrameValue } from './useFrameValue';

/**
 * The playhead a key moves (the frame steps, Shift+←/→, ↑↓, Home, End): a held key's seeks merged into one per frame
 * drawn (04 设计 4.9, K7); `from` is where the last key put it, drawn or not. A new song drops what is not drawn yet.
 */
export function useKeySeek(playhead: EditorPlayhead, itemId: ResolvedTimelineState['itemId'], seek: (milliseconds: number) => void): TimelineSeek & { flush: () => void } {
  const target = useRef<number | null>(null);
  const frame = useFrameValue((milliseconds: number) => { target.current = null; seek(milliseconds); });
  const cancel = frame.cancel;
  useLayoutEffect(() => { cancel(); target.current = null; }, [itemId, cancel]);
  return {
    from: () => target.current ?? playhead.read(),
    to: milliseconds => { target.current = milliseconds; frame.push(milliseconds); },
    flush: () => { if (target.current !== null) frame.flush(target.current); }
  };
}
