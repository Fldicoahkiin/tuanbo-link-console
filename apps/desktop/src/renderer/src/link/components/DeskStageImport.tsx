import { useMemo, useRef, useState } from 'react';
import { deskStageRows, importDeskStage, type DeskMapping } from '@tb/core/link';
import type { DeskStageSnapshot, LightingDesk } from '@tb/schema';
import { useShowGate } from '../stores/show-state-store';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select } from '../ui';

type Props = {
  rig: LightingDesk;
  locked: boolean;
  accept: (rig: LightingDesk, ids: string[]) => boolean;
  fail: (e: unknown) => void;
};
const batch = 32;
function StagePreview({ rig, locked, snapshot, accept, reset }: Props & { snapshot: DeskStageSnapshot; reset: () => void }) {
  const [base, setBase] = useState<0 | 1>(1);
  const [group, pick] = useState(0);
  const [page, at] = useState(0);
  const [ignored, exclude] = useState(new Set<string>());
  const [mapping, assign] = useState(new Map<string, DeskMapping>());
  const { model, station, inventory } = snapshot;
  const status = useMa2NetworkStatusStore(s => s.status);
  const changed = station && (status?.state !== 'connected' || status.connection !== station.connection);
  const rows = useMemo(() => deskStageRows(rig, inventory, base, model), [rig, inventory, model, base]);
  const groups = snapshot.inventory.candidates.filter(g => g.source === 'group' && g.group);
  const members = new Set(groups.find(g => g.group === group)?.ids);
  const visible = group ? rows.filter(row => members.has(row.source.id)) : rows;
  const selected = visible.filter(row => !row.reason && !ignored.has(row.id));
  const types = [...new Set(selected.map(row => row.type))];
  function update(type: string, patch: Partial<DeskMapping>) {
    assign(new Map(mapping).set(type, { profile: '', mount: '', ...mapping.get(type), ...patch }));
  }
  const preview = () => {
    try { return { next: importDeskStage(rig, selected, mapping) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  };
  const { next, error } = preview();
  return <section aria-label="核对 MA2 灯位">
    <div className="dmx-row">
      <strong>{station ? '当前 MA2 · ' + station.host : 'MA2 XML'} · {snapshot.show} · {rows.length} 台</strong>
      {model && <strong>＋ 本机 MA 3D · {model.show} · {model.fixtures.length} 台</strong>}
      <Select width="auto" aria-label="导入范围" value={group} onChange={e => { pick(+e.target.value); at(0); }}>
        <option value={0}>全部灯具</option>
        {groups.map(g => <option key={g.group} value={g.group}>G{g.group} · {g.name}（{g.ids.length}）</option>)}
      </Select>
      <Select width="auto" aria-label="绝对地址起点" value={base} onChange={e => setBase(e.target.value === '0' ? 0 : 1)}>
        <option value={1}>绝对地址 1 对应 1.001</option><option value={0}>绝对地址 0 对应 1.001</option>
      </Select>
      <Button size="sm" variant="ghost" onClick={reset}>取消导入</Button>
    </div>
    {changed && <p role="alert">MA2 连接已变化，请取消导入并重新读取。</p>}
    {inventory.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
    {model && <p>灯号、灯型和地址一致时，使用本机 MA 3D 的三维灯位，配接和灯组沿用当前控台。只导入下方勾选的灯。</p>}
    <p>{!groups.length && '未读到灯组。'}只给工程追加新灯，保留已有灯具和场景，不写回 MA2。
      请核对域和地址，按灯型选择安装方向。水平和俯仰从 0° 开始，导入后可在配接里调整。</p>
    <div className="dmx-stage-map">
      {types.map(type => <div className="dmx-row" key={type}><span>{type}</span>
        <Select width="auto" aria-label={type + ' 对应灯型'} value={mapping.get(type)?.profile ?? ''} onChange={e => update(type, { profile: e.target.value })}>
          <option value="">选择灯库模式</option>
          {rig.profiles.map(p => <option key={p.id} value={p.id}>{p.name} · {p.channels.length} 通道</option>)}
        </Select>
        <Select width="auto" aria-label={type + ' 安装方向'} value={mapping.get(type)?.mount ?? ''} onChange={e => update(type, {
          mount: e.target.value === 'floor' ? 'floor' : e.target.value === 'hanging' ? 'hanging' : ''
        })}><option value="">安装方向</option><option value="hanging">吊装</option><option value="floor">落地</option></Select>
      </div>)}
    </div>
    <div className="dmx-row"><Button size="sm" variant="primary" disabled={!next || locked || !!changed} onClick={() => {
      if (next && accept(next, selected.map(row => row.id))) reset();
    }}>导入 {selected.length} 台</Button>
      <span>范围内 {visible.length} 台，跳过 {visible.length - selected.length} 台</span>
      {error ? <span role="alert">{error}</span> : <span>请先在灯库核对新灯型的 DMX 地址和各项功能，再开启实灯输出。</span>}
    </div>
    {visible.length > batch && <div className="dmx-row">
      <Button size="sm" variant="secondary" disabled={!page} onClick={() => at(page - 1)}>上一页</Button>
      {page + 1} / {Math.ceil(visible.length / batch)}
      <Button size="sm" variant="secondary" disabled={(page + 1) * batch >= visible.length} onClick={() => at(page + 1)}>下一页</Button>
    </div>}
    <div className="dmx-stage-rows">
      <div aria-hidden="true"><span /><span>灯号和名称</span><span>灯型</span><span>原地址 → 域.地址</span><span>{model ? '本机灯位和旋转' : '灯位和原旋转'}</span><span>灯组</span><span>导入状态</span></div>
      {visible.slice(page * batch, page * batch + batch).map(({ id, type, patch, groups, reason, local, source: f }) =>
      <div key={id}>
        <input type="checkbox" aria-label={'导入灯 ' + id} checked={!reason && !ignored.has(id)} disabled={!!reason} onChange={e => {
          const copy = new Set(ignored);
          if (e.target.checked) copy.delete(id); else copy.add(id);
          exclude(copy);
        }} />
        <strong>{id}{f.name && ' · ' + f.name}</strong><span>{type}{local && <><br />本机 {local.type}</>}</span>
        <span>{f.patches.join('、') || '无地址'}{patch && ' → ' + patch.universe + '.' + String(patch.address).padStart(3, '0')}
          {local && <><br />本机 {local.patches.join('、') || '无地址'}</>}</span>
        <span>{f.position ? [f.position.x, f.position.y, f.position.z].join(', ') + ' m' : '—'}
          {f.rotation && <><br />{[f.rotation.x, f.rotation.y, f.rotation.z].join(', ')}°</>}</span>
        <span>{groups.join('、') || '未分组'}</span>{reason ? <span role="alert">{reason}</span> : <span>{ignored.has(id) ? '跳过' : '已选'}</span>}
      </div>)}</div>
  </section>;
}

export function DeskStageImport(props: Props & { children: (buttons: React.ReactNode, busy: boolean) => React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const status = useMa2NetworkStatusStore(s => s.status);
  const connected = status?.state === 'connected' && !status.settings?.midi;
  const gate = useShowGate('desk.configure');
  const [snapshot, display] = useState<DeskStageSnapshot>();
  const [busy, wait] = useState(false);
  const locked = props.locked || gate.kind === 'wait';
  const read = async (input: 'connected' | 'matched' | File[]) => {
    wait(true);
    try {
      if (typeof input !== 'string' && (input.length > 2 || input.some(f => f.size > 32 * 1024 * 1024)))
        throw new Error('请选择一份灯具和至多一份灯组 XML，每份不超过 32 MB。');
      const result = await desktop.readDeskStage(typeof input === 'string' ? { kind: input } :
        { kind: 'files', xml: await Promise.all(input.map(f => f.text())) });
      if (input === 'matched' && !result.model) throw new Error('未取得本机 MA 3D 灯位，请检查 onPC 后重新读取。');
      display(result);
    } catch (e) { props.fail(e); } finally { wait(false); }
  };
  return <>
    {gate.kind === 'wait' && <p>{gate.message}</p>}
    {snapshot ? <StagePreview {...props} locked={locked} snapshot={snapshot} reset={() => display(undefined)} /> :
      props.children(<>
        <Button size="sm" variant="secondary" disabled={busy || locked || !connected} title="读取灯光工作台已连接的 MA2 控台或本机 onPC 的灯位、配接和灯组" onClick={() => void read('connected')}>读取当前 MA2</Button>
        <Button size="sm" variant="secondary" disabled={busy || locked || !connected} title="从本机 onPC 取三维灯位，按灯号、灯型和地址匹配已连接的实体控台" onClick={() => void read('matched')}>匹配本机 MA 3D</Button>
        <Button size="sm" variant="secondary" disabled={busy || locked} onClick={() => input.current?.click()}>导入 MA2 XML</Button>
        <input type="file" hidden ref={input} accept=".xml" multiple aria-label="灯具和灯组 XML" onChange={e => {
          const files = Array.from(e.target.files ?? []); e.target.value = '';
          if (files.length) void read(files);
        }} />
        <span>{busy ? '正在读取灯位…' : connected ? '已连接 ' + status.settings?.host : '请先在设备设置中用网线连接 MA2 或本机 onPC'}</span>
      </>, busy)}
  </>;
}
