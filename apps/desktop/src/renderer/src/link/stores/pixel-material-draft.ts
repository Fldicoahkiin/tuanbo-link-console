import { create } from 'zustand';
import type { PixelMaterial } from '@tb/schema';
import { pixelPresets } from '../view-models/pixel-materials';

/** The local work surface survives opening device settings. Only placement writes to a show. */
export const usePixelMaterialDraft = create<{
  draft: PixelMaterial; source: string;
  choose: (draft: PixelMaterial, source: string) => void;
  change: (patch: Partial<PixelMaterial>) => void;
}>((set) => ({
  draft: pixelPresets[4]!, source: 'preset:4',
  choose: (draft, source) => set({ draft, source }),
  change: patch => set(state => ({ draft: { ...state.draft, ...patch } }))
}));
