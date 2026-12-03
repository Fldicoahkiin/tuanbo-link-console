import { createSocket, type Socket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { PixelDestination, PixelRelayConfig, PixelRelayStatus, PixelRoute } from '@tb/schema';

export const pixelNodePort = 5568;
// Dedicated ingress keeps a forwarded lighting packet out of the relay, even on the same PC.
export const pixelRelayPort = 45568;
const query = Buffer.from('TBLAMP?1'), reply = Buffer.from('TBLAMP!1');
const acn = Buffer.from('ASC-E1.17\0\0\0', 'ascii');
function ipv4Number(address: string): number {
  return address.split('.').reduce((number, octet) => ((number << 8) | Number(octet)) >>> 0, 0);
}
export function checkPixelUnicast(address: string, interfaces = networkInterfaces()): void {
  const target = ipv4Number(address);
  for (const group of Object.values(interfaces)) for (const nic of group ?? []) {
    if (nic.family !== 'IPv4') continue;
    const mask = ipv4Number(nic.netmask);
    if (mask >= 0xfffffffe) continue;
    const network = (ipv4Number(nic.address) & mask) >>> 0;
    if (target === network || target === ((network | ~mask) >>> 0)) throw new Error('请填写单台设备的 IP，当前填写的是网段地址或广播地址');
  }
}

export async function checkRelayReply(socket: Socket, destination: PixelDestination, timeoutMs = 1500): Promise<NonNullable<PixelRoute['relay']>> {
  const request = Buffer.alloc(64);
  query.copy(request); randomBytes(16).copy(request, 8);
  request.writeUInt16BE(destination.universe, 24);
  request.writeUInt16BE(destination.universe + destination.universes - 1, 26);
  return new Promise((resolve, reject) => {
    function finish(error?: Error, result?: NonNullable<PixelRoute['relay']>): void {
      clearTimeout(timer); socket.off('error', fail); socket.off('message', read);
      if (error) reject(error); else if (result) resolve(result);
    }
    function fail(error: Error): void { finish(error); }
    function read(bytes: Buffer): void {
      if (bytes.length !== 64 || !bytes.subarray(0, 8).equals(reply) || !bytes.subarray(8, 24).equals(request.subarray(8, 24))) return;
      if (bytes[28] !== 1) { fail(new Error('灯箱电脑允许的域与直播电脑不同，请检查两端的起始域和域数')); return; }
      finish(undefined, { receiver: [...bytes.subarray(29, 33)].join('.'), received: bytes.readUIntBE(33, 6),
        forwarded: bytes.readUIntBE(39, 6), lastReceivedAt: bytes.readUIntBE(45, 6) || null });
    }
    const timer = setTimeout(() => fail(new Error('灯箱电脑没有回应，请检查两端 IP、灯箱电脑是否已开启转发，以及 UDP 45568 是否可达')), timeoutMs);
    socket.on('message', read); socket.once('error', fail);
    socket.send(request, error => { if (error) fail(error); });
  });
}

function acceptsFrame(bytes: Buffer, config: PixelRelayConfig): boolean {
  if (bytes.length < 129 || bytes.length > 638 || !bytes.subarray(4, 16).equals(acn)) return false;
  const universe = bytes.readUInt16BE(113);
  return universe >= config.universe && universe < config.universe + config.universes
    && bytes.readUInt16BE(0) === 16 && bytes.readUInt32BE(18) === 4 && bytes.readUInt32BE(40) === 2
    && bytes.readUInt16BE(16) === (0x7000 | bytes.length - 16) && bytes.readUInt16BE(38) === (0x7000 | bytes.length - 38)
    && bytes.readUInt16BE(115) === (0x7000 | bytes.length - 115) && bytes[117] === 2 && bytes[118] === 0xa1
    && bytes.readUInt16BE(121) === 1 && bytes.readUInt16BE(123) === bytes.length - 125 && bytes[125] === 0;
}

export class PixelRelay {
  private input: Socket | null = null;
  private output: Socket | null = null;
  private state: PixelRelayStatus = { active: false, config: null, error: '', received: 0, forwarded: 0, lastReceivedAt: null };
  constructor(private readonly fault: (message: string) => void, private readonly listenPort = pixelRelayPort, private readonly sendPort = pixelNodePort) {}
  status(): PixelRelayStatus { return { ...this.state }; }
  stop(): PixelRelayStatus {
    const input = this.input, output = this.output;
    this.input = null; this.output = null; this.state.active = false;
    input?.close(); output?.close();
    return this.status();
  }
  async start(config: PixelRelayConfig): Promise<PixelRelayStatus> {
    if (this.input) throw new Error('灯箱接收正在运行，请先停止转发');
    checkPixelUnicast(config.receiver); checkPixelUnicast(config.source);
    const input = createSocket('udp4'), output = createSocket('udp4');
    this.input = input; this.output = output;
    this.state = { active: false, config, error: '', received: 0, forwarded: 0, lastReceivedAt: null };
    const fail = (error: Error) => {
      if (this.input !== input) return;
      this.state.error = '灯箱转发已停止。原因：' + error.message;
      this.stop(); this.fault(this.state.error);
    };
    try {
      // Bind both sockets before reporting ready. An OS send completion only confirms local forwarding.
      await new Promise<void>((resolve, reject) => {
        output.once('error', reject); output.once('close', () => reject(new Error('灯箱转发已关闭')));
        output.connect(this.sendPort, config.receiver, resolve);
      });
      if (this.input !== input) throw new Error('灯箱转发已关闭');
      await new Promise<void>((resolve, reject) => {
        input.once('error', reject); input.once('close', () => reject(new Error('灯箱接收已关闭')));
        input.bind({ port: this.listenPort, exclusive: true }, resolve);
      });
      if (this.input !== input) throw new Error('灯箱转发已关闭');
      // A stopped show sends four consecutive packets per universe. The Windows default
      // receive buffer can drop that burst before JavaScript gets its next read.
      const burstBytes = Math.min(8 * 1024 * 1024, config.universes * 638 * 8);
      if (input.getRecvBufferSize() < burstBytes) input.setRecvBufferSize(burstBytes);
      input.on('error', fail); output.on('error', fail);
      input.on('message', (bytes, peer) => {
        if (peer.address !== config.source || this.input !== input) return;
        if (bytes.length === 64 && bytes.subarray(0, 8).equals(query)) {
          const answer = Buffer.alloc(64); reply.copy(answer); bytes.copy(answer, 8, 8, 24);
          const first = bytes.readUInt16BE(24), last = bytes.readUInt16BE(26);
          answer[28] = Number(first >= config.universe && first <= last && last < config.universe + config.universes);
          Buffer.from(config.receiver.split('.').map(Number)).copy(answer, 29);
          answer.writeUIntBE(this.state.received, 33, 6); answer.writeUIntBE(this.state.forwarded, 39, 6);
          answer.writeUIntBE(this.state.lastReceivedAt ?? 0, 45, 6);
          input.send(answer, peer.port, peer.address, error => { if (error) fail(error); });
        } else if (acceptsFrame(bytes, config)) {
          if (output.getSendQueueCount() >= 2048) {
            fail(new Error('灯具网卡来不及发送，请检查链路速率和灯箱占用的域数')); return;
          }
          this.state.received++; this.state.lastReceivedAt = Date.now();
          output.send(bytes, error => {
            if (this.input !== input) return;
            if (error) fail(error); else this.state.forwarded++;
          });
        }
      });
      this.state.active = true; return this.status();
    } catch (reason) {
      fail(reason instanceof Error ? reason : new Error(String(reason))); throw reason;
    }
  }
}
