/** Sorted starts plus prefix end bounds skip expired suffixes on arbitrary
 * seeks. Queries retain nested and overlapping finite intervals. */
export class IntervalIndex<T> {
  private readonly entries: { start: number; end: number; value: T }[];
  private readonly starts: number[];
  private readonly furthestEnds: number[];
  constructor(entries: { start: number; end: number; value: T }[]) {
    this.entries = entries.sort((a, b) => a.start - b.start);
    this.starts = this.entries.map(entry => entry.start);
    let furthest = -Infinity;
    this.furthestEnds = this.entries.map(entry => (furthest = Math.max(furthest, entry.end)));
  }
  /** Closed display window, including instant cues and either edge. Playback uses at() below. */
  between(start: number, end: number): T[] {
    const result: T[] = [];
    for (let index = firstAfter(this.starts, end) - 1; index >= 0 && this.furthestEnds[index]! >= start; index--) {
      const entry = this.entries[index]!;
      if (entry.end >= start) result.push(entry.value);
    }
    return result;
  }

  at(frame: number): T[] {
    const result: T[] = [];
    for (let index = firstAfter(this.starts, frame) - 1; index >= 0 && this.furthestEnds[index]! > frame; index--) {
      const entry = this.entries[index]!;
      if (entry.end > frame) result.push(entry.value);
    }
    return result;
  }
}

export function firstAfter(frames: readonly number[], frame: number): number {
  let low = 0, high = frames.length;
  while (low < high) { const middle = (low + high) >>> 1; if (frames[middle]! <= frame) low = middle + 1; else high = middle; }
  return low;
}
