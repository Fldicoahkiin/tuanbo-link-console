import { create } from 'zustand';
import type { PixelMaterial } from '@tb/schema';
import { plainPixelMaterial } from '../view-models/pixel-materials';

/** The local work surface survives opening device settings. Only placement writes to a show. */
export const usePixelMaterialDraft = create<{
  draft: PixelMaterial; source: string;
  choose: (draft: PixelMaterial, source: string) => void;
  past: PixelMaterial[]; future: PixelMaterial[];
  step: (direction: 'undo' | 'redo') => void;
  change: (patch: Partial<PixelMaterial>) => void;
}>((set) => ({
  draft: { ...plainPixelMaterial, name: '新灯效', color: '#000000' }, source: 'draft', past: [], future: [],
  choose: (draft, source) => set({ draft, source, past: [], future: [] }),
  change: patch => set(state => ({ draft: { ...state.draft, ...patch }, past: [...state.past.slice(-39), state.draft], future: [] })),
  step: direction => set(state => {
    const undo = direction === 'undo';
    const from = undo ? state.past : state.future;
    const draft = from.at(-1);
    if (!draft) return state;
    return undo ? { draft, past: from.slice(0, -1), future: [...state.future, state.draft] }
      : { draft, future: from.slice(0, -1), past: [...state.past, state.draft] };
  })
}));
