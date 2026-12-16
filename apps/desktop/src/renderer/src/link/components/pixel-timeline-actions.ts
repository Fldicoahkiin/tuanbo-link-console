import { importLampSource } from '../view-models/pixel-source-file';
import type { DragEvent } from 'react';
import { needsPixelEntryHit, resolvePixelStage, setPixelStageCommand, editPixelCue, emptyPixelTrack, pixelCueSeekPosition, placePixelCue, programTimecodeOrigin, setPixelTrackCommand, type PixelTimelineChange } from '@tb/core/link';
import type { PixelStage, PixelCue, PixelMaterial, PixelTrack, RundownItem } from '@tb/schema';
import { assertDocumentSession, useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary } from '../stores/pixel-material-library';
import { materialFromCue, pixelSongExample, pixelPresetCatalog } from '../view-models/pixel-materials';

export const pixelDragType = 'application/x-tblink-lamp-material';
let dragged: { key: string; material: PixelMaterial } | undefined;
export function deskMaterialDrag(material: () => PixelMaterial) {
  return {
    draggable: true,
    title: '拖到下方灯箱轨道，在目标时间松开',
    onDragStart(event: DragEvent) {
      const key = 'desk:' + crypto.randomUUID();
      dragged = { key, material: material() };
      dragPixelMaterial(event, key);
    },
    onDragEnd() { dragged = undefined; }
  };
}
export function dragPixelMaterial(event: DragEvent, key: string): void {
  event.dataTransfer.setData(pixelDragType, key);
  event.dataTransfer.effectAllowed = 'copy';
}

export function pixelTimelineActions(item: RundownItem, locked: boolean, select: (id: string | null) => void, notify: (message: string, tone: 'info' | 'error') => void) {
  const { documentId: doc, project } = useDocumentStore.getState();
  const track = item.pixelTrack ?? (project?.pixelStage ? { ...emptyPixelTrack, useStage: true as const } : emptyPixelTrack);
  function load(cue: PixelCue): void {
    usePixelMaterialDraft.getState().choose(materialFromCue(cue), 'timeline:' + cue.id);
    select(cue.id);
  }
  function currentDocument() {
    if (locked || useRuntimeStore.getState().state !== 'idle') throw new Error('请先停止播放再编排灯箱');
    const state = assertDocumentSession(doc);
    const current = state.project?.rundown.find(value => value.id === item.id);
    if (!current || current.pixelTrack !== item.pixelTrack) throw new Error('灯箱轨道已变化，请重新选择片段');
    return state;
  }
  function save(next: PixelTrack): void {
    currentDocument().executeForDocument(doc, setPixelTrackCommand(item.id, next));
  }
  function place(material: PixelMaterial, ms: number, replace?: PixelCue, openEditor = true): void {
    if (material.targetGroup && (!track.useStage || !project?.pixelStage?.groups.some(group => group.id === material.targetGroup))) throw new Error('请先为这个灯效选择本舞台的灯组');
    const cue = { ...material, id: replace?.id ?? crypto.randomUUID(), startMs: Math.round(ms) };
    save(placePixelCue(track, cue, replace?.id));
    if (openEditor) load(cue);
  }
  return {
    pixelLocked: locked,
    saveStage(stage: PixelStage, original: PixelStage | undefined): void {
      const state = currentDocument();
      if (state.project?.pixelStage !== original) throw new Error('舞台配灯已变化，请重新打开');
      state.executeForDocument(doc, setPixelStageCommand(item.id, stage));
    },
    addExample(): void {
      if (track.cues.length) throw new Error('请在空灯箱轨上添加示例');
      const cues = pixelSongExample(item);
      save({ ...track, cues }); load(cues[0]!);
    },
    placePixelSequence(entries: { offset: number; material: PixelMaterial }[], at: number): void {
      if (!entries.length) throw new Error('没有可以放入时间线的场景');
      currentDocument();
      const cues = entries.map(({ offset, material }) => ({ ...material, id: crypto.randomUUID(), startMs: Math.round(at) + offset }));
      save(placePixelCue(track, cues));
    },
    savePixelArrangement(material: PixelMaterial, at: number, previous?: PixelCue): void {
      if (previous && !track.cues.includes(previous)) throw new Error('这个编排已经变化，请重新打开');
      save(placePixelCue(track, { ...material, id: previous?.id ?? crypto.randomUUID(), startMs: at }, previous?.id));
    },
    placePixelMaterial: place,
    applyPixelPatch(width: number, height: number, patch: Pick<PixelTrack, 'depth' | 'sliceOrder' | 'points'>): void {
      save({ ...track, useStage: undefined, width, height, ...patch });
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
    async onPixelDrop(key: string | File[], ms: number, active: () => boolean): Promise<void> {
      try {
        if (Array.isArray(key)) {
          currentDocument();
          const size = resolvePixelStage(track,project?.pixelStage);
          const cues: PixelCue[] = [];
          let at = Math.round(ms);
          for (const file of key) {
            if (!active()) throw new Error('时间线已变化，请重新拖入素材');
            currentDocument();
            const media = await importLampSource(file,size.width,size.height);
            if (media.targetGroup && (!track.useStage || !project?.pixelStage?.groups.some(group=>group.id===media.targetGroup))) throw new Error('请先为这个灯效选择本舞台的灯组');
            cues.push({...media,id:crypto.randomUUID(),startMs:at});
            at += media.durationMs;
          }
          if (!active()) throw new Error('时间线已变化，请重新拖入素材');
          if (cues.length) { save(placePixelCue(track,cues)); select(cues[0]!.id); }
          return;
        }
        let material: PixelMaterial | undefined;
        if (key.startsWith('desk:')) {
          if (!active() || dragged?.key !== key) throw new Error('素材已变化，请重新拖入');
          material = dragged.material;
        } else if (key === 'draft') {
          material = usePixelMaterialDraft.getState().draft;
        } else if (key.startsWith('preset:')) {
          const saved = await pixelMaterialLibrary.list();
          material = saved.some(entry => entry.id === key) ? await pixelMaterialLibrary.load(key) : pixelPresetCatalog.get(key);
        } else {
          material = await pixelMaterialLibrary.load(key);
        }
        if (!material) throw new Error('找不到拖入的灯箱素材');
        if (!active()) throw new Error('时间线已变化，请重新拖入素材');
        place(material, ms, undefined, !key.startsWith('desk:') && !key.startsWith('mix:'));
        if (needsPixelEntryHit(material)) notify('片段已放入。点选这个片段，在灯箱属性里选「片段开头触发」。', 'info');
      } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    }
  };
}

export type PixelTrackActions = ReturnType<typeof pixelTimelineActions>;
