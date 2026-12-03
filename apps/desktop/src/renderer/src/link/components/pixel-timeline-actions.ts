import type { DragEvent } from 'react';
import { editPixelCue, emptyPixelTrack, placePixelCue, setPixelTrackCommand, type PixelTimelineChange } from '@tb/core/link';
import type { PixelCue, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary } from '../stores/pixel-material-library';
import { materialFromCue, pixelPresets } from '../view-models/pixel-materials';

export const pixelDragType = 'application/x-tblink-lamp-material';
export function dragPixelMaterial(event: DragEvent, key: string): void {
  event.dataTransfer.setData(pixelDragType, key);
  event.dataTransfer.effectAllowed = 'copy';
}

export function pixelTimelineActions(item: RundownItem, locked: boolean, select: (id: string) => void, notify: (message: string, tone: 'error') => void) {
  const doc = useDocumentStore.getState().documentId;
  function load(cue: PixelCue): void {
    usePixelMaterialDraft.getState().choose(materialFromCue(cue), 'timeline:' + cue.id);
    select(cue.id);
  }
  function save(next: ReturnType<typeof editPixelCue>): void {
    if (locked || useRuntimeStore.getState().state !== 'idle') throw new Error('请先停止播放再编排灯箱');
    useDocumentStore.getState().executeForDocument(doc, setPixelTrackCommand(item.id, next));
  }
  return {
    pixelLocked: locked,
    onPixelSelect(index: number): void {
      const cue = item.pixelTrack?.cues[index];
      if (cue) load(cue);
    },
    onPixelEdit(cue: PixelCue, change: PixelTimelineChange): void {
      try {
        if (!item.pixelTrack) return;
        const next = editPixelCue(item.pixelTrack, cue, change);
        save(next);
        const id = change.kind === 'split' ? change.rightId : change.kind === 'copy' ? change.copyId : cue.id;
        const result = next.cues.find(entry => entry.id === id);
        if (result) load(result);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    },
    onPastePixel(source: PixelCue, at: number): void {
      try {
        const cue = { ...source, id: crypto.randomUUID(), startMs: at };
        save(placePixelCue(item.pixelTrack ?? emptyPixelTrack, cue));
        load(cue);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    },
    async onPixelDrop(key: string, ms: number, active: () => boolean): Promise<void> {
      try {
        const activeDraft = usePixelMaterialDraft.getState();
        const draft = key === 'draft' || activeDraft.source === key ? activeDraft.draft
          : key.startsWith('preset:') && !(await pixelMaterialLibrary.list()).some(entry => entry.id === key)
            ? pixelPresets[Number(key.slice(7))] : await pixelMaterialLibrary.load(key);
        if (!draft) throw new Error('找不到拖入的灯箱素材');
        const current = useDocumentStore.getState().project?.rundown.find(value => value.id === item.id);
        if (!active() || !current || current.pixelTrack !== item.pixelTrack) throw new Error('时间线已变化，请重新拖入素材');
        const cue = { ...draft, id: crypto.randomUUID(), startMs: Math.round(ms) };
        save(placePixelCue(current.pixelTrack ?? emptyPixelTrack, cue));
        load(cue);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    }
  };
}
