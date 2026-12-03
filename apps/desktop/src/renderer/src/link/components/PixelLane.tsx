import type { PixelCue } from '@tb/schema';

/** Cues are sorted and disjoint. Look up the first visible end and visit just the viewport. */
export function PixelLane({ cues, scale, left, width, select }: {
  cues: readonly PixelCue[]; scale: number; left: number; width: number; select: (index: number) => void;
}): JSX.Element {
  const startMs = left * 1000 / scale, endMs = (left + width) * 1000 / scale;
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, cue = cues[mid]!;
    if (cue.startMs + cue.durationMs < startMs) lo = mid + 1; else hi = mid;
  }
  const clips = [];
  for (let i = lo; i < cues.length && cues[i]!.startMs <= endMs; i++) {
    const cue = cues[i]!;
    clips.push(<button key={cue.id} title={cue.name} aria-label={`编辑灯箱片段 ${cue.name}`} onClick={() => select(i)}
      style={{ left: cue.startMs * scale / 1000, width: Math.max(1, cue.durationMs * scale / 1000), borderInlineStartColor: cue.color }}>{cue.name}</button>);
  }
  return <div className="pixel-timeline-lane" aria-label="节目灯箱轨道">{clips}</div>;
}
