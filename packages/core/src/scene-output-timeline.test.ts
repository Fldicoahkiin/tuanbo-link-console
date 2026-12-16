import { expect, it } from 'vitest';
import { IntervalIndex } from './scene-output-timeline';

it('长背景跨过四万段短素材，定位末尾不逐段检查已经结束的素材', () => {
  let reads = 0;
  const entries = Array.from({ length: 40_000 }, (_, start) => ({
    start, get end() { reads++; return start + 1; }, value: start
  }));
  const index = new IntervalIndex([{ start: -1, end: 50_000, value: -1 }, ...entries]);
  reads = 0;
  expect(index.at(39_999)).toEqual([39_999, -1]);
  expect(reads).toBeLessThan(100);
});

it('乱序定位、嵌套和同帧开始都保留原来的返回顺序，结束帧不再命中', () => {
  const entries = Array.from({ length: 1200 }, (_, value) => {
    const start = value * 71 % 301;
    return { value, start, end: start + value % 51 };
  });
  const ordered = [...entries].sort((a, b) => a.start - b.start).reverse();
  const index = new IntervalIndex(entries);
  for (let i = 0; i < 359; i++) {
    const frame = i * 43 % 359 - 2;
    expect(index.at(frame)).toEqual(ordered.filter(e => e.start <= frame && e.end > frame).map(e => e.value));
  }
});
