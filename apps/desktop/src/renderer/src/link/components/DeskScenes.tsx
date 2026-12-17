import { deskGroups, type DeskArrangement } from '@tb/core/link';
import { useState } from 'react';
import { deskDefault, deskEffects, deskSupports, deskToggle } from '@tb/core/link';
import type { DeskLook, DmxLive } from '@tb/schema';
import type { DeskEdit, DeskSelection } from './DeskPatch';
import { Button, Select, TextInput } from '../ui';

export type DeskMix = { live: DmxLive; mix: (live: DmxLive) => void };
type Props = DeskMix & DeskEdit & DeskSelection;
type DraftSlots = { draft: DeskArrangement; current: number; focus: (index: number) => void };
export function DeskScenes({ rig, save, locked, live, mix, ids, select, fail, preview }: Props & { preview?: DraftSlots | undefined }) {
  const [bank, setBank] = useState(0), [target, setTarget] = useState<number | null>(null), [name, rename] = useState('');
  const [layer, setLayer] = useState<number | null>(null);
  const scene = rig.scenes.find(s => s.slot === target);
  if (layer !== null && !scene?.layers[layer]) setLayer(null);
  const store = (append: boolean) => {
    if (scene && !append && !live.programmer) {
      save({ ...rig, scenes: rig.scenes.map(s => s === scene ? { ...s, name: name.trim() || s.name } : s) });
      return;
    }
    if (target === null || !ids.length) { fail('请先选择灯具和场景格'); return; }
    const look = { ...live.programmer ?? deskDefault, fixtures: ids };
    const layers = append && scene ? [...scene.layers, look] : scene && layer !== null ? scene.layers.map((l, i) => i === layer ? look : l) : [look];
    const next = { slot: target, name: name.trim() || scene?.name || '场景 ' + (target + 1), layers };
    save({ ...rig, scenes: [...rig.scenes.filter(s => s.slot !== target), next] });
  };
  const cells = preview?.draft.rig.scenes ?? rig.scenes;
  return <div className="dmx-scenes" data-preview={!!preview}>
    {!preview && <div className="dmx-row">{['单场景', '叠加区'].map((title, i) => <Button key={title} size="sm" variant="secondary" aria-pressed={bank === i} onClick={() => { setBank(i); setTarget(null); rename(''); }}>{title}</Button>)}
      <Button size="sm" variant="ghost" onClick={() => mix({ ...live, programmer: null, base: null, overlays: [], follow: false })}>全部释放</Button>
      <label>BPM<TextInput type="number" min={20} max={400} key={live.bpm} defaultValue={live.bpm} onBlur={e => {
        const bpm = +e.target.value;
        if (bpm >= 20 && bpm <= 400) mix({ ...live, bpm }); else e.target.value = String(live.bpm);
      }} /></label></div>}
    <div className="dmx-grid">{Array.from({ length: 24 }, (_, i) => {
      const slot = preview ? i : i + bank * 24, s = cells.find(v => v.slot === slot);
      const first = preview?.draft.rows.findIndex(row => row.slot === slot) ?? -1;
      return <Button key={slot} variant="secondary" size="sm" title={preview ? (first < 0 ? '草稿未使用' : '定位到 ' + s?.name) : s?.name ?? '选择空格'}
        disabled={!!preview && first < 0} data-selected={!preview && slot === target} data-proposed={preview?.draft.added.some(v => v.slot === slot)}
        aria-pressed={preview ? preview.draft.rows[preview.current]?.slot === slot : live.base === slot || live.overlays.includes(slot)}
        style={s ? { borderTopColor: s.layers[0]!.color } : undefined}
        onClick={() => {
          if (preview) { preview.focus(first); return; }
          setTarget(slot); setLayer(null); rename(s?.name ?? ''); if (s) mix(deskToggle(live, slot));
        }}>
        <small>{slot + 1}</small><span>{s?.name ?? '空'}</span></Button>;
    })}</div>
    {!preview && <div className="dmx-row"><TextInput disabled={locked || target === null} aria-label="场景名称" value={name} placeholder="先选场景格" maxLength={100} onChange={e => rename(e.target.value)} />
      <Button size="sm" variant="secondary" disabled={locked || target === null || (!ids.length && (!scene || !!live.programmer))} onClick={() => store(false)}>{scene ? !live.programmer ? '改名' : layer !== null ? '更新第 ' + (layer + 1) + ' 层' : '覆盖' : '记录'}</Button>
      <Button size="sm" variant="secondary" disabled={locked || !scene || !ids.length} onClick={() => store(true)}>追加选灯</Button>
      <Button size="sm" variant="ghost" disabled={locked || !scene} onClick={() => { if (save({ ...rig, scenes: rig.scenes.filter(s => s !== scene) })) { rename(''); setLayer(null); } }}>移除</Button>
    </div>}
    {!preview && scene && <div className="dmx-row"><Select width="auto" aria-label="场景分层" value={layer ?? ''} onChange={e => {
      if (e.target.value === '') { setLayer(null); return; }
      const index = Number(e.target.value), l = scene.layers[index]!;
      setLayer(index); select(l.fixtures); mix({ ...live, programmer: l });
    }}><option value="">编辑分层</option>{scene.layers.map((l, i) => <option key={i} value={i}>第 {i + 1} 层 · {l.fixtures.length} 台</option>)}</Select>
      {layer !== null && scene.layers.length > 1 && <Button size="sm" variant="ghost" disabled={locked} onClick={() => {
        if (save({ ...rig, scenes: rig.scenes.map(s => s === scene ? { ...s, layers: s.layers.filter((_, i) => i !== layer) } : s) })) setLayer(null);
      }}>移除这层</Button>}</div>}
  </div>;
}
export function DeskProgrammer({ live, mix, ids, select, rig, preview }: Props & { preview?: DeskLook | undefined }) {
  const [category, filter] = useState('全部');
  const selected = new Set(rig.fixtures.filter(f => ids.includes(f.id)).map(f => f.profile));
  const profiles = rig.profiles.filter(p => selected.has(p.id));
  const allowed = deskEffects.filter(e => (category === '全部' || category === e.group) && profiles.some(p => deskSupports(p, e.id)));
  const look = preview ?? live.programmer ?? rig.scenes.find(s => s.slot === live.base)?.layers.at(-1) ?? deskDefault;
  const change = (patch: Partial<DeskLook>) => mix({ ...live, programmer: { ...look, fixtures: ids, ...patch } });
  return <div className="dmx-programmer"><div className="dmx-row">
    <strong>选灯 {ids.length}</strong><Button size="sm" variant="secondary" onClick={() => select(rig.fixtures.map(f => f.id))}>全选</Button>
    <Button size="sm" variant="ghost" onClick={() => select([])}>清空</Button>
    <Button size="sm" variant="ghost" disabled={!!preview || !live.programmer} onClick={() => mix({ ...live, programmer: null })}>释放调节</Button></div>
    <div className="dmx-row">{[...new Set(rig.fixtures.flatMap(deskGroups))].map(g => <Button key={g} variant="secondary" size="sm" onClick={() => select(rig.fixtures.filter(f => deskGroups(f).includes(g)).map(f => f.id))}>{g}</Button>)}</div>
    <fieldset disabled={!!preview || !ids.length}>
      <div className="dmx-row"><input aria-label="灯光颜色" type="color" value={look.color} onChange={e => change({ color: e.target.value })} />
        {['#ffffff', '#ffb458', '#ff3244', '#48dcff', '#6271ff', '#b77bff'].map(color => <Button aria-label={color} key={color} style={{ backgroundColor: color }} className="dmx-swatch" onClick={() => change({ color })} />)}</div>
      <div className="dmx-row"><Select width="auto" aria-label="效果分类" value={category} onChange={e => filter(e.target.value)}>
        {['全部', ...new Set(deskEffects.map(e => e.group))].map(g => <option key={g}>{g}</option>)}</Select>
        <Select aria-label="效果预设" value={look.effect} onChange={e => change({ effect: +e.target.value })}>
          <option value={0}>静态</option>
          {look.effect > 0 && !allowed.some(e => e.id === look.effect) && <option value={look.effect}>{deskEffects[look.effect - 1]?.name}</option>}
          {allowed.map(fx => <option key={fx.id} value={fx.id}>{fx.name}</option>)}
        </Select></div>
      {([['brightness', '亮度'], ['pan', '水平'], ['tilt', '俯仰'], ['zoom', '光束角'], ['speed', '速度'], ['spread', '相位差'], ['depth', '幅度'], ['strobe', '频闪'], ['prism', '棱镜'], ['gobo', '图案'], ['rotation', '旋转']] as const).map(([key, title]) =>
        <label className="dmx-fader" key={key}>{title}<input type="range" min={key === 'speed' ? .05 : key === 'spread' ? -4 : 0} max={key === 'speed' ? 8 : key === 'spread' ? 4 : 1} step=".01" value={look[key]} onChange={e => change({ [key]: +e.target.value })} /><output>{look[key].toFixed(2)}</output></label>)}
      {look.blades.map((value, i) => <label key={i} className="dmx-fader">{'上右下左'[i]}切<input type="range" min={0} max={1} step=".01" value={value} onChange={e => {
        const blades: DeskLook['blades'] = [...look.blades]; blades[i] = +e.target.value; change({ blades });
      }} /><output>{value.toFixed(2)}</output></label>)}
    </fieldset></div>;
}
