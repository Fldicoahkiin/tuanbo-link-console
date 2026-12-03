import type { RundownItem } from '@tb/schema';
import { lightingIdMap, withNewLightingIds } from './lighting-ids';

export function copyRundownItem(source: RundownItem, createId: () => string): RundownItem {
  const copy = structuredClone(source);
  copy.id = createId();
  for (const cue of copy.cues) {
    cue.id = createId();
    for (const action of cue.actions) action.id = createId();
  }
  for (const cue of copy.pixelTrack?.cues ?? []) cue.id = createId();
  if (copy.p1StartTrigger) copy.p1StartTrigger.id = createId();
  delete copy.p1Media;
  delete copy.p1UnavailableSourceKey;
  for (const clip of copy.referenceMediaClips) clip.id = createId();
  const layerIds = new Map(copy.visualLayers.map((layer) => [layer.id, createId()]));
  for (const layer of copy.visualLayers) layer.id = layerIds.get(layer.id)!;
  for (const entry of [...copy.cues, ...copy.referenceMediaClips]) if (entry.layerId) entry.layerId = layerIds.get(entry.layerId);
  // The copy's lighting is its own too: a point held in a drag while the show moves on to the copy must not
  // land on the copy's point of the same id. Its pairing and sync state stay what they were (lighting-ids.ts).
  if (copy.lighting) copy.lighting = withNewLightingIds(copy.lighting, lightingIdMap(createId));
  return copy;
}
