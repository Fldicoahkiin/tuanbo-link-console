import { TrackWindow } from './track-window';
import { lightingClipSpan, lightingEventTime, type LightingTempoMap } from '@tb/core/link';
import type { LightingClip, LightingEvent, LightingTrack } from '@tb/schema';

type TimedEvent = { event: LightingEvent; clipId: string; ms: number; order: number };
type EventDrag = { ids: readonly string[]; event: LightingEvent; clipId: string; deltaMs: number };

export class LightingEventIndex {
  private readonly lane: TrackWindow<{ id: string; layerId: string; track: LightingTrack; clip: LightingClip; startMs: number; durationMs: number }>;
  readonly ordered: TimedEvent[] = [];
  private readonly byId = new Map<string, TimedEvent>();

  constructor(tracks: LightingTrack[], tempo: LightingTempoMap) {
    const clips = [];
    for (const track of tracks) for (const clip of track.clips) {
      let { startMs, endMs } = lightingClipSpan(clip, tempo);
      for (const [order, event] of clip.events.entries()) {
        const point = { event, clipId: clip.id, ms: lightingEventTime(clip, event, tempo), order };
        startMs = Math.min(startMs, point.ms);
        endMs = Math.max(endMs, point.ms);
        this.ordered.push(point);
        this.byId.set(event.id, point);
      }
      clips.push({ id: clip.id, layerId: 'combined', track, clip, startMs, durationMs: endMs - startMs });
    }
    this.lane = new TrackWindow(clips, clip => clip);
    this.ordered.sort((a, b) => a.ms - b.ms);
  }

  visibleClips(start: number, end: number, held: readonly (string | null | undefined)[]) {
    return this.lane.visible('combined', true, start, end, held);
  }

  visible(start: number, end: number, drag: EventDrag | null): Map<string, LightingEvent[]> {
    const hits = new Map<string, TimedEvent[]>();
    const add = (point: TimedEvent): void => {
      const group = hits.get(point.clipId);
      if (group) group.push(point);
      else hits.set(point.clipId, [point]);
    };
    const moved = new Set(drag?.ids);
    let low = 0, high = this.ordered.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.ordered[middle]!.ms < start) low = middle + 1;
      else high = middle;
    }
    for (let i = low; i < this.ordered.length; i++) {
      const point = this.ordered[i]!;
      if (point.ms > end) break;
      if (drag && (point.event.id === drag.event.id || (point.clipId === drag.clipId && moved.has(point.event.id)))) continue;
      add(point);
    }
    if (drag) {
      // The pointer must keep its original element even after leaving the viewport.
      const anchor = this.byId.get(drag.event.id);
      if (anchor) add(anchor);
      moved.delete(drag.event.id);
      for (const id of moved) {
        const point = this.byId.get(id);
        if (point?.clipId !== drag.clipId) continue;
        const ms = point.ms + drag.deltaMs;
        if (ms >= start && ms <= end) add(point);
      }
    }
    // Keep the document's stacking and keyboard order, including at coincident times.
    return new Map([...hits].map(([id, group]) => [id, group.sort((a, b) => a.order - b.order).map(point => point.event)]));
  }
}
