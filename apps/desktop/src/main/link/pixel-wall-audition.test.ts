import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { pixelWallControlSchema, type PixelCue, type PixelTrack, type PixelVideo } from '@tb/schema';
import { PixelSacnSession } from './pixel-sacn';
import { PixelWallAudition } from './pixel-wall-audition';

const destination = { address: '127.0.0.1', cid: crypto.randomUUID(), universe: 3, universes: 1 };
const lease = crypto.randomUUID();
const cue: PixelCue = { id: 'draft', name: '两格试调', effect: 'solid', color: '#000000', secondColor: '#000000',
  startMs: 0, durationMs: 4000, periodMs: 1000 };
const frame = { action: 'frame' as const, lease, level: 0.7, ms: 0 };
const base = { assertStopped: vi.fn(), prepare: () => Promise.resolve(destination), report: vi.fn(), ended: vi.fn() };

it('实灯收到编辑中的视频坐标和当前帧，移动期间保持同一输出，停止清零并释放', async () => {
  const receiver = createSocket('udp4'), packets: Buffer[] = [];
  receiver.on('message', packet => packets.push(packet));
  const listening = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await listening;
  const video = { name: '墙面标记.mp4', width: 1, height: 1, sha256: 'a'.repeat(64), frames: 30 };
  const readVideo = vi.fn((_video: PixelVideo, index: number) => Promise.resolve(Uint8Array.from([255, 64 + index, 0])));
  let sender: PixelSacnSession | null = null, drawn = Promise.resolve(0), now = 0;
  const wall = new PixelWallAudition({ ...base, output: fail => ({
    drawAtPosition: value => {
      sender ??= new PixelSacnSession(value.destination, value.track, error => fail(error.message), receiver.address().port, readVideo);
      drawn = sender.draw(value.ms, now += 80, value.soundLevel);
    },
    close: async () => { await drawn; await sender?.close(); }
  }) });
  try {
    await expect(wall.control(frame)).rejects.toThrow('已结束');
    await wall.control({ action: 'start', lease });
    const layout: PixelTrack = { width: 2, height: 1, cues: [] };
    const original = { ...cue, video, mediaRect: { x: 0, y: 0, width: 1, height: 1 } };
    await wall.control(pixelWallControlSchema.parse({ ...frame, layout, cue: original })); await drawn;
    await wall.control(pixelWallControlSchema.parse({ ...frame, ms: 33, geometry: { target: 'media', rect: { ...original.mediaRect, x: 1 } } })); await drawn;
    await wall.control({ action: 'stop', lease });
    await vi.waitFor(() => expect(packets).toHaveLength(6));
    expect([...packets[0]!.subarray(126)]).toEqual([255, 64, 0, 0, 0, 0]);
    expect([...packets[1]!.subarray(126)]).toEqual([0, 0, 0, 255, 65, 0]);
    expect(packets.slice(2).map(packet => packet[112])).toEqual([0, 64, 64, 64]);
    expect([...packets[2]!.subarray(126)]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(readVideo.mock.calls.map(([, index]) => index)).toEqual([0, 1]);
  } finally { await wall.release('结束测试'); receiver.close(); }
});

it('播放或 P1 接管立即撤销旧试调，只有清场完成后新试调才能占用', async () => {
  let finish = (): void => { throw new Error('输出尚未开始停止'); };
  const close = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const ended = vi.fn(), output = vi.fn(() => ({ drawAtPosition: vi.fn(), close }));
  const wall = new PixelWallAudition({ ...base, output, ended });
  await wall.control({ action: 'start', lease });
  const clearing = wall.release('P1 已接管');
  await expect(wall.control(frame)).rejects.toThrow('已结束');
  expect(wall.release('节目等待清场')).toBe(clearing);
  const next = crypto.randomUUID(), starting = wall.control({ action: 'start', lease: next });
  expect(output).toHaveBeenCalledTimes(1);
  finish(); await clearing; await starting;
  expect(output).toHaveBeenCalledTimes(2);
  expect(ended).toHaveBeenCalledWith({ lease, message: 'P1 已接管', failed: false });
  await wall.control({ action: 'stop', lease });
  expect(close).toHaveBeenCalledTimes(1);
  const stop = wall.control({ action: 'stop', lease: next }); finish(); await stop;
});

it('页面离开可取消尚在授权的开启，输出失败自动停止且迟到的帧不能重开', async () => {
  let grant = (): void => { throw new Error('未准备'); };
  const waiting = new Promise<void>(resolve => { grant = resolve; });
  const output = vi.fn((fault: (message: string) => void) => ({ drawAtPosition: () => fault('找不到视频'), close: vi.fn(() => Promise.resolve()) }));
  const ended = vi.fn();
  const wall = new PixelWallAudition({ ...base, output, ended, prepare: async check => { await waiting; check(); return destination; } });
  const start = wall.control({ action: 'start', lease });
  await wall.control({ action: 'stop', lease }); grant();
  await expect(start).rejects.toThrow('已结束');
  expect(output).not.toHaveBeenCalled();
  await wall.control({ action: 'start', lease });
  await wall.control({ ...frame, cue, layout: { width: 1, height: 1, cues: [] } });
  expect(ended).toHaveBeenLastCalledWith({ lease, message: '找不到视频', failed: true });
  await expect(wall.control(frame)).rejects.toThrow('已结束');
  expect(output.mock.results[0]!.value.close).toHaveBeenCalledOnce();
});

it('关闭上一页报错仍能重新试调，旧设备迟到的错误不会撤销新输出', async () => {
  const close = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('没有收到停止确认')).mockResolvedValue(undefined);
  const ended = vi.fn(), drawAtPosition = vi.fn();
  const callbacks: Array<(message: string) => void> = [];
  const output = (failed: (message: string) => void) => { callbacks.push(failed); return { close, drawAtPosition }; };
  const wall = new PixelWallAudition({ ...base, ended, output });
  await wall.control({ action: 'start', lease });
  await expect(wall.release('窗口已关闭')).rejects.toThrow('没有收到停止确认');
  expect(ended).toHaveBeenLastCalledWith({ lease, failed: true, message: '停止实灯试调失败：没有收到停止确认' });
  const next = crypto.randomUUID();
  await wall.control({ action: 'start', lease: next });
  callbacks[0]!('旧接收器未响应');
  expect(ended).toHaveBeenLastCalledWith({ lease, failed: true, message: '旧接收器未响应' });
  await wall.control({ ...frame, lease: next, cue, layout: { width: 1, height: 1, cues: [] } });
  expect(drawAtPosition).toHaveBeenCalledOnce();
  await wall.control({ action: 'stop', lease: next });
});
