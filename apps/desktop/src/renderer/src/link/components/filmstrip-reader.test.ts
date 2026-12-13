import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchFilmstrip } from './filmstrip-reader';

const listener = () => ({ ready: vi.fn(), failed: vi.fn() });

describe('时间线缩略图读取', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('连续分割共用一次读取，播放时只复用已加载的页面，移出视口后释放', async () => {
    const read = vi.fn(() => Promise.resolve('page'));
    const pieces = Array.from({ length: 100 }, listener);
    const stop = pieces.map(piece => watchFilmstrip('shared', read, piece));
    stop[0]?.();
    await vi.advanceTimersByTimeAsync(120);
    expect(read).toHaveBeenCalledTimes(1);
    expect(pieces[0]!.ready).not.toHaveBeenCalled();
    for (const piece of pieces.slice(1)) expect(piece.ready).toHaveBeenCalledWith('page');
    const cut = listener();
    const release = watchFilmstrip('shared', read, cut, true);
    expect(cut.ready).toHaveBeenCalledWith('page');
    for (const unsubscribe of stop.slice(1)) unsubscribe?.();
    release?.();
    expect(watchFilmstrip('shared', read, listener(), true)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('滚走的片段不会再发请求，已移除片段的迟到结果不会写进同名新片段', async () => {
    let finish!: (url: string) => void;
    const first = listener();
    const release = watchFilmstrip('first', () => new Promise(resolve => { finish = resolve; }), first);
    const skipped = vi.fn(() => Promise.resolve('skipped'));
    const offscreen = watchFilmstrip('offscreen', skipped, listener());
    await vi.advanceTimersByTimeAsync(120);
    offscreen?.();
    release?.();
    const next = listener();
    const read = vi.fn(() => Promise.resolve('new'));
    const stop = watchFilmstrip('first', read, next);
    await vi.advanceTimersByTimeAsync(120);
    expect(read).not.toHaveBeenCalled();
    finish('old');
    await vi.advanceTimersByTimeAsync(0);
    expect(skipped).not.toHaveBeenCalled();
    expect(first.ready).not.toHaveBeenCalled();
    expect(next.ready.mock.calls).toEqual([['new']]);
    stop?.();
  });

  it('失败告知每个关联片段，下一组仍能读取', async () => {
    const first = listener(), second = listener(), next = listener();
    const fail = () => Promise.reject(new Error('读取失败'));
    const stop = [watchFilmstrip('bad', fail, first), watchFilmstrip('bad', fail, second),
      watchFilmstrip('good', () => Promise.resolve('good'), next)];
    await vi.advanceTimersByTimeAsync(120);
    for (const piece of [first, second]) expect(piece.failed).toHaveBeenCalledWith('读取失败');
    expect(next.ready).toHaveBeenCalledWith('good');
    for (const unsubscribe of stop) unsubscribe?.();
  });
});
