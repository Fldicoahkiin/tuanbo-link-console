import { clipEffectOffset, clipJunctions, effectLayout, playbackFramesPerSecond, timecodeToMilliseconds, type ClipEffect, type ContentRef, type TimelineStateIndex } from '@tb/core/link';
import { isClipTransition, type ClipTransition, type LinkAction, type MtcFrameRate, type RundownItem } from '@tb/schema';
import type { ClipGroup } from './clip-selection';
import { sceneTransition } from './scene-transition';

type Scene = Extract<LinkAction, { kind: 'obs.setProgramScene' }>;
export type Block = {
  key: string; parent: ContentRef; parentName: string; origin: number; limit: number;
  start: number; duration: number; locked: boolean; disabled: boolean; trackHidden: boolean;
} & ({ kind: 'effect'; id: string; clipIds: string[]; effect: Exclude<ClipEffect, ClipTransition> } | { kind: 'transition'; scene: Scene }
  | { kind: 'transition'; id: string; effect: ClipTransition; before: number; layerId: string | undefined });
export type MaterialCut = Extract<Block, { before: number }>;
export const CUT_DRAG = 'application/x-tblink-transition';
export const EFFECT_DRAG = 'application/x-tblink-effect';
type Effect = Extract<Block, { kind: 'effect' }>;
type Landing = Span & { clipId: string; locked: boolean };
export type Span = { start: number; duration: number };
export type Row = { id: string; locked: boolean; kind: Block['kind']; blocks: Block[] };
export type PictureRows = {
  inline: MaterialCut[];
  rows: Row[]; selected: Block | undefined; select: (block: Pick<Block, 'key' | 'parent'>) => void;
  landing: (atMs: number, block?: Effect, layerId?: string) => Landing | undefined;
  addEffect: (effect: Effect['effect'], atMs: number, layerId?: string) => void;
  change: (block: Block, change: Span | 'remove' | 'toggle') => void;
};
export const effectNames: Record<ClipEffect, string> = {
  close: '特写', inset: '画中画', mirror: '左右镜像', flip: '上下翻转', wide: '宽银幕', haze: '半透明',
  turn: '右转 90°', reset: '原始画面',
  impact: '冲击推近', shake: '震屏', heartbeat: '心跳双拍', glitch: '故障错位',
  breathe: '呼吸律动', sway: '左右摇镜', spin: '旋转落定', bounce: '弹跳入场',
  flash: '闪白', blackout: '闪黑', neon: '霓虹变色', iris: '上下开幕',
  cutZoom: '快速推近', cutPull: '快速拉远', cutWhite: '交错闪白', cutBlack: '瞬间闪黑',
  cutGlitch: '故障转场', cutShake: '震动切换', cutLeft: '向左推屏', cutRight: '向右推屏',
  cutUp: '向上推屏', cutDown: '向下推屏', cutCurtain: '横向拉幕', cutShutter: '竖向拉幕',
  cutSpin: '旋转切换', cutStretch: '横向拉伸'
};
export function blockTitle(block: Block): string {
  return 'scene' in block ? block.scene.transition!.name : effectNames[block.effect];
}

/** Non-overlapping spans share a row. Their owners and the order of the source layers are untouched. */
export function pictureRows(item: RundownItem | null, rate: MtcFrameRate, audioIds: ReadonlySet<string> = new Set()): Row[] {
  if (!item) return [];
  const locks = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
  const effects: Block[] = [], transitions: Block[] = [];
  const visual = item.referenceMediaClips.filter(clip => !audioIds.has(clip.assetId));
  const junctions = clipJunctions(visual, rate);
  const layout = effectLayout(visual, junctions);
  for (const clip of item.referenceMediaClips) {
    if (!clip.effects?.length) continue;
    const origin = timecodeToMilliseconds(clip.startTimecode, rate);
    for (const effect of clip.effects) {
      const common = { key: JSON.stringify([clip.id, effect.id]), parent: { kind: 'clip' as const, id: clip.id }, parentName: clip.label,
        id: effect.id, duration: effect.durationMs, disabled: !!effect.disabled, trackHidden: !!effect.trackHidden, locked: !!clip.layerId && locks.has(clip.layerId) };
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
        row = { id: key, locked: locked.has(key), kind: block.kind, blocks: [] };
        if (id) saved.set(key, row);
        rows.push(row);
      }
      block.locked ||= row.locked;
      row.blocks.push(block);
    }
    return rows;
  });
}

export function pictureRowActions(rows: Row[], selectedKey: string | undefined, select: PictureRows['select'],
  group: ClipGroup, apply: (cueId: string, scene: Scene) => void, timeline: TimelineStateIndex | null,
  rate: MtcFrameRate, report: (message: string) => void): PictureRows {
  const landing: PictureRows['landing'] = (atMs, block, layerId) => {
    const preferred = block?.parent.id ?? group.selected.values().next().value;
    const entry = timeline?.effectTarget(atMs, preferred, layerId);
    if (!entry) return;
    const offset = clipEffectOffset(entry.clip, rate, atMs);
    if (offset !== undefined) return { clipId: entry.clip.id, locked: !!entry.layer?.locked,
      start: Math.round(entry.startMs) + offset, duration: block?.duration ?? 3000 };
  };
  const place = (effect: Effect['effect'], atMs: number, block?: Effect, layerId?: string, durationMs?: number) => {
    const target = landing(atMs, block, layerId);
    if (!target) return report('这里没有画面，请把特效放在图片或视频片段上');
    if (target.locked) return report('画面轨道已锁定，请先解锁');
    const id = group.editPicture([target.clipId], { effect, atMs: target.start, ...(durationMs !== undefined && { durationMs }),
      ...(block && { moveFrom: { clipId: block.parent.id, effectId: block.id } }) });
    if (id) select({ parent: { kind: 'clip', id: target.clipId }, key: JSON.stringify([target.clipId, id]) });
  };
  const selected = selectedKey ? rows.flatMap(row => row.blocks).find(block => block.key === selectedKey) : undefined;
  const inline: MaterialCut[] = [];
  const lanes = rows.flatMap(row => {
    if (row.kind !== 'transition' || row.locked) return [row];
    const blocks = row.blocks.filter(block => {
      if (!('before' in block) || block.trackHidden) return true;
      inline.push(block);
      return false;
    });
    return blocks.length ? [{ ...row, blocks }] : [];
  });
  return { rows: lanes, inline, selected, select, landing,
    addEffect: (effect, atMs, layerId) => place(effect, atMs, undefined, layerId),
    change(block, change) {
      if (block.locked) return;
      if ('scene' in block) {
        if (change !== 'toggle') apply(block.parent.id, sceneTransition(block.scene, change === 'remove' ? '' : blockTitle(block),
          change === 'remove' ? undefined : change.duration));
      } else if (block.kind === 'transition') {
        if (change !== 'toggle') group.editPicture([block.parent.id], {
          transition: change === 'remove' ? null : block.effect, durationMs: change === 'remove' ? block.duration : Math.round(change.duration)
        });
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
