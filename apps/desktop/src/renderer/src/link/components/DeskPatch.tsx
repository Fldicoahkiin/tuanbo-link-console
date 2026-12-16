import { useState, useRef } from 'react';
import { useDragSession } from './useDragSession';
import { deskAttributes, type DeskProfile, type DeskFixture, type LightingDesk } from '@tb/schema';
import { deskLabels, patchDesk, type DeskFrame } from '@tb/core/link';
import { Button, Select, TextInput } from '../ui';
import { importDeskLibrary } from '../view-models/desk-library';

export type DeskEdit = { rig: LightingDesk; save: (rig: LightingDesk) => void; fail: (error: unknown) => void; locked: boolean };
export type DeskSelection = { ids: string[]; select: (ids: string[]) => void };
function Field({ name, initial, commit }: { name: string; initial: number | string; commit: (value: string) => void }) {
  return <label>{name}<TextInput type={typeof initial === 'string' ? 'text' : 'number'} step="any" key={initial} defaultValue={initial} onBlur={e => {
    const value = e.currentTarget.value.trim();
    if (value && value !== String(initial)) commit(value);
    e.currentTarget.value = String(initial);
  }} /></label>;
}
export function DeskPatch({ rig, save, fail, locked, select, ids, children }: DeskEdit & DeskSelection & { children?: React.ReactNode }) {
  const [index, setIndex] = useState(3), [count, setCount] = useState(1), [u, domain] = useState(1), [addr, setAddr] = useState(1), [group, setGroup] = useState('顶光');
  const profile = rig.profiles[index] ?? rig.profiles[0]!;
  const change = (f: DeskFixture, patch: Partial<DeskFixture>) => save({ ...rig, fixtures: rig.fixtures.map(g => f === g ? { ...f, ...patch } : g) });
  return <fieldset className="dmx-list" disabled={locked}>{children}<div className="dmx-row">
    <Field name="舞台宽度 m" initial={rig.width} commit={v => save({ ...rig, width: Number(v) })} />
    <Field name="舞台进深 m" initial={rig.depth} commit={v => save({ ...rig, depth: Number(v) })} />
    <span>域 1–32 · 每域 512 个地址</span>
  </div><div className="dmx-row">
      <Select width="auto" aria-label="灯型" value={rig.profiles.indexOf(profile)} onChange={e => setIndex(+e.target.value)}>{rig.profiles.map((p, i) => <option key={p.id} value={i}>{p.name}</option>)}</Select>
      <label>灯组<TextInput value={group} onChange={e => setGroup(e.target.value)} /></label>
      {([['域', u, domain], ['首地址', addr, setAddr], ['台数', count, setCount]] as const).map(([name, value, set]) =>
        <label key={name}>{name}<TextInput type="number" min={1} value={value} onChange={e => set(+e.target.value)} /></label>)}
      <Button variant="primary" onClick={() => { try { save(patchDesk(rig, profile.id, group, u, addr, count)); } catch (e) { fail(e); } }}>连续配接</Button>
      <Button variant="secondary" disabled={!ids.length} onClick={() => {
        save({ ...rig, fixtures: rig.fixtures.filter(f => !ids.includes(f.id)), scenes: rig.scenes.map(s => ({ ...s, layers: s.layers.map(l => ({ ...l, fixtures: l.fixtures.filter(id => !ids.includes(id)) })).filter(l => l.fixtures.length) })).filter(s => s.layers.length) });
        select([]);
      }}>移除选灯</Button>
    </div><div className="dmx-table">{rig.fixtures.map(f =>
      <div className="dmx-row" key={f.id}>
        <Button size="sm" variant="secondary" aria-pressed={ids.includes(f.id)} onClick={() => select(ids.includes(f.id) ? ids.filter(id => id !== f.id) : [...ids, f.id])}>{f.id}</Button>
        <Select width="auto" aria-label={'灯型 ' + f.id} value={f.profile} onChange={e => change(f, { profile: e.target.value })}>{rig.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Field name="灯组" initial={f.group} commit={v => change(f, { group: v })} />
        {([['universe', '域'], ['address', '地址'], ['x', '左右'], ['y', '前后'], ['z', '高度'], ['yaw', '朝向'], ['pitch', '俯仰']] as const).map(([key, name]) =>
          <Field key={key} name={name} initial={f[key]} commit={v => change(f, { [key]: Number(v) })} />)}
        <Button size="sm" variant="secondary" onClick={() => change(f, { hanging: !f.hanging })}>{f.hanging ? '吊挂' : '坐地'}</Button>
      </div>)}</div></fieldset>;
}
export function DeskLibrary({ rig, save, fail, locked }: DeskEdit) {
  const [index, setIndex] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const profile = rig.profiles[index] ?? rig.profiles[0]!;
  const update = (patch: Partial<DeskProfile>) => save({ ...rig, profiles: rig.profiles.map(p => p === profile ? { ...p, reviewed: false, ...patch } : p) });
  const edit = (i: number, patch: Partial<DeskProfile['channels'][number]>) => update({ channels: profile.channels.map((c, n) => i === n ? { ...c, ...patch } : c) });
  return <fieldset className="dmx-list" disabled={locked}><div className="dmx-row">
    <Select width="auto" aria-label="灯库模式" value={rig.profiles.indexOf(profile)} onChange={e => setIndex(+e.target.value)}>{rig.profiles.map((p, i) => <option value={i} key={p.id}>{p.name}</option>)}</Select>
    <input hidden type="file" ref={file} accept=".qxf,.xml,.gdtf,.d4,.r20" aria-label="灯库文件" onChange={e => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      if (f.size > 16 * 1024 * 1024) { fail('灯库不能超过 16 MB'); return; }
      void f.arrayBuffer().then(data => {
        const profiles = importDeskLibrary(f.name, new Uint8Array(data)); save({ ...rig, profiles: [...rig.profiles, ...profiles] }); setIndex(rig.profiles.length);
      }).catch(fail);
    }} />
    <Button variant="secondary" onClick={() => file.current?.click()}>导入灯库</Button>
    <Button variant="secondary" onClick={() => { save({ ...rig, profiles: [...rig.profiles, { ...profile, id: crypto.randomUUID(), name: profile.name + ' 副本', reviewed: false }] }); setIndex(rig.profiles.length); }}>复制灯型</Button>
    <span>GDTF / MA XML / Titan D4 / QXF / R20</span>
  </div>
    <div className="dmx-row">
      <Field name="灯型名称" initial={profile.name} commit={name => update({ name })} />
      <Field name="水平 °" initial={profile.panRange} commit={v => update({ panRange: +v })} />
      <Field name="俯仰 °" initial={profile.tiltRange} commit={v => update({ tiltRange: +v })} />
      <Field name="口径 m" initial={profile.aperture} commit={v => update({ aperture: +v })} />
      <Button variant={profile.reviewed ? 'secondary' : 'primary'} disabled={profile.reviewed} onClick={() => update({ reviewed: true })}>{profile.reviewed ? '已确认' : '确认映射与锁定值'}</Button>
    </div>
    <p>按灯具说明书核对每个地址。开泡、光闸和固定值始终按右侧数值输出，黑场也保留。</p>
    {profile.channels.map((ch, i) => <div key={i} className="dmx-row"><span>{i + 1} · {ch.name}</span>
      <Select width="auto" aria-label={'地址用途 ' + (i + 1)} value={ch.attribute} onChange={e => edit(i, { attribute: deskAttributes[e.target.selectedIndex]! })}>
        {deskAttributes.map(a => <option key={a} value={a}>{deskLabels[a]}</option>)}
      </Select>{['lamp', 'shutter', 'unused'].includes(ch.attribute) ? <Field name="锁定值" initial={ch.home} commit={v => edit(i, { home: +v })} /> :
        <Button size="sm" variant="secondary" aria-pressed={ch.invert} onClick={() => edit(i, { invert: !ch.invert })}>反向</Button>}
      <Button size="sm" variant="ghost" disabled={profile.channels.length === 1} onClick={() => update({ channels: profile.channels.filter(c => c !== ch) })}>移除</Button>
    </div>)}
    <Button variant="secondary" onClick={() => update({ channels: [...profile.channels, { attribute: 'unused', name: '自定义', home: 0, invert: false }] })}>增加地址</Button>
  </fieldset>;
}

export function DeskPlot({ rig, save, locked, ids, select, frame }: DeskEdit & DeskSelection & { frame: DeskFrame }) {
  const { drag, begin, update: move, end, lostCapture } = useDragSession<{ id: string; x: number; y: number }>();
  return <div className="dmx-plot">
    <svg viewBox="0 0 600 400" aria-label="舞台平面图" onPointerMove={e => {
      if (!drag || locked) return;
      const matrix = e.currentTarget.getScreenCTM(); if (!matrix) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
      move({ ...drag, x: Math.round(Math.max(-.5, Math.min(.5, p.x / 600 - .5)) * rig.width * 10) / 10, y: Math.round(Math.max(-.5, Math.min(.5, .5 - p.y / 400)) * rig.depth * 10) / 10 });
    }} onPointerUp={() => {
      if (drag && !locked) {
        const f = rig.fixtures.find(l => l.id === drag.id);
        if (f && (drag.x !== f.x || drag.y !== f.y)) save({ ...rig, fixtures: rig.fixtures.map(l => l === f ? { ...l, x: drag.x, y: drag.y } : l) });
      } end();
    }} onPointerCancel={end} onLostPointerCapture={lostCapture}>
      {Array.from({ length: 11 }, (_, i) => <path key={i} d={'M' + i * 60 + ' 0v400 M0 ' + i * 40 + 'h600'} stroke="var(--color-border)" />)}
      {frame.lamps.map(({ fixture: f, values: v }) => {
        const pos = drag?.id === f.id ? drag : f;
        return <g key={f.id} transform={'translate(' + (300 + pos.x / rig.width * 600) + ' ' + (200 - pos.y / rig.depth * 400) + ')'} onPointerDown={e => {
          select(e.ctrlKey || e.shiftKey ? ids.includes(f.id) ? ids.filter(id => id !== f.id) : [...ids, f.id] : [f.id]);
          if (!locked) begin(e, { id: f.id, x: f.x, y: f.y });
        }}>
          <title>{f.group} · {f.id} · {f.universe}.{f.address}</title>
          <circle r="19" fill={'rgb(' + [v.red, v.green, v.blue].map(c => Math.round(c * v.brightness * 255)).join(',') + ')'} stroke={ids.includes(f.id) ? 'var(--color-accent)' : 'var(--color-text-secondary)'} strokeWidth={ids.includes(f.id) ? 5 : 2} />
          <text textAnchor="middle" dy="6" fill={v.brightness * (v.green * .7 + v.red * .3) > .46 ? 'var(--color-canvas)' : 'var(--color-on-accent)'}>{f.id}</text></g>;
      })}
    </svg><span>观众席 · 拖动灯位，按 Ctrl 多选</span>
  </div>;
}
