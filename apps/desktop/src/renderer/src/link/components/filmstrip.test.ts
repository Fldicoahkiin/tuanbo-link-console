import { describe, expect, it } from 'vitest';
import { filmstripPages } from './filmstrip';

describe('视频轨缩略图', () => {
  it('只取可见范围，按素材位置复用切开前的帧', () => {
    const first = filmstripPages(0, 60_000, 0, 48, 0, 384);
    expect(first).toEqual([{ left: 0, width: 384, startMs: 0, intervalMs: 1000 }]);
    expect(filmstripPages(3000, 5000, 3000, 48, 144, 240)).toEqual([{ ...first[0], left: -144 }]);
    expect(filmstripPages(0, 86_000_000, 0, 48, 384, 384)).toEqual([{ ...first[0], left: 384, startMs: 8000 }]);
    expect(filmstripPages(0, 10000, 0, 48, 600, 500)).toEqual([]);
    expect(filmstripPages(0, 10000, 0, 1, 0, 500)).toEqual([]);
  });
});
