import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { VJ_MAX_EFFECTS, vjKeyColorSchema, type VjChainEffect, type VjDeck } from '@tb/schema';
import { Button, Disclosure, Field, IconButton, Select, Switch } from '../ui';

const controls = [
  { key: 'brightness', label: '亮度', limit: 100, factor: 100 },
  { key: 'contrast', label: '对比度', limit: 100, factor: 100 },
  { key: 'saturation', label: '饱和度', limit: 100, factor: 100 },
  { key: 'hue', label: '色相', limit: 180, factor: 1 }
] as const;
const effectKinds = ['color', 'sharpen', 'chroma', 'luma'] as const;
const labels = { color: '调色', sharpen: '锐化', chroma: '色度键', luma: '亮度键' } as const;

function createEffect(kind: VjChainEffect['kind']): VjChainEffect {
  const base = { id: crypto.randomUUID(), enabled: true };
  switch (kind) {
    case 'color': return { ...base, kind, brightness: 0, contrast: 0, saturation: 0, hue: 0 };
    case 'sharpen': return { ...base, kind, amount: 0.15 };
    case 'chroma': return { ...base, kind, color: 'green', similarity: 400, smoothness: 80, spill: 100 };
    case 'luma': return { ...base, kind, min: 0.12, max: 1, minSmooth: 0.08, maxSmooth: 0 };
  }
}

export function VjEffectChain({ deck, effects, disabled, onChange }: {
  deck: VjDeck; effects: readonly VjChainEffect[]; disabled: boolean; onChange: (next: VjChainEffect[]) => void;
}): JSX.Element {
  const move = (index: number, to: number): void => {
    const next = [...effects];
    const [effect] = next.splice(index, 1);
    if (effect) { next.splice(to, 0, effect); onChange(next); }
  };
  const full = effects.length >= VJ_MAX_EFFECTS;
  return <section className="vj-live-input" aria-label={`图层 ${deck} 效果链`}>
    <div className="vj-deck-launchers">
      {effectKinds.map(kind => <Button key={kind} size="sm" variant="secondary" icon={Plus}
        disabled={disabled || full} onClick={() => onChange([...effects, createEffect(kind)])}>{labels[kind]}</Button>)}
    </div>
    {effects.map((effect, index) => {
      const label = labels[effect.kind];
      return <Disclosure key={effect.id} title={label} description={effect.enabled ? undefined : '已旁路'}>
        <div className="vj-effect-actions">
          <IconButton size="sm" icon={ArrowUp} label={`上移${label}`} disabled={disabled || index === 0} onClick={() => move(index, index - 1)} />
          <IconButton size="sm" icon={ArrowDown} label={`下移${label}`} disabled={disabled || index === effects.length - 1} onClick={() => move(index, index + 1)} />
          <IconButton size="sm" icon={Trash2} label={`移除${label}`} disabled={disabled} onClick={() => onChange(effects.filter(entry => entry.id !== effect.id))} />
        </div>
        <VjChainEffectControls effect={effect} disabled={disabled} onChange={next => onChange(effects.map(entry => entry.id === next.id ? next : entry))} />
      </Disclosure>;
    })}
  </section>;
}

function VjChainEffectControls({ effect, disabled, onChange }: { effect: VjChainEffect; disabled: boolean; onChange: (next: VjChainEffect) => void }): JSX.Element {
  const locked = disabled || !effect.enabled;
  return <>
    <Switch label="启用效果" checked={effect.enabled} disabled={disabled}
      onChange={event => onChange({ ...effect, enabled: event.currentTarget.checked })} />
    {effect.kind === 'sharpen' && <EffectRange label="锐化强度" min={0} max={100} disabled={locked}
      value={effect.amount * 100} onChange={amount => onChange({ ...effect, amount: amount / 100 })} />}
    {effect.kind === 'color' && controls.map(({ key, label, limit, factor }) =>
      <EffectRange key={key} label={label} min={-limit} max={limit} disabled={locked}
        value={effect[key] * factor} onChange={value => onChange({ ...effect, [key]: value / factor })} />)}
    {effect.kind === 'chroma' && <ChromaControls effect={effect} disabled={locked} onChange={onChange} />}
    {effect.kind === 'luma' && <LumaControls effect={effect} disabled={locked} onChange={onChange} />}
  </>;
}

type EffectProps<K extends VjChainEffect['kind']> = {
  effect: Extract<VjChainEffect, { kind: K }>; disabled: boolean; onChange: (effect: VjChainEffect) => void;
};

function ChromaControls({ effect, disabled, onChange }: EffectProps<'chroma'>): JSX.Element {
  const amounts = [['similarity', '相似度'], ['smoothness', '边缘平滑'], ['spill', '去溢色']] as const;
  return <>
    <Field stacked label="抠除颜色">{field => <Select {...field} disabled={disabled} value={effect.color}
      onChange={event => onChange({ ...effect, color: vjKeyColorSchema.parse(event.currentTarget.value) })}>
      <option value="green">绿色</option><option value="blue">蓝色</option><option value="magenta">品红</option>
    </Select>}</Field>
    {amounts.map(([key, label]) => <EffectRange key={key} label={label} min={1} max={1000} disabled={disabled}
      value={effect[key]} onChange={value => onChange({ ...effect, [key]: value })} />)}
  </>;
}

function LumaControls({ effect, disabled, onChange }: EffectProps<'luma'>): JSX.Element {
  const amounts = [
    ['min', '最低亮度', 0, effect.max], ['max', '最高亮度', effect.min, 1],
    ['minSmooth', '暗部羽化', 0, 1], ['maxSmooth', '亮部羽化', 0, 1]
  ] as const;
  return <>{amounts.map(([key, label, min, max]) => <EffectRange key={key} label={label} min={min * 100} max={max * 100}
    disabled={disabled} value={effect[key] * 100} onChange={value => onChange({ ...effect, [key]: value / 100 })} />)}</>;
}

function EffectRange({ label, min, max, value, disabled, onChange }: {
  label: string; min: number; max: number; value: number; disabled: boolean; onChange: (value: number) => void;
}): JSX.Element {
  return <Field stacked label={label}>{field => <input {...field} type="range" min={min} max={max}
    disabled={disabled} value={Math.round(value)} onChange={event => onChange(event.currentTarget.valueAsNumber)} />}</Field>;
}
