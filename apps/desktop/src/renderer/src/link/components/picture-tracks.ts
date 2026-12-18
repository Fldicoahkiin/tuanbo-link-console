import { danceSpan, peakFraction, songBeats, cameraPictures, clipEffectOffset, clipJunctions, effectLayout, playbackFramesPerSecond, timecodeToMilliseconds, type ClipEffect, type ContentRef, type TimelineStateIndex } from '@tb/core/link';
import { isClipTransition, type ClipTransition, type PictureTuning, type LinkAction, type MtcFrameRate, type RundownItem } from '@tb/schema';
import type { ClipGroup } from './clip-selection';
import { effectName } from './picture-catalog';
import { sceneTransition } from './scene-transition';

type Scene = Extract<LinkAction, { kind: 'obs.setProgramScene' }>;
export type Block = {
  tuning?: PictureTuning | undefined; key: string; parent: ContentRef; parentName: string; origin: number; limit: number;
  start: number; duration: number; locked: boolean; disabled: boolean; trackHidden: boolean;
} & ({ kind: 'effect'; id: string; clipIds: string[]; effect: Exclude<ClipEffect, ClipTransition> } | { kind: 'transition'; scene: Scene }
  | { kind: 'transition'; id: string; effect: ClipTransition; before: number; layerId: string | undefined });
export type MaterialCut = Extract<Block, { before: number }>;
export const CUT_DRAG = 'application/x-tblink-transition';
export const EFFECT_DRAG = 'application/x-tblink-effect';
type Effect = Extract<Block, { kind: 'effect' }>;
type Landing = Span & { parent: ContentRef; locked: boolean };
export type Span = { start: number; duration: number };
export type Row = { id: string; renderKey?: string; locked: boolean; kind: Block['kind']; blocks: Block[] };
export type DancePlacement = { duration?: number | undefined; beats?: number | undefined; peak?: boolean | undefined; tuning?: PictureTuning | undefined };
export type PictureRows = {
  hasBeats?: boolean;
  align?: (block: Effect, beats: number, peak: boolean) => void;
  clearCrop?: (() => void) | undefined;
  inline: MaterialCut[];
  rows: Row[]; selected: Block | undefined; select: (block: Pick<Block, 'key' | 'parent'>, keys?: readonly string[]) => void;
  hasBlockFocus: boolean; selectedKeys: ReadonlySet<string>; selectEffects: (keys: readonly string[]) => void;
  landing: (atMs: number, block?: Effect, layerId?: string) => Landing | undefined;
  addEffect: (effect: Effect['effect'], atMs: number, layerId?: string, placement?: DancePlacement) => void;
  configure: (block: Exclude<Block, { scene: Scene }>, kind: ClipEffect, tuning: PictureTuning, gesture?: string) => void;
  changeScene: (block: Extract<Block, { scene: Scene }>, name: string) => void;
  change: (block: Block, change: Span | 'remove' | 'toggle') => void;
};
export function blockTitle(block: Block): string {
  if ('scene' in block) return block.scene.transition!.name;
  if (block.tuning?.manualCrop) return '手动裁剪';
  const size = block.tuning?.dimensions;
  return size ? size.width + ':' + size.height + ' 自定' : effectName(block.effect);
}

/** Non-overlapping spans share a row. Their owners and the order of the source layers are untouched. */
export function pictureRows(item: RundownItem | null, rate: MtcFrameRate, audioIds: ReadonlySet<string> = new Set()): Row[] {
  if (!item) return [];
  const hasLooks = item.referenceMediaClips.some(clip => clip.effects?.length) || item.cues.some(cue => cue.effects?.length);
  if (!hasLooks && !item.cues.some(cue => cue.actions.some(action => action.kind === 'obs.setProgramScene' && action.transition))) return [];
  const locks = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
  const effects: Block[] = [], transitions: Block[] = [];
  const visual = hasLooks ? [...cameraPictures(item), ...item.referenceMediaClips.filter(clip => !audioIds.has(clip.assetId))] : [];
  const junctions = clipJunctions(visual, rate);
  const layout = effectLayout(visual, junctions);
  for (const clip of visual) {
    if (!clip.effects?.length) continue;
    const origin = timecodeToMilliseconds(clip.startTimecode, rate);
    for (const effect of clip.effects) {
      const common = { key: JSON.stringify([clip.id, effect.id]), parent: { kind: 'camera' in clip ? 'cue' as const : 'clip' as const, id: clip.id }, parentName: clip.label,
        tuning: effect.tuning, id: effect.id, duration: effect.durationMs, disabled: !!effect.disabled, trackHidden: !!effect.trackHidden, locked: !!clip.layerId && locks.has(clip.layerId) };
      if (isClipTransition(effect.kind)) {
        const junction = junctions.get(clip.id);
        const duration = Math.min(effect.durationMs, junction?.limit ?? effect.durationMs);
        const before = junction ? Math.floor(duration / 2) : 0;
        const start = origin - before;
        transitions.push({ ...common, layerId: clip.layerId, kind: 'transition', effect: effect.kind, before, duration, origin: start, start, limit: start + (junction?.limit ?? duration) });
      } else {
        const run = layout.runs.get(effect);
        if (!run || run.first !== effect) continue;
        const head = Math.round(origin);
        effects.push({ ...common, kind: 'effect', effect: effect.kind, clipIds: run.clips.map(part => part.id),
          duration: run.duration, origin: head, start: head + effect.offsetMs, limit: head + layout.room.get(clip.id)! });
      }
    }
  }
  for (const cue of item.cues) {
    for (const scene of cue.actions) {
      if (scene.kind !== 'obs.setProgramScene' || !scene.transition || scene.sceneLayers?.length) continue;
      const origin = timecodeToMilliseconds(cue.timecode, rate);
      transitions.push({
        kind: 'transition', key: JSON.stringify([cue.id, scene.id]), parent: { kind: 'cue', id: cue.id }, parentName: scene.sceneName,
        origin, limit: origin + 20000, start: origin, duration: scene.transition.durationMs, scene,
        disabled: false, trackHidden: !!scene.transition.disabled, locked: !!cue.layerId && locks.has(cue.layerId)
      });
    }
  }
  const pinned = new Map<string, string>();
  for (const group of item.editorTracks?.groups ?? []) for (const key of group.blocks) pinned.set(key, group.id);
  const locked = new Set(item.editorTracks?.locked);
  const reserved = new Set(pinned.values());
  return [effects, transitions].flatMap(blocks => {
    const rows: Row[] = [];
    // A saved row keeps its members, even if a different row now has space for them.
    const saved = new Map<string, Row>();
    for (const block of blocks.sort((a, b) => a.start - b.start)) {
      const id = pinned.get(block.key);
      let row = id ? saved.get(id) : rows.find(candidate => {
        const last = candidate.blocks.at(-1)!;
        return !candidate.locked && !saved.has(candidate.id) && last.start + last.duration <= block.start;
      });
      if (row && row.blocks.at(-1)!.start + row.blocks.at(-1)!.duration > block.start) row = undefined;
      if (!row) {
        let key = block.kind + ':' + block.key;
        if (id && !saved.has(id)) key = id;
        else while (reserved.has(key)) key += ':split';
        reserved.add(key);
        // A generated lane survives removal of its first block. Keep the persisted
        // grouping ID for layout/locks, and use its stable slot for React.
        row = { id: key, renderKey: id ? key : block.kind + ':slot:' + rows.length, locked: locked.has(key), kind: block.kind, blocks: [] };
        if (id) saved.set(key, row);
        rows.push(row);
      }
      block.locked ||= row.locked;
      row.blocks.push(block);
    }
    return rows;
  });
}

// Rows are immutable between document revisions. Selection and playhead renders
// share the same block lookup and inline cuts, without retaining old documents.
type TrackIndex = { all: Map<string, Block>; inline: MaterialCut[]; transitions: Block[]; lanes: Row[] };
const trackIndexes = new WeakMap<Row[], TrackIndex>();

export function pictureTrackIndex(rows: Row[]): TrackIndex {
  const cached = trackIndexes.get(rows);
  if (cached) return cached;
  const all = new Map<string, Block>();
  const inline: MaterialCut[] = [], transitions: Block[] = [], lanes: Row[] = [];
  for (const row of rows) {
    for (const block of row.blocks) {
      all.set(block.key, block);
      if (block.kind === 'transition') transitions.push(block);
    }
    if (row.kind !== 'transition' || row.locked) {
      lanes.push(row);
      continue;
    }
    const blocks = row.blocks.filter(block => {
      if (!('before' in block) || block.trackHidden) return true;
      inline.push(block);
      return false;
    });
    if (blocks.length) lanes.push({ ...row, blocks });
  }
  const index = { all, inline, transitions, lanes };
  trackIndexes.set(rows, index);
  return index;
}

export function pictureRowActions(rows: Row[], selectedKey: string | readonly string[] | undefined, select: PictureRows['select'],
  group: ClipGroup, apply: (cueId: string, scene: Scene) => void, timeline: TimelineStateIndex | null,
  rate: MtcFrameRate, report: (message: string) => void, selectedCueId?: string | null, item?: RundownItem | null, read?: () => number): PictureRows {
  const music = item && songBeats(item);
  const beats = music?.state === 'ready' ? music.beats : [];
  const landing: PictureRows['landing'] = (atMs, block, layerId) => {
    const preferred = block?.parent.id ?? selectedCueId ?? (group.selected.size === 1 ? group.selected.values().next().value : undefined);
    const entry = timeline?.effectTarget(atMs, preferred, layerId);
    if (!entry) return;
    const offset = clipEffectOffset(entry.clip, rate, atMs);
    if (offset !== undefined) return { parent: { kind: 'camera' in entry.clip ? 'cue' : 'clip', id: entry.clip.id }, locked: !!entry.layer?.locked,
      start: Math.round(entry.startMs) + offset, duration: block?.duration ?? 3000 };
  };
  const place = (effect: Effect['effect'], atMs: number, block?: Effect, layerId?: string, durationMs?: number, placement?: DancePlacement) => {
    let tuning = placement?.tuning;
    if (placement?.beats) {
      const span = danceSpan(beats, atMs, placement.beats, placement.peak ? peakFraction(effect) : 0);
      if (!span) return report('请先识别节拍或手动标出至少两拍');
      if (span.start < 0) return report('前面没有足够的画面蓄力，请选择后一个拍点');
      atMs = span.start;
      durationMs = span.duration;
      tuning = { ...tuning, rhythm: span.rhythm };
    } else if (!block && placement?.duration) {
      durationMs = placement.duration;
    }
    const target = landing(atMs, block, layerId);
    if (!target) return report('这里没有画面，请把特效放在机位、图片或视频片段上');
    if (target.locked) return report('画面轨道已锁定，请先解锁');
    const id = group.editPicture([target.parent.id], { effect, atMs: target.start, ...(tuning && { tuning }), ...(durationMs !== undefined && { durationMs }),
      ...(block && { moveFrom: { clipId: block.parent.id, effectId: block.id } }) });
    if (id) select({ parent: target.parent, key: JSON.stringify([target.parent.id, id]) });
  };
  const keys = typeof selectedKey === 'string' ? [selectedKey] : selectedKey ?? [];
  const { all, inline, lanes } = pictureTrackIndex(rows);
  const chosen = keys.map(key => all.get(key)).filter((block): block is Block => !!block);
  const selectedKeys = new Set(chosen.map(block => block.key));
  const selected = chosen[0];
  const selectEffects = (next: readonly string[]) => {
    const matched = next.map(key => all.get(key)).filter((block): block is Effect => block?.kind === 'effect' && !block.locked);
    if (matched.length) select(matched[0]!, matched.map(block => block.key));
    else group.select([]);
  };
  const cropId = selected?.kind === 'effect' && selected.parent.kind === 'clip' && selected.parent.id;
  const clearCrop = cropId && timeline?.sourceClip(cropId)?.canvasTransform.crop
    ? () => { if (!selected.locked) group.editPicture([cropId], { clearCrop: true }); } : undefined;
  return { rows: lanes, inline, clearCrop, selected, select, hasBlockFocus: keys.length > 0, selectedKeys, selectEffects, landing,
    hasBeats: beats.length >= 2,
    align(block, count, peak) {
      if (!block.locked) place(block.effect, read?.() ?? block.start, block, undefined, undefined,
        { beats: count, peak, tuning: block.tuning });
    },
    addEffect: (effect, atMs, layerId, placement) => place(effect, atMs, undefined, layerId, undefined, placement),
    configure(block, kind, tuning, gesture) {
      if (block.locked) return;
      group.editPicture(block.kind === 'effect' ? block.clipIds : [block.parent.id],
        { effectEdit: { id: block.id, change: { kind, tuning } } }, gesture);
    },
    changeScene(block, name) {
      if (!block.locked && name) apply(block.parent.id, sceneTransition(block.scene, name));
    },
    change(block, change) {
      if (block.locked) return;
      if ('scene' in block) {
        if (change !== 'toggle') apply(block.parent.id, sceneTransition(block.scene, change === 'remove' ? '' : blockTitle(block),
          change === 'remove' ? undefined : change.duration));
      } else if (block.kind === 'transition') {
        if (change === 'toggle') group.editPicture([block.parent.id], { effectEdit: { id: block.id, change } });
        else group.editPicture([block.parent.id], {
          transition: change === 'remove' ? null : block.effect, durationMs: change === 'remove' ? block.duration : Math.round(change.duration)
        });
      } else if (change === 'remove') {
        const targets = selectedKeys.has(block.key) ? chosen : [block];
        if (targets.some(target => target.locked || target.kind !== 'effect')) return report('请先解锁选中的特效');
        const removeEffects = targets.flatMap(target => target.kind === 'effect'
          ? target.clipIds.map(clipId => ({ clipId, effectId: target.id })) : []);
        const owners = [...new Set(removeEffects.map(entry => entry.clipId))];
        // Keep the preview anchored to its material. The missing keys no longer
        // select blocks, but still own Delete until the user picks another target.
        group.editPicture(owners, { removeEffects });
      } else if (typeof change === 'string') {
        group.editPicture(block.clipIds, { effectEdit: { id: block.id, change } });
      } else {
        place(block.effect, change.start, block, undefined, Math.round(change.duration));
      }
    }
  };
}

export function pictureBlockKeys(block: Block): string[] {
  return block.kind === 'effect' ? block.clipIds.map(id => JSON.stringify([id, block.id])) : [block.key];
}

export type Edge = 'left' | 'right' | 'move';
export function draggedSpan(block: Block, edge: Edge, deltaMs: number, rate: MtcFrameRate): Span {
  const frame = 1000 / playbackFramesPerSecond(rate);
  const min = block.kind === 'transition' ? Math.min(50, block.limit - block.start) : Math.min(block.duration, Math.round(frame));
  const delta = Math.round(Math.round(deltaMs / frame) * frame);
  const end = block.start + block.duration;
  if (edge === 'right') return { start: block.start, duration: Math.max(min, Math.min(block.limit - block.start, block.duration + delta)) };
  if (block.kind === 'transition') return { start: block.start, duration: block.duration };
  if (edge === 'move') return { start: Math.max(0, Math.round(block.start + deltaMs)), duration: block.duration };
  const start = Math.max(block.origin, Math.min(block.start + delta, end - min));
  return { start, duration: end - start };
}
