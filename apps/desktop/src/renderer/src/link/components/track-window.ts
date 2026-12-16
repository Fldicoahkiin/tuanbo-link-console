import { IntervalIndex } from '@tb/core/link';

type Part = { id: string; layerId?: string | undefined };
type Row<T> = { part: T; order: number };

/** One index for a revision of the editor tracks. The viewport includes both
 * edges, and a held element must survive scrolling out of view. */
export class TrackWindow<T extends Part> {
  private readonly tracks = new Map<string, IntervalIndex<Row<T>>>();
  private readonly byId = new Map<string, Row<T>>();

  constructor(parts: readonly T[], span: (part: T) => { startMs: number; durationMs: number }) {
    const groups = new Map<string, { start: number; end: number; value: Row<T> }[]>();
    for (const [order, part] of parts.entries()) {
      if (!part.layerId) continue;
      const value = { part, order };
      const range = span(part);
      const group = groups.get(part.layerId) ?? [];
      group.push({ start: range.startMs, end: range.startMs + range.durationMs, value });
      groups.set(part.layerId, group);
      this.byId.set(part.id, value);
    }
    for (const [id, entries] of groups) this.tracks.set(id, new IntervalIndex(entries));
  }

  visible(layerId: string, rowVisible: boolean, startMs: number, endMs: number, pinned: readonly (string | null | undefined)[]): T[] {
    const rows = rowVisible ? this.tracks.get(layerId)?.between(startMs, endMs) ?? [] : [];
    for (const id of pinned) {
      const row = id == null ? undefined : this.byId.get(id);
      if (row?.part.layerId === layerId && !rows.includes(row)) rows.push(row);
    }
    return rows.sort((a, b) => a.order - b.order).map(row => row.part);
  }
}
