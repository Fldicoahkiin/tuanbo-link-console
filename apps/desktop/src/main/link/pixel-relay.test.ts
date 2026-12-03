import { createSocket, Socket } from 'node:dgram';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { pixelDestinationSchema, pixelRelayConfigSchema } from '@tb/schema';
import { checkPixelUnicast, checkRelayReply, PixelRelay } from './pixel-relay';
import { PixelSacnSession } from './pixel-sacn';

async function bind(address: string): Promise<Socket> {
  const socket = createSocket('udp4');
  const ready = once(socket, 'listening'); socket.bind(0, address); await ready;
  return socket;
}

it('两跳单播实收跨域节目，检查不出灯，只转发允许来源和域，停播结束包原样送达', async () => {
  const node = await bind('127.0.0.2'), sender = await bind('127.0.0.1'), stranger = await bind('127.0.0.3');
  const reserve = await bind('127.0.0.1'), ingress = reserve.address().port;
  await new Promise<void>(done => reserve.close(done));
  const fault = vi.fn();
  const relay = new PixelRelay(fault, ingress, node.address().port);
  const config = pixelRelayConfigSchema.parse({ source: '127.0.0.1', receiver: '127.0.0.2', universe: 42, universes: 2 });
  const destination = pixelDestinationSchema.parse({ address: '127.0.0.1', universe: 42, universes: 2, viaRelay: true, cid: '22b166d5-7c1d-4071-b474-721e29e42056' });
  const session = new PixelSacnSession(destination, { width: 171, height: 1, cues: [{
    id: 'a', name: '红', startMs: 0, durationMs: 1000, effect: 'solid', color: '#ff1011', secondColor: '#000000', periodMs: 1000
  }] }, fault, ingress);
  const frames: Buffer[] = [];
  node.on('message', bytes => frames.push(bytes));
  try {
    await relay.start(config);
    await new Promise<void>(done => sender.connect(ingress, destination.address, done));
    await expect(checkRelayReply(sender, destination)).resolves.toEqual({ receiver: config.receiver, received: 0, forwarded: 0, lastReceivedAt: null });
    await expect(checkRelayReply(sender, { ...destination, universe: 41 })).rejects.toThrow('域');
    await new Promise<void>(done => stranger.connect(ingress, destination.address, done));
    await expect(checkRelayReply(stranger, destination, 75)).rejects.toThrow('没有回应');
    expect(frames).toHaveLength(0);
    await session.draw(20, 0);
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    expect(frames.map(frame => frame.readUInt16BE(113)).sort()).toEqual([42, 43]);
    expect([...frames[0]!.subarray(126,129)]).toEqual([255,16,17]);
    const foreignUniverse = Buffer.from(frames[0]!); foreignUniverse.writeUInt16BE(44, 113);
    sender.send(foreignUniverse); stranger.send(frames[0]!); sender.send(Buffer.alloc(175));
    await session.close();
    await vi.waitFor(() => expect(frames).toHaveLength(10));
    expect(frames.filter(frame => frame[112] === 0x40)).toHaveLength(6);
    const status = await checkRelayReply(sender, destination);
    expect(status).toMatchObject({ received: 10, forwarded: 10 });
    expect(status.lastReceivedAt).toBeGreaterThan(0); expect(fault).not.toHaveBeenCalled();
    expect(relay.stop().active).toBe(false);
    await expect(checkRelayReply(sender, destination, 100)).rejects.toThrow();
    await relay.start(config); expect(relay.status().received).toBe(0);
  } finally { await session.close(); relay.stop(); node.close(); sender.close(); stranger.close(); }
});

it('拒绝本机网段的广播和网络地址，按子网掩码判断，也允许以 255 结尾的设备地址', () => {
  const nic = { address: '2.12.0.10', netmask: '255.255.254.0', family: 'IPv4' as const, mac: '', internal: false, cidr: '2.12.0.10/23' };
  expect(() => checkPixelUnicast('2.12.1.255', { eth: [nic] })).toThrow('广播');
  expect(() => checkPixelUnicast('2.12.0.0', { eth: [nic] })).toThrow('网段');
  expect(() => checkPixelUnicast('2.12.0.255', { eth: [nic] })).not.toThrow();
});

it('接收端口被占用时保留原因，释放端口后可以手动开启和停止', async () => {
  const occupied = await bind('0.0.0.0');
  const fault = vi.fn(), relay = new PixelRelay(fault, occupied.address().port, 5568);
  const config = { source: '127.0.0.1', receiver: '127.0.0.2', universe: 1, universes: 1 };
  try {
    await expect(relay.start(config)).rejects.toThrow();
    expect(relay.status()).toMatchObject({ active: false, received: 0 });
    expect(relay.status().error).not.toBe('');
    expect(fault).toHaveBeenCalledOnce();
  } finally { occupied.close(); relay.stop(); }
  try {
    await relay.start(config);
    await expect(relay.start(config)).rejects.toThrow('正在运行');
    expect(relay.status().active).toBe(true);
  } finally { relay.stop(); }
});

it('为多域停止时的连续结束包预留接收空间', async () => {
  const relay = new PixelRelay(vi.fn(), 0, 5568);
  const size = vi.spyOn(Socket.prototype, 'getRecvBufferSize').mockReturnValue(65536);
  const resize = vi.spyOn(Socket.prototype, 'setRecvBufferSize');
  try {
    await relay.start({ source: '127.0.0.1', receiver: '127.0.0.2', universe: 1, universes: 100 });
    expect(resize.mock.calls[0]?.[0]).toBeGreaterThanOrEqual(100 * 638 * 4);
  } finally { relay.stop(); size.mockRestore(); resize.mockRestore(); }
});
