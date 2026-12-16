import type { RundownItem } from '@tb/schema';
import type { ResolvedTimelineClip, ResolvedTimelineLayer, ResolvedTimelineObsCue, ResolvedTimelineState } from './timeline-state';

/** A stretch shares immutable rows. Only editing operations need the full
 * document in its original order, so defer the large copy until first use. */
export class TimelineRows<T> {
  private full?: T[];
  private readonly indices: number[];
  readonly current: T[];

  constructor(private readonly inactive: readonly T[], matches: ReadonlySet<number>, resolve: (index: number) => T) {
    this.indices = [...matches].sort((a, b) => a - b);
    this.current = this.indices.map(resolve);
  }

  all(): T[] {
    if (this.full) return this.full;
    const rows = this.inactive.slice();
    this.indices.forEach((index, offset) => { rows[index] = this.current[offset]!; });
    return this.full = rows;
  }
}

export function timelineSnapshot(
  item: RundownItem, clips: TimelineRows<ResolvedTimelineClip>, cues: TimelineRows<ResolvedTimelineObsCue>
): (ms: number) => ResolvedTimelineState {
  const layers = item.visualLayers.map((layer, layerIndex): ResolvedTimelineLayer => ({
    layer,
    layerIndex,
    activeVisualClips: [],
    activeObsCues: []
  }));
  for (const entry of clips.current) {
    if (entry.visual && entry.layerIndex !== null) layers[entry.layerIndex]!.activeVisualClips.push(entry);
  }
  for (const entry of cues.current) {
    if (entry.visible) layers[entry.layerIndex]!.activeObsCues.push(entry);
  }
  const topFirstClips = [...clips.current].sort((a, b) => (a.layerIndex ?? Number.MAX_SAFE_INTEGER) - (b.layerIndex ?? Number.MAX_SAFE_INTEGER));
  const stretch = {
    itemId: item.id,
    currentClips: clips.current,
    layers,
    activeClipIds: topFirstClips.filter((entry) => entry.visible).map((entry) => entry.clip.id),
    activeVisualClipIds: topFirstClips.filter((entry) => entry.visual).map((entry) => entry.clip.id),
    activeAudioClipIds: topFirstClips.filter((entry) => entry.audible).map((entry) => entry.clip.id),
    activeObsCueIds: cues.current.filter((entry) => entry.visible).map((entry) => entry.cue.id)
  };
  let cached: ResolvedTimelineState | undefined;
  return ms => {
    if (cached?.playheadMs === ms) return cached;
    return cached = { ...stretch, playheadMs: ms, get clips() { return clips.all(); }, get visualObsCues() { return cues.all(); } };
  };
}
