import './pixel-track.css';
import { PixelRelaySettings } from './PixelRelaySettings';
import { pixelUniverseCount } from '@tb/core/link';
import type { PixelTrack } from '@tb/schema';
import { useLiveConnectionChecks } from '../useStatusCenter';
import { useDocumentStore } from '../stores/document-store';
import { useConnectionCheckStore } from '../stores/connection-check-store';
import { currentShowWait } from '../stores/show-state-store';
import { checkPixelOutput } from '../view-models/pixel-output-check';
import { pixelOutputStatus } from '../view-models/status-center';
import { useState } from 'react';
import { pixelDestinationSchema, pixelChannelOrders } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { createDefaultIntegrationProfile } from '../view-models/local-integration-profile';
import { Button, Card, Field, Select, TextInput } from '../ui';

function usePixelStatus() {
  const destination = useIntegrationStore(state => state.profile?.pixelDestination);
  const project = useDocumentStore(state => state.project);
  return pixelOutputStatus(destination, useLiveConnectionChecks().pixel, project);
}

export function PixelOutputSummary({ track, onSettings }: { track: PixelTrack; onSettings: () => void }): JSX.Element {
  const destination = useIntegrationStore(state => state.profile?.pixelDestination);
  const status = usePixelStatus();
  const used = pixelUniverseCount(track, destination?.channels?.length);
  return <section className="pixel-output-summary" aria-label="灯箱输出">
    <div><strong>节目输出</strong><span>{status.value}</span></div>
    <p>{destination ? `${destination.address} · 从域 ${destination.universe} 开始` : '本机预览'}</p>
    <p role={destination && used > destination.universes ? 'alert' : undefined}>矩阵需要 {used} 个域{destination ? `，已分配 ${destination.universes} 个` : ''}</p>
    <Button size="sm" variant="secondary" onClick={onSettings}>打开灯箱输出设置</Button>
  </section>;
}

export function PixelOutputSettings({ disabled, onBusy }: { disabled: boolean; onBusy: (busy: boolean) => void }): JSX.Element {
  const status = usePixelStatus();
  const destination = useIntegrationStore(state => state.profile?.pixelDestination);
  const playing = useRuntimeStore(state => state.state !== 'idle');
  const [viaRelay, setViaRelay] = useState(destination?.viaRelay === true);
  const [relayOpen, setRelayOpen] = useState(false);
  const [layout, setLayout] = useState(destination?.layout ?? 'rows');
  const [origin, setOrigin] = useState(destination?.origin ?? 'topLeft');
  const [channels, setChannels] = useState(destination?.channels ?? 'RGB');
  const [whiteMix, setWhiteMix] = useState(Math.round((destination?.whiteMix ?? 1) * 100));
  const [address, setAddress] = useState(destination?.address ?? '');
  const [first, setFirst] = useState(String(destination?.universe ?? 1));
  const [count, setCount] = useState(String(destination?.universes ?? 1));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const locked = busy || playing || disabled;
  async function save(enabled: boolean): Promise<void> {
    if (locked) return;
    setBusy(true); onBusy(true); setError('');
    try {
      const wait = currentShowWait('connections.check');
      if (wait) throw new Error(wait);
      if (useRuntimeStore.getState().state !== 'idle') throw new Error('请先停止节目再改灯箱输出');
      const previous = useIntegrationStore.getState().profile ?? createDefaultIntegrationProfile();
      const next = { ...previous, updatedAt: new Date().toISOString() };
      if (enabled) {
        const result = pixelDestinationSchema.safeParse({ address: address.trim(), ...(viaRelay ? { viaRelay: true } : {}), layout, origin, channels, ...(channels.length === 4 ? { whiteMix: whiteMix / 100 } : {}), universe: Number(first), universes: Number(count), cid: previous.pixelDestination?.cid ?? crypto.randomUUID() });
        if (!result.success) throw new Error('请填写灯箱接收器的 IPv4 地址和有效的域范围（1 至 63999）');
        next.pixelDestination = result.data;
      } else delete next.pixelDestination;
      await linkDesktopViewModel.saveIntegrationProfile({ profile: next });
      useIntegrationStore.getState().setProfile(next);
      if (enabled) {
        const checks = useConnectionCheckStore.getState();
        checks.checking('pixel');
        try { checks.finish('pixel', 'ready', await checkPixelOutput()); }
        catch (reason) { checks.finish('pixel', 'error', String(reason)); throw reason; }
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); onBusy(false); }
  }
  return <Card title="E1.31 单播接收器" description="联动台播放节目时，跟随联动台时间码。每个域可接 170 个 RGB 像素或 128 个 RGBW 像素。">
    <form className="pixel-device-form" onSubmit={event => { event.preventDefault(); void save(true); }}>
      <Field label="发送到">{field => <Select {...field} disabled={locked} value={viaRelay ? 'relay' : 'direct'} onChange={e => setViaRelay(e.currentTarget.value === 'relay')}>
        <option value="direct">E1.31 接收器</option><option value="relay">运行联动台的灯箱电脑</option>
      </Select>}</Field>
      <Field label={viaRelay ? '灯箱电脑 IP' : '接收器 IP'}>{field => <TextInput {...field} required disabled={locked} value={address} onChange={e => setAddress(e.currentTarget.value)} />}</Field>
      <Field label="起始域">{field => <TextInput {...field} type="number" required min="1" max="63999" disabled={locked} value={first} onChange={e => setFirst(e.currentTarget.value)} />}</Field>
      <Field label="可用域数">{field => <TextInput {...field} type="number" required min="1" max="63999" disabled={locked} value={count} onChange={e => setCount(e.currentTarget.value)} />}</Field>
      <details className="pixel-wiring"><summary>灯带接线 · {channels}</summary>
        <Field label="走线方向">{field => <Select {...field} disabled={locked} value={layout} onChange={e => setLayout(e.currentTarget.value as typeof layout)}>
          <option value="rows">逐行</option><option value="snakeRows">逐行蛇形</option><option value="columns">逐列</option><option value="snakeColumns">逐列蛇形</option>
        </Select>}</Field>
        <Field label="第一颗灯">{field => <Select {...field} disabled={locked} value={origin} onChange={e => setOrigin(e.currentTarget.value as typeof origin)}>
          <option value="topLeft">左上</option><option value="topRight">右上</option><option value="bottomLeft">左下</option><option value="bottomRight">右下</option>
        </Select>}</Field>
        <Field label="颜色顺序">{field => <Select {...field} disabled={locked} value={channels} onChange={e => setChannels(e.currentTarget.value as typeof channels)}>
          {pixelChannelOrders.map(value => <option key={value}>{value}</option>)}
        </Select>}</Field>
        {channels.length === 4 && <Field label="白光提取（%）">{field => <TextInput {...field} type="number" min={0} max={100} required disabled={locked}
          value={Number.isFinite(whiteMix) ? whiteMix : ''} onChange={e => setWhiteMix(e.currentTarget.valueAsNumber)} />}</Field>}
      </details>
      <div className="pixel-device-actions">
        <Button type="submit" variant="primary" disabled={locked}>保存并检查输出</Button>
        <Button type="button" variant="secondary" disabled={locked || !destination} onClick={() => void save(false)}>停用输出</Button>
      </div>
    </form>
    <details className="pixel-wiring"><summary>通过灯箱电脑输出</summary>
      <p>两台电脑都运行联动台时，在灯箱电脑展开“本机作为灯箱电脑”并开启转发，直播电脑选择“运行联动台的灯箱电脑”。已有其他 E1.31 接收软件时选择“E1.31 接收器”。</p>
      <p>将这里的域分配给灯箱像素。MA2 触发灯效的地址单独保留，每组灯具指定一台最终输出设备。</p>
    </details>
    <details className="pixel-wiring" onToggle={e => setRelayOpen(e.currentTarget.open)}><summary>本机作为灯箱电脑</summary>
      {relayOpen && <PixelRelaySettings disabled={locked} onBusy={onBusy} />}
    </details>
    <p role="status">{status.value} · {status.detail}</p>
    {error && <p role="alert">{error}</p>}
  </Card>;
}
