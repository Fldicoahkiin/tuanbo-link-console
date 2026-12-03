import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { PixelTrack } from '@tb/schema';
import { pixelTimelinePosition } from '@tb/core/link';
import { PixelProgramOutput } from './pixel-program-output';

const transport = vi.hoisted(() => ({ events: null as EventEmitter | null, post: vi.fn() }));
vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  return { Worker: class extends Emitter {
    constructor() { super(); transport.events = this; }
    postMessage = transport.post;
    unref() { return this; }
    terminate() { return Promise.resolve(0); }
  } };
});

it('万段节目起播只传当前片段，连续定位只取最后位置，换歌先释放旧输出', async () => {
  const track: PixelTrack = { width: 32, height: 8, cues: Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i), name: '灯效', startMs: 100 * i, durationMs: 50, color: '#ff0000', secondColor: '#123456', effect: 'pulse', periodMs: 500
  })) };
  const destination = { address: '127.0.0.1', universe: 1, universes: 2, cid: crypto.randomUUID() };
  const fault = vi.fn(), output = new PixelProgramOutput(fault);
  const draw = (ms: number, item = '节目') => output.draw({ item, track, destination, ms }, '30', 0);
  const ready = () => transport.events!.emit('message', 'ready');
  const setup = { destination, width: 32, height: 8 };
  draw(0);
  expect(transport.post).toHaveBeenLastCalledWith({ position: 0, setup, cue: track.cues[0] });
  draw(10); ready();
  expect(transport.post).toHaveBeenCalledTimes(1);
  draw(40);
  expect(transport.post).toHaveBeenLastCalledWith({ position: 33 });
  draw(105); draw(999900); ready();
  expect(transport.post).toHaveBeenLastCalledWith({ position: 999900, cue: track.cues.at(-1) });
  draw(999975); ready();
  expect(transport.post).toHaveBeenLastCalledWith({ position: 999967, cue: null });
  ready();
  for (let i = 0; i < 1000; i++) draw(1000000 + i);
  expect(transport.post).toHaveBeenCalledTimes(4);
  output.stop(); draw(0, '下一首');
  expect(transport.post).toHaveBeenLastCalledWith('stop');
  ready();
  expect(transport.post).toHaveBeenLastCalledWith({ position: 0, setup, cue: track.cues[0] });
  const closing = output.close(); ready(); ready(); await closing;
  expect(fault).not.toHaveBeenCalled();
});

it('静态灯色期间不逐个转发声卡位置，进入淡出和回到静态段时都刷新', async () => {
  transport.post.mockClear();
  const destination = { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() };
  const track: PixelTrack = { width: 1, height: 1, cues: [{ id: 'a', name: '灯箱', startMs: 0, durationMs: 20000,
    color: '#ff0000', secondColor: '#000000', effect: 'solid', periodMs: 500, fadeOutMs: 1000 }] };
  const output = new PixelProgramOutput(vi.fn());
  const draw = (ms: number) => output.draw({ item: '歌', track, destination, ms }, '30', 0);
  const ready = () => transport.events!.emit('message', 'ready');
  draw(0); ready();
  for (let ms = 1; ms < 19000; ms++) draw(ms);
  expect(transport.post).toHaveBeenCalledTimes(1);
  draw(19500); expect(transport.post).toHaveBeenLastCalledWith({ position: 19500 }); ready();
  draw(18000); expect(transport.post).toHaveBeenLastCalledWith({ position: 18000 }); ready();
  const closing = output.close(); ready(); await closing;
});

it.each([['24', 84, 83], ['30', 34, 33], ['29.97df', 34, 33]] as const)(
  '%s fps 实灯接收与编辑画布同一毫秒，不再换算；拖动尺寸只传矩形', async (rate, playerMs, expected) => {
    transport.post.mockClear();
    const destination = { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() };
    const track: PixelTrack = { width: 2, height: 1, cues: [{ id: 'draft', name: '灯箱', startMs: 0, durationMs: 1000,
      color: '#ffffff', secondColor: '#000000', effect: 'solid', periodMs: 500, image: { name: '图', width: 1, height: 1, rgba: '/////w==' } }] };
    const output = new PixelProgramOutput(vi.fn());
    const ms = pixelTimelinePosition(playerMs, rate, 0), frame = { item: '试调', track, destination, ms };
    expect(ms).toBe(expected);
    output.drawAtPosition(frame);
    expect(transport.post).toHaveBeenLastCalledWith(expect.objectContaining({ position: expected, cue: track.cues[0] }));
    const ready = () => transport.events!.emit('message', 'ready');
    ready();
    const rect = { x: 1, y: -0.5, width: 2, height: 3 };
    track.cues = [{ ...track.cues[0]!, mediaRect: rect }];
    output.drawAtPosition(frame);
    expect(transport.post).toHaveBeenLastCalledWith({ position: expected, geometry: { target: 'media', rect } });
    ready();
    const closing = output.close(); ready(); await closing;
  }
);

it('输出线程失去响应时，关窗和接管共用一次有超时的关闭，迟到的帧不能重开', async () => {
  transport.post.mockClear();
  vi.useFakeTimers();
  try {
    const fault = vi.fn(), output = new PixelProgramOutput(fault);
    const track: PixelTrack = { width: 1, height: 1, cues: [] };
    const frame = { item: '试调', track, ms: 0, destination: { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() } };
    output.drawAtPosition(frame);
    const closing = output.close();
    expect(output.close()).toBe(closing);
    await vi.runAllTimersAsync();
    await closing;
    expect(fault).toHaveBeenCalledWith(expect.stringContaining('停止输出超时'));
    output.drawAtPosition(frame);
    expect(transport.post).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
