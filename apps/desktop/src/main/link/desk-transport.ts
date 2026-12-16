import { createSocket } from 'node:dgram';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { DeskRoute } from '@tb/schema';
import { windowsPowerShellExecutable } from './windows-powershell';
import { artDmx, packet } from './pixel-sacn';
import { checkPixelUnicast } from './pixel-relay';

export function checkDeskHost(host: string) {
  const first = Number(host.split('.')[0]);
  if (first === 0 || first >= 224) throw new Error('请填单台接收器的 IPv4 地址');
  checkPixelUnicast(host);
}
const cid = randomUUID();
export function deskPacket(route: DeskRoute, u: number, bytes: Uint8Array, seq: number, end = false) {
  const addr = route.start + u - 1;
  if (route.protocol === 'USB') return Buffer.concat([Buffer.from([0x7e, 6, 1, 2, 0]), bytes, Buffer.from([0xe7])]);
  if (route.protocol === 'Art-Net') {
    const b = artDmx(addr, 512);
    b[12] = (seq % 255) + 1;
    b.set(bytes, 18);
    return b;
  }
  const b = packet({ cid, universe: addr }, 0, 512, 'Tuanbo Link Desk');
  b[111] = seq & 255;
  b[112] = end ? 64 : 0;
  b.set(bytes, 126);
  return b;
}

export type DeskTransport = { send: (frame: Map<number, Uint8Array>, end?: boolean) => Promise<void>; close: () => void };
export async function openDeskTransport(route: DeskRoute, onFault: (e: Error) => void): Promise<DeskTransport> {
  if (route.protocol === 'USB') return usbPro(route, onFault);
  checkDeskHost(route.host);
  const socket = createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.connect(route.protocol === 'sACN' ? 5568 : 6454, route.host, () => {
        socket.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    socket.close();
    throw error;
  }
  socket.on('error', onFault);
  let sequence = 0;
  return {
    close: () => socket.close(),
    async send(frame, end = false) {
      const seq = sequence++;
      await Promise.all(
        [...frame].map(
          ([u, values]) =>
            new Promise<void>((resolve, reject) => {
              socket.send(deskPacket(route, u, values, seq, end), (e) => (e ? reject(e) : resolve()));
            })
        )
      );
    }
  };
}

// A fixed script keeps one Windows serial handle open. Only a validated COM name and framed binary data cross it.
const serialScript = String.raw`
$ErrorActionPreference='Stop'
$p=[System.IO.Ports.SerialPort]::new($env:TBLINK_DMX_PORT,57600,'None',8,'Two')
$p.WriteTimeout=500
try {
  $p.Open()
  [Console]::WriteLine('ok')
  while ($null -ne ($line=[Console]::ReadLine())) {
    $bytes=[Convert]::FromBase64String($line)
    $p.Write($bytes,0,$bytes.Length)
    [Console]::WriteLine('ok')
  }
} finally { $p.Dispose() }
`;
async function usbPro(route: DeskRoute, onFault: (e: Error) => void): Promise<DeskTransport> {
  const child = spawn(
    await windowsPowerShellExecutable(),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(serialScript, 'utf16le').toString('base64')],
    { windowsHide: true, env: { ...process.env, TBLINK_DMX_PORT: route.port } }
  );
  let pending: ((err?: Error) => void) | null = null,
    closed = false,
    detail = '';
  const wait = () =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => pending?.(new Error('USB 接口没有应答')), 3000);
      pending = (err) => {
        pending = null;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      };
    });
  const fault = (error: Error) => {
    if (pending) pending(error);
    else if (!closed) onFault(error);
  };
  const ready = wait();
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (line === 'ok') pending?.();
  });
  child.stderr.on('data', (b: Buffer) => {
    detail = (detail + b.toString()).slice(-600);
  });
  child.on('error', fault);
  child.stdin.on('error', fault);
  child.once('exit', () => fault(new Error(route.port + ' 已断开，请检查 USB 接口。' + detail)));
  const close = () => {
    closed = true;
    child.stdin.end();
  };
  try {
    await ready;
  } catch (error) {
    close();
    throw error;
  }
  return {
    close,
    async send(frame) {
      const data = frame.get(1);
      if (!data) throw new Error('USB 接口只支持第 1 域');
      const written = wait();
      child.stdin.write(deskPacket(route, 1, data, 0).toString('base64') + '\n');
      await written;
    }
  };
}
