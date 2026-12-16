import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { deskArrange, deskCueTime, deskMusic, deskPoint, editDeskCue, songDurationMs } from '@tb/core/link';
import type { DeskTrack, RundownItem } from '@tb/schema';
import { useDragSession } from './useDragSession';
import { useKeyCommands } from '../keys/useKeyCommands';
import { currentShowWait, useShowGate } from '../stores/show-state-store';
import { deskSending, useDeskStatusStore } from '../stores/desk-status-store';
import { useDocumentStore } from '../stores/document-store';
import { homePlayButton, pressHomePlayButton } from './play-buttons';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select, TextInput } from '../ui';
import { useTimelineMusic } from './ReferenceTimeline';
import { useReferenceAudioUrl } from './useCueWorkspaceSetup';
import { useSongWaveform, useSongWaveformSource, WaveformCanvas } from './ReferenceWaveform';
import type { ProjectPlayer } from './ProjectPlayerControls';
import type { DeskEdit } from './DeskPatch';
import type { DeskMix } from './DeskScenes';
import { importProgramFiles } from './import-program-files';

type TimelineProps = DeskEdit & DeskMix & {
  player: ProjectPlayer; item: RundownItem | null; notify: (message: string, tone?: 'error' | 'info') => void;
  position: number; seek: (at: number) => void; commit: (track: DeskTrack) => boolean; expanded: boolean
};
type ArrangementInput = Pick<TimelineProps, 'item' | 'commit' | 'rig' | 'locked' | 'fail'> & {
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
  const generate = async (action: 'local' | 'listen' | 'ai') => {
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
      if (action !== 'local' && music.analysis.some(a => !a.notes)) {
        const notes = await desktop.listenDesk({ model, bpm: music.bpm, analysis: music.analysis });
        check();
        music = { ...music, analysis: music.analysis.map((part, i) => {
          const { feeling, rhythm, texture } = notes[i]!;
          return { ...part, notes: { feeling, rhythm, texture } };
        }) };
      }
      if (action === 'listen') { commit(music); return; }
      const plan = action === 'ai' ? await desktop.planDesk({ model, analysis: music.analysis, scenes: rig.scenes.filter(s => s.slot < 24).map(({ name, slot }) => ({ name, slot })) }) : undefined;
      check();
      const from = range ? deskPoint(track, range[0]).at : 0;
      const to = range ? deskPoint(track, range[1]).at : length;
      commit(deskArrange(rig, music, from, to, plan));
    } catch (error) { fail(error); } finally { wait(false); }
  };
  return { busy, generate };
}

export function DeskTimeline({ player, item, position, seek, commit, rig, live, mix, fail, locked, notify, expanded }: TimelineProps) {
  const path = useDocumentStore(s => s.path);
  const url = useReferenceAudioUrl({ item, projectPath: path, notify });
  const wave = useSongWaveform(useSongWaveformSource(item?.referenceAudio, path, url));
  const { state } = player;
  const project = useDocumentStore(s => s.project);
  const controller = project?.playbackSource === 'internal' ? player.controller : null;
  const button = homePlayButton(project, state, item, controller !== null);
  const planGate = useShowGate('lighting.plan');
  const mediaGate = useShowGate('media.import');
  const { musicSource: source, analysis, beatSegments: beats } = useTimelineMusic({
    musicItem: item ?? undefined, projectPath: path, playing: planGate.kind === 'wait', onHint: notify
  }, item?.id);
  const length = item?.referenceAudio ? songDurationMs(item.referenceAudio) : 0;
  const track = useMemo<DeskTrack>(() => item?.deskTrack ?? { bpm: beats.data?.bpm ?? 120, cues: [], delay: 0 },
    [item?.deskTrack, beats.data?.bpm]);
  const [slot, setSlot] = useState(0), [chosen, choose] = useState<number | null>(null);
  const [range, mark] = useState<[number, number] | null>(null);
  const [model, setModel] = useState('qwen3:8b');
  const { busy, generate } = useDeskArrangement({
    item, commit, rig, locked: locked || planGate.kind === 'wait', fail, waveform: wave.waveform, track, length, model, range
  });
  const file = useRef<HTMLInputElement>(null);
  const { drag, current, begin, update: move, end, lostCapture } = useDragSession<{ from: number; to: number; cue: number | null; x: number }>();
  const clock = useSyncExternalStore(player.view.subscribeClock, player.view.readClock);
  const held = item && state.itemId === item.id && (state.status === 'playing' || state.status === 'paused');
  const now = held ? clock.positionMs : position;
  const point = deskPoint(track, now);
  const selected = track.cues.find(c => c.at === chosen);
  const names = useMemo(() => new Map(rig.scenes.map(s => [s.slot, s.name])), [rig.scenes]);
  const name = (n: number) => names.get(n);
  const cueSlot = selected?.slot ?? (name(slot) ? slot : rig.scenes[0]?.slot);
  const shift = (old: number, at: number) => {
    const cue = track.cues.find(c => c.at === old);
    if (!cue || at < 0 || at >= length) return;
    try { if (commit(editDeskCue(track, old, { ...cue, at }))) choose(at); } catch (e) { fail(e); }
  };
  const percent = useCallback((ms: number) => 100 * ms / Math.max(1, length) + '%', [length]);
  const cursor = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(); return Math.max(0, Math.min(length - 1, Math.round((e.clientX - rect.left) * length / rect.width)));
  };
  const jump = useCallback((ms: number) => {
    if (ms >= length) { fail('延迟后已超出歌曲时长，请提前灯光点或减小延迟'); return; }
    if (held && controller) void controller.seek(ms).catch(fail);
    else seek(ms);
  }, [length, held, controller, seek, fail]);
  // Only the cursor and readout follow the clock. Long songs can have thousands of rows.
  const markers = useMemo(() => track.cues.map(c => {
    const at = deskCueTime(track, c);
    return <b key={c.at} data-at={c.at} data-chosen={c.at === chosen} title={(at / 1000).toFixed(3) + ' · ' + names.get(c.slot)}
      style={{ left: percent(Math.min(length, at)) }}>{c.slot + 1}</b>;
  }), [track, chosen, names, length, percent]);
  const cueRows = useMemo(() => {
    if (!expanded) return null;
    const moods = new Map(track.analysis?.map(a => [a.start, a.mood]));
    return track.cues.map(c => {
      const at = deskCueTime(track, c);
      return <div className="dmx-row" key={c.at}>
        <Button variant="secondary" size="sm" onClick={() => { choose(c.at); jump(at); }}>{(at / 1000).toFixed(3)} s</Button>
        <strong>{names.get(c.slot)}</strong><span>{c.auto ? '自动' : '手动'} · 渐变 {c.fade} ms</span>
        <span>{at >= length ? '已超出歌曲时长' : moods.get(c.at)}</span>
      </div>;
    });
  }, [expanded, track, jump, names, length]);
  const error = wave.error || beats.error || analysis.error || beats.stale;
  const disabled = locked || busy || !wave.waveform || !item || planGate.kind === 'wait';
  const play = () => pressHomePlayButton(button, state.status, {
    pause: () => void controller?.pause().catch(fail),
    resume: () => void controller?.resume().catch(fail),
    play: id => {
      mix({ ...live, follow: true, base: null, programmer: null });
      void controller?.play(id, position).catch(fail);
    }
  }, fail);
  const resetPosition = () => seek(item?.playback?.startMs ?? 0);
  useKeyCommands('home', {
    'transport.playPause': play,
    'transport.stop': press => { resetPosition(); press.global(); }
  });
  return <div className="dmx-timeline" data-expanded={expanded}>
    <div className="dmx-row">
      <input type="file" multiple hidden ref={file} accept=".wav,.mp3,.m4a,.flac" onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; void importProgramFiles(files, 'all', notify); }} />
      <Button size="sm" variant="secondary" disabled={locked || mediaGate.kind === 'wait'} onClick={() => file.current?.click()}>导入音乐</Button>
      <Button size="sm" variant="primary" disabled={!!button.unavailable} title={button.unavailable ?? '跟随节目播放'} onClick={play}>{held ? (state.status === 'playing' ? '暂停' : '继续') : 'GO'}</Button>
      <Button size="sm" variant="secondary" disabled={!controller} onClick={() => { resetPosition(); void controller?.stop().catch(fail); }}>停止</Button>
      <Button size="sm" variant="secondary" disabled={!controller || !held} onClick={() => void controller?.skip(1).catch(fail)}>下一首</Button>
      <Button size="sm" variant="secondary" aria-pressed={live.follow} onClick={() => mix({ ...live, follow: !live.follow, base: null, programmer: null })}>跟随节目</Button>
      {held && <strong>{item.title}</strong>}
      <strong>{(now / 1000).toFixed(2)} / {(length / 1000).toFixed(2)} s</strong>
      <span>{point.cue ? name(point.cue.slot) : '待命'} → {point.next ? name(point.next.slot) : '结束'}</span>
      {item && <Button size="sm" variant="secondary" disabled={locked || beats.busy || beats.blocked || !source} onClick={beats.simple.offer === 'ready' ? beats.simple.run : beats.start}>{beats.busy ? '识别中' : beats.simple.offer === 'ready' ? '简易检测' : beats.data?.bpm ? Math.round(beats.data.bpm) + ' BPM' : '识别节拍'}</Button>}
      <Button variant="secondary" size="sm" disabled={disabled} onClick={() => void generate('local')}>{range ? '重排选区' : '一键编排'}</Button>
    </div>
    {error && <div role="alert">{error}</div>}
    {!item && <span>请导入音乐，或从左侧选择节目</span>}
    {project?.playbackSource === 'p1' && <span>P1 跟随时可离线编排，GO 和实灯输出需要联动台播放模式。</span>}
    {!!length && <>
      <div className="dmx-wave" title="点击定位，拖动框选，拖动灯光点调整时间" onPointerDown={e => {
        const n = (e.target as HTMLElement).dataset.at;
        const cue = n === undefined ? undefined : track.cues.find(c => c.at === Number(n));
        const at = cue ? deskCueTime(track, cue) : cursor(e);
        begin(e, { from: at, to: at, cue: cue?.at ?? null, x: e.clientX }); choose(cue?.at ?? null);
      }} onPointerMove={e => {
        const value = current();
        if (value) move({ ...value, to: Math.abs(e.clientX - value.x) < 3 ? value.from : cursor(e) });
      }} onLostPointerCapture={lostCapture} onPointerCancel={end}
        onPointerUp={() => {
          const drag = current(); if (!drag) return; end();
          if (drag.cue !== null) {
            if (drag.from === drag.to) jump(drag.from);
            else if (!locked) shift(drag.cue, Math.max(0, drag.to - track.delay));
          }
          else if (drag.to === drag.from) { mark(null); jump(drag.from); } else mark([Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)]);
        }}>
        {wave.waveform && <WaveformCanvas waveform={wave.waveform} display="waveform" startSample={0} endSample={wave.waveform.sampleCount} fill={.8} normalize />}
        {beats.data?.beats.filter(b => b.strong).slice(0, 1800).map(b => <i key={b.id} style={{ left: percent(b.atMs) }} />)}
        {beats.data?.segments.map(s => <span key={s.id} style={{ left: percent(s.startMs), width: percent(s.endMs - s.startMs) }}>{s.name}</span>)}
        {range && <div className="dmx-region" style={{ left: percent(range[0]), width: percent(range[1] - range[0]) }} />}
        {markers}
        <i className="dmx-now" style={{ left: percent(drag?.to ?? now) }} />
      </div>
      <fieldset disabled={locked} className="dmx-row">
        <Select width="auto" aria-label="灯光点场景" value={cueSlot ?? ''} onChange={e => {
          const slot = +e.target.value; setSlot(slot); if (selected) commit(editDeskCue(track, selected.at, { ...selected, slot }));
        }}>{rig.scenes.map(s => <option key={s.slot} value={s.slot}>{s.name}</option>)}</Select>
        <Button variant="secondary" size="sm" disabled={cueSlot === undefined} onClick={() => {
          if (cueSlot === undefined) return;
          const at = Math.min(length - 1, Math.round(now));
          try { if (commit(editDeskCue(track, null, { at, slot: cueSlot, fade: 0, auto: false }))) choose(at); } catch (e) { fail(e); }
        }}>加 Cue</Button>
        {[-10, 10].map(n => <Button key={n} size="sm" variant="secondary" disabled={!selected} onClick={() => selected && shift(selected.at, selected.at + n)}>{n > 0 ? '+10' : '−10'} ms</Button>)}
        <Button size="sm" variant="ghost" disabled={!selected} onClick={() => { if (commit(editDeskCue(track, chosen, null))) choose(null); }}>删除点</Button>
        {selected && <label>渐变 ms<TextInput type="number" value={selected.fade} min={0} max={86400000} onChange={e => { if (e.target.validity.valid) commit(editDeskCue(track, selected.at, { ...selected, fade: +e.target.value })); }} /></label>}
        <label>延迟 ms<TextInput type="number" min={0} max={2000} value={track.delay} onChange={e => { if (e.target.validity.valid) commit({ ...track, delay: +e.target.value }); }} /></label>
      </fieldset>
      {expanded && <><div className="dmx-row"><Select width="auto" aria-label="播完后" disabled={!controller} value={state.endAction} onChange={e => {
        const value = e.target.value;
        if (value === 'next' || value === 'stop' || value === 'pause' || value === 'loop') controller?.setEndAction(value);
      }}><option value="next">顺序连播</option><option value="stop">播完停止</option><option value="pause">播完暂停</option><option value="loop">单曲循环</option></Select>
        <label>本机 Ollama 模型<TextInput value={model} onChange={e => setModel(e.target.value)} /></label>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => void generate('listen')}>AI 分析乐句</Button>
        <Button variant="secondary" size="sm" disabled={disabled || !rig.scenes.some(s => s.slot < 24)} loading={busy} onClick={() => void generate('ai')}>AI 编排</Button>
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
