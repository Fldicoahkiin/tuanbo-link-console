import { useEffect, useId, useState } from 'react';
import type { PixelLayer, PixelMaterial, PixelPaint } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import { PixelAutomationFields } from './PixelAutomationFields';
import { pixelEffects } from '../view-models/pixel-materials';

export const pixelBlendNames: Record<PixelLayer['blend'], string> = {
  mask: '遮罩', negativeMask: '反向遮罩', burn: '颜色加深', linearBurn: '线性加深', dodge: '颜色减淡', overlay: '叠加', softLight: '柔光', hardLight: '强光', vivid: '亮光',
  linearLight: '线性光', pin: '点光', hardMix: '实色混合', exclusion: '排除', divide: '划分', bitAnd: '按位与', bitOr: '按位或', bitXor: '按位异或', bitNor: '按位或非',
  normal: '正常', add: '相加', multiply: '正片叠底', screen: '滤色',
  subtract: '相减', difference: '差值', lighten: '变亮', darken: '变暗'
};

export function ColorField({ label, color, change }: { label: string; color: string; change: (color: string) => void }): JSX.Element {
  const id = useId();
  const [hex, setHex] = useState(color);
  useEffect(() => setHex(color.toUpperCase()), [color]);
  return <div className="pixel-color-row"><label htmlFor={id}>{label}</label><div className="pixel-color-field">
    <span className="pixel-color-chip" style={{ backgroundColor: color }}>
      <TextInput id={id} aria-label={label} type="color" value={color} onChange={event => change(event.currentTarget.value)} />
    </span>
    <TextInput aria-label={label + '色值'} value={hex} maxLength={7} spellCheck={false} onBlur={() => setHex(color.toUpperCase())} onChange={event => {
      const text = event.currentTarget.value; setHex(text);
      if (/^#?[0-9a-f]{6}$/i.test(text)) change(text.startsWith('#') ? text : '#' + text);
    }} />
  </div></div>;
}

type PaintFieldsProps = { paint: PixelPaint; onChange: (patch: Partial<PixelPaint>) => void };
export function PixelPaintFields({ paint, onChange }: PaintFieldsProps): JSX.Element {
  return <>
    <label>效果<Select aria-label="效果" value={paint.effect} onChange={e => onChange({ effect: e.currentTarget.value as PixelPaint['effect'] })}>
      {Object.entries(pixelEffects).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </Select></label>
    <ColorField label="主色" color={paint.color} change={color => onChange({ color })} />
    {paint.effect !== 'solid' && <ColorField label="副色" color={paint.secondColor} change={secondColor => onChange({ secondColor })} />}
    {!['solid', 'pulse', 'checker'].includes(paint.effect) && <label>方向<Select aria-label="方向" value={paint.reverse ? 'reverse' : 'forward'}
      onChange={e => onChange({ reverse: e.currentTarget.value === 'reverse' })}><option value="forward">正向</option><option value="reverse">反向</option></Select></label>}
    {!['solid', 'pulse', 'checker'].includes(paint.effect) && <NumberField label="重复次数" min={1} max={32} value={paint.repeat ?? 1} change={repeat => onChange({ repeat })} />}
    {paint.effect !== 'solid' && paint.effect !== 'gradient' && <NumberField label="周期（毫秒）" min={100} max={600000} value={paint.periodMs} change={periodMs => onChange({ periodMs })} />}
  </>;
}
export function NumberField({ label, min, max, value, change }: { label: string; min: number; max: number; value: number; change: (value: number) => void }): JSX.Element {
  return <label>{label}<TextInput type="number" min={min} max={max} value={Number.isFinite(value) ? value : ''} onChange={e => change(e.currentTarget.valueAsNumber)} /></label>;
}
export function PixelMaterialFields({ draft, change }: { draft: PixelMaterial; change: (patch: Partial<PixelMaterial>) => void }): JSX.Element {
  const layers = draft.layers ?? [];
  return <div className="pixel-fields">
    <label>素材名称<TextInput value={draft.name} onChange={e => change({ name: e.currentTarget.value })} /></label>
    <NumberField label="时长（毫秒）" min={1} max={86400000} value={draft.durationMs} change={durationMs => change({ durationMs })} />
    <NumberField label="总亮度（%）" min={0} max={100} value={Math.round((draft.brightness ?? 1) * 100)} change={n => change({ brightness: n / 100 })} />
    {(draft.image || draft.video) && <NumberField label="媒体不透明度（%）" min={0} max={100} value={Math.round((draft.mediaOpacity ?? 1) * 100)} change={n => change({ mediaOpacity: n / 100 })} />}
    {(draft.image || draft.video) && <details><summary>媒体画面</summary>
      <ColorField label="滤色" color={draft.mediaTint ?? '#ffffff'} change={mediaTint => change({ mediaTint })} />
      <label>旋转<Select aria-label="旋转" value={draft.mediaRotation ?? 0} onChange={e => change({ mediaRotation: Number(e.currentTarget.value) as 0 | 90 | 180 | 270 })}>
        {[0, 90, 180, 270].map(n => <option key={n} value={n}>{n}°</option>)}</Select></label>
      <div className="pixel-media-flips">
        <Button size="sm" variant="secondary" aria-pressed={!!draft.mediaMirrorX} onClick={() => change({ mediaMirrorX: !draft.mediaMirrorX })}>水平镜像</Button>
        <Button size="sm" variant="secondary" aria-pressed={!!draft.mediaMirrorY} onClick={() => change({ mediaMirrorY: !draft.mediaMirrorY })}>垂直镜像</Button>
        <Button size="sm" variant="secondary" aria-pressed={!!draft.mediaGray} onClick={() => change({ mediaGray: !draft.mediaGray })}>灰度</Button>
      </div>
    </details>}
    {draft.video && <>
      <div className="pixel-device-actions"><span>视频 · {draft.video.name}</span>
        <Button size="sm" variant="ghost" onClick={() => change({ video: undefined })}>移除视频</Button></div>
      <NumberField label="播放速度（%）" min={10} max={400} value={Math.round((draft.videoSpeed ?? 1) * 100)} change={n => change({ videoSpeed: n / 100 })} />
      <label>播放方向<Select aria-label="播放方向" value={draft.videoReverse ? 'reverse' : 'forward'} onChange={e => change({ videoReverse: e.currentTarget.value === 'reverse' })}>
        <option value="forward">正放</option><option value="reverse">倒放</option></Select></label>
      <label>视频播完后<Select aria-label="视频播完后" value={draft.videoLoop === false ? 'hold' : 'loop'} onChange={e => change({ videoLoop: e.currentTarget.value === 'loop' })}>
        <option value="loop">循环播放</option><option value="hold">保持末帧</option></Select></label>
    </>}
    {draft.image && <div className="pixel-device-actions"><span>底图 · {draft.image.name}</span>
      <Button size="sm" variant="ghost" onClick={() => change({ image: undefined })}>移除底图</Button>
    </div>}
    {draft.image || draft.video || layers.length > 0
      ? <details><summary>底层灯效</summary><PixelPaintFields paint={draft} onChange={change} /></details>
      : <PixelPaintFields paint={draft} onChange={change} />}
    <details><summary>淡入淡出</summary>
      <NumberField label="淡入（毫秒）" min={0} max={86400000} value={draft.fadeInMs ?? 0} change={fadeInMs => change({ fadeInMs })} />
      <NumberField label="淡出（毫秒）" min={0} max={86400000} value={draft.fadeOutMs ?? 0} change={fadeOutMs => change({ fadeOutMs })} />
    </details>
    <PixelAutomationFields draft={draft} change={change} />
  </div>;
}
