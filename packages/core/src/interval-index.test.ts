import { expect, it } from 'vitest';
import { IntervalIndex } from './interval-index';

it('长背景、相同起点、嵌套和瞬时动作在前进、回拖和窗口边缘保持原顺序', () => {
  for (const size of [0, 1, 2, 7, 32, 257]) {
    const rows = Array.from({ length: size }, (_, value) => {
      const start = (value * 17 % 51) - 20;
      return { start, end: start + (value * 31 % 67), value };
    });
    const index = new IntervalIndex(rows.slice());
    const sorted = rows.slice().sort((a, b) => a.start - b.start).reverse();
    for (let i = 0; i < 140; i++) {
      const at = i * 39 % 140 - 40;
      expect(index.at(at)).toEqual(sorted.filter(row => row.start <= at && row.end > at).map(row => row.value));
      expect(index.between(at, at + 9)).toEqual(sorted.filter(row => row.start <= at + 9 && row.end >= at).map(row => row.value));
    }
  }
});

it('一条长底图不会让靠后的每帧回扫两万条已经结束的片段', () => {
  let reads = 0;
  const rows = Array.from({ length: 20001 }, (_, value) => ({
    start: value, get end() { reads++; return value === 0 ? 30000 : value + 1; }, value
  }));
  const index = new IntervalIndex(rows);
  reads = 0;
  expect(index.at(20000)).toEqual([20000, 0]);
  expect(index.between(20000, 20001)).toEqual([20000, 19999, 0]);
  expect(index.at(30000)).toEqual([]);
  expect(reads).toBeLessThan(50);
});
