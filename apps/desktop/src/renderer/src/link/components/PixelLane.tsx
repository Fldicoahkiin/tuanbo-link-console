import { useRef, useState, type PointerEvent } from 'react';
import { playbackFramesPerSecond, type PixelTimelineChange } from '@tb/core/link';
import type { MtcFrameRate, PixelCue } from '@tb/schema';
import { pixelDragType } from './pixel-timeline-actions';
import { useFramedDrag } from './useDragSession';
import { pointerMoved, trimPreview } from './drag-preview';
import { timelineInteractionTime, timelineMoveSnapPoints } from './timeline-geometry';
import type { EditorPlayhead } from './editor-playhead';

type Drag = { cue: PixelCue; edge: 'move' | 'start' | 'end'; startMs: number; durationMs: number; moved: boolean };
type Props = {
  drop: ((key: string | File[], ms: number, active: () => boolean) => Promise<void>) | undefined; atX: (clientX: number) => number;
  cues: readonly PixelCue[]; scale: number; left: number; width: number; select: (index: number) => void;
  selected: string | null; locked: boolean; points: readonly number[]; snapping: boolean; threshold: number;
  frameRate: MtcFrameRate; playhead: EditorPlayhead; edit: (cue: PixelCue, change: PixelTimelineChange) => void;
};

export function PixelLane({ drop, atX, cues, scale, left, width, select, selected, locked, points, snapping, threshold, frameRate, playhead, edit }: Props): JSX.Element {
  const session = useFramedDrag<Drag, { x: number; y: number; free: boolean }>();
  const suppressClick = useRef(false);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const dropTime = (x: number, free: boolean) => timelineInteractionTime(atX(x), 86_400_000, frameRate, snapping && !free, points, threshold);
  const startMs = left * 1000 / scale, endMs = (left + width) * 1000 / scale;
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, cue = cues[mid]!;
    if (cue.startMs + cue.durationMs < startMs) lo = mid + 1; else hi = mid;
  }
  function begin(event: PointerEvent<HTMLButtonElement>, cue: PixelCue, index: number): void {
    if (event.button !== 0) return;
    suppressClick.current = false;
    if (locked) return;
    const handle = event.target instanceof HTMLElement ? event.target.dataset.edge : undefined;
    const edge = handle === 'start' || handle === 'end' ? handle : 'move';
    const press = { startClientX: event.clientX, startClientY: event.clientY };
    const end = cue.startMs + cue.durationMs;
    const anchor = edge === 'end' ? end : cue.startMs;
    const previous = cues[index - 1], following = cues[index + 1];
    const bounds = { minStartMs: previous ? previous.startMs + previous.durationMs : 0, maxEndMs: following?.startMs ?? 86_400_000 };
    const anchors = snapping ? [...points.filter(at => at !== cue.startMs && at !== end), playhead.read()] : [];
    const snaps = edge === 'move' ? timelineMoveSnapPoints(anchors, cue.durationMs) : anchors;
    const drag: Drag = { cue, edge, startMs: cue.startMs, durationMs: cue.durationMs, moved: false };
    session.begin(event, drag, {
      target: (original, pointer) => {
        if (!pointerMoved(press, pointer.x, pointer.y)) return original;
        const position = Math.round(timelineInteractionTime(anchor + (pointer.x - press.startClientX) * 1000 / scale, 86_400_000, frameRate, snapping && !pointer.free, snaps, threshold));
        const range = edge === 'move' ? { startMs: Math.min(position, 86_400_000 - cue.durationMs), durationMs: cue.durationMs }
          : trimPreview({ edge, originStartMs: cue.startMs, originDurationMs: cue.durationMs, bounds }, position, Math.min(cue.durationMs, Math.round(1000 / playbackFramesPerSecond(frameRate))));
        return { ...original, ...range, moved: true };
      },
      drawn: value => [value.startMs, value.durationMs, value.moved].join('/')
    });
  }
  const clips = [];
  for (let i = lo; i < cues.length && cues[i]!.startMs <= endMs; i++) {
    const cue = cues[i]!, span = session.drag?.cue === cue ? session.drag : cue;
    clips.push(<button className="pixel-timeline-clip" key={cue.id} title={cue.name} aria-label={`编辑灯箱片段 ${cue.name}`} aria-pressed={selected === cue.id}
      onPointerDown={event => begin(event, cue, i)} onPointerMove={event => session.move({ x: event.clientX, y: event.clientY, free: event.altKey })}
      onPointerCancel={session.end} onLostPointerCapture={session.end} onPointerUp={event => {
        const result = session.release({ x: event.clientX, y: event.clientY, free: event.altKey });
        if (!result?.moved || locked) return;
        suppressClick.current = true;
        if (result.startMs !== cue.startMs || result.durationMs !== cue.durationMs) {
          edit(result.cue, { kind: result.edge === 'move' ? 'move' : 'trim', startMs: result.startMs, durationMs: result.durationMs });
        }
      }} onClick={event => { if (!suppressClick.current || event.detail === 0) select(i); suppressClick.current = false; }}
      style={{ left: span.startMs * scale / 1000, width: Math.max(1, span.durationMs * scale / 1000), borderInlineStartColor: cue.color }}>
      <span data-edge="start" title="修剪灯箱片段起点" />{cue.name}<span data-edge="end" title="修剪灯箱片段终点" />
    </button>);
  }
  return <div className="pixel-timeline-lane" aria-label="节目灯箱轨道"
    onDragOver={event => {
      if (!locked && drop && (event.dataTransfer.types.includes(pixelDragType) || event.dataTransfer.types.includes('Files'))) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropAt(dropTime(event.clientX, event.altKey)); }
    }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropAt(null); }}
    onDrop={event => {
      setDropAt(null);
      const key = event.dataTransfer.getData(pixelDragType);
      const source = key || Array.from(event.dataTransfer.files);
      if (locked || !drop || !source.length) return;
      event.preventDefault(); event.stopPropagation();
      const lane = event.currentTarget;
      const at = dropTime(event.clientX, event.altKey);
      void drop(source, at, () => lane.isConnected);
    }}>{clips}{dropAt !== null && <span className="pixel-drop-position" style={{left:dropAt*scale/1000}}>{(dropAt/1000).toFixed(2)} 秒</span>}{!cues.length && <span className="pixel-drop-hint">拖入灯箱素材</span>}</div>;
}
