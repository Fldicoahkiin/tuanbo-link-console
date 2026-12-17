import type { TimelineViewport } from './useTimelineViewport';
import { useEffect, useMemo, useRef } from 'react';
import type { ReferenceTimelineProps } from './ReferenceTimeline';

/** VJ and the editor share the complete song. Only the pixel workspace isolates its own lanes. */
export function useWorkspaceTimeline(input: ReferenceTimelineProps): ReferenceTimelineProps {
  return useMemo(() => {
    if (!input.workspaceMode || input.lightingWorkspace) return input;
    const view = { ...input };
    if (input.workspaceMode !== 'pixel') {
      delete view.onPixelSelect;
      delete view.onPixelEdit;
      delete view.onPastePixel;
      view.selectedPixelId = null;
      if (input.workspaceMode === 'stage') {
        view.previewPicture = false;
        const lights = input.musicItem?.lighting;
        if (!lights?.tracks.some(track => track.clips.length) && !lights?.markers.length) delete view.lighting;
      }
      if (view.selectedCueId && !view.cues.some(cue => cue.id === view.selectedCueId)) view.selectedCueId = null;
      return view;
    }
    delete view.lighting;
    delete view.pictureRows;
    delete view.onAddAudio;
    delete view.onSelectAudio;
    delete view.transportStatus;
    if (view.audioEditor) view.audioEditor = { ...view.audioEditor, selected: null, disabled: true };
    return { ...view, layers: [], cues: [], clips: [], geometry: { visualObsCues: [], clips: [] },
      previewPicture: false, selectedCueId: null, selectedClipId: null };
  }, [input]);
}

export function useRevealStageSelection(props: ReferenceTimelineProps, viewport: TimelineViewport) {
  const selected = props.phosphor && (props.selectedCueId ?? props.selectedClipId);
  const previous = useRef(selected);
  useEffect(() => {
    if (previous.current === selected) return;
    previous.current = selected;
    if (!selected) return;
    const target = props.cues.find(cue => cue.id === selected) ?? props.clips.find(clip => clip.id === selected);
    if (target?.layerId) viewport.revealRow(target.layerId);
  }, [selected, props.cues, props.clips, viewport]);
}
