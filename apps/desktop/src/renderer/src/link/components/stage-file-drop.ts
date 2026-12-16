import { type PhosphorDropResult, vjDeckSchema, type VjDeck } from '@tb/schema';
import { MEDIA_DRAG_TYPE, readMediaDrag, setMediaDrag } from './resource-library-model';
import type { DragEvent } from 'react';

export const STAGE_DECK_DRAG_TYPE = 'application/x-tblink-vj-deck';
const loopType = 'application/x-tblink-vj-loop';
export function dragStageClip(transfer: DataTransfer, id: string, deck: VjDeck, loop: boolean): void {
  setMediaDrag(transfer, id, true);
  transfer.setData(STAGE_DECK_DRAG_TYPE, deck);
  transfer.setData(loopType, String(loop));
  transfer.effectAllowed = 'copy';
}

export function stageDragOptions(transfer: DataTransfer) {
  const deck = vjDeckSchema.safeParse(transfer.getData(STAGE_DECK_DRAG_TYPE));
  return { deck: deck.success ? deck.data : 'A' as const, loop: transfer.getData(loopType) !== 'false' };
}

type StageDrop = { kind: 'asset'; assetId: string; options: ReturnType<typeof stageDragOptions> } | ({ kind: 'phosphor' } & PhosphorDropResult);
export type StageClipPlacement = (source: StageDrop, at: number, track: string | null | undefined) => void;

export function allowStageFileDrop(event: DragEvent): boolean {
  if (!event.dataTransfer.types.includes('Files')) return false;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = 'copy';
  return true;
}

/** Over a VJ timeline, a project clip and an Explorer file use the same time/track hit test. */
export function stageTimelineDrop(files: ((files: File[], at: number, track?: string | null) => void) | undefined,
  place: StageClipPlacement, timeAt: (x: number) => number) {
  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || event.dataTransfer.types.includes('Files');
  return {
    onDragOverCapture(event: DragEvent) {
      if (!accepts(event)) return;
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy';
    },
    onDropCapture(event: DragEvent) {
      if (!accepts(event)) return;
      event.preventDefault(); event.stopPropagation();
      const element = event.target instanceof Element ? event.target : null;
      const track = stageDropTrack(element);
      const at = Math.max(0, timeAt(event.clientX));
      const clip = readMediaDrag(event.dataTransfer);
      if (clip) place({ kind: 'asset', assetId: clip.assetId, options: stageDragOptions(event.dataTransfer) }, at, track);
      else files?.(Array.from(event.dataTransfer.files), at, track);
    }
  };
}

export function stageDropTrack(element: Element | null): string | null | undefined {
  return element?.closest('[data-new-visual-layer]') ? null : element?.closest<HTMLElement>('[data-visual-layer-id]')?.dataset.visualLayerId;
}
