import { createContext, useContext, useCallback, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { deskEditCommand, editDeskCue, songBeats, songDurationMs } from '@tb/core/link';
import type { DeskTrack, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { deskSending, useDeskStatusStore } from '../stores/desk-status-store';
import { Button, Select, TextInput } from '../ui';
import { useKeyCommands } from '../keys/useKeyCommands';
import type { ReferenceWaveformSource } from './ReferenceWaveform';
import type { EditorPlayhead } from './editor-playhead';
import { ArrangementButton, ArrangementTools, useLightingArrangement } from './LightingArrangement';
import './desk-cue-lane.css';

export type DeskTransport = { playing: (next: boolean) => void; stop: () => void };
// Only the existing song/document reset should move a stopped cursor. Changing the upper panel must leave it alone.
export function useLightingTransport(reset: (startMs: number) => void, start: number) {
  const deskTransport = useRef<DeskTransport | null>(null);
  const latest = useRef(start);
  latest.current = start;
  const resetSong = useCallback(() => reset(latest.current), [reset]);
  return { deskTransport, resetSong };
}

type Input = {
  item: RundownItem; waveform: ReferenceWaveformSource | null; resetSong: () => void; software: boolean; locked: boolean; playhead: EditorPlayhead;
  seek: (ms: number) => void; transport: MutableRefObject<DeskTransport | null>;
  notify: (message: string, tone: 'error') => void; clearLighting: () => void;
};
function useTrackEditor(input: Input) {
  const { item, software, playhead, seek, transport } = input;
  const project = useDocumentStore(s => s.project);
  const rig = project?.desk;
  const sending = useDeskStatusStore(s => deskSending(s.last));
  const length = item.referenceAudio ? songDurationMs(item.referenceAudio) : 0;
  const track = useMemo<DeskTrack>(() => {
    const beats = songBeats(item);
    return item.deskTrack ?? { bpm: beats.state === 'ready' ? beats.bpm ?? 120 : 120, cues: [], delay: 0 };
  }, [item]);
  const [chosen, choose] = useState<number | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [range, mark] = useState<[number, number] | null>(null);
  const [target, aim] = useState(software);
  const [selecting, setSelecting] = useState(false);
  const [previous, remember] = useState({ item: item.id, software, rig: !!rig });
  if (previous.item !== item.id || previous.software !== software || previous.rig !== !!rig) {
    remember({ item: item.id, software, rig: !!rig });
    if (previous.item !== item.id || previous.rig !== !!rig) { choose(null); setSlot(null); mark(null); }
    aim(software); setSelecting(false);
  }
  const selected = track.cues.find(c => c.at === chosen);
  const scenes = rig?.scenes ?? [];
  const cueSlot = selected?.slot ?? scenes.find(s => s.slot === slot)?.slot ?? scenes[0]?.slot;
  const canEdit = !!rig && length > 0 && !input.locked && !sending;
  const fail = (e: unknown) => input.notify(e instanceof Error ? e.message : String(e), 'error');
  const commit = (next: DeskTrack) => {
    try {
      const store = useDocumentStore.getState();
      if (!canEdit || !rig || deskSending(useDeskStatusStore.getState().last)) throw new Error('请先完成配灯，并停止跟随或实灯输出。');
      if (project !== store.project) throw new Error('节目已变化，请重新操作。');
      store.execute(deskEditCommand(rig, { id: item.id, track: next }));
      return true;
    } catch (e) { fail(e); return false; }
  };
  const select = (at: number | null) => { choose(at); mark(null); aim(true); input.clearLighting(); };
  const reset = () => { choose(null); mark(null); setSelecting(false); };
  const add = (ms = playhead.read()) => {
    if (!canEdit || cueSlot === undefined) { fail('请先配灯并记录场景，停止实灯输出后再加 Cue。'); return; }
    const at = Math.max(0, Math.min(length - 1, Math.round(ms)));
    try { if (commit(editDeskCue(track, null, { at, slot: cueSlot, fade: 0, auto: false }))) select(at); } catch (e) { fail(e); }
  };
  const shift = (old: number, at: number) => {
    const cue = track.cues.find(c => c.at === old);
    if (!cue || at < 0 || at >= length) return;
    try { if (commit(editDeskCue(track, old, { ...cue, at }))) select(at); } catch (e) { fail(e); }
  };
  const remove = () => {
    if (canEdit && selected && commit(editDeskCue(track, chosen, null))) choose(null);
  };
  const jump = (ms: number) => {
    if (ms >= length) { fail('延迟后已超出歌曲时长，请提前灯光点或减小延迟'); return; }
    seek(ms);
  };
  return { item, waveform: input.waveform, transport, resetSong: input.resetSong, playhead, track, length, scenes, selected, cueSlot, setSlot, canEdit, commit,
    add, shift, remove, jump, select, reset, range, mark, target, aim, software, selecting, setSelecting, locked: input.locked,
    visible: !!length && (software || !!rig || target || selecting || !!range) };
}
export type DeskEditor = ReturnType<typeof useTrackEditor>;
const TrackContext = createContext<(DeskEditor & { arrangement: ReturnType<typeof useLightingArrangement> }) | null>(null);
export const useDeskTrack = () => useContext(TrackContext);
export function DeskTrackHost({ item, ...input }: Omit<Input, 'item'> & { item: RundownItem | null; children: ReactNode }) {
  return item ? <DeskTrackProvider {...input} item={item} /> : <>{input.children}</>;
}

function DeskTrackProvider({ children, ...input }: Input & { children: ReactNode }) {
  const editor = useTrackEditor(input);
  const arrangement = useLightingArrangement(editor);
  return <TrackContext.Provider value={{ ...editor, arrangement, visible: editor.visible || !!arrangement.draft }}>{children}</TrackContext.Provider>;
}

export function DeskTrackControls() {
  const editor = useDeskTrack();
  useKeyCommands('lighting', editor?.canEdit && !editor.arrangement.active && editor.selected ? { 'edit.delete': editor.remove } : null,
    ({ target }) => !!target?.closest('.desk-cue-lane'));
  if (!editor?.length) return null;
  if (editor.arrangement.active) return <ArrangementTools editor={editor} />;
  const { selected, track, commit, shift, scenes, canEdit, cueSlot, setSlot, aim, target } = editor;
  return <div className="desk-track-tools">
    <label>打点轨道<Select width="auto" aria-label="打点轨道" value={target ? 'desk' : 'ma2'}
      onChange={e => { aim(e.target.value === 'desk'); editor.setSelecting(false); }}>
      <option value="ma2">MA2 灯光</option><option value="desk">软件控台</option>
    </Select></label>
    <ArrangementButton editor={editor} />
    {!target && !editor.range && <Button size="sm" variant="secondary" aria-pressed={editor.selecting}
      onClick={() => editor.setSelecting(!editor.selecting)}>{editor.selecting ? '拖波形选区' : '框选编排'}</Button>}
    {editor.range && <Button size="sm" variant="ghost" onClick={editor.reset}>取消选区</Button>}
    {target && <fieldset disabled={!canEdit}>
      <Select width="auto" aria-label="灯光点场景" value={cueSlot ?? ''} onChange={e => {
        const slot = +e.target.value; setSlot(slot); aim(true);
        if (selected) commit(editDeskCue(track, selected.at, { ...selected, slot }));
      }}>{!scenes.length && <option value="">暂无场景</option>}{scenes.map(s => <option key={s.slot} value={s.slot}>{s.name}</option>)}</Select>
      <Button variant="secondary" size="sm" disabled={cueSlot === undefined} onClick={() => editor.add()}>加 Cue</Button>
      {[-10, 10].map(n => <Button key={n} size="sm" variant="secondary" disabled={!selected} onClick={() => selected && shift(selected.at, selected.at + n)}>{n > 0 ? '+10' : '−10'} ms</Button>)}
      <Button size="sm" variant="ghost" disabled={!selected} onClick={editor.remove}>删除点</Button>
      {selected && <label>渐变 ms<TextInput type="number" value={selected.fade} min={0} max={86400000} onChange={e => { if (e.target.validity.valid) commit(editDeskCue(track, selected.at, { ...selected, fade: +e.target.value })); }} /></label>}
      <label>延迟 ms<TextInput type="number" min={0} max={2000} value={track.delay} onChange={e => { if (e.target.validity.valid) commit({ ...track, delay: +e.target.value }); }} /></label>
    </fieldset>}
  </div>;
}
