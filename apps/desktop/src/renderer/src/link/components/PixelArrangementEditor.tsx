import { useState } from 'react';
import { ChevronUp, ChevronDown, Eye, EyeOff, Trash2 } from 'lucide-react';
import { pixelMaterialSchema, type DeskScene, type PixelCue, type PixelLayer, type PixelMaterial } from '@tb/schema';
import { Button, Dialog, IconButton, Select, TextInput } from '../ui';
import { pixelEffects } from '../view-models/pixel-materials';
import { pixelBlendNames } from './PixelMaterialFields';

type Props = { left: DeskScene; right: DeskScene; duration: number; cue?: PixelCue | undefined;
  close: () => void; save: (material: PixelMaterial) => void };

export function PixelArrangementEditor({ left, right, duration, cue, close, save }: Props) {
  const [name, setName] = useState(cue?.name ?? '分轨灯效');
  const [layers, setLayers] = useState<PixelLayer[]>(() => cue?.layers ?? []);
  const [error, setError] = useState('');
  function append(scene: DeskScene) {
    const { sceneName, script, layers: children, ...paint } = scene;
    setLayers(rows => [...rows, { ...paint, label: sceneName || pixelEffects[paint.effect], postScript: script, mixLayers: children,
      blend: 'normal', opacity: 1, timing: {startMs: 0, durationMs: duration} }]);
  }
  function update(index: number, patch: Partial<PixelLayer>) {
    setLayers(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  function move(index: number, to: number) {
    setLayers(rows => {
      const next = rows.slice();
      next.splice(to,0,...next.splice(index,1));
      return next;
    });
  }
  function commit() {
    try {
      if (!layers.length) throw new Error('请先添加一个场景');
      const end = Math.max(...layers.map(layer => layer.timing ? layer.timing.startMs + layer.timing.durationMs : cue?.durationMs ?? duration));
      // A split or trimmed parent retains its own playback window.
      const durationMs = cue?.sourceDurationMs !== undefined ? cue.durationMs : end;
      const material = pixelMaterialSchema.parse({ effect: 'solid', color: '#000000', secondColor: '#000000', periodMs: 1000,
        ...cue && pixelMaterialSchema.strip().parse(cue), name, durationMs, layers });
      save(material); close();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <Dialog title="分轨编排" onClose={close} size="lg" actions={<>
    <Button variant="ghost" onClick={close}>取消</Button>
    <Button variant="primary" disabled={!layers.length || !name.trim()} onClick={commit}>{cue ? '保存片段' : '放入节目时间线'}</Button></>}>
    <label>片段名称<TextInput value={name} onChange={e => setName(e.target.value)} /></label>
    <p>从片段起点计时。重叠时，下面一轨按所选方式叠在上面一轨的画面上。</p>
    <Button onClick={() => append(left)}>添加左路场景</Button> <Button onClick={() => append(right)}>添加右路场景</Button>
    <table><thead><tr>{['轨道', '起点（毫秒）', '时长（毫秒）', '混合方式', ''].map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{layers.map((row, i) => <tr key={i}><td>{i + 1} · {row.label}</td>
        {(['startMs','durationMs'] as const).map(key => <td key={key}><TextInput type="number" aria-label={'第 ' + (i + 1) + ' 轨' + (key === 'startMs' ? '起点' : '时长')}
          min={key === 'startMs' ? 0 : 1} max={86400000} value={row.timing?.[key] ?? (key === 'startMs' ? 0 : cue?.durationMs ?? duration)}
          onChange={e => update(i, { timing: { startMs: 0, durationMs: duration, ...row.timing, [key]: Number(e.target.value) } })} /></td>)}
        <td><Select value={row.blend} onChange={e => update(i, { blend: e.target.value as PixelLayer['blend'] })}>{Object.entries(pixelBlendNames).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</Select></td>
        <td><IconButton size="sm" label={'第 '+(i+1)+' 轨上移'} icon={ChevronUp} disabled={i===0} onClick={()=>move(i,i-1)} />
          <IconButton size="sm" label={'第 '+(i+1)+' 轨下移'} icon={ChevronDown} disabled={i===layers.length-1} onClick={()=>move(i,i+1)} />
          <IconButton size="sm" label={(row.hidden?'显示':'隐藏')+'第 '+(i+1)+' 轨'} icon={row.hidden?EyeOff:Eye} onClick={()=>update(i,{hidden:!row.hidden})} />
          <IconButton size="sm" label={'移除第 '+(i+1)+' 轨'} icon={Trash2} onClick={() => setLayers(rows => rows.filter((_, n) => n !== i))} /></td></tr>)}</tbody></table>
    {error && <p role="alert">{error}</p>}
  </Dialog>;
}
