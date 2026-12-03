import { linkDesktopViewModel } from './link-desktop-view-model';

export async function checkPixelOutput(): Promise<string> {
  const route = await linkDesktopViewModel.checkPixelOutput();
  return `本机发送网卡 ${route.localAddress} → ${route.address}。接收器收包情况需在设备上确认。`;
}
