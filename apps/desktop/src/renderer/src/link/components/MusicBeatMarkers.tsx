import { songBeatsAtDensity } from '@tb/core/link';
import type { AudioBeatLevel } from '@tb/schema';
import type { MusicBeatSegments } from './useMusicBeatSegments';
import { musicSegmentTempoLabel } from '../view-models/music-segment-display';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Menu, MenuItem } from '../ui';
import { ownKeys } from '../keys/key-owner';
import { beatMarksInView, timeToX } from './timeline-geometry';
import { pinnedSpan, useScrollPaint, type ScrollPosition, type TimelineScroll } from './timeline-scroll';

/**
 * The recognised sections and beats on the shared timeline ruler. They are pressed (seek, right-click to
 * delete, Delete), so they stay in the DOM (05 设计 4.7); what React draws is culled to the scroll block's window
 * (`view`), and the sections follow the exact scroll straight into the DOM (0.5.9 E5).
 */
export function MusicBeatMarkers({ rulerInput, beats, view, scroll, viewportWidth, pixelsPerSecond, top, rulerHeight, showBeats, showSegments, density, disabled, onSeek }: { rulerInput?: boolean; beats: MusicBeatSegments; view: { left: number; width: number }; scroll: TimelineScroll; viewportWidth: number; pixelsPerSecond: number; top: number; rulerHeight: number; showBeats: boolean; showSegments: boolean; density: AudioBeatLevel; disabled: boolean; onSeek: (ms: number) => void }): JSX.Element {
  const [menu, setMenu] = useState<{ id: string; kind: 'beat' | 'segment'; x: number; y: number } | null>(null);
  const open = (event: React.MouseEvent, id: string, kind: 'beat' | 'segment'): void => { event.preventDefault(); event.stopPropagation(); setMenu({ id, kind, x: event.clientX, y: event.clientY }); };
  // The editor ruler holds pointer capture through release. A mouse click must
  // never seek again to the segment start after the ruler has placed the head.
  const pointerDown = (event: React.PointerEvent) => { if (!rulerInput) event.stopPropagation(); };
  const context = (event: React.MouseEvent, id: string, kind: 'beat' | 'segment') => {
    if (!rulerInput || event.shiftKey || event.button !== 2) open(event, id, kind);
  };
  const blocked = disabled || beats.blocked;
  const hint = rulerInput ? '拖动定位，右键打点，Shift + 右键打开菜单' : '右键删除';
  const { left, width } = view;
  const visible = showBeats && beats.data?.state === 'ready' ? beatMarksInView(songBeatsAtDensity(beats.data.beats, density), beat => beat.atMs, pixelsPerSecond, view) : [];
  const points = beats.points;
  const segments = useMemo(() => showSegments ? points.filter(point => timeToX(point.endMs, pixelsPerSecond) >= left && timeToX(point.startMs, pixelsPerSecond) <= left + width) : [], [showSegments, points, pixelsPerSecond, left, width]);
  const segmentButtons = useRef(new Map<string, HTMLButtonElement>());
  const pin = useCallback((at: ScrollPosition): void => {
    for (const point of segments) {
      const button = segmentButtons.current.get(point.id);
      if (!button) continue;
      const place = pinnedSpan(timeToX(point.startMs, pixelsPerSecond), timeToX(point.endMs, pixelsPerSecond), at.left, viewportWidth);
      button.style.left = `${place.left}px`;
      button.style.width = `${place.width}px`;
      button.style.visibility = place.visible ? '' : 'hidden';
    }
  }, [segments, pixelsPerSecond, viewportWidth]);
  useScrollPaint(scroll, pin);
  const scrolled = scroll.read().left;
  return <><div className="music-beat-markers" aria-label="音乐识别标记">{segments.map(point => {
    const place = pinnedSpan(timeToX(point.startMs, pixelsPerSecond), timeToX(point.endMs, pixelsPerSecond), scrolled, viewportWidth);
    const tempo = musicSegmentTempoLabel(point);
    const label = /^段落\s*\d+$/.test(point.name) ? tempo : `${point.name} · ${tempo}`;
    return <button key={point.id} ref={element => { if (element) segmentButtons.current.set(point.id, element); else segmentButtons.current.delete(point.id); }} type="button" className="music-tempo-segment" disabled={!rulerInput && blocked} style={{ left: place.left, top, width: place.width, visibility: place.visible ? undefined : 'hidden' }} aria-pressed={beats.selected?.id === point.id} aria-label={`音乐段落 ${point.name}`} title={`${label} · ${(point.startMs / 1000).toFixed(2)}–${(point.endMs / 1000).toFixed(2)} 秒；${hint}`} onPointerDown={pointerDown} onContextMenu={event => context(event, point.id, 'segment')} {...ownKeys('Delete', 'Backspace')} onKeyDown={event => { if (!blocked && (event.key === 'Delete' || event.key === 'Backspace')) { event.preventDefault(); beats.remove(point.id); } }} onClick={event => { event.stopPropagation(); if (!blocked) beats.select(point.id); if (!rulerInput || !event.detail) onSeek(point.startMs); }}>{label}</button>;
  })}{visible.map(beat => <button type="button" key={beat.id} className="music-detected-beat" data-strong={beat.strong} style={{ left: timeToX(beat.atMs, pixelsPerSecond), top: rulerHeight - 9 }} aria-label={`音乐拍点 ${(beat.atMs / 1000).toFixed(2)} 秒`} title={`${beat.strong ? '强拍' : '节拍'} · ${(beat.atMs / 1000).toFixed(2)} 秒；${hint}`} disabled={!rulerInput && blocked} onPointerDown={pointerDown} onClick={event => { event.stopPropagation(); if (!rulerInput || !event.detail) onSeek(beat.atMs); }} onContextMenu={event => context(event, beat.id, 'beat')} {...ownKeys('Delete')} onKeyDown={event => { if (!blocked && event.key === 'Delete') { event.preventDefault(); beats.removeBeat(beat.id); } }} />)}</div>{menu ? <Menu x={menu.x} y={menu.y} label={menu.kind === 'beat' ? '拍点菜单' : '音乐段落菜单'} onClose={() => setMenu(null)}><MenuItem icon={Trash2} danger disabled={disabled || beats.blocked} onSelect={() => { if (menu.kind === 'beat') beats.removeBeat(menu.id); else beats.remove(menu.id); setMenu(null); }}>{menu.kind === 'beat' ? '删除拍点' : '删除此段'}</MenuItem></Menu> : null}</>;
}
