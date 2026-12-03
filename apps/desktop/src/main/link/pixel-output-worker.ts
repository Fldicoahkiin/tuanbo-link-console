import { parentPort } from 'node:worker_threads';
import { z } from 'zod';
import { pixelDestinationSchema, pixelTrackSchema } from '@tb/schema';
import { PixelSacnSession } from './pixel-sacn';

const port = parentPort;
const frame = z.object({ position: z.number().finite().nonnegative(), setup: z.object({ destination: pixelDestinationSchema, track: pixelTrackSchema }).optional() }).strict();
let session: PixelSacnSession | null = null;
const fail = (error: unknown) => port?.postMessage({ error: error instanceof Error ? error.message : String(error) });
let positionMs = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let pending = Promise.resolve();
let refreshing = false;
function clearRefresh(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
function keepAlive(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (refreshing) return;
    refreshing = true;
    pending = pending.then(async () => { await session?.draw(positionMs); })
      .catch(error => { clearRefresh(); fail(error); }).finally(() => { refreshing = false; });
  }, 800);
  timer.unref();
}
async function receive(value: unknown) {
  if (value === 'stop') {
    clearRefresh();
    const old = session; session = null; await old?.close();
  } else {
    const { position, setup } = frame.parse(value);
    if (setup) {
      const old = session; session = null; await old?.close();
      session = new PixelSacnSession(setup.destination, setup.track, fail);
    }
    if (!session) throw new Error('灯箱输出还没有准备好');
    positionMs = position; await session.draw(position); keepAlive();
  }
  port?.postMessage('ready');
}
port?.on('message', (value: unknown) => { pending = pending.then(() => receive(value)).catch(error => { clearRefresh(); fail(error); }); });
