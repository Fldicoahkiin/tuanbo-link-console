import { previewSurface } from './pixel-preview-surface';
import { MadrixSetupImport } from './MadrixSetupImport';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { PixelArrangementEditor } from './PixelArrangementEditor';
import { PixelAutomationFields } from './PixelAutomationFields';
import { PixelStageEditor } from './PixelStageEditor';
import { PixelMixScenes } from './PixelMixScenes';
import { Plus, SlidersHorizontal, Settings2 } from 'lucide-react';
import { PixelSoundInput, pixelMusicFrame, usesPixelMusic, emptyPixelTrack, resolvePixelStage, songBeats } from '@tb/core/link';
import { pixelPaintSchema, type NativePlayerStatus, type PixelCue, type PixelMaterial, type PixelStage, type RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { DeskMatrix, PixelSceneDeck, usePixelSceneDeck, type DeskScene } from './PixelSceneDeck';
import { pixelEffects } from '../view-models/pixel-materials';
import { ownKeys } from '../keys/key-owner';
import { Button, Select } from '../ui';
import { usePixelWallAudition } from './usePixelWallAudition';
import type { PixelTrackActions } from './pixel-timeline-actions';
import './pixel-mix-desk.css';

const rangeKeys = ownKeys('ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown');
function useDeskCrossfade(visible: boolean) {
  const [mix, setMix] = useState(50);
  const timer = useRef<ReturnType<typeof setInterval>>();
  const stop = () => clearInterval(timer.current);
  useEffect(() => stop, [visible]);
  const cut = (percent: number) => { stop(); setMix(percent); };
  const fade = (to: number, duration: number) => {
    stop();
    const from = mix, started = performance.now();
    timer.current = setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / duration);
      setMix(Math.round(from + (to - from) * progress));
      if (progress === 1) stop();
    }, 50);
  };
  return { mix, cut, fade };
}

type Props = { sidebar?: HTMLElement | null; visible?: boolean; item?: RundownItem | null; actions?: PixelTrackActions | null; position?: () => number;
  edit: (material: PixelMaterial) => void; settings: () => void; openProject?: () => void };
export function PixelMixDesk({ sidebar, visible = true, item, actions, position, edit, settings, openProject }: Props) {
  const beats = useMemo(() => item && songBeats(item), [item]);
  const bpm = beats?.state === 'ready' ? beats.bpm : null;
  const stage = useDocumentStore(state => state.project?.pixelStage);
  const track = useMemo(() => resolvePixelStage(item?.pixelTrack ?? (stage ? { ...emptyPixelTrack, useStage: true } : emptyPixelTrack), stage), [item?.pixelTrack, stage]);
  const leftDeck = usePixelSceneDeck('A'), rightDeck = usePixelSceneDeck('B');
  const [copiedScene, copyScene] = useState<DeskScene | null>(null);
  const a = leftDeck.scene, b = rightDeck.scene;
  const [automation, setAutomation] = useState<Pick<PixelMaterial, 'script' | 'macro' | 'sound'>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [arrangement, setArrangement] = useState<{ at: number; cue?: PixelCue | undefined } | null>(null);
  const [importedPatch, setImportedPatch] = useState<PixelStage>();
  const [patchOpen, setPatchOpen] = useState(false);
  const { mix, cut, fade } = useDeskCrossfade(visible);
  const [fadeMs, setFadeMs] = useState(1000);
  const [master, setMaster] = useState(100), [duration, setDuration] = useState(4000);
  const [blackout, setBlackout] = useState(false);
  const [sceneName, setSceneName] = useState('');
  const [error, setError] = useState('');
  const lowPower = useDisplayPreferences(state => state.lowPower);
  const wall = usePixelWallAudition(item?.id ?? '', visible && !!item && !!actions && !actions.pixelLocked);
  const left = useRef<HTMLCanvasElement>(null), center = useRef<HTMLCanvasElement>(null), right = useRef<HTMLCanvasElement>(null);
  const start = useRef(performance.now());
  const deskTime = () => Math.round(performance.now() - start.current);
  const mixed = useMemo<PixelMaterial>(() => ({ ...pixelPaintSchema.strip().parse(a), ...automation, name: sceneName || ((a.sceneName || pixelEffects[a.effect]) + ' × ' + (b.sceneName || pixelEffects[b.effect])).slice(0, 100), durationMs: duration,
    brightness: blackout ? 0 : master / 100, layers: [...(a.script ? [{ ...pixelPaintSchema.strip().parse(a), label: 'A 路场景宏', opacity: 1, blend: 'normal' as const, mixLayers: a.layers, postScript: a.script }] : a.layers ?? []), { ...pixelPaintSchema.strip().parse(b), label: 'B 路灯效', postScript: b.script, blend: 'normal', opacity: mix / 100,
      ...(b.layers?.length ? { mixLayers: b.layers } : {}) }] }), [a, b, duration, master, blackout, mix, sceneName, automation]);
  const { active, draw } = wall;
  const soundInput = useRef(new PixelSoundInput());
  const decksReady = leftDeck.ready && rightDeck.ready;
  const native = useRef<NativePlayerStatus | null>(null);
  const needsMusic = usesPixelMusic(mixed) || !!mixed.sound;
  useEffect(() => {
    native.current = null;
    if (visible && needsMusic) return linkDesktopViewModel.onNativePlaybackStatus(status => { native.current = status.itemId === item?.id ? status : null; });
  }, [item?.id, visible, needsMusic]);
  const { width, height } = track;
  const screens = useRef<ReturnType<typeof previewSurface>[]>([]);
  useEffect(() => {
    if (!visible || !decksReady) return;
    try {
      for (const ref of [left, center, right]) {
        const canvas = ref.current;
        if (!canvas) throw new Error('无法打开灯箱预览画布');
        canvas.width = width; canvas.height = height;
        screens.current.push(previewSurface(canvas, setError));
      }
    } catch (reason) { setError(String(reason)); }
    return () => { screens.current.forEach(screen => screen.close()); screens.current = []; };
  }, [visible, decksReady, width, height]);
  useEffect(() => {
    if (!visible || !decksReady) return;
    const cue: PixelCue = { ...mixed, id: 'mix', startMs: 0 };
    const cues: PixelCue[] = [{ ...a, name: 'A', durationMs: duration, id: 'a', startMs: 0 }, cue,
      { ...b, name: 'B', durationMs: duration, id: 'b', startMs: 0 }];
    const paint = () => {
      const ms = Math.round(performance.now() - start.current);
      const player = native.current;
      const level = mixed.sound ? soundInput.current.read(player, item?.id ?? '', mixed.sound.band) : 0;
      const music = player?.status === 'playing' && needsMusic ? pixelMusicFrame(player.analysis, player.sampleRate) : undefined;
      if (!document.hidden) screens.current.forEach((screen, index) => {
        const source = cues[index]!;
        screen.draw({ cue:source, source, ms, width, height, level, music, depth:track.depth ?? 1,
          slice:0, volume:false, points:undefined, groups:track.groups });
      });
      if (active) draw(track, cue, ms, level, music);
    };
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      clearInterval(timer); paint();
      if (active || (!document.hidden && !lowPower && !motion.matches && (a.effect !== 'solid' || b.effect !== 'solid' || a.layers?.length || b.layers?.length || mixed.macro || needsMusic)))
        timer = setInterval(paint, active ? 50 : 100);
    };
    refresh(); document.addEventListener('visibilitychange', refresh); motion.addEventListener('change', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); motion.removeEventListener('change', refresh); };
  }, [visible, decksReady, item?.id, track, width, height, a, b, mixed, duration, active, draw, lowPower, needsMusic]);
  function place() {
    if (!actions || !position) return;
    try { actions.placePixelSequence([{ offset:0, material:mixed }], position()); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  if (!visible) return null;
  const scenes = <PixelMixScenes material={mixed} onSave={setSceneName} recall={value => {
    const layer = value.layers?.at(-1);
    if (!layer) throw new Error('这个场景缺少 B 路灯效');
    const leftGroup = value.layers?.length === 2 && value.layers[0]?.label === 'A 路场景宏' ? value.layers[0] : undefined;
    leftDeck.load({ ...pixelPaintSchema.strip().parse(leftGroup ?? value), script: leftGroup?.postScript, layers: leftGroup ? leftGroup.mixLayers : value.layers?.slice(0, -1) });
    setAutomation({ script: value.script, macro: value.macro, sound: value.sound });
    rightDeck.load({ ...pixelPaintSchema.strip().parse(layer), layers: layer.mixLayers, script: layer.postScript });
    setBlackout(false);
    setMaster(Math.round((value.brightness ?? 1) * 100)); cut(Math.round(layer.opacity * 100));
    setDuration(value.durationMs); setSceneName(value.name);
  }} />;
  return <section className="lamp-mix-desk" aria-label="灯效混合台">
    <header className="lamp-desk-bar"><h2>灯箱控制台</h2><span>{track.width} × {track.height} 像素</span>
      <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>导入 MADRIX 工程</Button>
      <Button size="sm" variant="secondary" disabled={wall.active || wall.pending} title={wall.active ? '先停止实灯试调，再编辑配灯' : undefined} onClick={() => item && actions ? setPatchOpen(true) : openProject?.()}>舞台配灯</Button>
      <Button size="sm" variant="ghost" icon={Settings2} onClick={settings}>输出设置</Button></header>
    <div className="lamp-desk-panels" style={{ '--lamp-columns': width, '--lamp-rows': height, '--lamp-ratio': width / height } as CSSProperties}>
      <PixelSceneDeck deskTime={deskTime} duration={duration} size={track} copiedScene={copiedScene} copyScene={copyScene} deck={leftDeck} canvas={left} bpm={bpm} />
      <section className="lamp-desk-panel lamp-desk-master" aria-label="混合控制">
        <header><strong>混合预览</strong><span>左 {100 - mix}% · 右 {mix}%</span></header>
        <div className="lamp-monitor-row"><DeskMatrix canvas={center} label="混合灯效预览" material={() => mixed} />
          <label className="lamp-monitor-fader">亮度<input type="range" aria-label="总亮度" {...rangeKeys} min={0} max={100} value={master} onChange={e => setMaster(e.target.valueAsNumber)} /><output>{blackout ? 0 : master}%</output></label></div>
        <div className="lamp-deck-controls"><div className="lamp-bank-bar"><strong>切换灯效</strong></div><label>混合<input type="range" aria-label="A B 混合比例" {...rangeKeys} min={0} max={100} value={mix} onChange={e => cut(e.target.valueAsNumber)} /></label>
          <div className="lamp-deck-actions"><Button size="sm" variant="secondary" onClick={() => cut(0)}>切到左路</Button>
            <Button size="sm" variant="secondary" onClick={() => cut(50)}>各半</Button>
            <Button size="sm" variant="secondary" onClick={() => cut(100)}>切到右路</Button></div>
          <div className="lamp-deck-actions"><Button size="sm" variant="secondary" onClick={() => fade(0, fadeMs)}>渐变到左路</Button>
            <Button size="sm" variant="secondary" onClick={() => fade(100, fadeMs)}>渐变到右路</Button>
            <Select width="auto" aria-label="渐变时长" value={fadeMs} onChange={e => setFadeMs(Number(e.target.value))}>
              {[250, 500, 1000, 2000, 4000].map(ms => <option key={ms} value={ms}>{ms / 1000} 秒</option>)}</Select></div>
          <div className="lamp-bank-bar"><strong>总控</strong><Button size="sm" variant="secondary" aria-pressed={blackout} onClick={() => setBlackout(value => !value)}>{blackout ? '恢复亮度' : '黑场'}</Button></div>

          <label>片段时长<Select width="auto" value={duration} onChange={e => setDuration(Number(e.target.value))}>
            {[1000, 2000, 4000, 8000, 16000, 32000].map(ms => <option key={ms} value={ms}>{ms / 1000} 秒</option>)}</Select></label>
          <details><summary>总输出宏</summary><PixelAutomationFields draft={mixed} change={patch => setAutomation(old => ({ ...old, ...patch }))} /></details>
        </div></section>
      <PixelSceneDeck deskTime={deskTime} duration={duration} size={track} copiedScene={copiedScene} copyScene={copyScene} deck={rightDeck} canvas={right} bpm={bpm} />
    </div>
    {sidebar ? createPortal(scenes, sidebar) : <details><summary>混合场景库</summary>{scenes}</details>}
    <footer className="lamp-desk-actions">
      {actions && position && <Button size="sm" variant="secondary" disabled={actions.pixelLocked} onClick={() => {
        const at = Math.round(position());
        const cue = track.cues.find(c => c.layers?.some(layer => layer.timing) && at >= c.startMs && at < c.startMs + c.durationMs);
        setArrangement({ at: cue?.startMs ?? at, cue });
      }}>分轨编排</Button>}
      {actions ? <Button size="sm" variant="primary" icon={Plus} disabled={actions.pixelLocked} onClick={place}>在播放头添加混合片段</Button>
        : <Button size="sm" variant="primary" onClick={openProject}>选择节目编排时间线</Button>}
      <Button size="sm" variant="secondary" icon={SlidersHorizontal} disabled={!item} onClick={() => edit(mixed)}>编辑混合图层</Button>
      <Button size="sm" variant="secondary" disabled={!actions || actions.pixelLocked || wall.pending} aria-pressed={wall.active} onClick={wall.toggle}>{wall.active ? '停止试调' : '实灯试调'}</Button>
      {wall.message && <span role={wall.failed ? 'alert' : 'status'}>{wall.message}</span>}
      {error && <span role="alert">{error}</span>}
    </footer>
    {importOpen && <MadrixSetupImport reviewStage={actions && !actions.pixelLocked && !wall.active ? value => {
      setImportOpen(false); setImportedPatch(value); setPatchOpen(true);
    } : undefined}
      place={actions && !actions.pixelLocked && position ? entries => actions.placePixelSequence(entries, position()) : undefined}
      resize={actions && !actions.pixelLocked && !track.useStage && !track.points?.length ? matrix => actions.applyPixelPatch(matrix.width,matrix.height,{ depth: matrix.depth }) : undefined}
      close={() => setImportOpen(false)} apply={async (result, side) => {
      const target = side === 'A' ? leftDeck : rightDeck;
      const report = await target.importSetup(result.slots);
      if (result.globalScript) setAutomation(previous => ({ ...previous, script: result.globalScript }));
      return report;
    }} />}
    {arrangement && actions && <PixelArrangementEditor left={a} right={b} duration={duration} cue={arrangement.cue}
      close={() => setArrangement(null)} save={material => actions.savePixelArrangement(material, arrangement.at, arrangement.cue)} />}
    {patchOpen && item && actions && <PixelStageEditor imported={importedPatch} itemId={item.id} stage={stage} track={track} disabled={actions.pixelLocked}
      save={(value, original) => actions.saveStage(value, original)} close={() => { setPatchOpen(false); setImportedPatch(undefined); }} />}
  </section>;
}
