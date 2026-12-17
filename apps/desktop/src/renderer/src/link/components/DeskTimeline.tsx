import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { deskArrange, deskCueTime, deskMusic, deskPoint, songDurationMs } from '@tb/core/link';
import type { DeskTrack, RundownItem } from '@tb/schema';
import { useDeskTrack } from './DeskTrackEditor';
import { currentShowWait, useShowGate } from '../stores/show-state-store';
import { deskSending, useDeskStatusStore } from '../stores/desk-status-store';
import { useDocumentStore } from '../stores/document-store';
import { homePlayButton, pressHomePlayButton } from './play-buttons';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select, TextInput } from '../ui';
import { useSongWaveform } from './ReferenceWaveform';
import type { ProjectPlayer } from './ProjectPlayerControls';
import type { DeskEdit } from './DeskPatch';
import type { DeskMix } from './DeskScenes';
import { importProgramFiles } from './import-program-files';

type TimelineProps = DeskEdit & DeskMix & {
  player: ProjectPlayer; item: RundownItem | null; notify: (message: string, tone?: 'error' | 'info') => void;
  expanded: boolean
};
type ArrangementInput = Pick<TimelineProps, 'item' | 'rig' | 'locked' | 'fail'> & {
  commit: (track: DeskTrack) => boolean;
  waveform: ReturnType<typeof useSongWaveform>['waveform'];
  track: DeskTrack;
  length: number;
  model: string;
  range: [number, number] | null;
};

function useDeskArrangement({ item, commit, rig, locked, fail, waveform, track, length, model, range }: ArrangementInput) {
  const [busy, wait] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const planVersion = useRef(0);
  useEffect(() => {
    if (locked) planVersion.current++;
  }, [locked]);
  const generate = async (action: 'listen' | 'ai') => {
    if (!item || !waveform) return;
    const before = useDocumentStore.getState();
    const version = planVersion.current;
    try {
      wait(true);
      let music = deskMusic(item, track, waveform);
      const check = () => {
        const latest = useDocumentStore.getState();
        if (!mounted.current || latest.project !== before.project || latest.revision !== before.revision)
          throw new Error('节目已切换或修改，原编排已保留');
        if (version !== planVersion.current || currentShowWait('lighting.plan') || deskSending(useDeskStatusStore.getState().last))
          throw new Error('播放或输出状态已变化，原编排已保留。请停播并停止实灯输出后再编排');
      };
      if (music.analysis.some(a => !a.notes)) {
        const notes = await desktop.listenDesk({ model, bpm: music.bpm, analysis: music.analysis });
        check();
        music = { ...music, analysis: music.analysis.map((part, i) => {
          const { feeling, rhythm, texture } = notes[i]!;
          return { ...part, notes: { feeling, rhythm, texture } };
        }) };
      }
      if (action === 'listen') { commit(music); return; }
      const plan = await desktop.planDesk({ model, analysis: music.analysis, scenes: rig.scenes.filter(s => s.slot < 24).map(({ name, slot }) => ({ name, slot })) });
      check();
      const from = range ? deskPoint(track, range[0]).at : 0;
      const to = range ? deskPoint(track, range[1]).at : length;
      commit(deskArrange(rig, music, from, to, plan));
    } catch (error) { fail(error); } finally { wait(false); }
  };
  return { busy, generate };
}

const zero = () => 0;
const noTrack: DeskTrack = { bpm: 120, cues: [], delay: 0 };
export function DeskTimeline({ player, item, rig, live, mix, fail, locked, notify, expanded }: TimelineProps) {
  const editor = useDeskTrack();
  const wave = useSongWaveform(editor?.waveform ?? null);
  const { state } = player;
  const project = useDocumentStore(s => s.project);
  const controller = project?.playbackSource === 'internal' ? player.controller : null;
  const button = homePlayButton(project, state, item, controller !== null);
  const planGate = useShowGate('lighting.plan');
  const mediaGate = useShowGate('media.import');
  const length = item?.referenceAudio ? songDurationMs(item.referenceAudio) : 0;
  const track = editor?.track ?? noTrack;
  const slot = editor?.setSlot;
  useEffect(() => { if (live.base !== null) slot?.(live.base); }, [live.base, slot]);
  const commit = (next: DeskTrack) => editor?.commit(next) ?? false;
  const range = editor?.range ?? null;
  const [model, setModel] = useState('qwen3:8b');
  const { busy, generate } = useDeskArrangement({
    item, commit, rig, locked: locked || planGate.kind === 'wait', fail, waveform: wave.waveform, track, length, model, range
  });
  const file = useRef<HTMLInputElement>(null);
  const now = useSyncExternalStore(editor?.playhead.subscribeFrame ?? player.view.subscribeClock, editor?.playhead.read ?? zero, zero);
  const held = item && state.itemId === item.id && (state.status === 'playing' || state.status === 'paused');
  const wasHeld = useRef(false);
  const resetSong = editor?.resetSong;
  useEffect(() => {
    if (wasHeld.current && !held) resetSong?.();
    wasHeld.current = !!held;
  }, [held, resetSong]);
  const draft = editor?.arrangement.draft;
  const preview = draft?.kind === 'desk' ? draft : null;
  const point = deskPoint(preview?.track ?? track, now);
  const names = useMemo(() => new Map(rig.scenes.map(s => [s.slot, s.name])), [rig.scenes]);
  const name = (n: number) => names.get(n);
  const jump = useCallback((ms: number) => editor?.jump(ms), [editor]);
  // Only the cursor and readout follow the clock. Long songs can have thousands of rows.
  const cueRows = useMemo(() => {
    if (!expanded) return null;
    const moods = new Map(track.analysis?.map(a => [a.start, a.mood]));
    return track.cues.map(c => {
      const at = deskCueTime(track, c);
      return <div className="dmx-row" key={c.at}>
        <Button variant="secondary" size="sm" onClick={() => { editor?.select(c.at); jump(at); }}>{(at / 1000).toFixed(3)} s</Button>
        <strong>{names.get(c.slot)}</strong><span>{c.auto ? '自动' : '手动'} · 渐变 {c.fade} ms</span>
        <span>{at >= length ? '已超出歌曲时长' : moods.get(c.at)}</span>
      </div>;
    });
  }, [expanded, track, jump, names, length, editor]);
  const error = wave.error;
  const disabled = locked || busy || !project?.desk || !wave.waveform || !item || planGate.kind === 'wait';
  const canArrange = !disabled && rig.scenes.some(s => s.slot < 24);
  const last = track.cues.at(-1);
  const outside = last && deskCueTime(track, last) >= length;
  const play = () => pressHomePlayButton(button, state.status, {
    pause: () => void controller?.pause().catch(fail),
    resume: () => void controller?.resume().catch(fail),
    play: id => {
      mix({ ...live, follow: true, base: null, programmer: null });
      void controller?.play(id, editor?.playhead.read() ?? item?.playback?.startMs ?? 0).catch(fail);
    }
  }, fail);
  const stop = () => {
    if (!controller) return;
    if (!held) resetSong?.();
    void controller.stop().catch(fail);
  };
  useLayoutEffect(() => {
    if (!editor) return;
    editor.transport.current = { playing: next => {
      if (next && state.status !== 'playing') play();
      if (!next && state.status === 'playing') void controller?.pause().catch(fail);
    }, stop };
    return () => { editor.transport.current = null; };
  });
  return <div className="dmx-timeline" data-expanded={expanded}>
    <div className="dmx-row">
      {item && <strong className="dmx-song-name" title={item.title}>{item.title}</strong>}
      <input type="file" multiple hidden ref={file} accept=".wav,.mp3,.m4a,.flac" onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; void importProgramFiles(files, 'all', notify); }} />
      <Button size="sm" variant="secondary" disabled={locked || mediaGate.kind === 'wait'} onClick={() => file.current?.click()}>导入音乐</Button>
      <Button size="sm" variant="primary" disabled={!!button.unavailable} title={button.unavailable ?? '跟随节目播放'} onClick={play}>{held ? (state.status === 'playing' ? '暂停' : '继续') : 'GO'}</Button>
      <Button size="sm" variant="secondary" disabled={!controller} onClick={stop}>停止</Button>
      <Button size="sm" variant="secondary" disabled={!controller || !held} onClick={() => void controller?.skip(1).catch(fail)}>下一首</Button>
      <Button size="sm" variant="secondary" aria-pressed={live.follow} onClick={() => mix({ ...live, follow: !live.follow, base: null, programmer: null })}>跟随节目</Button>
      <strong>{(now / 1000).toFixed(2)} / {(length / 1000).toFixed(2)} s</strong>
      {preview ? <span>草稿 · {preview.rig.scenes.find(s => s.slot === point.cue?.slot)?.name ?? '待命'}</span> :
        !!track.cues.length && <span>{point.cue ? name(point.cue.slot) : '待命'} → {point.next ? name(point.next.slot) : '结束'}</span>}
    </div>
    {error && <div role="alert">{error}</div>}
    {outside && <div role="alert">有灯光点超出歌曲时长，请在「节目单」中提前灯光点或减小延迟。</div>}
    {!item && <span>请导入音乐，或从左侧选择节目</span>}
    {project?.playbackSource === 'p1' && <span>P1 跟随时可离线编排，GO 和实灯输出需要联动台播放模式。</span>}
    {item && !length && <span>「{item.title}」还没有音乐，请先添加音频。</span>}
    {!!length && item && project && <>
      {expanded && <><div className="dmx-row"><Select width="auto" aria-label="播完后" disabled={!controller} value={state.endAction} onChange={e => {
        const value = e.target.value;
        if (value === 'next' || value === 'stop' || value === 'pause' || value === 'loop') controller?.setEndAction(value);
      }}><option value="next">顺序连播</option><option value="stop">播完停止</option><option value="pause">播完暂停</option><option value="loop">单曲循环</option></Select>
        <label>本机 Ollama 模型<TextInput value={model} onChange={e => setModel(e.target.value)} /></label>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => void generate('listen')}>AI 分析乐句</Button>
        <Button variant="secondary" size="sm" disabled={!canArrange} loading={busy} onClick={() => void generate('ai')}>AI 编排</Button>
        <span>只发送乐句特征和场景名称 · 拖动波形框选，点击取消选区</span></div>
        {track.analysis?.some(a => a.notes) && <details><summary>乐句分析 · {track.analysis.length} 段</summary>
          {track.analysis.map(a => <div className="dmx-row" key={a.start}>
            <Button size="sm" variant="ghost" onClick={() => jump(a.start)}>{(a.start / 1000).toFixed(2)} s</Button>
            <span>{a.mood}</span><span>{a.notes?.feeling}</span><span>{a.notes?.rhythm}</span><span>{a.notes?.texture}</span>
          </div>)}</details>}
        {cueRows}</>}
    </>}
  </div>;
}
