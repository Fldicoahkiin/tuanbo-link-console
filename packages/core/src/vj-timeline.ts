import { DEFAULT_VJ_CONFIGURATION, type LinkAction, type LinkProject, type RundownItem, type VjClipBeat, type VjConfiguration, type VjDeck, type VjGroupLaunch, type VjLaunch, type VjRegion, type VjRegionMedia } from '@tb/schema';
import { compileRundownTimelineCues, frameToMilliseconds } from './timeline-state';
import { songBeats } from './song-beats';

type ClipAction = Extract<LinkAction, { kind: 'vj.launch' }>;
type GroupAction = Extract<LinkAction, { kind: 'vj.group' }>;
export type VjTimelineAction = ClipAction | GroupAction | Extract<LinkAction, { kind: 'vj.phosphorColumn' }>;
export type VjTimelineCue = { at: number; action: VjTimelineAction; until?: number; track?: number };

export function isVjTimelineAction(action: LinkAction): action is VjTimelineAction {
  return action.kind === 'vj.launch' || action.kind === 'vj.group' || action.kind === 'vj.phosphorColumn';
}

export function vjTimelineCues(project: LinkProject, itemId: string): VjTimelineCue[] {
  const item = project.rundown.find(entry => entry.id === itemId);
  if (!item?.cues.some(cue => cue.actions.some(isVjTimelineAction))) return [];
  const rate = project.timebase.frameRate;
  const order = new Map(item.visualLayers.map((layer, index) => [layer.id, index]));
  const config = project.vj ?? DEFAULT_VJ_CONFIGURATION;
  const starts = new Map(config.clips.map(clip => [clip.assetId, clip.start]));
  const groups = new Map(config.groups.map(group => [group.id, group]));
  const groupStarts = new Map<string, VjClipBeat['start']>();
  const groupStart = (id: string): VjClipBeat['start'] => {
    const cached = groupStarts.get(id);
    if (cached) return cached;
    const group = groups.get(id);
    if (!group) return 'immediate';
    const modes = [...group.slots.map(slot => slot.assetId),
      ...(group.screens?.flatMap(screen => regionAssetIds(screen.regions)) ?? [])].map(assetId => starts.get(assetId));
    const mode = modes.includes('bar') ? 'bar' : modes.includes('beat') ? 'beat' : 'immediate';
    groupStarts.set(id, mode);
    return mode;
  };
  let beats: readonly { atMs: number; strong: boolean }[] | undefined;
  let strong: typeof beats;
  return compileRundownTimelineCues(item, rate).flatMap(({ cue, scheduledFrame }) => cue.actions.filter(isVjTimelineAction).map(action => {
    const at = frameToMilliseconds(scheduledFrame, rate);
    const start = action.kind === 'vj.group' ? groupStart(action.groupId)
      : action.kind === 'vj.launch' ? starts.get(action.assetId) ?? 'immediate' : 'immediate';
    const placed = (position: number): VjTimelineCue => cue.durationMs === undefined ? { action, at: position }
      : { action, at: position, until: position + cue.durationMs, track: order.get(cue.layerId ?? '') ?? 0 };
    if (start === 'immediate') return placed(at);
    if (!beats) {
      const music = songBeats(item);
      beats = music.state === 'ready' ? music.beats : [];
    }
    const grid = start === 'bar' ? (strong ??= beats.filter(beat => beat.strong)) : beats;
    const aligned = alignVjCue(item, at, config.tempo, start, grid);
    return placed(aligned);
  })).sort((a, b) => a.at - b.at);
}

export function nextVjCueIndex(cues: readonly { at: number }[], position: number): number {
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cues[middle]!.at <= position) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Rows that belong to timed clips, even on a seek into a gap after restoring the project. */
export function phosphorScope(cues: readonly VjTimelineCue[]) {
  const scope = new Map<string, { column: number; layer?: string }>();
  for (const { action, until } of cues) {
    if (action.kind !== 'vj.phosphorColumn' || until === undefined) continue;
    scope.set((action.layer ?? '*') + ':' + action.column, action.layer ? { column: action.column, layer: action.layer } : { column: action.column });
  }
  return [...scope.values()];
}

/** The editor's top track is the last to write to any shared layer or deck. */
export function activeVjCues(cues: readonly VjTimelineCue[], position: number): VjTimelineCue[] {
  const active: VjTimelineCue[] = [];
  for (const cue of cues) {
    if (cue.at > position) break;
    if (cue.until === undefined || position < cue.until) active.push(cue);
  }
  return active.sort((a, b) => (b.track ?? 0) - (a.track ?? 0));
}

/** Last write wins for each row or column. The embedded editor resolves sparse columns against
 * its actual matrix in one pass; a seek must never flash any intermediate pictures. */
export function phosphorPictureAt(cues: readonly VjTimelineCue[], position: number) {
  const result = new Map<string, { column: number; layer?: string; offsetMs?: number }>();
  for (const { at, action, until } of activeVjCues(cues, position)) {
    if (action.kind !== 'vj.phosphorColumn') continue;
    const key = action.layer ? 'layer:' + action.layer : 'column:' + action.column;
    result.delete(key);
    result.set(key, { column: action.column, ...(action.layer ? { layer: action.layer } : {}),
      ...(until === undefined ? {} : { offsetMs: position - at }) });
  }
  return [...result.values()];
}

export function vjTimelineMedia(project: Pick<LinkProject, 'mediaAssets' | 'vj'>, projectPath: string, action: Pick<ClipAction, 'assetId' | 'label' | 'deck' | 'loop' | 'take'>, bpm?: number): VjLaunch {
  const asset = project.mediaAssets.find(entry => entry.id === action.assetId);
  if (!asset || asset.kind === 'audio') throw new Error(`找不到「${action.label}」使用的 VJ 素材，请重新选择`);
  return { projectPath, relativePath: asset.relativePath, label: asset.name, kind: asset.kind, deck: action.deck, loop: action.loop, take: action.take,
    ...(project.vj?.mix.layered ? { canvasMix: project.vj.mix } : {}),
    speed: asset.kind === 'video' ? vjClipSpeed(project.vj, asset.id, bpm) : undefined };
}

export function vjGroupMedia(project: Pick<LinkProject, 'mediaAssets' | 'vj'>, path: string, groupId: string, tempo?: number): VjGroupLaunch {
  const configuration = project.vj;
  const group = configuration?.groups.find(entry => entry.id === groupId);
  if (!group || !configuration) throw new Error('找不到这个 VJ 换场，请重新选择');
  return { mix: group.mix ?? configuration.mix, clips: group.slots.map(slot => vjTimelineMedia(project, path, { ...slot, label: group.name }, tempo)),
    ...(group.screens?.length ? { screens: group.screens, assets: vjRegionMedia(project, path, group.screens.flatMap(screen => screen.regions), tempo) } : {}) };
}

export function vjRegionMedia(project: Pick<LinkProject, 'mediaAssets' | 'vj'>, path: string, regions: readonly VjRegion[], tempo?: number): VjRegionMedia[] {
  const ids = new Set(regionAssetIds(regions));
  return [...ids].map(assetId => {
    const asset = project.mediaAssets.find(entry => entry.id === assetId);
    if (!asset || asset.kind === 'audio') throw new Error('大屏区域的素材已移除，请重新选择');
    return { assetId, projectPath: path, relativePath: asset.relativePath, label: asset.name, kind: asset.kind,
      speed: asset.kind === 'video' ? vjClipSpeed(project.vj, assetId, tempo) : undefined };
  });
}

function regionAssetIds(regions: readonly VjRegion[]): string[] {
  return regions.flatMap(region => region.source?.kind === 'asset' ? [region.source.assetId] : []);
}

export function vjClipSpeed(config: VjConfiguration | undefined, assetId: string, bpm?: number): number | undefined {
  const clip = config?.clips.find(entry => entry.assetId === assetId);
  if (!clip || !config) return undefined;
  return Math.max(1, Math.min(200, Math.round(100 * (bpm ?? config.tempo) / clip.sourceBpm)));
}

export function vjSongTempo(item: RundownItem, position: number): number | undefined {
  const beats = songBeats(item);
  return beats.state === 'ready' ? beats.segments.find(segment => position >= segment.startMs && position < segment.endMs)?.bpm ?? beats.bpm ?? undefined : undefined;
}

function alignVjCue(item: RundownItem, at: number, tempo: number, start: 'beat' | 'bar', grid: readonly { atMs: number }[]): number {
  let low = 0, high = grid.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (grid[middle]!.atMs < at - 1) low = middle + 1;
    else high = middle;
  }
  const next = grid[low];
  if (next) return Math.max(at, next.atMs);
  const step = (start === 'bar' ? 4 : 1) * 60_000 / (vjSongTempo(item, at) ?? tempo);
  return Math.max(at, Math.ceil((at - 1) / step) * step);
}

/** Rebuild the visible layers at the playhead without firing the actions crossed during a takeover. */
export function vjPictureAt(project: LinkProject, path: string, itemId: string, cues: readonly VjTimelineCue[], position: number, clearPrevious = false): VjGroupLaunch | null {
  const item = project.rundown.find(entry => entry.id === itemId);
  if (!item) return null;
  type ClipAt = { action: Pick<ClipAction, 'assetId' | 'label' | 'deck' | 'loop' | 'take'>; at: number };
  const layers = new Map<VjDeck, ClipAt>();
  const screens = new Map<number, { screen: NonNullable<VjGroupLaunch['screens']>[number]; at: number }>();
  for (const screen of project.vj?.screens ?? []) screens.set(screen.index, { screen, at: 0 });
  let mix = project.vj?.mix ?? DEFAULT_VJ_CONFIGURATION.mix;
  let started = false;
  for (const { action, at } of activeVjCues(cues, position)) {
    if (action.kind === 'vj.phosphorColumn') continue;
    started = true;
    if (action.kind === 'vj.group') {
      const group = project.vj?.groups.find(entry => entry.id === action.groupId);
      if (!group) throw new Error('找不到歌曲使用的整组画面');
      mix = group.mix ?? project.vj!.mix;
      layers.clear();
      for (const slot of group.slots) layers.set(slot.deck, { action: { ...slot, label: group.name }, at });
      for (const screen of group.screens ?? []) screens.set(screen.index, { screen, at });
    } else {
      const empty = !layers.has('A') && !layers.has('B');
      layers.set(action.deck, { action, at });
      if (!mix.layered && (action.deck === 'A' || action.deck === 'B') && (action.take || empty)) mix = { ...mix, crossfade: action.deck === 'A' ? 0 : 1 };
    }
  }
  if (!started) return clearPrevious || cues.some(cue => cue.until !== undefined && cue.action.kind !== 'vj.phosphorColumn')
    ? { clips: [], mix } : null;
  const cursor = (assetId: string, at: number, loop: boolean, speed?: number): number => {
    const duration = project.mediaAssets.find(asset => asset.id === assetId)?.durationMs;
    const elapsed = Math.max(0, Math.round((position - at) * (speed ?? 100) / 100));
    if (!duration) return elapsed;
    return loop ? elapsed % duration : Math.min(elapsed, duration - 1);
  };
  const clips = [...layers.values()].map(({ action, at }) => {
    const clip = vjTimelineMedia(project, path, action, vjSongTempo(item, at));
    return clip.kind === 'video' ? { ...clip, offsetMs: cursor(action.assetId, at, clip.loop, clip.speed) } : clip;
  });
  if (!screens.size) return { mix, clips };
  const media = new Map<string, VjRegionMedia>();
  const offsets: NonNullable<VjGroupLaunch['regionOffsets']> = [];
  for (const { screen, at } of screens.values()) {
    const tempo = vjSongTempo(item, at);
    for (const asset of vjRegionMedia(project, path, screen.regions, tempo)) media.set(asset.assetId, asset);
    for (const region of screen.regions) {
      const source = region.source;
      if (source?.kind !== 'asset' || media.get(source.assetId)?.kind !== 'video') continue;
      offsets.push({ screen: screen.index, region: region.id,
        offsetMs: cursor(source.assetId, at, source.loop, vjClipSpeed(project.vj, source.assetId, tempo)) });
    }
  }
  return { mix, clips, screens: [...screens.values()].map(entry => entry.screen), assets: [...media.values()], regionOffsets: offsets };
}
