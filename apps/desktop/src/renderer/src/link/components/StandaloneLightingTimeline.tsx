import { useMemo, useState } from 'react';
import { Plus, ZoomIn, ZoomOut } from 'lucide-react';
import { LightingTempoMap, lightingClipSpan, placeEmptyLightingCue } from '@tb/core/link';
import type { LightingDocument } from '@tb/schema';
import { Button, IconButton, TextInput } from '../ui';
import { useKeyCommands } from '../keys/useKeyCommands';
import { editStandaloneLighting } from '../stores/standalone-lighting-store';
import { LightingMaterialToolbar } from './LightingAuditionStop';
import { LightingCueComposer, cueIngredients, saveCueIngredients, type CueIngredient } from './LightingCueComposer';
import { LightingLanes, type LightingTimelineProps } from './LightingTimeline';
import { LightingTimelineTools, type LightingTool } from './LightingTimelineTools';
import { EditorPlayhead, usePlayheadMs } from './editor-playhead';
import { useTimelineViewport } from './useTimelineViewport';
import { PropertyNumberInput } from './PropertyNumberInput';
import { useLightingCueAudition } from './useLightingCueAudition';
import { cueEventEntries } from './cue-event-view';
import { WaveformCuePoints } from './WaveformCuePoints';
import './standalone-lighting.css';

export function StandaloneLightingTimeline({ document, identity, notify }: {
  document: LightingDocument; identity: string; notify: (text: string, tone?: 'info' | 'error') => void;
}) {
  const [playhead] = useState(() => new EditorPlayhead());
  const ms = usePlayheadMs(playhead);
  const [selection, select] = useState<{ clipId: string | null; eventId?: string; ids?: string[] }>({ clipId: null });
  const [tool, setTool] = useState<LightingTool | null>(null);
  const entries = useMemo(() => cueEventEntries(document), [document]);
  const contentEnd = useMemo(() => {
    const map = new LightingTempoMap(document.tempos);
    let end = document.loop.endMs;
    for (const marker of document.markers) end = Math.max(end, marker.endMs ?? marker.startMs);
    for (const track of document.tracks) for (const clip of track.clips) end = Math.max(end, lightingClipSpan(clip, map).endMs);
    return end;
  }, [document]);
  const duration = Math.max(60_000, contentEnd, ms + 1000);
  const viewport = useTimelineViewport(duration, 40, undefined, identity);
  const audition = useLightingCueAudition(document, identity, null, notify);
  const entry = entries.find(point => point.id === selection.eventId);
  const ingredients = cueIngredients(document, entry?.id);
  const fail = (error: unknown) => notify(error instanceof Error ? error.message : String(error), 'error');
  function change(next: LightingDocument) {
    try { editStandaloneLighting(next); return true; }
    catch (error) { fail(error); return false; }
  }
  function add(at: number) {
    try {
      const id = crypto.randomUUID();
      const next = placeEmptyLightingCue(document, id, at, Math.max(duration, at + 1));
      const point = cueEventEntries(next).find(value => value.id === id);
      if (point && change(next)) { select({ clipId: point.clip.id, eventId: id }); playhead.set(at); }
    } catch (error) { fail(error); }
  }
  function updateIngredients(values: CueIngredient[]) {
    if (!entry) return;
    try { change(saveCueIngredients(document, values, entry.label, entry.ms, duration, entry.id)); }
    catch (error) { fail(error); }
  }
  const lighting: LightingTimelineProps = {
    document, selectedClipId: selection.clipId, selectedEventId: entry?.id ?? null,
    selectedEventIds: selection.ids ?? (entry ? [entry.id] : []),
    onSelect: (_track, clipId) => select({ clipId }),
    onSelectEvent: (_track, clipId, eventId, ids = [eventId]) => select({ clipId, eventId, ids }),
    onChange: change, onCreateCue: add, onAuditionEvent: audition.select,
    onClearSelection: () => select({ clipId: null }), onError: fail
  };
  useKeyCommands('lighting', { 'lighting.stamp': () => add(playhead.read()) });
  return <section className="independent-timeline" aria-label="独立灯光时间线">
    <LightingMaterialToolbar label="时间线工具" className="independent-tools">
      <label>位置（秒）<PropertyNumberInput className="ui-input" label="时间线位置（秒）" value={ms / 1000} min={0} max={86399} step={0.001}
        onCommit={seconds => { playhead.set(Math.round(seconds * 1000)); viewport.revealTime(playhead.read()); }} /></label>
      <Button variant="primary" icon={Plus} onClick={() => add(ms)}>添加 Cue</Button>
      <IconButton label="缩小时间线" icon={ZoomOut} onClick={viewport.zoomOut}/>
      <IconButton label="放大时间线" icon={ZoomIn} onClick={viewport.zoomIn}/>
      <Button size="sm" variant="secondary" onClick={() => setTool('tempo')}>节拍与循环</Button>
      <Button size="sm" variant="secondary" onClick={() => setTool('files')}>导入与导出</Button>
    </LightingMaterialToolbar>
    <div className="timeline-viewport independent-viewport" ref={viewport.viewportRef} onScroll={viewport.onScroll}>
      <div className="timeline-content independent-content" style={{ width: viewport.contentWidth }}
        onClick={event => { if (event.target === event.currentTarget) playhead.set(viewport.timeAtClientX(event.clientX)); }}>
        <div className="timeline-ruler" onClick={event => playhead.set(viewport.timeAtClientX(event.clientX))}>
          {viewport.ticks.map(tick => <span key={tick.milliseconds} style={{ left: tick.left }}>{tick.label}</span>)}
        </div>
        <WaveformCuePoints entries={entries} lighting={lighting} mode="seek" frameRate="30" height={80} top={32}
          durationMs={duration} pixelsPerSecond={viewport.pixelsPerSecond} scroll={viewport.scroll} view={viewport.view}
          viewportWidth={viewport.viewportWidth} disabled={false}/>
        <LightingLanes {...lighting} pixelsPerSecond={viewport.pixelsPerSecond} scrollLeft={viewport.view.left} viewportWidth={viewport.view.width}
          playhead={playhead} onSeek={playhead.set} timeAtClientX={viewport.timeAtClientX}/>
        <span className="timeline-playhead" style={{ left: ms / 1000 * viewport.pixelsPerSecond }}/>
      </div>
    </div>
    {entry ? <div className="independent-cue">
      <LightingCueComposer key={entry.id} details eventId={entry.id} document={document} playhead={playhead} durationMs={duration}
        ingredients={ingredients} onIngredients={updateIngredients} onChange={change} disabled={entry.track.locked} onNew={() => select({ clipId: null })}>
      {ingredients.length > 0 && <Button size="sm" variant="secondary" onClick={() => audition.audition(entry.id)}>试听这个 Cue</Button>}
      <ConsoleCueReference disabled={entry.track.locked} add={(sequence, cue) => updateIngredients([...ingredients, { name: 'Cue ' + cue, sequence, cue, delayMs: 0, executor: '' }])}/>
      </LightingCueComposer>
    </div> : <p>{entries.length ? '点 Cue 编号可编辑内容，拖动编号可调整时间。' : '点击标尺定位，再点「添加 Cue」或按 M 打点。'}</p>}
    {tool && <LightingTimelineTools tool={tool} programName="独立时间线" document={document} disabled={false}
      onChange={change} notify={notify} onClose={() => setTool(null)}/>}
  </section>;
}

function ConsoleCueReference({ add, disabled }: { add: (sequence: number, cue: string) => void; disabled: boolean }) {
  const [sequence, setSequence] = useState('1'), [cue, setCue] = useState('1');
  return <form className="independent-reference" onSubmit={event => { event.preventDefault(); add(Number(sequence), cue); }}>
    <label>MA2 序列<TextInput width="auto" required type="number" min="1" max="99999" step="1" value={sequence} onChange={e => setSequence(e.target.value)}/></label>
    <label>Cue 编号<TextInput width="auto" required pattern="[0-9]{1,4}(\.[0-9]{1,3})?" value={cue} onChange={e => setCue(e.target.value)}/></label>
    <Button type="submit" size="sm" variant="secondary" disabled={disabled || Number(cue) <= 0}>加入 Cue 内容</Button>
  </form>;
}
