import { useMemo, type PointerEvent } from 'react';
import { deskCueTime, deskPoint } from '@tb/core/link';
import type { DeskTrack, MtcFrameRate } from '@tb/schema';
import { Button } from '../ui';
import { DeskCueLane } from './DeskCueLane';
import { useDeskTrack } from './DeskTrackEditor';
import { snapPointsNear, timeToX, timelineInteractionTime } from './timeline-geometry';
import { useFramedDrag } from './useDragSession';
import type { TimelineViewport } from './useTimelineViewport';

type Gesture = { id: number; from: number; to: number; cue: number | null; track: DeskTrack };
type Pointer = Pick<PointerEvent, 'clientX' | 'altKey'>;

/** Both lighting pages use the same ruler, audio lanes and MA2 points. Only scene-specific gestures live here. */
export function useDeskSongTimeline(viewport: TimelineViewport, frameRate: MtcFrameRate, snapping: boolean,
  edges: readonly number[], threshold: number, playing: boolean, seek: (ms: number) => void) {
  const editor = useDeskTrack();
  const gesture = useFramedDrag<Gesture, Pointer>();
  const { drag } = gesture;
  const { pixelsPerSecond: scale, view } = viewport;
  const track = editor?.track;
  const draft = editor?.arrangement.draft;
  const points = useMemo(() => !track?.cues.length ? edges : [...edges, ...track.cues.map(cue => deskCueTime(track, cue))], [track, edges]);
  if (!editor?.visible || !track) return null;
  const { length, canEdit, selected, select, reset, mark } = editor;
  const pick = (at: number, ms: number) => { select(at); if (!playing) seek(ms); };
  const begin = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || playing) return;
    const target = e.target instanceof Element ? e.target : null;
    const marker = target?.closest<HTMLElement>('[data-at]');
    const cue = marker ? track.cues.find(c => c.at === Number(marker.dataset.at)) : undefined;
    e.preventDefault();
    (target?.closest<HTMLElement>('.desk-cue-lane') ?? target?.closest<HTMLElement>('.reference-timeline'))?.focus({ preventScroll: true });
    const anchors = cue ? edges : points;
    const time = (ms: number, alt: boolean) => Math.min(length - 1, Math.round(timelineInteractionTime(ms, length,
      frameRate, snapping && !alt, snapPointsNear(anchors, [ms], threshold + 1), threshold)));
    const x = e.clientX;
    const from = cue ? deskCueTime(track, cue) : time(viewport.timeAtClientX(x), e.altKey);
    const offset = cue ? viewport.timeAtClientX(x) - from : 0;
    gesture.begin(e, { id: e.pointerId, from, to: from, cue: cue?.at ?? null, track }, {
      target: (start, pointer) => {
        if (Math.abs(pointer.clientX - x) < 3 || (cue && !canEdit)) return start;
        const ms = time(viewport.timeAtClientX(pointer.clientX) - offset, pointer.altKey);
        return { ...start, to: cue ? Math.max(track.delay, ms) : ms };
      },
      drawn: value => String(value.to)
    });
  };
  const end = (e: PointerEvent<HTMLElement>) => {
    if (gesture.current()?.id !== e.pointerId) return;
    const result = gesture.release(e);
    if (!result || result.track !== track || playing) return;
    const { from, to, cue } = result;
    if (cue !== null) {
      if (from === to) pick(cue, from);
      else if (canEdit) editor.shift(cue, deskPoint(track, to).at);
    } else if (from === to) { reset(); seek(to); }
    else { reset(); mark([Math.min(from, to), Math.max(from, to)]); }
  };
  const handlers = {
    onPointerDown: begin, onPointerMove: (e: PointerEvent<HTMLElement>) => { if (gesture.current()?.id === e.pointerId) gesture.move(e); },
    onPointerUp: end, onPointerCancel: gesture.end, onLostPointerCapture: gesture.end
  };
  if (draft) {
    const lane = { view, scale, playing, duration: length, seek };
    const { focus, current, stops, manual } = editor.arrangement;
    return {
      points: [...edges, ...draft.rows.map(r => r.at)], reset: () => undefined, audio: null,
      lane: draft.kind === 'desk'
        ? <DeskCueLane {...lane} track={draft.track} preview={{ draft, focus, current }} />
        : <div className="arrange-lanes">
            <div className="desk-cue-lane" role="group" aria-label="MA2 编排草稿">
              {draft.rows.map((row, i) => {
                const left = timeToX(row.at, scale);
                const right = timeToX(stops?.[i] ?? length, scale);
                if (right < view.left || left > view.left + view.width) return null;
                const label = (row.at / 1000).toFixed(3) + ' s · ' + row.name + ' · ' + row.reason;
                return <Button key={row.at} variant="ghost" title={label} aria-label={label} data-draft={row.at} aria-pressed={i === current} data-manual={manual.has(row.at)}
                  disabled={playing} style={{ left, width: Math.max(2, right - left - 1) }} onClick={() => focus(i)}>
                  <span>{row.name}</span>
                </Button>;
              })}
            </div>
            {!!track.cues.length && <DeskCueLane {...lane} track={track} />}
          </div>
    };
  }
  const region = drag ? [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)] as const : editor.range;
  const overlay = region && <div className="desk-track-range" style={{ left: timeToX(region[0], scale), width: timeToX(region[1] - region[0], scale) }} />;
  return {
    points, reset, audio: (editor.target || editor.selecting) && !playing ? handlers : null,
    lane: <DeskCueLane track={track} view={view} scale={scale} playing={playing} duration={length} seek={seek}
      edit={{ selected: selected?.at ?? null, pick, handlers, overlay }} />
  };
}
