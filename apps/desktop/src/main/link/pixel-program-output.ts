import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { pixelCueAt, pixelCueFrameUpdate, pixelFrameKey, pixelTimelinePosition } from '@tb/core/link';
import { pixelSentFrameSchema, type MtcFrameRate, type PixelCue, type PixelDestination, type PixelMusicFrame, type PixelSentFrame, type PixelOutputTrack } from '@tb/schema';

type Frame = { item: string; track: PixelOutputTrack; destination: PixelDestination; ms: number; music?: PixelMusicFrame | undefined; soundLevel?: number };
function same(a: Frame | null, b: Frame): boolean {
  return a?.item === b.item && a.track === b.track && a.destination.address === b.destination.address
    && a.destination.viaRelay === b.destination.viaRelay && a.destination.layout === b.destination.layout && a.destination.origin === b.destination.origin && a.destination.channels === b.destination.channels
    && a.destination.artNetAddress === b.destination.artNetAddress && a.destination.localAddress === b.destination.localAddress && a.destination.bindings === b.destination.bindings
    && a.destination.whiteMix === b.destination.whiteMix && a.destination.universe === b.destination.universe && a.destination.universes === b.destination.universes && a.destination.cid === b.destination.cid;
}

/** At most one frame is in flight. The next position replaces queued frames, and
 * an explicit stop still retires the previous stream before any subsequent frame. */
export class PixelProgramOutput {
  private worker: Worker | null = null;
  private termination: Promise<number> | null = null;
  private sent: Frame | null = null;
  private sentCue: PixelCue | null = null;
  private sentFrameNumber = -1;
  private sentLevel = 0;
  private next: Frame | null = null;
  private failed: Frame | null = null;
  private busy = false;
  private retirement = false;
  private closing: (() => void) | null = null;
  private closed: Promise<void> | null = null;
  constructor(private readonly fault: (reason: string) => void, private readonly videoCache?: string, private readonly document?: string) {}

  private monitorId = 0;
  private monitor: ((value: unknown, error?: string) => void) | null = null;

  readOutput(slice: number): Promise<PixelSentFrame | null> {
    const worker = this.worker;
    if (!worker || !this.sent || this.retirement || this.closed || this.closing) return Promise.resolve(null);
    if (this.monitor) return Promise.reject(new Error('正在读取灯箱输出'));
    const monitor = ++this.monitorId;
    return new Promise((resolve, reject) => {
      const finish = (): void => { clearTimeout(timer); this.monitor = null; };
      const timer = setTimeout(() => { finish(); reject(new Error('读取灯箱输出超时')); }, 1200);
      this.monitor = (value, error) => {
        finish();
        if (error) { reject(new Error(error)); return; }
        const result = pixelSentFrameSchema.nullable().safeParse(value);
        if (result.success) resolve(this.worker === worker && !!this.sent && !this.retirement ? result.data : null);
        else reject(new Error('灯箱输出返回的画面无效'));
      };
      try { worker.postMessage({ monitor, slice }); }
      catch (error) { finish(); reject(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  draw(frame: Frame, frameRate: MtcFrameRate, offsetMs: number): void {
    this.drawAtPosition({ ...frame, ms: pixelTimelinePosition(frame.ms, frameRate, offsetMs) });
  }
  drawAtPosition(frame: Frame): void {
    if (this.closed || this.closing || same(this.failed, frame)) return;
    this.next = frame; this.dispatch();
  }
  stop(): void {
    this.next = null; this.failed = null;
    if (this.sent) this.retirement = true;
    this.dispatch();
  }
  close(): Promise<void> {
    return this.closed ??= this.finish();
  }
  private async finish(): Promise<void> {
    if (this.worker) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { this.fault('灯箱停止输出超时，请核对接收器'); this.closing?.(); }, 2500);
        this.closing = () => { clearTimeout(timer); resolve(); };
        this.stop();
      });
      if (this.worker) this.terminate(this.worker);
    }
    await this.termination;
  }
  private terminate(worker: Worker): void {
    this.worker = null;
    this.monitor?.(null);
    const termination = worker.terminate();
    this.termination = termination;
    void termination.then(() => { if (this.termination === termination) this.termination = null; },
      (error: unknown) => this.fault('灯箱输出未能关闭：' + String(error)));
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
          if (typeof value === 'object' && value !== null && 'monitor' in value) {
            if (value.monitor === this.monitorId) {
              this.monitor?.('frame' in value ? value.frame : undefined, 'error' in value && typeof value.error === 'string' ? value.error : undefined);
            }
            return;
          }
          if (typeof value === 'object' && value !== null && 'mediaError' in value && typeof value.mediaError === 'string') {
            this.fault(value.mediaError); return;
          }
          if (value !== 'ready') {
            this.breakOutput(worker, typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string' ? value.error : '灯箱输出返回的状态无效'); return;
          }
          this.busy = false;
          if (!this.sent && !this.next) this.terminate(worker);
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
      const update = cueChanged ? pixelCueFrameUpdate(setup ? null : this.sentCue, cue) : {};
      this.busy = true; this.sent = next; this.sentCue = cue; this.sentFrameNumber = number; this.sentLevel = level;
      this.worker.postMessage({ position: next.ms, ...(cue?.sound ? { level } : {}), ...(next.music ? {music: next.music} : {}),
        ...(setup ? { setup: { destination: next.destination, ...(next.track.groups ? { groups: next.track.groups } : {}), width: next.track.width, height: next.track.height, ...(next.track.depth ? { depth: next.track.depth } : {}), ...(next.track.points ? { points: next.track.points } : {}), ...(next.track.sliceOrder ? { sliceOrder: next.track.sliceOrder } : {}) } } : {}),
        ...update });
    } catch (error) { this.failed = next; this.breakOutput(this.worker, String(error)); }
  }
  private breakOutput(worker: Worker | null, reason: string): void {
    if (this.worker !== worker) return;
    this.failed = this.sent ?? this.failed; this.sent = null; this.sentCue = null; this.next = null;
    this.retirement = false; this.busy = false;
    if (worker) this.terminate(worker);
    this.fault('灯箱输出失败：' + reason); this.closing?.();
  }
}
