import {
  Activity, ArrowRightLeft, ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Blend, Check, ChevronsUp, GalleryHorizontalEnd,
  GalleryVerticalEnd, MoveHorizontal, ZoomIn, ZoomOut,
  HeartPulse, Maximize2, Moon, Orbit, Plus, RefreshCw, RotateCw, ScanLine, SlidersHorizontal,
  Sun, Vibrate, Waves, Zap, type LucideIcon
} from 'lucide-react';
import { useState, type DragEvent } from 'react';
import type { ClipEffect } from '@tb/core/link';
import { clipTransitionKinds, type ClipTransition, type LinkAction } from '@tb/schema';
import { Button, IconButton, WithUnit } from '../ui';
import { PropertyNumberInput } from './PropertyNumberInput';
import { effectNames, CUT_DRAG, EFFECT_DRAG, type PictureRows } from './picture-tracks';
import { sceneTransition } from './scene-transition';
import type { ClipGroup } from './clip-selection';
import type { EditorPlayhead } from './editor-playhead';

export type PictureTools = {
  scene: Extract<LinkAction, { kind: 'obs.setProgramScene' }> | undefined;
  locked: boolean;
  clipName: string | undefined;
  clipCount: number;
  applyEffect: (effect: Exclude<ClipEffect, ClipTransition>) => void;
  material: { effect: ClipTransition; duration: number; trackHidden: boolean; before: number } | undefined;
  transitionLocked: boolean;
  applyMaterial: (kind: ClipTransition | null, durationMs: number) => void;
  applyTransition: (action: Extract<LinkAction, { kind: 'obs.setProgramScene' }>) => void;
};

export function selectedPictureTools(target: Pick<PictureTools, 'scene' | 'locked' | 'transitionLocked' | 'material' | 'clipName'>,
  group: ClipGroup, playhead: EditorPlayhead, panel: PictureRows, applyTransition: PictureTools['applyTransition']): PictureTools {
  return {
    ...target, clipCount: group.selected.size, applyTransition,
    applyEffect: effect => group.selected.size > 1 ? group.editPicture([...group.selected], { effect, atMs: playhead.read() })
      : panel.addEffect(effect, playhead.read()),
    applyMaterial: (transition, durationMs) => group.editPicture([...group.selected], { transition, durationMs })
  };
}

const groups = [
  { label: '冲击', items: [
    ['impact', Zap, '瞬间推近，再回弹一次'],
    ['shake', Vibrate, '快速震动，幅度逐渐减弱'],
    ['heartbeat', HeartPulse, '模拟心跳，连续三组双拍推近'],
    ['glitch', Activity, '画面不规则跳动错位，再逐渐稳定']
  ] },
  { label: '光影', items: [
    ['flash', Sun, '瞬间提亮，逐渐恢复原画面'],
    ['blackout', Moon, '瞬间压暗，逐渐恢复原画面'],
    ['neon', Orbit, '色相来回流动，逐渐恢复原色'],
    ['iris', ScanLine, '从画面中心向上下展开']
  ] },
  { label: '动感', items: [
    ['breathe', Maximize2, '两次平滑推近和拉远'],
    ['sway', Waves, '镜头左右摇摆，带轻微倾斜'],
    ['spin', RotateCw, '旋转并缩回原位'],
    ['bounce', ChevronsUp, '从下方弹入，回弹后落定']
  ] }
] as const satisfies readonly { label: string; items: readonly [Exclude<ClipEffect, ClipTransition>, LucideIcon, string][] }[];

function libraryEffect(value: string) {
  for (const group of groups) for (const [kind] of group.items) if (kind === value) return kind;
  return undefined;
}

export function dragLibraryEffect(event: DragEvent<HTMLElement>, panel: PictureRows | undefined, scale: number,
  locked: boolean, focus: () => void, layerId?: string): boolean {
  const data = event.dataTransfer;
  if (!data.types.includes(EFFECT_DRAG)) return false;
  event.stopPropagation();
  event.preventDefault();
  const lane = event.currentTarget;
  lane.style.removeProperty('--effect-x');
  const at = (event.clientX - lane.getBoundingClientRect().left) * 1000 / scale;
  const target = panel?.landing(at, undefined, layerId);
  if (!target || target.locked || locked) { data.dropEffect = 'none'; return true; }
  data.dropEffect = 'copy';
  if (event.type === 'drop') {
    const kind = libraryEffect(data.getData(EFFECT_DRAG));
    if (kind) { panel?.addEffect(kind, target.start, layerId); focus(); }
  } else lane.style.setProperty('--effect-x', target.start * scale / 1000 + 'px');
  return true;
}

function PictureChoice({ icon: Icon, name, help, active, disabled, choose, drag, dragType = CUT_DRAG }: {
  drag?: string; dragType?: string;
  icon: LucideIcon; name: string; help: string; active?: boolean; disabled: boolean; choose: () => void;
}) {
  return <Button variant="ghost" className={active ? 'picture-choice is-selected' : 'picture-choice'}
    title={help} disabled={disabled} aria-pressed={active} onClick={choose}
    draggable={Boolean(drag)} onDragStart={event => {
      if (!drag) return;
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(dragType, drag);
    }}>
    <Icon className="scene-row-icon" aria-hidden="true" />
    <span className="scene-row-name">{name}</span>
    {active ? <Check aria-hidden="true" /> : active === undefined && <Plus className="picture-add" aria-hidden="true" />}
  </Button>;
}

export function EffectLibrary({ tools }: { tools: PictureTools }) {
  const message = tools.locked ? '请先解锁选中的轨道' :
    tools.clipCount > 1 ? '已选 ' + tools.clipCount + ' 个片段' : '点击加到播放头，或拖到画面上';
  return <section className="picture-library" aria-label="画面特效">
    <div className="picture-target"><span role="status" title={message}>{message}</span></div>
    <div className="picture-choices">
      {groups.map(group => <div key={group.label} role="group" aria-label={group.label}>
        <div className="picture-group-label">{group.label}</div>
        {group.items.map(([kind, icon, help]) => <PictureChoice key={kind} name={effectNames[kind]} icon={icon}
          help={help} dragType={EFFECT_DRAG} drag={kind} disabled={tools.locked} choose={() => tools.applyEffect(kind)} />)}
      </div>)}
      <p>可拖到图片或视频的任意位置。拖动色块可跨过同轨切点，拖动两端可调时长。</p>
    </div>
  </section>;
}

function transitionIcon(name: string): LucideIcon {
  if (/fade|淡|溶/i.test(name)) return Blend;
  if (/slide|滑|推/i.test(name)) return GalleryHorizontalEnd;
  if (/wipe|擦/i.test(name)) return ScanLine;
  return ArrowRightLeft;
}

const speeds = [150, 300, 600, 1000];
const cutIcons: Record<ClipTransition, LucideIcon> = {
  cutZoom: ZoomIn, cutPull: ZoomOut, cutWhite: Sun, cutBlack: Moon, cutGlitch: Activity, cutShake: Vibrate,
  cutLeft: ArrowLeft, cutRight: ArrowRight, cutUp: ArrowUp, cutDown: ArrowDown, cutCurtain: GalleryHorizontalEnd,
  cutShutter: GalleryVerticalEnd, cutSpin: RotateCw, cutStretch: MoveHorizontal
};

export function TransitionLibrary({ tools, transitions, connected, refresh }: {
  tools: PictureTools; transitions: string[]; connected: boolean; refresh: () => void;
}) {
  const { scene, material, transitionLocked: locked } = tools;
  const [duration, setDuration] = useState(300);
  const current = scene?.transition;
  const selected = Boolean(tools.clipName && tools.clipCount);
  const value = current?.durationMs ?? (tools.clipCount === 1 ? material?.duration : undefined) ?? duration;
  const names = connected ? [...new Set(transitions.filter(name => name.trim()))] : [];
  const message = locked ? '请先解锁所属轨道' : scene ? scene.sceneName : !selected ? '拖到两段素材之间' :
    tools.clipCount > 1 ? '已选 ' + tools.clipCount + ' 个片段' : tools.clipName;
  const status = !connected ? '连接 OBS 后可选择转场' : !names.length ? '没有读到转场，请刷新' :
    current && !names.includes(current.name) ? 'OBS 中找不到“' + current.name + '”，请重新选择' :
    current?.disabled ? '转场轨已停用' : '';
  const changeDuration = (durationMs: number) => {
    if (locked || durationMs === value) return;
    setDuration(durationMs);
    if (scene && current) tools.applyTransition(sceneTransition(scene, current.name, durationMs));
    if (material && !scene && tools.clipCount === 1) tools.applyMaterial(material.effect, durationMs);
  };
  return <section className="picture-library" aria-label={scene ? '机位转场' : '素材转场'}>
    <div className="picture-target">
      <span title={message}>{message}</span>
      {scene && <IconButton label="刷新 OBS 转场" size="sm" icon={RefreshCw} disabled={!connected} onClick={refresh} />}
    </div>
    <div className="picture-choices">
      <label className="transition-duration">时长<WithUnit unit="毫秒"><PropertyNumberInput className="ui-input" label="转场时长"
        key={scene?.id} min={50} max={20000} value={value} disabled={locked} onCommit={changeDuration} /></WithUnit></label>
      <div className="asset-types" role="group" aria-label="常用时长（毫秒）">
        {speeds.map(ms => <Button key={ms} variant="ghost" aria-label={ms + ' 毫秒'} aria-pressed={value === ms}
          disabled={locked} onClick={() => changeDuration(ms)}>{ms}</Button>)}
      </div>
      {!scene ? <>
        {material?.trackHidden && <p role="status">转场轨已停用</p>}
        <PictureChoice icon={SlidersHorizontal} name="直接切换" help="移除所选素材的转场"
          disabled={!selected || locked || (!material && tools.clipCount === 1)} active={selected && !material && tools.clipCount === 1}
          choose={() => tools.applyMaterial(null, value)} />
        {clipTransitionKinds.map(kind => <PictureChoice key={kind} name={effectNames[kind]} help={effectNames[kind] + ' · 拖到两段素材之间'}
          drag={kind + '/' + value} icon={cutIcons[kind]} disabled={false} active={tools.clipCount === 1 && material?.effect === kind}
          choose={() => { if (selected && !locked && (tools.clipCount > 1 || kind !== material?.effect)) tools.applyMaterial(kind, value); }} />)}
        <p>拖到同轨两段素材的接缝，或选中后一段再点击添加。</p>
      </> : <>
      {status && <p role="status">{status}</p>}
      <PictureChoice icon={SlidersHorizontal} name="沿用 OBS" help="移除机位转场，沿用 OBS 设置"
        disabled={!scene || locked || !current} active={Boolean(scene && !current)}
        choose={() => { if (scene) tools.applyTransition(sceneTransition(scene, '')); }} />
      {names.map(name => <PictureChoice key={name} name={name} help={name} icon={transitionIcon(name)}
        disabled={!scene || locked} active={current?.name === name}
        choose={() => { if (scene && name !== current?.name) tools.applyTransition(sceneTransition(scene, name, value)); }} />)}
      <p>切换 OBS 场景时生效。固定时长由 OBS 决定。</p>
      </>}
    </div>
  </section>;
}
