import { useEffect, useMemo, useRef, useState } from 'react';
import { groupPixel, pixelChannelOrders, pixelStageSchema, type PixelGroup, type PixelStage, type PixelTrack } from '@tb/schema';
import { importMadrixPatch, madrixPatchDefaults } from '../view-models/madrix-patch';
import { useIntegrationStore } from '../stores/integration-store';
import { groupDestination, resolvePixelStage } from '@tb/core/link';
import { Button, Dialog, Select, TextInput } from '../ui';
import { usePixelWallAudition } from './usePixelWallAudition';
import { NumberField } from './PixelMaterialFields';
import './pixel-stage-editor.css';

const fixtureTemplates: { name: string; width: number; height: number; channels: PixelGroup['channels']; layout: PixelGroup['layout'] }[] = [
  { name: 'RGB 单像素', width: 1, height: 1, channels: 'RGB', layout: 'rows' },
  { name: 'RGBW 单像素', width: 1, height: 1, channels: 'RGBW', layout: 'rows' },
  { name: 'RGB 灯条 · 16 像素', width: 16, height: 1, channels: 'RGB', layout: 'rows' },
  { name: 'RGBW 灯条 · 16 像素', width: 16, height: 1, channels: 'RGBW', layout: 'rows' },
  { name: 'RGB 灯板 · 8 × 8', width: 8, height: 8, channels: 'RGB', layout: 'snakeRows' },
  { name: 'RGB 灯板 · 16 × 16', width: 16, height: 16, channels: 'RGB', layout: 'snakeRows' }
];
function newGroup(width: number, height: number): PixelGroup {
  return { id: crypto.randomUUID(), name: '主灯箱', x: 0, y: 0, width, height, port: 1, universe: 1, channel: 1,
    channels: 'RGB', layout: 'rows', reverse: false };
}
function GroupAddress({ group }: { group: PixelGroup }) {
  const destination = useIntegrationStore(state => state.profile?.pixelDestination);
  const last = groupPixel(group, group.width * group.height - 1);
  if (!destination) return <p>尾灯 · 端口 {group.port} · 第 {last.universe} 域 · DMX 地址 {last.channel}–{last.channel + group.channels.length - 1}。可在灯箱输出设置中绑定接收器。</p>;
  try {
    const route = groupDestination(group, destination);
    const base = route.artNetAddress ?? route.universe;
    return <p>端口 {group.port} · {route.artNetAddress === undefined ? 'sACN' : 'Art-Net'} · {route.address} · 首灯 U{base + group.universe - 1}/{group.channel} · 尾灯 U{base + last.universe - 1}/{last.channel}–{last.channel + group.channels.length - 1}</p>;
  } catch (reason) {
    return <p role="status">{reason instanceof Error ? reason.message : String(reason)}</p>;
  }
}

type Props = { imported?: PixelStage | undefined; stage: PixelStage | undefined; track: PixelTrack; itemId: string; disabled: boolean;
  save: (stage: PixelStage, original: PixelStage | undefined) => void; close: () => void };
export function PixelStageEditor({ imported, stage, itemId, track, disabled, save, close }: Props) {
  const [original] = useState(stage);
  const [draft, setDraft] = useState<PixelStage>(() => imported ?? original ?? { width: track.width, height: track.height,
    groups: [newGroup(track.width, track.height)] });
  const [fixture, setFixture] = useState(0), [quantity, setQuantity] = useState(1);
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null);
  const [selected, select] = useState(draft.groups[0]!.id);
  const group = draft.groups.find(entry => entry.id === selected)!;
  const [importOptions, configure] = useState(madrixPatchDefaults);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [test, setTest] = useState<'first' | 'last' | 'run' | 'red' | 'green' | 'blue'>('first');
  const wall = usePixelWallAudition(itemId, !disabled);
  const locked = reading || disabled || wall.active || wall.pending;
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const parsed = useMemo(() => pixelStageSchema.safeParse(draft), [draft]);
  const layout = useMemo(() => wall.active && parsed.success ? resolvePixelStage({ width: draft.width, height: draft.height, useStage: true, cues: [] }, parsed.data) : null, [draft.width, draft.height, parsed, wall.active]);
  const { active, draw } = wall;
  useEffect(() => {
    if (!active || !layout) return;
    let at = 0;
    const paint = () => {
      const count = group.width * group.height;
      const single = test === 'first' || test === 'last' || test === 'run';
      const point = groupPixel(group, test === 'last' ? count - 1 : at++ % count);
      draw(layout, { id: group.id, name: '识别 · ' + group.name, startMs: 0, durationMs: 1000, periodMs: 1000,
        effect: 'solid', color: test === 'red' ? '#ff0000' : test === 'green' ? '#00ff00' : test === 'blue' ? '#0000ff' : '#ffffff',
        secondColor: '#000000', brightness: 0.12, targetGroup: group.id,
        ...(single ? { paintRect: { x: point.x, y: point.y, width: 1, height: 1 } } : {}) }, 0, 0);
    };
    paint();
    if (test !== 'run') return;
    const timer = setInterval(paint, 180);
    return () => clearInterval(timer);
  }, [active, draw, layout, group, test]);
  function update(patch: Partial<PixelGroup>) {
    setDraft(old => ({ ...old, groups: old.groups.map(entry => entry.id === selected ? { ...entry, ...patch } : entry) }));
    setError('');
  }
  function append(source: PixelGroup, count: number, contiguous: boolean) {
    if (!Number.isInteger(count) || count < 1 || count + draft.groups.length > 512) { setError('请核对数量，每个舞台最多容纳 512 个灯组'); return; }
    const groups = draft.groups.slice();
    let width = draft.width, height = draft.height;
    for (let i = 0; i < count; i++) {
      let y = Math.max(...groups.map(entry => entry.y + entry.height)), x = 0;
      if (y + source.height > 512) {
        x = Math.max(...groups.map(entry => entry.x + entry.width)); y = 0;
        if (x + source.width > 512) { setError('舞台边缘没有空位，请先缩小或移动灯组'); return; }
      }
      let tail = 0;
      for (const entry of groups.filter(other => other.port === source.port)) {
        const end = groupPixel(entry, entry.width * entry.height - 1);
        tail = Math.max(tail, (end.universe - 1) * 512 + end.channel + entry.channels.length - 1);
      }
      let universe = Math.floor(tail / 512) + 1, channel = tail % 512 + 1;
      if ((!contiguous && channel > 1) || channel + source.channels.length - 1 > 512) { universe++; channel = 1; }
      const next = { ...source, id: crypto.randomUUID(), name: count > 1 ? source.name + ' ' + (i + 1) : source.name, x, y, universe, channel };
      groups.push(next); width = Math.max(width, x + next.width); height = Math.max(height, y + next.height);
    }
    const candidate = pixelStageSchema.safeParse({ width, height, groups });
    if (!candidate.success) { setError(candidate.error.issues[0]?.message ?? '请核对灯组位置和地址'); return; }
    setDraft(candidate.data); select(groups[draft.groups.length]!.id); setError('');
  }
  return <Dialog title="舞台配灯" size="lg" onClose={close} actions={<Button variant="primary" disabled={locked || !parsed.success}
    onClick={() => { try { save(draft, original); close(); } catch (reason) { setError(String(reason)); } }}>保存舞台并用于本首歌</Button>}>
    <div className="pixel-stage-editor">
      <details><summary>从 MADRIX 导入配灯</summary>
        <p>在原软件按 F3，选择 File → Export Fixture List → Export To CSV。导入前按原设备核对颜色顺序。</p>
        <fieldset className="pixel-stage-fields" disabled={locked}>
          <label>坐标起点<Select value={importOptions.origin} onChange={e => configure({ ...importOptions, origin: e.target.value === '0' ? 0 : 1 })}>
            <option value="0">从 0 开始（原厂导出）</option><option value="1">从 1 开始</option></Select></label>
          <NumberField label="MADRIX 首域" value={importOptions.firstUniverse} min={1} max={63999} change={firstUniverse => configure({ ...importOptions, firstUniverse })} />
          <NumberField label="导入到端口" value={importOptions.port} min={1} max={256} change={port => configure({ ...importOptions, port })} />
          {(['rgb', 'rgbw'] as const).map(key => <label key={key}>{key.toUpperCase()} 灯序<Select value={importOptions[key]}
            onChange={e => configure({ ...importOptions, [key]: e.target.value })}>{pixelChannelOrders.filter(order => order.length === key.length)
              .map(order => <option key={order}>{order}</option>)}</Select></label>)}
          <label>读取配灯清单<input type="file" accept=".csv" onChange={event => {
            const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
            if (file.size > 32 * 1024 * 1024) { setError('请选择小于 32 MB 的配灯清单'); return; }
            setReading(true); setError('');
            void file.text().then(text => {
              const loaded = importMadrixPatch(text, importOptions);
              setDraft(loaded); select(loaded.groups[0]!.id);
            }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))).finally(() => setReading(false));
          }} /></label>
        </fieldset><p>读取后先预览，保存时替换工程舞台。控制器 IP 和输出协议在本机设备设置中填写。</p>
      </details>
      <div className="pixel-stage-toolbar">
        <NumberField label="舞台宽" min={1} max={512} value={draft.width} change={width => { if (!locked) setDraft({ ...draft, width }); }} />
        <NumberField label="舞台高" min={1} max={512} value={draft.height} change={height => { if (!locked) setDraft({ ...draft, height }); }} />
        <Button disabled={locked} onClick={() => append({ ...newGroup(Math.min(8, draft.width), 1), name: '灯条 ' + (draft.groups.length + 1) }, 1, false)}>添加灯条</Button>
        <Button disabled={locked} onClick={() => append({ ...group, name: group.name + ' 副本' }, 1, false)}>复制灯组</Button>
      </div>
      <details><summary>灯具库与批量配灯</summary><fieldset className="pixel-stage-fields" disabled={locked || !parsed.success}>
        <label>灯具类型<Select value={fixture} onChange={e => setFixture(Number(e.target.value))}>
          {fixtureTemplates.map((entry, i) => <option key={entry.name} value={i}>{entry.name}</option>)}</Select></label>
        <NumberField label="添加数量" min={1} max={512 - draft.groups.length} value={quantity} change={setQuantity} />
        <Button onClick={() => { const next = fixtureTemplates[fixture]!; append({ ...newGroup(next.width, next.height), ...next, port: group.port }, quantity, true); }}>连续编址并添加</Button>
      </fieldset></details>
      <details><summary>配灯地址表 · {draft.groups.length} 组</summary><table className="lamp-address-table">
        <thead><tr>{['灯组', '尺寸', '灯序', '端口', '首地址', '尾地址'].map(name => <th key={name}>{name}</th>)}</tr></thead>
        <tbody>{draft.groups.map(entry => { const end = groupPixel(entry, entry.width * entry.height - 1); return <tr key={entry.id}>
          <td><Button disabled={locked} size="sm" variant="ghost" onClick={() => select(entry.id)}>{entry.name}</Button></td>
          <td>{entry.width} × {entry.height}</td><td>{entry.channels}</td><td>{entry.port}</td>
          <td>{entry.universe} / {entry.channel}</td><td>{end.universe} / {end.channel + entry.channels.length - 1}</td></tr>; })}</tbody>
      </table></details>
      <div ref={canvas} className="pixel-stage-map" aria-label="舞台灯位图">
        {draft.groups.map(entry => <button type="button" key={entry.id} disabled={locked} aria-pressed={entry.id === selected}
          style={{ left: (moving?.id === entry.id ? moving.x : entry.x) / draft.width * 100 + '%', top: (moving?.id === entry.id ? moving.y : entry.y) / draft.height * 100 + '%',
            width: entry.width / draft.width * 100 + '%', height: entry.height / draft.height * 100 + '%' }}
          onClick={() => select(entry.id)} onPointerDown={event => {
            select(entry.id); event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, left: entry.x, top: entry.y };
          }} onPointerMove={event => {
            const start = drag.current, bounds = canvas.current?.getBoundingClientRect();
            if (!start || !bounds || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            setMoving({ id: entry.id, x: Math.max(0, Math.min(draft.width - entry.width, start.left + Math.round((event.clientX - start.x) / bounds.width * draft.width))),
              y: Math.max(0, Math.min(draft.height - entry.height, start.top + Math.round((event.clientY - start.y) / bounds.height * draft.height))) });
          }} onPointerUp={() => { if (moving?.id === entry.id) update({ x: moving.x, y: moving.y }); setMoving(null); }}
          onLostPointerCapture={() => { drag.current = null; setMoving(null); }}>{entry.name}</button>)}
      </div>
      <fieldset disabled={locked} className="pixel-stage-fields">
        <label>灯组<Select value={selected} onChange={e => select(e.target.value)}>{draft.groups.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</Select></label>
        <label>灯组名称<TextInput value={group.name} onChange={e => update({ name: e.target.value })} /></label>
        {([['x', '左边距', 0, 511], ['y', '上边距', 0, 511], ['width', '每行灯数', 1, 512], ['height', '行数', 1, 512],
          ['port', '输出端口', 1, 256], ['universe', '端口内第几个域', 1, 63999], ['channel', 'DMX 起始地址', 1, 512]] as const)
          .map(([key, label, min, max]) => <NumberField key={key} label={label} min={min} max={max} value={group[key]} change={n => update({ [key]: n })} />)}
        <label>接线方式<Select value={group.layout} onChange={e => update({ layout: e.target.value as PixelGroup['layout'] })}>
          <option value="rows">逐行</option><option value="snakeRows">逐行蛇形</option><option value="columns">逐列</option><option value="snakeColumns">逐列蛇形</option>
        </Select></label>
        <label>灯色顺序<Select value={group.channels} onChange={e => update({ channels: e.target.value as PixelGroup['channels'] })}>
          {pixelChannelOrders.map(value => <option key={value}>{value}</option>)}</Select></label>
        <Button aria-pressed={group.reverse} onClick={() => update({ reverse: !group.reverse })}>翻转首尾</Button>
        <Button disabled={draft.groups.length < 2} onClick={() => {
          const groups = draft.groups.filter(entry => entry.id !== selected); setDraft({ ...draft, groups }); select(groups[0]!.id);
        }}>移除灯组</Button>
      </fieldset>
      {parsed.success ? <GroupAddress group={group} />
        : <p role="alert">{parsed.error.issues[0]?.message}</p>}
      <div className="pixel-stage-toolbar"><label>识别方式<Select value={test} onChange={e => setTest(e.target.value as typeof test)}>
        <option value="first">首灯</option><option value="last">尾灯</option><option value="run">顺序跑灯</option>
        <option value="red">红色</option><option value="green">绿色</option><option value="blue">蓝色</option></Select></label>
        <Button disabled={reading || disabled || wall.pending || !parsed.success} onClick={wall.toggle}>{active ? '停止识别' : '低亮度识别这组灯'}</Button></div>
      <p>试灯会接管已分配的专用域。保存后，使用本舞台的歌曲会一起更新。</p>
      {wall.message && <p role={wall.failed ? 'alert' : 'status'}>{wall.message}</p>}{error && <p role="alert">{error}</p>}
    </div>
  </Dialog>;
}
