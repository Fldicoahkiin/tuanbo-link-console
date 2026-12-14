import { create } from 'zustand';
import type { IntegrationProfile, NativePlaybackDevices, OutputCanvas } from '@tb/schema';
import type { LinkAppInfo, LinkObsInventory, LinkObsSnapshot, LinkProcessSnapshot } from '@tb/core/link';
import type { MidiPortSnapshot } from '../../registry/link-midi-adapter';

export type IntegrationStoreState = {
  initialized: boolean;
  profile: IntegrationProfile | null;
  appInfo: LinkAppInfo | null;
  securityAvailable: boolean;
  obs: LinkObsSnapshot;
  inventory: LinkObsInventory | null;
  obsCanvas: OutputCanvas | null;
  /** Last confirmed base size for offline editing only. Cleared on a new document or OBS target. */
  lastEditorCanvas: OutputCanvas | null;
  observeCanvas: (width: number, height: number) => void;
  processes: Record<LinkProcessSnapshot['id'], LinkProcessSnapshot>;
  midiPorts: MidiPortSnapshot[];
  midiPortsObserved: boolean;
  previewMtc: { portName: string; error: string | null } | null;
  nativeDevices: NativePlaybackDevices | null;
  nativeDeviceError: string | null;
  error: string | null;
  setInitialized: (initialized: boolean) => void;
  setProfile: (profile: IntegrationProfile | null) => void;
  setAppInfo: (info: LinkAppInfo) => void;
  setSecurityAvailable: (available: boolean) => void;
  setObs: (snapshot: LinkObsSnapshot) => void;
  setInventory: (inventory: LinkObsInventory | null) => void;
  setProcess: (snapshot: LinkProcessSnapshot) => void;
  setMidiPorts: (ports: MidiPortSnapshot[]) => void;
  setNativeDevices: (devices: NativePlaybackDevices | null, error: string | null) => void;
  setError: (error: string | null) => void;
};

const emptyProcess = (id: LinkProcessSnapshot['id']): LinkProcessSnapshot => ({
  id,
  status: 'notRunning',
  pid: null,
  processName: null,
  executablePath: null,
  startTime: null,
  windowTitle: null,
  fileVersion: null,
  owned: false,
  error: null
});

function observedCanvas(state: IntegrationStoreState, width: number, height: number) {
  if (state.obs.status !== 'connected' || !(width > 0 && height > 0) ||
    (state.obsCanvas?.width === width && state.obsCanvas.height === height)) return;
  const canvas = { width, height };
  return { obsCanvas: canvas, lastEditorCanvas: canvas };
}

export const useIntegrationStore = create<IntegrationStoreState>((set) => ({
  initialized: false,
  profile: null,
  appInfo: null,
  securityAvailable: false,
  obs: { status: 'disconnected', obsVersion: null, webSocketVersion: null, error: null },
  inventory: null,
  obsCanvas: null,
  lastEditorCanvas: null,
  observeCanvas: (width, height) => set(state => observedCanvas(state, width, height) ?? state),
  processes: {
    obs: emptyProcess('obs'),
    p1: emptyProcess('p1'),
    ma2: emptyProcess('ma2'),
    ma3d: emptyProcess('ma3d')
  },
  midiPorts: [],
  midiPortsObserved: false,
  previewMtc: null,
  nativeDevices: null,
  nativeDeviceError: null,
  error: null,
  setInitialized: (initialized) => set({ initialized }),
  setProfile: (profile) => set(state => {
    const before = state.profile?.obs, after = profile?.obs;
    return before?.webSocketUrl === after?.webSocketUrl && before?.executablePath === after?.executablePath
      ? { profile } : { profile, lastEditorCanvas: null };
  }),
  setAppInfo: (appInfo) => set({ appInfo }),
  setSecurityAvailable: (securityAvailable) => set({ securityAvailable }),
  setObs: (obs) => set(state => {
    // A startup snapshot or connect reply can arrive after the socket's close event.
    if (obs.revision !== undefined && state.obs.revision !== undefined && obs.revision < state.obs.revision) return state;
    return obs.status === 'connected' && state.obs.connection === obs.connection && state.obs.connectedAddress === obs.connectedAddress
      ? { obs } : { obs, inventory: null, obsCanvas: null };
  }),
  setInventory: (inventory) => set(state => {
    const video = inventory?.videoSettings;
    return { inventory, ...(video && observedCanvas(state, video.baseWidth, video.baseHeight)) };
  }),
  setProcess: (snapshot) => set((state) => ({
    processes: { ...state.processes, [snapshot.id]: snapshot }
  })),
  setMidiPorts: (midiPorts) => set({ midiPorts, midiPortsObserved: true }),
  setNativeDevices: (nativeDevices, nativeDeviceError) => set({ nativeDevices, nativeDeviceError }),
  setError: (error) => set({ error })
}));
