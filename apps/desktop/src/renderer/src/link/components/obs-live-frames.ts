import { OBS_PREVIEW_REOPEN_MS } from '@tb/core/link';
import { animationFrames, type FrameScheduler } from './drag-preview';
import { timelineMotion } from './timeline-motion';

/*
 * How often the OBS live canvas asks for a frame (0.5.9 E6, 05 设计 4.8). The loop runs on animation frames and asks
 * the main process for the next frame only when one is due, one request at a time, so the main process and the
 * native preview bridge do less work too: 30 frames a second; up to 60 while a timeline part is dragged or the
 * timeline scrolls or zooms (timeline-motion.ts), back to 30 once it rested 300 ms. While a source is moved on the
 * live canvas itself there is no cap beyond the display's frames, as before, so what is dragged there stays smooth.
 */

export const LIVE_FRAME_MS = 1_000 / 30;
export const MOVING_FRAME_MS = 1_000 / 60;
/** OBS scene screenshots while the native preview recovers. */
export const SCENE_SNAPSHOT_MS = 500;
/** A due frame may come this much early: animation frames do not land on the exact millisecond. */
const EARLY_MS = 1;

/** The time between two requests now. */
export function liveFrameInterval(state: { editingCanvas: boolean; timelineMoving: boolean; playing?: boolean | undefined }): number {
  if (state.editingCanvas) return 0;
  return state.timelineMoving || state.playing ? MOVING_FRAME_MS : LIVE_FRAME_MS;
}

export type LiveFrameWork<F> = {
  /** Asks for the next frame (the shared preview session). */
  fetch: () => Promise<F>;
  draw: (frame: F) => void;
  /** Whether a source is being moved on the live canvas. */
  editingCanvas: () => boolean;
  playing?: () => boolean;
  /** This stream waits for OBS to produce a fresh frame on each read. */
  freshFrameStream?: boolean;
  /** The loop ended on a failure; nothing more is asked. */
  failed: (reason: unknown) => void;
};

export type LiveFrameClock = { frames: FrameScheduler; now: () => number; timelineMoving: () => boolean };

const browserClock: LiveFrameClock = { frames: animationFrames, now: () => performance.now(), timelineMoving: () => timelineMotion.moving() };

/** One live canvas's frames, from `start` until `stop` or a failure. */
export class LiveFrameLoop<F> {
  private frame: number | null = null;
  private paint: number | null = null;
  private latest: { value: F } | null = null;
  private readAfterPaint = false;
  private last = Number.NEGATIVE_INFINITY;
  private over = false;

  constructor(private readonly work: LiveFrameWork<F>, private readonly clock: LiveFrameClock = browserClock) {}

  start(): void { this.wait(); }

  /** No more frames are asked for or drawn; a request already out is let go. */
  stop(): void {
    this.over = true;
    if (this.frame !== null) this.clock.frames.cancel(this.frame);
    if (this.paint !== null) this.clock.frames.cancel(this.paint);
    this.paint = null; this.latest = null; this.readAfterPaint = false;
    this.frame = null;
  }

  get stopped(): boolean { return this.over; }

  private wait(): void {
    if (!this.over) this.frame = this.clock.frames.request(this.tick);
  }

  private interval(): number {
    return liveFrameInterval({ editingCanvas: this.work.editingCanvas(), playing: this.work.playing?.(), timelineMoving: this.clock.timelineMoving() });
  }

  private drawLatest(): void {
    this.paint = null;
    const frame = this.latest; this.latest = null;
    if (!this.over && frame) this.work.draw(frame.value);
    if (this.readAfterPaint && !this.over) {
      this.readAfterPaint = false;
      this.read(this.clock.now());
    }
  }

  private fail(reason: unknown): void {
    if (this.over) return;
    this.stop(); this.work.failed(reason);
  }

  private readonly tick = (): void => {
    this.frame = null;
    if (this.over) return;
    const now = this.clock.now();
    const interval = this.interval();
    const due = this.last + interval;
    if (now < due - EARLY_MS) { this.wait(); return; }
    // Kept on the beat (no drift from late frames), unless the loop fell a whole interval behind.
    this.last = now - due < interval ? due : now;
    this.read(now);
  };

  private read(requestedAt: number): void {
    this.work.fetch().then((frame) => {
      if (this.over) return;
      const nextInterval = this.interval();
      if (this.work.freshFrameStream && nextInterval <= MOVING_FRAME_MS) {
        // Keep one read outstanding while the display presents the previous frame.
        // Slow displays get the latest pixels, never a queue of old pictures.
        this.latest = { value: frame };
        if (this.paint !== null) { this.readAfterPaint = true; return; }
        this.paint = this.clock.frames.request(() => {
          try { this.drawLatest(); } catch (reason) { this.fail(reason); }
        });
        this.last = this.clock.now();
        this.read(this.last);
        return;
      }
      if (this.paint !== null) this.clock.frames.cancel(this.paint);
      this.latest = null; this.paint = null;
      this.work.draw(frame);
      // A slow IPC read can already span the next display refresh. Ask for the current
      // picture immediately if due. Fast reads and uncapped canvas drags still follow rAF.
      if (nextInterval > 0 && this.clock.now() >= requestedAt + nextInterval) this.tick();
      else this.wait();
    }).catch(reason => { this.fail(reason); });
  }
}

/** The shared preview session (obs-preview-session), as the canvas uses it. */
export type LivePreview<F> = { next: () => Promise<F>; close: () => Promise<void> };

/** One preview session's frames, from `run` until `stop` (hidden, unmounted) or a failure; the session is closed after. */
export function livePreviewRun<F>(preview: LivePreview<F>, work: Omit<LiveFrameWork<F>, 'fetch'>, clock: LiveFrameClock = browserClock): { run: () => Promise<void>; stop: () => void } {
  let stopped = false;
  let loop: LiveFrameLoop<F> | null = null;
  let ended: (() => void) | null = null;
  return {
    run: async () => {
      try {
        await new Promise<void>((resolve) => {
          if (stopped) { resolve(); return; }
          ended = resolve;
          loop = new LiveFrameLoop({ ...work, fetch: () => preview.next(), failed: (reason) => { work.failed(reason); resolve(); } }, clock);
          loop.start();
        });
      } finally { await preview.close(); }
    },
    stop: () => { stopped = true; loop?.stop(); ended?.(); }
  };
}

/** One visible canvas owns the recovery timer and at most one preview lease. */
export function recoveringLivePreview<F>(open: () => LivePreview<F>, work: Omit<LiveFrameWork<F>, 'fetch'>, clock: LiveFrameClock = browserClock) {
  let stopped = false;
  let current: ReturnType<typeof livePreviewRun<F>> | undefined;
  let resume: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    async run(): Promise<void> {
      let failures = 0;
      while (!stopped) {
        current = livePreviewRun(open(), {
          ...work,
          draw: frame => { work.draw(frame); failures = 0; }
        }, clock);
        await current.run();
        if (stopped) return;
        const delay = OBS_PREVIEW_REOPEN_MS[failures++];
        if (delay === undefined) return;
        await new Promise<void>(resolve => { resume = resolve; timer = setTimeout(resolve, delay); });
      }
    },
    stop(): void { stopped = true; current?.stop(); clearTimeout(timer); resume?.(); }
  };
}

/** What a frame is, as drawn: RGBA, four bytes a pixel. */
export type LiveFrame = { width: number; height: number; rgba: Uint8Array };

type Surface = { width: number; height: number; getContext(kind: '2d', options: { alpha: false }): Pick<CanvasRenderingContext2D, 'putImageData'> | null };

/** Wrap the received pixel buffer directly. The canvas consumes it synchronously. */
export class LiveFramePainter {
  private surface: Surface | null = null;
  private context: Pick<CanvasRenderingContext2D, 'putImageData'> | null = null;
  constructor(private readonly target: () => Surface | null, private readonly createImage =
    (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): ImageData => new ImageData(data, width, height)) {}

  draw(frame: LiveFrame): void {
    const surface = this.target();
    if (surface !== this.surface) { this.surface = surface; this.context = surface?.getContext('2d', { alpha: false }) ?? null; }
    if (!surface || !this.context) throw new Error('无法创建 OBS 实时画布');
    if (frame.rgba.byteLength !== frame.width * frame.height * 4) throw new Error('OBS 预览画面数据不完整');
    if (surface.width !== frame.width || surface.height !== frame.height) { surface.width = frame.width; surface.height = frame.height; }
    const { rgba } = frame;
    const pixels = rgba.buffer instanceof ArrayBuffer ? new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength) : new Uint8ClampedArray(rgba);
    this.context.putImageData(this.createImage(pixels, frame.width, frame.height), 0, 0);
  }
}
