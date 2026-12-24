import { useState } from 'react';
import { withMarker, type LightingTimelineProps } from './LightingTimeline';
import type { ReferenceTimelineProps } from './ReferenceTimeline';
import type { PlaybackClock } from './useTimelineAudio';
import { snapTimelineTime } from './timeline-geometry';
import { MAX_TIMELINE_TIME_MS } from './timeline-geometry';
import { ownKeys } from '../keys/key-owner';
import { useTimelineBox } from './timeline-marquee';
import { Menu, MenuItem } from '../ui';
import { MapPin, Pencil, Trash2 } from 'lucide-react';
import { useDragSession } from './useDragSession';

export function editorMarkerActions(props: ReferenceTimelineProps, clock: PlaybackClock) {
  const addPoint = (at?: number): void => {
    const lighting = props.lighting;
    if (!lighting || props.lightingWorkspace) return;
    const sample = props.playing ? clock.read() : null;
    const position = sample?.ready ? sample.positionMs : at ?? props.playhead.read();
    const ms = Math.round(Math.min(props.durationMs, snapTimelineTime(position, props.frameRate)));
    if (!lighting.document.markers.some(point => point.startMs === ms && point.endMs === null)) {
      lighting.onChange(withMarker(lighting.document, ms), '时间线打标记');
    }
  };
  const markerKeys = props.lighting && !props.lightingWorkspace && !props.lighting.detailOpen
    ? { 'marker.add': () => addPoint() } : {};
  return { addPoint, markerKeys };
}

/** Programme annotations can extend the editable timeline; its current end is not a trim limit. */
export function TimelineMarkers(props: LightingTimelineProps & { hideAnalysis?: boolean; pixelsPerSecond: number; timeAtClientX: (x: number) => number; onSeek: (ms: number) => void }): JSX.Element {
  // Moving a marker and trimming a region's edge are drags (DragSession): Escape gives them up, and the marker stays
  // where it was, until the pointer is let go (K5).
  const moving = useDragSession<{ id: string; startMs: number; x: number }>();
  const trimming = useDragSession<{ id: string; startMs: number; endMs: number; x: number; edge: 'start' | 'end' }>();
  const drag = moving.drag, resize = trimming.drag;
  const box = useTimelineBox();
  const [context, open] = useState<{ id: string; x: number; y: number } | null>(null);
  const selected = props.document.markers.find(marker => marker.id === context?.id);
  const [editing, setEditing] = useState<string | null>(null);
  const remove = (id: string): void => props.onChange({ ...props.document, markers: props.document.markers.filter((marker) => marker.id !== id) }, '删除时间线标记');
  return <div className="timeline-markers" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    {props.document.markers.filter(marker => !props.hideAnalysis || !/^(analysis:|music-beat:)/.test(marker.id)).map((marker) => {
      const startMs = resize?.id === marker.id ? resize.startMs : drag?.id === marker.id ? drag.startMs : marker.startMs;
      const endMs = resize?.id === marker.id ? resize.endMs : marker.endMs === null ? null : marker.endMs + startMs - marker.startMs;
      const left = startMs / 1000 * props.pixelsPerSecond;
      const compact = marker.id.startsWith('analysis:') ? /^(?:节拍|小节第一拍) (\d+)$/.exec(marker.name)?.[1] : undefined;
      return <div className="timeline-marker-anchor" key={marker.id} style={{ left, color: marker.color }}
        onContextMenu={event => {
          if (editing) return;
          event.preventDefault(); event.stopPropagation();
          open({id:marker.id, x:event.clientX, y:event.clientY});
        }}>
        {endMs !== null ? <>
          <span className="timeline-marker-region" style={{ width: (endMs - startMs) / 1000 * props.pixelsPerSecond }} />
          {(['start', 'end'] as const).map((edge) => <button key={edge} type="button" className="timeline-region-edge" aria-label={`${marker.name} 区域${edge === 'start' ? '起点' : '终点'}`} title={`拖动调整区域${edge === 'start' ? '起点' : '终点'}`} style={{ left: edge === 'start' ? 0 : (endMs - startMs) / 1000 * props.pixelsPerSecond }} onPointerDown={(event) => {
            if (event.button !== 0 || marker.endMs === null) return;
            event.stopPropagation(); event.currentTarget.focus();
            trimming.begin(event, { id: marker.id, startMs: marker.startMs, endMs: marker.endMs, x: event.clientX, edge });
          }} onPointerMove={(event) => {
            const resize = trimming.current();
            if (resize?.id !== marker.id || resize.edge !== edge || marker.endMs === null || Math.abs(event.clientX - resize.x) < 3) return;
            const delta = props.timeAtClientX(event.clientX) - props.timeAtClientX(resize.x);
            trimming.update({ ...resize, ...(edge === 'start' ? { startMs: Math.max(0, Math.min(marker.endMs - 1, marker.startMs + delta)) } : { endMs: Math.min(MAX_TIMELINE_TIME_MS, Math.max(marker.startMs + 1, marker.endMs + delta)) }) });
          }} onPointerUp={(event) => {
            event.stopPropagation();
            const resize = trimming.current();
            if (resize?.id !== marker.id || resize.edge !== edge) return;
            trimming.end();
            if (resize.startMs !== marker.startMs || resize.endMs !== marker.endMs) props.onChange({ ...props.document, markers: props.document.markers.map((entry) => entry.id === marker.id ? { ...entry, startMs: resize.startMs, endMs: resize.endMs } : entry) }, '调整时间线区域');
          }} onPointerCancel={() => trimming.end()} />)}
        </> : null}
        {editing === marker.id ? <input className="timeline-marker-name" autoFocus aria-label="时间线标记名称" defaultValue={marker.name} {...ownKeys('Enter', 'Escape')} onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.preventDefault(); setEditing(null); }
        }} onBlur={(event) => {
          const name = event.currentTarget.value.trim();
          if (name && name !== marker.name) props.onChange({ ...props.document, markers: props.document.markers.map((entry) => entry.id === marker.id ? { ...entry, name } : entry) }, '重命名时间线标记');
          setEditing(null);
        }} /> : <button type="button" data-box-key={'marker:' + marker.id} aria-pressed={box?.has('marker:' + marker.id)} className={`timeline-marker${compact ? ' analysis-point-marker' : ''}`} style={{ borderColor: marker.color }} aria-label={`时间线标记 ${marker.name}`} title={`${marker.name}${marker.notes ? ` · ${marker.notes}` : ''} · ${(marker.startMs / 1000).toFixed(3)} 秒；拖动移动，双击改名，Delete 删除`} onDoubleClick={() => setEditing(marker.id)} {...ownKeys('Delete', 'Backspace', 'F2')} onKeyDown={(event) => {
          if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(marker.id); }
          if (event.key === 'F2') { event.preventDefault(); setEditing(marker.id); }
        }} onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          moving.begin(event, { id: marker.id, startMs: marker.startMs, x: event.clientX });
        }} onPointerMove={(event) => {
          const drag = moving.current();
          if (drag?.id !== marker.id || Math.abs(event.clientX - drag.x) < 3) return;
          moving.update({ ...drag, startMs: Math.max(0, Math.min(MAX_TIMELINE_TIME_MS - (marker.endMs === null ? 0 : marker.endMs - marker.startMs), marker.startMs + props.timeAtClientX(event.clientX) - props.timeAtClientX(drag.x))) });
        }} onPointerUp={(event) => {
          const drag = moving.current();
          if (drag?.id !== marker.id) return;
          event.stopPropagation();
          moving.end();
          if (drag.startMs !== marker.startMs) {
            const delta = drag.startMs - marker.startMs;
            props.onChange({ ...props.document, markers: props.document.markers.map((entry) => entry.id === marker.id ? { ...entry, startMs: drag.startMs, endMs: entry.endMs === null ? null : entry.endMs + delta } : entry) }, '移动时间线标记');
          } else props.onSeek(marker.startMs);
        }} onPointerCancel={() => moving.end()} onClick={(event) => { event.stopPropagation(); if (event.detail === 0) props.onSeek(marker.startMs); }}><span>{compact ?? marker.name}</span></button>}
      </div>;
    })}
    {context && selected && <Menu label="时间线标记菜单" title={selected.name} x={context.x} y={context.y} onClose={() => open(null)}>
      <MenuItem icon={MapPin} onSelect={() => { open(null); props.onSeek(selected.startMs); }}>定位到标记</MenuItem>
      <MenuItem icon={Pencil} onSelect={() => { open(null); setEditing(selected.id); }}>重命名标记</MenuItem>
      <MenuItem icon={Trash2} danger onSelect={() => { open(null); remove(selected.id); }}>删除标记</MenuItem>
    </Menu>}
  </div>;
}
