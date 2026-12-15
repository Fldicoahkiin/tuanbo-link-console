/** Sort once by start. Non-nested tracks can stop at the first expired entry.
 * When a long background spans thousands of cuts, index subtree ends so it
 * cannot force every lookup to walk all the intervening expired clips. */
export class IntervalIndex<T> {
  private readonly entries: { start: number; end: number; value: T }[];
  private readonly starts: number[];
  private readonly maxEnd?: Float64Array;
  constructor(entries: { start: number; end: number; value: T }[]) {
    this.entries = entries.sort((a, b) => a.start - b.start);
    this.starts = this.entries.map(entry => entry.start);
    if (!entries.some((entry, i) => i > 0 && entry.end < entries[i - 1]!.end)) return;
    // Leaves are the sorted entries. Internal nodes cover consecutive ranges.
    const base = 2 ** Math.ceil(Math.log2(entries.length));
    const ends = this.maxEnd = new Float64Array(base * 2).fill(-Infinity);
    for (let i = 0; i < entries.length; i++) ends[base + i] = entries[i]!.end;
    for (let i = base - 1; i > 0; i--) ends[i] = Math.max(ends[i * 2]!, ends[i * 2 + 1]!);
  }

  /** Closed display window, including instant cues and either edge. Playback uses at() below. */
  between(start: number, end: number): T[] { return this.lookup(start, end, true); }
  at(frame: number): T[] { return this.lookup(frame, frame, false); }

  private lookup(start: number, end: number, closed: boolean): T[] {
    const result: T[] = [];
    let i = firstAfter(this.starts, end) - 1;
    const ends = this.maxEnd;
    while (i >= 0) {
      const entry = this.entries[i]!;
      if (closed ? entry.end >= start : entry.end > start) {
        result.push(entry.value);
        i--;
      } else {
        if (!ends) break;
        // From an expired leaf, visit the nearest left sibling that can still
        // overlap, then descend right first. Equal starts retain reverse order.
        const base = ends.length / 2;
        let node = base + i;
        while (node > 1) {
          if (node % 2 && (closed ? ends[node - 1]! >= start : ends[node - 1]! > start)) break;
          node = node >>> 1;
        }
        if (node === 1) break;
        node--;
        while (node < base) {
          node = node * 2 + 1;
          if (closed ? ends[node]! < start : ends[node]! <= start) node--;
        }
        i = node - base;
      }
    }
    return result;
  }
}

export function firstAfter(frames: readonly number[], frame: number): number {
  let low = 0, high = frames.length;
  while (low < high) { const middle = (low + high) >>> 1; if (frames[middle]! <= frame) low = middle + 1; else high = middle; }
  return low;
}
