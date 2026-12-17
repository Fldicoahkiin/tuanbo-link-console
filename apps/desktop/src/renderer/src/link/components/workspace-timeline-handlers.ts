import { updateVisualLayerCommand, removeVisualLayerCommand, type LinkCommand } from '@tb/core/link';
import type { LinkProject, VisualLayer } from '@tb/schema';
import { placeStageClip } from './StageWorkspace';
import type { useWorkspaceActions } from './workspace-actions';

export function timelineClipHandlers(actions: NonNullable<ReturnType<typeof useWorkspaceActions>>, project: LinkProject, itemId: string, run: (command: LinkCommand) => boolean, phosphor = false) {
  const place = placeStageClip(project, actions.addVjCue, (path, at, layer) => {
    const name = path.split(/[\\/]/).pop() || path;
    void actions.importVjToTimeline([{ name, nativePath: path }], at, layer, true);
  }, phosphor ? actions.placeStageAsset : undefined);
  return { phosphor,
    importStageFiles: (files: File[], at: number, layer?: string | null) => void actions.importVjToTimeline(files, at, layer, phosphor),
    onStageClipDrop: place,
    onTrackCommand: run, onUpdateLayer: (layer: VisualLayer) => { run(updateVisualLayerCommand(itemId, layer)); },
    onDeleteLayer: (id: string) => { run(removeVisualLayerCommand(itemId, id)); },
    onDropAsset: actions.addAssetClip, onDropObsResource: actions.addObsResource, onMoveClip: actions.moveClip,
    onTrim: actions.trim, onSetClipEmbeddedAudioEnabled: actions.setClipEmbeddedAudioEnabled, onSplitClip: actions.splitClip,
    onDuplicateClip: actions.duplicateClip, onPasteClip: actions.pasteClip, onDuplicateCue: actions.duplicateCue,
    onMoveCue: actions.moveCue, onDeleteClip: actions.removeClip, onDeleteCue: actions.removeCue };
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


export function createCommandRunner(
  execute: (command: LinkCommand) => void,
  notify: (message: string, tone?: 'info' | 'error') => void
): (command: LinkCommand) => boolean {
  return (command) => {
    try {
      execute(command);
      return true;
    } catch (error) {
      notify(toMessage(error), 'error');
      return false;
    }
  };
}
