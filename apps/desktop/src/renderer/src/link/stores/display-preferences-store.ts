import { create } from 'zustand';

/**
 * 2026-10-24: normal mode is the default. The choice is saved under this key as
 * 'low' or 'normal'; a low-power choice saved by earlier versions is not carried
 * over, so every machine starts in normal mode after the upgrade.
 */
const KEY = 'tblink.power-mode';
const SPECTRUM_KEY = 'tblink.home-spectrum';
const CARD_SIZE_KEY = 'tblink.program-card-size';
export const PROGRAM_CARD_SIZE = { min: 80, max: 150, default: 100 } as const;
export const useDisplayPreferences = create<{
  programCardSize: number;
  setProgramCardSize: (percent: number) => void;
  lowPower: boolean;
  preciseSeeking: boolean;
  auditionTimelineCue: boolean;
  setAuditionTimelineCue: (enabled: boolean) => void;
  setPreciseSeeking: (enabled: boolean) => void;
  /** The spectrum next to the home player; hidden unless the operator asks for it (2026-10-30). */
  homeSpectrum: boolean;
  setHomeSpectrum: (shown: boolean) => void;
  loaded: boolean;
  load: () => void;
  setLowPower: (enabled: boolean) => void;
}>((set, get) => ({
  programCardSize: PROGRAM_CARD_SIZE.default,
  setProgramCardSize: (programCardSize) => {
    localStorage.setItem(CARD_SIZE_KEY, String(programCardSize));
    set({ programCardSize });
  },
  lowPower: false,
  preciseSeeking: false,
  auditionTimelineCue: false,
  setAuditionTimelineCue: (auditionTimelineCue) => {
    localStorage.setItem('tblink.audition-timeline-cue', String(auditionTimelineCue));
    set({ auditionTimelineCue });
  },
  setPreciseSeeking: (preciseSeeking) => {
    localStorage.setItem('tblink.precise-seeking', String(preciseSeeking));
    set({ preciseSeeking });
  },
  homeSpectrum: false,
  setHomeSpectrum: (homeSpectrum) => {
    localStorage.setItem(SPECTRUM_KEY, String(homeSpectrum));
    set({ homeSpectrum });
  },
  loaded: false,
  load: () => {
    if (get().loaded) return;
    const savedSize = Number(localStorage.getItem(CARD_SIZE_KEY));
    const programCardSize = Number.isInteger(savedSize) && savedSize >= PROGRAM_CARD_SIZE.min && savedSize <= PROGRAM_CARD_SIZE.max ? savedSize : PROGRAM_CARD_SIZE.default;
    set({ programCardSize, auditionTimelineCue: localStorage.getItem('tblink.audition-timeline-cue') === 'true', lowPower: localStorage.getItem(KEY) === 'low', preciseSeeking: localStorage.getItem('tblink.precise-seeking') === 'true', homeSpectrum: localStorage.getItem(SPECTRUM_KEY) === 'true', loaded: true });
  },
  setLowPower: (lowPower) => {
    localStorage.setItem(KEY, lowPower ? 'low' : 'normal');
    set({ lowPower, loaded: true });
  }
}));
