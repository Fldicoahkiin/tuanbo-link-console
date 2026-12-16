import { pixelCueFrameUpdate, readPixelMaterialFrames } from '@tb/core/link';
import type { PixelCue, PixelMaterial, PixelOutputTrack, PixelTrack } from '@tb/schema';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import type { PixelPreviewRequest } from './pixel-preview.worker';

type Frame = { music?: PixelPreviewRequest['music']; groups: PixelOutputTrack['groups']; points: PixelTrack['points']; volume: boolean; cue: PixelCue | null; source: PixelMaterial | null; width: number; height: number; ms: number; slice: number; level: number; depth: number };
/** A slow preview keeps only the newest pending position; it never queues work on the show clock. */
export function previewSurface(canvas: HTMLCanvasElement, fail: (error: string) => void) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('无法打开灯箱预览画布');
  const worker = new Worker(new URL('./pixel-preview.worker.ts', import.meta.url), { type: 'module' });
  let sent: Frame | null = null, pending: Frame | null = null, busy = false, closed = false;
  let buffer: ArrayBuffer | undefined;
  let failedCue: PixelCue | undefined;
  function dispatch(): void {
    if (closed || busy || !pending) return;
    const frame = pending; pending = null;
    if (frame.cue && frame.cue === failedCue) return;
    if (failedCue) { failedCue = undefined; fail(''); }
    const setup = !sent || frame.width !== sent.width || frame.height !== sent.height || frame.volume !== sent.volume || frame.depth !== sent.depth || frame.points !== sent.points || frame.groups !== sent.groups;
    const update = !setup && sent && frame.cue !== sent.cue ? pixelCueFrameUpdate(sent.cue, frame.cue) : undefined;
    const length = (frame.volume ? 256 * 128 : frame.width * frame.height) * 4;
    const pixels = buffer?.byteLength === length ? buffer : new ArrayBuffer(length);
    const request: PixelPreviewRequest = { ms: frame.ms, depth: frame.depth, slice: frame.slice, level: frame.level, music: frame.music, pixels, ...(setup ? { setup: { width: frame.width, height: frame.height, volume: frame.volume, points: frame.points, groups: frame.groups, cue: frame.cue } } : update) };
    sent = frame; busy = true; buffer = undefined;
    const cue = frame.cue;
    const frames = readPixelMaterialFrames(cue, frame.ms, (asset, index) => linkDesktopViewModel.readPixelVideo(asset, index));
    if (!frames) { worker.postMessage(request, [pixels]); return; }
    void frames.then(video => {
      if (closed) return;
      const transfers = new Set<ArrayBuffer>([pixels]);
      for (const frame of [video.legacy, ...Object.values(video.layers)]) {
        if (frame?.buffer instanceof ArrayBuffer) transfers.add(frame.buffer);
      }
      worker.postMessage({ ...request, video }, [...transfers]);
    }).catch((reason: unknown) => {
      if (closed) return;
      busy = false; buffer = pixels; sent = null; failedCue = cue ?? undefined;
      ctx?.clearRect(0, 0, canvas.width, canvas.height); fail(String(reason)); dispatch();
    });
  }
  worker.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    buffer = event.data; busy = false;
    if (!closed && sent && (!pending || (pending.source === sent.source && pending.width === sent.width && pending.height === sent.height && pending.volume === sent.volume && pending.depth === sent.depth && pending.points === sent.points))) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), sent.volume ? 256 : sent.width, sent.volume ? 128 : sent.height), 0, 0);
    }
    dispatch();
  };
  worker.onerror = event => { closed = true; worker.terminate(); fail('灯箱预览失败：' + event.message); };
  return {
    draw(frame: Frame): void { pending = frame; dispatch(); },
    close(): void { closed = true; worker.terminate(); }
  };
}

