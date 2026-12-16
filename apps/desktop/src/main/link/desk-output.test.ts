import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { demoDesk, deskIdle, emptyInternalPlayerState } from '@tb/core/link';
import { createEmptyLinkProject, rundownItemSchema, type DeskRoute, type LinkProject } from '@tb/schema';
import { DeskOutput, validateDeskRoute } from './desk-output';
import { deskPacket, openDeskTransport } from './desk-transport';
import { artRdm, rdmResult } from './desk-nodes';
import { needsProductLicense } from './license-access';

const route: DeskRoute = { protocol: 'Art-Net', host: '127.0.0.1', start: 1, count: 1, hz: 40, port: 'COM1' };
function setup() {
  const project: LinkProject & { desk: ReturnType<typeof demoDesk> } = { ...createEmptyLinkProject('节目'), playbackSource: 'internal', desk: demoDesk(), schemaVersion: 20 as const };
  const version = { sessionId: randomUUID(), revision: 0 };
  const source = { project, version, state: emptyInternalPlayerState };
  const send = vi.fn<(frame: Map<number, Uint8Array>, end?: boolean) => Promise<void>>().mockResolvedValue(undefined);
  const close = vi.fn(),
    log = vi.fn();
  const open = vi.fn(() => Promise.resolve({ send, close }));
  const read = vi.fn(() => source);
  const monitor = vi.fn<(open: boolean) => Promise<void>>().mockResolvedValue(undefined);
  const service = new DeskOutput({
    open,
    read,
    log,
    monitor,
    gate: () => ({ kind: 'allow' }),
    pixel: () => Promise.resolve(undefined)
  });
  const start = { kind: 'start', projectId: project.projectId, ...version, route, live: { ...deskIdle, follow: false, base: 0 } };
  return { service, start, source, read, open, send, close, log, monitor };
}
describe('软件控台实灯输出', () => {
  it('查询、黑场和停止无需重新激活，出灯与解除黑场要授权', () => {
    for (const kind of ['status', 'blackout', 'stop']) expect(needsProductLicense('link:desk-control', { kind })).toBe(false);
    expect(needsProductLicense('link:desk-control', setup().start)).toBe(true);
    expect(needsProductLicense('link:desk-control', { kind: 'mix', live: deskIdle })).toBe(true);
  });
  it('离开时关闭独立窗，迟到的授权不能再打开窗口', async () => {
    const { service, monitor } = setup();
    let resume!: () => void;
    const opening = service.control({ kind: 'monitor', open: true }, () => new Promise(resolve => { resume = resolve; }));
    await service.control({ kind: 'monitor', open: false });
    resume();
    await opening;
    expect(monitor.mock.calls).toEqual([[false]]);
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
  it('自检和直出都核对后台版本，切换 P1 后不能打开接口', async () => {
    const { service, start, source, open } = setup();
    for (const kind of ['check', 'start']) {
      await expect(service.control({ ...start, kind, revision: 2 })).rejects.toThrow('这版配灯');
    }
    source.project.playbackSource = 'p1';
    for (const kind of ['check', 'start']) await expect(service.control({ ...start, kind })).rejects.toThrow('联动台播放');
    expect(open).not.toHaveBeenCalled();
  });
  it('在设备操作等授权时退出，也不会继续访问设备', async () => {
    const { service } = setup();
    let resume!: () => void;
    const write = vi.fn(() => Promise.resolve());
    const pending = service.withNodes(write, () => new Promise(resolve => { resume = resolve; }));
    await service.stop();
    resume();
    await expect(pending).rejects.toThrow('已取消');
    expect(write).not.toHaveBeenCalled();
  });
  it('退出软件控台就取消仍在等设备表的 RDM 改址，不写下一台', async () => {
    const { service } = setup();
    const write = vi.fn();
    const scanning = service.withNodes(async check => {
      await service.stop();
      check();
      write();
    });
    await expect(scanning).rejects.toThrow('已取消');
    expect(write).not.toHaveBeenCalled();
  });
  it('改节目名或顺序不干扰输出，撤销改动改变了场景编排时先黑场退出', async () => {
    vi.useFakeTimers();
    try {
      const { service, source, start, send, close } = setup();
      const track = { bpm: 120, delay: 0, cues: [{ at: 0, slot: 0, fade: 0, auto: false }] };
      const a = rundownItemSchema.parse({ id: 'a', title: 'A', deskTrack: track });
      const b = rundownItemSchema.parse({ id: 'b', title: 'B' });
      source.project.rundown = [a, b];
      await service.control({ ...start, live: deskIdle });
      source.state = { ...source.state, itemId: 'a', status: 'playing', positionMs: 500 };
      source.project.rundown = [b, { ...a, title: '新名字', deskTrack: structuredClone(track) }];
      await vi.advanceTimersByTimeAsync(25);
      expect(send.mock.calls.at(-1)![0].get(1)![0]).toBeGreaterThan(0);
      expect(close).not.toHaveBeenCalled();
      source.project.rundown = [b, { ...a, deskTrack: { ...track, delay: 25 } }];
      await vi.advanceTimersByTimeAsync(25);
      expect(send.mock.calls.at(-1)![0].get(1)![0]).toBe(0);
      expect((await service.control({ kind: 'status' })).error).toContain('编排');
      expect(close).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('节目从歌曲位置取灯光，暂停保持，回跳和换歌立即定位，切工程发黑场退出', async () => {
    vi.useFakeTimers();
    try {
      const { service, source, start, send, close } = setup();
      source.project.rundown = ['a', 'b'].map((id, i) => rundownItemSchema.parse({
        id, title: id, deskTrack: { bpm: 120, delay: 100, cues: [
          { at: 100, slot: i ? 8 : 0, fade: 0, auto: false },
          { at: 300, slot: i ? 0 : 8, fade: 0, auto: false }
        ] }
      }));
      const dim = () => send.mock.calls.at(-1)![0].get(1)![0];
      await service.control({ ...start, live: deskIdle });
      expect(dim()).toBe(0);
      source.state = { ...source.state, itemId: 'a', status: 'playing', positionMs: 199, mtcPositionMs: 480199 };
      await vi.advanceTimersByTimeAsync(25);
      expect(dim()).toBe(0);
      source.state = { ...source.state, positionMs: 200, status: 'paused' };
      await vi.advanceTimersByTimeAsync(500);
      expect(dim()).toBeGreaterThan(0);
      source.state = { ...source.state, positionMs: 400, status: 'playing' };
      await vi.advanceTimersByTimeAsync(25);
      expect(dim()).toBe(0);
      source.state = { ...source.state, positionMs: 200 };
      await vi.advanceTimersByTimeAsync(25);
      expect(dim()).toBeGreaterThan(0);
      source.state = { ...source.state, itemId: 'b' };
      await vi.advanceTimersByTimeAsync(25);
      expect(dim()).toBe(0);
      source.state = { ...source.state, positionMs: 450 };
      await vi.advanceTimersByTimeAsync(25);
      expect(dim()).toBeGreaterThan(0);
      source.version.sessionId = randomUUID();
      await vi.advanceTimersByTimeAsync(25);
      const stopped = await service.control({ kind: 'status' });
      expect(stopped.active).toBe(false);
      expect(stopped.error).toContain('切换');
      expect(dim()).toBe(0);
      expect(close).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('黑场优先于还在等授权的亮灯命令，停止 sACN 时按顺序终止', async () => {
    const { service, start, send } = setup();
    await service.control({ ...start, route: { ...route, protocol: 'sACN' } });
    const pending = service.control({ kind: 'mix', live: start.live }, () => Promise.resolve());
    await service.control({ kind: 'blackout' });
    await pending;
    expect((await service.control({ kind: 'status' })).blackout).toBe(true);
    await service.stop();
    const tail = send.mock.calls.slice(-4);
    expect(tail.map(([frame]) => frame.get(1)![0])).toEqual([0, 0, 0, 0]);
    expect(tail.map(([, end]) => !!end)).toEqual([false, true, true, true]);
  });
  it('灯箱的第二个接收器也参与检查，另一域或另一台接收器可以分开用', () => {
    const rig = demoDesk();
    const pixel = { address: '192.168.99.13', universe: 10, universes: 1, cid: randomUUID(),
      bindings: [{ address: route.host, port: 2, universe: 11, universes: 3 }] };
    const desk = { ...route, protocol: 'sACN' as const, start: 10, count: 2 };
    expect(() => validateDeskRoute(rig, desk, pixel)).toThrow('灯箱');
    expect(() => validateDeskRoute(rig, { ...desk, count: 1 }, pixel)).not.toThrow();
    expect(() => validateDeskRoute(rig, { ...desk, host: '192.168.99.17' }, pixel)).not.toThrow();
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
