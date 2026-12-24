import { formatMilliseconds } from './media-utils';
import { TimelineFilmstrip } from './TimelineFilmstrip';
import { memo } from 'react';
import { isVjTrackCue, vjActionOutput, cueTakesTime, resolveTimelineClipSpan, resolveTimelineCueSpan, timecodeToMilliseconds, type FrameRange, type TimelineSpan } from '@tb/core/link';
import type { LinkCue, LinkMediaAsset, MtcFrameRate, ReferenceMediaClip } from '@tb/schema';
import { formatTimelineTimecode, timelineSpanWidth } from './timeline-geometry';
import { offAirParts, offAirTitle, type OffAirPart } from './timeline-air';
import { PENDING_REPLAY, type PendingMark } from '../view-models/picture-on-air';
import './timeline-pending.css';


export type { TimelineDrag } from './useTimelineItemDrag';

/** What a part is doing: pressed to move (`press`, not moved yet), moved (`drag`) or trimmed. A held part follows
 * the pointer in the DOM (drag-preview.ts) and is not drawn covered then; the covered parts belong to the old place. */
export type TimelineItemHeld = 'press' | 'drag' | 'trim' | null;

/**
 * A part's props are values that only change when the part does, so a drag or the playhead moving does not draw
 * every part again (0.5.9 E3). Its pointer, click and menu events are the track's (ContentTracks), found by
 * `data-kind` and `data-id`; a trim handle says its edge in `data-edge`.
 */
type ItemProps = {
  frameRate: MtcFrameRate;
  pixelsPerSecond: number;
  selected: boolean;
  active: boolean;
  /** Changed while the song plays and not in OBS yet: drawn where it will be, and says when it takes effect
   * (view-models/picture-on-air, R9); null otherwise. */
  pending: PendingMark | null;
  locked: boolean;
  /** The frames it is on air (timeline-air), for the covered parts. */
  onAir: readonly FrameRange[] | undefined;
  held: TimelineItemHeld;
};

/** A clip's small line: its kind and start. */
export function clipLabel(asset: LinkMediaAsset | undefined, durationMs: number, frameRate: MtcFrameRate): string {
  return (asset ? '' : '素材缺失 · ') + formatTimelineTimecode(durationMs, frameRate, true);
}

export const TimelineClip = memo(function TimelineClip(props: ItemProps & { viewLeft: number; viewWidth: number; playing: boolean; clip: ReferenceMediaClip; projectPath?: string | null | undefined; asset: LinkMediaAsset | undefined }): JSX.Element {
  const span = resolveTimelineClipSpan(props.clip, props.frameRate);
  const startMs = span.startMs;
  const settled = props.held === null;
  const offAir = settled ? offAirParts(span, props.onAir) : [];
  return <button
    aria-pressed={props.selected}
    data-kind="clip" data-id={props.clip.id} data-box-key={'clip:' + props.clip.id} data-box-locked={props.locked}
    className={`timeline-clip ${props.selected ? 'is-selected' : ''} ${props.active ? 'is-active' : ''} ${props.pending ? 'is-pending' : ''} ${props.pending === PENDING_REPLAY ? 'is-pending-replay' : ''} ${props.locked ? 'is-locked' : ''} ${props.asset?.kind ?? 'missing'} ${props.held !== null ? 'is-dragging' : ''}`}
    data-off-air={offAirState(offAir)}
    style={{
      left: startMs / 1_000 * props.pixelsPerSecond,
      width: timelineSpanWidth(span.durationMs, props.pixelsPerSecond)
    }}
    title={[props.clip.label, props.pending?.title ?? null, 'Ctrl 点选多个片段，Shift 连选同轨片段，Alt 拖入素材替换画面', '左右拖动时间，上下拖动图层层级', formatTimelineTimecode(startMs, props.frameRate), offAirTitle(offAir)].filter(Boolean).join(' · ')}
  >
    <OffAirParts parts={offAir} />
    <TrimHandle edge="start" title={props.locked ? '图层已锁定' : '拖动修剪片段入点'} />
    {props.projectPath && props.asset && props.asset.kind !== 'audio' &&
      <TimelineFilmstrip asset={props.asset} projectPath={props.projectPath} playing={props.playing} start={startMs}
        length={span.durationMs} offset={props.clip.sourceOffsetMs ?? 0} scale={props.pixelsPerSecond} left={props.viewLeft} width={props.viewWidth} />}
    <span>{props.clip.label}</span>{props.pending && settled ? <small className="timeline-pending-label">{props.pending.text}</small> : <small>{clipLabel(props.asset, span.durationMs, props.frameRate)}</small>}
    <TrimHandle edge="end" title={props.locked ? '图层已锁定' : '拖动修剪片段出点'} />
  </button>;
});

/** The span a cue takes on its track: a camera, or a shown source in older
 * projects. Every other cue is an instant and has none. */
export function timelineCueSpan(cue: LinkCue, frameRate: MtcFrameRate): TimelineSpan | undefined {
  return cueTakesTime(cue) && cue.durationMs !== undefined ? resolveTimelineCueSpan(cue, frameRate) : undefined;
}

/** A cue's small line at this place and length: a camera's length, an instant's actions and time; none for a scene. */
export function cueLabel(cue: LinkCue, timed: boolean, startMs: number, durationMs: number, frameRate: MtcFrameRate): string | null {
  if (cue.actions.some((action) => action.kind === 'obs.setProgramScene')) return null;
  if (!timed && isVjTrackCue(cue)) return formatMilliseconds(startMs) + ' 开始';
  return timed ? `时长 ${(durationMs / 1_000).toFixed(2)}s` : `${cue.actions.length} · ${formatTimelineTimecode(startMs, frameRate)}`;
}

export const TimelineCue = memo(function TimelineCue(props: ItemProps & { cue: LinkCue }): JSX.Element {
  const { cue } = props;
  const span = timelineCueSpan(cue, props.frameRate);
  const camera = cue.actions.find(action => action.kind === 'obs.setProgramScene');
  const sceneName = camera?.sceneName;
  const startMs = span?.startMs ?? timecodeToMilliseconds(cue.timecode, props.frameRate);
  const durationMs = span?.durationMs ?? 0;
  const settled = props.held === null;
  const offAir = settled && span && !isVjTrackCue(cue) ? offAirParts(span, props.onAir) : [];
  const output = isVjTrackCue(cue) ? [...new Set(cue.actions.map(vjActionOutput))].join(' / ') : undefined;
  const summary = output ? output + ' · ' + cue.name + ' · ' + formatMilliseconds(startMs) + ' 切换画面' : cue.actions.length === 0 ? `${cue.name} · 待配置动作` : `${cue.name} · ${cue.actions.length} 个动作`;
  const trimmable = span !== undefined && !props.locked;
  const label = cueLabel(cue, span !== undefined, startMs, durationMs, props.frameRate);
  return <button aria-pressed={props.selected} data-vj={output ? true : undefined} data-kind="cue" data-id={cue.id} data-box-key={'cue:' + cue.id} data-box-locked={props.locked}
    className={`timeline-cue cue-kind-${cueActionKind(cue)} ${span ? 'visual-obs-clip' : ''} ${props.selected ? 'is-selected' : ''} ${props.active ? 'is-active' : ''} ${props.pending ? 'is-pending' : ''} ${props.pending === PENDING_REPLAY ? 'is-pending-replay' : ''} ${props.locked ? 'is-locked' : ''} ${props.held === 'drag' ? 'is-dragging' : ''}`}
    data-off-air={offAirState(offAir)}
    style={{ left: startMs / 1000 * props.pixelsPerSecond, top: 2, ...(span ? { width: timelineSpanWidth(durationMs, props.pixelsPerSecond) } : {}) }}
    title={[props.locked ? '图层已锁定' : summary, camera?.transition?.name, props.pending?.title ?? null, ...(props.locked ? [] : [formatTimelineTimecode(startMs, props.frameRate), '左右拖动时间，上下拖动图层层级', offAirTitle(offAir)])].filter(Boolean).join(' · ')}>
    <OffAirParts parts={offAir} />
    {trimmable ? <TrimHandle edge="start" title="拖动修改开始时间" /> : null}
    <span>{sceneName ?? cue.name}{camera?.transition ? ' · ' + camera.transition.name : ''}</span>{props.pending && settled ? <small className="timeline-pending-label">{props.pending.text}</small> : label !== null ? <small>{label}</small> : null}
    {trimmable ? <TrimHandle edge="end" title="拖动修改结束时间" /> : null}
  </button>;
});

function TrimHandle({ edge, title }: { edge: 'start' | 'end'; title: string }): JSX.Element {
  return <i className={`timeline-trim-handle ${edge}`} title={title} data-edge={edge} />;
}

function OffAirParts({ parts }: { parts: readonly OffAirPart[] }): JSX.Element | null {
  return parts.length ? <>{parts.map((part) => <i key={part.from} className="timeline-off-air" aria-hidden
    style={{ left: `${part.from * 100}%`, width: `${(part.to - part.from) * 100}%` }} />)}</> : null;
}

function offAirState(parts: readonly OffAirPart[]): 'all' | 'part' | undefined {
  if (!parts.length) return undefined;
  return parts.length === 1 && parts[0]!.from === 0 && parts[0]!.to === 1 ? 'all' : 'part';
}

function cueActionKind(cue: LinkCue): 'empty' | 'obs' | 'midi' | 'lighting' | 'mixed' | 'vj' {
  if (cue.actions.length === 0) return 'empty';
  const kinds = new Set(cue.actions.map((action) => {
    if (action.kind.startsWith('obs.')) return 'obs' as const;
    if (action.kind === 'vj.launch' || action.kind === 'vj.group' || action.kind === 'vj.phosphorColumn') return 'vj' as const;
    return 'portProfileId' in action && action.portProfileId === 'lighting-output' ? 'lighting' as const : 'midi' as const;
  }));
  return kinds.size === 1 ? [...kinds][0]! : 'mixed';
}
