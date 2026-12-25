import { deskStageSnapshotSchema, deskStatusSchema, deskNodesSchema, deskPlanSchema, deskNotesSchema } from '@tb/schema';
import { effectLibrarySchema, effectCoverageSchema, effectRequirementsSchema, obsProjectorDisplaysSchema, obsProjectorSelectionSchema } from '@tb/schema';
import { vjDeckSchema, vjDeckStateSchema, vjFrameTargetSchema, vjGeometryDragResultSchema, vjGeometryDragSchema, vjGroupLaunchSchema, vjLaunchSchema, vjMapOutputSchema, vjMixSchema, vjTestPatternSchema } from '@tb/schema';
import { lightingModelStatusSchema, stageMaterialPlaybackSchema } from '@tb/schema';
import { ma2TimelineDeleteRequestSchema, ma2TimelineDeleteResultSchema, ma2TimelineEditRequestSchema, ma2TimelineEditResultSchema } from '@tb/schema';
import { ma2LayoutDirectoryRequestSchema, ma2LayoutDirectorySchema, ma2LayoutUpdateRequestSchema } from '@tb/schema';
import { ma2ExecutorPageDirectorySchema, ma2ExecutorPageSchema, ma2ExecutorPageDirectoryRequestSchema, ma2ExecutorPageRequestSchema, ma2ExecutorUpdateRequestSchema, ma2ExecutorUpdateResultSchema, ma2ExecutorInputSchema, ma2ExecutorChannelSchema, ma2ExecutorChannelChoiceRequestSchema } from '@tb/schema';
import { ma2ButtonLiveRequestSchema, ma2ButtonLiveSchema, ma2CurrentCueRequestSchema, ma2CurrentCueSchema, ma2WebRemoteStateSchema } from '@tb/schema';
import { ma2ExecutorObservationSchema, ma2ExecutorObserveRequestSchema, ma2LiveConnectSchema, ma2LiveInputSchema, ma2LiveRequestSchema, ma2LiveSnapshotSchema } from '@tb/schema';
import { ma2RangeSourceSchema, ma2TimecodeRangesSchema, ma2SongCheckRequestSchema, ma2SongSyncRequestSchema, ma2SongSyncResultSchema } from '@tb/schema';
import { songStageSourceSchema, songStageSnapshotSchema, lightingSongSourceSchema, songLightMaterialSchema, liveRigSchema, rigEffectRequestSchema, musicTempoSchema, presetMaterialRequestSchema, presetMaterialReceiptSchema, selectedLightRequestSchema, selectedLightPreviewSchema, selectedCueSaveSchema, selectedCueReceiptSchema } from '@tb/schema';
import { lightingDecisionSchema, lightingBriefSchema, stageSaveResultSchema, stageSessionSchema, stageSaveSchema, stageCalibrationSchema, stageIdentifySchema, stageIdentifyReceiptSchema, stageIdentifyStateSchema, stageStopResultSchema } from '@tb/schema';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { phosphorScreensSchema, phosphorScreenRequestSchema, phosphorMediaSchema, vjLocateSchema, phosphorSceneSchema, phosphorPanelSchema, phosphorDropOfferSchema, phosphorDropResultSchema, phosphorTargetSchema, phosphorColumnSchema, vjEditorBoundsSchema } from '@tb/schema';
import { z } from 'zod';
import { deskRequestSchema, deskResultSchema } from '@tb/schema';
import { ma2RenameRequestSchema, ma2RenameResultSchema } from '@tb/schema';
import { linkDocumentStateSchema, linkSaveRequestSchema, linkUnsavedChangesDecisionSchema, linkWindowAlwaysOnTopSchema } from '@tb/schema';
import { linkShowActivitySchema, linkShowStateSchema, p1FollowRequestSchema, p1FollowStateSchema } from '@tb/schema';
import { lightingOffCheckSchema, lightingOffRequestSchema, lightingOffResultSchema } from '@tb/schema';
import { ma2LayoutReadRequestSchema, ma2LayoutSnapshotSchema, ma2NewCueRequestSchema, ma2NewCueResultSchema } from '@tb/schema';
import { ma2CueDeletePrepareSchema, ma2CueDeleteCommitSchema, ma2CueDeletePlanSchema, ma2CueDeleteResultSchema } from '@tb/schema';
import { nativeProgramOpenSchema, nativeProgramControlSchema, nativeProgramEventSchema, nativeProgramClosedSchema, nativeProgramDocumentSchema,
  nativeProgramDocumentAnswerSchema } from '@tb/schema';
import { ma2AuditionRequestSchema,ma2AuditionControlSchema,ma2AuditionStateSchema } from '@tb/schema';
import { musicAnalysisRequestSchema, musicAnalysisProgressSchema, musicAnalysisControlSchema, musicAnalysisResultSchema } from '@tb/schema';
import { automaticMusicRequestSchema, automaticMusicControlSchema, automaticMusicJobSchema, automaticMusicStatusSchema } from '@tb/schema';
import { musicMonitorRequestSchema, musicMonitorStatusSchema } from '@tb/schema';
import { projectArchiveRequestSchema, projectArchiveResultSchema, projectArchiveSettingsActionSchema, projectArchiveSettingsSchema, projectArchiveSettingsStatusSchema, recoveryCopyContentSchema, recoveryCopyDiscardSchema, recoveryCopyQuerySchema, recoveryCopyWriteSchema } from '@tb/schema';
import { linkProjectAssetFilesPayloadSchema, linkProjectAssetRelinkPayloadSchema, linkProjectAssetRelinkResultSchema } from '@tb/schema';
import { includesAiLighting, MA2_READ_CANCELLED, toUserErrorMessage } from '@tb/core/link';
import { ma2PlaybackPrepareSchema, ma2ReadProgressSchema, linkP1ProjectImportProgressSchema } from '@tb/schema';
import { pixelCurrentOutputSchema, pixelWallEndedSchema, pixelMaterialSchema, pixelVideoSchema, pixelVideoReadSchema, pixelVideoImportSchema, pixelRelayStatusSchema, pixelRouteSchema, nativePlaybackDevicesSchema, nativePlayerPrepareSchema, nativePlayerControlSchema, nativePlayerStatusSchema, nativeMidiCheckSchema } from '@tb/schema';
import { midiPortEventSchema, midiPortHandleSchema, midiPortListRequestSchema, midiPortListSchema, midiPortOpenSchema, midiPortSendSchema } from '@tb/schema';
import { nativeObsPrepareSchema, nativeObsPreloadSchema, nativeObsStopSchema, nativeObsStatusSchema, obsMediaPreparationSchema } from '@tb/schema';
import type { LinkDesktopApi, LinkDesktopBridgeApi, LinkFileBridge, LinkObsSnapshot, LinkProcessSnapshot, LinkUpdateStatus } from '@tb/core/link';

/** Translate IPC wrappers once, before errors reach any user-facing view. */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try { return await ipcRenderer.invoke(channel, ...args) as T; }
  catch (cause) {
    const error = new Error(toUserErrorMessage(cause));
    error.name = '';
    throw error;
  }
}

async function readMa2<T>(channel: string, payload: { progressId?: string | undefined }, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<T> {
  if (!onProgress || !payload.progressId) return invoke(channel, payload);
  const listener = (_event: Electron.IpcRendererEvent, value: unknown): void => {
    const progress = ma2ReadProgressSchema.safeParse(value);
    if (progress.success && progress.data.id === payload.progressId) onProgress(progress.data);
  };
  ipcRenderer.on('link:ma2-read-progress', listener);
  try { return await invoke(channel, payload); }
  finally { ipcRenderer.removeListener('link:ma2-read-progress', listener); }
}

type WorkbenchAiApi = Pick<LinkDesktopBridgeApi,
  'pickStageShow' | 'readMa3dStageFrame' | 'readSongLightStage' | 'createSongLights' | 'previewRigEffect' | 'openStageShow' | 'openPerastageScene' | 'saveStagePlan' | 'readStageMaterial' | 'getLightingModelStatus' | 'prepareLightingModel' | 'planStageLighting' | 'acceptStageCalibration' | 'identifyStageRow' | 'setMusicCueTempo'>;

const workbenchAiApi = (): WorkbenchAiApi => ({
  pickStageShow: async () => z.string().min(1).nullable().parse(await invoke('link:ma2-stage-pick')),
  readMa3dStageFrame: async first => z.string().startsWith('data:image/jpeg;base64,').parse(await invoke('link:ma3d-preview-frame', z.boolean().parse(first))),
  readSongLightStage: async source => songStageSnapshotSchema.parse(await invoke('link:ma2-song-light-stage', songStageSourceSchema.parse(source))),
  createSongLights: async song => songLightMaterialSchema.parse(await invoke('link:ma2-create-song-lights', lightingSongSourceSchema.parse(song))),
  previewRigEffect: async input => stageIdentifyReceiptSchema.parse(await invoke('link:ma2-stage-rig-preview', rigEffectRequestSchema.parse(input))),
  openStageShow: async source => stageSessionSchema.parse(await invoke('link:ma2-stage-open', source)),
  openPerastageScene: async token => z.string().min(1).parse(await invoke('link:ma2-stage-perastage', z.string().uuid().parse(token))),
  saveStagePlan: async payload => stageSaveResultSchema.parse(await invoke('link:ma2-stage-save', stageSaveSchema.parse(payload))),
  readStageMaterial: async token => stageMaterialPlaybackSchema.parse(await invoke('link:ma2-stage-material',z.string().uuid().parse(token))),
  getLightingModelStatus: async () => lightingModelStatusSchema.parse(await invoke('link:lighting-model-status')),
  prepareLightingModel: async () => lightingModelStatusSchema.parse(await invoke('link:lighting-model-prepare')),
  planStageLighting: async payload => lightingDecisionSchema.parse(await invoke('link:ma2-stage-plan-lighting',lightingBriefSchema.parse(payload))),
  acceptStageCalibration: async payload => stageSessionSchema.parse(await invoke('link:ma2-stage-calibrated',stageCalibrationSchema.parse(payload))),
  identifyStageRow: async payload => stageIdentifyReceiptSchema.parse(await invoke('link:ma2-stage-identify', stageIdentifySchema.parse(payload))),
  setMusicCueTempo: async input => { await invoke('link:ma2-stage-rig-tempo', musicTempoSchema.parse(input)); },
});

// This sandboxed preload runs in Chromium; main-process type checking deliberately excludes the DOM library.
type PreviewPort = {
  onmessage: ((event: { data: unknown }) => void | Promise<void>) | null;
  addEventListener(event: 'close', listener: () => void): void;
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
  close(): void;
};
declare const MessageChannel: { new(): { port1: PreviewPort; port2: PreviewPort } };
declare const window: {
  location: { protocol: string; origin: string };
  postMessage(message: unknown, target: string, ports: PreviewPort[]): void;
  addEventListener(event: 'pagehide', listener: () => void): void;
};

/** The port can only pull preview pixels. Every pull still uses the authorized main IPC. */
function obsFramePortSource(read: LinkDesktopApi['getObsLiveFrame']) {
  let active: PreviewPort | null = null;
  const close = (): void => { active?.close(); active = null; };
  const open = (requestId: string): void => {
    close();
    const { port1, port2 } = new MessageChannel();
    active = port1;
    let reading = false;
    port1.onmessage = async event => {
      if (reading || active !== port1) return;
      reading = true;
      try {
        const edge: unknown = event.data;
        if (edge !== undefined && typeof edge !== 'number') throw new Error('OBS 预览画面尺寸无效');
        const frame = await read(edge);
        if (active !== port1) return;
        const buffer = frame.rgba.buffer;
        if (!(buffer instanceof ArrayBuffer)) throw new Error('OBS 预览画面数据不完整');
        port1.postMessage(frame, [buffer]);
      } catch (error) {
        if (active === port1) port1.postMessage({ error: error instanceof Error ? error.message : String(error) });
      } finally { reading = false; }
    };
    port1.addEventListener('close', () => { if (active === port1) close(); });
    // Packaged file pages require '*' for postMessage to the same window.
    const target = window.location.protocol === 'file:' ? '*' : window.location.origin;
    window.postMessage({ kind: 'obs-preview-port', requestId }, target, [port2]);
  };
  return { open, close };
}

const getObsLiveFrame: LinkDesktopApi['getObsLiveFrame'] = maxEdge => invoke('link:obs-live-frame', maxEdge);
const previewFrames = obsFramePortSource(getObsLiveFrame);
window.addEventListener('pagehide', previewFrames.close);

const tbLink: Omit<LinkDesktopBridgeApi, keyof WorkbenchAiApi> = {
  openNativeProgram: request => invoke('link:native-program-open', nativeProgramOpenSchema.parse(request)),
  controlNativeProgram: request => invoke('link:native-program-control', nativeProgramControlSchema.parse(request)),
  documentNativeProgram: async request => nativeProgramDocumentAnswerSchema.parse(await invoke('link:native-program-document', nativeProgramDocumentSchema.parse(request))),
  onNativeProgramEvent: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(nativeProgramEventSchema.parse(value));
    ipcRenderer.on('link:native-program-event', receive);
    return () => ipcRenderer.removeListener('link:native-program-event', receive);
  },
  onNativeProgramClosed: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(nativeProgramClosedSchema.parse(value));
    ipcRenderer.on('link:native-program-closed', receive);
    return () => ipcRenderer.removeListener('link:native-program-closed', receive);
  },
  projectArchives: async request => projectArchiveResultSchema.parse(await invoke('link:project-archives', projectArchiveRequestSchema.parse(request))),
  readProjectArchiveSettings: async () => projectArchiveSettingsSchema.parse(await invoke('link:read-project-archive-settings')),
  projectArchiveSettings: async request => projectArchiveSettingsStatusSchema.parse(await invoke('link:project-archive-settings', projectArchiveSettingsActionSchema.parse(request))),
  preloadNativeObs: request => invoke('link:native-obs-preload', nativeObsPreloadSchema.parse(request)),
  cancelNativeObsPreload: request => invoke('link:native-obs-preload-cancel', nativeObsStopSchema.parse(request)),
  prepareNativeObs: async request => nativeObsStatusSchema.parse(await invoke('link:native-obs-prepare', nativeObsPrepareSchema.parse(request))),
  editorPreviewPicture: request => invoke('link:editor-preview-picture', request),
  stopNativeObs: request => invoke('link:native-obs-stop', nativeObsStopSchema.parse(request)),
  getNativeObsStatus: async () => nativeObsStatusSchema.nullable().parse(await invoke('link:native-obs-status')),
  onNativeObsStatus: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(nativeObsStatusSchema.parse(value));
    ipcRenderer.on('link:native-obs-status', receive);
    return () => ipcRenderer.removeListener('link:native-obs-status', receive);
  },
  onObsMediaPreparation: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(obsMediaPreparationSchema.parse(value));
    ipcRenderer.on('link:obs-media-preparation', receive);
    return () => ipcRenderer.removeListener('link:obs-media-preparation', receive);
  },
  getNativePlaybackDevices: async (scope = 'all', recheck = false) => nativePlaybackDevicesSchema.parse(await invoke('link:native-player-devices', { version: 1, scope, recheck })),
  readDeskStage: async input => deskStageSnapshotSchema.parse(await invoke('link:desk-stage', input)),
  controlDesk: async input => deskStatusSchema.parse(await invoke('link:desk-control', input)),
  discoverDesk: async input => deskNodesSchema.parse(await invoke('link:desk-nodes', input)),
  listenDesk: async input => deskNotesSchema.parse(await invoke('link:desk-listen', input)),
  planDesk: async input => deskPlanSchema.parse(await invoke('link:desk-plan', input)),
  startPixelRelay: async () => pixelRelayStatusSchema.parse(await invoke('link:pixel-relay-start')),
  stopPixelRelay: async () => pixelRelayStatusSchema.parse(await invoke('link:pixel-relay-stop')),
  readPixelRelay: async () => pixelRelayStatusSchema.parse(await invoke('link:pixel-relay-status')),
  listPixelFonts: async () => z.array(z.string().min(1).max(128)).parse(await invoke('link:pixel-fonts')),
  cancelPixelVideoImport: async () => { await invoke('link:pixel-video-cancel'); },
  importPixelVideo: async request => pixelVideoSchema.parse(await invoke('link:pixel-video-import', pixelVideoImportSchema.parse(request))),
  keepPixelVideo: async video => { await invoke('link:pixel-video-keep', pixelVideoSchema.parse(video)); },
  readPixelVideo: async (video, frame) => z.instanceof(Uint8Array).parse(await invoke('link:pixel-video-frame', pixelVideoReadSchema.parse({ video, frame }))),
  collectPixelVideoMaterial: async path => pixelMaterialSchema.parse(await invoke('link:pixel-video-collect', path)),
  exportPixelVideoMaterial: async material => z.boolean().parse(await invoke('link:pixel-video-export', material)),
  checkPixelOutput: async () => pixelRouteSchema.parse(await invoke('link:pixel-output-check')),
  readPixelOutput: async slice => pixelCurrentOutputSchema.parse(await invoke('link:pixel-current-output', slice)),
  controlPixelWall: request => invoke('link:pixel-wall-control', request),
  onPixelWallEnded: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(pixelWallEndedSchema.parse(value));
    ipcRenderer.on('link:pixel-wall-ended', receive);
    return () => ipcRenderer.removeListener('link:pixel-wall-ended', receive);
  },
  checkNativeMidiOutput: request => invoke('link:native-midi-check', nativeMidiCheckSchema.parse(request)),
  prepareNativePlayback: async request => nativePlayerStatusSchema.parse(await invoke('link:native-player-prepare', nativePlayerPrepareSchema.parse(request))),
  controlNativePlayback: async request => nativePlayerStatusSchema.parse(await invoke('link:native-player-control', nativePlayerControlSchema.parse(request))),
  getNativePlaybackStatus: async () => nativePlayerStatusSchema.nullable().parse(await invoke('link:native-player-status')),
  onNativePlaybackStatus: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(nativePlayerStatusSchema.parse(value));
    ipcRenderer.on('link:native-player-status', receive);
    return () => ipcRenderer.removeListener('link:native-player-status', receive);
  },
  recheckMidi: () => invoke('link:midi-recheck'),
  listMidiPorts: async request => midiPortListSchema.parse(await invoke('link:midi-ports', midiPortListRequestSchema.parse(request))),
  openMidiPort: async request => midiPortHandleSchema.parse(await invoke('link:midi-open', midiPortOpenSchema.parse(request))),
  sendMidi: request => invoke('link:midi-send', midiPortSendSchema.parse(request)),
  closeMidiPort: request => invoke('link:midi-close', midiPortHandleSchema.parse(request)),
  onMidiEvent: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(midiPortEventSchema.parse(value));
    ipcRenderer.on('link:midi-event', receive);
    return () => ipcRenderer.removeListener('link:midi-event', receive);
  },
  getLicenseStatus: () => invoke('link:license-status'),
  exportLicenseRequest: () => invoke('link:license-export-request'),
  importLicense: () => invoke('link:license-import'),
  activateLicenseCode: (code) => invoke('link:license-activate-code', code),
  refreshOnlineLicense: () => invoke('link:license-refresh-online'),
  getPurchaseCatalog: () => invoke('link:purchase-catalog'),
  listPurchases: () => invoke('link:purchase-list'),
  createPurchase: (request) => invoke('link:purchase-create', request),
  refreshPurchase: (localId) => invoke('link:purchase-refresh', localId),
  openPurchasePayment: (localId) => invoke('link:purchase-open-payment', localId),
  copyPurchaseCode: (localId, licenseId) => invoke('link:purchase-copy-code', localId, licenseId),
  requireOutputLicense: () => invoke('link:license-require-output'),
  exportMa2Plugin: target => invoke('link:ma2-export-plugin', target),
  getMa2DataDirectory: async () => z.string().min(1).nullable().parse(await invoke('link:ma2-data-directory')),
  pickMa2DataDirectory: async () => z.string().min(1).nullable().parse(await invoke('link:pick-ma2-data-directory')),
  detectMa2DataDirectory: async () => z.string().min(1).parse(await invoke('link:detect-ma2-data-directory')),
  exportObsPreviewScript: () => invoke('link:obs-preview-script'),
  getObsPreviewStatus: () => invoke('link:obs-preview-status'),
  discoverMa2: () => invoke('link:ma2-discover'),
  getMa2NetworkSetup: () => invoke('link:ma2-network-setup-state'),
  planMa2NetworkSetup: request => invoke('link:ma2-network-setup-plan', request),
  applyMa2NetworkSetup: id => invoke('link:ma2-network-setup-apply', id),
  restoreMa2NetworkSetup: id => invoke('link:ma2-network-setup-restore', id),
  cancelMa2Discovery: () => invoke('link:ma2-discovery-cancel'),
  startMa2Reading: target => invoke('link:ma2-start-reading', target),
  checkMa2Capabilities: () => invoke('link:ma2-capabilities'),
  playMa2Cue: (payload) => invoke('link:ma2-play-cue', payload),
  cancelMa2Playback: (sessionId) => invoke('link:ma2-play-cancel', sessionId),
  oweLightingOff: async request => lightingOffResultSchema.parse(await invoke('link:lighting-off', lightingOffRequestSchema.parse(request))),
  playMa2Audition: request=>invoke('link:ma2-audition-play',ma2AuditionRequestSchema.parse(request)),
  controlMa2Audition: async request=>ma2AuditionStateSchema.parse(await invoke('link:ma2-audition-control',ma2AuditionControlSchema.parse(request))),
  onMa2AuditionState: listener=>{const receive=(_event:Electron.IpcRendererEvent,input:unknown):void=>listener(ma2AuditionStateSchema.parse(input));ipcRenderer.on('link:ma2-audition-state',receive);return()=>ipcRenderer.removeListener('link:ma2-audition-state',receive);},
  getMa2NetworkStatus: () => invoke('link:ma2-network-status'),
  setObsProgramSourceEnabled: (sourceName, enabled) => invoke('link:obs-program-source-enabled', { sourceName, enabled }),
  ...(includesAiLighting ? workbenchAiApi() : {}),
  readLiveRig: async () => liveRigSchema.parse(await invoke('link:ma2-stage-live-rig')),
  readSelectedLightLibrary: async () => effectLibrarySchema.parse(await invoke('link:ma2-selected-light-library')),
  createPresetMaterial: async input => presetMaterialReceiptSchema.parse(await invoke('link:ma2-preset-material', presetMaterialRequestSchema.parse(input))),
  prepareSelectedLights: async () => { await invoke('link:ma2-selected-light-prepare'); },
  selectedLightCoverage: async requirements => effectCoverageSchema.parse(await invoke('link:ma2-selected-light-coverage', effectRequirementsSchema.parse(requirements))),
  previewSelectedLights: async input => selectedLightPreviewSchema.parse(await invoke('link:ma2-selected-light-preview',selectedLightRequestSchema.parse(input))),
  saveSelectedLightCue: async request => selectedCueReceiptSchema.parse(await invoke('link:ma2-selected-light-save', selectedCueSaveSchema.parse(request))),
  readStageIdentification: async id => stageIdentifyStateSchema.parse(await invoke('link:ma2-stage-identify-read', id)),
  stopStageIdentification: async id => stageStopResultSchema.parse(await invoke('link:ma2-stage-stop', id)),
  stopSelectedLightEffect: async id => stageStopResultSchema.parse(await invoke('link:ma2-stage-stop', { stopEffect: z.string().uuid().parse(id) })),
  getMa2CurrentShow: async () => {
    const show = await invoke<unknown>('link:ma2-current-show');
    if (typeof show !== 'string' || !show) throw new Error('控台返回的当前 Show 信息无法识别');
    return show;
  },
  saveMa2Network: (payload) => invoke('link:ma2-network-save', payload),
  connectMa2Network: request => invoke('link:ma2-network-connect', request),
  disconnectMa2Network: () => invoke('link:ma2-network-disconnect'),
  exchangeMa2: (payload) => invoke('link:ma2-exchange', payload),
  previewMa2: async payload => {
    const preview = await invoke<import('@tb/schema').Ma2TimecodePreview | null>('link:ma2-preview', payload);
    if (preview === null) throw new Error(MA2_READ_CANCELLED);
    return preview;
  },
  prepareMa2Playback: async (request, onProgress) => z.boolean().parse(await readMa2('link:ma2-prepare-playback', ma2PlaybackPrepareSchema.parse(request), onProgress)),
  readMa2Catalog: (payload, onProgress) => readMa2('link:ma2-catalog', payload, onProgress),
  readMa2EffectLibrary: (payload, onProgress) => readMa2('link:ma2-effect-library', payload, onProgress),
  listMa2Layouts: async payload => ma2LayoutDirectorySchema.parse(await invoke('link:ma2-layouts', ma2LayoutDirectoryRequestSchema.parse(payload))),
  listMa2ExecutorPages: async payload => ma2ExecutorPageDirectorySchema.parse(await invoke('link:ma2-executor-pages', ma2ExecutorPageDirectoryRequestSchema.parse(payload))),
  readMa2ExecutorPage: async payload => ma2ExecutorPageSchema.parse(await invoke('link:ma2-executor-page', ma2ExecutorPageRequestSchema.parse(payload))),
  updateMa2Executor: async payload => ma2ExecutorUpdateResultSchema.parse(await invoke('link:ma2-executor-update', ma2ExecutorUpdateRequestSchema.parse(payload))),
  readMa2ExecutorChannel: async payload => ma2ExecutorChannelSchema.parse(await invoke('link:ma2-executor-channel', ma2LayoutDirectoryRequestSchema.parse(payload))),
  chooseMa2ExecutorChannel: async payload => { await invoke('link:ma2-executor-channel-choice', ma2ExecutorChannelChoiceRequestSchema.parse(payload)); },
  inputMa2Executor: async payload => { await invoke('link:ma2-executor-input', ma2ExecutorInputSchema.parse(payload)); },
  releaseMa2Executors: () => invoke('link:ma2-executor-release'),
  connectMa2Live: async payload => ma2LiveSnapshotSchema.parse(await invoke('link:ma2-live-connect', ma2LiveConnectSchema.parse(payload))),
  readMa2Live: async payload => ma2LiveSnapshotSchema.parse(await invoke('link:ma2-live-read', ma2LiveRequestSchema.parse(payload))),
  inputMa2Live: async payload => { await invoke('link:ma2-live-input', ma2LiveInputSchema.parse(payload)); },
  releaseMa2Live: async () => { await invoke('link:ma2-live-release'); },
  readMa2ButtonLive: async payload => ma2ButtonLiveSchema.parse(await invoke('link:ma2-button-live', ma2ButtonLiveRequestSchema.parse(payload))),
  readMa2WebRemoteState: async payload => ma2WebRemoteStateSchema.parse(await invoke('link:ma2-web-remote-state', ma2LayoutDirectoryRequestSchema.parse(payload))),
  observeMa2Executor: async payload => ma2ExecutorObservationSchema.parse(await invoke('link:ma2-observe-executor', ma2ExecutorObserveRequestSchema.parse(payload))),
  readMa2CurrentCue: async payload => ma2CurrentCueSchema.parse(await invoke('link:ma2-current-cue', ma2CurrentCueRequestSchema.parse(payload))),
  releaseMa2Observer: async () => { await invoke('link:ma2-observer-release'); },
  updateMa2Layout: async payload => ma2LayoutSnapshotSchema.parse(await invoke('link:ma2-layout-update', ma2LayoutUpdateRequestSchema.parse(payload))),
  readMa2Layout: async payload => ma2LayoutSnapshotSchema.parse(await invoke('link:ma2-layout', ma2LayoutReadRequestSchema.parse(payload))),
  prepareMa2CueDeletion: async (payload, progress) => ma2CueDeletePlanSchema.parse(await readMa2('link:ma2-cue-delete-prepare', ma2CueDeletePrepareSchema.parse(payload), progress)),
  commitMa2CueDeletion: async (payload, progress) => ma2CueDeleteResultSchema.parse(await readMa2('link:ma2-cue-delete-commit', ma2CueDeleteCommitSchema.parse(payload), progress)),
  syncMa2Song: async (payload, onProgress) => ma2SongSyncResultSchema.parse(await readMa2('link:ma2-song-sync', ma2SongSyncRequestSchema.parse(payload), onProgress)),
  checkMa2Song: async payload => z.boolean().parse(await invoke('link:ma2-song-check', ma2SongCheckRequestSchema.parse(payload))),
  ma2TimecodeRanges: async source => ma2TimecodeRangesSchema.parse(await invoke('link:ma2-timecode-ranges', ma2RangeSourceSchema.parse(source))),
  createMa2Cue: async payload => ma2NewCueResultSchema.parse(await invoke('link:ma2-new-cue', ma2NewCueRequestSchema.parse(payload))),
  cancelMa2Read: (id) => invoke('link:ma2-read-cancel', id),
  deleteMa2Timeline: async payload => ma2TimelineDeleteResultSchema.parse(await invoke('link:ma2-timeline-delete', ma2TimelineDeleteRequestSchema.parse(payload))),
  editMa2Timeline: async payload => ma2TimelineEditResultSchema.parse(await invoke('link:ma2-timeline-edit', ma2TimelineEditRequestSchema.parse(payload))),
  createMa2: (payload) => invoke('link:ma2-create', payload),
  readMa2Executor: (payload) => invoke('link:ma2-executor', payload),
  assignMa2PoolSequence: payload => invoke('link:ma2-pool-route', payload),
  readMa2CueValues: payload => invoke('link:ma2-cue-values', payload),
  writeMa2CueValues: payload => invoke('link:ma2-write-cue-values', payload),
  readMa2CueAttributeNames: payload => invoke('link:ma2-cue-attribute-names', payload),
  addMa2FirstTrackCues: payload => invoke('link:ma2-first-track-cues', payload),
  compareMa2: (payload) => invoke('link:ma2-compare', payload),
  applyMa2: (payload) => invoke('link:ma2-apply', payload),
  renameMa2Object: async payload => ma2RenameResultSchema.parse(await invoke('link:ma2-rename', ma2RenameRequestSchema.parse(payload))),
  getAppInfo: () => invoke('link:app-info'),
  getUpdateStatus: () => invoke('link:update-status'),
  checkForUpdates: () => invoke('link:update-check'),
  downloadUpdate: () => invoke('link:update-download'),
  installUpdate: () => invoke('link:update-install'),
  setDocumentState: (state) => invoke('link:set-document-state', linkDocumentStateSchema.parse(state)),
  resolveUnsavedChanges: async (reason) => linkUnsavedChangesDecisionSchema.parse(await invoke('link:resolve-unsaved-changes', reason)),
  onSaveRequest: (handler) => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const { id } = linkSaveRequestSchema.parse(value);
      void handler().catch((error: unknown) => ({ status: 'failed' as const, message: `工程保存失败：${toUserErrorMessage(error)}` }))
        .then(result => invoke('link:save-response', { version: 1, id, result }))
        .catch((error: unknown) => console.error('保存结果未能送回主进程', error));
    };
    ipcRenderer.on('link:save-request', receive);
    return () => { ipcRenderer.removeListener('link:save-request', receive); };
  },
  setRuntimeActive: (active) => invoke('link:set-runtime-active', active),
  getShowState: async () => linkShowStateSchema.parse(await invoke('link:show-state-get')),
  onShowState: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(linkShowStateSchema.parse(value));
    ipcRenderer.on('link:show-state', receive);
    return () => ipcRenderer.removeListener('link:show-state', receive);
  },
  p1Follow: async request => p1FollowStateSchema.parse(await invoke('link:p1-follow', p1FollowRequestSchema.parse(request))),
  getP1FollowState: async () => p1FollowStateSchema.parse(await invoke('link:p1-follow-state-get')),
  onP1FollowState: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(p1FollowStateSchema.parse(value));
    ipcRenderer.on('link:p1-follow-state', receive);
    return () => ipcRenderer.removeListener('link:p1-follow-state', receive);
  },
  getLightingOffCheck: async () => lightingOffCheckSchema.parse(await invoke('link:lighting-off-check-get')),
  onLightingOffCheck: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(lightingOffCheckSchema.parse(value));
    ipcRenderer.on('link:lighting-off-check', receive);
    return () => ipcRenderer.removeListener('link:lighting-off-check', receive);
  },
  reportShowActivity: activity => invoke('link:show-activity', linkShowActivitySchema.parse(activity)),
  controlWindow: (action) => invoke('link:window-control', action),
  setWindowAlwaysOnTop: (enabled) => invoke('link:window-always-on-top', linkWindowAlwaysOnTopSchema.parse(enabled)),
  detectLocalIntegrations: () => invoke('link:detect-local-integrations'),
  loopMidi: (action) => invoke('link:loop-midi', action),
  pickExecutable: () => invoke('link:pick-executable'),
  pickWorkingDirectory: async () => z.string().min(1).nullable().parse(await invoke('link:pick-working-directory')),
  createProject: (name) => invoke('link:create-project', name),
  openLightingFile: () => invoke('link:open-lighting-file'),
  saveLightingFile: (document, path, saveAs) => invoke('link:save-lighting-file', document, path, saveAs),
  pickProjectDocument: mode => invoke('link:pick-open-project', mode),
  openProjectDocument: (path) => invoke('link:open-project', path),
  lastProjectPath: async () => z.string().min(1).nullable().parse(await invoke('link:last-project')),
  saveProjectDocument: (path, content, options) => invoke('link:save-project', path, content, options ?? {}),
  exportProjectPackage: async (path, content) => z.string().min(1).nullable().parse(await invoke('link:export-project-package', path, content)),
  confirmProjectLocation: async (purpose) => z.boolean().parse(await invoke('link:confirm-project-location', purpose)),
  confirmRevertToSaved: async (payload) => z.boolean().parse(await invoke('link:confirm-revert-to-saved', payload)),
  projectDocumentWorkerState: async () => z.object({ stalled: z.string().nullable() }).strict().parse(await invoke('link:project-document-worker')),
  restartProjectDocumentWorker: async (reason) => z.boolean().parse(await invoke('link:restart-project-document-worker', reason)),
  writeRecoveryCopy: (payload) => invoke('link:write-recovery-copy', recoveryCopyWriteSchema.parse(payload)),
  resolveRecoveryCopyDocument: async (payload) => recoveryCopyContentSchema.nullable().parse(await invoke('link:resolve-recovery-copy', recoveryCopyQuerySchema.parse(payload))),
  discardRecoveryCopy: async (payload) => z.boolean().parse(await invoke('link:discard-recovery-copy', recoveryCopyDiscardSchema.parse(payload))),
  importReferenceAudio: (payload) => invoke('link:import-reference-audio', payload),
  resolveReferenceAudioUrl: (payload) => invoke('link:resolve-reference-audio-url', payload),
  importMediaAsset: (payload) => invoke('link:import-media-asset', payload),
  resolveMediaAssetUrl: (payload) => invoke('link:resolve-media-asset-url', payload),
  ensureMediaPreviewUrl: (payload) => invoke('link:ensure-media-preview-url', payload),
  ensureMediaThumbnailUrl: (payload) => invoke('link:ensure-media-thumbnail-url', payload),
  ensureMediaAudioUrl: (payload) => invoke('link:ensure-media-audio-url', payload),
  loadWaveformCache: (payload) => invoke('link:load-waveform-cache', payload),
  generateWaveform: (payload) => invoke('link:generate-waveform', payload),
  analyzeAudioBeats: (payload) => invoke('link:analyze-audio-beats', payload),
  analyzeMusic: async (input, onProgress) => {
    const payload = musicAnalysisRequestSchema.parse(input);
    const listener = (_event: Electron.IpcRendererEvent, value: unknown): void => { const progress = musicAnalysisProgressSchema.parse(value); if (progress.taskId === payload.taskId) onProgress?.(progress); };
    ipcRenderer.on('link:music-analysis-progress', listener);
    try { return musicAnalysisResultSchema.parse(await invoke('link:analyze-music', payload)); }
    finally { ipcRenderer.removeListener('link:music-analysis-progress', listener); }
  },
  cancelMusicAnalysis: payload => invoke('link:cancel-music-analysis', musicAnalysisControlSchema.parse(payload)),
  getAutomaticMusicStatus: async () => automaticMusicStatusSchema.parse(await invoke('link:automatic-music-status')),
  startAutomaticMusicAnalysis: async payload => automaticMusicJobSchema.parse(await invoke('link:automatic-music-start', automaticMusicRequestSchema.parse(payload))),
  controlAutomaticMusicAnalysis: payload => invoke('link:automatic-music-control', automaticMusicControlSchema.parse(payload)),
  onAutomaticMusicJob: listener => { const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(automaticMusicJobSchema.parse(value)); ipcRenderer.on('link:automatic-music-job', receive); return () => { ipcRenderer.removeListener('link:automatic-music-job', receive); }; },
  startMusicMonitor: async payload => musicMonitorStatusSchema.parse(await invoke('link:start-music-monitor', musicMonitorRequestSchema.parse(payload))),
  onMusicMonitorStatus: listener => { const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(musicMonitorStatusSchema.parse(value)); ipcRenderer.on('link:music-monitor-status', receive); return () => { ipcRenderer.removeListener('link:music-monitor-status', receive); }; },
  stopMusicMonitor: () => invoke('link:stop-music-monitor'),
  renderAudioSegments: (payload) => invoke('link:render-audio-segments', payload),
  saveWaveformCache: (payload) => invoke('link:save-waveform-cache', payload),
  inspectProjectAssets: (path, project) => invoke('link:inspect-project-assets', path, project),
  inspectMediaAssets: (payload) => invoke('link:inspect-media-assets', payload),
  findMissingAssetFiles: (payload) => invoke('link:find-missing-asset-files', linkProjectAssetFilesPayloadSchema.parse(payload)),
  pickAssetSourceDirectory: (projectPath) => invoke('link:pick-asset-source-directory', projectPath),
  relinkAssetFiles: async (payload) => linkProjectAssetRelinkResultSchema.parse(await invoke('link:relink-asset-files', linkProjectAssetRelinkPayloadSchema.parse(payload))),
  detectCurrentP1Project: () => invoke('link:p1-detect-current-project'),
  pickP1Project: () => invoke('link:p1-pick-project'),
  importP1Project: async (payload, onProgress) => {
    if (!onProgress || !payload.progressId) return invoke('link:p1-import-project', payload);
    const listener = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const progress = linkP1ProjectImportProgressSchema.safeParse(value);
      if (progress.success && progress.data.id === payload.progressId) onProgress(progress.data);
    };
    ipcRenderer.on('link:p1-import-progress', listener);
    try { return await invoke('link:p1-import-project', payload); }
    finally { ipcRenderer.removeListener('link:p1-import-progress', listener); }
  },
  cancelP1Import: (id) => invoke('link:p1-import-cancel', id),
  previewP1ProjectExport: (payload) => invoke('link:p1-preview-export', payload),
  exportP1Project: (payload) => invoke('link:p1-export-project', payload),
  loadIntegrationProfile: () => invoke('link:load-profile'),
  saveIntegrationProfile: (payload) => invoke('link:save-profile', payload),
  getSecurityAvailability: () => invoke('link:security-availability'),
  getSecurityPreflight: () => invoke('link:security-preflight'),
  connectObs: () => invoke('link:obs-connect'),
  connectLocalObs: () => invoke('link:obs-connect-local'),
  disconnectObs: () => invoke('link:obs-disconnect'),
  getObsSnapshot: () => invoke('link:obs-snapshot'),
  createObsSource: (payload) => invoke('link:obs-source-create', payload),
  readObsSourceOptions: (name) => invoke('link:obs-source-options', name),
  applyObsSource: (payload) => invoke('link:obs-source-apply', payload),
  cancelObsSource: (name) => invoke('link:obs-source-cancel', name),
  readObsInventory: () => invoke('link:obs-inventory'),
  readObsProjectorDisplays: async () => obsProjectorDisplaysSchema.parse(await invoke('link:obs-projector-displays')),
  openObsProjector: selection => invoke('link:obs-projector-open', obsProjectorSelectionSchema.parse(selection)),
  setVjBlackout: async enabled => vjDeckStateSchema.parse(await invoke('link:vj-blackout', z.boolean().parse(enabled))),
  resumeVjFollow: async () => vjDeckStateSchema.parse(await invoke('link:vj-resume')),
  readVjEngine: async () => vjDeckStateSchema.parse(await invoke('link:vj-state')),
  positionQlc: bounds => invoke('link:qlc-position', vjEditorBoundsSchema.nullable().parse(bounds)),
  chooseQlc: async () => z.boolean().parse(await invoke('link:qlc-choose')),
  installQlc: () => invoke('link:qlc-install'),
  onQlcClosed: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, message: unknown) => listener(z.string().parse(message));
    ipcRenderer.on('link:qlc-closed', wrapped);
    return () => ipcRenderer.removeListener('link:qlc-closed', wrapped);
  },
  positionMadrix: bounds => invoke('link:madrix-position', vjEditorBoundsSchema.nullable().parse(bounds)),
  chooseMadrix: async () => z.boolean().parse(await invoke('link:madrix-choose')),
  downloadMadrix: () => invoke('link:madrix-download'),
  onMadrixClosed: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, message: unknown) => listener(z.string().parse(message));
    ipcRenderer.on('link:madrix-closed', wrapped);
    return () => ipcRenderer.removeListener('link:madrix-closed', wrapped);
  },
  positionPhosphor: bounds => invoke('link:phosphor-position', vjEditorBoundsSchema.nullable().parse(bounds)),
  locateVj: data => invoke('link:vj-locate', vjLocateSchema.parse(data)),
  capturePhosphor: async key => phosphorSceneSchema.nullable().parse(await invoke('link:phosphor-capture', z.string().uuid().parse(key))),
  onPhosphorEdited: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, key: unknown) => listener(z.string().uuid().parse(key));
    ipcRenderer.on('link:phosphor-edited', wrapped);
    return () => ipcRenderer.removeListener('link:phosphor-edited', wrapped);
  },
  onPhosphorError: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, message: unknown) => listener(z.string().parse(message));
    ipcRenderer.on('link:phosphor-error', wrapped);
    return () => ipcRenderer.removeListener('link:phosphor-error', wrapped);
  },
  showPhosphorPanel: title => invoke('link:phosphor-panel', phosphorPanelSchema.parse(title)),
  choosePhosphor: async () => z.boolean().parse(await invoke('link:phosphor-choose')),
  phosphorScreens: async input => phosphorScreensSchema.parse(await invoke('link:phosphor-screens', phosphorScreenRequestSchema.parse(input))),
  placePhosphorMedia: async input => phosphorTargetSchema.required().parse(await invoke('link:phosphor-media', phosphorMediaSchema.parse(input))),
  readPhosphorColumns: async () => z.array(phosphorColumnSchema).parse(await invoke('link:phosphor-columns')),
  onPhosphorDrop: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, offer: unknown) => listener(phosphorDropOfferSchema.parse(offer));
    ipcRenderer.on('link:phosphor-drop', wrapped);
    return () => ipcRenderer.removeListener('link:phosphor-drop', wrapped);
  },
  acceptPhosphorDrop: async id => phosphorDropResultSchema.parse(await invoke('link:phosphor-drop-accept', z.string().uuid().parse(id))),
  triggerPhosphorColumn: (column, layer) => invoke('link:phosphor-trigger', phosphorTargetSchema.parse({ column, layer })),
  onPhosphorClosed: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, message: unknown) => listener(z.string().parse(message));
    ipcRenderer.on('link:phosphor-closed', wrapped);
    return () => ipcRenderer.removeListener('link:phosphor-closed', wrapped);
  },
  onVjEngineState: listener => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(vjDeckStateSchema.parse(payload));
    ipcRenderer.on('link:vj-engine-state', wrapped);
    return () => ipcRenderer.removeListener('link:vj-engine-state', wrapped);
  },
  readVjFrame: async target => z.string().startsWith('data:image/').nullable().parse(await invoke('link:vj-frame', vjFrameTargetSchema.parse(target))),
  launchVjClip: async payload => vjDeckStateSchema.parse(await invoke('link:vj-launch', vjLaunchSchema.parse(payload))),
  launchVjGroup: async (payload, editing) => vjDeckStateSchema.parse(await invoke('link:vj-group', vjGroupLaunchSchema.parse(payload), editing)),
  setVjMix: async payload => vjDeckStateSchema.parse(await invoke('link:vj-mix', vjMixSchema.parse(payload))),
  controlVjCanvas: async action => vjDeckStateSchema.parse(await invoke('link:vj-canvas-transport', action)),
  ejectVjDeck: async deck => vjDeckStateSchema.parse(await invoke('link:vj-eject', vjDeckSchema.parse(deck))),
  mapVjOutput: payload => invoke('link:vj-map-output', vjMapOutputSchema.parse(payload)),
  dragVjGeometry: async payload => vjGeometryDragResultSchema.parse(await invoke('link:vj-drag-geometry', vjGeometryDragSchema.parse(payload))),
  setVjTestPattern: payload => invoke('link:vj-test-pattern', vjTestPatternSchema.parse(payload)),
  prepareObsMediaScenes: (projectPath, project, preciseSeeking) => invoke('link:obs-media-scenes-prepare', projectPath, project, preciseSeeking),
  readObsOutputStatus: () => invoke('link:obs-output-status'),
  readObsLiveScene: () => invoke('link:obs-live-scene'),
  editObsLiveScene: (edit) => invoke('link:obs-live-edit', edit),
  onObsLiveChanged: (listener) => { const notify = (): void => listener(); ipcRenderer.on('link:obs-live-changed', notify); return () => { ipcRenderer.removeListener('link:obs-live-changed', notify); }; },
  getObsLiveFrame,
  openObsLiveFramePort: previewFrames.open,
  audioDesk: async request => deskResultSchema.parse(await invoke('link:audio-desk', deskRequestSchema.parse(request))),
  onAudioDesk: listener => {
    const notify = (_: Electron.IpcRendererEvent, data: unknown): void => listener(deskResultSchema.parse(data));
    ipcRenderer.on('link:audio-desk-event', notify);
    return () => { ipcRenderer.removeListener('link:audio-desk-event', notify); };
  },
  getWindowVisible: () => invoke('link:window-visible'),
  onWindowVisibilityChanged: (listener) => {
    const notify = (_event: Electron.IpcRendererEvent, visible: unknown): void => {
      if (typeof visible !== 'boolean') throw new Error('窗口可见状态无效');
      listener(visible);
    };
    ipcRenderer.on('link:window-visible', notify);
    return () => { ipcRenderer.removeListener('link:window-visible', notify); };
  },
  closeObsLivePreview: () => { previewFrames.close(); return invoke('link:obs-live-close'); },
  repairObsBridge: mode => invoke('link:obs-bridge-repair', mode),
  checkObsRelease: () => invoke('link:obs-release-check'),
  launchObsInstaller: version => invoke('link:obs-release-install', version),
  getObsSourceScreenshot: (payload) => invoke('link:obs-source-screenshot', payload),
  executeObsAction: (action, origin) => invoke('link:obs-execute', action, origin),
  executeManagedMediaEvent: (payload) => invoke('link:obs-execute-managed-media', payload),
  previewManagedLook: (payload) => invoke('link:obs-preview-managed-look', payload),
  seekManagedMedia: (payload) => invoke('link:obs-seek-managed-media', payload),
  startExternalApplication: (id) => invoke('link:process-start', id),
  refreshExternalApplication: (id) => invoke('link:process-refresh', id),
  stopExternalApplication: (id) => invoke('link:process-stop', id),
  getExternalSnapshots: () => invoke('link:process-snapshots'),
  recordLog: (entry) => invoke('link:log-record', entry),
  queryLogs: (filter) => invoke('link:log-query', filter),
  exportDiagnosticPackage: (context, range) => invoke('link:diagnostic-export', context, range),
  exportLogs: (range) => invoke('link:log-export', range),
  openLogsFolder: () => invoke('link:log-open-folder'),
  submitFeedback: (draft) => invoke('link:feedback-submit', draft),
  saveFeedback: (draft) => invoke('link:feedback-save', draft),
  onObsStatus: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: LinkObsSnapshot) => listener(snapshot);
    ipcRenderer.on('link:obs-status', wrapped);
    return () => ipcRenderer.removeListener('link:obs-status', wrapped);
  },
  onObsInventoryChanged: (listener) => {
    const wrapped = (): void => listener();
    ipcRenderer.on('link:obs-inventory-changed', wrapped);
    return () => ipcRenderer.removeListener('link:obs-inventory-changed', wrapped);
  },
  onProcessStatus: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: LinkProcessSnapshot) => listener(snapshot);
    ipcRenderer.on('link:process-status', wrapped);
    return () => ipcRenderer.removeListener('link:process-status', wrapped);
  },
  onMainProcessError: (listener) => {
    const notify = (_event: Electron.IpcRendererEvent, message: unknown): void => {
      if (typeof message !== 'string') throw new Error('主进程错误消息无效');
      listener(message);
    };
    ipcRenderer.on('link:main-process-error', notify);
    return () => { ipcRenderer.removeListener('link:main-process-error', notify); };
  },
  onUpdateStatus: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, status: LinkUpdateStatus) => listener(status);
    ipcRenderer.on('link:update-status', wrapped);
    return () => ipcRenderer.removeListener('link:update-status', wrapped);
  }
};

const tbFile: LinkFileBridge = {
  // A path exists only for a File the operator dropped or picked; the main process accepts it back.
  getPathForFile: (file) => {
    const path = webUtils.getPathForFile(file);
    if (path) ipcRenderer.send('link:file-chosen', path);
    return path;
  }
};

contextBridge.exposeInMainWorld('tbLink', tbLink);
contextBridge.exposeInMainWorld('tbFile', tbFile);

export type { LinkDesktopApi, LinkFileBridge };
