import type { RundownItem } from '@tb/schema';
import { lightingIdMap, withNewLightingIds } from './lighting-ids';

export function copyRundownItem(source: RundownItem, createId: () => string): RundownItem {
  const copy = structuredClone(source);
  copy.id = createId();
  const blocks = new Map<string, string>();
  for (const cue of copy.cues) {
    const previous = cue.id;
    cue.id = createId();
    for (const effect of cue.effects ?? []) blocks.set(JSON.stringify([previous, effect.id]), JSON.stringify([cue.id, effect.id]));
    for (const action of cue.actions) {
      const key = JSON.stringify([previous, action.id]);
      action.id = createId();
      if (action.kind === 'obs.setProgramScene' && action.transition) blocks.set(key, JSON.stringify([cue.id, action.id]));
    }
  }
  for (const cue of copy.pixelTrack?.cues ?? []) cue.id = createId();
  if (copy.p1StartTrigger) copy.p1StartTrigger.id = createId();
  delete copy.p1Media;
  delete copy.p1UnavailableSourceKey;
  for (const clip of copy.referenceMediaClips) {
    const previous = clip.id;
    clip.id = createId();
    for (const effect of clip.effects ?? []) blocks.set(JSON.stringify([previous, effect.id]), JSON.stringify([clip.id, effect.id]));
  }
  const layerIds = new Map(copy.visualLayers.map((layer) => [layer.id, createId()]));
  for (const layer of copy.visualLayers) layer.id = layerIds.get(layer.id)!;
  for (const entry of [...copy.cues, ...copy.referenceMediaClips]) if (entry.layerId) entry.layerId = layerIds.get(entry.layerId);
  if (copy.editorTracks) {
    copy.editorTracks.order = copy.editorTracks.order.map(key =>
      key.startsWith('v:') && layerIds.has(key.slice(2)) ? 'v:' + layerIds.get(key.slice(2)) : key);
    for (const group of copy.editorTracks.groups) group.blocks = group.blocks.flatMap(key => blocks.get(key) ?? []);
  }
  // The copy's lighting is its own too: a point held in a drag while the show moves on to the copy must not
  // land on the copy's point of the same id. Its pairing and sync state stay what they were (lighting-ids.ts).
  if (copy.lighting) copy.lighting = withNewLightingIds(copy.lighting, lightingIdMap(createId));
  return copy;
}
