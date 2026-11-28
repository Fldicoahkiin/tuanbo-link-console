import { useDocumentStore } from '../stores/document-store';
import type { PresetDrag } from '../runtime/preset-material';
import type { SelectedLightRequest } from '@tb/schema';
export type { PresetDrag } from '../runtime/preset-material';

export const PRESET_DRAG = 'application/x-tblink-preset-material';
let active: PresetDrag | null = null;

export function startPresetDrag(transfer: DataTransfer, name: string, input: SelectedLightRequest) {
  active = { id: crypto.randomUUID(), documentId: useDocumentStore.getState().documentId, name, input };
  transfer.effectAllowed = 'copy';
  transfer.setData(PRESET_DRAG, active.id);
}
export function endPresetDrag() { active = null; }
export function takePresetDrag(transfer: DataTransfer) {
  const draft = active;
  if (!draft || draft.id !== transfer.getData(PRESET_DRAG)) throw new Error('请从当前工程重新拖动预设。');
  endPresetDrag();
  return draft;
}

export async function preparePresetCue(draft: PresetDrag) {
  const runtime = await import('../runtime/preset-material');
  return runtime.preparePresetCue(draft);
}
