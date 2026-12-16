import { linkDesktopViewModel } from './link-desktop-view-model';

export async function checkPixelOutput(): Promise<string> {
  const route = await linkDesktopViewModel.checkPixelOutput();
  if (route.relay) return `${route.localAddress} → ${route.address} → ${route.relay.receiver}。灯箱电脑本次已收 ${route.relay.received} 包，已转发 ${route.relay.forwarded} 包。`;
  if (route.bindings?.length) {
    const rows = [{ ...route, port: 1 }, ...route.bindings];
    return rows.map(row => `端口 ${row.port}：${row.localAddress} → ${row.address}`).join('，') + '。接收器收包情况需在设备上确认。';
  }
  return `本机发送网卡 ${route.localAddress} → ${route.address}。接收器收包情况需在设备上确认。`;
}
