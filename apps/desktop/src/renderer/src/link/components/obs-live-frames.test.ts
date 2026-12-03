import { describe, expect, it, vi } from 'vitest';
import type { FrameScheduler } from './drag-preview';
import { LIVE_FRAME_MS, LiveFrameLoop, LiveFramePainter, MOVING_FRAME_MS, liveFrameInterval, livePreviewRun, recoveringLivePreview, type LiveFrame, type LiveFrameClock } from './obs-live-frames';
import { TIMELINE_REST_MS, TimelineMotion } from './timeline-motion';

/** A display at `hz` frames a second, a clock and a timeline that the test moves by hand. */
function testDisplay(hz = 144) {
  let time = 0, queue = new Map<number, () => void>(), next = 1;
  const frames: FrameScheduler = {
    request: (draw) => { queue.set(next, draw); return next++; },
    cancel: (frame) => { queue.delete(frame); }
  };
  const motion = new TimelineMotion(() => time);
  const clock: LiveFrameClock = { frames, now: () => time, timelineMoving: () => motion.moving() };
  const flush = async (): Promise<void> => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); };
  /** Runs the display for `ms`; `during` happens before each display frame (a drag reporting, say). */
  const run = async (ms: number, during?: () => void): Promise<void> => {
    const end = time + ms;
    while (time + 1_000 / hz <= end + 1e-6) {
      time += 1_000 / hz;
      during?.();
      const due = queue; queue = new Map();
      for (const draw of due.values()) draw();
      await flush();
    }
  };
  return { clock, motion, run, waiting: () => queue.size, now: () => time };
}

const frame = (width = 2, height = 2): LiveFrame => ({ width, height, rgba: new Uint8Array(width * height * 4) });

function testLoop(display: ReturnType<typeof testDisplay>, editing = { value: false }) {
  const fetched: number[] = [], drawn: LiveFrame[] = [], failures: unknown[] = [];
  const loop = new LiveFrameLoop<LiveFrame>({
    fetch: () => { fetched.push(display.now()); return Promise.resolve(frame()); },
    draw: (next) => { drawn.push(next); },
    editingCanvas: () => editing.value,
    failed: (reason) => { failures.push(reason); }
  }, display.clock);
  return { loop, fetched, drawn, failures };
}

describe('OBS 实时画布的帧数上限', () => {
  it('平时每秒约 30 帧，请求本身就按上限发，不是全速取再丢', async () => {
    const display = testDisplay(144);
    const { loop, fetched, drawn } = testLoop(display);
    loop.start();
    await display.run(1_000);
    expect(fetched.length).toBeGreaterThanOrEqual(29);
    expect(fetched.length).toBeLessThanOrEqual(31);
    expect(drawn.length).toBe(fetched.length);
  });

  it('时间线拖动时以最高 60 帧显示最新画面', async () => {
    const display = testDisplay(144);
    const { loop, fetched } = testLoop(display);
    loop.start();
    await display.run(1_000, () => display.motion.moved());
    expect(fetched.length).toBeLessThanOrEqual(61);
    expect(fetched.length).toBeGreaterThanOrEqual(59);
    for (let index = 1; index < fetched.length; index += 1) expect((fetched[index] ?? 0) - (fetched[index - 1] ?? 0)).toBeGreaterThan(MOVING_FRAME_MS - 1_000 / 144);
  });

  it('停下 300 ms 后回到每秒 30 帧，手刚离开仍尽快显示最后画面', async () => {
    const display = testDisplay(144);
    const { loop, fetched } = testLoop(display);
    loop.start();
    await display.run(500, () => display.motion.moved());
    const stoppedAt = display.now();
    await display.run(TIMELINE_REST_MS - 20);
    expect(fetched.filter(time => time > stoppedAt).length).toBeGreaterThanOrEqual(15);
    await display.run(20);
    const restedAt = display.now();
    await display.run(1_000);
    const after = fetched.filter(time => time > restedAt).length;
    expect(after).toBeGreaterThanOrEqual(29);
    expect(after).toBeLessThanOrEqual(31);
  });

  it('在实时画布上拖来源时不设上限，跟着屏幕刷新走，时间线在动也一样', async () => {
    const display = testDisplay(60);
    const { loop, fetched } = testLoop(display, { value: true });
    loop.start();
    await display.run(1_000, () => display.motion.moved());
    expect(fetched.length).toBeGreaterThanOrEqual(59);
    expect(liveFrameInterval({ editingCanvas: true, timelineMoving: true })).toBe(0);
    expect(liveFrameInterval({ editingCanvas: false, timelineMoving: false })).toBe(LIVE_FRAME_MS);
    expect(liveFrameInterval({ editingCanvas: false, timelineMoving: false, playing: true })).toBe(MOVING_FRAME_MS);
  });

  it('一次只有一个请求在路上：上一帧没回来不发下一个', async () => {
    const display = testDisplay(144);
    let answer: ((value: LiveFrame) => void) | null = null;
    let fetches = 0;
    const drawn: LiveFrame[] = [];
    const loop = new LiveFrameLoop<LiveFrame>({
      fetch: () => { fetches += 1; return new Promise((resolve) => { answer = resolve; }); },
      draw: (next) => { drawn.push(next); },
      editingCanvas: () => false,
      failed: () => undefined
    }, display.clock);
    loop.start();
    await display.run(500);
    expect(fetches).toBe(1);
    expect(display.waiting()).toBe(0);
    const resolve: (value: LiveFrame) => void = answer ?? (() => undefined);
    resolve(frame());
    await display.run(100);
    expect(drawn.length).toBe(1);
    expect(fetches).toBe(2);
  });

  it('可见画布的显示刷新回调停了，原生新帧仍按时交给画布；退出取消待画帧', async () => {
    vi.useFakeTimers();
    try {
      const display = testDisplay(1), drawn: number[] = [];
      let deliver!: (id: number) => void;
      const fetch = vi.fn(() => new Promise<number>(resolve => { deliver = resolve; }));
      const loop = new LiveFrameLoop({ fetch, freshFrameStream: true, editingCanvas: () => false,
        draw: (id) => drawn.push(id), failed: vi.fn() }, { ...display.clock, now: Date.now });
      loop.start();
      expect(fetch).toHaveBeenCalledOnce();
      for (let id = 1; id <= 60; id++) {
        deliver(id); await vi.advanceTimersByTimeAsync(1000 / 60);
      }
      expect(drawn).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
      expect(fetch).toHaveBeenCalledTimes(61);
      deliver(61); await Promise.resolve();
      loop.stop(); const count = drawn.length;
      await vi.advanceTimersByTimeAsync(50);
      expect(drawn).toHaveLength(count);
      expect(vi.getTimerCount()).toBe(0);
      expect(display.waiting()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([true, false])('播放状态 %s 下原生帧抵达后并行取下一帧，慢屏幕只画最新一帧', async playing => {
    const display = testDisplay(60), drawn: number[] = [];
    let deliver!: (id: number) => void;
    const fetch = vi.fn(() => new Promise<number>(resolve => { deliver = resolve; }));
    const loop = new LiveFrameLoop({ fetch, freshFrameStream: true, playing: () => playing, editingCanvas: () => false,
      draw: (id) => drawn.push(id), failed: vi.fn() }, display.clock);
    loop.start(); await display.run(17);
    deliver(1); await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(2); expect(drawn).toEqual([1]);
    deliver(2); await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(2);
    await display.run(17);
    expect(drawn).toEqual([1, 2]); expect(fetch).toHaveBeenCalledTimes(3);
    loop.stop(); deliver(3); await display.run(50);
    expect(drawn).toEqual([1, 2]);
  });

  it('取帧耗时超过刷新间隔时，画完就取最新帧', async () => {
    const display = testDisplay(60);
    let deliver!: (value: LiveFrame) => void;
    let fetches = 0;
    const loop = new LiveFrameLoop<LiveFrame>({
      fetch: () => { fetches++; return new Promise(resolve => { deliver = resolve; }); },
      draw: () => undefined, editingCanvas: () => false, failed: () => undefined
    }, display.clock);
    loop.start();
    await display.run(80);
    expect(fetches).toBe(1);
    deliver(frame());
    await Promise.resolve();
    expect(fetches).toBe(2);
    loop.stop();
  });

  it('停下后不再请求，也不画还在路上的那一帧', async () => {
    const display = testDisplay(144);
    let answer: ((value: LiveFrame) => void) | null = null;
    let fetches = 0, draws = 0;
    const loop = new LiveFrameLoop<LiveFrame>({
      fetch: () => { fetches += 1; return new Promise((resolve) => { answer = resolve; }); },
      draw: () => { draws += 1; },
      editingCanvas: () => false,
      failed: () => undefined
    }, display.clock);
    loop.start();
    await display.run(50);
    loop.stop();
    const resolve: (value: LiveFrame) => void = answer ?? (() => undefined);
    resolve(frame());
    await display.run(1_000);
    expect(fetches).toBe(1);
    expect(draws).toBe(0);
    expect(display.waiting()).toBe(0);
  });

  it('还没请求就停下（等着的那一帧被取消）', async () => {
    const display = testDisplay(144);
    const { loop, fetched } = testLoop(display);
    loop.start();
    expect(display.waiting()).toBe(1);
    loop.stop();
    expect(display.waiting()).toBe(0);
    await display.run(1_000);
    expect(fetched).toEqual([]);
  });

  it('取画面失败就停下，只报一次，不重试', async () => {
    const display = testDisplay(144);
    let fetches = 0;
    const failures: unknown[] = [];
    const loop = new LiveFrameLoop<LiveFrame>({
      fetch: () => { fetches += 1; return Promise.reject(new Error('断开')); },
      draw: () => undefined,
      editingCanvas: () => false,
      failed: (reason) => { failures.push(reason); }
    }, display.clock);
    loop.start();
    await display.run(1_000);
    expect(fetches).toBe(1);
    expect(failures).toHaveLength(1);
    expect(loop.stopped).toBe(true);
  });
});

describe('画面会话', () => {
  it('预览超时后释放旧会话，重新收到帧；隐藏时取消后续重连', async () => {
    vi.useFakeTimers();
    try {
      const display = testDisplay(), draw = vi.fn(), failed = vi.fn(), close = vi.fn(() => Promise.resolve());
      const open = vi.fn<() => { next: () => Promise<LiveFrame>; close: () => Promise<void> }>().mockImplementationOnce(() => ({ next: () => Promise.reject(new Error('超时')), close }))
        .mockImplementation(() => ({ next: () => Promise.resolve(frame()), close }));
      const session = recoveringLivePreview(open, { editingCanvas: () => false, draw, failed }, display.clock);
      const running = session.run();
      await display.run(100);
      expect(failed).toHaveBeenCalledTimes(1); expect(close).toHaveBeenCalledTimes(1);
      await vi.runOnlyPendingTimersAsync();
      await display.run(100);
      expect(open).toHaveBeenCalledTimes(2); expect(draw).toHaveBeenCalled();
      session.stop(); await running;
      expect(close).toHaveBeenCalledTimes(2);
      const broken = vi.fn(() => ({ next: () => Promise.reject(new Error('超时')), close }));
      const hidden = recoveringLivePreview(broken, { editingCanvas: () => false, draw, failed }, display.clock);
      const closing = hidden.run();
      await display.run(100); hidden.stop(); await closing;
      await vi.runAllTimersAsync(); expect(broken).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('连续失败用完预览重连次数就停止请求', async () => {
    vi.useFakeTimers();
    try {
      const display = testDisplay(), open = vi.fn(() => ({
        next: () => Promise.reject(new Error('超时')), close: () => Promise.resolve()
      }));
      const session = recoveringLivePreview(open, { editingCanvas: () => false, draw: vi.fn(), failed: vi.fn() }, display.clock);
      const running = session.run();
      for (let i = 0; i < 5; i++) { await display.run(100); await vi.runOnlyPendingTimersAsync(); }
      await running;
      expect(open).toHaveBeenCalledTimes(4);
    } finally { vi.useRealTimers(); }
  });

  it('隐藏或卸载（stop）后不再请求，会话关掉，run 结束', async () => {
    const display = testDisplay(144);
    let fetches = 0, closes = 0;
    const session = livePreviewRun<LiveFrame>({
      next: () => { fetches += 1; return Promise.resolve(frame()); },
      close: () => { closes += 1; return Promise.resolve(); }
    }, { draw: () => undefined, editingCanvas: () => false, failed: () => undefined }, display.clock);
    const running = session.run();
    await display.run(200);
    const before = fetches;
    expect(before).toBeGreaterThan(0);
    session.stop();
    await running;
    await display.run(1_000);
    expect(fetches).toBe(before);
    expect(closes).toBe(1);
    expect(display.waiting()).toBe(0);
  });

  it('还没轮到就被停下：一帧也不请求', async () => {
    const display = testDisplay(144);
    let fetches = 0;
    const session = livePreviewRun<LiveFrame>({
      next: () => { fetches += 1; return Promise.resolve(frame()); },
      close: () => Promise.resolve()
    }, { draw: () => undefined, editingCanvas: () => false, failed: () => undefined }, display.clock);
    session.stop();
    await session.run();
    await display.run(1_000);
    expect(fetches).toBe(0);
    expect(display.waiting()).toBe(0);
  });

  it('失败时报出原因，run 结束并关掉会话', async () => {
    const display = testDisplay(144);
    let closes = 0;
    const failures: unknown[] = [];
    const session = livePreviewRun<LiveFrame>({
      next: () => Promise.reject(new Error('断开')),
      close: () => { closes += 1; return Promise.resolve(); }
    }, { draw: () => undefined, editingCanvas: () => false, failed: (reason) => { failures.push(reason); } }, display.clock);
    const running = session.run();
    await display.run(100);
    await running;
    expect(failures).toHaveLength(1);
    expect(closes).toBe(1);
  });
});

describe('画到画布上', () => {
  function testSurface() {
    const put: ImageData[] = [];
    let contexts = 0;
    const surface = {
      width: 0,
      height: 0,
      getContext: () => { contexts += 1; return { putImageData: (image: ImageData) => { put.push(image); } }; }
    };
    const created: ImageData[] = [];
    const createImage = (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): ImageData => {
      const image: ImageData = { width, height, data, colorSpace: 'srgb' };
      created.push(image);
      return image;
    };
    return { surface, put, created, createImage, contexts: () => contexts };
  }

  it('直接绘制收到的像素，子数组的起点与长度正确，画布 context 只取一次', () => {
    const test = testSurface();
    const painter = new LiveFramePainter(() => test.surface, test.createImage);
    for (let index = 0; index < 5; index += 1) {
      const next = { ...frame(2, 1), rgba: new Uint8Array(40).subarray(32) };
      next.rgba[0] = index;
      painter.draw(next);
      expect(test.created[index]?.data.buffer).toBe(next.rgba.buffer);
      expect(test.created[index]?.data[0]).toBe(index);
    }
    expect(test.put).toHaveLength(5);
    expect(test.contexts()).toBe(1);
    expect([test.surface.width, test.surface.height]).toEqual([2, 1]);
  });

  it('不同大小的画面保持原像素尺寸', () => {
    const test = testSurface();
    const painter = new LiveFramePainter(() => test.surface, test.createImage);
    painter.draw(frame(2, 2));
    painter.draw(frame(4, 2));
    painter.draw(frame(4, 2));
    expect(test.created.map(image => [image.width, image.height])).toEqual([[2, 2], [4, 2], [4, 2]]);
    expect([test.surface.width, test.surface.height]).toEqual([4, 2]);
  });

  it('数据不完整或没有画布就报错，不画', () => {
    const test = testSurface();
    const painter = new LiveFramePainter(() => test.surface, test.createImage);
    expect(() => painter.draw({ width: 2, height: 2, rgba: new Uint8Array(8) })).toThrow('OBS 预览画面数据不完整');
    expect(test.put).toHaveLength(0);
    expect(() => new LiveFramePainter(() => null, test.createImage).draw(frame())).toThrow('无法创建 OBS 实时画布');
  });
});
