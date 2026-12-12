/** Align to the source, not the cut. Adjacent pieces can reuse the same eight-frame sheet. */
export function filmstripPages(startMs: number, lengthMs: number, offsetMs: number, scale: number, left: number, width: number) {
  if (scale < 8 || width <= 0 || lengthMs * scale < 64000) return [];
  const intervalMs = Math.min(4000, Math.max(125, 125 * Math.pow(2, Math.round(Math.log2(48000 / (125 * scale))))));
  const page = intervalMs * 8;
  const from = offsetMs + Math.max(0, left * 1000 / scale - startMs);
  const to = offsetMs + Math.min(lengthMs, (left + width) * 1000 / scale - startMs);
  if (to <= from) return [];
  const pages = [];
  for (let time = Math.floor(from / page) * page; time < to; time += page) {
    pages.push({ startMs: time, intervalMs, left: (time - offsetMs) * scale / 1000, width: page * scale / 1000 });
  }
  return pages;
}
