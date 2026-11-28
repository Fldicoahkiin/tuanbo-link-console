import { create } from 'zustand';

export type WorkbenchTriggerMode = 'mtc' | 'network';
const key = 'tblink.workbench-trigger-mode.v1';
export const useWorkbenchTriggerMode = create<{ mode: WorkbenchTriggerMode; select: (mode: WorkbenchTriggerMode) => void }>(set => ({
  mode: typeof localStorage !== 'undefined' && localStorage.getItem(key) === 'network' ? 'network' : 'mtc',
  select: mode => { localStorage.setItem(key, mode); set({ mode }); }
}));
