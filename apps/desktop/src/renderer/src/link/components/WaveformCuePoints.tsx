import { ModalSurface } from '../ui/ModalSurface';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Trash2 } from 'lucide-react';
import { Menu, MenuItem } from '../ui';
import { IntervalIndex, moveLightingEffect, removeLightingEffects } from '@tb/core/link';
import type { MtcFrameRate } from '@tb/schema';
import type { cueEventEntries } from './cue-event-view';
import { formatTimelineTimecode } from './timeline-geometry';
import { fileDroppedPoints, type LightingTimelineProps } from './LightingTimeline';
import { useDragSession } from './useDragSession';
import { cuePointEnter } from './cue-point-keys';

import { cueMarkerTop, cueMarkerWidth, displayCueNumber, layoutCueMarkers } from './cue-marker-layout';
import { ownKeys } from '../keys/key-owner';
import { useKeyCommands } from '../keys/useKeyCommands';
import type { KeyPress } from '../keys/key-router';
import { cuePointsToDelete, timelineSelection } from './timeline-commands';
import { useScrollPaint, type ScrollPosition, type TimelineScroll } from './timeline-scroll';
type Entry = ReturnType<typeof cueEventEntries>[number];
type CuePointDrag = { id: string; ids: string[]; x: number; y: number; ms: number; target: number; snapped: boolean; moved: boolean; audition: boolean };
export function WaveformCuePoints({ entries, mode, height, lighting, frameRate, pixelsPerSecond, top, view, scroll, viewportWidth, durationMs, disabled }: { entries: Entry[]; mode: 'seek' | 'select'; height: number; lighting: LightingTimelineProps; frameRate: MtcFrameRate; pixelsPerSecond: number; top: number;
  /** What is drawn: the scroll block's window (0.5.9 E5); the time readout follows the exact `scroll`. */
  view: { left: number; width: number }; scroll: TimelineScroll; viewportWidth: number; durationMs: number; disabled: boolean }): JSX.Element {
  // The time readout stays inside the visible part, following the scroll straight into the DOM.
  const readout = useRef<HTMLOutputElement>(null);
  useScrollPaint(scroll, useCallback((at: ScrollPosition) => {
    const element = readout.current;
    if (element) element.style.left = `${readoutLeft(Number(element.dataset.x), at.left, viewportWidth)}px`;
  }, [viewportWidth]));
  // Escape, leaving the window and losing the dragged Cue point end the drag (DragSession).
  const session = useDragSession<CuePointDrag>();
  const drag = session.drag;
  const [selection, setSelection] = useState<string[]>([]);
  const [timeVisible, setTimeVisible] = useState(false);
  const clearSelection = lighting.onClearSelection;
  useEffect(() => {
    const hideOutside = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('.lighting-effect-dock[data-editor=true],.ma2-sequence-preview:has(.cue-composer),.lighting-material-navigation,.waveform-cue-point,.ui-menu,.cue-point-dialog,.cue-composer,.cue-inspector,[role="dialog"],.lighting-music-toolbar,.timeline-toolbar')) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      setTimeVisible(false); setSelection([]); clearSelection?.();
    };
    window.addEventListener('pointerdown', hideOutside, true);
    return () => window.removeEventListener('pointerdown', hideOutside, true);
  }, [clearSelection]);
  const [context, setContext] = useState<{ x: number; y: number } | null>(null);
  const [range, setRange] = useState<{ start: number; end: number; additive: boolean } | null>(null);
  useEffect(() => { setSelection([]); setRange(null); }, [mode]);
  // A held Enter repeats: the Cue point opens this dialog on the first keydown only, and the key router takes the
  // repeats before the dialog's form, which would save the Cue unchanged on each (keys/key-route.ts `held`, 0.5.9).
  const [editing, setEditing] = useState<Entry | null>(null);
  const placements = useMemo(() => layoutCueMarkers(entries, pixelsPerSecond), [entries, pixelsPerSecond]);
  const rows = useMemo(() => new Map(placements.map(marker => [marker.id, marker.row])), [placements]);
  const contentHeight = useMemo(() => placements.reduce((size, marker) => Math.max(size, 12 + (marker.row + 1) * 28), height), [placements, height]);
  const byId = useMemo(() => new Map(entries.map((entry, index) => [entry.id, index])), [entries]);
  const windows = useMemo(() => new IntervalIndex(entries.map((entry, value) => ({
    start: entry.ms - entry.preparationLeadMs, end: entry.ms, value
  }))), [entries]);
  const heldId = drag?.id;
  const visible = useMemo(() => {
    const indices = windows.between((view.left - 50) * 1000 / pixelsPerSecond, (view.left + view.width + 50) * 1000 / pixelsPerSecond);
    const held = heldId === undefined ? undefined : byId.get(heldId);
    if (held != null && !indices.includes(held)) indices.push(held);
    return indices.sort((a, b) => a - b).map(index => entries[index]!);
  }, [windows, view.left, view.width, pixelsPerSecond, heldId, byId, entries]);
  const currentId = drag?.id ?? (timeVisible ? lighting.selectedEventId : null);
  const currentIndex = currentId == null ? undefined : byId.get(currentId);
  const selected = useMemo(() => new Set(selection), [selection]);
  const change = (entry: Entry, ms: number): void => {
    if (disabled || entry.track.locked) return;
    if (!Number.isFinite(ms) || ms < 0 || ms >= durationMs) { lighting.onError?.('请输入时间线范围内的时间'); return; }
    try { lighting.onChange(moveLightingEffect(lighting.document, entry.id, ms, durationMs), '修改音频 Cue 卡点'); }
    catch (error) { lighting.onError?.(String(error)); return; }
    setEditing(null);
  };
  const removeSelected = (): void => {
    if (disabled || !selection.length) return;
    try { lighting.onChange(removeLightingEffects(lighting.document, selection), '批量删除 Cue 卡点'); }
    catch (error) { lighting.onError?.(String(error)); return; }
    setSelection([]);
    setContext(null);
  };
  /** The Cue point a key went to, if it is one and can be changed. */
  const focusedEntry = (target: KeyPress['target']): Entry | undefined => {
    const id = target?.closest('.waveform-cue-point')?.getAttribute('data-cue-id');
    const entry = id ? entries.find(candidate => candidate.id === id) : undefined;
    return entry && !disabled && !entry.track.locked ? entry : undefined;
  };
  const removeFocused = (entry: Entry): void => {
    try { lighting.onChange(removeLightingEffects(lighting.document, [entry.id]), '删除 Cue 卡点'); }
    catch (error) { lighting.onError?.(String(error)); }
  };
  // Delete, Backspace and Escape with the focus in the Cue points (keymap.ts, scope `lighting`), before the timeline's
  // (K6, in place of a listener of their own): Escape clears the selection and closes the Cue menu, and does not stop
  // the show (2026-09-21); Delete deletes the selected Cue points, or the focused one when none is selected, and is left
  // to the timeline and the lighting points when there is neither.
  const inCuePoints = (target: KeyPress['target']): boolean => target?.closest('.waveform-cue-points') != null;
  useKeyCommands('lighting', { 'edit.deselect': () => { setRange(null); setSelection([]); setContext(null); } }, press => inCuePoints(press.target));
  const toDelete = (target: KeyPress['target']) => cuePointsToDelete(selection, focusedEntry(target)?.id);
  useKeyCommands('lighting', {
    'edit.delete': press => {
      const deleted = toDelete(press.target);
      if (deleted?.kind === 'selection') removeSelected();
      const entry = deleted?.kind === 'focused' ? entries.find(candidate => candidate.id === deleted.id) : undefined;
      if (entry) removeFocused(entry);
    }
  }, press => inCuePoints(press.target) && timelineSelection({ workbench: true, cuePoints: toDelete(press.target) !== null }) === 'cue-points');
  return <><div className={`waveform-cue-points${mode === 'select' ? ' is-selecting' : ''}`} tabIndex={0} aria-label="Cue 框选画布" style={{ top, height: contentHeight }}
    onPointerDown={event => { if (mode !== 'select' || event.button !== 0 || event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); const ms = (event.clientX - event.currentTarget.getBoundingClientRect().left) / pixelsPerSecond * 1000; setRange({ start: ms, end: ms, additive: event.ctrlKey || event.metaKey || event.shiftKey }); }}
    onPointerMove={event => { if (!range) return; const ms = (event.clientX - event.currentTarget.getBoundingClientRect().left) / pixelsPerSecond * 1000; setRange({ ...range, end: ms }); }}
    onPointerUp={event => { if (!range) return; event.stopPropagation(); const end = (event.clientX - event.currentTarget.getBoundingClientRect().left) / pixelsPerSecond * 1000; const ids = entries.filter(entry => entry.ms >= Math.min(range.start, end) && entry.ms <= Math.max(range.start, end)).map(entry => entry.id); setSelection([...new Set([...(range.additive ? selection : []), ...ids])]); setRange(null); event.currentTarget.releasePointerCapture(event.pointerId); }}
    onPointerCancel={() => setRange(null)}>
    {range ? <span className="cue-selection-box" style={{ left: Math.min(range.start, range.end) / 1000 * pixelsPerSecond, width: Math.abs(range.end - range.start) / 1000 * pixelsPerSecond }} /> : null}
    {context ? <Menu x={context.x} y={context.y} label="Cue 菜单" onClose={() => setContext(null)}><MenuItem icon={Trash2} danger shortcut="Backspace" disabled={disabled} onSelect={removeSelected}>{selection.length > 1 ? `删除 ${selection.length} 个 Cue` : '删除 Cue'}</MenuItem></Menu> : null}
    {visible.map((entry) => {
      const dragged = drag?.id === entry.id;
      const ms = dragged ? drag.target : entry.ms;
      const width = cueMarkerWidth(entry.cue);
      const markerTop = cueMarkerTop(rows.get(entry.id) ?? 0);
      return <Fragment key={entry.id}>{entry.preparationLeadMs > 0 ? <span className="waveform-cue-preparation" aria-label={`Cue ${entry.cue} 埋步提前 ${entry.preparationLeadMs / 1000} 秒`} style={{ left: Math.max(0, ms - entry.preparationLeadMs) * pixelsPerSecond / 1000, top: markerTop + 23, width: Math.min(ms, entry.preparationLeadMs) * pixelsPerSecond / 1000 }}><span>埋步</span></span> : null}<button className="waveform-cue-point" data-cue-id={entry.id} aria-label={`音频 Cue ${displayCueNumber(entry.cue)}`} aria-pressed={selected.has(entry.id) || lighting.selectedEventId === entry.id} title={`Cue ${displayCueNumber(entry.cue)} · ${formatTimelineTimecode(ms, frameRate)} · 拖动定位，双击修改`} style={{ left: ms * pixelsPerSecond / 1000, top: markerTop, width, '--cue-guide-height': `${Math.max(0, contentHeight - markerTop - 32)}px` } as CSSProperties}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); if (!selection.includes(entry.id)) setSelection([entry.id]); setContext({ x: event.clientX, y: event.clientY }); }}
        onPointerDown={event => { if (event.button !== 0) return; setTimeVisible(true); event.stopPropagation(); event.preventDefault(); event.currentTarget.focus(); setSelection(event.ctrlKey || event.metaKey || event.shiftKey ? selection.includes(entry.id) ? selection.filter(id => id !== entry.id) : [...selection, entry.id] : [entry.id]); lighting.onSelectEvent?.(entry.track.id, entry.clip.id, entry.id); if (disabled) return; session.begin(event, { id: entry.id, ids: selection.includes(entry.id) ? selection : [entry.id], x: event.clientX, y: event.clientY, ms: entry.ms, target: entry.ms, snapped: false, moved: false, audition: !event.ctrlKey && !event.metaKey && !event.shiftKey }); }}
        onPointerMove={event => { const current = session.current(); if (current?.id !== entry.id || !current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3) return; const raw = current.ms + (event.clientX - current.x) / pixelsPerSecond * 1000; const target = entry.track.locked ? current.ms : Math.max(0, Math.min(durationMs - 1, lighting.snapTime?.(raw, entry.id) ?? raw)); session.update({ ...current, target, snapped: Math.abs(target - raw) > .1, moved: true }); }}
        onPointerUp={event => { const current = session.current(); if (current?.id !== entry.id) return; event.currentTarget.releasePointerCapture(event.pointerId);
          if (current.moved && fileDroppedPoints(event, current.ids, lighting.onFileCues)) { session.end(); return; }
          if (current.target !== current.ms) change(entry, current.target);
          else if (current.audition && !current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3 && !event.ctrlKey && !event.metaKey && !event.shiftKey) lighting.onAuditionEvent?.(entry.id);
          session.end(); }} onPointerCancel={session.end} onLostPointerCapture={session.end}
        onDoubleClick={event => { event.stopPropagation(); if (!disabled && !entry.track.locked) setEditing(entry); }}
        {...ownKeys('Enter')}
        onKeyDown={event => cuePointEnter(event, !disabled && !entry.track.locked, () => setEditing(entry))}><span className="cue-marker-number">{displayCueNumber(entry.cue)}</span></button></Fragment>;
    })}</div>
    {(currentIndex === undefined ? [] : [entries[currentIndex]!]).map(entry => <output ref={readout} className="cue-position-readout" aria-label="当前 Cue 时间" key={entry.id} data-x={(drag?.target ?? entry.ms) / 1000 * pixelsPerSecond} style={{ top: top + 64, left: readoutLeft((drag?.target ?? entry.ms) / 1000 * pixelsPerSecond, scroll.read().left, viewportWidth) }}>{formatTimelineTimecode(drag?.target ?? entry.ms, frameRate)}{drag && drag.target !== drag.ms ? <><span>{drag.target >= drag.ms ? '+' : ''}{((drag.target - drag.ms) / 1000).toFixed(3)} s</span>{drag.snapped ? <em>已吸附</em> : null}</> : <span>Cue {entry.cue}</span>}</output>)}
    {editing ? <ModalSurface className="cue-point-dialog" label="修改 Cue 卡点" onClose={() => setEditing(null)}><form className="effect-binding-form" onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); const time = data.get('time'); if (typeof time === 'string') change(editing, Number(time) * 1000); }}><h3>修改 Cue {editing.cue} 卡点</h3><label>时间（秒）<input name="time" type="number" min="0" step="0.001" defaultValue={(editing.ms / 1000).toFixed(3)} required /></label><footer><button type="button" onClick={() => setEditing(null)}>取消</button><button disabled={disabled}>保存卡点</button></footer></form></ModalSurface> : null}
  </>;
}

/** Where the Cue time readout goes: at the point, kept 8 px inside the left edge and 330 px inside the right one. */
function readoutLeft(x: number, scrollLeft: number, viewportWidth: number): number {
  return Math.max(scrollLeft + 8, Math.min(x, scrollLeft + viewportWidth - 330));
}
