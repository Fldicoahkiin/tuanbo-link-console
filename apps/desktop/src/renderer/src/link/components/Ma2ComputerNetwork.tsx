import { useEffect, useState } from 'react';
import { ma2NetworkSetupStateSchema, type Ma2NetworkSetupPlan, type Ma2NetworkSetupState } from '@tb/schema';
import { RefreshCw } from 'lucide-react';
import { Button, Disclosure, Field, Select, TextInput } from '../ui';
import { ma2AddressInput } from '../view-models/ma2-address-input';
import { inspectMa2ComputerNetwork } from '../view-models/ma2-computer-network';

export function useMa2ComputerNetwork(enabled: boolean, revision: number) {
  const [state, setState] = useState<Ma2NetworkSetupState | null>(null);
  const [adapterId, setAdapterId] = useState('');
  const [address, setAddress] = useState('');
  const [prefix, setPrefix] = useState(24);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<Ma2NetworkSetupPlan | null>(null);
  const refresh = async (): Promise<Ma2NetworkSetupState> => {
    const next = ma2NetworkSetupStateSchema.parse(await window.tbLink.getMa2NetworkSetup()); setState(next); setError(''); return next;
  };
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void window.tbLink.getMa2NetworkSetup().then(value => { if(alive)setState(ma2NetworkSetupStateSchema.parse(value)); }).catch((cause:unknown)=>{if(alive)setError(String(cause));});
    return ()=>{alive=false;};
  }, [enabled, revision]);
  const options = () => ({ ...(adapterId ? { adapterId } : {}), ...(manual && address.trim() ? { address: ma2AddressInput(address, '电脑 IP') } : {}), prefix });
  const inspect = async (host: string): Promise<void> => {
    setPlan(null); const current = await refresh(); const target = ma2AddressInput(host);
    const proposal = await inspectMa2ComputerNetwork({ host: target, ...options() }, current);
    if (!proposal) setError('这是本机 onPC 地址，无需更改网卡。连接外部控台时请填写控台屏幕上的 IP。');
    setPlan(proposal);
  };
  const apply = async (host: string): Promise<void> => {
    if (!plan || plan.host !== host.trim()) throw new Error('请先检查电脑与控台网络');
    setPlan(null);
    setState(ma2NetworkSetupStateSchema.parse(await window.tbLink.applyMa2NetworkSetup(plan.id)));
  };
  const restore = async (id: string): Promise<void> => {
    setState(ma2NetworkSetupStateSchema.parse(await window.tbLink.restoreMa2NetworkSetup(id))); setPlan(null);
  };
  return { state, adapterId, setAdapterId, address, setAddress, prefix, setPrefix, manual, setManual, error, plan, setPlan, options, inspect, refresh, apply, restore };
}

export function Ma2ComputerNetwork({ network, host, disabled, run }: {
  network: ReturnType<typeof useMa2ComputerNetwork>; host: string; disabled: boolean; run: (operation: () => Promise<unknown>) => void;
}): JSX.Element {
  return <section className="settings-subsection" aria-label="电脑网卡配置">
    <header className="settings-subsection-header"><h3>电脑网卡</h3><Button variant="secondary" size="sm" icon={RefreshCw} disabled={disabled} onClick={() => run(network.refresh)}>刷新网卡</Button></header>
    <p>上方的“控台 IP”填控台地址。这里设置电脑插控台网线的网卡。点“检查电脑与控台网络”查看电脑可以用的地址，需要添加时再点“应用网卡设置”。</p>
    <Field label="插控台网线的网卡">{props => <Select {...props} aria-label="控台网卡" disabled={disabled} value={network.adapterId} onChange={event => { network.setAdapterId(event.target.value); network.setPlan(null); }}>
      <option value="">自动选择（记住上次成功的选择）</option>
      {network.state?.adapters.map(adapter => <option key={adapter.id} value={adapter.id} disabled={!adapter.connected}>{adapter.name} · {adapter.connected ? '已接通' : '未接通'} · {adapter.addresses.map(entry => entry.address).join('、') || '还没有 IP'}</option>)}
    </Select>}</Field>
    <Field label="电脑 IP">{props => <Select {...props} aria-label="电脑 IP 选择方式" disabled={disabled} value={network.manual ? 'manual' : 'auto'} onChange={event => { network.setManual(event.target.value === 'manual'); network.setPlan(null); }}>
      <option value="auto">自动选择电脑 IP（推荐）</option><option value="manual">手动指定电脑 IP</option>
    </Select>}</Field>
    {network.manual ? <Field label="指定电脑 IP">{props => <TextInput {...props} aria-label="控台专用电脑 IP" placeholder="和控台同一网段、不同地址" disabled={disabled} value={network.address} onChange={event => { network.setAddress(event.target.value); network.setPlan(null); }} />}</Field> : null}
    <Disclosure title="新增地址的子网掩码">
      <Field label="子网掩码">{props => <Select {...props} aria-label="控台子网掩码" width="auto" disabled={disabled} value={network.prefix} onChange={event => { network.setPrefix(Number(event.target.value)); network.setPlan(null); }}>
        {[[24, '255.255.255.0'], [16, '255.255.0.0'], [8, '255.0.0.0']].map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </Select>}</Field>
      <p>只在新增地址时用；用电脑已有的地址时，保留它原来的掩码。</p>
    </Disclosure>
    {network.state ? <ul className="settings-list" aria-label="当前电脑网卡地址">{network.state.adapters.filter(adapter => adapter.connected).map(adapter => <li key={adapter.id}><strong>{adapter.name}</strong>：{adapter.physical ? adapter.wired ? '有线网卡' : '无线网卡' : '虚拟网卡'} · {adapter.addresses.map(entry => `${entry.address}/${entry.prefix}${entry.state && entry.state !== 'Preferred' ? `（${entry.state === 'Duplicate' ? '地址冲突' : entry.state === 'Tentative' ? '检测中' : '不可用'}）` : ''}`).join('、') || '还没有 IPv4 地址'}</li>)}</ul> : null}
    <div className="settings-actions-row"><Button variant="secondary" disabled={disabled || !host.trim()} onClick={() => run(() => network.inspect(host))}>检查电脑与控台网络</Button>
      {network.plan?.host === host.trim() && <Button variant="secondary" disabled={disabled} onClick={() => run(() => network.apply(host))}>应用网卡设置</Button>}</div>
    {network.plan?.host === host.trim() && <p role="status">{network.plan.message}</p>}
    {network.error ? <p role="status">{network.error}</p> : null}
    {network.state?.additions.map(entry => <div className="settings-actions-row" key={entry.id}><span>{entry.adapterName} · 已添加 {entry.address}/{entry.prefix}</span><Button variant="secondary" size="sm" disabled={disabled} onClick={() => run(() => network.restore(entry.id))}>恢复原配置</Button></div>)}
  </section>;
}
