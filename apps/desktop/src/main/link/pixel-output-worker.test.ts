import { createSocket } from 'node:dgram';
import { once, EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { PixelCue } from '@tb/schema';

const parent = vi.hoisted(() => ({ port: null as EventEmitter | null, post: vi.fn() }));
vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  const port = Object.assign(new Emitter(), { postMessage: parent.post });
  parent.port = port;
  return { parentPort: port, workerData: null };
});

it('暂停定位后没有新位置也会发出最终颜色，停播后取消待发帧和保活', async () => {
  const receiver = createSocket('udp4');
  const listening = once(receiver, 'listening'); receiver.bind(0, '127.0.0.1'); await listening;
  const nodePort = receiver.address().port;
  // Use the production sender and a private ephemeral port instead of a show device.
  vi.doMock('./pixel-sacn', async () => {
    const { PixelSacnSession: Sender } = await vi.importActual<typeof import('./pixel-sacn')>('./pixel-sacn');
    return { PixelSacnSession: class extends Sender {
      constructor(...args: ConstructorParameters<typeof Sender>) { super(args[0], args[1], args[2], nodePort); }
    } };
  });
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  const bytes: number[] = [];
  receiver.on('message', packet => bytes.push(packet[126]!));
  const send = (message: unknown) => new Promise<void>((resolve, reject) => {
    parent.post.mockImplementationOnce((reply: unknown) => reply === 'ready' ? resolve() : reject(new Error(JSON.stringify(reply))));
    parent.port!.emit('message', message);
  });
  const cue: PixelCue = { id: 'a', name: '红', startMs: 0, durationMs: 100, effect: 'solid', periodMs: 400,
    color: '#ff0000', secondColor: '#000000' };
  try {
    await import('./pixel-output-worker');
    const first = once(receiver, 'message');
    await send({ position: 0, setup: { width: 1, height: 1, destination: { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() } }, cue });
    await first;
    await send({ position: 150, cue: null });
    await send({ position: 201, cue: { ...cue, id: 'b', startMs: 200, color: '#330000' } });
    const final = once(receiver, 'message');
    await vi.advanceTimersByTimeAsync(24); await final;
    expect(bytes).toEqual([255, 51]);
    const keepAlive = once(receiver, 'message');
    await vi.advanceTimersByTimeAsync(800); await keepAlive;
    expect(bytes).toEqual([255, 51, 51]);
    await send({ position: 101, cue: null });
    await send('stop');
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); receiver.close(); vi.doUnmock('./pixel-sacn'); }
});
