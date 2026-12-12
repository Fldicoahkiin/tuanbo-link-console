import { useMemo, useRef, useState } from 'react';
import { IntervalIndex, moveLightingEffect, LightingTempoMap, nextLightingCue, nextLightingMaster, copyLightingEvents, copyLightingEventsAt, pasteLightingEvents, lightingClipSpan, lightingEventTime } from '@tb/core/link';
import type { LightingClip, LightingDocument, LightingTrack, LightingEvent } from '@tb/schema';
import { ClipboardPaste, Copy, CopyPlus, GripVertical, Lock, LockOpen, MapPin, MousePointerClick, Plus, Scissors, SlidersVertical, Trash2, Volume2, VolumeX } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../ui';
import { useLightingClipboardStore } from '../stores/lighting-clipboard-store';
import { LightingMasterCurve } from './LightingMasterCurve';
import { masterCurveY } from './lighting-master-curve';
import { useDragSession, useFramedDrag } from './useDragSession';
import { useKeyCommands } from '../keys/useKeyCommands';
import { commandKeyLabel, useKeyNames } from '../stores/shortcut-store';
import { removeLightingPoints, timelineClipboard } from './timeline-commands';
import { usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import { LightingEventIndex } from './lighting-event-index';

function groupStackedEvents(index: LightingEventIndex, pixelsPerSecond: number, cueNumbers: ReadonlyMap<string, string> | undefined): Map<string, LightingEvent[]> {
  const result = new Map<string, LightingEvent[]>();
  const groups = new Map<number, LightingEvent[]>();
  let anchor = -Infinity;
  for (const { event, ms } of index.ordered) {
    if (cueNumbers?.has(event.effectGroupId ?? event.id)) continue;
    const pixel = ms / 1000 * pixelsPerSecond;
    if (pixel - anchor >= 16) anchor = pixel;
    const group = groups.get(anchor) ?? []; group.push(event); groups.set(anchor, group);
  }
  for (const group of groups.values()) for (const event of group) result.set(event.id, group);
  return result;
}

function stackForeground(stack: readonly LightingEvent[], groups: ReadonlyMap<string, LightingEvent[]>, selected: string | null | undefined): string | undefined {
  return selected && groups.get(selected) === stack ? selected : stack[0]?.id;
}

export type LightingTimelineProps = {
  rowOrder?: number | undefined;
  onFileCues?: ((ids: string[], folder: string) => void) | undefined;
  onCreateCue?: ((ms: number) => void) | undefined;
  onClearSelection?: () => void;
  onAuditionEvent?: (eventId: string) => void;
  snapTime?: (milliseconds: number, excludedEventId?: string) => number;
  document: LightingDocument;
  selectedClipId: string | null;
  selectedEventId?: string | null;
  selectedEventIds?: string[];
  onSelectEvent?: (trackId: string, clipId: string, eventId: string, eventIds?: string[]) => void;
  onError?: (message: string) => void;
  detailOpen?: boolean;
  onOpenTools?: (tool: import('./LightingTimelineTools').LightingTool) => void;
  preview?: boolean;
  onPreviewChange?: (enabled: boolean) => void;
  /** The song's MTC start, the same one the program sends; throws when the song's start is invalid. */
  mtcOrigin?: () => number;
  onSelect: (trackId: string, clipId: string | null) => void;
  onChange: (document: LightingDocument, label: string) => void;
};
export function LightingHeadings(props: LightingTimelineProps & { durationMs: number }): JSX.Element {
  // Escape, leaving the window and losing the heading end the move (DragSession).
  // The rows' middles are read once at the press, not on every move (0.5.9 E3).
  const reorder = useDragSession<{ y: number; target: number; moving: boolean; middles: number[] }>();
  const moving = reorder.drag?.moving === true;
  const [context, setContext] = useState<{ track: LightingTrack; x: number; y: number } | null>(null);
  const remove = (track: LightingTrack): void => { if (!track.locked) props.onChange({ ...props.document, tracks: props.document.tracks.filter((entry) => entry.id !== track.id) }, '删除灯光轨道'); setContext(null); };
  const update = (track: LightingTrack): void => props.onChange({ ...props.document, tracks: props.document.tracks.map((entry) => entry.id === track.id ? track : entry) }, '修改灯光轨道');
  return <>
    <div className="track-heading lighting-heading lighting-empty-heading" data-track-position={props.rowOrder} style={{ display: props.document.tracks.length ? 'none' : undefined, order: props.rowOrder ?? 50 + (props.document.laneIndex ?? 0) * 100 }}><button className="lighting-add-track" aria-label="添加灯光轨道" onClick={() => {
      const clip: LightingClip = { id: crypto.randomUUID(), name: '灯光编排', start: 0, duration: Math.max(1, props.durationMs), timeLock: 'time', events: [], muted: false };
      const track: LightingTrack = { id: crypto.randomUUID(), kind: 'ma2', name: '灯光', color: '#ba8fff', group: '', muted: false, solo: false, locked: false, channel: 1, portProfileId: '', controller: 7, noteNames: {}, clips: [clip] };
      props.onChange({ ...props.document, tracks: [...props.document.tracks, track] }, '添加灯光轨道'); props.onSelect(track.id, clip.id);
    }}><Plus />添加灯光轨道</button></div>
    {(props.document.tracks.length ? [props.document.tracks.find(track => track.clips.some(clip => clip.id === props.selectedClipId)) ?? props.document.tracks[0]!] : []).map((track) => <div className={`track-heading lighting-heading ${moving ? 'is-dragging' : ''}`} key="lighting" onContextMenu={(event) => { event.preventDefault(); setContext({ track, x: event.clientX, y: event.clientY }); }} style={{ borderLeft: '3px solid var(--accent)', order: props.rowOrder ?? 50 + (props.document.laneIndex ?? 0) * 100 }}
      onPointerDown={(event) => { if (event.button !== 0 || track.locked || !(event.target as Element).closest('.lighting-track-name,.lighting-grip')) return; reorder.begin(event, { y: event.clientY, target: props.document.laneIndex ?? 0, moving: false, middles: [...(event.currentTarget.parentElement?.querySelectorAll('.visual-layer-heading') ?? [])].map((row) => { const rect = row.getBoundingClientRect(); return rect.top + rect.height / 2; }) }); }}
      onPointerMove={(event) => { const current = reorder.current(); if (!current) return; const target = current.middles.filter((middle) => event.clientY > middle).length; const moved = current.moving || Math.abs(event.clientY - current.y) > 4; if (target !== current.target || moved !== current.moving) reorder.update({ ...current, target, moving: moved }); }}
      onPointerUp={(event) => { const current = reorder.current(); reorder.end(); if (current && Math.abs(event.clientY - current.y) <= 4) props.onSelect(track.id, track.clips[0]?.id ?? null); if (current && Math.abs(event.clientY - current.y) > 4 && current.target !== (props.document.laneIndex ?? 0)) props.onChange({ ...props.document, laneIndex: current.target }, '移动灯光轨道位置'); }} onPointerCancel={reorder.end}>
      <button className="lighting-grip" aria-label="调整灯光轨道顺序" title="上下拖动调整位置"><GripVertical /></button>
      <button className="lighting-track-name" title={`当前来源：${track.name}`} onClick={() => props.onSelect(track.id, track.clips[0]?.id ?? null)}>{props.document.tracks.length === 1 ? track.name : '灯光'}</button>
      <button aria-label={`${track.name}静音`} aria-pressed={track.muted} onClick={() => update({ ...track, muted: !track.muted })}>{track.muted ? <VolumeX /> : <Volume2 />}</button>
      {props.document.tracks.length > 1 ? <button aria-label={`${track.name}独奏`} aria-pressed={track.solo} onClick={() => update({ ...track, solo: !track.solo })}>S</button> : null}
      <button aria-label={`${track.name}锁定`} aria-pressed={track.locked} onClick={() => update({ ...track, locked: !track.locked })}>{track.locked ? <Lock /> : <LockOpen />}</button>
      <button aria-label={`删除${track.name}轨道`} title="删除轨道" disabled={track.locked} onClick={() => remove(track)}><Trash2 /></button>
    </div>)}
    {context ? <Menu x={context.x} y={context.y} label="灯光轨道菜单" title={context.track.name} onClose={() => setContext(null)}><MenuItem icon={Trash2} danger disabled={context.track.locked} onSelect={() => remove(context.track)}>删除灯光轨道</MenuItem></Menu> : null}
  </>;
}
/** The document with one more timeline marker at a time, named by how many there are. */
function withMarker(document: LightingDocument, startMs: number): LightingDocument {
  return { ...document, markers: [...document.markers, { id: crypto.randomUUID(), name: `标记 ${document.markers.length + 1}`, startMs, endMs: null }] };
}

export function fileDroppedPoints(input: React.PointerEvent<HTMLButtonElement>, ids: string[], onFile: LightingTimelineProps['onFileCues']) {
  if (!onFile) return false;
  const folder = input.currentTarget.ownerDocument.elementFromPoint(input.clientX, input.clientY)?.closest<HTMLElement>('[data-cue-folder]')?.dataset.cueFolder;
  if (!folder) return false;
  onFile(ids, folder);
  return true;
}

function useActiveLightingClip(props: LightingTimelineProps & { playhead: EditorPlayhead }, map: LightingTempoMap) {
  const activeTrack = useMemo(() => props.document.tracks.find((entry) => entry.clips.some((clip) => clip.id === props.selectedClipId)) ?? props.document.tracks[0], [props.document.tracks, props.selectedClipId]);
  // The clip under the playhead (when none is selected): drawn again only when the playhead enters another one (0.5.9 E2).
  const clipIndex = useMemo(() => new IntervalIndex((activeTrack?.clips ?? []).map((clip, value) => {
    const span = lightingClipSpan(clip, map);
    return { start: span.startMs, end: span.endMs, value };
  })), [activeTrack, map]);
  const playingClip = usePlayheadValue(props.playhead, positionMs => {
    const first = clipIndex.at(positionMs).reduce((a, b) => Math.min(a, b), Infinity);
    return activeTrack?.clips[first];
  });
  const selected = useMemo(() => activeTrack?.clips.find(entry => entry.id === props.selectedClipId), [activeTrack, props.selectedClipId]);
  return { activeTrack, activeClip: selected ?? playingClip };
}

export function LightingLanes(props: LightingTimelineProps & { cueNumbers?: ReadonlyMap<string, string> | undefined; cueEndMs?: number; pixelsPerSecond: number; scrollLeft: number; viewportWidth: number; getPlaybackPosition?: () => number; playhead: EditorPlayhead; onSeek: (ms: number) => void; timeAtClientX: (x: number) => number }): JSX.Element {
  const map = useMemo(() => new LightingTempoMap(props.document.tempos), [props.document.tempos]);
  const clipboard = useLightingClipboardStore((state) => state.clipboard);
  const [context, setContext] = useState<{ trackId: string; clipId: string; eventId: string | null; ms: number; x: number; y: number } | null>(null);
  const { activeTrack, activeClip } = useActiveLightingClip(props, map);
  const menuTrack = props.document.tracks.find((entry) => entry.id === context?.trackId);
  const menuClip = menuTrack?.clips.find((entry) => entry.id === context?.clipId);
  const menuEvent = menuClip?.events.find((entry) => entry.id === context?.eventId);
  // While the point menu is open it follows the playhead every frame, as it did before.
  const menuPlayheadMs = usePlayheadValue(props.playhead, positionMs => menuEvent ? positionMs : 0);
  const eventIndex = useMemo(() => new LightingEventIndex(props.document.tracks, map), [props.document.tracks, map]);
  const stackedEvents = useMemo(() => groupStackedEvents(eventIndex, props.pixelsPerSecond, props.cueNumbers), [eventIndex, props.pixelsPerSecond, props.cueNumbers]);
  const selectedIds = useMemo(() => new Set(props.selectedEventIds ?? (props.selectedEventId ? [props.selectedEventId] : [])),
    [props.selectedEventIds, props.selectedEventId]);
  const menuIds = menuEvent && menuClip?.id === props.selectedClipId && selectedIds.has(menuEvent.id) ? selectedIds : new Set(menuEvent ? [menuEvent.id] : []);
  // A box selection draws its box once it moved; Escape, leaving the window and losing the clip end it (DragSession).
  // A move is worked out once a frame from the press (time there, and the scale), and drawn only when the box changed (0.5.9 E3).
  const marquee = useFramedDrag<Marquee, { x: number; moved: boolean }>();
  const marqueeMoved = useRef(false);
  const range = marquee.drag && marquee.drag.end !== null ? { clipId: marquee.drag.clipId, start: marquee.drag.start, end: marquee.drag.end } : null;
  const suppressClick = useRef(false);
  // A point moved is worked out once a frame from the press, and the points draw again only when it moved by a millisecond or a level step (0.5.9 E3).
  const pointMoved = useRef(false);
  const pointDrag = useFramedDrag<PointDrag, { x: number; y: number }>();
  const drag = pointDrag.drag;
  const left = (props.scrollLeft - 160) / props.pixelsPerSecond * 1000;
  const right = (props.scrollLeft + props.viewportWidth + 160) / props.pixelsPerSecond * 1000;
  const visibleEvents = useMemo(() => eventIndex.visible(left, right, drag), [eventIndex, left, right, drag]);
  const visibleClips = useMemo(() => eventIndex.visibleClips(left, right, [drag?.clipId, marquee.drag?.clipId, props.selectedClipId, context?.clipId]),
    [eventIndex, left, right, drag?.clipId, marquee.drag?.clipId, props.selectedClipId, context?.clipId]);
  const changeClip = (track: LightingTrack, candidate: LightingClip, label: string): void => { const clip = { ...candidate, duration: candidate.events.reduce((end, event) => Math.max(end, event.at + (event.kind === 'note' ? event.duration : 0.001)), candidate.duration) }; props.onChange({ ...props.document, tracks: props.document.tracks.map((entry) => entry.id === track.id ? { ...track, clips: track.clips.map((entry) => entry.id === clip.id ? clip : entry) } : entry) }, label); };
  const copy = (track: LightingTrack, clip: LightingClip, ids: ReadonlySet<string>, cut = false): void => {
    if (cut && track.locked) return;
    const snapshot = copyLightingEvents(clip, ids);
    if (!snapshot) return;
    useLightingClipboardStore.getState().setClipboard(snapshot);
    if (cut) { changeClip(track, { ...clip, events: clip.events.filter((entry) => !ids.has(entry.id)) }, '剪切灯光点'); props.onSelect(track.id, clip.id); }
  };
  const paste = (track: LightingTrack, clip: LightingClip, ms: number): void => {
    if (!clipboard || track.locked || ms < lightingClipSpan(clip, map).startMs) return;
    const result = pasteLightingEvents(clip, clipboard, ms, map);
    const primary = result.pastedIds.at(-1);
    if (!primary) return;
    changeClip(track, result.clip, '粘贴灯光点');
    props.onSelectEvent?.(track.id, clip.id, primary, result.pastedIds);
    props.onSeek(ms);
  };
  const add = (track: LightingTrack, clip: LightingClip, positionMs: number, master = false): void => {
    const ms = props.snapTime?.(positionMs) ?? positionMs;
    if (track.locked) return;
    if (!master && track.kind === 'ma2' && track.cueStamp?.mode === 'marker') {
      props.onChange(withMarker(props.document, ms), '时间线打标记');
      return;
    }
    const at = (clip.timeLock === 'time' ? ms : map.msToBeat(ms)) - clip.start;
    if (at < 0) return;
    let added: LightingEvent;
    try { added = makeTimelineEvent(props.document, track, clip, ms, at, master); }
    catch (error) { props.onError?.(error instanceof Error ? error.message : String(error)); return; }
    changeClip(track, { ...clip, events: [...clip.events, added] }, '灯光时间线打点');
    props.onSelectEvent?.(track.id, clip.id, added.id);
  };
  // The lighting points' keys on both pages, wherever the focus is but in fields and dialogs (keymap.ts, scope
  // `lighting-points`; M only in the editor, scope `editor`). None while the point menu or a lighting tool is open.
  const keyTrack = !context && !props.detailOpen ? activeTrack : undefined;
  const keyClip = keyTrack ? activeClip : undefined;
  const lightingClipboard = keyClip !== undefined && timelineClipboard({ lightingClipSelected: props.selectedClipId === keyClip.id }) === 'lighting';
  useKeyCommands('lighting-points', keyTrack && keyClip ? {
    ...(lightingClipboard ? {
      ...(keyClip.events.length ? { 'edit.selectAll': () => props.onSelectEvent?.(keyTrack.id, keyClip.id, keyClip.events.at(-1)!.id, keyClip.events.map((entry) => entry.id)) } : {}),
      'edit.copy': () => copy(keyTrack, keyClip, selectedIds), 'edit.cut': () => copy(keyTrack, keyClip, selectedIds, true),
      'edit.paste': () => paste(keyTrack, keyClip, props.playhead.read())
    } : {}),
    ...(!keyTrack.locked && props.selectedEventId ? { 'edit.delete': () => {
      const removed = removeLightingPoints(props.document, props.selectedClipId, [...selectedIds]);
      if (!removed) return;
      props.onChange(removed.document, '删除灯光点');
      props.onSelect(removed.trackId, removed.clipId);
    } } : {})
  } : {});
  const stampCaption = useStampCaption(props.onCreateCue !== undefined);
  // M in the editor adds a marker at the playhead, as in 剪映 (K7; it added a lighting point before 0.5.9).
  useKeyCommands('editor', !context && !props.detailOpen ? { 'marker.add': () => props.onChange(withMarker(props.document, props.getPlaybackPosition?.() ?? props.playhead.read()), '时间线打标记') } : {});
  return <>
    {!props.document.tracks.length ? <div className="timeline-lane lighting-empty-lane" style={{ order: props.rowOrder ?? 50 + (props.document.laneIndex ?? 0) * 100 }} /> : null}
    {activeTrack ? <div className="timeline-lane lighting-lane lighting-combined-lane" aria-label="灯光时间线" style={{ order: props.rowOrder ?? 50 + (props.document.laneIndex ?? 0) * 100 }} onClick={(event) => { if (event.target === event.currentTarget) { props.onSeek(props.snapTime?.(props.timeAtClientX(event.clientX)) ?? props.timeAtClientX(event.clientX)); props.onSelect(activeTrack.id, null); } }} onDoubleClick={(event) => {
      const track = activeTrack;
      if (track.locked || event.target !== event.currentTarget) return;
      const start = Math.max(0, props.timeAtClientX(event.clientX));
      const previous = track.clips.find((entry) => lightingClipSpan(entry, map).startMs <= start);
      if (previous) { add(track, previous, start); return; }
      const clip: LightingClip = { id: crypto.randomUUID(), name: track.name, start, duration: 8000, timeLock: 'time', events: [], muted: false };
      props.onChange({ ...props.document, tracks: props.document.tracks.map((entry) => entry.id === track.id ? { ...track, clips: [...track.clips, clip] } : entry) }, '添加灯光片段'); props.onSelect(track.id, clip.id);
    }}>
      {visibleClips.map(({ track, clip }) => {
        const previewDuration = drag?.clipId === clip.id ? drag.points.reduce((end, entry) => Math.max(end, movedLightingTime(clip, entry, drag.deltaMs, map) + (entry.kind === 'note' ? entry.duration : 0.001)), clip.duration) : clip.duration;
        const span = lightingClipSpan({ ...clip, duration: previewDuration }, map);
        return <div key={clip.id} role="group" aria-label={`${track.name}时间线片段`} data-active={activeClip?.id === clip.id} className={`lighting-clip ${props.selectedClipId === clip.id ? 'selected' : ''} ${track.muted || clip.muted ? 'is-muted' : ''}`} style={{ left: span.startMs / 1000 * props.pixelsPerSecond, width: Math.max(12, (span.endMs - span.startMs) / 1000 * props.pixelsPerSecond), '--lighting-color': track.color } as React.CSSProperties}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); const id = (event.target as Element).closest<HTMLElement>('[data-lighting-event]')?.dataset.lightingEvent ?? null; if (id && (props.selectedClipId !== clip.id || !selectedIds.has(id))) props.onSelectEvent?.(track.id, clip.id, id, [id]); if (!id) props.onSelect(track.id, clip.id); setContext({ trackId: track.id, clipId: clip.id, eventId: id, ms: props.timeAtClientX(event.clientX), x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 140) }); }}
          onPointerDown={(input) => { if (input.button !== 0 || (input.target as Element).closest('[data-lighting-event]')) return; input.stopPropagation(); suppressClick.current = false; marqueeMoved.current = false; const start = props.timeAtClientX(input.clientX); const pixelsPerSecond = props.pixelsPerSecond; marquee.begin(input, { clipId: clip.id, start, x: input.clientX, ids: (input.ctrlKey || input.metaKey || input.shiftKey) && props.selectedClipId === clip.id ? [...selectedIds] : [], end: null }, { target: (from, at) => at.moved ? { ...from, end: Math.min(86_399_000, Math.max(0, from.start + (at.x - from.x) / pixelsPerSecond * 1000)) } : from, drawn: (value) => String(value.end) }); }}
          onPointerMove={(input) => { const current = marquee.current(); if (!current || current.clipId !== clip.id) return; marqueeMoved.current ||= Math.abs(input.clientX - current.x) >= 4; marquee.move({ x: input.clientX, moved: marqueeMoved.current }); }}
          onPointerUp={(input) => { const pressed = marquee.current(); if (!pressed || pressed.clipId !== clip.id) return; input.currentTarget.releasePointerCapture(input.pointerId); marqueeMoved.current ||= Math.abs(input.clientX - pressed.x) >= 4; const current = marquee.release({ x: input.clientX, moved: marqueeMoved.current }); if (current && current.end !== null) { const end = props.timeAtClientX(input.clientX); const ids = new Set(current.ids); for (const entry of clip.events) { const ms = lightingEventTime(clip, entry, map); if (ms >= Math.min(current.start, end) && ms <= Math.max(current.start, end)) ids.add(entry.id); } const primary = [...ids].at(-1); if (primary) props.onSelectEvent?.(track.id, clip.id, primary, [...ids]); else props.onSelect(track.id, clip.id); suppressClick.current = true; } }}
          onPointerCancel={marquee.end}
          onClick={(event) => { event.stopPropagation(); if (suppressClick.current) { suppressClick.current = false; return; } props.onSelect(track.id, clip.id); props.onSeek(props.snapTime?.(props.timeAtClientX(event.clientX)) ?? props.timeAtClientX(event.clientX)); }}
          onDoubleClick={(event) => { event.stopPropagation(); add(track, clip, props.timeAtClientX(event.clientX)); }}>
          {!clip.events.length && !props.cueNumbers?.size && activeTrack.id === track.id ? <span className="lighting-clip-caption">{stampCaption}</span> : null}
          {props.selectedClipId === clip.id ? <LightingMasterCurve clip={clip} map={map} pixelsPerSecond={props.pixelsPerSecond} scrollLeft={props.scrollLeft} viewportWidth={props.viewportWidth} previewEvent={(lane, entry) => draggedLightingEvent(lane, entry, drag, map)} /> : null}
          {range?.clipId === clip.id ? <span className="lighting-marquee" style={{ position: 'absolute', pointerEvents: 'none', top: 0, bottom: 0, left: (Math.min(range.start, range.end) - span.startMs) / 1000 * props.pixelsPerSecond, width: Math.abs(range.end - range.start) / 1000 * props.pixelsPerSecond, background: 'rgb(74 155 255 / 16%)', border: '1px solid var(--accent)' }} /> : null}
          {(visibleEvents.get(clip.id) ?? []).map((stored) => {
            const marker = props.cueNumbers?.get(stored.id);
            if (!marker && stored.effectGroupId && props.cueNumbers?.has(stored.effectGroupId)) return null;
            const event = draggedLightingEvent(clip, stored, drag, map);
            const ms = lightingEventTime(clip, event, map);
            const stack = stackedEvents.get(stored.id) ?? [stored];
            if (stack.length > 1 && drag?.event.id !== event.id && stackForeground(stack, stackedEvents, props.selectedEventId) !== event.id) return null;
            const position = { left: (ms - span.startMs) / 1000 * props.pixelsPerSecond };
            return <button key={event.id} data-lighting-event={event.id} data-cue-id={marker ? stored.id : undefined} className={`lighting-timeline-point ${marker ? 'waveform-cue-point' : 'lighting-flag'} ${selectedIds.has(event.id) ? 'selected' : ''}`} aria-pressed={selectedIds.has(event.id)} aria-label={`灯光点 ${event.kind === 'ma2' ? event.label : event.kind === 'ma2-fader' ? `Master ${Number((event.level * 100).toFixed(6))}%` : event.kind}`} title={`${event.kind === 'ma2' ? `${event.label}${event.action === 'goto' ? ` · Cue ${event.cue}` : ''}` : event.kind === 'ma2-fader' ? `${event.label} · Alt 上下拖动调节百分比` : '灯光事件'} · ${(ms / 1000).toFixed(3)} 秒 · Ctrl 点击多选，拖动调整`} style={position}
              onClick={(input) => { input.stopPropagation(); if (input.detail === 0) {
                const additive = input.ctrlKey || input.metaKey || input.shiftKey;
                selectLightingPoint(props, selectedIds, track, clip, stored, additive);
                if (!additive) props.onAuditionEvent?.(event.id);
              } if (!pointMoved.current || input.detail === 0) props.onSeek(ms); }} onDoubleClick={(input) => input.stopPropagation()}
              onPointerDown={(input) => { input.stopPropagation(); if (input.button !== 0) return; const additive = input.ctrlKey || input.metaKey || input.shiftKey; pointMoved.current = false; const ids = !additive && selectedIds.has(event.id) ? [...selectedIds] : selectLightingPoint(props, selectedIds, track, clip, stored, additive); if (!ids.includes(event.id)) return; const { pixelsPerSecond, snapTime } = props; pointDrag.begin(input, { trackId: track.id, clipId: clip.id, event: stored, at: stored.at, x: input.clientX, y: input.clientY, audition: !additive, valueDrag: input.altKey && stored.kind === 'ma2-fader', deltaLevel: 0, ids, ...dragSelection(clip, ids, map), deltaMs: 0 }, {
                target: (start, at) => track.locked || !pointMoved.current ? start : pointDragTarget(start, at, clip, map, pixelsPerSecond, snapTime, marker ? props.cueEndMs : undefined),
                drawn: (value) => `${value.deltaMs}|${value.deltaLevel}`
              }); }}
              onPointerMove={(input) => { const start = pointDrag.current();
                if (start?.event.id !== event.id) return;
                pointMoved.current ||= Math.hypot(input.clientX - start.x, input.clientY - start.y) >= 3;
                pointDrag.move({ x: input.clientX, y: input.clientY }); }}
              onPointerUp={(input) => { const start = pointDrag.current();
                if (start?.event.id !== event.id) { pointDrag.end(); return; }
                pointMoved.current ||= Math.hypot(input.clientX - start.x, input.clientY - start.y) >= 3;
                const current = pointDrag.release({ x: input.clientX, y: input.clientY }); if (!current) return; input.currentTarget.releasePointerCapture(input.pointerId);
                if (pointMoved.current && fileDroppedPoints(input, current.ids, props.onFileCues)) return;
                if (current.deltaMs !== 0 || current.deltaLevel !== 0) {
                  commitPointDrag(props, track, clip, current, map, marker ? props.cueEndMs : undefined, changeClip);
                } else if (current.audition && !pointMoved.current && !input.ctrlKey && !input.metaKey && !input.shiftKey) {
                  selectLightingPoint(props, selectedIds, track, clip, stored, false);
                  props.onAuditionEvent?.(event.id);
                } }} onPointerCancel={pointDrag.end} onLostPointerCapture={pointDrag.end}>
              {marker ? <span className="cue-marker-number">{marker}</span> : <><i />{event.kind === 'ma2-fader' ? <b className="lighting-master-handle" style={{ top: masterCurveY(event.level) - 8 }} /> : null}<span className="lighting-point-label">{event.kind === 'ma2' ? event.cue ?? String(clip.events.findIndex(entry => entry.id === event.id) + 1) : event.kind === 'ma2-fader' ? `Master ${Number((event.level * 100).toFixed(6))}%` : event.kind === 'note' ? String(event.note) : event.kind === 'point' || event.kind === 'cc' ? String(event.value) : '事件'}</span>{stack.length > 1 ? <small title="此处有多个灯光点，放大或右键选择">+{stack.length - 1}</small> : null}</>}
            </button>;
          })}
        </div>;
      })}
    </div> : null}
    {context && menuTrack && menuClip ? <Menu x={context.x} y={context.y} label="灯光点菜单" onClose={() => setContext(null)}>
      {menuEvent && (stackedEvents.get(menuEvent.id)?.length ?? 0) > 1 ? <>{stackedEvents.get(menuEvent.id)?.map((entry) => <MenuItem key={entry.id} icon={MousePointerClick} onSelect={() => { for (const track of props.document.tracks) { const clip = track.clips.find(value => value.events.some(event => event.id === entry.id)); if (clip) { props.onSelectEvent?.(track.id, clip.id, entry.id); props.onSeek(lightingEventTime(clip, entry, map)); break; } } setContext(null); }}>选中：{entry.kind === 'ma2' ? entry.label : entry.kind === 'note' ? `音符 ${entry.note}` : '控制事件'}</MenuItem>)}<MenuSeparator /></> : null}
      <MenuItem icon={MapPin} disabled={menuTrack.locked} onSelect={() => { add(menuTrack, menuClip, context.ms); props.onSeek(context.ms); setContext(null); }}>在这里打点</MenuItem>
      {menuTrack.kind === 'ma2' ? <MenuItem icon={SlidersVertical} disabled={menuTrack.locked} onSelect={() => { add(menuTrack, menuClip, context.ms, true); props.onSeek(context.ms); setContext(null); }}>添加主推杆点</MenuItem> : null}
      <MenuSeparator />
      {menuEvent ? <><MenuItem icon={Copy} shortcut="Ctrl+C" onSelect={() => { copy(menuTrack, menuClip, menuIds); setContext(null); }}>复制灯光点</MenuItem><MenuItem icon={Scissors} shortcut="Ctrl+X" disabled={menuTrack.locked} onSelect={() => { copy(menuTrack, menuClip, menuIds, true); setContext(null); }}>剪切灯光点</MenuItem></> : null}
      <MenuItem icon={ClipboardPaste} shortcut="Ctrl+V" disabled={!clipboard || menuTrack.locked || context.ms < lightingClipSpan(menuClip, map).startMs} onSelect={() => { paste(menuTrack, menuClip, context.ms); setContext(null); }}>粘贴到这里</MenuItem>
      {menuEvent ? <><MenuItem icon={CopyPlus} disabled={menuTrack.locked || menuPlayheadMs < lightingClipSpan(menuClip, map).startMs} onSelect={() => {
        const at = (menuClip.timeLock === 'time' ? menuPlayheadMs : map.msToBeat(menuPlayheadMs)) - menuClip.start;
        const copied = copyLightingEventsAt(menuClip, menuIds, at);
        changeClip(menuTrack, copied.clip, '复制灯光点');
        const primary = copied.copiedIds.at(-1);
        if (primary) props.onSelectEvent?.(menuTrack.id, menuClip.id, primary, copied.copiedIds);
        setContext(null);
      }}>{menuIds.size > 1 ? `复制 ${menuIds.size} 个点到播放头` : '复制到播放头'}</MenuItem><MenuSeparator /><MenuItem icon={Trash2} danger disabled={menuTrack.locked} onSelect={() => { changeClip(menuTrack, { ...menuClip, events: menuClip.events.filter((entry) => !menuIds.has(entry.id)) }, '删除灯光点'); props.onSelect(menuTrack.id, menuClip.id); setContext(null); }}>{menuIds.size > 1 ? `删除 ${menuIds.size} 个灯光点` : '删除灯光点'}</MenuItem></> : null}
      {!menuEvent ? <><MenuSeparator /><MenuItem icon={Trash2} danger disabled={menuTrack.locked} onSelect={() => { props.onChange({ ...props.document, tracks: props.document.tracks.map((track) => track.id === menuTrack.id ? { ...track, clips: track.clips.filter((clip) => clip.id !== menuClip.id) } : track) }, '删除灯光片段'); props.onSelect(menuTrack.id, null); setContext(null); }}>删除灯光片段</MenuItem></> : null}
    </Menu> : null}
  </>;
}

/**
 * The empty clip's hint. It names the stamp key only where a key stamps: the lighting workbench (`stamps`, its own
 * `onCreateCue`), with the key set on this computer, following a change at once. In the editor M adds a marker since
 * K7, so the hint names no key there.
 */
function useStampCaption(stamps: boolean): string {
  useKeyNames();
  const key = stamps ? commandKeyLabel('lighting.stamp', 'lighting') : '';
  return key ? `双击打点 · ${key}` : '双击打点';
}

function makeTimelineEvent(document: LightingDocument, track: LightingTrack, clip: LightingClip, ms: number, at: number, master: boolean): LightingEvent {
  const base = { id: crypto.randomUUID(), at };
  if (master) return { ...base, kind: 'ma2-fader', ...nextLightingMaster(document, track, ms) };
  if (track.kind === 'ma2') return { ...base, kind: 'ma2', ...nextLightingCue(document, track, ms), action: 'goto' };
  if (track.kind === 'automation') return { ...base, kind: 'point', value: 127, shape: 'linear' };
  return { ...base, kind: 'note', note: 60, velocity: 127, duration: clip.timeLock === 'time' ? 200 : 0.25 };
}

function selectLightingPoint(props: LightingTimelineProps, selectedIds: ReadonlySet<string>, track: LightingTrack, clip: LightingClip, event: LightingEvent, additive: boolean): string[] {
  const ids = additive && props.selectedClipId === clip.id ? new Set(selectedIds) : new Set<string>();
  if (additive && ids.has(event.id)) ids.delete(event.id); else ids.add(event.id);
  const primary = ids.has(event.id) ? event.id : [...ids].at(-1);
  if (primary) props.onSelectEvent?.(track.id, clip.id, primary, [...ids]); else props.onSelect(track.id, clip.id);
  return [...ids];
}

function commitPointDrag(props: LightingTimelineProps & { onSeek: (ms: number) => void }, track: LightingTrack, clip: LightingClip,
  drag: PointDrag, map: LightingTempoMap, cueEndMs: number | undefined, changeClip: (track: LightingTrack, clip: LightingClip, label: string) => void): void {
  const target = lightingEventTime(clip, { ...drag.event, at: drag.at }, map);
  if (cueEndMs !== undefined) {
    try { props.onChange(moveLightingEffect(props.document, { anchorId: drag.event.id, ids: drag.ids }, target, cueEndMs), '移动灯光点'); }
    catch (error) { props.onError?.(String(error)); return; }
  } else {
    const events = clip.events.map(event => draggedLightingEvent(clip, event, drag, map));
    changeClip(track, { ...clip, events }, drag.valueDrag ? '调整主推杆值' : '移动灯光点');
  }
  if (!drag.valueDrag) props.onSeek(target);
}

function draggedLightingEvent(clip: LightingClip, event: LightingEvent, current: PointDrag | null, map: LightingTempoMap): LightingEvent {
  if (!current || current.clipId !== clip.id || !current.selected.has(event.id)) return event;
  if (current.valueDrag) return event.kind === 'ma2-fader' ? { ...event, level: Number((event.level + current.deltaLevel).toFixed(3)) } : event;
  return { ...event, at: movedLightingTime(clip, event, current.deltaMs, map) };
}

function pointDragTarget(start: PointDrag, at: { x: number; y: number }, clip: LightingClip, map: LightingTempoMap, pixelsPerSecond: number, snapTime: LightingTimelineProps['snapTime'], cueEndMs?: number): PointDrag {
  if (start.valueDrag) return { ...start, deltaLevel: start.low === Infinity ? 0
    : Math.max(-start.low, Math.min(1 - start.high, Math.round(start.y - at.y) / 1000)) };
  const originMs = lightingEventTime(clip, start.event, map);
  const targetMs = originMs + (at.x - start.x) / pixelsPerSecond * 1000;
  const snappedMs = snapTime?.(targetMs) ?? targetMs;
  const boundedMs = cueEndMs === undefined ? snappedMs : Math.min(snappedMs, cueEndMs - 1);
  const deltaMs = Math.max(lightingClipSpan(clip, map).startMs - start.earliest, boundedMs - originMs);
  return { ...start, deltaMs, at: movedLightingTime(clip, start.event, deltaMs, map) };
}

function dragSelection(clip: LightingClip, ids: string[], map: LightingTempoMap) {
  const selected = new Set(ids);
  const points = clip.events.filter(entry => selected.has(entry.id));
  let low = Infinity, high = -Infinity, earliest = Infinity;
  for (const event of points) {
    earliest = Math.min(earliest, lightingEventTime(clip, event, map));
    if (event.kind !== 'ma2-fader') continue;
    low = Math.min(low, event.level);
    high = Math.max(high, event.level);
  }
  return { selected, points, earliest, low, high };
}

function movedLightingTime(clip: LightingClip, event: LightingEvent, deltaMs: number, map: LightingTempoMap): number {
  const ms = Math.max(0, lightingEventTime(clip, event, map) + deltaMs);
  return Math.max(0, (clip.timeLock === 'time' ? ms : map.msToBeat(ms)) - clip.start);
}

type Marquee = { clipId: string; start: number; x: number; ids: string[]; end: number | null };
type PointDrag = ReturnType<typeof dragSelection> & { trackId: string; clipId: string; event: LightingEvent; at: number; x: number; y: number; audition: boolean; valueDrag: boolean; deltaLevel: number; ids: string[]; deltaMs: number };

