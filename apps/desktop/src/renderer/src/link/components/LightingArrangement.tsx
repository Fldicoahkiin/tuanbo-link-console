import { useMemo, useState } from 'react';
import { arrangementSource, deskEditCommand, deskIdle, deskSceneBrightness, planConsoleArrangement, planDeskArrangement,
  playbackFramesPerSecond, renderDesk, type ArrangementSequence, type ConsoleArrangement, type DeskArrangement } from '@tb/core/link';
import type { LightingDocument, LinkProject } from '@tb/schema';
import { Button, Dialog, Select } from '../ui';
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

function StudioPreview({ draft, start, end }: { draft: DeskArrangement; start: number; end: number }) {
  const { rig, track, rows } = draft;
  const [ms, seek] = useState(() => Math.min(end, rows[0]!.at + (rows[0]!.fade ?? 0)));
  const frame = renderDesk(rig, deskIdle, ms, track);
  const active = rig.scenes.find(s => s.slot === frame.slot);
  return <div className="arrange-studio">
    <div className="arrange-stage">
      <DeskStage data={{ lamps: frame.lamps, ms, width: rig.width, depth: rig.depth }} />
      <label>离线预览 · {active?.name ?? '待命'} · {time(ms)}
        <input type="range" aria-label="预览时间" min={start} max={end} value={ms} step={1} onChange={e => seek(+e.target.value)} />
      </label>
    </div>
    <div className="arrange-rows">{rows.map((r, i) =>
      <button type="button" key={r.at} aria-pressed={ms >= r.at && ms < (rows[i + 1]?.at ?? end)}
        onClick={() => seek(Math.min((rows[i + 1]?.at ?? end) - 1, r.at + (r.fade ?? 0)))}>
        <span>{time(r.at)}</span><strong>{(r.slot ?? 0) + 1} · {r.name}</strong>
        <small>{r.reason} · 渐变 {r.fade} ms</small>
      </button>)}</div>
  </div>;
}

type CueChoices = {
  sequence: ArrangementSequence | undefined;
  manual: ReadonlyMap<number, string>;
  change: (at: number, cue: string) => void;
};

function ConsoleRows({ draft, sequence, manual, change }: CueChoices & { draft: ConsoleArrangement }) {
  const [editing, edit] = useState<number>();
  return <div className="arrange-rows">{draft.rows.map(row => <div className="arrange-cue" key={row.at}>
    <span>{time(row.at)}</span><strong>{row.name}</strong>
    {sequence && sequence.cues.length > 1 && <Button size="sm" variant="secondary" aria-expanded={editing === row.at}
      onClick={() => edit(editing === row.at ? undefined : row.at)}>{editing === row.at ? '收起' : '换 Cue'}</Button>}
    <small>{row.reason}{manual.has(row.at) && ' · 手动选择，重排时保留'}</small>
    {editing === row.at && <Select aria-label={time(row.at) + ' 更换 Cue'} value={manual.get(row.at) ?? ''}
      onChange={e => { change(row.at, e.target.value); edit(undefined); }}>
      <option value="">按乐句自动选择</option>
      {sequence?.cues.map(c => <option key={c.number} value={c.number}>{c.number} · {c.name}</option>)}
    </Select>}
  </div>)}</div>;
}

function ArrangementSummary({ draft, request, choices }: { draft: Draft; request: Request; choices: CueChoices }) {
  const { length, range } = request.editor;
  return <>
    <p className="arrange-counts"><strong>生成 {draft.rows.length} 个点</strong>
      <span>替换 {draft.replaced} 个自动点</span><span>保留 {draft.kept} 个已有点</span>
      {draft.kind === 'desk' && <span>新增 {draft.added.length} 个场景</span>}</p>
    {draft.warnings.map(w => <p key={w} role="status">{w}</p>)}
    {draft.kind === 'desk' ? <StudioPreview draft={draft} start={range?.[0] ?? 0} end={range?.[1] ?? length} /> :
      <ConsoleRows draft={draft} {...choices} />}
  </>;
}

function ArrangementDialog({ request, close, blocked }: { request: Request; close: () => void; blocked: string }) {
  const { project, editor, revision } = request;
  const { item, target, range } = editor;
  const stale = useDocumentStore(s => s.project !== project || s.revision !== revision);
  const document = useLightingDocument(item);
  const { waveform, error } = useSongWaveform(editor.waveform);
  const sequences = useMemo(() => target ? [] : materials(project, document), [target, project, document]);
  const [selected, choose] = useState<number>();
  const sequence = sequences.find(s => s.sequence === selected) ?? sequences[0];
  const [mode, setMode] = useState<'stage' | 'saved'>(() =>
    (project.desk?.scenes.filter(s => s.slot < 24 && deskSceneBrightness(s) > 0).length ?? 0) > 1 ? 'saved' : 'stage');
  const [failure, setFailure] = useState('');
  const [manual, setManual] = useState(() => new Map<number, string>());
  const change = (at: number, cue: string) => {
    const next = new Map(manual);
    if (cue) next.set(at, cue); else next.delete(at);
    setFailure('');
    setManual(next);
  };
  const music = useMemo(() => {
    if (!waveform) return { error: error || '正在读取节目波形…' };
    try { return { source: arrangementSource(item, editor.track, waveform) }; }
    catch (cause) { return { error: message(cause) }; }
  }, [item, editor.track, waveform, error]);
  const result = useMemo(() => {
    if (!music.source) return { error: music.error };
    try { return { draft: preview(request, document, music.source, sequence, mode, manual) }; }
    catch (cause) { return { error: message(cause) }; }
  }, [request, document, music, sequence, mode, manual]);
  const reason = stale ? '工程已修改，请关闭后重新编排。' : blocked || result.error;
  const adopt = () => {
    try {
      const store = useDocumentStore.getState(), sync = useMa2SyncStore.getState();
      if (reason || !result.draft) return;
      if (store.project !== project || store.revision !== revision) throw new Error('工程已修改，请重新编排。');
      if (currentShowWait('lighting.plan') || sync.previewPlaying || deskSending(useDeskStatusStore.getState().last))
        throw new Error('请先停止播放和实灯输出。');
      const draft = result.draft;
      if (draft.kind === 'desk') {
        store.execute(deskEditCommand(draft.rig, { id: item.id, track: draft.track }));
      } else {
        if (ma2SyncActive() || sync.songs[item.id]?.state === 'syncing') throw new Error('请先结束 MA2 同步，再采用本地草稿。');
        commitLightingPlacement(item.id, draft.document, '一键编排 MA2 灯光');
      }
      editor.reset();
      close();
    } catch (cause) { setFailure(message(cause)); }
  };
  return <Dialog size="lg" title={target ? '软件控台编排预览' : 'MA2 编排预览'} onClose={close}
    description={item.title + ' · ' + (range ? time(range[0]) + ' – ' + time(range[1]) : '整首歌') + ' · ' + (target ? '只保存到工程，现有场景保留' : '只在本地保存 Cue 引用，不触发控台。需要上台时再手动同步。')}
    actions={<><Button variant="secondary" onClick={close}>取消</Button><Button variant="primary" disabled={!!reason || !result.draft} onClick={adopt}>采用编排</Button></>}>
    <div className="lighting-arrangement">
      {target ? <label>场景来源<Select width="auto" aria-label="场景来源" value={mode} onChange={e => { setFailure(''); setMode(e.target.value === 'stage' ? 'stage' : 'saved'); }}>
        <option value="stage">按灯位生成场景</option><option value="saved">使用已有单场景</option>
      </Select></label> : sequences.length > 0 && <label>控台素材<Select className="arrange-sequence" aria-label="编排序列" value={sequence?.sequence} onChange={e => { setFailure(''); setManual(new Map()); choose(+e.target.value); }}>
        {sequences.map(s => <option key={s.sequence} value={s.sequence}>Sequence {s.sequence} · {s.name} · {s.cues.length} 个 Cue</option>)}
      </Select></label>}
      {result.draft && !stale && <ArrangementSummary key={sequence?.sequence ?? mode} draft={result.draft} request={request} choices={{ sequence, manual, change }} />}
      {!result.draft && manual.size > 0 && <Button variant="secondary" onClick={() => setManual(new Map())}>撤销手动选 Cue</Button>}
      {(reason || failure) && <p role="alert">{reason || failure}</p>}
    </div>
  </Dialog>;
}

export function ArrangementButton({ editor }: { editor: DeskEditor }) {
  const [request, open] = useState<Request | null>(null);
  const gate = useShowGate('lighting.plan');
  const previewing = useMa2SyncStore(s => s.previewPlaying);
  const syncing = useMa2SyncStore(s => s.songs[editor.item.id]?.state === 'syncing');
  const autoSync = useMa2RealtimePreference(s => s.enabled || s.once !== null);
  const sending = useDeskStatusStore(s => deskSending(s.last));
  const locked = gate.kind === 'wait' ? gate.message : editor.locked || previewing || sending ? '请先停播并关闭实灯输出。'
    : editor.target && !editor.canEdit ? '请先完成配灯或采用示例舞台。' : '';
  const blocked = locked || (!editor.target && (syncing || autoSync) ? '请先结束 MA2 同步并关闭实时同步，再采用本地草稿。' : '');
  const show = () => {
    const { project, revision } = useDocumentStore.getState();
    if (project) open({ project, revision, editor, tracking: useCueTrackingPreference.getState().includeTracking });
  };
  return <>
    <Button size="sm" variant="secondary" disabled={!!locked} title={locked || '预览当前轨道的自动编排'} onClick={show}>{editor.range ? '重排选区' : '一键编排'}</Button>
    {request && request.editor.item.id === editor.item.id && request.editor.target === editor.target &&
      <ArrangementDialog request={request} blocked={blocked} close={() => open(null)} />}
  </>;
}
