import { readPixelVideo } from './pixel-video-files';
import { parentPort, workerData } from 'node:worker_threads';
import { z } from 'zod';
import { withPixelCueGeometry } from '@tb/core/link';
import { pixelMusicFrameSchema, type PixelMusicFrame, pixelOutputSliceSchema, pixelCueGeometrySchema, pixelCueSchema, pixelDestinationSchema, pixelTrackSchema, pixelGroupSchema, type PixelOutputTrack } from '@tb/schema';
import { PixelSacnSession } from './pixel-sacn';

const port = parentPort;
const media = z.object({ cache: z.string().optional(), document: z.string().optional() }).nullish().parse(workerData);
const setupSchema = z.object({ width: pixelTrackSchema.shape.width, height: pixelTrackSchema.shape.height, depth: pixelTrackSchema.shape.depth, points: pixelTrackSchema.shape.points, sliceOrder: pixelTrackSchema.shape.sliceOrder, groups: z.array(pixelGroupSchema).max(512).optional(), destination: pixelDestinationSchema }).strict();
const frame = z.object({ music: pixelMusicFrameSchema.optional(), position: z.number().finite().nonnegative(), level: z.number().min(0).max(1).optional(), setup: setupSchema.optional(),
  cue: pixelCueSchema.nullable().optional(), geometry: pixelCueGeometrySchema.optional() }).strict();
let session: PixelSacnSession | null = null;
let track: PixelOutputTrack | null = null;
let musicFrame: PixelMusicFrame | undefined;
let positionMs = 0, soundLevel = 0;
let pending = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | null = null;
let wakeAt = 0;
let failed = false;

function cancelWake(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
function fail(error: unknown): void {
  if (failed) return;
  failed = true;
  cancelWake();
  const reason = error instanceof Error ? error.message : String(error);
  const old = session;
  session = null;
  // The parent terminates the worker once it receives the error. Release the previously
  // lit universes first, including when a later edit failed during rendering or sending.
  void Promise.resolve(old?.close()).then(() => port?.postMessage({ error: reason }), cleanup => {
    port?.postMessage({ error: reason + '。灯箱停止输出失败：' + String(cleanup) });
  });
}
async function draw(): Promise<void> {
  if (!session) return;
  const now = performance.now();
  const deadline = now + await session.draw(positionMs, now, soundLevel, musicFrame);
  if (failed) return;
  if (timer && Math.abs(wakeAt - deadline) < 1) return;
  cancelWake(); wakeAt = deadline;
  const scheduled = setTimeout(() => {
    pending = pending.then(async () => {
      if (timer !== scheduled) return;
      timer = null; await draw();
    }).catch(fail);
  }, Math.max(1, Math.ceil(deadline - performance.now())));
  timer = scheduled;
  timer.unref();
}
const monitorRequest = z.object({ monitor: z.number().int().positive(), slice: pixelOutputSliceSchema }).strict();

async function receive(value: unknown): Promise<void> {
  if (typeof value === 'object' && value !== null && 'monitor' in value) {
    const { monitor, slice } = monitorRequest.parse(value);
    try { port?.postMessage({ monitor, frame: failed ? null : session?.sentFrame(slice) ?? null }); }
    catch (error) { port?.postMessage({ monitor, error: error instanceof Error ? error.message : String(error) }); }
    return;
  }
  if (failed) return;
  if (value === 'stop') {
    cancelWake();
    const old = session; session = null; track = null; await old?.close();
  } else {
    const { position, setup, cue, geometry, level, music } = frame.parse(value);
    if (setup) {
      cancelWake();
      const old = session; session = null; await old?.close();
      track = { groups: setup.groups, width: setup.width, height: setup.height, depth: setup.depth, sliceOrder: setup.sliceOrder, points: setup.points, cues: [] };
      session = new PixelSacnSession(setup.destination, track, fail, undefined, (video, index) => {
        if (!media?.cache) throw new Error('无法访问灯箱视频素材库');
        return readPixelVideo(media.cache, video, index, media.document);
      }, error => port?.postMessage({ mediaError: error.message }));
    }
    if (!session || !track) throw new Error('灯箱输出还没有准备好');
    if (cue !== undefined) track.cues = cue ? [cue] : [];
    else if (geometry) track.cues = [withPixelCueGeometry(track.cues[0] ?? null, geometry)];
    musicFrame = music; soundLevel = level ?? 0; positionMs = position; await draw();
  }
  if (!failed) port?.postMessage('ready');
}
port?.on('message', (value: unknown) => { pending = pending.then(() => receive(value)).catch(fail); });
