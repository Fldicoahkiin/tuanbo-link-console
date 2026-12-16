import { describe, expect, it } from 'vitest';
import { filmstripPages } from './filmstrip';

describe('视频轨缩略图', () => {
  it('按每秒 32 像素连续分割后，前两段不足 64 像素也沿用原视频对应位置', () => {
    const pieces = [[0, 1100, 0], [1100, 1900, -35.2], [3000, 3400, -96]] as const;
    for (const [start, length, left] of pieces) {
      expect(filmstripPages(start, length, start, 32, 0, 350)).toEqual([
        { startMs: 0, intervalMs: 2000, left, width: 512 }
      ]);
    }
  });

  it('修剪到一帧也按原片偏移取图，跨页切点只取可见页', () => {
    expect(filmstripPages(0, 33, 8250, 48, 0, 100)).toEqual([
      { startMs: 8000, intervalMs: 1000, left: -12, width: 384 }
    ]);
    expect(filmstripPages(0, 500, 7750, 48, 12, 100)).toEqual([
      { startMs: 8000, intervalMs: 1000, left: 12, width: 384 }
    ]);
  });

  it('只取可见范围，按素材位置复用切开前的帧', () => {
    const first = filmstripPages(0, 60_000, 0, 48, 0, 384);
    expect(first).toEqual([{ left: 0, width: 384, startMs: 0, intervalMs: 1000 }]);
    expect(filmstripPages(3000, 5000, 3000, 48, 144, 240)).toEqual([{ ...first[0], left: -144 }]);
    expect(filmstripPages(0, 86_000_000, 0, 48, 384, 384)).toEqual([{ ...first[0], left: 384, startMs: 8000 }]);
    expect(filmstripPages(0, 10000, 0, 48, 600, 500)).toEqual([]);
    expect(filmstripPages(0, 10000, 0, 1, 0, 500)).toEqual([]);
  });
});
