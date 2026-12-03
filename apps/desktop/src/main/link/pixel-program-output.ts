import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { pixelCueAt, pixelFrameKey, pixelTimelinePosition } from '@tb/core/link';
import type { MtcFrameRate, PixelCue, PixelDestination, PixelTrack } from '@tb/schema';

type Frame = { item: string; track: PixelTrack; destination: PixelDestination; ms: number; soundLevel?: number };
function same(a: Frame | null, b: Frame): boolean {
  return a?.item === b.item && a.track === b.track && a.destination.address === b.destination.address
    && a.destination.viaRelay === b.destination.viaRelay && a.destination.layout === b.destination.layout && a.destination.origin === b.destination.origin && a.destination.channels === b.destination.channels
    && a.destination.whiteMix === b.destination.whiteMix && a.destination.universe === b.destination.universe && a.destination.universes === b.destination.universes && a.destination.cid === b.destination.cid;
}

/** At most one frame is in flight. The next position replaces queued frames, and
 * an explicit stop still retires the previous stream before any subsequent frame. */
export class PixelProgramOutput {
  private worker: Worker | null = null;
  private sent: Frame | null = null;
  private sentCue: PixelCue | null = null;
  private sentFrameNumber = -1;
  private sentLevel = 0;
  private next: Frame | null = null;
  private failed: Frame | null = null;
  private busy = false;
  private retirement = false;
  private closing: (() => void) | null = null;
  constructor(private readonly fault: (reason: string) => void, private readonly videoCache?: string, private readonly document?: string) {}

  draw(frame: Frame, frameRate: MtcFrameRate, offsetMs: number): void {
    if (this.closing || same(this.failed, frame)) return;
    this.next = { ...frame, ms: pixelTimelinePosition(frame.ms, frameRate, offsetMs) }; this.dispatch();
  }
  stop(): void {
    this.next = null; this.failed = null;
    if (this.sent) this.retirement = true;
    this.dispatch();
  }
  async close(): Promise<void> {
    if (!this.worker) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { this.fault('灯箱停止输出超时，请核对接收器'); this.closing?.(); }, 2500);
      this.closing = () => { clearTimeout(timer); resolve(); };
      this.stop();
    });
    const worker = this.worker; this.worker = null;
    await worker?.terminate();
  }
  private dispatch(): void {
    if (this.busy) return;
    if (this.retirement) {
      this.retirement = false; this.sent = null; this.sentCue = null; this.busy = true;
      try { this.worker!.postMessage('stop'); } catch (error) { this.breakOutput(this.worker, String(error)); }
      return;
    }
    const next = this.next; this.next = null;
    if (!next) { this.closing?.(); return; }
    try {
      if (!this.worker) {
        const worker = new Worker(join(__dirname, 'pixel-output-worker.cjs'), { workerData: { cache: this.videoCache, document: this.document } }); this.worker = worker;
        worker.on('message', (value: unknown) => {
          if (this.worker !== worker) return;
          if (typeof value === 'object' && value !== null && 'mediaError' in value && typeof value.mediaError === 'string') {
            this.fault(value.mediaError); return;
          }
          if (value !== 'ready') {
            this.breakOutput(worker, typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string' ? value.error : '灯箱输出返回的状态无效'); return;
          }
          this.busy = false;
          if (!this.sent && !this.next) {
            this.worker = null;
            void worker.terminate().catch((error: unknown) => this.fault('灯箱输出未能关闭：' + String(error)));
          }
          this.dispatch();
        });
        worker.on('error', error => this.breakOutput(worker, String(error)));
        worker.on('exit', code => this.breakOutput(worker, '灯箱输出已退出（' + code + '）'));
        worker.unref();
      }
      const setup = !same(this.sent, next);
      const cue = pixelCueAt(next.track, next.ms);
      const cueChanged = setup || this.sentCue !== cue;
      const number = pixelFrameKey(cue, next.ms);
      // The worker holds this exact colour and refreshes the receiver on its own clock.
      const level = cue?.sound ? next.soundLevel ?? 0 : 0;
      if (!cueChanged && number === this.sentFrameNumber && level === this.sentLevel) return;
      this.busy = true; this.sent = next; this.sentCue = cue; this.sentFrameNumber = number; this.sentLevel = level;
      this.worker.postMessage({ position: next.ms, ...(cue?.sound ? { level } : {}),
        ...(setup ? { setup: { destination: next.destination, width: next.track.width, height: next.track.height, ...(next.track.depth ? { depth: next.track.depth } : {}), ...(next.track.points ? { points: next.track.points } : {}), ...(next.track.sliceOrder ? { sliceOrder: next.track.sliceOrder } : {}) } } : {}),
        ...(cueChanged ? { cue } : {}) });
    } catch (error) { this.failed = next; this.breakOutput(this.worker, String(error)); }
  }
  private breakOutput(worker: Worker | null, reason: string): void {
    if (this.worker !== worker) return;
    this.failed = this.sent ?? this.failed; this.sent = null; this.sentCue = null; this.next = null;
    this.worker = null; this.retirement = false; this.busy = false;
    this.fault('灯箱输出失败：' + reason); this.closing?.();
    if (worker) void worker.terminate().catch((error: unknown) => this.fault('灯箱输出未能关闭：' + String(error)));
  }
}
