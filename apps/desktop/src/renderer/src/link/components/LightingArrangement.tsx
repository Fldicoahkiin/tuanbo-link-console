import { useMemo, useState } from 'react';
import { arrangementSource, deskCueTime, deskIdle, renderDesk, deskEditCommand, deskSceneBrightness, planConsoleArrangement, planDeskArrangement,
  playbackFramesPerSecond, timelineSegmentAt, type ArrangementSequence, type ConsoleArrangement, type DeskArrangement } from '@tb/core/link';
import type { LightingDocument, LinkProject } from '@tb/schema';
import { Button, Select } from '../ui';
import { useDocumentStore } from '../stores/document-store';
import { deskSending, useDeskStatusStore } from '../stores/desk-status-store';
import { currentShowWait, useShowGate } from '../stores/show-state-store';
import { useMa2SyncStore } from '../stores/ma2-sync-store';
import { ma2SyncActive, useCueTrackingPreference, useMa2RealtimePreference } from '../runtime/ma2-realtime-preference';
import { currentMa2MaterialLibrary, ma2ConsoleCueName, ma2ConsoleSequenceName, ma2SequenceLibrary } from '../view-models/ma2-sequence-library';
import { commitLightingPlacement } from './useLightingEffectStamp';
import { useLightingDocument } from './useCueWorkspaceSetup';
import { useSongWaveform } from './ReferenceWaveform';
import { DeskStage } from './DeskStage';
import { cueEventEntries } from './cue-event-view';
import { usePlayheadValue, usePlayheadMs, type EditorPlayhead } from './editor-playhead';
import type { DeskEditor } from './DeskTrackEditor';
import './lighting-arrangement.css';

type Request = {
  project: LinkProject; revision: number; editor: DeskEditor; tracking: boolean | undefined;
};
type Draft = DeskArrangement | ConsoleArrangement;
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const time = (ms: number) => (ms / 1000).toFixed(3) + ' s';

function materials(project: LinkProject, document: LightingDocument): ArrangementSequence[] {
  const pool = currentMa2MaterialLibrary(project);
  if (!pool || pool.sourceUnverified) return [];
  return ma2SequenceLibrary(project, document).filter(s => s.complete && s.cues.length).map(s => ({
    sequence: s.sequence, name: ma2ConsoleSequenceName(s),
    cues: s.cues.map(c => ({ number: c.number, name: ma2ConsoleCueName(c) }))
  }));
}

function preview(request: Request, document: LightingDocument, source: ReturnType<typeof arrangementSource>,
  sequence: ArrangementSequence | undefined, mode: 'stage' | 'saved', manual: ReadonlyMap<number, string>) {
  const { editor, project, tracking } = request;
  const { length, range, target } = editor;
  const frameMs = 1000 / playbackFramesPerSecond(project.timebase.frameRate);
  const window = { start: range?.[0] ?? 0, end: range?.[1] ?? length, duration: length, frameMs };
  if (!target) {
    if (!sequence) throw new Error('请先在灯光工作台读取当前 Show 的控台素材，再选择含 Cue 的序列。');
    return planConsoleArrangement(document, source, window, sequence, tracking, manual);
  }
  if (!project.desk) throw new Error('请先配灯或采用示例舞台。');
  return planDeskArrangement(project.desk, source, window, mode);
}

export function useLightingArrangement(editor: DeskEditor) {
  const [request, open] = useState<Request | null>(null);
  const [selected, choose] = useState<number>();
  const [mode, setMode] = useState<'stage' | 'saved'>('stage');
  const [manual, setManual] = useState(() => new Map<number, string>());
  const [failure, setFailure] = useState('');
  const { item, target } = editor;
  const project = request?.project;
  if (request && (request.editor.item.id !== item.id || request.editor.software !== editor.software || request.editor.target !== target))
    open(null);
  const stale = useDocumentStore(s => !!request && (s.project !== project || s.revision !== request.revision));
  const gate = useShowGate('lighting.plan');
  const previewing = useMa2SyncStore(s => s.previewPlaying);
  const syncing = useMa2SyncStore(s => s.songs[item.id]?.state === 'syncing');
  const autoSync = useMa2RealtimePreference(s => s.enabled || s.once !== null);
  const sending = useDeskStatusStore(s => deskSending(s.last));
  const locked = gate.kind === 'wait' ? gate.message : editor.locked || previewing || sending ? '请先停播并关闭实灯输出。'
    : target && !editor.canEdit ? '请先完成配灯或采用示例舞台。' : '';
  const blocked = locked || (!target && (syncing || autoSync) ? '请先结束 MA2 同步并关闭实时同步，再采用本地草稿。' : '');
  const document = useLightingDocument(request?.editor.item ?? null);
  const { waveform, error } = useSongWaveform(request?.editor.waveform ?? null);
  const sequences = useMemo(() => target || !project ? [] : materials(project, document), [target, project, document]);
  const sequence = sequences.find(s => s.sequence === selected) ?? sequences[0];
  const music = useMemo(() => {
    if (!request || stale) return null;
    if (!waveform) return { error: error || '正在读取节目波形…' };
    try { return { source: arrangementSource(request.editor.item, request.editor.track, waveform) }; }
    catch (cause) { return { error: message(cause) }; }
  }, [request, stale, waveform, error]);
  const result = useMemo(() => {
    if (!request || !music?.source) return { error: music?.error };
    try { return { draft: preview(request, document, music.source, sequence, mode, manual) }; }
    catch (cause) { return { error: message(cause) }; }
  }, [request, document, music, sequence, mode, manual]);
  const reason = stale ? '工程已修改，请取消后重新编排。' : blocked || result.error;
  const draft = locked || stale ? undefined : result.draft;
  // A protected manual point ends the preceding preview, just like an adopted Cue would.
  const end = request?.editor.range?.[1] ?? editor.length;
  const bounds = useMemo(() => {
    if (!draft) return null;
    const times = draft.kind === 'desk' ? draft.track.cues.map(c => deskCueTime(draft.track, c)) :
      cueEventEntries(draft.document).map(entry => entry.ms);
    const starts = draft.rows.map(row => row.at);
    const stops = starts.map(at => Math.min(end, times[timelineSegmentAt(times, at)] ?? end));
    return { starts, stops };
  }, [draft, end]);
  const current = usePlayheadValue(editor.playhead, ms => {
    if (!bounds) return -1;
    const index = timelineSegmentAt(bounds.starts, ms) - 1;
    return index >= 0 && ms < bounds.stops[index]! ? index : -1;
  });
  const show = () => {
    const { project, revision } = useDocumentStore.getState();
    if (locked || !project) return;
    setFailure('');
    setManual(new Map());
    choose(undefined);
    setMode((project.desk?.scenes.filter(s => s.slot < 24 && deskSceneBrightness(s) > 0).length ?? 0) > 1 ? 'saved' : 'stage');
    open({ project, revision, editor, tracking: useCueTrackingPreference.getState().includeTracking });
  };
  const adopt = () => {
    try {
      if (!request || !draft || reason) return;
      const store = useDocumentStore.getState(), sync = useMa2SyncStore.getState();
      if (store.project !== project || store.revision !== request.revision) throw new Error('工程已修改，请重新编排。');
      if (currentShowWait('lighting.plan') || sync.previewPlaying || deskSending(useDeskStatusStore.getState().last))
        throw new Error('请先停止播放和实灯输出。');
      if (draft.kind === 'desk') {
        store.execute(deskEditCommand(draft.rig, { id: item.id, track: draft.track }));
      } else {
        if (ma2SyncActive() || sync.songs[item.id]?.state === 'syncing') throw new Error('请先结束 MA2 同步，再采用本地草稿。');
        commitLightingPlacement(item.id, draft.document, '一键编排 MA2 灯光');
      }
      editor.reset();
      open(null);
    } catch (cause) { setFailure(message(cause)); }
  };
  const change = (at: number, cue: string) => {
    const next = new Map(manual);
    if (cue) next.set(at, cue); else next.delete(at);
    setFailure('');
    setManual(next);
  };
  const focus = (index: number) => {
    const row = draft?.rows[index];
    if (!row || !bounds || locked) return;
    editor.jump(Math.min(bounds.stops[index]! - 1, row.at + (row.fade ?? 0)));
  };
  return { current, stops: bounds?.stops, active: !!request, range: request?.editor.range, locked, show, draft, reason, failure, focus, adopt, cancel: () => open(null),
    sequence, sequences, mode, manual, change,
    selectMode: (value: string) => { setFailure(''); setMode(value === 'stage' ? 'stage' : 'saved'); },
    selectSequence: (value: number) => { setFailure(''); setManual(new Map()); choose(value); }
  };
}

type Planning = ReturnType<typeof useLightingArrangement>;
type Editor = DeskEditor & { arrangement: Planning };

export function DraftStage({ draft, playhead }: { draft: DeskArrangement; playhead: EditorPlayhead }) {
  const ms = usePlayheadMs(playhead);
  const { rig, track } = draft;
  const { lamps } = renderDesk(rig, deskIdle, ms, track);
  return <div className="arrange-stage" aria-label="草稿灯光" role="region">
    <DeskStage data={{ lamps, ms, width: rig.width, depth: rig.depth }} />
  </div>;
}

export function ArrangementButton({ editor }: { editor: Editor }) {
  const { locked, show } = editor.arrangement;
  return <Button size="sm" variant="secondary" disabled={!!locked} title={locked || '预览当前轨道的自动编排'} onClick={show}>{editor.range ? '重排选区' : '一键编排'}</Button>;
}

function DraftPoint({ editor, draft }: { editor: Editor; draft: Draft }) {
  const { sequence, manual, change, focus, current: index } = editor.arrangement;
  const row = draft.rows[index];
  const picked = row && manual.get(row.at);
  return <>
    <Select className="arrange-point" aria-label="预览编排点" title={row?.reason ?? '在时间线上定位草稿点'} value={index}
      onChange={e => focus(+e.target.value)}>
      {!row && <option value={-1} disabled>选择草稿点</option>}
      {draft.rows.map((r, i) => <option key={r.at} value={i}>{time(r.at)} · {r.name}</option>)}
    </Select>
    {sequence && sequence.cues.length > 1 && <Select className="arrange-replace" aria-label="换 Cue" title={picked ? '手动选择，重排时保留' : '为当前点更换 Cue'}
      disabled={!row} value={picked ?? ''} onChange={e => { if (row) change(row.at, e.target.value); }}>
      <option value="">{picked ? '恢复自动选择' : '换 Cue'}</option>
      {sequence.cues.map(c => <option key={c.number} value={c.number}>{c.number} · {c.name}</option>)}
    </Select>}
  </>;
}

export function ArrangementTools({ editor }: { editor: Editor }) {
  const { draft, range, reason, failure, mode, selectMode, sequences, sequence, selectSequence, adopt, cancel } = editor.arrangement;
  const summary = draft && '生成 ' + draft.rows.length + ' 个点，替换 ' + draft.replaced + ' 个自动点，保留 ' + draft.kept + ' 个已有点' +
    (draft.kind === 'desk' ? '，新增 ' + draft.added.length + ' 个场景' : '。只保存本地草稿，不触发控台。');
  const warning = reason || failure || draft?.warnings.join(' ');
  return <div className="lighting-arrangement" role="group" aria-label="编排草稿">
    <div className="arrange-tools">
      <strong title={range ? time(range[0]) + ' – ' + time(range[1]) : '整首歌'}>{editor.target ? '场景' : 'MA2'}{range ? '选区' : ''}草稿</strong>
      {editor.target ? <Select width="auto" aria-label="场景来源" value={mode} onChange={e => selectMode(e.target.value)}>
        <option value="stage">按灯位生成场景</option><option value="saved">使用已有单场景</option>
      </Select> : sequences.length > 0 && <Select className="arrange-sequence" aria-label="编排序列" value={sequence?.sequence} onChange={e => selectSequence(+e.target.value)}>
        {sequences.map(s => <option key={s.sequence} value={s.sequence}>Sequence {s.sequence} · {s.name} · {s.cues.length} 个 Cue</option>)}
      </Select>}
      {draft && <DraftPoint editor={editor} draft={draft} />}
      {draft && <span className="arrange-counts" title={summary} aria-label={summary}>{draft.rows.length} 点 · {draft.kind === 'desk' ? '新增 ' + draft.added.length + ' 个场景' : '仅本地'} · 替换 {draft.replaced} · 保留 {draft.kept}</span>}
      <Button size="sm" variant="secondary" onClick={cancel}>取消</Button>
      <Button size="sm" variant="primary" disabled={!!reason || !draft} onClick={adopt}>采用编排</Button>
    </div>
    {warning && <span role={reason || failure ? 'alert' : 'status'}>{warning}</span>}
  </div>;
}
