import { timecodeToFrameNumber, type ClipBundle, type ClipPictureEdit, type ClipCut } from '@tb/core/link';
import type { MtcFrameRate, ReferenceMediaClip, VisualLayer } from '@tb/schema';

export type ClipGroup = {
  selected: ReadonlySet<string>;
  editPicture: (ids: readonly string[], edit: ClipPictureEdit, gesture?: string) => string | void;
  select: (ids: readonly string[]) => void;
  remove: (ids: readonly string[]) => boolean;
  place: (bundle: ClipBundle, at: number | 'after', operation: 'move' | 'copy') => readonly string[] | null;
  cutAt: (ids: readonly string[], atMs: number, mode: ClipCut) => void;
};

type SelectionInput = {
  clips: readonly ReferenceMediaClip[];
  layers?: readonly Pick<VisualLayer, 'id' | 'locked'>[] | undefined;
  frameRate: MtcFrameRate;
  selectedClipId: string | null;
  group: ClipGroup;
};

export function editableClips({ clips, layers }: Pick<SelectionInput, 'clips' | 'layers'>): ReferenceMediaClip[] {
  const locked = new Set(layers?.filter(layer => layer.locked).map(layer => layer.id));
  return clips.filter(clip => !clip.layerId || !locked.has(clip.layerId));
}

/** Shift selects the interval on one track. Ctrl toggles individual clips, including across tracks. */
export function extendClipSelection(input: SelectionInput, id: string, range: boolean, additive: boolean): void {
  const { group, selectedClipId, frameRate } = input;
  const clips = editableClips(input);
  const target = clips.find(clip => clip.id === id);
  if (!target) return;
  const anchor = range && clips.find(clip => clip.id === selectedClipId);
  const next = new Set(additive ? group.selected : []);
  if (anchor && anchor.layerId === target.layerId) {
    const a = timecodeToFrameNumber(anchor.startTimecode, frameRate), b = timecodeToFrameNumber(target.startTimecode, frameRate);
    for (const clip of clips) {
      if (clip.layerId !== target.layerId) continue;
      const start = timecodeToFrameNumber(clip.startTimecode, frameRate);
      if (start >= Math.min(a, b) && start <= Math.max(a, b)) next.add(clip.id);
    }
    // The first id is the inspector's clip and the anchor for the next Shift click.
    next.delete(anchor.id);
    group.select([anchor.id, ...next]);
    return;
  }
  if (next.has(id)) { next.delete(id); group.select([...next]); }
  else group.select([id, ...next]);
}

export function pasteGroup(group: ClipGroup, bundle: ClipBundle, at: number | 'after', operation: 'copy' | 'move' = 'copy'): void {
  const placed = group.place(bundle, at, operation);
  // The inspector's media group must never receive camera or trigger IDs.
  if (placed) group.select(bundle.cues?.length ? [] : placed);
}

/** Buttons and shortcuts share these actions. Only collect the actual clips when an action is invoked. */
export function groupActions(input: SelectionInput, copy: (bundle: ClipBundle) => void) {
  const { group, layers, clips } = input;
  const bundle = (): ClipBundle => ({ clips: clips.filter(clip => group.selected.has(clip.id)), layers: layers?.map(layer => layer.id) ?? [] });
  const remove = (): boolean => {
    if (!group.remove([...group.selected])) return false;
    group.select([]);
    return true;
  };
  return { ...bundleActions(group, bundle, remove, copy),
    cutAt: (ms: number, mode: ClipCut) => group.cutAt([...group.selected], ms, mode)
  };
}

export function bundleActions(group: ClipGroup, bundle: () => ClipBundle, remove: () => boolean, copy: (bundle: ClipBundle) => void) {
  return {
    copy: () => copy(bundle()),
    cut: () => { const snapshot = bundle(); if (remove()) copy(snapshot); },
    remove,
    move: (ms: number) => pasteGroup(group, bundle(), ms, 'move'),
    duplicate: () => pasteGroup(group, bundle(), 'after')
  };
}
