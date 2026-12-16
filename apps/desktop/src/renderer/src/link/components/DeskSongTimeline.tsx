import { useEffect, useMemo, useRef, type CSSProperties, type PointerEvent } from 'react';
import { Magnet, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { deskCueTime, deskPoint, songBeatsAtDensity } from '@tb/core/link';
import type { DeskTrack, LinkWaveform, MtcFrameRate } from '@tb/schema';
import { useKeyCommands } from '../keys/useKeyCommands';
import { useTimelineSnap } from '../stores/timeline-view-store';
import { IconButton } from '../ui';
import { DeskCueLane } from './DeskCueLane';
import { snap } from './ReferenceTimeline';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { TimelineWaveformCanvas } from './ReferenceWaveform';
import { editorTransportKeys, timelineTransportKeys } from './timeline-commands';
import { beatMarksInView, formatTimelineTimecode, timeToX } from './timeline-geometry';
import { DEFAULT_TIMELINE_BEAT_LEVEL } from './useAudioEditor';
import { useFramedDrag } from './useDragSession';
import type { MusicBeatSegments } from './useMusicBeatSegments';
import { useTimelineViewport } from './useTimelineViewport';

type Props = {
  song: string; title: string; durationMs: number; frameRate: MtcFrameRate;
  waveform: LinkWaveform | null; beats: MusicBeatSegments; now: number; playing: boolean;
  play: () => void; pause: () => void; seek: (ms: number) => void;
  track: DeskTrack; selected: number | null; choose: (at: number | null) => void;
  locked: boolean; shift: (old: number, at: number) => void;
  range: [number, number] | null; mark: (range: [number, number] | null) => void;
};
type Gesture = {
  id: number; kind: 'ruler' | 'range' | 'cue'; from: number; to: number;
  cue: number | null; track: DeskTrack;
};
type Pointer = Pick<PointerEvent, 'clientX' | 'altKey'>;

export function DeskSongTimeline(props: Props) {
  const { song, durationMs, frameRate, waveform, beats, now, playing, track, selected, choose, locked, seek, mark } = props;
  const host = useRef<HTMLDivElement>(null);
  const viewport = useTimelineViewport(durationMs, undefined, undefined, song);
  const { view, pixelsPerSecond: scale, revealTime } = viewport;
  const [snapping, setSnapping] = useTimelineSnap(false);
  const gesture = useFramedDrag<Gesture, Pointer>();
  const { drag } = gesture;
  const times = useMemo(() => track.cues.map(cue => deskCueTime(track, cue)), [track]);
  const edges = beats.snapPoints;
  const points = useMemo(() => [...edges, ...times], [edges, times]);
  const marks = useMemo(() => beats.data?.state === 'ready'
    ? beatMarksInView(songBeatsAtDensity(beats.data.beats, DEFAULT_TIMELINE_BEAT_LEVEL), b => b.atMs, scale, view)
    : [], [beats.data, scale, view]);
  const end = durationMs - 1;
  const locate = (ms: number) => { choose(null); mark(null); seek(Math.max(0, Math.min(end, Math.round(ms)))); };
  const pick = (at: number, ms: number) => { choose(at); seek(ms); };
  const controls = { playPause: props.play, onPlayingChange: props.pause, seek: { from: () => now, to: locate } };
  const facts = { frameRate, durationMs, playing, editPoints: times, markers: times, beats: edges };
  useKeyCommands('lighting', editorTransportKeys({ ...facts, onPlayingChange: props.pause }, props.play, controls.seek),
    ({ target }) => !!target?.closest('.dmx-wave'));
  useKeyCommands('timeline', {
    ...timelineTransportKeys(facts, controls),
    'view.snap': () => setSnapping(!snapping),
    'view.zoomFit': viewport.fit, 'view.zoomIn': viewport.zoomIn, 'view.zoomOut': viewport.zoomOut
  });
  const lastPosition = useRef(now);
  useEffect(() => {
    if (!drag && now !== lastPosition.current) revealTime(now);
    lastPosition.current = now;
  }, [now, revealTime, drag]);

  // The whole block selects the cue. Keep the grab offset when moving its leading edge.
  const begin = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    host.current?.focus({ preventScroll: true });
    const target = e.target instanceof Element ? e.target : null;
    const marker = target?.closest<HTMLElement>('[data-at]');
    const cue = marker ? track.cues.find(c => c.at === Number(marker.dataset.at)) : undefined;
    const kind = cue ? 'cue' : target?.closest('.timeline-ruler') ? 'ruler' : 'range';
    const threshold = 14 / scale * 1000;
    const time = (ms: number, alt: boolean) => Math.min(end, Math.round(snap(props, ms,
      snapping && !alt, cue ? edges : points, threshold)));
    const x = e.clientX;
    const from = cue ? deskCueTime(track, cue) : time(viewport.timeAtClientX(x), e.altKey);
    const offset = cue ? viewport.timeAtClientX(x) - from : 0;
    gesture.begin(e, { id: e.pointerId, kind, from, to: from, cue: cue?.at ?? null, track }, {
      target: (start, pointer) => {
        if (Math.abs(pointer.clientX - x) < 3 || (cue && locked)) return start;
        const ms = time(viewport.timeAtClientX(pointer.clientX) - offset, pointer.altKey);
        return { ...start, to: cue ? Math.max(track.delay, ms) : ms };
      },
      drawn: value => String(value.to)
    });
  };
  const endGesture = (e: PointerEvent<HTMLDivElement>) => {
    if (gesture.current()?.id !== e.pointerId) return;
    const result = gesture.release(e);
    if (!result || result.track !== track) return;
    const { from, to, cue } = result;
    if (cue !== null) {
      if (from === to) pick(cue, from);
      else if (!locked) props.shift(cue, deskPoint(track, to).at);
    } else if (result.kind === 'ruler' || from === to) locate(to);
    else { choose(null); mark([Math.min(from, to), Math.max(from, to)]); }
  };
  const region = drag?.kind === 'range' ? [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)] as const : props.range;
  const cursor = drag && drag.kind !== 'range' ? drag.to : now;
  const width = timeToX(durationMs, scale);
  const visible = Math.max(0, Math.min(view.width, width - view.left));
  return <>
    <div className="dmx-row dmx-song-tools">
      <strong title={props.title}>{props.title}</strong>
      <output>{formatTimelineTimecode(cursor, frameRate, true)}</output>
      <IconButton size="sm" label="吸附" title="吸附到节拍和灯光点，按住 Alt 暂停吸附" icon={Magnet} aria-pressed={snapping} onClick={() => setSnapping(!snapping)} />
      <IconButton size="sm" label="缩小时间线" icon={ZoomOut} onClick={viewport.zoomOut} />
      <IconButton size="sm" label="放大时间线" icon={ZoomIn} onClick={viewport.zoomIn} />
      <IconButton size="sm" label="缩放到合适" icon={Maximize2} onClick={viewport.fit} />
    </div>
    <div className="reference-timeline dmx-wave" aria-label="软件控台节目时间线" role="group" ref={host} tabIndex={0}>
      <div className="timeline-viewport" ref={viewport.viewportRef} onScroll={viewport.onScroll}>
        <div className="timeline-content" style={{ width: viewport.contentWidth, '--timeline-grid-size': viewport.gridSize + 'px' } as CSSProperties}
          onPointerDown={begin} onPointerMove={e => { if (gesture.current()?.id === e.pointerId) gesture.move(e); }}
          onPointerUp={endGesture} onPointerCancel={gesture.end} onLostPointerCapture={gesture.end}>
          <div className="timeline-ruler" title="点击或拖动定位，按住 Ctrl 滚轮缩放">
            <TimelineRulerTicks viewport={viewport} frameRate={frameRate} />
          </div>
          <div className="timeline-lane dmx-music" title="点击定位，拖动框选要编排的范围">
            {waveform && visible > 0 && <TimelineWaveformCanvas waveform={waveform} scrollLeft={view.left} viewportWidth={visible} contentWidth={width} />}
            {marks.map(b => <i key={b.id} data-strong={b.strong} style={{ left: timeToX(b.atMs, scale) }} />)}
            {beats.data?.segments.map(s => <span key={s.id} style={{ left: timeToX(s.startMs, scale), width: timeToX(s.endMs - s.startMs, scale) }}>{s.name}</span>)}
            {region && <div className="dmx-region" style={{ left: timeToX(region[0], scale), width: timeToX(region[1] - region[0], scale) }} />}
          </div>
          <DeskCueLane track={track} view={view} scale={scale} playing={false} duration={durationMs} seek={seek} edit={{ selected, pick }} />
          <span className="timeline-playhead" style={{ left: timeToX(cursor, scale) }} />
        </div>
      </div>
    </div>
  </>;
}
