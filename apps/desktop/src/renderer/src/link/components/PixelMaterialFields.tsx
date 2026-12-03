import type { PixelLayer, PixelMaterial, PixelPaint } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import { pixelEffects } from '../view-models/pixel-materials';

function ColorField({ label, color, change }: { label: string; color: string; change: (color: string) => void }): JSX.Element {
  return <label>{label}<span className="pixel-color-field">
    <span aria-hidden="true" className="pixel-color-chip" style={{ backgroundColor: color }} />
    <span aria-hidden="true">{color.toUpperCase()}</span>
    <TextInput aria-label={label} type="color" value={color} onChange={event => change(event.currentTarget.value)} />
  </span></label>;
}

type PaintFieldsProps = { paint: PixelPaint; onChange: (patch: Partial<PixelPaint>) => void };
function PaintFields({ paint, onChange }: PaintFieldsProps): JSX.Element {
  return <>
    <label>效果<Select aria-label="效果" value={paint.effect} onChange={e => onChange({ effect: e.currentTarget.value as PixelPaint['effect'] })}>
      {Object.entries(pixelEffects).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </Select></label>
    <ColorField label="主色" color={paint.color} change={color => onChange({ color })} />
    {paint.effect !== 'solid' && <ColorField label="副色" color={paint.secondColor} change={secondColor => onChange({ secondColor })} />}
    {paint.effect !== 'solid' && paint.effect !== 'gradient' && <NumberField label="周期（毫秒）" min={100} max={600000} value={paint.periodMs} change={periodMs => onChange({ periodMs })} />}
  </>;
}
export function NumberField({ label, min, max, value, change }: { label: string; min: number; max: number; value: number; change: (value: number) => void }): JSX.Element {
  return <label>{label}<TextInput type="number" min={min} max={max} value={Number.isFinite(value) ? value : ''} onChange={e => change(e.currentTarget.valueAsNumber)} /></label>;
}
export function PixelMaterialFields({ draft, change }: { draft: PixelMaterial; change: (patch: Partial<PixelMaterial>) => void }): JSX.Element {
  const layers = draft.layers ?? [];
  function editLayer(index: number, patch: Partial<PixelLayer>): void {
    change({ layers: layers.map((value, i) => i === index ? { ...value, ...patch } : value) });
  }
  return <div className="pixel-fields">
    <label>素材名称<TextInput value={draft.name} onChange={e => change({ name: e.currentTarget.value })} /></label>
    <NumberField label="时长（毫秒）" min={1} max={86400000} value={draft.durationMs} change={durationMs => change({ durationMs })} />
    {draft.image && <div className="pixel-device-actions"><span>底图 · {draft.image.name}</span>
      <Button size="sm" variant="ghost" onClick={() => change({ image: undefined })}>移除底图</Button>
    </div>}
    <PaintFields paint={draft} onChange={change} />
    <details><summary>淡入淡出</summary>
      <NumberField label="淡入（毫秒）" min={0} max={86400000} value={draft.fadeInMs ?? 0} change={fadeInMs => change({ fadeInMs })} />
      <NumberField label="淡出（毫秒）" min={0} max={86400000} value={draft.fadeOutMs ?? 0} change={fadeOutMs => change({ fadeOutMs })} />
    </details>
    {layers.map((layer, index) => <details key={index} name="pixel-effect-layers" open={index === layers.length - 1}><summary>图层 {index + 1} · {pixelEffects[layer.effect]}</summary>
      <PaintFields paint={layer} onChange={patch => editLayer(index, patch)} />
      <label>混合<Select aria-label="混合" value={layer.blend} onChange={e => editLayer(index, { blend: e.currentTarget.value as PixelLayer['blend'] })}>
        <option value="normal">正常</option><option value="add">相加</option><option value="multiply">正片叠底</option><option value="screen">滤色</option>
      </Select></label>
      <NumberField label="不透明度（%）" min={0} max={100} value={Math.round(layer.opacity * 100)} change={n => editLayer(index, { opacity: n / 100 })} />
      <div className="pixel-device-actions">{[-1, 1].map(step => {
        const to = index + step;
        return <Button key={step} size="sm" variant="ghost" disabled={to < 0 || to >= layers.length} onClick={() => {
          const moved = layers.slice(); moved.splice(index, 1); moved.splice(to, 0, layer); change({ layers: moved });
        }}>{step < 0 ? '下移一层' : '上移一层'}</Button>;
      })}
      <Button size="sm" variant="ghost" onClick={() => change({ layers: layers.filter((_, i) => i !== index) })}>移除图层</Button></div>
    </details>)}
    <Button size="sm" variant="secondary" onClick={() => change({ layers: [...layers, { effect: 'rings', color: '#50a8ce', secondColor: '#111526', periodMs: 2400, opacity: 0.5, blend: 'screen' }] })}>添加效果层</Button>
  </div>;
}
