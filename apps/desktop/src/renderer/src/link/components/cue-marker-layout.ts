export type CueMarkerPosition = { id: string; cue: string; ms: number };
export type CueMarkerPlacement = CueMarkerPosition & { left: number; width: number; row: number };
export function displayCueNumber(cue: string): string {
  return cue.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
}
export const cueMarkerWidth = (cue: string): number => Math.max(44, Math.ceil(displayCueNumber(cue).length * 8) + 20);

export const cueMarkerTop = (row: number): number => 6 + row * 28;

/** Each Cue keeps its exact time; overlapping labels use separate rows. */
export function layoutCueMarkers(entries: readonly CueMarkerPosition[], pixelsPerSecond: number): CueMarkerPlacement[] {
  // Each node holds the earliest free x of its rows. Descending left
  // first preserves the previous first-fit order even for mixed widths.
  let base = 1;
  while (base < entries.length) base *= 2;
  const freeAt = new Float64Array(base * 2).fill(-Infinity);
  return [...entries].sort((a, b) => a.ms - b.ms || a.id.localeCompare(b.id)).map(entry => {
    const left = entry.ms / 1000 * pixelsPerSecond;
    const width = cueMarkerWidth(entry.cue);
    let node = 1;
    while (node < base) {
      node *= 2;
      if (freeAt[node]! > left) node++;
    }
    const row = node - base;
    freeAt[node] = left + width + 6;
    while (node > 1) {
      node = Math.floor(node / 2);
      freeAt[node] = Math.min(freeAt[node * 2]!, freeAt[node * 2 + 1]!);
    }
    return { id: entry.id, cue: entry.cue, ms: entry.ms, left, width, row };
  });
}
