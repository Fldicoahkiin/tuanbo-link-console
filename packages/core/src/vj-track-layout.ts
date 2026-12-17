import type { LinkAction, LinkCue, RundownItem } from '@tb/schema';

export const VJ_MIDI_OUTPUT = 'vj-output';

export function vjActionOutput(action: LinkAction) {
  if (action.kind === 'vj.phosphorColumn') return 'VJ' as const;
  if (action.kind === 'vj.launch' || action.kind === 'vj.group') return 'OBS' as const;
  if (action.kind === 'midi.noteOn' && action.portProfileId === VJ_MIDI_OUTPUT) return 'MIDI' as const;
  return undefined;
}

function stageAction(action: LinkAction): boolean {
  return vjActionOutput(action) !== undefined;
}

/** Keep old shared tracks intact. Newly placed clips use a track for their own output. */
export function vjTrackOutputs(cues: readonly LinkCue[]) {
  const tracks = new Map<string, NonNullable<ReturnType<typeof vjActionOutput>> | '混合'>();
  for (const cue of cues) {
    if (!cue.layerId || !isVjTrackCue(cue)) continue;
    for (const action of cue.actions) {
      const output = vjActionOutput(action)!;
      const prior = tracks.get(cue.layerId);
      tracks.set(cue.layerId, prior && prior !== output ? '混合' : output);
    }
  }
  return tracks;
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
