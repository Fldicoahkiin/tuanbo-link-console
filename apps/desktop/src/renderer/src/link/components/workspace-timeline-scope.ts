import { useMemo } from 'react';
import { isVjTrackCue, vjTrackIds } from '@tb/core/link';
import type { ReferenceTimelineProps } from './ReferenceTimeline';

export function useWorkspaceTimeline(source: ReferenceTimelineProps): ReferenceTimelineProps {
  const mode = source.lightingWorkspace ? undefined : source.workspaceMode;
  const { layers, cues, clips, geometry } = source;
  const scoped = useMemo(() => scopeWorkspaceTracks(mode, { layers, cues, clips, geometry }),
    [mode, layers, cues, clips, geometry]);
  return useMemo(() => scopeWorkspaceTimeline(source, scoped), [source, scoped]);
}

type Tracks = Pick<ReferenceTimelineProps, 'cues' | 'layers' | 'clips' | 'geometry'>;
function scopeWorkspaceTracks(mode: ReferenceTimelineProps['workspaceMode'], input: Tracks): Tracks {
  // The normal editor shows the song's VJ tracks alongside pictures. The VJ desk isolates them for live work.
  if (!mode || mode === 'visual') return input;
  const stage = mode === 'stage', pixel = mode === 'pixel';
  const stageLayers = vjTrackIds(input.cues);
  return {
    layers: pixel ? [] : input.layers.filter(layer => stageLayers.has(layer.id) === stage),
    cues: pixel ? [] : input.cues.filter(cue => isVjTrackCue(cue) === stage),
    clips: stage || pixel ? [] : input.clips,
    geometry: stage || pixel ? { visualObsCues: [], clips: [] } : input.geometry
  };
}

function scopeWorkspaceTimeline(input: ReferenceTimelineProps, tracks: Tracks): ReferenceTimelineProps {
  const mode = input.workspaceMode;
  if (!mode || input.lightingWorkspace) return input;
  const stage = mode === 'stage';
  const pixel = mode === 'pixel';
  const view = { ...input, ...tracks };
  if (!pixel) {
    delete view.onPixelSelect;
    delete view.onPixelEdit;
    delete view.onPastePixel;
    view.selectedPixelId = null;
  }
  if (stage || pixel) {
    delete view.lighting;
    delete view.pictureRows;
    delete view.onAddAudio;
    delete view.onSelectAudio;
    delete view.transportStatus;
    view.previewPicture = false;
    if (view.audioEditor) view.audioEditor = { ...view.audioEditor, selected: null, disabled: true };
    view.selectedClipId = null;
  }
  if (view.selectedCueId && !view.cues.some(cue => cue.id === view.selectedCueId)) view.selectedCueId = null;
  return view;
}
