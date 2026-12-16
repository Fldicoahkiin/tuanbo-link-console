import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { demoDesk, deskIdle, emptyInternalPlayerState } from '@tb/core/link';
import { createEmptyLinkProject, type DeskRoute } from '@tb/schema';
import { DeskOutput, validateDeskRoute } from './desk-output';
import { deskPacket, openDeskTransport } from './desk-transport';
import { artRdm, rdmResult } from './desk-nodes';
import { needsProductLicense } from './license-access';

const route: DeskRoute = { protocol: 'Art-Net', host: '127.0.0.1', start: 1, count: 1, hz: 40, port: 'COM1' };
function setup() {
  const project = { ...createEmptyLinkProject('节目'), playbackSource: 'internal' as const, desk: demoDesk(), schemaVersion: 20 as const };
  const version = { sessionId: randomUUID(), revision: 0 };
  const source = { project, version, state: emptyInternalPlayerState };
  const send = vi.fn<(frame: Map<number, Uint8Array>, end?: boolean) => Promise<void>>().mockResolvedValue(undefined);
  const close = vi.fn(),
    log = vi.fn();
  const open = vi.fn(() => Promise.resolve({ send, close }));
  const read = vi.fn(() => source);
  const service = new DeskOutput({
    open,
    read,
    log,
    monitor: () => Promise.resolve(),
    gate: () => ({ kind: 'allow' }),
    pixel: () => Promise.resolve(undefined)
  });
  const start = { kind: 'start', projectId: project.projectId, ...version, route, live: { ...deskIdle, follow: false, base: 0 } };
  return { service, start, source, read, open, send, close, log };
}
describe('软件控台实灯输出', () => {
  it('查询、黑场和停止无需重新激活，出灯与解除黑场要授权', () => {
    for (const kind of ['status', 'blackout', 'stop']) expect(needsProductLicense('link:desk-control', { kind })).toBe(false);
    expect(needsProductLicense('link:desk-control', setup().start)).toBe(true);
    expect(needsProductLicense('link:desk-control', { kind: 'mix', live: deskIdle })).toBe(true);
  });
  it('自检不发灯，停止时发黑场并保留光闸，只有一次释放', async () => {
    const { service, start, send, close, source } = setup();
    await service.control({ ...start, kind: 'check' });
    expect(send).not.toHaveBeenCalled();
    source.project.desk.scenes[0]!.layers[0]!.pan = 0.23;
    expect((await service.control(start)).sent).toBe(1);
    expect(send.mock.calls[0]![0].get(1)![0]).toBeGreaterThan(0);
    await service.control({ kind: 'stop' });
    await service.stop();
    expect(send).toHaveBeenCalledTimes(2);
    const frame = send.mock.calls[1]![0].get(1)!;
    expect([frame[0], frame[12]]).toEqual([0, 255]);
    expect(frame.slice(4, 8)).toEqual(send.mock.calls[0]![0].get(1)!.slice(4, 8));
    expect(close).toHaveBeenCalledTimes(2);
  });
  it('授权晚到不盖过停止，工程版本不同拒绝开启', async () => {
    const { service, start, open } = setup();
    const waiting = service.control(start, () => Promise.resolve());
    await service.control({ kind: 'stop' });
    expect((await waiting).active).toBe(false);
    await expect(service.control({ ...start, revision: 1 })).rejects.toThrow('这版配灯');
    expect(open).not.toHaveBeenCalled();
  });
  it('发送出错不重试，状态与日志都报告', async () => {
    const { service, start, send, log } = setup();
    send.mockRejectedValueOnce(new Error('设备断开'));
    expect(await service.control(start)).toMatchObject({ active: false, error: '设备断开' });
    await service.stop();
    expect(send).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('设备断开', true);
  });
  it('拒绝灯箱重叠域和未经确认的灯库', () => {
    const rig = demoDesk();
    expect(() =>
      validateDeskRoute(rig, route, { address: route.host, universe: 1, universes: 2, artNetAddress: 0, cid: randomUUID() })
    ).toThrow('灯箱');
    rig.profiles[3]!.reviewed = false;
    expect(() => validateDeskRoute(rig, route)).toThrow('确认');
  });
  it.each(['Art-Net', 'sACN'] as const)('本机接收 %s 完整 512 个地址、首尾值与域号', async (protocol) => {
    const socket = createSocket('udp4');
    socket.bind(protocol === 'sACN' ? 5568 : 6454, '127.0.0.1');
    await once(socket, 'listening');
    const dest = { ...route, protocol, start: 251, count: 8 };
    const transport = await openDeskTransport(dest, (error) => {
      throw error;
    });
    try {
      const values = new Uint8Array(512);
      values[0] = 9;
      values[511] = 234;
      const packet = once(socket, 'message', { signal: AbortSignal.timeout(1500) });
      await transport.send(new Map([[7, values]]));
      const [b] = (await packet) as [Buffer];
      expect(b.length).toBe(protocol === 'sACN' ? 638 : 530);
      expect(protocol === 'sACN' ? b.readUInt16BE(113) : b.readUInt16LE(14)).toBe(257);
      expect(b.subarray(-512)).toEqual(Buffer.from(values));
    } finally {
      transport.close();
      socket.close();
    }
  });
  it('USB Pro 帧带起始码和结束符，sACN 明确终止', () => {
    const values = new Uint8Array(512);
    const b = deskPacket({ ...route, protocol: 'USB' }, 1, values, 0);
    expect([...b.subarray(0, 5), b.at(-1)]).toEqual([126, 6, 1, 2, 0, 231]);
    expect(deskPacket({ ...route, protocol: 'sACN' }, 1, values, 1, true)[112]).toBe(64);
  });
  it('RDM 写入响应核对 UID、事务号、校验和和状态', () => {
    const q = artRdm(0x102, '123400001234', 0xf0, 256);
    expect(q.readUInt16BE(47)).toBe(256);
    const response = Buffer.from(q.subarray(0, 49));
    q.copy(response, 26, 32, 38);
    q.copy(response, 32, 26, 32);
    response[25] = 24;
    response[39] = 0;
    response[43] = 0x31;
    response[46] = 0;
    response.writeUInt16BE(
      response.subarray(24, 47).reduce((n, v) => n + v, 204),
      47
    );
    expect(rdmResult(response, q)).toEqual(Buffer.alloc(0));
    response[38] = 0;
    expect(rdmResult(response, q)).toBeNull();
  });
});
