import type { DragEvent } from 'react';
import { editPixelCue, emptyPixelTrack, pixelCueSeekPosition, placePixelCue, programTimecodeOrigin, setPixelTrackCommand, type PixelTimelineChange } from '@tb/core/link';
import type { PixelCue, PixelMaterial, PixelTrack, RundownItem } from '@tb/schema';
import { assertDocumentSession, useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary } from '../stores/pixel-material-library';
import { materialFromCue, pixelPresets } from '../view-models/pixel-materials';

export const pixelDragType = 'application/x-tblink-lamp-material';
export function dragPixelMaterial(event: DragEvent, key: string): void {
  event.dataTransfer.setData(pixelDragType, key);
  event.dataTransfer.effectAllowed = 'copy';
}

export function pixelTimelineActions(item: RundownItem, locked: boolean, select: (id: string | null) => void, notify: (message: string, tone: 'info' | 'error') => void) {
  const { documentId: doc, project } = useDocumentStore.getState();
  const track = item.pixelTrack ?? emptyPixelTrack;
  function load(cue: PixelCue): void {
    usePixelMaterialDraft.getState().choose(materialFromCue(cue), 'timeline:' + cue.id);
    select(cue.id);
  }
  function save(next: PixelTrack): void {
    if (locked || useRuntimeStore.getState().state !== 'idle') throw new Error('请先停止播放再编排灯箱');
    const state = assertDocumentSession(doc);
    const current = state.project?.rundown.find(value => value.id === item.id);
    if (!current || current.pixelTrack !== item.pixelTrack) throw new Error('灯箱轨道已变化，请重新选择片段');
    state.executeForDocument(doc, setPixelTrackCommand(item.id, next));
  }
  function place(material: PixelMaterial, ms: number, replace?: PixelCue): void {
    const cue = { ...material, id: replace?.id ?? crypto.randomUUID(), startMs: Math.round(ms) };
    save(placePixelCue(track, cue, replace?.id));
    load(cue);
  }
  return {
    pixelLocked: locked,
    placePixelMaterial: place,
    applyPixelPatch(width: number, height: number, patch: Pick<PixelTrack, 'depth' | 'sliceOrder' | 'points'>): void {
      save({ ...track, width, height, ...patch });
    },
    onPixelSelect(index: number, seek?: (ms: number) => void): void {
      const cue = item.pixelTrack?.cues[index];
      if (!cue) return;
      load(cue);
      if (seek && project) {
        const { offsetMs } = programTimecodeOrigin(item, item.playback?.endMs || item.referenceAudio?.durationMs || 0);
        const ms = pixelCueSeekPosition(cue, project.timebase.frameRate, offsetMs);
        seek(ms ?? cue.startMs);
        if (ms === null) notify('这个片段太短，当前时间码没有一帧落在其中。请延长片段。', 'info');
      }
    },
    onPixelEdit(cue: PixelCue, change: PixelTimelineChange): void {
      try {
        if (!item.pixelTrack) return;
        const next = editPixelCue(item.pixelTrack, cue, change);
        save(next);
        const id = change.kind === 'split' ? change.rightId : change.kind === 'copy' ? change.copyId : cue.id;
        const result = next.cues.find(entry => entry.id === id);
        if (result) {
          // Moving a clip keeps its content. Preserve the material the operator is browsing.
          if (change.kind === 'move') select(result.id);
          else load(result);
        } else select(null);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    },
    onPastePixel(source: PixelCue, at: number): void {
      try {
        place(source, at);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    },
    async onPixelDrop(key: string, ms: number, active: () => boolean): Promise<void> {
      try {
        let material: PixelMaterial | undefined;
        if (key === 'draft') {
          material = usePixelMaterialDraft.getState().draft;
        } else if (key.startsWith('preset:')) {
          const saved = await pixelMaterialLibrary.list();
          material = saved.some(entry => entry.id === key) ? await pixelMaterialLibrary.load(key) : pixelPresets[Number(key.slice(7))];
        } else {
          material = await pixelMaterialLibrary.load(key);
        }
        if (!material) throw new Error('找不到拖入的灯箱素材');
        if (!active()) throw new Error('时间线已变化，请重新拖入素材');
        place(material, ms);
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    }
  };
}

export type PixelTrackActions = ReturnType<typeof pixelTimelineActions>;
