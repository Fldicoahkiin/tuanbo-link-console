import { expect, it, vi } from 'vitest';
import { LatestPosition } from './latest-position';

it('连续移动立即淘汰旧位置，短暂停留才开始解码，松手立即提交最后一个位置', async () => {
  vi.useFakeTimers();
  try {
    const apply = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const settled = vi.fn();
    const queue = new LatestPosition(apply, settled, vi.fn());
    queue.push(1, true);
    for (let position = 2; position <= 8; position++) {
      await vi.advanceTimersByTimeAsync(16);
      queue.push(position, true);
    }
    expect(apply).not.toHaveBeenCalled();
    queue.push(8);
    await Promise.resolve();
    expect(apply).toHaveBeenCalledExactlyOnceWith(8, expect.any(Function));
    expect(settled).toHaveBeenCalledOnce();
    queue.push(9, true);
    await vi.runAllTimersAsync();
    expect(apply).toHaveBeenLastCalledWith(9, expect.any(Function));
    queue.push(10, true);
    queue.cancel();
    await vi.runAllTimersAsync();
    expect(apply).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('正在定位时再次移动，旧请求的失败不结束拖动，松手用最终位置', async () => {
  vi.useFakeTimers();
  try {
    let rejectFirst!: (reason: Error) => void;
    const first = new Promise<void>((_, reject) => { rejectFirst = reject; });
    const apply = vi.fn((position: number) => position === 1 ? first : Promise.resolve());
    const settled = vi.fn(), failed = vi.fn();
    const queue = new LatestPosition(apply, settled, failed);
    queue.push(1); queue.push(2, true);
    rejectFirst(new Error('上一帧没有就绪'));
    await vi.advanceTimersByTimeAsync(16);
    expect(settled).not.toHaveBeenCalled(); expect(failed).not.toHaveBeenCalled();
    queue.push(3, true); queue.push(3);
    await vi.runAllTimersAsync();
    expect(apply.mock.calls.map(([position]) => position)).toEqual([1, 3]);
    expect(settled).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it('慢定位期间只执行首个与最后目标，不积压中间位置', async () => {
  let release = (): void => { throw new Error('尚未启动'); };
  const first = new Promise<void>((resolve) => { release = resolve; });
  const apply = vi.fn((position: number) => position === 1 ? first : Promise.resolve());
  const settled = vi.fn(), failed = vi.fn();
  const queue = new LatestPosition(apply, settled, failed);
  queue.push(1); for (let position = 2; position <= 100; position++) queue.push(position);
  expect(apply.mock.calls.map(([position]) => position)).toEqual([1]);
  release(); await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
  expect(apply.mock.calls.map(([position]) => position)).toEqual([1, 100]); expect(failed).not.toHaveBeenCalled();
});

it('新目标使旧定位的后续画面作废，重复的松手位置不再排一次', async () => {
  let release = (): void => { throw new Error('尚未启动'); };
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const shown: number[] = [];
  const apply = vi.fn(async (position: number, current: () => boolean) => {
    if (position === 1) await waiting;
    if (current()) shown.push(position);
  });
  const settled = vi.fn(), failed = vi.fn();
  const queue = new LatestPosition(apply, settled, failed);
  queue.push(1); queue.push(2); queue.push(2); release();
  await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
  expect(shown).toEqual([2]); expect(apply).toHaveBeenCalledTimes(2);
  expect(failed).not.toHaveBeenCalled();
});

it('取消后已经在准备的画面也失效，不能重新加入目标', async () => {
  let release = (): void => { throw new Error('尚未启动'); };
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const shown = vi.fn(), settled = vi.fn();
  const queue = new LatestPosition(async (_, current) => { await waiting; if (current()) shown(); }, settled, vi.fn());
  queue.push(1); queue.cancel(); queue.push(2); release();
  await Promise.resolve(); await Promise.resolve();
  expect(shown).not.toHaveBeenCalled(); expect(settled).not.toHaveBeenCalled();
});

it('停止清除待执行目标，旧操作完成后不能恢复播放', async () => {
  let release = (): void => { throw new Error('尚未启动'); };
  const apply = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  const settled = vi.fn(), failed = vi.fn();
  const queue = new LatestPosition(apply, settled, failed);
  queue.push(1); queue.push(2); queue.cancel(); release();
  await Promise.resolve(); await Promise.resolve();
  expect(apply).toHaveBeenCalledOnce(); expect(settled).not.toHaveBeenCalled();
});

it('最后选中的位置仍然失败时报告一次，并结束定位', async () => {
  const failure = new Error('定位失败');
  const failed = vi.fn(), settled = vi.fn();
  const apply = vi.fn<() => Promise<void>>().mockResolvedValueOnce().mockRejectedValueOnce(failure);
  const queue = new LatestPosition(apply, settled, failed);
  queue.push(1000); queue.push(2000);
  await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
  expect(apply).toHaveBeenCalledTimes(2);
  expect(failed).toHaveBeenCalledExactlyOnceWith(failure);
});
