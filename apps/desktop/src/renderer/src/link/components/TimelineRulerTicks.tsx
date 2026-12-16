import type { MtcFrameRate } from '@tb/schema';
import { formatTimelineTimecode } from './timeline-geometry';
import type { TimelineViewport } from './useTimelineViewport';

type Props = {
  viewport: Pick<TimelineViewport, 'ticks' | 'gridSize'>;
  frameRate: MtcFrameRate;
  showFrames?: boolean;
};

export function TimelineRulerTicks({ viewport, frameRate, showFrames }: Props) {
  const interval = Math.ceil(104 / viewport.gridSize);
  const visible = viewport.ticks.filter(tick => Math.round(tick.left / viewport.gridSize) % interval === 0);
  return <>{visible.map(({ milliseconds, left }) => {
    const label = showFrames || milliseconds % 1000 ? formatTimelineTimecode(milliseconds, frameRate)
      : formatTimelineTimecode(milliseconds, frameRate, true).slice(milliseconds < 3600000 ? 3 : 0, -3);
    return <span key={milliseconds} style={{ left }}>{label}</span>;
  })}</>;
}
