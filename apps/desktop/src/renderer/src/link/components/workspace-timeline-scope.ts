import { useMemo } from 'react';
import { isVjTrackCue, vjTrackIds } from '@tb/core/link';
import type { ReferenceTimelineProps } from './ReferenceTimeline';

export function useWorkspaceTimeline(source: ReferenceTimelineProps): ReferenceTimelineProps {
  const mode = source.lightingWorkspace ? undefined : source.workspaceMode;
  const { layers, cues, clips, timelineState } = source;
  const scoped = useMemo(() => scopeWorkspaceTracks(mode, { layers, cues, clips, timelineState }),
    [mode, layers, cues, clips, timelineState]);
  return useMemo(() => scopeWorkspaceTimeline(source, scoped), [source, scoped]);
}

type Tracks = Pick<ReferenceTimelineProps, 'cues' | 'layers' | 'clips' | 'timelineState'>;
function scopeWorkspaceTracks(mode: ReferenceTimelineProps['workspaceMode'], input: Tracks): Tracks {
  if (!mode) return input;
  const stage = mode === 'stage', pixel = mode === 'pixel';
  const stageLayers = vjTrackIds(input.cues);
  return {
    layers: pixel ? [] : input.layers.filter(layer => stageLayers.has(layer.id) === stage),
    cues: pixel ? [] : input.cues.filter(cue => isVjTrackCue(cue) === stage),
    clips: stage || pixel ? [] : input.clips,
    timelineState: stage || pixel ? { itemId: input.timelineState.itemId, visualObsCues: [], clips: [], shownAt: () => [] } : input.timelineState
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
