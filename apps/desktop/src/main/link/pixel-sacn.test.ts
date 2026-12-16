import { createSocket, Socket } from 'node:dgram';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { pixelDestinationSchema, pixelStageSchema, type PixelTrack } from '@tb/schema';
import { resolvePixelStage } from '@tb/core/link';
import { checkPixelRoute, PixelSacnSession } from './pixel-sacn';

const track: PixelTrack = { width: 171, height: 1, cues: [{ id: 'x', name: '灯箱', startMs: 10, durationMs: 3000, effect: 'solid',
  color: '#061721', secondColor: '#000000', periodMs: 1000 }] };
const device = { address: '127.0.0.1', universe: 42, universes: 2, cid: '22b166d5-7c1d-4071-b474-721e29e42056' };
it('检查逐个端口的本机路由，包含不同地址的接收器', async () => {
  const result = await checkPixelRoute({ ...device, localAddress: '127.0.0.1',
    bindings: [{ port: 2, address: '127.0.0.2', universe: 1, universes: 1, artNetAddress: 0 }] });
  expect(result.address).toBe(device.address);
  expect(result.bindings).toEqual([{ port: 2, localAddress: '127.0.0.1', address: '127.0.0.2' }]);
});

describe('独立灯箱 sACN 单播输出', () => {
  it('实际 UDP 接收端收到跨域颜色、低频保活和停播释放', async () => {
    const receiver = createSocket('udp4'), frames: Buffer[] = [], errors = vi.fn();
    receiver.on('message', data => frames.push(data));
    const ready = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await ready;
    const session = new PixelSacnSession(device, track, errors, receiver.address().port);
    try {
      await session.draw(20, 0); await session.draw(300, 100); await session.draw(900, 801);
      await session.close();
      await vi.waitFor(() => expect(frames).toHaveLength(12));
      const first = frames.find(frame => frame.readUInt16BE(113) === 42)!;
      expect(first.toString('ascii', 4, 16)).toBe('ASC-E1.17\0\0\0');
      expect(first.readUInt32BE(18)).toBe(4); expect(first.readUInt32BE(40)).toBe(2);
      expect(first.readUInt16BE(123)).toBe(511);
      expect([...first.subarray(126,129)]).toEqual([6,23,33]);
      const second = frames.filter(frame => frame.readUInt16BE(113) === 43);
      expect(second.map(frame => frame[111])).toEqual([1,2,3,4,5,6]);
      expect(second[0]!.readUInt16BE(123)).toBe(4);
      expect(second.map(frame => frame[112])).toEqual([0,0,0,64,64,64]);
      expect([...second.at(-1)!.subarray(126)]).toEqual([0,0,0]);
      expect(errors).not.toHaveBeenCalled();
    } finally { await session.close(); receiver.close(); }
  });
  it('超出指定域数会在创建网络套接字前报错', () => {
    expect(() => new PixelSacnSession({ ...device, universes: 1 }, track, vi.fn())).toThrow('超过本机指定的输出范围');
  });
});

it('二维矩阵从右上角逐行蛇形接线，按 GRB 发出', async () => {
  const receiver = createSocket('udp4');
  const ready = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await ready;
  const source: PixelTrack = { width: 2, height: 2, cues: [{ ...track.cues[0]!, effect: 'gradient', color: '#ff0000', secondColor: '#00ff00' }] };
  const session = new PixelSacnSession({ ...device, origin: 'topRight', layout: 'snakeRows', channels: 'GRB' }, source, vi.fn(), receiver.address().port);
  try {
    const first = new Promise<Buffer>(resolve => receiver.once('message', resolve)); await session.draw(20);
    const packet = await first;
    expect([...packet.subarray(126)]).toEqual([255,0,0, 0,255,0, 0,255,0, 255,0,0]);
  } finally { await session.close(); receiver.close(); }
});

it('紧接着定位到空白或另一片段时，用剩余的发送间隔唤醒输出，暂停期间只保活', async () => {
  const receiver = createSocket('udp4');
  const ready = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await ready;
  const colors: number[] = [];
  receiver.on('message', bytes => colors.push(bytes[126]!));
  const session = new PixelSacnSession(device, { ...track, width: 1 }, vi.fn(), receiver.address().port);
  try {
    await session.draw(20, 0);
    const delay = await session.draw(3015, 4);
    expect(delay).toBeGreaterThan(0); expect(delay).toBeLessThan(20);
    await session.draw(3015, 24);
    expect(await session.draw(3015, 100)).toBe(724);
    await session.draw(3015, 824);
    await session.draw(25, 849);
    await vi.waitFor(() => expect(colors).toEqual([6, 0, 0, 6]));
  } finally { await session.close(); receiver.close(); }
});

it('缺失的视频只报告一次并熄灭该片段，下一段照常输出', async () => {
  const receiver = createSocket('udp4'), colors: number[] = [];
  const ready = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await ready;
  receiver.on('message', packet => colors.push(packet[126]!));
  const video = { sha256: '1'.repeat(64), name: '找不到.mp4', width: 1, height: 1, frames: 30 };
  const cue = { ...track.cues[0]!, startMs: 0, durationMs: 1000, video };
  const read = vi.fn(() => Promise.reject(new Error('找不到灯箱视频'))), mediaFault = vi.fn();
  const session = new PixelSacnSession(device, { width: 1, height: 1, cues: [cue, { ...track.cues[0]!, startMs: 1000 }] },
    vi.fn(), receiver.address().port, read, mediaFault);
  try {
    await session.draw(0, 0); await session.draw(80, 80); await session.draw(1000, 1000);
    await vi.waitFor(() => expect(colors).toEqual([0, 6]));
    expect(read).toHaveBeenCalledTimes(1); expect(mediaFault).toHaveBeenCalledTimes(1);
  } finally { await session.close(); receiver.close(); }
});

it('RGBW 四通道跨域按实际 Z 层接线顺序和白光比例发送，空白释放', async () => {
  const receiver = createSocket('udp4'), packets: Buffer[] = [];
  receiver.on('message', data => packets.push(data));
  const bound = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await bound;
  const points: [number, number, number][] = Array.from({ length: 129 }, (_, i) => [i % 65, 0, i < 65 ? 1 : 0]);
  const cue = { ...track.cues[0]!, color: '#406080', script: [{ op: 'pixel' as const, x: 0, y: 0, z: 1, color: 0xffeecc }] };
  const session = new PixelSacnSession({ ...device, channels: 'WRGB', whiteMix: 0.5 }, { width: 65, height: 1, depth: 2, points, cues: [cue] }, vi.fn(), receiver.address().port);
  try {
    await session.draw(20, 0);
    await vi.waitFor(() => expect(packets).toHaveLength(2));
    const first = packets.find(p => p.readUInt16BE(113) === 42)!;
    expect(first.length).toBe(638); expect([...first.subarray(126,130)]).toEqual([102,153,136,102]);
    expect([...packets.find(p => p.readUInt16BE(113) === 43)!.subarray(126)]).toEqual([32,32,64,96]);
    const front = session.sentFrame(1);
    expect(front).toMatchObject({ width: 65, height: 1, slice: 1, position: 20, sequence: first[111] });
    expect([...front!.rgba.subarray(0, 4)]).toEqual([255, 238, 204, 255]);
    const back = session.sentFrame(0);
    expect([...back!.rgba.subarray(0, 4)]).toEqual([64, 96, 128, 255]);
    expect([...back!.rgba.subarray(256, 260)]).toEqual([0, 0, 0, 255]);
  } finally { await session.close(); receiver.close(); }
});

it('共用舞台按端口单播，起始通道跨域、异序白光、分区预览与停止包均对应实收字节', async () => {
  const receivers = [createSocket('udp4'), createSocket('udp4')];
  const frames: Buffer[][] = [[], []];
  let session: PixelSacnSession | undefined;
  try {
    for (const [index, receiver] of receivers.entries()) {
      receiver.on('message', data => frames[index]!.push(data));
      const ready = once(receiver, 'listening');
      receiver.bind(index === 0 ? 0 : receivers[0]!.address().port, index === 0 ? '127.0.0.1' : '127.0.0.2');
      await ready;
    }
    const first = { id: 'left', name: '左墙', width: 2, height: 1, x: 0, y: 0, layout: 'rows', reverse: true, port: 1, universe: 1, channel: 510, channels: 'GRB' };
    const stage = pixelStageSchema.parse({ width: 3, height: 1, groups: [first,
      { ...first, id: 'right', name: '右侧', width: 1, x: 2, port: 2, channel: 4, channels: 'WRGB' }] });
    const cue = { ...track.cues[0]!, startMs: 0, color: '#183048' };
    const source = resolvePixelStage({ width: 1, height: 1, cues: [cue], useStage: true }, stage);
    const dest = pixelDestinationSchema.parse({ ...device, localAddress: '127.0.0.1',
      bindings: [{ port: 2, address: '127.0.0.2', universe: 1, universes: 1 }] });
    session = new PixelSacnSession(dest, source, error => { throw error; }, receivers[0]!.address().port);
    await session.draw(0, 0);
    await vi.waitFor(() => expect(frames.map(values => values.length)).toEqual([2, 1]));
    expect([...frames[0]![0]!.subarray(635)]).toEqual([48, 24, 72]);
    expect([...frames[0]![1]!.subarray(126)]).toEqual([48, 24, 72]);
    expect([...frames[1]![0]!.subarray(126)]).toEqual([0, 0, 0, 24, 0, 24, 48]);
    source.cues = [{ ...cue, targetGroup: 'right' }];
    await session.draw(40, 40);
    expect([...session.sentFrame(0)!.rgba]).toEqual([0,0,0,255, 0,0,0,255, 24,48,72,255]);
    await session.close();
    await vi.waitFor(() => expect(frames.map(values => values.filter(bytes => bytes[112] === 64).length)).toEqual([6, 3]));
  } finally {
    await session?.close();
    for (const receiver of receivers) receiver.close();
  }
});

it('Art-Net 直连按节点的零基域地址发 ArtDmx，奇数通道补齐，停止发送黑场', async () => {
  const receiver = createSocket('udp4'), frames: Buffer[] = [];
  receiver.on('message', data => frames.push(data));
  const ready = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await ready;
  const sender = new PixelSacnSession({ ...device, artNetAddress: 0 }, track, vi.fn(), receiver.address().port);
  try {
    await sender.draw(20, 0); await sender.close();
    await vi.waitFor(() => expect(frames).toHaveLength(4));
    const first = frames[0]!, second = frames[1]!;
    expect(first.toString('ascii', 0, 8)).toBe('Art-Net\0');
    expect(first.readUInt16LE(8)).toBe(0x5000);
    expect(first.readUInt16BE(10)).toBe(14);
    expect(first[12]).toBe(1);
    expect(first.readUInt16LE(14)).toBe(0);
    expect(second.readUInt16LE(14)).toBe(1);
    expect(second.readUInt16BE(16)).toBe(4);
    expect([...second.subarray(18)]).toEqual([6,23,33,0]);
    expect(frames.slice(2).every(frame => frame.subarray(18).every(channel => channel === 0))).toBe(true);
  } finally { await sender.close(); receiver.close(); }
});

it('每个输出域使用独立的组播地址和包头，拒绝不匹配的地址和 Art-Net',async()=>{
  const config=pixelDestinationSchema.parse({...device,address:'239.255.0.42',localAddress:'127.0.0.1'});
  expect(pixelDestinationSchema.safeParse({...config,artNetAddress:0}).success).toBe(false);
  expect(pixelDestinationSchema.safeParse({...config,address:'239.255.0.43'}).success).toBe(false);
  expect(pixelDestinationSchema.safeParse({...config,universes:2,bindings:[
    {port:2,address:'239.255.0.43',universe:43,universes:1}]}).success).toBe(false);
  const sent: unknown[][]=[];
  const send=vi.spyOn(Socket.prototype,'send').mockImplementation((...args:unknown[])=>{
    const [data,port,address,cb]=args;
    if (!Buffer.isBuffer(data) || typeof cb !== 'function') throw new Error('无效 UDP 包');
    sent.push([data.readUInt16BE(113),port,address,data[126]]); cb(null,data.length);
  });
  const session=new PixelSacnSession(config,track,vi.fn());
  try {
    await session.draw(20,0);
    expect(sent).toEqual([[42,5568,'239.255.0.42',6],[43,5568,'239.255.0.43',6]]);
  } finally {try {await session.close();} finally {send.mockRestore();}}
});
