import type { LinkAction, LinkCue, RundownItem } from '@tb/schema';

export const VJ_MIDI_OUTPUT = 'vj-output';

function stageAction(action: LinkAction): boolean {
  return action.kind === 'vj.launch' || action.kind === 'vj.group' || action.kind === 'vj.phosphorColumn' || action.kind === 'midi.noteOn' && action.portProfileId === VJ_MIDI_OUTPUT;
}

export function isVjTrackCue(cue: LinkCue): boolean {
  return cue.actions.length > 0 && cue.actions.every(stageAction);
}

export function vjTrackIds(cues: readonly LinkCue[]): Set<string> {
  return new Set(cues.flatMap(cue => cue.layerId && isVjTrackCue(cue) ? [cue.layerId] : []));
}

function pictureTracks(item: RundownItem): Set<string | undefined> {
  return new Set([...item.referenceMediaClips.map(clip => clip.layerId), ...item.cues.filter(cue => !isVjTrackCue(cue)).map(cue => cue.layerId)]);
}

export function hasSharedVjTracks(item: RundownItem): boolean {
  const stage = item.cues.filter(cue => cue.actions.some(stageAction));
  if (!stage.length) return false;
  const picture = pictureTracks(item);
  return stage.some(cue => !isVjTrackCue(cue) || picture.has(cue.layerId));
}

/** Older shows could put both outputs on one track or even on one cue. Keep each action once and preserve track switches. */
export function separateVjTracks(item: RundownItem): void {
  const picture = pictureTracks(item);
  const newTracks = new Map<string | undefined, string>();
  const original = item.cues;
  item.cues = [];
  for (const cue of original) {
    item.cues.push(cue);
    const actions = cue.actions.filter(stageAction);
    if (!actions.length) continue;
    let stage = cue;
    if (actions.length !== cue.actions.length) {
      stage = { ...cue, id: crypto.randomUUID(), name: actions[0]!.label, actions };
      delete stage.durationMs;
      cue.actions = cue.actions.filter(action => !stageAction(action));
      item.cues.push(stage);
    }
    if (stage.layerId && !picture.has(stage.layerId)) continue;
    let id = newTracks.get(stage.layerId);
    if (!id) {
      const previous = item.visualLayers.find(layer => layer.id === stage.layerId);
      id = crypto.randomUUID();
      item.visualLayers.push({ id, name: 'VJ', visible: previous?.visible ?? true, locked: previous?.locked ?? false });
      newTracks.set(stage.layerId, id);
    }
    stage.layerId = id;
  }
}
