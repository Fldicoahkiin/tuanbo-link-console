import { memo } from 'react';
import { RotateCcw } from 'lucide-react';
import { pictureControls, shutterExposureRate, type ClipEffect } from '@tb/core/link';
import { frameRatios, isFrameRatio, isClipTransition, isShutterEffect, type PictureTuning } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { PropertyNumberInput } from './PropertyNumberInput';
import { Button, Notice, Select } from '../ui';
import { Adjustment } from './ClipAdjustment';
import { catalog, cuts, effects, effectName, isChoice } from './picture-catalog';
import { type Block, type PictureRows } from './picture-tracks';

type Props = { block: Block; panel: PictureRows };
const PictureOptions = memo(function PictureOptions({ transition }: { transition: boolean }) {
  const items = transition ? cuts : effects;
  return [...new Set(items.map(key => catalog[key][0]))].map(group => <optgroup key={group} label={group}>
    {items.filter(key => catalog[key][0] === group).map(key => <option key={key} value={key}>{effectName(key)}</option>)}
  </optgroup>);
});

export function PictureType({ panel, block, transitions }: Props & { transitions: readonly string[] }) {
  if ('scene' in block) {
    const current = block.scene.transition!.name;
    const names = [...new Set(transitions.filter(name => name.trim()))];
    return <label>机位转场<Select aria-label="机位转场类型" value={current} disabled={block.locked || !names.length}
      onChange={event => panel.changeScene(block, event.currentTarget.value)}>
      {!names.includes(current) && <option value={current}>{current}</option>}
      {names.map(name => <option key={name} value={name}>{name}</option>)}
    </Select></label>;
  }
  const transition = block.kind === 'transition';
  const replace = (kind: string) => {
    if (!isChoice(kind) || kind === block.effect || isClipTransition(kind) !== transition) return;
    // Retain shared controls (for example the framing and focus when changing ratio).
    const controls = pictureControls(kind);
    const tuning: PictureTuning = { ...block.tuning };
    for (const field of Object.keys(tuning) as (keyof PictureTuning)[]) if (!controls[field]) delete tuning[field];
    delete tuning.layers;
    delete tuning.dimensions;
    delete tuning.manualCrop;
    panel.configure(block, kind, tuning);
  };
  const label = transition ? '转场类型' : '特效类型';
  return <label>{label}<Select aria-label={label} value={block.effect} disabled={block.locked} onChange={event => replace(event.currentTarget.value)}>
    {!isChoice(block.effect) && <option value={block.effect}>{effectName(block.effect)}</option>}
    <PictureOptions transition={transition} />
  </Select></label>;
}

const curves = { normal: '原速', easeIn: '先慢后快', easeOut: '先快后慢', smooth: '两端缓慢' };
const frames = { hold: '固定裁幅', narrow: '逐渐收窄', open: '逐渐展开', both: '先收后放' };

export function PictureParameters({ panel, block }: Props) {
  const particles = useIntegrationStore(state => state.obs.particles);
  if ('scene' in block) return null;
  const kind: ClipEffect = block.effect;
  const controls = pictureControls(kind);
  const values = block.tuning ?? {};
  const set = <K extends keyof PictureTuning,>(key: K, value: PictureTuning[K], reset: PictureTuning[K], gesture?: string) => {
    const next = { ...values };
    if (value === reset) delete next[key];
    else next[key] = value;
    panel.configure(block, kind, next, gesture);
  };
  const slider = (key: 'strength' | 'particleSpeed' | 'exposures' | 'focus' | 'zoom', label: string, reset: number, min: number, max: number, unit = '%') =>
    <Adjustment<number> key={key} label={label} value={values[key] ?? reset} min={min} max={max} reset={reset} unit={unit}
      locked={block.locked} live integer make={n => n} onTransform={(next, gesture) => set(key, next, reset, gesture)} />;
  return <>
    {panel.clearCrop && <Notice tone="warning">这段素材还设置了整段裁剪，色块外也会裁剪。
      <Button size="sm" variant="secondary" disabled={block.locked} onClick={panel.clearCrop}>清除整段裁剪</Button></Notice>}
    {isFrameRatio(kind) && <FrameSize block={block} panel={panel} />}
    {controls.framing && <label>裁幅方式<Select aria-label="裁幅方式" disabled={block.locked} value={values.framing ?? 'hold'}
      onChange={event => set('framing', event.currentTarget.value as keyof typeof frames, 'hold')}>
      {Object.entries(frames).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </Select></label>}
    {controls.curve && <label>变速曲线<Select aria-label="变速曲线" disabled={block.locked} value={values.curve ?? 'normal'}
      onChange={event => set('curve', event.currentTarget.value as keyof typeof curves, 'normal')}>
      {Object.entries(curves).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </Select></label>}
    {controls.strength && slider('strength', '强度', 100, 0, 100)}
    {controls.particleSpeed && particles === 'missing' && <Notice tone="warning">OBS 没有加载粒子滤镜。请在「设置 → OBS Studio」安装或更新组件，然后重开 OBS。</Notice>}
    {controls.particleSpeed && slider('particleSpeed', '飘动速度', 100, 25, 200)}
    {isShutterEffect(kind) && <>
      {slider('exposures', '曝光频率', shutterExposureRate(kind), 1, 60, '次/秒')}
      <small>频率越低，动作停留越久。请在 OBS 播放视频查看。</small>
    </>}
    {controls.zoom && slider('zoom', '分屏缩放', 100, 100, 200)}
    {controls.focus && !values.manualCrop && <>
      {slider('focus', '取景位置', 50, 0, 100)}
      <small>50% 居中。减小偏上或偏左，增大偏下或偏右。</small>
    </>}
    {block.tuning && <Button size="sm" variant="ghost" icon={RotateCcw} disabled={block.locked}
      onClick={() => panel.configure(block, kind, {})}>重置参数</Button>}
  </>;
}

function FrameSize({ panel, block }: Props) {
  if (block.kind !== 'effect' || !isFrameRatio(block.effect)) return null;
  const kind = block.effect;
  const { dimensions, manualCrop, ...shared } = block.tuning ?? {};
  const [width, height] = frameRatios[kind].split(':').map(Number);
  const unit = Number.isInteger(width) ? 1 : 100;
  const mode = manualCrop ? 'edges' : dimensions ? 'ratio' : 'preset';
  const choose = (value: string) => {
    const next: PictureTuning = { ...shared };
    if (value === 'edges') next.manualCrop = { left: 0, right: 0, top: 0, bottom: 0 };
    if (value === 'ratio') next.dimensions = { width: Math.round(width! * unit), height: Math.round(height! * unit) };
    panel.configure(block, kind, next);
  };
  const edge = (key: 'left' | 'right' | 'top' | 'bottom', opposite: typeof key, label: string) => manualCrop &&
    <Adjustment<number> label={label} unit="%" value={manualCrop[key] * 100} min={0}
      max={Math.round(95 - manualCrop[opposite] * 100)} reset={0} integer live locked={block.locked} make={value => value}
      onTransform={(value, gesture) => panel.configure(block, kind, { ...shared, manualCrop: { ...manualCrop, [key]: value / 100 } }, gesture)} />;
  return <>
    <small>只在特效色块内裁幅。拖动色块两端可调整时间。</small>
    <label>画幅<Select aria-label="画幅" disabled={block.locked} value={mode} onChange={event => choose(event.currentTarget.value)}>
      <option value="preset">预设 {frameRatios[kind]}</option>
      <option value="ratio">自定宽高比</option>
      <option value="edges">手动裁剪</option>
    </Select></label>
    {dimensions && <div className="frame-dimensions">
      {(['width', 'height'] as const).map(key => {
        const label = key === 'width' ? '比例宽' : '比例高';
        return <label key={key}>{label}<PropertyNumberInput className="ui-input" label={label} value={dimensions[key]}
          disabled={block.locked} min={1} max={16384} step={1} precision={0}
          onCommit={value => panel.configure(block, kind, { ...shared, dimensions: { ...dimensions, [key]: value } })} /></label>;
      })}
    </div>}
    {manualCrop && <>
      {edge('top', 'bottom', '上边裁掉')}{edge('bottom', 'top', '下边裁掉')}
      {edge('left', 'right', '左边裁掉')}{edge('right', 'left', '右边裁掉')}
    </>}
  </>;
}
