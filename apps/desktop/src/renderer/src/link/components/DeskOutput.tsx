import { useState } from 'react';
import { deskNodeRequestSchema, deskRouteSchema, type DeskRoute, type DeskNodes, type DeskNodeRequest, type DeskStatus, type DmxRequest } from '@tb/schema';
import { invalidateDeskCheck } from '../stores/desk-status-store';
import { useShowGate } from '../stores/show-state-store';
import { useDocumentStore } from '../stores/document-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Dialog, Select, TextInput } from '../ui';
import type { DeskMix } from './DeskScenes';
import type { DeskEdit } from './DeskPatch';

const key = 'lighting-desk-route';
const initial: DeskRoute = { protocol: 'Art-Net', host: '127.0.0.1', start: 0, count: 1, hz: 40, port: 'COM1' };
export function DeskOutputPanel({ control, status, live, fail, rig, locked }: DeskEdit & DeskMix & { control: (request: DmxRequest) => Promise<void>; status: DeskStatus }) {
  const [route, set] = useState<DeskRoute>(() => {
    try { const saved = localStorage.getItem(key); return saved ? deskRouteSchema.parse(JSON.parse(saved)) : initial; }
    catch (e) { console.error('读取软件控台设置失败', e); return initial; }
  });
  const [nodes, list] = useState<DeskNodes>([]), [busy, wait] = useState(false), [confirm, ask] = useState<'start' | 'rdm' | null>(null);
  const [addresses, edit] = useState<Record<string, number>>({});
  const gate = useShowGate('desk.configure');
  const internal = useDocumentStore(s => s.project?.playbackSource === 'internal');
  const configured = useDocumentStore(s => !!s.project?.desk?.fixtures.length);
  const change = (patch: Partial<DeskRoute>) => { invalidateDeskCheck(); set({ ...route, ...patch }); list([]); edit({}); };
  const changes = nodes.flatMap(n => n.uid && n.address && n.footprint && addresses[n.uid] !== undefined && addresses[n.uid] !== n.address
    ? [{ uid: n.uid, from: n.address, footprint: n.footprint, address: addresses[n.uid]! }] : []);
  const search = async (request: DeskNodeRequest) => {
    wait(true);
    try {
      if (!deskNodeRequestSchema.safeParse(request).success) throw new Error('请检查接收器 IP、起始域和灯具首地址');
      list([]); edit({});
      const devices = await desktop.discoverDesk(request);
      list(devices);
      if (!devices.length) fail('没有找到设备，请检查网卡和节点的协议设置');
    } catch (e) { fail(e); } finally { wait(false); }
  };
  const run = async (start: boolean) => {
    try {
      const { project, revision, sessionId } = useDocumentStore.getState();
      if (!project?.desk?.fixtures.length) throw new Error('请先将配灯保存到工程');
      const targetRoute = deskRouteSchema.safeParse({
        ...route,
        host: route.protocol === 'USB' && !deskRouteSchema.shape.host.safeParse(route.host).success ? initial.host : route.host,
        port: route.protocol !== 'USB' && !deskRouteSchema.shape.port.safeParse(route.port).success ? initial.port : route.port
      });
      if (!targetRoute.success) {
        const field = targetRoute.error.issues[0]?.path[0];
        throw new Error(field === 'host' ? '请填写有效的接收器 IPv4 地址' : field === 'port' ? '请填写串口号，例如 COM3'
          : field === 'hz' ? '刷新频率请输入 1 到 44 的整数' : '请检查接收器的起始域与域数');
      }
      const dest = targetRoute.data;
      localStorage.setItem(key, JSON.stringify(dest));
      wait(true);
      const target = { route: dest, projectId: project.projectId, revision, sessionId };
      await control(start ? { kind: 'start', ...target, live } : { kind: 'check', ...target });
    } catch (e) { fail(e); } finally { wait(false); }
  };
  return <div className="dmx-list">
    <p>{status.error || status.message} · {status.sent} 帧</p>
    {gate.kind === 'wait' && <p>{gate.message}</p>}
    {!internal ? <p>请打开联动台播放工程，再自检或开启实灯。</p> : !configured && <p>请先在工程中配灯或采用示例舞台，再自检或开启实灯。</p>}
    <fieldset disabled={busy || locked || gate.kind === 'wait'}>
      <div className="dmx-row"><Select width="auto" aria-label="输出协议" value={route.protocol} onChange={e => {
        const protocol = e.target.value as DeskRoute['protocol']; change({ protocol, count: 1, start: protocol === 'sACN' ? 1 : 0 });
      }}><option>Art-Net</option><option>sACN</option><option value="USB">USB DMX Pro</option></Select>
        {route.protocol === 'USB' ? <label>串口<TextInput value={route.port} onChange={e => change({ port: e.target.value.toUpperCase() })} /></label> : <>
          <label>接收器 IP<TextInput value={route.host} onChange={e => change({ host: e.target.value })} /></label>
          <label>起始域<TextInput type="number" min={0} value={route.start} onChange={e => change({ start: +e.target.value })} /></label>
          <label>域数<TextInput type="number" min={1} max={32} value={route.count} onChange={e => change({ count: +e.target.value })} /></label></>}
        <label>刷新 Hz<TextInput type="number" min={1} max={44} value={route.hz} onChange={e => change({ hz: +e.target.value })} /></label></div>
      <p>只在本机记录接收器。第 1 域对应接收器的起始域。请使用专用域，没有配灯的地址会发送 0。</p>
      <div className="dmx-row">
        <Button variant="secondary" disabled={!internal || !configured} onClick={() => void run(false)}>输出自检</Button>
        <Button variant="primary" disabled={!internal || !configured} onClick={() => ask('start')}>开启实灯输出</Button>
        {route.protocol === 'Art-Net' && <>
          <Button variant="secondary" onClick={() => void search({ kind: 'discover' })}>发现节点</Button>
          <Button variant="secondary" onClick={() => void search({ kind: 'scan', host: route.host, net: route.start })}>扫描起始域 RDM</Button>
        </>}
      </div>
      {nodes.map(n => n.uid ? <div key={n.uid} className="dmx-row"><span>{n.name} · 占 {n.footprint} 个地址</span>
        <TextInput type="number" aria-label={'首地址 ' + n.uid} min={1} max={512} value={addresses[n.uid] ?? n.address} onChange={e => edit({ ...addresses, [n.uid!]: +e.target.value })} /></div> :
        <Button key={n.host} variant="secondary" onClick={() => change({ host: n.host })}>{n.name} · {n.host}</Button>)}
      {nodes.some(n => n.uid) && <div className="dmx-row"><Button variant="secondary" onClick={() => {
        let next = 1; const values: Record<string, number> = {};
        for (const n of nodes) if (n.uid && n.footprint) { values[n.uid] = next; next += n.footprint; }
        edit(values);
      }}>连续编址</Button><Button variant="secondary" disabled={!changes.length} onClick={() => ask('rdm')}>写入选定地址</Button></div>}
    </fieldset>
    <p>{rig.fixtures.length} 台灯 · {new Set(rig.fixtures.map(f => f.universe)).size} 个已配域。仅使用已确认的灯库。关闭输出时发黑场，光闸和开泡值保持锁定。</p>
    {confirm && <Dialog title={confirm === 'start' ? '开启实灯输出' : '写入灯具地址'} onClose={() => ask(null)} actions={<>
      <Button variant="secondary" onClick={() => ask(null)}>取消</Button>
      <Button variant="primary" disabled={locked || busy || gate.kind === 'wait'} onClick={() => { ask(null); if (confirm === 'start') void run(true); else void search({ kind: 'address', host: route.host, net: route.start, changes }); }}>确认</Button></>}>
      <p>{confirm === 'start' ? '将把当前灯光发送到 ' + (route.protocol === 'USB' ? route.port : route.host) + '。请确认灯具模式、锁定值和专用输出域。离开软件控台将发黑场并停止直出。' : '将修改 ' + changes.length + ' 台实灯的地址，写入后逐台读取确认。工程配灯需单独调整。'}</p>
      {confirm === 'rdm' && <><p>{route.host} · 域 {route.start}</p>{changes.map(c => <p key={c.uid}>{c.uid} · {c.from} → {c.address} · 占 {c.footprint} 个地址</p>)}</>}
    </Dialog>}
  </div>;
}
