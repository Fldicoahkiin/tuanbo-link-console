import type { ObsLiveScene, ObsLiveEdit, AudioBeatAnalysis, AudioSegment, AudioTrack } from '@tb/schema';
import type { ObsProjectorDisplays, ObsProjectorSelection, ObsSourceDraft, ObsSourceKind, ObsSourceOption, ObsSourceSettings } from '@tb/schema';
import type { VjDeck, VjDeckState, VjFrameTarget, VjGeometryDrag, VjGroupLaunch, VjLaunch, VjMapOutput, VjMix, VjRegion, VjTestPattern } from '@tb/schema';
import type {
  IntegrationProfile,
  LocalMidiWiring,
  LinkAction,
  LinkMediaAsset,
  LinkMediaKind,
  LinkProject,
  LinkObsSnapshot,
  ObsReleaseStatus,
  P1MediaBinding,
  P1PlaylistBinding,
  ReferenceAudio,
  SceneItemTransform
} from '@tb/schema';

/** release: the official installer, the only packaged build; development: the unpackaged app. */
export type LinkReleaseChannel = 'release' | 'development';

export type LinkAppInfo = {
  /** Product name of this build. */
  name: string;
  version: string;
  channel: LinkReleaseChannel;
  /** Commit the build came from (`-dirty` when it had uncommitted changes); null for a development build without Git. */
  gitSha: string | null;
  appId: string;
  platform: string;
  architecture: string;
  electronVersion: string;
  nodeVersion: string;
  availableDiskBytes: number;
  /** File format accepted by this running desktop process. Older hosts omit it. */
  maxProjectSchemaVersion?: number;
};

/** Keep large project graphs out of Electron's synchronous contextBridge copy.
 * The renderer facade decodes/validates these documents in its worker. */
export type LinkDesktopBridgeApi = Omit<LinkDesktopApi, 'pickOpenProject' | 'openProject' | 'resolveRecoveryCopy'> & {
  /** Hand the page a dedicated MessagePort. Binary frames transfer without a contextBridge copy. */
  openObsLiveFramePort(requestId: string): void;
  pickProjectDocument(mode?: 'package'): Promise<{ version: 1; path: string; content: string; upgraded: boolean } | null>;
  openProjectDocument(path: string): Promise<{ version: 1; path: string; content: string; upgraded: boolean }>;
  /** `defaultPath` suggests a location when the save dialog opens (path null); `backupOriginal` keeps the
   * file as it was before the first save after an in-memory upgrade. */
  saveProjectDocument(path: string | null, content: string, options?: { defaultPath?: string; backupOriginal?: boolean }): Promise<string | null>;
  exportProjectPackage(path: string | null, content: string): Promise<string | null>;
  resolveRecoveryCopyDocument(payload: import('@tb/schema').RecoveryCopyQuery): Promise<{ version: 1; content: string } | null>;
};

export type LinkUpdatePhase =
  | 'disabled'
  | 'notConfigured'
  | 'idle'
  | 'checking'
  | 'upToDate'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export type LinkUpdateStatus = {
  phase: LinkUpdatePhase;
  currentVersion: string;
  availableVersion: string | null;
  releaseDate: string | null;
  progressPercent: number | null;
  transferredBytes: number | null;
  totalBytes: number | null;
  feedConfigured: boolean;
  /** Why the available version cannot be downloaded or installed on this machine (license or upgrade term), or null. */
  installBlockedReason: string | null;
  message: string;
};

export type LinkProjectFile = {
  path: string;
  project: LinkProject;
  /** The project differs from the file (format upgrade or merged read checkpoints); the file is unchanged. */
  upgraded: boolean;
};

export type LinkProjectAssetInspection = {
  referenceAudio: Record<string, { audioAvailable: boolean; waveformAvailable: boolean }>;
  media: Record<string, { fileAvailable: boolean }>;
};

export type LinkP1ProjectImportResult = {
  sourceOrder?: string[];
  skippedItems?: import('@tb/schema').P1ImportIssue[];
  sourcePath: string;
  sourceSha256: string;
  playlists: P1PlaylistBinding[];
  items: Array<{
    title: string;
    importNotes?: string;
    referenceAudio: ReferenceAudio;
    p1Media: P1MediaBinding;
  }>;
};

export type LinkP1ProjectExportPreview = {
  sourcePath: string;
  targetPath: string;
  sourceSha256: string;
  playlistCount: number;
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  ignoredCount: number;
};

export type LinkP1ProjectExportResult = {
  skippedItems?: import('@tb/schema').P1ImportIssue[];
  outputPath: string;
  sourceSha256: string;
  playlists: P1PlaylistBinding[];
  itemBindings: Array<{ itemId: string; p1Media: P1MediaBinding }>;
};

export type { LinkObsSnapshot, ObsAutoReconnect } from '@tb/schema';

export type LinkObsInventory = {
  scenes: string[];
  inputs: string[];
  inputKinds: Record<string, string>;
  /** Input kinds reported by the connected OBS instance. */
  availableInputKinds?: string[];
  inputAudioStates: Record<string, { supported: boolean; muted: boolean | null; error: string | null }>;
  sceneItems: Record<string, string[]>;
  filters: Record<string, string[]>;
  transitions: string[];
  videoSettings?: { baseWidth: number; baseHeight: number; outputWidth?: number; outputHeight?: number };
  sourceSizes: Record<string, { width: number; height: number }>;
  /** Unresolved optional source geometry; other scenes remain usable. */
  sourceSizeErrors?: Record<string, string>;
  sceneItemTransforms?: Record<string, Record<string, LinkObsSceneItemTransform>>;
};

export type LinkObsSceneItemTransform = SceneItemTransform & {
  sourceWidth: number;
  sourceHeight: number;
  outputWidth: number;
  outputHeight: number;
  alignment: number;
};

export type LinkProcessSnapshot = {
  id: 'obs' | 'p1' | 'ma2' | 'ma3d';
  status: 'notRunning' | 'starting' | 'running' | 'reconnecting' | 'stopping' | 'error';
  pid: number | null;
  processName: string | null;
  executablePath: string | null;
  startTime: string | null;
  windowTitle: string | null;
  fileVersion: string | null;
  owned: boolean;
  error: string | null;
};

export type LinkDetectedApplication = {
  id: LinkProcessSnapshot['id'];
  executablePath: string | null;
  workingDirectory: string | null;
  processName: string | null;
  windowTitle: string | null;
  version: string | null;
  running: boolean;
};

export type LinkLocalIntegrationDetection = {
  midiWiring?: LocalMidiWiring;
  detectedAt: string;
  applications: Record<'obs' | 'p1', LinkDetectedApplication> & Partial<Record<'ma2' | 'ma3d', LinkDetectedApplication>>;
};

export type LinkLogEntryDto = {
  id: string;
  sessionId: string;
  timestamp: string;
  monotonicMs: number;
  level: 'info' | 'warning' | 'error';
  category: 'state' | 'action' | 'device' | 'preflight' | 'operator' | 'system';
  message: string;
  projectId?: string;
  itemId?: string;
  cueId?: string;
  actionId?: string;
  executionId?: string;
  device?: string;
  result?: 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped';
  details?: Readonly<Record<string, unknown>>;
};

export type LinkDesktopApi = {
  openNativeProgram(request: import('@tb/schema').NativeProgramOpen): Promise<import('@tb/schema').NativeProgramAttachment>;
  controlNativeProgram(request: import('@tb/schema').NativeProgramControl): Promise<void>;
  /** A newer version of the page's project for the program it opened (0.5.9 S7). */
  documentNativeProgram(request: import('@tb/schema').NativeProgramDocument): Promise<import('@tb/schema').NativeProgramDocumentAnswer>;
  onNativeProgramEvent(listener: (event: import('@tb/schema').NativeProgramEvent) => void): () => void;
  onNativeProgramClosed(listener: (event: import('@tb/schema').NativeProgramClosed) => void): () => void;
  projectArchives(request: import('@tb/schema').ProjectArchiveRequest): Promise<import('@tb/schema').ProjectArchiveResult>;
  readProjectArchiveSettings(): Promise<import('@tb/schema').ProjectArchiveSettings>;
  projectArchiveSettings(request: import('@tb/schema').ProjectArchiveSettingsAction): Promise<import('@tb/schema').ProjectArchiveSettingsStatus>;
  prepareNativeObs(request: import('@tb/schema').NativeObsPrepare): Promise<import('@tb/schema').NativeObsStatus>;
  editorPreviewPicture(request: import('@tb/schema').EditorPreviewPictureRequest): Promise<string | null>;
  preloadNativeObs(request: import('@tb/schema').NativeObsPreload): Promise<void>;
  cancelNativeObsPreload(request: import('@tb/schema').NativeObsStop): Promise<void>;
  stopNativeObs(request: import('@tb/schema').NativeObsStop): Promise<void>;
  getNativeObsStatus(): Promise<import('@tb/schema').NativeObsStatus | null>;
  onNativeObsStatus(listener: (status: import('@tb/schema').NativeObsStatus) => void): () => void;
  onObsMediaPreparation(listener: (progress: import('@tb/schema').ObsMediaPreparation) => void): () => void;
  getNativePlaybackDevices(scope?: import('@tb/schema').NativeDeviceQueryRequest['scope'], recheck?: boolean): Promise<import('@tb/schema').NativePlaybackDevices>;
  readDeskStage(input: import('@tb/schema').DeskStageRequest): Promise<import('@tb/schema').DeskStageSnapshot>;
  controlDesk(input: import('@tb/schema').DmxRequest): Promise<import('@tb/schema').DeskStatus>;
  discoverDesk(input: import('@tb/schema').DeskNodeRequest): Promise<import('@tb/schema').DeskNodes>;
  listenDesk(input: import('@tb/schema').DeskListen): Promise<import('@tb/schema').DeskNotes>;
  planDesk(input: import('@tb/schema').DeskAi): Promise<import('@tb/schema').DeskPlan>;
  startPixelRelay(): Promise<import('@tb/schema').PixelRelayStatus>;
  stopPixelRelay(): Promise<import('@tb/schema').PixelRelayStatus>;
  readPixelRelay(): Promise<import('@tb/schema').PixelRelayStatus>;
  cancelPixelVideoImport(): Promise<void>;
  listPixelFonts(): Promise<string[]>;
  importPixelVideo(request: { path: string; width: number; height: number }): Promise<import('@tb/schema').PixelVideo>;
  keepPixelVideo(video: import('@tb/schema').PixelVideo): Promise<void>;
  readPixelVideo(video: import('@tb/schema').PixelVideo, frame: number): Promise<Uint8Array>;
  exportPixelVideoMaterial(material: import('@tb/schema').PixelMaterial): Promise<boolean>;
  collectPixelVideoMaterial(path: string): Promise<import('@tb/schema').PixelMaterial>;
  checkPixelOutput(): Promise<import('@tb/schema').PixelRoute>;
  readPixelOutput(slice: number): Promise<import('@tb/schema').PixelCurrentOutput>;
  controlPixelWall(request: import('@tb/schema').PixelWallControl): Promise<void>;
  onPixelWallEnded(listener: (event: import('@tb/schema').PixelWallEnded) => void): () => void;
  checkNativeMidiOutput(request: import('@tb/schema').NativeMidiCheck): Promise<void>;
  prepareNativePlayback(request: import('@tb/schema').NativePlayerPrepare): Promise<import('@tb/schema').NativePlayerStatus>;
  controlNativePlayback(request: import('@tb/schema').NativePlayerControl): Promise<import('@tb/schema').NativePlayerStatus>;
  getNativePlaybackStatus(): Promise<import('@tb/schema').NativePlayerStatus | null>;
  onNativePlaybackStatus(listener: (status: import('@tb/schema').NativePlayerStatus) => void): () => void;
  recheckMidi(): Promise<void>;
  /** The window's MIDI: main opens one port at a time for it, never Chromium Web MIDI. */
  listMidiPorts(request: import('@tb/schema').MidiPortListRequest): Promise<import('@tb/schema').MidiPortList>;
  openMidiPort(request: import('@tb/schema').MidiPortOpen): Promise<import('@tb/schema').MidiPortHandle>;
  sendMidi(request: import('@tb/schema').MidiPortSend): Promise<void>;
  closeMidiPort(request: import('@tb/schema').MidiPortHandle): Promise<void>;
  onMidiEvent(listener: (event: import('@tb/schema').MidiPortEvent) => void): () => void;
  getLicenseStatus(): Promise<import('@tb/schema').LicenseStatus>;
  exportLicenseRequest(): Promise<boolean>;
  importLicense(): Promise<import('@tb/schema').LicenseStatus | null>;
  activateLicenseCode(code: string): Promise<import('@tb/schema').LicenseStatus>;
  refreshOnlineLicense(): Promise<import('@tb/schema').LicenseStatus>;
  getPurchaseCatalog(): Promise<import('@tb/schema').PurchaseCatalogResponse>;
  listPurchases(): Promise<import('@tb/schema').PurchaseReceipt[]>;
  createPurchase(request: import('@tb/schema').PurchaseRequest): Promise<import('@tb/schema').PurchaseReceipt>;
  refreshPurchase(localId: string): Promise<import('@tb/schema').PurchaseReceipt>;
  openPurchasePayment(localId: string): Promise<void>;
  copyPurchaseCode(localId: string, licenseId: string): Promise<void>;
  requireOutputLicense(): Promise<void>;
  exportMa2Plugin: (target?: import('@tb/schema').Ma2PluginInstall) => Promise<string | null>;
  /** The local onPC data directory the main process recorded; only the folder dialog or detection set it. */
  getMa2DataDirectory(): Promise<string | null>;
  pickMa2DataDirectory(): Promise<string | null>;
  detectMa2DataDirectory(): Promise<string>;
  exportObsPreviewScript: () => Promise<string>;
  getObsPreviewStatus: () => Promise<{ ready: boolean; message: string }>;
  discoverMa2(): Promise<import('@tb/schema').Ma2Discovery>;
  getMa2NetworkSetup(): Promise<import('@tb/schema').Ma2NetworkSetupState>;
  planMa2NetworkSetup(request: import('@tb/schema').Ma2NetworkSetupRequest): Promise<import('@tb/schema').Ma2NetworkSetupPlan>;
  applyMa2NetworkSetup(id: string): Promise<import('@tb/schema').Ma2NetworkSetupState>;
  restoreMa2NetworkSetup(id: string): Promise<import('@tb/schema').Ma2NetworkSetupState>;
  cancelMa2Discovery(): Promise<void>;
  startMa2Reading(target: import('@tb/schema').Ma2NetworkTarget): Promise<void>;
  checkMa2Capabilities(): Promise<import('@tb/schema').Ma2NetworkStatus>;
  playMa2Cue(payload: import('@tb/schema').Ma2PlaybackRequest): Promise<void>;
  cancelMa2Playback(sessionId: string): Promise<void>;
  /** Lighting only the window runs (its previews, a stop pressed while following P1) tells the main process's one
   * lights-off ledger what it uses and what it owes (link:lighting-off); the Offs that did not go out come back. */
  oweLightingOff(request: import('@tb/schema').LightingOffRequest): Promise<import('@tb/schema').LightingOffResult>;
  playMa2Audition(payload: import('@tb/schema').Ma2AuditionRequest): Promise<void>;
  controlMa2Audition(payload: import('@tb/schema').Ma2AuditionControl): Promise<import('@tb/schema').Ma2AuditionState>;
  onMa2AuditionState(listener:(state:import('@tb/schema').Ma2AuditionState)=>void):()=>void;
  getMa2NetworkStatus(): Promise<import('@tb/schema').Ma2NetworkStatus>;
  /** Show file loaded on the connected network console. */
  pickStageShow(): Promise<string | null>;
  readMa3dStageFrame(first: boolean): Promise<string>;
  readSongLightStage(source: 'local'|'console'): Promise<import('@tb/schema').SongStageSnapshot>;
  createSongLights(song: import('@tb/schema').LightingSongSource): Promise<import('@tb/schema').SongLightMaterial>;
  readLiveRig(): Promise<import('@tb/schema').LiveRig>;
  readSelectedLightLibrary(): Promise<import('@tb/schema').EffectRecipe[]>;
  createPresetMaterial(input: import('@tb/schema').PresetMaterialRequest): Promise<import('@tb/schema').PresetMaterialReceipt>;
  prepareSelectedLights(): Promise<void>;
  selectedLightCoverage(requirements: string[][]): Promise<import('@tb/schema').EffectCoverage>;
  previewSelectedLights(input: import('@tb/schema').SelectedLightRequest): Promise<import('@tb/schema').SelectedLightPreview>;
  saveSelectedLightCue(request: import('@tb/schema').SelectedCueSave): Promise<import('@tb/schema').SelectedCueReceipt>;
  previewRigEffect(input: import('@tb/schema').RigEffectRequest): Promise<import('@tb/schema').StageIdentifyReceipt>;
  openStageShow(source: string): Promise<import('@tb/schema').StageSession>;
  openPerastageScene(token: string): Promise<string>;
  saveStagePlan(input: import('@tb/schema').StageSave): Promise<import('@tb/schema').StageSaveResult>;
  readStageMaterial(token:string): Promise<import('@tb/schema').StageMaterialPlayback>;
  getLightingModelStatus(): Promise<import('@tb/schema').LightingModelStatus>;
  prepareLightingModel(): Promise<import('@tb/schema').LightingModelStatus>;
  planStageLighting(input: import('@tb/schema').LightingBrief): Promise<import('@tb/schema').LightingDecision>;
  acceptStageCalibration(input: import('@tb/schema').StageCalibration): Promise<import('@tb/schema').StageSession>;
  identifyStageRow(input: import('@tb/schema').StageIdentify): Promise<import('@tb/schema').StageIdentifyReceipt>;
  setMusicCueTempo(input: { id: string; bpm: number }): Promise<void>;
  readStageIdentification(id: string): Promise<import('@tb/schema').StageIdentifyState>;
  stopStageIdentification(id?: string): Promise<import('@tb/schema').StageStopResult>;
  stopSelectedLightEffect(id: string): Promise<import('@tb/schema').StageStopResult>;
  getMa2CurrentShow(): Promise<string>;
  saveMa2Network(payload: import('@tb/schema').Ma2NetworkSave): Promise<import('@tb/schema').Ma2NetworkStatus>;
  connectMa2Network(request?: import('@tb/schema').Ma2NetworkSetupRequest): Promise<import('@tb/schema').Ma2NetworkStatus>;
  disconnectMa2Network(): Promise<import('@tb/schema').Ma2NetworkStatus>;
  exchangeMa2(payload: import('@tb/schema').Ma2BridgeRequest): Promise<string>;
  previewMa2(payload: import('@tb/schema').Ma2ReadRequest): Promise<import('@tb/schema').Ma2TimecodePreview>;
  prepareMa2Playback(request: import('@tb/schema').Ma2PlaybackPrepare, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<boolean>;
  readMa2Catalog(payload: import('@tb/schema').Ma2CatalogRequest, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<import('@tb/schema').Ma2Catalog>;
  readMa2EffectLibrary(payload: import('@tb/schema').Ma2CatalogRequest, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<import('@tb/schema').Ma2EffectLibrary>;
  listMa2Layouts(payload: import('@tb/schema').Ma2LayoutDirectoryRequest): Promise<import('@tb/schema').Ma2LayoutDirectory>;
  listMa2ExecutorPages(payload: import('@tb/schema').Ma2ExecutorPageDirectoryRequest): Promise<import('@tb/schema').Ma2ExecutorPageDirectory>;
  readMa2ExecutorPage(payload: import('@tb/schema').Ma2ExecutorPageRequest): Promise<import('@tb/schema').Ma2ExecutorPage>;
  updateMa2Executor(payload: import('@tb/schema').Ma2ExecutorUpdateRequest): Promise<import('@tb/schema').Ma2ExecutorUpdateResult>;
  /** Which channel Button area keys use on this console now, and why (M7). */
  readMa2ExecutorChannel(payload: import('@tb/schema').Ma2LayoutDirectoryRequest): Promise<import('@tb/schema').Ma2ExecutorChannel>;
  /** The operator's choice for Button area keys on this computer (M7); held keys are let go first. */
  chooseMa2ExecutorChannel(payload: import('@tb/schema').Ma2ExecutorChannelChoiceRequest): Promise<void>;
  inputMa2Executor(payload: import('@tb/schema').Ma2ExecutorInput): Promise<void>;
  releaseMa2Executors(): Promise<void>;
  connectMa2Live(payload: import('@tb/schema').Ma2LiveConnect): Promise<import('@tb/schema').Ma2LiveSnapshot>;
  readMa2Live(payload: import('@tb/schema').Ma2LiveRequest): Promise<import('@tb/schema').Ma2LiveSnapshot>;
  inputMa2Live(payload: import('@tb/schema').Ma2LiveInput): Promise<void>;
  releaseMa2Live(): Promise<void>;
  /** One row of 15 Button executors as the Button session reads it, for the console page (C1); nothing is read with the plugin chosen. */
  readMa2ButtonLive(payload: import('@tb/schema').Ma2ButtonLiveRequest): Promise<import('@tb/schema').Ma2ButtonLive>;
  /** The console page's web remote sessions for this console and Show, from what the main process knows (C2): connected, logging in again on its own, or stopped. Asks nothing of the console. */
  readMa2WebRemoteState(payload: import('@tb/schema').Ma2LayoutDirectoryRequest): Promise<import('@tb/schema').Ma2WebRemoteState>;
  /** One executor's state while a song plays, on its own read-only web remote session. */
  observeMa2Executor(payload: import('@tb/schema').Ma2ExecutorObserveRequest): Promise<import('@tb/schema').Ma2ExecutorObservation>;
  readMa2CurrentCue(payload: import('@tb/schema').Ma2CurrentCueRequest): Promise<number | null>;
  /** Ends that session and forgets its failure, before the next song is checked. */
  releaseMa2Observer(): Promise<void>;
  updateMa2Layout(payload: import('@tb/schema').Ma2LayoutUpdateRequest): Promise<import('@tb/schema').Ma2LayoutSnapshot>;
  readMa2Layout(payload: import('@tb/schema').Ma2LayoutReadRequest): Promise<import('@tb/schema').Ma2LayoutSnapshot>;
  prepareMa2CueDeletion(payload: import('@tb/schema').Ma2CueDeletePrepare, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<import('@tb/schema').Ma2CueDeletePlan>;
  commitMa2CueDeletion(payload: import('@tb/schema').Ma2CueDeleteCommit, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<import('@tb/schema').Ma2CueDeleteResult>;
  syncMa2Song(payload: import('@tb/schema').Ma2SongSyncRequest, onProgress?: (progress: import('@tb/schema').Ma2ReadProgress) => void): Promise<import('@tb/schema').Ma2SongSyncResult>;
  checkMa2Song(payload: import('@tb/schema').Ma2SongCheckRequest): Promise<boolean>;
  ma2TimecodeRanges(source: import('@tb/schema').Ma2RangeSource): Promise<import('@tb/schema').Ma2TimecodeRanges>;
  createMa2Cue(payload: import('@tb/schema').Ma2NewCueRequest): Promise<import('@tb/schema').Ma2NewCueResult>;
  cancelMa2Read(id: string): Promise<void>;
  deleteMa2Timeline(payload: import('@tb/schema').Ma2TimelineDeleteRequest): Promise<import('@tb/schema').Ma2TimelineDeleteResult>;
  editMa2Timeline(payload: import('@tb/schema').Ma2TimelineEditRequest): Promise<import('@tb/schema').Ma2TimelineEditResult>;
  createMa2(payload: import('@tb/schema').Ma2CreateRequest): Promise<import('@tb/schema').Ma2TimecodePreview>;
  readMa2Executor(payload: import('@tb/schema').Ma2ExecutorReadRequest): Promise<import('@tb/schema').Ma2ExecutorPreview>;
  assignMa2PoolSequence(payload: import('@tb/schema').Ma2PoolRouteRequest): Promise<import('@tb/schema').Ma2PoolRoute>;
  readMa2CueValues(payload: import('@tb/schema').Ma2CueAttributesRequest): Promise<import('@tb/schema').Ma2CueValueRow[]>;
  writeMa2CueValues(payload: import('@tb/schema').Ma2WriteCueValuesRequest): Promise<import('@tb/schema').Ma2CueValueEdit[]>;
  readMa2CueAttributeNames(payload: import('@tb/schema').Ma2CueAttributesRequest): Promise<string[]>;
  addMa2FirstTrackCues(payload: import('@tb/schema').Ma2FirstTrackRequest): Promise<import('@tb/schema').Ma2FirstTrackReceipt>;
  compareMa2(payload: import('@tb/schema').Ma2CompareRequest): Promise<import('./ma2-sync').Ma2SyncPreview>;
  applyMa2(payload: import('@tb/schema').Ma2ApplyRequest): Promise<import('@tb/schema').Ma2ApplyResult>;
  renameMa2Object(payload: import('@tb/schema').Ma2RenameRequest): Promise<import('@tb/schema').Ma2RenameResult>;
  getAppInfo(): Promise<LinkAppInfo>;
  getUpdateStatus(): Promise<LinkUpdateStatus>;
  checkForUpdates(): Promise<LinkUpdateStatus>;
  downloadUpdate(): Promise<LinkUpdateStatus>;
  installUpdate(): Promise<void>;
  /** The main process asks before quitting with what the window last reported here. */
  setDocumentState(state: import('@tb/schema').LinkDocumentState): Promise<void>;
  /** The last project the main process recorded; it may then be reopened by path. */
  lastProjectPath(): Promise<string | null>;
  /** 保存 / 不保存 / 取消 before the open document is replaced; the same question as quitting. */
  resolveUnsavedChanges(reason: 'open' | 'new' | 'restore-archive'): Promise<'clean' | 'saved' | 'discarded' | 'cancelled'>;
  /** The main process asks the window to save (quit, reload, update); the handler's result is sent back. */
  onSaveRequest(handler: () => Promise<{ status: 'saved' } | { status: 'canceled' } | { status: 'failed'; message: string }>): () => void;
  setRuntimeActive(active: boolean): Promise<void>;
  /** The show as the main process derives it (ShowStateService); the window mirrors it in useShowStateStore. */
  getShowState(): Promise<import('./show-state').ShowState>;
  onShowState(listener: (show: import('./show-state').ShowState) => void): () => void;
  /** The lights-off read-back (M8) as the main process's ledger holds it; the window mirrors it beside the show state. */
  getLightingOffCheck(): Promise<import('./lighting-off-ledger').LightingOffCheck>;
  onLightingOffCheck(listener: (check: import('./lighting-off-ledger').LightingOffCheck) => void): () => void;
  /** P1 followed in the main process (0.5.9 P3f, p1-follow-host.ts): a command of this page (`ownerId`) and the state
   * after it; stop and close never wait for a license. The state is pushed on every change (`onP1FollowState`, for the
   * page whose `ownerId` it names) and read once by a new page. */
  p1Follow(request: import('@tb/schema').P1FollowRequest): Promise<import('@tb/schema').P1FollowState>;
  getP1FollowState(): Promise<import('@tb/schema').P1FollowState>;
  onP1FollowState(listener: (state: import('@tb/schema').P1FollowState) => void): () => void;
  /** What only the window knows about the show: P1 following and its own previews. */
  reportShowActivity(activity: import('@tb/schema').LinkShowActivity): Promise<void>;
  controlWindow(action: 'minimize' | 'toggleMaximize' | 'close'): Promise<void>;
  setWindowAlwaysOnTop(enabled: boolean): Promise<void>;
  detectLocalIntegrations(): Promise<LinkLocalIntegrationDetection>;
  loopMidi(action: 'detect' | 'start' | 'download'): Promise<import('@tb/schema').LoopMidiStatus>;
  pickExecutable(): Promise<string | null>;
  pickWorkingDirectory(): Promise<string | null>;
  createProject(name: string): Promise<LinkProject>;
  openLightingFile(): Promise<{ path: string; document: import('@tb/schema').LightingDocument } | null>;
  saveLightingFile(document: import('@tb/schema').LightingDocument, path: string | null, saveAs: boolean): Promise<string | null>;
  pickOpenProject(mode?: 'package'): Promise<LinkProjectFile | null>;
  openProject(path: string): Promise<LinkProjectFile>;
  /** Unsaved edits go to a recovery copy in the program's data folder, never over the project file. */
  writeRecoveryCopy(payload: import('@tb/schema').RecoveryCopyWrite): Promise<void>;
  /** An unnamed project asks once before an action that needs a location: 选择保存位置 / 取消. */
  confirmProjectLocation(purpose: string): Promise<boolean>;
  /** Why the main-process document worker refuses work (a timeout or a broken worker); null while it works. */
  projectDocumentWorkerState(): Promise<{ stalled: string | null }>;
  /** Asks the operator, then restarts a stuck document worker; true when confirmed. */
  restartProjectDocumentWorker(reason: string): Promise<boolean>;
  /** 恢复到上次保存 drops every unsaved edit; asked before it happens. */
  confirmRevertToSaved(payload: { name: string; consoleSynced: boolean }): Promise<boolean>;
  /** Asks whether to restore a recovery copy newer than the project file (or, at startup, of an unnamed project). */
  resolveRecoveryCopy(payload: import('@tb/schema').RecoveryCopyQuery): Promise<LinkProject | null>;
  /** Removes a recovery copy; with `keep`, a copy that session wrote after that revision stays. */
  discardRecoveryCopy(payload: import('@tb/schema').RecoveryCopyDiscard): Promise<boolean>;
  importReferenceAudio(payload: { projectPath: string; sourcePath: string; durationMs?: number }): Promise<ReferenceAudio>;
  resolveReferenceAudioUrl(payload: { projectPath: string; relativePath: string }): Promise<string>;
  importMediaAsset(payload: {
    projectPath: string;
    sourcePath: string;
    name: string;
    kind: LinkMediaKind;
    durationMs?: number;
    width?: number;
    height?: number;
  }): Promise<LinkMediaAsset>;
  resolveMediaAssetUrl(payload: { projectPath: string; relativePath: string }): Promise<string>;
  ensureMediaPreviewUrl(payload: { projectPath: string; relativePath: string; sha256: string; kind: LinkMediaKind }): Promise<string>;
  ensureMediaAudioUrl(payload: { projectPath: string; relativePath: string; sha256: string; kind: LinkMediaKind }): Promise<string>;
  loadWaveformCache(payload: { projectPath: string; sha256: string }): Promise<number[] | null>;
  generateWaveform(payload: { projectPath: string; sha256: string; url: string; durationMs: number; rebuild: boolean }): Promise<import('@tb/schema').LinkWaveformResult>;
  analyzeAudioBeats(payload: { projectPath: string; source: ReferenceAudio }): Promise<AudioBeatAnalysis>;
  analyzeMusic(payload: import('@tb/schema').MusicAnalysisRequest, onProgress?: (progress: import('@tb/schema').MusicAnalysisProgress) => void): Promise<import('@tb/schema').MusicAnalysisResult>;
  cancelMusicAnalysis(payload: { version: 1; taskId: string }): Promise<void>;
  getAutomaticMusicStatus(): Promise<import('@tb/schema').AutomaticMusicStatus>;
  startAutomaticMusicAnalysis(payload: import('@tb/schema').AutomaticMusicRequest): Promise<import('@tb/schema').AutomaticMusicJob>;
  controlAutomaticMusicAnalysis(payload: { version: 1; taskId: string; action: 'cancel' | 'resume' }): Promise<void>;
  onAutomaticMusicJob(listener: (job: import('@tb/schema').AutomaticMusicJob) => void): () => void;
  startMusicMonitor(payload: import('@tb/schema').MusicMonitorRequest): Promise<import('@tb/schema').MusicMonitorStatus>;
  onMusicMonitorStatus(listener: (status: import('@tb/schema').MusicMonitorStatus) => void): () => void;
  stopMusicMonitor(): Promise<void>;
  renderAudioSegments(payload: { projectPath: string; source: ReferenceAudio; segments: AudioSegment[]; tracks?: AudioTrack[]; durationMs?: number }): Promise<ReferenceAudio>;
  saveWaveformCache(payload: { projectPath: string; sha256: string; peaks: number[] }): Promise<void>;
  inspectProjectAssets(path: string, project: LinkProject): Promise<LinkProjectAssetInspection>;
  inspectMediaAssets(payload: import('@tb/schema').LinkMediaInspectionPayload): Promise<LinkProjectAssetInspection['media']>;
  findMissingAssetFiles(payload: import('@tb/schema').LinkProjectAssetFilesPayload): Promise<string[]>;
  pickAssetSourceDirectory(projectPath: string): Promise<string | null>;
  relinkAssetFiles(payload: import('@tb/schema').LinkProjectAssetRelinkPayload): Promise<import('@tb/schema').LinkProjectAssetRelinkResult>;
  ensureMediaThumbnailUrl(payload: { projectPath: string; relativePath: string; sha256: string; kind: LinkMediaKind; strip?: { startMs: number; intervalMs: number } }): Promise<string>;
  detectCurrentP1Project(): Promise<string>;
  pickP1Project(): Promise<string | null>;
  importP1Project(payload: { p1ProjectPath: string; linkProjectPath: string; progressId?: string }, onProgress?: (progress: import('@tb/schema').LinkP1ProjectImportProgress) => void): Promise<LinkP1ProjectImportResult>;
  cancelP1Import(id: string): Promise<void>;
  previewP1ProjectExport(payload: {
    p1ProjectPath: string;
    linkProjectPath: string;
    project: LinkProject;
  }): Promise<LinkP1ProjectExportPreview>;
  exportP1Project(payload: {
    p1ProjectPath: string;
    linkProjectPath: string;
    project: LinkProject;
    expectedSourceSha256: string;
  }): Promise<LinkP1ProjectExportResult>;
  loadIntegrationProfile(): Promise<IntegrationProfile | null>;
  saveIntegrationProfile(payload: { profile: IntegrationProfile; obsPassword?: string }): Promise<void>;
  getSecurityAvailability(): Promise<boolean>;
  getSecurityPreflight(): Promise<{ credentialDecryptable: boolean; logRedactionReady: boolean; error: string | null }>;
  connectObs(): Promise<LinkObsSnapshot>;
  connectLocalObs(): Promise<import('@tb/schema').LocalObsConnectionResult>;
  disconnectObs(): Promise<void>;
  getObsSnapshot(): Promise<LinkObsSnapshot>;
  createObsSource(payload: { kind: ObsSourceKind; name: string; sceneName: string }): Promise<ObsSourceDraft>;
  readObsSourceOptions(inputName: string): Promise<ObsSourceOption[]>;
  applyObsSource(payload: { inputName: string; settings: ObsSourceSettings; projectAsset?: { projectPath: string; relativePath: string } }): Promise<void>;
  cancelObsSource(inputName: string): Promise<void>;
  readObsInventory(): Promise<LinkObsInventory>;
  readObsProjectorDisplays(): Promise<ObsProjectorDisplays>;
  openObsProjector(selection: ObsProjectorSelection): Promise<void>;
  setVjBlackout(enabled: boolean): Promise<VjDeckState>;
  resumeVjFollow(): Promise<VjDeckState>;
  readVjEngine(): Promise<VjDeckState>;
  positionQlc(bounds: import('@tb/schema').VjEditorBounds | null): Promise<void>;
  chooseQlc(): Promise<boolean>;
  installQlc(): Promise<void>;
  positionMadrix(bounds: import('@tb/schema').VjEditorBounds | null): Promise<void>;
  chooseMadrix(): Promise<boolean>;
  downloadMadrix(): Promise<void>;
  onQlcClosed(listener: (message: string) => void): () => void;
  onMadrixClosed(listener: (message: string) => void): () => void;
  locateVj(payload: import('@tb/schema').VjLocate): Promise<void>;
  capturePhosphor(sessionId: string): Promise<string | null>;
  onPhosphorEdited(listener: (sessionId: string) => void): () => void;
  onPhosphorError(listener: (message: string) => void): () => void;
  positionPhosphor(bounds: import('@tb/schema').VjEditorBounds | null): Promise<void>;
  showPhosphorPanel(title: import('@tb/schema').PhosphorPanel): Promise<void>;
  choosePhosphor(): Promise<boolean>;
  phosphorScreens(input: import('@tb/schema').PhosphorScreenRequest): Promise<import('@tb/schema').PhosphorScreens>;
  placePhosphorMedia(input: import('@tb/schema').PhosphorMedia): Promise<{ column: number; layer: string }>;
  readPhosphorColumns(): Promise<number[]>;
  onPhosphorDrop(listener: (offer: import('@tb/schema').PhosphorDropOffer) => void): () => void;
  acceptPhosphorDrop(id: string): Promise<import('@tb/schema').PhosphorDropResult>;
  triggerPhosphorColumn(column: number, layer?: string): Promise<void>;
  onPhosphorClosed(listener: (message: string) => void): () => void;
  onVjEngineState(listener: (state: VjDeckState) => void): () => void;
  readVjFrame(target: VjFrameTarget): Promise<string | null>;
  launchVjClip(payload: VjLaunch): Promise<VjDeckState>;
  launchVjGroup(payload: VjGroupLaunch, editing?: boolean): Promise<VjDeckState>;
  setVjMix(payload: VjMix): Promise<VjDeckState>;
  controlVjCanvas(action: 'prepare' | 'play' | 'pause'): Promise<VjDeckState>;
  ejectVjDeck(deck: VjDeck): Promise<VjDeckState>;
  mapVjOutput(payload: VjMapOutput): Promise<void>;
  dragVjGeometry(payload: VjGeometryDrag): Promise<VjRegion[] | null>;
  setVjTestPattern(payload: VjTestPattern): Promise<void>;
  prepareObsMediaScenes(projectPath: string, plan: import('@tb/schema').ObsMediaScenePlan, preciseSeeking: boolean): Promise<void>;
  readObsOutputStatus(): Promise<{ streaming: boolean; recording: boolean }>;
  readObsLiveScene(): Promise<ObsLiveScene>;
  editObsLiveScene(edit: ObsLiveEdit): Promise<void>;
  onObsLiveChanged(listener: () => void): () => void;
  audioDesk(request: import('@tb/schema').DeskRequest): Promise<import('@tb/schema').DeskResult>;
  onAudioDesk(listener: (result: import('@tb/schema').DeskResult) => void): () => void;
  getWindowVisible(): Promise<boolean>;
  onWindowVisibilityChanged(listener: (visible: boolean) => void): () => void;
  getObsLiveFrame(maxEdge?: number): Promise<{ width: number; height: number; sequence: number; timestampNs: string; rgba: Uint8Array }>;
  closeObsLivePreview(): Promise<void>;
  repairObsBridge(mode?: 'components'): Promise<void>;
  checkObsRelease(): Promise<ObsReleaseStatus>;
  launchObsInstaller(version: string): Promise<void>;
  getObsSourceScreenshot(payload: { sourceName: string; width?: number; height?: number }): Promise<string>;
  executeObsAction(action: LinkAction, origin?: 'editor'): Promise<void>;
  /** Full-scene mode: show or hide a source in the scene currently on program. */
  setObsProgramSourceEnabled(sourceName: string, enabled: boolean): Promise<void>;
  executeManagedMediaEvent(payload: { projectPath: string; event: import('./managed-media-timeline').ManagedMediaEvent }): Promise<void>;
  previewManagedLook(payload: { projectPath: string; event: import('./managed-media-timeline').ManagedMediaEvent }): Promise<'inactive' | 'applied'>;
  seekManagedMedia(payload: { projectPath: string; event: import('./managed-media-timeline').ManagedMediaEvent }): Promise<void>;
  startExternalApplication(id: LinkProcessSnapshot['id']): Promise<LinkProcessSnapshot>;
  refreshExternalApplication(id: LinkProcessSnapshot['id']): Promise<LinkProcessSnapshot>;
  stopExternalApplication(id: LinkProcessSnapshot['id']): Promise<LinkProcessSnapshot>;
  getExternalSnapshots(): Promise<LinkProcessSnapshot[]>;
  recordLog(entry: Omit<LinkLogEntryDto, 'id' | 'sessionId' | 'timestamp' | 'monotonicMs'>): Promise<LinkLogEntryDto>;
  queryLogs(filter?: {
    sessionId?: string;
    itemId?: string;
    cueId?: string;
    device?: string;
    result?: LinkLogEntryDto['result'];
    limit?: number;
  }): Promise<LinkLogEntryDto[]>;
  /** `range`: how many days back the logs reach; 7 when omitted. */
  exportDiagnosticPackage(context: Readonly<Record<string, unknown>>, range?: import('@tb/schema').LinkLogExportRange): Promise<string | null>;
  exportLogs(range?: import('@tb/schema').LinkLogExportRange): Promise<string | null>;
  openLogsFolder(): Promise<void>;
  /** Sends a problem report, with its diagnostic package when asked; rejects with what to do next. */
  submitFeedback(draft: import('@tb/schema').LinkFeedbackDraft): Promise<Extract<import('@tb/schema').LinkFeedbackResult, { outcome: 'submitted' }>>;
  /** Saves the report and its diagnostic package to a file the operator chooses. */
  saveFeedback(draft: import('@tb/schema').LinkFeedbackDraft): Promise<Exclude<import('@tb/schema').LinkFeedbackResult, { outcome: 'submitted' }>>;
  onObsStatus(listener: (snapshot: LinkObsSnapshot) => void): () => void;
  onObsInventoryChanged(listener: () => void): () => void;
  onProcessStatus(listener: (snapshot: LinkProcessSnapshot) => void): () => void;
  onUpdateStatus(listener: (status: LinkUpdateStatus) => void): () => void;
  /** A main-process failure that no other state shows, already logged as an error and shown in red: an uncaught error
   * (the app keeps running), or a background program's failure after it closed (the lights-off its stop owed). */
  onMainProcessError(listener: (message: string) => void): () => void;
};

export type LinkFileBridge = {
  getPathForFile(file: File): string;
};
