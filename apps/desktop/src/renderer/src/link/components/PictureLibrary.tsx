import { ArrowRightLeft, Blend, Film, FlipHorizontal2, FlipVertical2, Focus, GalleryHorizontalEnd, PictureInPicture2, RefreshCw, RotateCcw, RotateCw, ScanLine, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { ClipEffect } from '@tb/core/link';
import type { LinkAction } from '@tb/schema';
import { Button, IconButton, WithUnit } from '../ui';
import { PropertyNumberInput } from './PropertyNumberInput';
import { effectNames } from './picture-tracks';
import { sceneTransition } from './scene-transition';

export type PictureTools = {
  scene: Extract<LinkAction, { kind: 'obs.setProgramScene' }> | undefined;
  locked: boolean;
  clipName: string | undefined;
  clipCount: number;
  applyEffect: (effect: ClipEffect) => void;
  applyTransition: (action: Extract<LinkAction, { kind: 'obs.setProgramScene' }>) => void;
};

const effects: { value: ClipEffect; icon: LucideIcon; help: string }[] = [
  { value: 'close', icon: Focus, help: '在当前位置放大 25%' },
  { value: 'inset', icon: PictureInPicture2, help: '缩小后放在右上角' },
  { value: 'mirror', icon: FlipHorizontal2, help: '在特效范围内左右镜像' },
  { value: 'flip', icon: FlipVertical2, help: '在特效范围内上下翻转' },
  { value: 'wide', icon: Film, help: '上下各裁去 12%' },
  { value: 'haze', icon: Blend, help: '不透明度设为 50%' },
  { value: 'turn', icon: RotateCw, help: '顺时针旋转 90°' },
  { value: 'reset', icon: RotateCcw, help: '清除裁剪、镜像和不透明度设置，恢复原始大小并居中' }
];

export function EffectLibrary({ tools }: { tools: PictureTools }) {
  const ready = Boolean(tools.clipCount && tools.clipName && !tools.locked);
  return <section className="picture-library" aria-label="画面特效">
    <p>{tools.locked ? '请先解锁选中的轨道' : !ready ? '选中时间线上的图片或视频，再点特效' :
      tools.clipCount === 1 ? tools.clipName : '已选 ' + tools.clipCount + ' 个片段'}</p>
    <div className="picture-choices">
      {effects.map(effect => <Button key={effect.value} variant="ghost" title={effect.help} icon={effect.icon}
        disabled={!ready} onClick={() => tools.applyEffect(effect.value)}>{effectNames[effect.value]}</Button>)}
    </div>
    <small>从播放头添加特效，拖动色块两端调整时长。选中色块后可在右侧编辑。</small>
  </section>;
}

function transitionIcon(name: string): LucideIcon {
  if (/fade|淡|溶/i.test(name)) return Blend;
  if (/slide|滑|推/i.test(name)) return GalleryHorizontalEnd;
  if (/wipe|擦/i.test(name)) return ScanLine;
  return ArrowRightLeft;
}

export function TransitionLibrary({ tools, transitions, connected, refresh }: {
  tools: PictureTools; transitions: string[]; connected: boolean; refresh: () => void;
}) {
  const { scene, locked } = tools;
  const [duration, setDuration] = useState(300);
  const current = scene?.transition;
  const ready = Boolean(scene && !locked);
  const missing = connected && current && !transitions.includes(current.name);
  const message = !scene ? '在时间线上选择要切入的机位' : locked ? '请先解锁这条机位轨道' : scene.sceneName;
  return <section className="picture-library" aria-label="机位转场">
    <div className="picture-target">
      <p>{message}</p>
      <IconButton label="刷新 OBS 转场" size="sm" icon={RefreshCw} disabled={!connected} onClick={refresh} />
    </div>
    <label className="transition-duration">时长<WithUnit unit="毫秒"><PropertyNumberInput className="ui-input" label="转场时长"
      min={50} max={20000} value={current?.durationMs ?? duration} disabled={locked}
      onCommit={durationMs => {
        setDuration(durationMs);
        if (scene && current) tools.applyTransition(sceneTransition(scene, current.name, durationMs));
      }} /></WithUnit></label>
    <div className="picture-choices">
      <Button variant="ghost" icon={SlidersHorizontal} disabled={!ready || !current} aria-pressed={ready && !current}
        onClick={() => { if (scene) tools.applyTransition(sceneTransition(scene, '')); }}>沿用 OBS</Button>
      {transitions.map(name => <Button key={name} variant="ghost" title={name} icon={transitionIcon(name)}
        disabled={!ready || !connected} aria-pressed={current?.name === name}
        onClick={() => { if (scene) tools.applyTransition(sceneTransition(scene, name, current?.durationMs ?? duration)); }}>{name}</Button>)}
    </div>
    {!connected ? <small role="status">连接 OBS 后可选择转场。</small> : !transitions.length ? <small role="status">没有读到转场，请刷新。</small> : null}
    {current && <small role="status">{missing ? 'OBS 中找不到这个转场，请重新选择。' : '已设置'} {current.name}</small>}
    <small>在 OBS 实际切换场景时生效。固定时长的转场由 OBS 决定。叠加场景内的图层变化不触发转场。</small>
  </section>;
}
