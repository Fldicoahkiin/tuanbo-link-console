import { networkInterfaces } from 'node:os';
import type { TcpOwner } from './process-identity';
import type { Ma2ConnectedPeer } from './ma2-telnet';

const normalize = (address: string): string => address.replace(/^::ffff:/i, '');

export function isLocalMa2Address(host: string, addresses = Object.values(networkInterfaces()).flatMap(values => values?.map(value => value.address) ?? [])): boolean {
  return ['127.0.0.1', '::1', ...addresses].includes(normalize(host));
}

/** The onPC window appears before its remote port opens. Wait for that
 * process to listen, then connect once; this waits for readiness, it does not
 * repeat a failed login. MA 3D may share the port, so ownership is checked. */
export async function waitForMa2Listener(pid: number, port: number, timeoutMs: number, locate: (port: number) => Promise<number[]>,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 500))): Promise<'ready' | 'waited'> {
  const deadline = performance.now() + timeoutMs;
  for (let attempt = 0; ; attempt++) {
    if ((await locate(port)).includes(pid)) return attempt ? 'waited' : 'ready';
    if (performance.now() >= deadline) {
      throw new Error(`MA2 onPC（PID ${pid}）${Math.round(timeoutMs / 1000)} 秒内没有打开远程端口 ${port}，还没发送登录。请确认 onPC 已加载 Show，并在 Setup → Network 里开启了 Telnet。`);
    }
    await pause();
  }
}

/** Both accepted TCP connections must belong to the selected onPC before login. */
export async function assertMa2ConnectionOwner(pid: number, peers: readonly Ma2ConnectedPeer[], locate: () => Promise<TcpOwner[]>): Promise<void> {
  if (peers.length !== 2) throw new Error('MA2 的命令和监视连接不完整，没有发送登录');
  const active = await locate();
  for (const peer of peers) {
    const matches = active.filter(value => value.localPort === peer.remotePort && value.remotePort === peer.localPort
      && normalize(value.localAddress) === normalize(peer.remoteAddress) && normalize(value.remoteAddress) === normalize(peer.localAddress));
    if (matches.length !== 1 || matches[0]?.pid !== pid) {
      throw new Error(`MA2 ${peer.remotePort} 端口没有连到选定的 onPC，没有发送登录或控台命令。请先打开 onPC 并连接成功，再启动 MA 3D。`);
    }
  }
}
