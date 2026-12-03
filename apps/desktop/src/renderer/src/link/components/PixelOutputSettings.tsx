import { useState } from 'react';
import { pixelDestinationSchema } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { createDefaultIntegrationProfile } from '../view-models/local-integration-profile';
import { Button, TextInput } from '../ui';

export function PixelOutputSettings(): JSX.Element {
  const destination = useIntegrationStore(state => state.profile?.pixelDestination);
  const playing = useRuntimeStore(state => state.state !== 'idle');
  const [address, setAddress] = useState(destination?.address ?? '');
  const [first, setFirst] = useState(String(destination?.universe ?? 1));
  const [count, setCount] = useState(String(destination?.universes ?? 1));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save(enabled: boolean): Promise<void> {
    setBusy(true); setError('');
    try {
      if (useRuntimeStore.getState().state !== 'idle') throw new Error('请先停止节目再改灯箱输出');
      const previous = useIntegrationStore.getState().profile ?? createDefaultIntegrationProfile();
      const next = { ...previous, updatedAt: new Date().toISOString() };
      if (enabled) {
        const result = pixelDestinationSchema.safeParse({ address: address.trim(), universe: Number(first), universes: Number(count), cid: previous.pixelDestination?.cid ?? crypto.randomUUID() });
        if (!result.success) throw new Error('请填写灯箱接收器的 IPv4 地址和有效的域范围（1 至 63999）');
        next.pixelDestination = result.data;
      } else delete next.pixelDestination;
      await linkDesktopViewModel.saveIntegrationProfile({ profile: next });
      useIntegrationStore.getState().setProfile(next);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  return <details><summary>本机灯箱输出 · {destination ? '已启用' : '已关闭'}</summary>
    <p>联动台播放节目时，按行发送 RGB。每域从 DMX 地址 1 开始，最多 170 个像素。请只填写灯箱接收器及分配给灯箱的域。</p>
    <label>E1.31 接收器 IP<TextInput value={address} onChange={e => setAddress(e.currentTarget.value)} /></label>
    <label>起始域<TextInput type="number" min="1" max="63999" value={first} onChange={e => setFirst(e.currentTarget.value)} /></label>
    <label>可用域数<TextInput type="number" min="1" max="63999" value={count} onChange={e => setCount(e.currentTarget.value)} /></label>
    <Button variant="secondary" size="sm" disabled={playing || busy} onClick={() => void save(true)}>启用单播输出</Button>
    <Button variant="secondary" size="sm" disabled={playing || busy || !destination} onClick={() => void save(false)}>停用输出</Button>
    {error ? <p role="alert">{error}</p> : null}
  </details>;
}
