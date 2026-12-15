import { rundownItemSchema, type AudioTrack, type RundownItem, type VisualLayer } from '@tb/schema';
import { createItemContentCommand, createTrackCommand, type LinkCommand } from './link-command';

export type EditorTracks = NonNullable<RundownItem['editorTracks']>;

export function outputLayers(layers: VisualLayer[]): VisualLayer[] {
  if (!layers.some(layer => layer.solo)) return layers;
  return layers.map(layer => layer.solo ? layer : { ...layer, visible: false });
}

export function audibleTracks(tracks: AudioTrack[]): AudioTrack[] {
  const solo = tracks.some(track => track.solo);
  return tracks.filter(track => !track.muted && (!solo || track.solo));
}

/** Keep the non-picture rows where they were put. The visual order always comes from visualLayers,
 * including newly inserted tracks and tracks created by a drop onto occupied space. */
export function orderedTracks(defaults: string[], saved: readonly string[] | undefined): string[] {
  if (!saved?.length) return defaults;
  const pending = new Set(defaults);
  const savedOrder = saved.filter(id => pending.delete(id));
  const visuals = defaults.filter(id => id.startsWith('v:'));
  const before = new Map<string, string[]>();
  let added: string[] = [];
  for (const id of visuals) {
    if (pending.has(id)) added.push(id);
    else if (added.length) { before.set(id, added); added = []; }
  }
  const order = savedOrder.flatMap(id => [...(before.get(id) ?? []), id]);
  order.push(...added, ...defaults.filter(id => pending.has(id) && !id.startsWith('v:')));
  let index = 0;
  return order.map(id => id.startsWith('v:') ? visuals[index++]! : id);
}

export function trackLayoutCommand(itemId: string, layout: EditorTracks, move?: { id: string; target: number }): LinkCommand {
  return createTrackCommand(move ? '移动轨道' : '切换轨道锁定', itemId, item => {
    const state = rundownItemSchema.shape.editorTracks.unwrap().parse(layout);
    let visualLayers = item.visualLayers;
    if (move) {
      const index = state.order.indexOf(move.id);
      if (index < 0 || move.target < 0 || move.target >= state.order.length) throw new Error('轨道已改变，请重新拖动');
      if (item.editorTracks?.locked.includes(move.id)) throw new Error('请先解锁轨道，再移动');
      state.order.splice(index, 1);
      state.order.splice(move.target, 0, move.id);
      if (move.id.startsWith('v:')) {
        const layers = new Map(item.visualLayers.map(layer => ['v:' + layer.id, layer]));
        if (layers.get(move.id)?.locked) throw new Error('请先解锁轨道，再移动');
        const sorted = state.order.flatMap(key => layers.get(key) ?? []);
        if (sorted.length !== layers.size || new Set(sorted).size !== layers.size) throw new Error('轨道已改变，请重新拖动');
        if (sorted.some((layer, i) => layer !== item.visualLayers[i])) visualLayers = sorted;
      }
    }
    return { editorTracks: state, visualLayers };
  });
}

export function togglePictureTrackCommand(itemId: string, keys: readonly string[], disabled: boolean): LinkCommand {
  return createItemContentCommand(disabled ? '隐藏特效或转场' : '显示特效或转场', itemId, item => {
    const targets = new Set(keys);
    const locked = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
    for (const clip of [...item.referenceMediaClips, ...item.cues]) for (const effect of clip.effects ?? []) {
      if (!targets.delete(JSON.stringify([clip.id, effect.id]))) continue;
      if (clip.layerId && locked.has(clip.layerId)) throw new Error('请先解锁所属画面轨道');
      effect.trackHidden = disabled;
    }
    for (const cue of item.cues) for (const action of cue.actions) {
      if (action.kind !== 'obs.setProgramScene' || !action.transition || !targets.delete(JSON.stringify([cue.id, action.id]))) continue;
      if (cue.layerId && locked.has(cue.layerId)) throw new Error('请先解锁所属机位轨道');
      action.transition.disabled = disabled;
    }
    if (targets.size) throw new Error('轨道已改变，请重新选择');
  });
}
