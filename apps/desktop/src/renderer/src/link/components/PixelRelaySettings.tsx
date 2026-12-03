import { useEffect, useState } from 'react';
import { pixelRelayConfigSchema, type PixelRelayStatus } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { currentShowWait } from '../stores/show-state-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { createDefaultIntegrationProfile } from '../view-models/local-integration-profile';
import { Button, Field, TextInput } from '../ui';

export function PixelRelaySettings({ disabled, onBusy }: { disabled: boolean; onBusy: (value: boolean) => void }): JSX.Element {
  const saved = useIntegrationStore(state => state.profile?.pixelRelay);
  const [source, setSource] = useState(saved?.source ?? '');
  const [receiver, setReceiver] = useState(saved?.receiver ?? '');
  const [first, setFirst] = useState(String(saved?.universe ?? 1));
  const [count, setCount] = useState(String(saved?.universes ?? 1));
  const [status, setStatus] = useState<PixelRelayStatus | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void linkDesktopViewModel.readPixelRelay().then(next => { if (active) setStatus(next); })
      .catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, []);
  async function run(action: 'start' | 'stop' | 'read'): Promise<void> {
    if (busy) return;
    setBusy(true); onBusy(true); setError('');
    try {
      if (action === 'start') {
        const wait = currentShowWait('connections.check');
        if (wait) throw new Error(wait);
        const result = pixelRelayConfigSchema.safeParse({ source: source.trim(), receiver: receiver.trim(), universe: Number(first), universes: Number(count) });
        if (!result.success) throw new Error('请填写不同的直播电脑和灯具接收器 IP，域范围应在 1 至 63999 之间');
        const previous = useIntegrationStore.getState().profile ?? createDefaultIntegrationProfile();
        const next = { ...previous, updatedAt: new Date().toISOString(), pixelRelay: result.data };
        await linkDesktopViewModel.saveIntegrationProfile({ profile: next });
        useIntegrationStore.getState().setProfile(next);
        setStatus(await linkDesktopViewModel.startPixelRelay());
      } else setStatus(await (action === 'stop' ? linkDesktopViewModel.stopPixelRelay() : linkDesktopViewModel.readPixelRelay()));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); onBusy(false); }
  }
  const locked = disabled || busy || !status || status.active;
  return <section className="pixel-device-form" aria-label="本机接收并转发">
    <p>在专用灯箱电脑上开启。只接收指定直播电脑的节目，发往灯具接收器。关闭软件即停止。</p>
    <Field label="直播电脑 IP">{field => <TextInput {...field} disabled={locked} value={source} onChange={e => setSource(e.currentTarget.value)} />}</Field>
    <Field label="灯具接收器 IP">{field => <TextInput {...field} disabled={locked} value={receiver} onChange={e => setReceiver(e.currentTarget.value)} />}</Field>
    <Field label="允许的起始域">{field => <TextInput {...field} disabled={locked} type="number" min="1" max="63999" value={first} onChange={e => setFirst(e.currentTarget.value)} />}</Field>
    <Field label="允许的域数">{field => <TextInput {...field} disabled={locked} type="number" min="1" max="63999" value={count} onChange={e => setCount(e.currentTarget.value)} />}</Field>
    <div className="pixel-device-actions">
      {status?.active ? <Button variant="secondary" disabled={busy} onClick={() => void run('stop')}>停止转发</Button>
        : <Button variant="primary" disabled={locked} onClick={() => void run('start')}>保存并开启转发</Button>}
      <Button variant="ghost" disabled={busy} onClick={() => void run('read')}>刷新收包记录</Button>
    </div>
    {status && <p role="status">{status.active ? '接收中' : '已停止'} · 收到 {status.received} 包，已转发 {status.forwarded} 包
      {status.lastReceivedAt !== null && ' · 最近收到 ' + new Date(status.lastReceivedAt).toLocaleTimeString()}</p>}
    {(error || status?.error) && <p role="alert">{error || status?.error}</p>}
  </section>;
}
