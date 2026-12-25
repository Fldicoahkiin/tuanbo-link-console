import { includesPixelDesk } from '@tb/core/link';
import { deskStageRequestSchema, deskStageSnapshotSchema } from '@tb/schema';
import { readDeskStageFiles } from './link/ma2-stage-inventory';
import { DeskOutput } from './link/desk-output';
import { deskNodes } from './link/desk-nodes';
import { arrangeWithModel, listenWithModel } from './link/desk-ai';
import { pixelMaterialVideos } from '@tb/core/link';
import { ma2TimelineDeleteRequestSchema, ma2TimelineEditRequestSchema, effectRequirementsSchema, ma2NetworkTargetSchema } from '@tb/schema';
import { editMa2Timeline, readMa2MtcRanges } from './link/ma2-timeline-edit';
import { ma2LayoutDirectoryRequestSchema, ma2LayoutUpdateRequestSchema } from '@tb/schema';
import { latestSchemaVersion, projectArchiveRequestSchema, projectArchiveSettingsActionSchema, recoveryCopyDiscardSchema, recoveryCopyQuerySchema, recoveryCopyWriteSchema, type NativeObsPrepare } from '@tb/schema';
import { ma2ExecutorPageDirectoryRequestSchema, ma2ExecutorPageRequestSchema, ma2ExecutorUpdateRequestSchema, ma2ExecutorInputSchema, ma2ExecutorChannelChoiceRequestSchema } from '@tb/schema';
import { ma2RangeSourceSchema, ma2SongCheckRequestSchema, ma2SongSyncRequestSchema, type LicenseStatus } from '@tb/schema';
import { includesAiLighting, clockFromNativeStatus, firstTimeWarning, holdForShow, isShowWait, lightingReadBackLogs, MA2_BRIDGE_BUSY_BEFORE_REQUEST, MA2_READ_CANCELLED, materialSceneTargets, projectAssetMimeType, projectFileReferences, showGate, toUserErrorReason, type InternalPlayerState, type ShowGate, type ShowOperation } from '@tb/core/link';
import { ibtExecutable } from './link/ibt-beat-service';
import { Ma2AuditionService } from './link/ma2-audition-service';
import { assertMa2ConnectionOwner, isLocalMa2Address, waitForMa2Listener } from './link/ma2-connection-owner';
import { ma2AuditionRequestSchema,ma2AuditionControlSchema } from '@tb/schema';
import { WindowsMidiHealth, WindowsMidiProbe, midiProbeExecutable, midiHealthMessage } from './link/windows-midi-health';
import { LicenseService } from './link/license-service';
import { PurchaseService } from './link/purchase-service';
import { isProductWebsiteUrl } from './link/product-website';
import { writeFileAtomically } from './link/atomic-file';
import { LightingDocumentFile } from './link/lighting-document-file';
import { createLicenseMachineCodeReader } from './link/license-machine';
import { localTestAccessEnabled, localTestLicenseStatus } from './link/local-test-license';
import licensePublicKeys from './link/license-public-keys.json';
import releasePublicKeys from './link/release-public-keys.json';
import licenseConfig from './link/license-config.json';
import { AudioDeskService } from './link/audio-desk-service';
import { LicenseAccess } from './link/license-access';
import { authorizeRequest, programLicense, type LicenseGate } from './link/program-license';
import { licenseRequestSchema } from '@tb/schema';
import { licenseLogDetails, licenseStateLabel } from './link/license-log';
import { FeedbackService, feedbackContext, feedbackRange, type FeedbackIdentity } from './link/feedback-service';
import { feedbackEnvironment, recentCrashDumps } from './link/diagnostic-environment';
import { feedbackCategoryLabels, linkFeedbackDraftSchema, type LinkFeedbackResult } from '@tb/schema';
import { installObsPlugins } from './link/obs-live-install';
import { obsPluginFiles } from './link/obs-plugin-files';
import { portablePluginEnvironment } from './link/obs-portable-plugins';
import { existsSync } from 'node:fs';
import { phosphorScreenRequestSchema, phosphorMediaSchema, phosphorPanelSchema, phosphorTargetSchema, vjEditorBoundsSchema } from '@tb/schema';
import { PhosphorDropBridge } from './link/phosphor-drop';
import { PhosphorColumns } from './link/phosphor-columns';
import { installQlc } from './link/qlc-install';
import { NativeEditorWorkspace } from './link/phosphor-workspace';
import { elevateObsPluginInstall } from './link/obs-plugin-elevation';
import { obsReleaseVersionSchema } from '@tb/schema';
import { assertObsInstallAllowed, downloadObsInstaller, latestObsRelease, obsReleaseStatus } from './link/obs-studio-update';
import { ObsBridgeSetup } from './link/obs-bridge-setup';
import { localObsConfigDirectory, portableObsCommand, prepareLocalObsConnection, readObsCommandLine } from './link/obs-local-connection';
import { localObsInstallation, verifyLocalObsTarget } from './link/local-obs-installation';
import { prepareOriginalVideoCollection, supportsOriginalVideo, type MediaCollectionCopy } from './link/obs-media-collection';
import { localObsConnectionResultSchema } from '@tb/schema';
import { confirmObsWindow, localObsConnectFailure, waitForObsEndpoint } from './link/obs-startup';
import { obsLiveEditSchema, obsMediaPreparationSchema, obsProjectorSelectionSchema } from '@tb/schema';
import { vjLocateSchema, vjDeckSchema, vjFrameTargetSchema, vjGeometryDragSchema, vjGroupLaunchSchema, vjLaunchSchema, vjMapOutputSchema, vjMixSchema, vjTestPatternSchema, type VjGroupLaunch, type VjDeck, type VjLaunch } from '@tb/schema';
import { VjStageControl, type LaunchVjMedia } from './link/vj-timeline-output';
import type { ResolvedVjRegionAsset } from './link/obs-vj-engine';
import { vjScreenTarget } from '@tb/core/link';
import type { VjRegionMedia } from '@tb/schema';
import { ObsLivePreview } from './link/obs-live-preview';
import { ObsNativeSeek } from './link/obs-native-seek';
import { obsSourceCreateSchema, obsSourceNameSchema, obsSourceApplySchema, ma2BridgeRequestSchema, ma2PreviewRequestSchema, ma2CompareRequestSchema, ma2ApplyRequestSchema, ma2CreateRequestSchema } from '@tb/schema';
import { createMa2Timecode } from './link/ma2-create';
import { renameMa2Object } from './link/ma2-rename-service';
import { ma2RenameRequestSchema } from '@tb/schema';
import { ma2PoolRouteRequestSchema, ma2PlaybackPrepareSchema, ma2CatalogRequestSchema, ma2CatalogReadRequestSchema, ma2ReadProgressSchema, linkP1ProjectImportProgressSchema, type Ma2ReadProgressUpdate, type LinkP1ProjectImportProgress } from '@tb/schema';
import { readMa2Catalog } from './link/ma2-catalog';
import { Ma2ReadRecovery } from './link/ma2-read-recovery';
import { Ma2MaterialRecovery } from './link/ma2-material-recovery';
import { readMa2EffectLibrary } from './link/ma2-effect-library';
import { ma2LayoutReadRequestSchema, ma2NewCueRequestSchema } from '@tb/schema';
import { ma2CueDeletePrepareSchema, ma2CueDeleteCommitSchema } from '@tb/schema';
import { ma2ExecutorReadRequestSchema } from '@tb/schema';
import { readMa2Executor } from './link/ma2-executor-read';
import { Ma2Connections } from './link/ma2-connections';
import { LightingModelPreparation } from './link/lighting-model-files';
import { LightingIntentModel } from './link/lighting-intent-model';
import { Ma2StageService, requireStageShowPath } from './link/ma2-stage-service';
import { songStageSourceSchema, lightingSongSourceSchema, rigEffectRequestSchema, musicTempoSchema, presetMaterialRequestSchema, selectedLightRequestSchema, selectedCueSaveSchema } from '@tb/schema';
import { lightingBriefSchema, stageSaveSchema, stageCalibrationSchema, stageIdentifySchema, stageStopRequestSchema } from '@tb/schema';
import { Ma2DataDirectory, detectMa2DataDirectory } from './link/ma2-data-directory';
import { installedFactoryEffects } from './link/ma2-effect-library-file';
import { Ma2DiscoveryService } from './link/ma2-discovery';
import { Ma2NetworkSetup } from './link/ma2-network-setup';
import { ma2NetworkSetupRequestSchema } from '@tb/schema';
import { Ma2NetworkManager } from './link/ma2-network-manager';
import { Ma2ConsoleBackups } from './link/ma2-console-backups';
import { ma2PluginInstallSchema, ma2PlaybackRequestSchema, ma2NetworkSaveSchema, ma2LiveConnectSchema, ma2LiveInputSchema, ma2LiveRequestSchema, ma2ExecutorObserveRequestSchema, ma2ButtonLiveRequestSchema } from '@tb/schema';
import { ma2CurrentCueRequestSchema } from '@tb/schema';
import ma2PluginLua from '../../../../tools/ma2/tblink_bridge.lua?raw';
import ma2MidiSetup from '../../../../tools/ma2/tblink_midi_setup.lua?raw';
import ma2MidiLua from '../../../../tools/ma2/tblink_midi.lua?raw';
import { installMidiPlugin, singleUsbDrive } from './link/ma2-midi-install';
import { ma2MidiFiles } from './link/ma2-midi-plugin';
import ma2PluginXml from '../../../../tools/ma2/tblink_bridge.xml?raw';
import ma2PluginInstructions from '../../../../tools/ma2/README.md?raw';
import { assignMa2PoolSequence } from './link/ma2-pool-route';
import { addMa2FirstTrackCues } from './link/ma2-first-track-cues';
import { readCueAttributeNames, readCueValues, writeOriginalCueValues } from './link/ma2-cue-attributes';
import { ma2CueAttributesRequestSchema, ma2WriteCueValuesRequestSchema, ma2FirstTrackRequestSchema } from '@tb/schema';
import { compareMa2LightingReadback } from './link/ma2-comparison';
import { readMa2PreviewInShow } from './link/ma2-network-preview';
import { convertMa2Snapshot } from './link/ma2-timecode-conversion';
import { readFile, stat, statfs, mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { assetResponse } from './link/asset-response';
import { MediaDigestService } from './link/media-digest-service';
import { ProjectDocumentService } from './link/project-document-service';
import { olderFormatSavePrompt } from './link/project-format-prompt';
import { ProjectArchiveSettingsStore, projectArchives } from './link/project-archives';
import { offerRecoveryCopy, RecoveryCopies, type RecoveryOffer } from './link/recovery-copies';
import { RendererSaveRequests, UnsavedChangesGuard, unsavedChangesPrompt } from './link/unsaved-changes-guard';
import { cpus, release, totalmem, freemem, networkInterfaces } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { z } from 'zod';
import { projectDocumentTextSchema, projectSaveOptionsSchema } from '@tb/schema';
import {
  app,
  BrowserWindow,
  clipboard,
  crashReporter,
  dialog,
  ipcMain,
  Menu,
  protocol,
  safeStorage,
  screen,
  shell,
  type IpcMainInvokeEvent
} from 'electron';
import {
  createEmptyLinkProject,
  linkDiagnosticContextSchema,
  linkLogExportRangeSchema,
  linkDocumentStateSchema,
  linkSaveResponseSchema,
  linkUnsavedChangesReasonSchema,
  type LinkDocumentState,
  linkRuntimeActiveSchema,
  linkExternalApplicationIdSchema,
  linkFilePathSchema,
  linkIntegrationProfileSavePayloadSchema,
  linkLogFilterSchema,
  linkLogRecordSchema,
  linkMediaAssetImportPayloadSchema,
  linkMediaAssetResolvePayloadSchema,
  linkMediaPreviewPayloadSchema,
  linkMediaInspectionPayloadSchema,
  linkProjectAssetFilesPayloadSchema,
  linkProjectAssetRelinkPayloadSchema,
  linkManagedMediaExecutionPayloadSchema,
  obsMediaScenePlanSchema,
  linkObsSourcePreviewPayloadSchema,
  linkOptionalFilePathSchema,
  linkP1ProjectExportPayloadSchema,
  linkP1ProjectExportPreviewPayloadSchema,
  linkP1ProjectImportPayloadSchema,
  linkProjectNameSchema,
  linkReferenceAudioImportPayloadSchema,
  linkReferenceAudioResolvePayloadSchema,
  linkWaveformCachePayloadSchema,
  linkWaveformGeneratePayloadSchema,
  linkWaveformCacheSavePayloadSchema,
  linkWindowControlActionSchema,
  linkWindowAlwaysOnTopSchema,
  linkActionSchema,
  parseLinkProject,
  type IntegrationProfile
} from '@tb/schema';
import type {
  LinkAppInfo,
  LinkObsInventory,
  LinkObsSnapshot,
  LinkProcessSnapshot,
  LinkUpdateStatus
} from '@tb/core/link';
import { ExternalProcessManager, WindowsProcessTools, type ManagedProcessSnapshot, type ExternalApplicationId } from './link/external-process-manager';
import { processIdentityExecutable, readProcessIdentities, readTcpOwners } from './link/process-identity';
import { ResourceMonitor } from './link/resource-monitor';
import { LinkProjectService } from './link/link-project-service';
import { AssetRelinkRequests } from './link/asset-relink-requests';
import { ProjectAccess } from './link/project-access';
import { WindowLogRate } from './link/window-log-rate';
import { chosenExecutable, ChosenPaths, requireChosenPrograms } from './link/chosen-paths';
import { EditorMediaImport } from './link/editor-media-import';
import { MediaPreviewService } from './link/media-preview-service';
import { obsMediaCachePaths } from './link/obs-media-paths';
import { WaveformService } from './link/waveform-service';
import { AudioEditService } from './link/audio-edit-service';
import { MusicAnalysisService } from './link/music-analysis-service';
import { AutomaticMusicRuntime } from './link/automatic-music-runtime';
import { automaticMusicRequestSchema, automaticMusicControlSchema, nativeDeviceQueryRequestSchema } from '@tb/schema';
import { MusicMonitorService } from './link/music-monitor-service';
import { musicMonitorRequestSchema, nativeProgramClosedSchema } from '@tb/schema';
import { musicAnalysisRequestSchema, musicAnalysisControlSchema } from '@tb/schema';
import { audioAnalysisRequestSchema, audioRenderRequestSchema } from '@tb/schema';
import { ObsWebSocketAdapter } from './link/obs-websocket-adapter';
import { ObsEditorPreview, findLocalObsPid } from './link/obs-editor-preview';
import { FileMaterialOwnLooks } from './link/obs-material-own-looks';
import { P1ProjectService } from './link/p1-project-service';
import { LinkRunLogger, redactValue, type LinkLogEntry, type LinkLogFilter } from './link/run-logger';
import { closedProgramFaultReporter, mainProcessErrorReporter, programLightsQuitPrompt, reportMainProcessErrors } from './link/main-process-errors';
import { closeEngineOutputs, monitorStopped, releaseGonePage as releasePage } from './link/engine-shutdown';
import { quitInOrder } from './link/quit-order';
import { SecureProfileStore } from './link/secure-profile-store';
import { WindowsIntegrationDetector } from './link/windows-integration-detector';
import { Ma3dWindowPreview } from './link/ma3d-window-source';
import { LoopMidiService } from './link/loop-midi-service';
import { loopMidiActionSchema, loopMidiStatusSchema } from '@tb/schema';
import { LinkUpdateManager } from './link/update-manager';
import { rendererSource } from './link/renderer-source';
import { buildGitSha, buildVersion, releaseChannel, releaseChannelLabel } from './link/build-identity';
import desktopPackage from '../../package.json';
import ffmpegPath from 'ffmpeg-static';
import { NativeAudioCache } from './link/native-audio-cache';
import { NativePlayerService } from './link/native-player-service';
import { pixelVideoSchema, pixelVideoImportSchema, pixelVideoReadSchema, pixelMaterialFileSchema, pixelMaterialSchema } from '@tb/schema';
import { listPixelFonts } from './link/pixel-fonts';
import { importPixelVideo } from './link/pixel-video-import';
import { collectVideo, saveVideo, readPixelVideo } from './link/pixel-video-files';
import { PixelRelay } from './link/pixel-relay';
import { maxPixelMaterialFileBytes, pixelOutputSliceSchema, pixelWallControlSchema } from '@tb/schema';
import { PixelWallAudition } from './link/pixel-wall-audition';
import { PixelProgramOutput } from './link/pixel-program-output';
import { checkPixelRoute } from './link/pixel-sacn';
import { NativeMidiCheckService } from './link/native-midi-check';
import { MidiPortBroker } from './link/midi-port-broker';
import { NativeMidiOutput } from './link/native-midi-output';
import { NativeMidiInput } from './link/native-midi-input';
import { NativeDeviceQuery } from './link/native-device-query';
import { midiPortHandleSchema, midiPortListRequestSchema, midiPortOpenSchema, midiPortSendSchema } from '@tb/schema';
import { NativePlayerUiPublisher } from './link/native-player-ui-publisher';
import { NativeProgramHost } from './link/native-program-host';
import { NativeProgramService } from './link/native-program-service';
import { ShowStateService } from './link/show-state-service';
import { LightingOffService } from './link/lighting-off-service';
import { wireP1Follow, type P1FollowWiring } from './link/p1-follow-wiring';
import { actionMidiRecoveredEntry } from './link/native-midi-host';
import { followWindowPage } from './link/window-page';
import { NativePlaybackRequests } from './link/native-playback-requests';
import { NativeObsHost } from './link/native-obs-host';
import { EditorPreviewPicture } from './link/editor-preview-picture';
import { ObsReconnector } from './link/obs-reconnector';
import { NativeObsRequests } from './link/native-obs-requests';
import { NativeObsPreloadPool, ObsPreloadRefused } from './link/native-obs-preload';
import { createNativeObsOutputs, pictureLogWriter } from './link/native-obs-outputs';
import { PreparationSteps, aheadAudioLog, audioErrorLog } from './link/preparation-log';
import { obsStatusLogEntry } from './link/obs-status-log';
import { prepareNextObsFiles } from './link/native-obs-files';
import { desktopDataPath } from './link/desktop-data-path';

/** False in `electron-vite build --mode release`; app.isPackaged only checks the executable name. */
declare const __TBLINK_LOCAL_TEST_ACCESS__: boolean;

if (app.isPackaged && process.platform === 'win32' && !app.commandLine.hasSwitch('user-data-dir')) {
  const current = app.getPath('userData');
  const profile = desktopDataPath(app.getPath('appData'), current);
  if (profile !== current) {
    if (app.getPath('sessionData') === current) app.setPath('sessionData', profile);
    app.setPath('userData', profile);
  }
}

protocol.registerSchemesAsPrivileged([{
  scheme: 'tblink-asset',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}]);

// OBS owns the live video renderer. Keeping Chromium's UI canvases on the
// software path avoids competing for the same Windows GPU command queue while
// OBS starts a high-resolution media source during playback.
if (process.platform === 'win32') app.disableHardwareAcceleration();
crashReporter.start({ uploadToServer: false });

let mainWindow: BrowserWindow | null = null;
let audioDesk: AudioDeskService | null = null;
let phosphorWorkspace: NativeEditorWorkspace | null = null;
let qlcWorkspace: NativeEditorWorkspace | null = null;
let madrixWorkspace: NativeEditorWorkspace | null = null;
/** The open document as the window last reported it; the unsaved-changes guard reads it. */
let documentState: LinkDocumentState = { version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null };
/** The operator chose 不保存 for this quit; its recovery copy goes once the quit completes. */
let discardOnQuit = false;
let recoveryCopies: RecoveryCopies | null = null;
const rendererSaves = new RendererSaveRequests(() => {
  const window = mainWindow;
  if (!window || window.isDestroyed() || window.webContents.isCrashed()) return null;
  return { send: id => window.webContents.send('link:save-request', { version: 1, id }) };
});
const unsavedChanges = new UnsavedChangesGuard({
  state: () => documentState,
  ask: async prompt => {
    const options = unsavedChangesPrompt(prompt);
    const { response } = mainWindow && !mainWindow.isDestroyed() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
    return response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel';
  },
  save: () => rendererSaves.request(),
  log: (level, message) => { void ipcLogger?.record({ level, category: 'system', message }).catch((error: unknown) => console.error('记录未保存修改处理失败', error)); }
});
/** Every quit (window close, app.quit, Windows session end) goes through here. */
let requestQuit: () => void = () => { app.quit(); };
/** The guard and quit flow behind requestQuit and the update install; `finish` ends the app once
 * everything is closed. Resolves false when the operator kept the app open. */
let runQuit: (reason: 'quit' | 'update', finish: () => void) => Promise<boolean> = () => Promise.resolve(false);
let runtimeActive = false;
let releaseRendererRuntime: () => Promise<void> = () => Promise.resolve();
let automaticMusic: AutomaticMusicRuntime | null = null;
let authorizeOutput: () => Promise<void> = () => Promise.reject(new Error('授权服务还没准备好'));
let authorizeProduct: (channel: string, value: unknown) => Promise<void> = () => Promise.reject(new Error('授权服务还没准备好'));
let readLicenseStatus: () => Promise<LicenseStatus> = () => Promise.reject(new Error('授权服务还没准备好'));
let ipcLogger: LinkRunLogger | null = null;
/** What fails where no player shows it (a program that closed, or plays on while no window is there, and what closes
 * after the program) is logged as an error and shown in red in the window, or in the next window that opens a program. */
const programFaults = closedProgramFaultReporter(entry => ipcLogger ? ipcLogger.record(entry) : Promise.reject(new Error('运行日志还没准备好')), sendToRenderer);
let allowWindowClose = false;
let stopAuditionForQuit: (() => Promise<void>) | null = null;
let quitFlowRunning = false;
function checkObsStartupAllowed(): void {
  if (quitFlowRunning || allowWindowClose) throw new Error('正在退出联动台，已取消启动或连接 OBS');
}
let restoreMainWindow: (() => void) | null = null;
let nativePlayer: NativePlayerService | null = null;
let musicMonitor: MusicMonitorService | null = null;
const nativePlayerUi = new NativePlayerUiPublisher(status => sendToRenderer('link:native-player-status', status));
let nativePlayerShutdown: Promise<void> | null = null;
/** The audio engine whose close failed (0.5.9 S6): kept, never killed, and never replaced while its process is there. */
let heldEngine: { player: NativePlayerService; reason: string } | null = null;
let nativeObs: NativeObsHost | null = null;
let editorPreviewPicture: EditorPreviewPicture | null = null;
/** OBS reconnecting by itself after it dropped (0.5.9 R7): the operator's connects and disconnects go through it. */
let obsReconnector: ObsReconnector | null = null;
/** An OBS connection state as the windows see it: with the automatic reconnect's state. */
const obsWithReconnect = (snapshot: LinkObsSnapshot): LinkObsSnapshot => ({ ...snapshot, autoReconnect: obsReconnector?.state ?? null });
let nativeObsPreload: NativeObsPreloadPool | null = null;
let nativeProgram: NativeProgramService | null = null;
/** The show state's one live source (show-state-service.ts); built with the program it follows. */
let showState: ShowStateService | null = null;
/** The one list of lights-off still owed (design 01 R13): the program and the window's previews share it; the quit asks about it. */
let lightingOff: LightingOffService | null = null;
let nativeProgramHost: NativeProgramHost | null = null;
let lightingDesk: DeskOutput | undefined;
let deskMonitor: BrowserWindow | null = null;
async function showDeskMonitor(open: boolean) {
  if (!open) { deskMonitor?.close(); return; }
  if (deskMonitor) { deskMonitor.focus(); return; }
  const view = new BrowserWindow({ width: 900, height: 560, alwaysOnTop: true, autoHideMenuBar: true,
    title: '软件控台 · 舞台预演', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  deskMonitor = view;
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', e => e.preventDefault());
  view.once('closed', () => { if (deskMonitor === view) deskMonitor = null; });
  const renderer = rendererSource(app.isPackaged, process.env.ELECTRON_RENDERER_URL);
  try {
    if (renderer.kind === 'url') await view.loadURL(new URL('#desk-monitor', renderer.url).href);
    else await view.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'desk-monitor' });
  } catch (error) { if (!view.isDestroyed()) view.close(); throw error; }
}
let pixelWall: PixelWallAudition | null = null;
/** Every MIDI port the window uses is opened here, in main, and only while it is in use. */
let midiPorts: MidiPortBroker | null = null;
/** P1 followed in the main process (0.5.9 P3f, p1-follow-wiring.ts): since P4 the only P1 follow, the window only shows it. */
let p1Follow: P1FollowWiring | null = null;
/** A show is on: the window's player said so (link:set-runtime-active, 联动台播放), or the main process follows P1 (0.5.9 P4:
 * the window does not report P1 any more). Stopped, or auto-follow listening for its first song, is not a show. */
function showRunning(): boolean { return runtimeActive || p1Follow?.running() === true; }

/** The audio engine and what plays with it, once no program is left. Only an engine that could not close fails this
 * (closeEngineOutputs): a failed close keeps the owned instance (heldEngine), and no other engine opens on the same
 * device while its process is there (player() reads it each time); the next close tries it once more.
 * Never claim stopped or spawn a replacement. The picture and the preselected pictures that do not close are reported
 * once and hold up nothing (2026-11-10). The editor's music monitor is not among them: it stops with its page
 * (releaseGonePage) and at quit. Nor is a P1 follow's picture: `nativeObs.close()` closes only the audio player's
 * songs, so a follow that runs a song keeps its picture when the page goes; it goes with the follow (0.5.9). */
async function closeEngine(): Promise<void> {
  const player = nativePlayer, shutdown = nativePlayerShutdown ??= closeEngineOutputs({ engine: player?.close(), picture: nativeObs?.close(), preload: nativeObsPreload?.close() }, programFaults);
  try { await shutdown; }
  catch (error) {
    // 0.5.9 S6: logged and shown in red once, then the way is open again: the next quit or page release closes it once
    // more, and player() reads the engine before anything opens beside it.
    if (nativePlayerShutdown === shutdown) {
      const reason = toUserErrorReason(error).replace(/[。.；;\s]+$/u, '') || '未知错误';
      if (player) heldEngine = { player, reason };
      programFaults.closeFailed(`音频引擎没能关掉：${reason}。联动台不会强制结束它，它退出之前不能开始播放`,
        { level: 'error', category: 'device', device: '音频', message: `音频引擎没能关掉：${reason}`, result: 'failed' });
    }
    throw error;
  } finally { if (nativePlayerShutdown === shutdown) nativePlayerShutdown = null; }
  if (nativePlayer === player) nativePlayer = null;
  if (heldEngine?.player === player) heldEngine = null;
}
/** What the page in the main window held, once the page is gone (its renderer exited, or a new page replaced it): its
 * music monitor stops; a program that is preparing, playing or paused keeps its outputs for the next page and is
 * returned; otherwise that program closes, then the audio and picture outputs and the runtime, unless the next page
 * opened a program meanwhile: that one keeps them (engine-shutdown.ts, 2026-11-10, 2026-11-11). */
function releaseGonePage(): Promise<InternalPlayerState | null> {
  void audioDesk?.pageGone().catch((error: unknown) => recordIpcFailure('link:audio-desk', 0, error));
  void lightingDesk?.stop(); deskMonitor?.close();
  void pixelWall?.release('界面已关闭，实灯试调已停止');
  void editorPreviewPicture?.close().catch((error: unknown) => console.error('关闭试听画面失败', error));
  // The previews the page reported end with it; a P1 follow that runs a song and a program that plays on stay in the show
  // (a follow that follows nothing closes, P1FollowHost.pageGone).
  showState?.pageGone();
  lightingOff?.pageGone();
  void p1Follow?.pageGone().catch((error: unknown) => console.error('没在跟歌的 P1 跟随没能随界面关掉', error));
  return releasePage(nativeProgram, { stopMonitor: () => musicMonitor?.stop(),
    teardown: async () => { await closeEngine(); await releaseRendererRuntime(); } }, programFaults);
}
/** What the show allows `op` now (show-state-service.ts): what the MA2 services ask before each step. Before the service is
 * built no program and no page report exist yet, so the show is idle then. */
function showGateNow(op: ShowOperation): ShowGate {
  return showState ? showState.gate(op) : showGate(op, { phase: 'idle', program: null });
}
function nativePlaybackActive(): boolean {
  return Boolean(nativePlayer?.status && ['preparing', 'playing', 'paused'].includes(nativePlayer.status.status));
}
/** Which build this is: shown in the update panel and written to logs and diagnostic packages. */
function buildIdentity(): Pick<LinkAppInfo, 'name' | 'version' | 'channel' | 'gitSha' | 'appId'> {
  return { name: app.getName(), version: buildVersion, channel: releaseChannel(app.isPackaged),
    gitSha: buildGitSha, appId: desktopPackage.build.appId };
}
function buildIdentityLine(): string {
  const identity = buildIdentity();
  return `${identity.name} ${identity.version} · ${releaseChannelLabel[identity.channel]} · 提交 ${identity.gitSha ?? '未知'} · ${identity.appId}`;
}
// Identifies programs Windows hides from a normal-privilege console, such as OBS run as administrator.
const identityHelper = processIdentityExecutable(app.isPackaged ? process.resourcesPath : undefined);
const locateLocalObs = (address: string): Promise<number | null> => findLocalObsPid(address, identityHelper);
const midiProbe = new WindowsMidiProbe(midiProbeExecutable(app.isPackaged ? process.resourcesPath : undefined));
const midiHealth = new WindowsMidiHealth(recheck => midiProbe.check(recheck));
app.once('will-quit', () => midiProbe.close());

const mediaDigests = new MediaDigestService(join(__dirname, 'media-digest-worker.cjs'));
app.once('will-quit', () => mediaDigests.close());
const projectService = new LinkProjectService(undefined, undefined, undefined, mediaDigests.digest);
const mediaImport = new EditorMediaImport(projectService);
const pixelVideoCache = join(app.getPath('userData'), 'pixel-video');
const projectDocuments = new ProjectDocumentService(undefined, pixelVideoCache);
const p1ProjectService = new P1ProjectService(projectService);

const mediaPreviewService = new MediaPreviewService(projectService);
const knownSecrets = new Set<string>();

async function bootstrap(): Promise<void> {
  reportMainProcessErrors(mainProcessErrorReporter(
    (message, details) => ipcLogger ? ipcLogger.record({ level: 'error', category: 'system', message, details, result: 'failed' }) : Promise.resolve(console.error(message, details)),
    message => sendToRenderer('link:main-process-error', message)));
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on('second-instance', () => {
    if (!mainWindow) restoreMainWindow?.();
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show(); mainWindow?.focus();
  });
  await app.whenReady();
  Menu.setApplicationMenu(null);
  const profileStore = new SecureProfileStore(app.getPath('userData'), safeStorage);
  const obs = new ObsWebSocketAdapter(join(app.getPath('documents'), '团播联动台', 'screenshots'), undefined, undefined,
    new ObsEditorPreview(join(app.getPath('documents'), '团播联动台', 'OBS预览'), locateLocalObs),
    new FileMaterialOwnLooks(join(app.getPath('userData'), 'link-integrations', 'obs-material-own-looks.json')),
    app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked', 'out', 'renderer', 'effect-textures')
      : join(__dirname, '../../src/renderer/public/effect-textures'),
    (address, timeoutMs) => confirmObsWindow(address, identityHelper, timeoutMs));
  const processManager = new ExternalProcessManager(new WindowsProcessTools(identityHelper), obs, id => {
    if (id === 'obs') checkObsStartupAllowed();
  });
  const integrationDetector = new WindowsIntegrationDetector(undefined, identityHelper);
  const logger = new LinkRunLogger(join(app.getPath('userData'), 'link-logs'), () => [...knownSecrets]);
  ipcLogger = logger;
  await logger.record({ level: 'info', category: 'system', message: `${buildIdentityLine()} 已启动`,
    details: { appVersion: buildVersion, ...buildIdentity(), packaged: app.isPackaged, platform: process.platform, arch: process.arch, windows: release(), versions: process.versions } })
    .catch((error: unknown) => dialog.showErrorBox('运行日志无法写入', error instanceof Error ? error.message : String(error)));
  // Earlier sessions' logs keep within 30 days and 200 MB, moved to the recycle bin like archives; this session's file stays.
  // shell.trashItem refuses an item the bin cannot take (a network path: rejected, file kept) and recycled local files from
  // both a desktop and an SSH session on the dev PC (checked 2026-10-24), so a cleanup does not become a permanent delete.
  void logger.pruneSessions(path => shell.trashItem(path)).then(async pruned => {
    if (pruned.length === 0) return;
    const bytes = pruned.reduce((sum, entry) => sum + entry.bytes, 0);
    await logger.record({ level: 'info', category: 'system', message: `已把 ${pruned.length} 个旧日志（${(bytes / 1024 / 1024).toFixed(1)} MB）移到回收站`,
      details: { expired: pruned.filter(entry => entry.reason === 'expired').length, overSize: pruned.filter(entry => entry.reason === 'over-size').length, bytes,
        files: pruned.slice(0, 300).map(entry => basename(entry.file)) } });
  }).catch(async (error: unknown) => {
    await logger.record({ level: 'warning', category: 'system', message: '旧日志没清理完，下次启动时再试', details: { error: error instanceof Error ? error.message : String(error) } });
  }).catch((error: unknown) => console.error('日志清理结果未能写入', error));
  app.on('child-process-gone', (_event, details) => {
    void logger.record({ level: 'error', category: 'device', device: 'Electron',
      message: `Electron ${details.type} 进程退出：${details.reason}，退出码 ${details.exitCode}`,
      result: 'failed' }).catch((error: unknown) => console.error('记录 Electron 子进程崩溃失败', error));
  });
  const updateManager = new LinkUpdateManager(
    buildVersion,
    app.isPackaged,
    (status) => sendToRenderer('link:update-status', status),
    { playbackActive: () => showRunning() || nativePlaybackActive(), license: () => readLicenseStatus(), releaseKeys: releasePublicKeys,
      log: (level, message) => { void logger.record({ level, category: 'system', device: '软件更新', message, result: level === 'info' ? 'succeeded' : 'failed' })
        .catch((error: unknown) => console.error('更新校验日志写入失败', error)); } }
  );
  registerIpc(profileStore, obs, processManager, logger, integrationDetector, updateManager);
  // Every 10 minutes the log gets each process's memory, CPU and handle count, so a long show can be followed afterwards.
  new ResourceMonitor({
    metrics: () => app.getAppMetrics(),
    extra: () => { const pid = nativePlayer?.status?.enginePid; return pid ? [{ pid, label: '播放引擎' }] : []; },
    handles: async pids => process.platform !== 'win32' ? new Map()
      : new Map((await readProcessIdentities(identityHelper, pids.slice(0, 64))).map(identity => [identity.pid, 'error' in identity ? null : identity.handleCount])),
    record: entry => logger.record(entry)
  }).start();
  void midiHealth.check().then((result) => logger.record({
    level: result === 'ready' ? 'info' : 'error', category: 'device', device: 'MIDI',
    message: midiHealthMessage(result), details: { result }
  })).catch((error: unknown) => console.error('MIDI 检测日志写入失败', error));
  handle('link:midi-recheck', async () => {
    const result = await midiHealth.check(true);
    await logger.record({ level: result === 'ready' ? 'info' : 'error', category: 'device', device: 'MIDI', message: midiHealthMessage(result), details: { result } });
    if (result !== 'ready') throw new Error(midiHealthMessage(result));
  });
  createMainWindow(obs, logger);
  // One check after startup settles; it only reports a new version, the operator downloads it.
  setTimeout(() => {
    if (quitFlowRunning || allowWindowClose) return;
    void updateManager.check('background').then(status => {
      if (status.phase === 'disabled' || status.phase === 'notConfigured') return;
      return logger.record({ level: status.phase === 'idle' ? 'warning' : 'info', category: 'system', device: '软件更新',
        message: status.installBlockedReason ? `${status.message}；${status.installBlockedReason}` : status.message,
        details: { currentVersion: status.currentVersion, availableVersion: status.availableVersion, releaseDate: status.releaseDate } });
    }).catch((error: unknown) => console.error('启动更新检查日志写入失败', error));
  }, 10_000);
  restoreMainWindow = () => {
    if (mainWindow || quitFlowRunning) return;
    allowWindowClose = false;
    createMainWindow(obs, logger);
  };

  // OBS connection changes are logged here, whether or not a window is open.
  let obsStatus = obs.getSnapshot().status;
  obs.subscribe((snapshot) => {
    sendToRenderer('link:obs-status', obsWithReconnect(snapshot));
    const entry = obsStatusLogEntry(obsStatus, snapshot);
    obsStatus = snapshot.status;
    if (entry) void logger.record({ ...entry, category: 'device', device: 'obs' }).catch((error: unknown) => console.error('OBS 连接状态日志未能保存', error));
  });
  obs.subscribeInventoryChanges(() => sendToRenderer('link:obs-inventory-changed', null));
  processManager.subscribe((snapshot) => sendToRenderer('link:process-status', snapshot));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) restoreMainWindow?.();
  });
  app.on('window-all-closed', () => {
    recordQuitStep('所有窗口已关闭');
    if (process.platform !== 'darwin' && (allowWindowClose || !quitFlowRunning)) app.quit();
  });
  runQuit = async (reason, finish) => {
    if (quitFlowRunning) { recordQuitStep('退出流程进行中，忽略重复请求', { reason }); return false; }
    if (audioDesk?.active) {
      dialog.showErrorBox('独立播放正在使用', '请先停止独立播放和录音，并等待文件处理完成');
      return false;
    }
    if (showRunning() || nativePlaybackActive()) {
      showRuntimeActiveExitWarning();
      return false;
    }
    quitFlowRunning = true;
    try {
      const decision = await unsavedChanges.resolve(reason);
      recordQuitStep('未保存修改已处理', { decision, reason });
      if (decision === 'cancelled') return false;
      discardOnQuit = decision === 'discarded';
      try { await obs.sources.discardPending(); }
      catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        recordQuitStep('OBS 临时来源未清理', { error: detail });
        const options: Electron.MessageBoxOptions = { type: 'warning', title: 'OBS 来源未清理',
          message: 'OBS 未确认移除正在添加的来源。仍然退出后，请在 OBS 里检查这些来源。',
          detail, buttons: ['返回软件', '仍然退出'], defaultId: 0, cancelId: 0, noLink: true };
        const decision = mainWindow && !mainWindow.isDestroyed() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
        if (decision.response !== 1) return false;
      }
      await lightingDesk?.stop(); deskMonitor?.close();
      await audioDesk?.close();
      await qlcWorkspace?.close();
      await madrixWorkspace?.close();
      await phosphorWorkspace?.close();
      return await runQuitFlow(profileStore, processManager, obs, finish);
    } finally {
      quitFlowRunning = false;
      // A cancelled quit keeps the edits, and their recovery copy, as they are.
      if (!allowWindowClose) discardOnQuit = false;
      if (allowWindowClose && BrowserWindow.getAllWindows().length === 0) app.quit();
    }
  };
  requestQuit = () => {
    void runQuit('quit', () => app.quit()).catch((error: unknown) => {
      recordQuitStep('退出流程失败', { error: error instanceof Error ? error.message : String(error) });
      dialog.showErrorBox('退出流程失败', error instanceof Error ? error.message : String(error));
    });
  };
  app.on('before-quit', (event) => {
    recordQuitStep('收到退出请求');
    if (allowWindowClose) return;
    event.preventDefault();
    requestQuit();
  });
}

function createMainWindow(obs: ObsWebSocketAdapter, logger: LinkRunLogger): void {
  const icon = process.platform === 'win32' ? join(__dirname, '../../build/icon.ico') : undefined;
  mainWindow = new BrowserWindow({
    width: 1540,
    height: 960,
    minWidth: 1180,
    minHeight: 720,
    title: `Luma · Tuanbo Link Console · ${process.pid}`,
    backgroundColor: '#14171e',
    ...(process.platform === 'win32' ? { backgroundMaterial: 'none' as const } : {}),
    frame: false,
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });
  mainWindow.setMenu(null);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isProductWebsiteUrl(url)) void shell.openExternal(url).catch((error: unknown) => {
      const message = `无法打开官网，请检查默认浏览器后重试。${error instanceof Error ? error.message : String(error)}`;
      dialog.showErrorBox('打开官网失败', message);
      void logger.record({ level: 'error', category: 'device', device: '官网', message, result: 'failed' })
        .catch((failure: unknown) => console.error('记录官网打开失败', failure));
    });
    return { action: 'deny' };
  });
  const window = mainWindow;
  let rendererReloadedAt = 0;
  // The page may reload itself and nothing else; what it held is released once a new page replaced it (window-page.ts).
  followWindowPage(mainWindow.webContents, { releaseMidi: () => midiPorts?.releaseWindow() ?? Promise.resolve(),
    failSaves: message => rendererSaves.failAll(message), releaseProgram: releaseGonePage, record: entry => logger.record(entry) });
  const hideNativeEditors = () => {
    void qlcWorkspace?.position('0', null).catch((error: unknown) => console.error('隐藏 QLC+ 窗口失败', error));
    void madrixWorkspace?.position('0', null).catch((error: unknown) => console.error('隐藏 MADRIX 窗口失败', error));
    void phosphorWorkspace?.position('0', null).catch((error: unknown) => console.error('隐藏 Phosphor 窗口失败', error));
  };
  mainWindow.webContents.on('did-navigate', hideNativeEditors);
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    hideNativeEditors();
    void midiPorts?.releaseWindow();
    // Nothing can be saved from a window that exited: the recovery copy holds the
    // edits and is offered when the project opens again, so quitting does not ask.
    rendererSaves.failAll('界面已退出，无法保存。未保存的修改已存进恢复副本，下次打开工程时可以恢复');
    if (documentState.dirty) recordQuitStep('界面已退出，未保存的修改以恢复副本为准');
    documentState = { ...documentState, dirty: false, consoleSynced: false };
    // A program that is playing runs in main and keeps its audio, timecode, OBS and
    // lighting outputs; the reloaded window takes it over. Anything else stops.
    void releaseGonePage().then(async kept => {
      if (kept) await logger.record({ level: 'warning', category: 'state', device: '播放器', ...(kept.itemId ? { itemId: kept.itemId } : {}),
        message: `界面已退出，节目在后台继续播放（${Math.floor(kept.positionMs / 1000)} 秒），界面重新加载后会接回控制` });
    }).catch((error: unknown) => {
      void logger.record({ level: 'error', category: 'device', device: '音频', message: `界面退出后停止音频失败：${String(error)}`, result: 'failed' })
        .catch((loggingError: unknown) => console.error('记录音频停止失败', loggingError));
    });
    void logger.record({ level: 'error', category: 'device', device: 'Electron',
      message: `界面进程意外退出：${details.reason}，退出码 ${details.exitCode}。崩溃记录在：${app.getPath('crashDumps')}`,
      result: 'failed' }).catch((error: unknown) => console.error('记录 Electron 界面崩溃失败', error));
    if (quitFlowRunning || details.reason === 'clean-exit' || window.isDestroyed()) return;
    // Reload once automatically. Another exit within a minute waits for the
    // operator, so a page that keeps failing cannot reload in a loop.
    if (Date.now() - rendererReloadedAt > 60_000) { rendererReloadedAt = Date.now(); window.webContents.reload(); return; }
    void dialog.showMessageBox(window, { type: 'error', title: '界面又退出了', noLink: true, defaultId: 0, cancelId: 1,
      message: '界面重新加载后不到一分钟又退出了，已停止自动重新加载。', buttons: ['重新加载界面', '暂不加载'] })
      .then(({ response }) => { if (response === 0 && !window.isDestroyed()) { rendererReloadedAt = Date.now(); window.webContents.reload(); } })
      .catch((error: unknown) => console.error('界面重新加载询问失败', error));
  });
  mainWindow.on('unresponsive', () => {
    void pixelWall?.release('界面没有响应，实灯试调已停止');
    rendererSaves.failAll('界面没有响应，这次没有保存。未保存的修改已存进恢复副本');
    void logger.record({ level: 'error', category: 'system', message: '界面无响应', result: 'failed' })
      .catch((error: unknown) => console.error('记录界面无响应失败', error));
  });
  mainWindow.on('responsive', () => {
    void logger.record({ level: 'info', category: 'system', message: '界面已恢复响应', result: 'succeeded' })
      .catch((error: unknown) => console.error('记录界面恢复失败', error));
  });
  const notifyVisibility = (): void => sendToRenderer('link:window-visible', Boolean(mainWindow?.isVisible() && !mainWindow.isMinimized()));
  mainWindow.on('minimize', notifyVisibility);
  mainWindow.on('restore', notifyVisibility);
  mainWindow.on('hide', notifyVisibility);
  mainWindow.on('show', notifyVisibility);
  // OBS matches native window titles. Keep this instance distinct across reloads.
  mainWindow.on('page-title-updated', (event) => event.preventDefault());

  if (!app.isPackaged) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.shift || input.meta || input.alt === input.control || input.key.toLowerCase() !== 'r') return;
      event.preventDefault();
      if (input.isAutoRepeat) return;
      if (runtimeActive || audioDesk?.active) {
        dialog.showMessageBoxSync(mainWindow!, {
          type: 'info', title: '刷新开发界面',
          message: '停止播放后再按 Ctrl+R 刷新。',
          buttons: ['知道了'], noLink: true
        });
        return;
      }
      void unsavedChanges.resolve('reload').then(async decision => {
        if (decision === 'cancelled') return;
        if (decision === 'discarded') await discardOpenDocumentRecovery();
        await obs.sources.discardPending();
        mainWindow?.webContents.reload();
      }).catch((error: unknown) => dialog.showErrorBox('刷新失败', error instanceof Error ? error.message : String(error)));
    });
  }

  mainWindow.webContents.session.setPermissionCheckHandler((_webContents, permission, _origin, details) => {
    // Chromium requires the audio-device visibility check to enumerate output
    // endpoints. Actual capture requests remain denied below.
    return permission === 'media' && details.mediaType === 'audio';
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    // Web MIDI stays denied: Chromium opens every MIDI port on the computer for as long as the page
    // uses MIDI, so single-client USB interfaces refused the playback engine and P1 (0.5.2, error 7).
    // The window's MIDI goes through main instead (link:midi-*), one port at a time.
    callback(permission === 'speaker-selection');
  });
  mainWindow.on('close', (event) => {
    recordQuitStep('窗口关闭请求');
    if (allowWindowClose) return;
    event.preventDefault();
    requestQuit();
  });
  mainWindow.on('closed', () => {
    void lightingDesk?.stop(); deskMonitor?.close();
    void pixelWall?.release('窗口已关闭，实灯试调已停止');
    rendererSaves.failAll('界面已关闭，无法保存。未保存的修改已存进恢复副本，下次打开工程时可以恢复');
    mainWindow = null;
  });

  const renderer = rendererSource(app.isPackaged, process.env.ELECTRON_RENDERER_URL);
  const effectsPage = process.argv.includes('--lighting-effects');
  if (renderer.kind === 'url') {
    const url = new URL(renderer.url);
    if (effectsPage) url.hash = 'lighting-effects';
    void mainWindow.loadURL(url.href);
  } else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), effectsPage ? { hash: 'lighting-effects' } : {});
}

function registerIpc(
  profileStore: SecureProfileStore,
  obs: ObsWebSocketAdapter,
  processManager: ExternalProcessManager,
  logger: LinkRunLogger,
  integrationDetector: WindowsIntegrationDetector,
  updateManager: LinkUpdateManager
): void {
  const projectAccess = new ProjectAccess(join(app.getPath('userData'), 'link-integrations', 'last-project.json'));
  registerAssetProtocol(projectAccess);
  const assetRelinkRequests = new AssetRelinkRequests({ projects: projectService, access: projectAccess });
  // Absolute paths the window may hand back: files the operator dropped, picked or chose in a
  // dialog, and programs a dialog or the detection found. Kept apart so a dropped file is no program.
  const chosenFiles = new ChosenPaths('这个文件不是通过联动台选择或拖入的');
  const chosenPrograms = new ChosenPaths('这个程序位置不是通过联动台选择或一键识别得到的');
  const chosenFolders = new ChosenPaths('这个启动文件夹不是通过联动台选择的');
  // The preload reports the path of each real File the operator dropped or picked; a window cannot
  // send this message itself, and a File it makes up has no path.
  ipcMain.removeAllListeners('link:file-chosen');
  ipcMain.on('link:file-chosen', (event, pathValue: unknown) => {
    const path = z.string().min(1).max(32_768).safeParse(pathValue);
    if (mainWindow && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame && path.success) { chosenFiles.choose(path.data); return; }
    void logger.record({ level: 'warning', category: 'system', message: '拒绝来源不明的文件选择记录' }).catch((error: unknown) => console.error('文件选择记录日志未能保存', error));
  });
  /** Recovery copies are named by a project the main process approved, or by none (unnamed). */
  const requireApprovedOrUnnamed = (projectPath: string | null): void => { if (projectPath !== null) projectAccess.requireApproved(projectPath); };
  /** A window's playback request names the song or media files of the project it shows. */
  const checkObsFiles = async (request: NativeObsPrepare): Promise<void> => {
    await projectAccess.assetFiles(request.projectPath, [request.snapshot, request.nextFiles?.snapshot].flatMap(snapshot => snapshot
      ? [...snapshot.assets.map(asset => asset.relativePath), ...snapshot.item.referenceAudio ? [snapshot.item.referenceAudio.relativePath] : []] : []));
  };
  // Setup, inventory and connection checks have no song owner. A logging error must not change their result.
  const obsSetupLog = pictureLogWriter(logger, (error, notice) => {
    console.error('OBS 操作日志写入失败', error);
    sendToRenderer('link:main-process-error', notice);
  });
  const nativeSeek = new ObsNativeSeek(locateLocalObs, {
    position: (name, position, restart) => obs.mediaScenes.positionWithWebSocket(name, position, restart),
    selected: async () => {
      await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', message: 'OBS 未加载定位组件，本次连接使用 OBS 自带的媒体控制并核对位置' });
    }
  });
  const programObsListeners = new Set<(status: import('@tb/schema').NativeObsStatus) => void>();
  // Advisories and repeated warnings already recorded in this run, so each is a warning only once (firstTimeWarning).
  const seenNotices = new Set<string>();
  const obsPreload = new NativeObsPreloadPool({
    authorize: async request => {
      await authorizeProduct('link:native-obs-prepare', request);
      if (nativePlaybackActive() || nativeObs?.busy) throw new ObsPreloadRefused('正在播放时不能准备另一个节目');
      await nativeObs?.stop();
      if (nativePlaybackActive()) throw new ObsPreloadRefused('音频已经在准备了，不能再单独准备节目');
    },
    create: (request, positionMs, music) => createNativeObsOutputs(request, { obs, projects: projectService, media: mediaPreviewService,
      profiles: profileStore, seek: nativeSeek, logger, seenNotices,
      // A stopped song's last frame, which this song's decoders take over (R14); nativeObs is set below.
      held: { decoders: () => nativeObs?.heldDecoders() ?? new Map<string, string>(), takeOver: (name, reuse) => nativeObs?.takeOver(name, reuse) ?? Promise.resolve() },
      logFailure: (outputs, error) => {
        console.error('画面运行日志写入失败', error);
        nativeObs?.refreshNotice(outputs);
      },
      // A P1 follow's song: P1 plays the music, no music item of ours goes into OBS.
      standbyAudio: music ? () => nativePlayer?.standbyCapture(request.projectPath, request.snapshot.item.id) ?? Promise.resolve(null) : null,
      audioIdentity: music ? () => { if (!nativePlayer) throw new Error('音频还没准备好'); return nativePlayer.audioCaptureIdentity; } : null }, positionMs),
    // Logged once and shown in red on the song playing; nativeObs is set just below, before any preparation runs.
    report: failure => nativeObs?.report(failure)
  });
  nativeObsPreload = obsPreload;
  nativeObs = new NativeObsHost({
    audio: () => nativePlayer?.status ?? null,
    outputs: (request, positionMs, assertCurrent, source) => obsPreload.take(request, positionMs, assertCurrent, source === null),
    prepareNextFiles: async (request, assertCurrent, source) => {
      if (!request.nextFiles) return;
      const started = performance.now();
      await prepareNextObsFiles(request, { projects: projectService, media: mediaPreviewService }, assertCurrent);
      assertCurrent();
      // A P1 follow's next song: P1 plays its music, no music item of ours (as `outputs`).
      const decoderPrepared = await obs.preparePlaybackMedia(() => obsPreload.prepareNext(request, assertCurrent, source === null));
      await obsSetupLog.record({ level: 'info', category: 'preflight', device: '后台画面', projectId: request.snapshot.projectId,
        itemId: request.nextFiles.snapshot.item.id, message: decoderPrepared ? '下一个节目的画面已准备好' : '下一个节目的文件已准备好，共用的来源等当前节目结束后交接', result: 'succeeded',
        details: { elapsedMs: performance.now() - started, decoderPrepared } });
    },
    cancelNextFiles: sessionId => obsPreload.cancelNext(sessionId),
    changed: status => { sendToRenderer('link:native-obs-status', status); for (const listener of programObsListeners) listener(status); },
    recovered: entry => { void logger.record({ ...entry, category: 'device', device: 'obs' }).catch((error: unknown) => console.error('画面恢复日志写入失败', error)); },
    error: message => { void logger.record({ level: 'error', category: 'device', device: '后台画面', message, result: 'failed',
      details: { requests: obs.getRequestDiagnostics() } })
      .catch((error: unknown) => console.error('后台画面日志写入失败', error)); }
  });
  const obsRequests = new NativeObsRequests(nativeObs, value => authorizeProduct('link:native-obs-prepare', value));
  editorPreviewPicture = new EditorPreviewPicture(nativeObs, async request => {
    await authorizeProduct('link:native-obs-prepare', request);
    await checkObsFiles(request);
  }, () => {
    const show = showState?.current();
    if (show && show.phase !== 'idle' && show.source !== 'preview') holdForShow(showGateNow, 'editor.preview');
  });
  handle('link:editor-preview-picture', (_event, value: unknown) => editorPreviewPicture!.control(value), 'listener');
  handle('link:native-obs-preload', (_event, value: unknown) => obsPreload.preload(value, checkObsFiles), 'listener');
  handle('link:native-obs-preload-cancel', (_event, value: import('@tb/schema').NativeObsStop) => obsPreload.cancel(value));
  handle('link:native-obs-prepare', (_event, value: unknown) => obsRequests.prepare(value, checkObsFiles), 'listener');
  handle('link:native-obs-stop', (_event, value: unknown) => obsRequests.stop(value));
  handle('link:native-obs-status', () => nativeObs?.status ?? null);
  // OBS back, by the operator or by itself (R7, design 01 §4.7): the song's picture is restored at the current position,
  // playing or paused (NativeObsHost), and the selected song's picture is prepared again.
  const recoverNativeObs = async (): Promise<void> => {
    nativeProgramHost?.controller.obsReconnected();
    await nativeObs?.reconnected();
  };
  let obsConnected = obs.getSnapshot().status === 'connected';
  obs.subscribe(state => {
    const reconnected = state.status === 'connected' && !obsConnected;
    obsConnected = state.status === 'connected';
    if (reconnected) void recoverNativeObs().catch((error: unknown) => { void logger.record({ level: 'error', category: 'device', device: '后台画面',
      message: `OBS 已重新连接，但画面恢复失败：${String(error)}`, result: 'failed' }).catch((failure: unknown) => console.error('画面恢复日志写入失败', failure)); });
    if (state.status === 'connected') return;
    nativeObs?.disconnect(state.error || 'OBS 已断开');
    // After the song is told OBS is gone: a loss nobody asked for is reconnected by itself.
    obsReconnector?.observe(state);
    void obsPreload.close().catch((error: unknown) => { void logger.record({ level: 'error', category: 'device', device: '后台画面', message: `关闭节目准备失败：${String(error)}`, result: 'failed' })
      .catch((failure: unknown) => console.error('节目预备清理日志写入失败', failure)); });
  });
  const engineExecutable = app.isPackaged ? join(process.resourcesPath, 'playback-engine/tblink-playback.exe')
    : process.env.TBLINK_PLAYBACK_ENGINE_EXE ?? join(__dirname, '../../../../tools/playback-engine/bin/tblink-playback.exe');
  const midiPortQuery = new NativeDeviceQuery(engineExecutable);
  const midiPortBroker = new MidiPortBroker({
    authorize: () => authorizeOutput(),
    list: async recheck => {
      const result = await midiHealth.check(recheck);
      if (result !== 'ready') throw new Error(midiHealthMessage(result));
      if (recheck) await midiPortQuery.reopenForPreparation();
      return midiPortQuery.read();
    },
    // The editor previews send a whole lighting state at once.
    createOutput: failed => new NativeMidiOutput(engineExecutable, failed, 256),
    createInput: (receive, failed, invalid, idle) => new NativeMidiInput(engineExecutable, receive, failed, invalid, idle),
    emit: event => sendToRenderer('link:midi-event', event),
    log: (level, message) => { void logger.record({ level, category: 'device', device: 'MIDI', message, result: level === 'info' ? 'succeeded' : 'failed' })
      .catch((error: unknown) => console.error('MIDI 日志写入失败', error)); }
  });
  midiPorts = midiPortBroker;
  handle('link:midi-ports', (_event, value: unknown) => midiPortBroker.listPorts(midiPortListRequestSchema.parse(value).recheck));
  // Opening checks the license itself; sending and closing need a port it opened.
  handle('link:midi-open', async (_event, value: unknown) => {
    const request = midiPortOpenSchema.parse(value);
    return { version: 1 as const, handle: await midiPortBroker.open(request.direction, request.portName) };
  }, 'listener');
  // Messages go out in the order they arrive: nothing is awaited before the broker queues one.
  handle('link:midi-send', (_event, value: unknown) => { const request = midiPortSendSchema.parse(value); return midiPortBroker.send(request.handle, request.bytes); }, 'listener');
  handle('link:midi-close', (_event, value: unknown) => midiPortBroker.close(midiPortHandleSchema.parse(value).handle), 'listener');
  const player = (): NativePlayerService => {
    if (nativePlayerShutdown) throw new Error('音频引擎正在关闭，这次操作没有执行。请等它关完再试');
    if (heldEngine) {
      // Read the engine process now: gone, a new engine may open; still there, none opens beside it (0.5.9 S6). This
      // runs when the operator asks for playback, not on a timer.
      // Gone: the timecode port it held is let go here, before the new engine claims it; the audio file and the next
      // song's preparation follow, and what cannot go is logged and shown by the old service itself.
      const leftover = heldEngine.player.releaseExited();
      if (!leftover) throw new Error(`上一首的音频引擎还没退出：${heldEngine.reason}。联动台不会强制结束它，等它退出后再按播放`);
      void leftover;
      if (nativePlayer === heldEngine.player) nativePlayer = null;
      heldEngine = null;
    }
    if (!nativePlayer) {
      if (!ffmpegPath) throw new Error('FFmpeg 音频解码组件未安装');
      let lastClockBoundary = '', lastReadyBoundary = '';
      // Each preparation's steps go into one 正式音频准备完成 entry; only a slow step is recorded as it happens.
      const slowAudioStep = (step: string, ms: number): void => {
        void logger.record({ level: 'info', category: 'system', device: '音频', message: `音频准备较慢：${step} 用了 ${(ms / 1000).toFixed(1)} 秒`, details: { ms: Math.round(ms) } })
          .catch((error: unknown) => console.error('正式音频计时日志写入失败', error));
      };
      const audioSteps = new PreparationSteps(slowAudioStep);
      const measured = (phase: string, elapsedMs: number): void => audioSteps.add(phase, elapsedMs);
      nativePlayer = new NativePlayerService({
        loadMasterVolume: async () => (await profileStore.loadProfile())?.internalPlayer?.masterVolume ?? 100,
        checkDeviceHealth: async (...args) => {
          const result = await midiHealth.check(...args);
          if (result !== 'ready') throw new Error(midiHealthMessage(result));
        },
        executable: engineExecutable,
        reserveMidiOutput: (name, release) => midiPortBroker.reserveStandby(name, release),
        claimMidiOutput: name => midiPortBroker.claimFormal(name, '时间码'),
        // Logged through `error` already (audioErrorLog); shown in red here, or in the next window (0.5.9 S6).
        closeFault: message => programFaults.closeFailed(message, null),
        cache: new NativeAudioCache(join(app.getPath('userData'), 'native-audio-streams'), ffmpegPath.replace('app.asar', 'app.asar.unpacked'), undefined, undefined, measured,
          (message, details) => { void logger.record({ level: 'warning', category: 'system', device: '音频', message, details }).catch((error: unknown) => console.error('音频缓存日志写入失败', error)); }),
        resolveAudio: (projectPath, relativePath) => projectService.resolveReferenceAudio(projectPath, relativePath),
        changed: (status, qpc100ns) => {
          const clock = clockFromNativeStatus(status, qpc100ns);
          nativeObs?.observe(clock); nativeProgramHost?.observe(status, clock); nativePlayerUi.publish(status);
          if (obs.getSnapshot().status === 'connected') obs.vj.observeAudio(status, error => {
            const message = `VJ 声控未能更新：${toUserErrorReason(error)}`;
            obs.vj.reportCueFault(message);
            void logger.record({ level: 'error', category: 'device', device: 'VJ', message, result: 'failed' })
              .catch((failure: unknown) => console.error('VJ 声控日志未能写入', failure));
          });
          const readyBoundary = `${status.sessionId}:${status.generation}`;
          if (status.status === 'ready' && readyBoundary !== lastReadyBoundary) {
            lastReadyBoundary = readyBoundary;
            const steps = audioSteps.take();
            void logger.record({ level: 'info', category: 'system', device: '音频', itemId: status.itemId, message: '音频已准备好',
              details: { playbackSessionId: status.sessionId, generation: status.generation, totalMs: steps.reduce((sum, step) => sum + step.ms, 0), steps } })
              .catch((error: unknown) => console.error('正式音频准备日志写入失败', error));
          }
          if (qpc100ns && qpc100ns !== '0' && (status.status === 'playing' || status.status === 'ended')) {
            const boundary = `${status.sessionId}:${status.generation}:${status.status}`;
            if (boundary !== lastClockBoundary) {
              lastClockBoundary = boundary;
              void logger.record({ level: 'info', category: 'state', device: '音频', itemId: status.itemId,
                message: status.status === 'playing' ? '声卡已开始输出' : '声卡已播到曲尾',
                details: { playbackSessionId: status.sessionId, generation: status.generation, positionMs: status.positionMs, qpc100ns, enginePid: status.enginePid } })
                .catch((error: unknown) => console.error('正式音频边界日志写入失败', error));
            }
          }
        },
        beforeControl: request => {
          const picture = nativeObs?.interrupt(request); nativeProgramHost?.interrupt(request);
          if (request.kind === 'stop' || request.kind === 'seek' && picture !== 'retained') void obsPreload.cancelNext(request.sessionId)
            .catch((error: unknown) => { void logger.record({ level: 'error', category: 'device', device: '后台画面',
              message: `清理下一个节目的准备失败：${String(error)}`, result: 'failed' })
              .catch((failure: unknown) => console.error('节目预备清理日志写入失败', failure)); });
        },
        measured,
        // The next song prepared ahead writes its own entry with its own steps (下一首的音频已提前准备好).
        measuredAhead: aheadAudioLog(slowAudioStep, entry => logger.record(entry)),
        // error keeps the steps a failed preparation got through; preloadError (the next song's) leaves them.
        ...audioErrorLog(audioSteps, entry => logger.record(entry)),
        recovered: report => { void logger.record({ level: 'warning', category: 'device', device: '音频', ...(nativePlayer?.status ? { itemId: nativePlayer.status.itemId } : {}),
          message: `时间码中断 ${(report.durationMs / 1000).toFixed(1)} 秒后已恢复（${report.portName}）：从当前播放位置继续发送，中断期间的时间码不补发`,
          result: 'succeeded', details: report }).catch((error: unknown) => console.error('正式音频日志写入失败', error)); },
        // A dropout or a refused timecode send this song carried on from, or the one that reached its limit (2026-11-10 decision 2).
        recovery: ({ result, message, itemId, positionMs, code }) => { void logger.record({ level: result.outcome === 'limit' ? 'error' : 'warning', category: 'device',
          device: result.channel === 'mtc' ? '时间码' : '音频', itemId, message, result: result.outcome === 'limit' ? 'failed' : 'succeeded',
          details: { channel: result.channel, row: result.row, count: result.count, limit: result.limit, atLimit: result.atLimit, positionMs, ...(code === undefined ? {} : { code }) } })
          .catch((error: unknown) => console.error('正式音频日志写入失败', error)); }
      });
    }
    return nativePlayer;
  };
  handle('link:native-player-devices', (_event, value: unknown) => {
    const { scope, recheck } = nativeDeviceQueryRequestSchema.parse(value);
    return player().devices(scope, recheck);
  });
  const midiCheck = new NativeMidiCheckService(engineExecutable, () => showRunning() || nativePlaybackActive(), undefined,
    name => midiPortBroker.claimFormal(name, '接口检查'));
  if (includesPixelDesk) {
    const pixelRelay = new PixelRelay(message => {
      void logger.record({ level: 'error', category: 'device', device: '灯箱', message, result: 'failed' })
        .catch((error: unknown) => console.error('灯箱转发日志写入失败', error));
    });
    app.once('will-quit', () => pixelRelay.stop());
    handle('link:pixel-relay-start', async () => {
      const config = (await requireProfile(profileStore)).pixelRelay;
      if (!config) throw new Error('请先保存灯箱电脑的转发设置');
      const gate = showGateNow('connections.check');
      if (gate.kind === 'wait') throw new Error(gate.message);
      const status = await pixelRelay.start(config);
      await logger.record({ level: 'info', category: 'device', device: '灯箱', message: `已开启灯箱转发 ${config.source} → ${config.receiver}，起始域 ${config.universe}，共 ${config.universes} 个域`, result: 'succeeded' });
      return status;
    });
    handle('link:pixel-relay-status', () => pixelRelay.status());
    handle('link:pixel-relay-stop', async () => {
      const status = pixelRelay.stop();
      await logger.record({ level: 'info', category: 'device', device: '灯箱', message: `已停止灯箱转发，收到 ${status.received} 包，转发 ${status.forwarded} 包`, result: 'succeeded' });
      return status;
    });
  }
  lightingDesk = new DeskOutput({
    read: () => nativeProgram?.deskSource() ?? null, gate: () => showGateNow('desk.configure'),
    pixel: async () => includesPixelDesk ? (await requireProfile(profileStore)).pixelDestination : undefined,
    monitor: showDeskMonitor,
    log: (message, failed) => { void logger.record({ category: 'device', level: failed ? 'error' : 'info', device: '软件控台', message }).catch(console.error); }
  });
  handle('link:desk-control', (_event, input: unknown) => lightingDesk!.control(input, () => authorizeProduct('link:desk-control', input)), 'listener');
  handle('link:desk-listen', (_event, input: unknown) => listenWithModel(input));
  handle('link:desk-plan', (_event, input: unknown) => arrangeWithModel(input));
  handle('link:desk-nodes', (_event, input: unknown) => lightingDesk!.withNodes(
    check => deskNodes(input, check), () => authorizeProduct('link:desk-nodes', input)
  ), 'listener');
  if (includesPixelDesk) {
    let videoImport: AbortController | null = null;
    app.once('will-quit', () => videoImport?.abort());
    handle('link:pixel-fonts', () => listPixelFonts());
    handle('link:pixel-video-cancel', () => videoImport?.abort());
    handle('link:pixel-video-import', async (_event, value: unknown) => {
      const request = pixelVideoImportSchema.parse(value);
      chosenFiles.require(request.path);
      if (videoImport) throw new Error('请等待正在导入的视频完成，或先取消导入');
      videoImport = new AbortController();
      try { return await importPixelVideo(pixelVideoCache, request.path, request.width, request.height, videoImport.signal); }
      finally { videoImport = null; }
    });
    const shownVideoDocument = (): string | null => {
      const path = documentState.projectPath;
      if (path) projectAccess.requireShown(path);
      return path;
    };
    pixelWall = new PixelWallAudition({
      assertStopped: () => holdForShow(showGateNow, 'editor.preview'),
      prepare: async assertCurrent => {
        await authorizeOutput();
        const destination = (await requireProfile(profileStore)).pixelDestination;
        if (!destination) throw new Error('请先在灯箱输出设置中保存接收器地址');
        assertCurrent();
        await nativeProgramHost?.releasePixelsForAudition();
        return destination;
      },
      output: fail => new PixelProgramOutput(fail, pixelVideoCache, shownVideoDocument() ?? undefined),
      ended: event => {
        const page = mainWindow?.webContents;
        if (page && !page.isDestroyed() && !page.isCrashed()) sendToRenderer('link:pixel-wall-ended', event);
      },
      report: (message, failed) => { void logger.record({ level: failed ? 'error' : 'info', category: 'device', device: '灯箱', message })
        .catch((error: unknown) => console.error('实灯试调日志写入失败', error)); }
    });
    // Starting checks the license before acquiring the wall. Frames require that session; stopping is always available.
    handle('link:pixel-current-output', async (_event, value: unknown) => {
      const slice = pixelOutputSliceSchema.parse(value);
      const audition = await pixelWall?.readOutput(slice);
      if (audition) return { source: 'audition', frame: audition };
      const host = nativeProgramHost;
      const frame = await host?.readPixelOutput(slice);
      return frame && host === nativeProgramHost ? { source: 'program', frame } : null;
    }, 'listener');
    handle('link:pixel-wall-control', (_event, value: unknown) => pixelWall!.control(pixelWallControlSchema.parse(value)), 'listener');
    handle('link:pixel-video-keep', async (_event, value: unknown) => {
      const video = pixelVideoSchema.parse(value);
      const path = shownVideoDocument();
      if (path) await collectVideo(pixelVideoCache, path, video);
    });
    handle('link:pixel-video-frame', async (_event, value: unknown) => {
      const { video, frame } = pixelVideoReadSchema.parse(value);
      return readPixelVideo(pixelVideoCache, video, frame, shownVideoDocument());
    });
    handle('link:pixel-video-collect', async (_event, value: unknown) => {
      const path = linkFilePathSchema.parse(value);
      chosenFiles.require(path);
      if (extname(path).toLowerCase() !== '.tblamp') throw new Error('请选择灯箱素材文件');
      if ((await stat(path)).size > maxPixelMaterialFileBytes) throw new Error('灯箱素材文件超过 64 MB');
      const { material } = pixelMaterialFileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      for (const video of pixelMaterialVideos(material)) await collectVideo(pixelVideoCache, path, video);
      return material;
    });
    handle('link:pixel-video-export', async (_event, value: unknown) => {
      const material = pixelMaterialSchema.parse(value);
      const encoded = JSON.stringify({ version: 1, material });
      if (Buffer.byteLength(encoded) > maxPixelMaterialFileBytes) throw new Error('灯箱素材超过 64 MB。请减少图片或文字图层后再导出');
      const result = await dialog.showSaveDialog(mainWindow!, { title: '导出视频灯效与配套素材', defaultPath: safeFileName(material.name) + '.tblamp',
        filters: [{ name: '灯箱素材', extensions: ['tblamp'] }] });
      if (result.canceled || !result.filePath) return false;
      for (const video of pixelMaterialVideos(material)) await saveVideo(pixelVideoCache, result.filePath, video, shownVideoDocument() ?? undefined);
      await writeFileAtomically(result.filePath, encoded);
      return true;
    });
    handle('link:pixel-output-check', async () => {
      const destination = (await requireProfile(profileStore)).pixelDestination;
      if (!destination) throw new Error('请先在灯箱输出设置中保存接收器地址');
      try {
        const route = await checkPixelRoute(destination);
        await logger.record({ level: 'info', category: 'device', device: '灯箱', message: `灯箱发送网卡 ${route.localAddress} → ${route.address}${route.relay ? `，灯箱电脑已回应，收到 ${route.relay.received} 包，转发 ${route.relay.forwarded} 包至 ${route.relay.receiver}` : ''}`, result: 'succeeded' });
        return route;
      } catch (error) {
        await logger.record({ level: 'error', category: 'device', device: '灯箱', message: String(error), result: 'failed' });
        throw error;
      }
    });
  }
  handle('link:native-midi-check', async (_event, value: import('@tb/schema').NativeMidiCheck) => {
    try {
      await midiCheck.check(value);
      await logger.record({ level: 'info', category: 'device', device: 'midi', message: `已试开并释放 Windows MIDI 接口：${value.portName}（没有发送时间码）`, result: 'succeeded' });
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'midi', message: error instanceof Error ? error.message : String(error), result: 'failed' });
      throw error;
    }
  });
  handle('link:native-player-status', () => nativePlayer?.status ?? null);
  const playbackRequests = new NativePlaybackRequests(player, (channel, value) => authorizeProduct(channel, value));
  handle('link:native-player-prepare', (_event, value: unknown) => playbackRequests.prepare(value, async request => {
    await projectAccess.assetFiles(request.projectPath, [request.snapshot, request.nextSnapshot].flatMap(snapshot => snapshot ? [snapshot.audio.relativePath] : []));
  }), 'listener');
  handle('link:native-player-control', (_event, value: unknown) => playbackRequests.control(value), 'listener');
  const enforcement = z.literal('required').parse(licenseConfig.enforcement);
  const localTestAccess = __TBLINK_LOCAL_TEST_ACCESS__ && localTestAccessEnabled(app.isPackaged,
    process.env.TBLINK_LOCAL_TEST_ACCESS, existsSync(join(app.getAppPath(), '.local-test-access')));
  const readMachineCode = createLicenseMachineCodeReader();
  const getLocalTestStatus = async () => localTestLicenseStatus(await readMachineCode());
  let licenseService: Promise<LicenseService> | undefined;
  const getLicenseService = (): Promise<LicenseService> => {
    licenseService ??= readMachineCode().then(async machineCode => {
      const service = new LicenseService(app.getPath('userData'), machineCode, licensePublicKeys, Date.now, {
        serverUrl: licenseConfig.serverUrl, enforcement, credentials: profileStore
      });
      const status = await service.status();
      await logger.record({ level: status.state === 'active' ? 'info' : 'error', category: 'system', device: '授权',
        message: `启动授权校验：${licenseStateLabel[status.state]}，${status.message}`, result: status.state === 'active' ? 'succeeded' : 'failed',
        details: licenseLogDetails(status) });
      return service;
    });
    return licenseService;
  };
  const getLicenseStatus = async () => localTestAccess ? getLocalTestStatus() : (await getLicenseService()).status();
  handle('link:license-status', getLicenseStatus);
  readLicenseStatus = getLicenseStatus;
  let licenseChanging = false;
  const licenseAccess = new LicenseAccess(getLicenseStatus);
  const licenseGate: LicenseGate = { access: licenseAccess, changing: () => licenseChanging };
  releaseRendererRuntime = async () => {
    // Only release close protection after every owned output acknowledged stop.
    await licenseAccess.setActive(false);
    runtimeActive = false;
  };
  authorizeOutput = async () => {
    if (licenseChanging) throw new Error('授权操作还没完成，请稍后再试');
    await licenseAccess.requireOutput();
    if (licenseChanging) throw new Error('正在更换授权，请完成后再试');
  };
  authorizeProduct = (channel, value) => authorizeRequest(licenseGate, channel, value);
  handle('link:license-require-output', () => authorizeOutput());
  const desk = new AudioDeskService({
    root: join(app.getPath('userData'), 'audio-desk'), engine: engineExecutable, ports: midiPortBroker,
    ffmpeg: ffmpegPath?.replace('app.asar', 'app.asar.unpacked') ?? '',
    authorize: () => authorizeOutput(), check: () => holdForShow(showGateNow, 'editor.preview'),
    emit: result => sendToRenderer('link:audio-desk-event', result),
    log: message => recordIpcFailure('link:audio-desk', 0, new Error(message))
  });
  audioDesk = desk;
  handle('link:audio-desk', (_event, value: unknown) => desk.request(value, request => authorizeProduct('link:audio-desk', request)), 'listener');
  const changeOnlineLicense = async (code?: string) => {
    if (showRunning() || licenseChanging) throw new Error('请先停止播放，并等上一个授权操作完成');
    licenseChanging = true;
    const action = code === undefined ? '联网验证授权' : '输入激活码激活';
    try {
      const service = await getLicenseService();
      const result = code === undefined ? await service.refreshOnline() : await service.activateCode(code);
      await logger.record({ level: 'info', category: 'system', device: '授权', message: `${action}成功：${result.message}`, result: 'succeeded', details: licenseLogDetails(result) });
      return result;
    } catch (error) {
      // The reason names the cause (network, rejection, clock); it never contains the activation code.
      await logger.record({ level: 'error', category: 'system', device: '授权', message: `${action}失败：${error instanceof Error ? error.message : String(error)}`, result: 'failed' });
      throw error;
    } finally { licenseChanging = false; }
  };
  handle('link:license-activate-code', (_event, value: unknown) => changeOnlineLicense(z.string().max(64).parse(value)));
  handle('link:license-refresh-online', () => changeOnlineLicense());
  const purchases = new PurchaseService(licenseConfig.serverUrl, profileStore, url => shell.openExternal(url), fetch, Date.now,
    async id => (await getLicenseService()).renewalAuthorization(id));
  handle('link:purchase-catalog', () => purchases.catalog());
  handle('link:purchase-list', () => purchases.list());
  handle('link:purchase-create', (_event, value: unknown) => purchases.create(value));
  handle('link:purchase-refresh', (_event, value: unknown) => purchases.refresh(z.string().uuid().parse(value)));
  handle('link:purchase-open-payment', (_event, value: unknown) => purchases.openPayment(z.string().uuid().parse(value)));
  handle('link:purchase-copy-code', async (_event, localId: unknown, licenseId: unknown) => {
    clipboard.writeText(await purchases.code(z.string().uuid().parse(localId), z.string().uuid().parse(licenseId)));
  });
  handle('link:license-export-request', async () => {
    const status = await (await getLicenseService()).status();
    const result = await dialog.showSaveDialog(mainWindow!, { title: '导出本机授权申请', defaultPath: '团播联动台-授权申请.json', filters: [{ name: '授权申请', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    await writeFileAtomically(result.filePath, JSON.stringify(licenseRequestSchema.parse({ version: 1, product: 'tuanbo-link-console', machineCode: status.machineCode }), null, 2));
    return true;
  });
  handle('link:license-import', async () => {
    if (showRunning() || licenseChanging) throw new Error('请先停止播放，并等授权操作完成后再更换授权');
    licenseChanging = true;
    try {
      const result = await dialog.showOpenDialog(mainWindow!, { title: '导入本机授权', properties: ['openFile'], filters: [{ name: '团播联动台授权', extensions: ['tbllicense'] }] });
      const file = result.filePaths[0];
      if (result.canceled || !file) return null;
      if ((await stat(file)).size > 16384) throw new Error('授权文件太大，请确认选的是正确的文件');
      const token = await readFile(file, 'utf8');
      if (showRunning()) throw new Error('正在播放，请停止后再导入授权');
      const status = await (await getLicenseService()).activate(token);
      await logger.record({ level: 'info', category: 'system', device: '授权', message: '已导入本机授权', result: 'succeeded', details: licenseLogDetails(status) });
      return status;
    } finally { licenseChanging = false; }
  });
  // The local onPC data directory comes only from the folder dialog or the detection below.
  const ma2DataDirectory = new Ma2DataDirectory(join(app.getPath('userData'), 'link-integrations', 'ma2-data-directory.json'));
  const ma2DataRoot = process.env.ProgramData && join(process.env.ProgramData, 'MA Lighting Technologies', 'grandma');
  const ma2Connections = new Ma2Connections(showGateNow, directory => ma2DataDirectory.require(directory));
  const recordMa2DataDirectory = async (directory: string, how: string): Promise<string> => {
    await ma2DataDirectory.choose(directory);
    await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: `已${how}本机 onPC 数据目录：${directory}`, result: 'succeeded' });
    return directory;
  };
  handle('link:ma2-data-directory', () => ma2DataDirectory.current());
  handle('link:pick-ma2-data-directory', async () => {
    const selected = await dialog.showOpenDialog(mainWindow!, { title: '选择 MA2 onPC 数据目录', properties: ['openDirectory'] });
    const directory = selected.filePaths[0];
    if (selected.canceled || !directory) return null;
    return recordMa2DataDirectory(directory, '选择');
  });
  const detectOnpcDirectory = async (): Promise<string> => {
    if (!ma2DataRoot) throw new Error('无法读取 ProgramData 位置，请点“选择”手动指定 onPC 数据目录');
    const onpc = (await integrationDetector.detect()).applications.ma2;
    return detectMa2DataDirectory(ma2DataRoot, onpc?.version ?? null);
  };
  handle('link:detect-ma2-data-directory', async () => recordMa2DataDirectory(await detectOnpcDirectory(), '识别'));
  const loopMidiService = new LoopMidiService();
  // Changing a Windows adapter needs the operator's answer to the main process's own dialog.
  const ma2NetworkSetup = new Ma2NetworkSetup(join(app.getPath('userData'), 'ma2-network-addresses.json'), async change => {
    const { response } = await dialog.showMessageBox(mainWindow!, { type: 'warning', title: '修改网卡地址', noLink: true, buttons: ['确认修改', '取消'], defaultId: 1, cancelId: 1,
      message: change.action === 'add' ? `为网卡「${change.adapterName}」增加地址 ${change.address}/${change.prefix}？` : `从网卡「${change.adapterName}」移除联动台添加的地址 ${change.address}/${change.prefix}？`,
      detail: `用于连接控台 ${change.host}。网卡：${change.adapterDescription}。Windows 可能还会请求管理员确认。` });
    return response === 0;
  });
  const ma2Network = new Ma2NetworkManager(app.getPath('userData'), profileStore, showGateNow, ma2PluginLua, host => ma2NetworkSetup.connectionAddress(host), async (host, peers) => {
    if (!isLocalMa2Address(host)) return;
    const profile = await profileStore.loadProfile();
    if (!profile?.ma2) return;
    const selected = await processManager.refresh('ma2', processConfiguration(profile, 'ma2'));
    if (selected.pid === null) throw new Error('选择的 MA2 onPC 还没运行，请先点“一键连接”');
    await assertMa2ConnectionOwner(selected.pid, peers, () => readTcpOwners(identityHelper, peers.map(peer => peer.remotePort)));
  }, async (host, port) => {
    if (!isLocalMa2Address(host)) return;
    const profile = await profileStore.loadProfile();
    if (!profile?.ma2) return;
    const selected = await processManager.refresh('ma2', processConfiguration(profile, 'ma2'));
    if (selected.pid === null) throw new Error(`本机 MA2 onPC 没有运行，没有尝试登录 ${host}:${port}。请先点“一键连接”启动 onPC，或在 MA2 设置里检查控台地址。`);
    const started = performance.now();
    const outcome = await waitForMa2Listener(selected.pid, port, profile.ma2.startupTimeoutMs, async port => {
      const owners = await readTcpOwners(identityHelper, [port]);
      return owners.filter(row => row.remotePort === 0).map(row => row.pid);
    });
    if (outcome === 'waited') await logger.record({ level: 'info', category: 'device', device: 'MA2', result: 'succeeded',
      message: `MA2 onPC 远程端口 ${port} 已就绪`, details: { pid: selected.pid, waitedMs: Math.round(performance.now() - started) } });
  }, (level, message) => {
    void logger.record({ level, category: 'device', device: 'MA2', message }).catch((error: unknown) => console.error('MA2 连接提示日志未能保存', error));
  }, undefined, midiPortBroker);
  const ma2Reads = new Map<string, { senderId: number; controller: AbortController; passive: boolean }>();
  const hasForegroundRead = (): boolean => Array.from(ma2Reads.values()).some(read => !read.passive);
  ma2Network.setCueDeletionProjectReader(path => projectService.open(path));
  const ma2ConsoleBackups = new Ma2ConsoleBackups(join(app.getPath('userData'), 'link-integrations', 'ma2-console-backups.json'), showGateNow,
    message => logger.record({ level: 'warning', category: 'device', device: 'MA2', message, result: 'failed' }));
  ma2Network.setConsoleBackups(ma2ConsoleBackups);
  const ma2ConsoleKey = (request: { dataDirectory: string; network?: import('@tb/schema').Ma2NetworkTarget | undefined }): string => request.network ? `${request.network.host}:${request.network.port}` : `onPC ${request.dataDirectory}`;
  const beginMa2Read = (event: IpcMainInvokeEvent, id?: string, passive = false): { signal: AbortSignal; report: ((progress: Ma2ReadProgressUpdate) => void) | undefined; finish: () => void } => {
    if (id && ma2Reads.has(id)) throw new Error('读取任务编号重复');
    const controller = new AbortController();
    if (id) ma2Reads.set(id, { senderId: event.sender.id, controller, passive });
    return { signal: controller.signal,
      report: id ? progress => { if (!controller.signal.aborted && !event.sender.isDestroyed()) event.sender.send('link:ma2-read-progress', ma2ReadProgressSchema.parse({ id, ...progress })); } : undefined,
      finish: () => { if (id) ma2Reads.delete(id); }
    };
  };
  handle('link:ma2-read-cancel', (event, value: unknown) => {
    const id = z.string().uuid().parse(value);
    const read = ma2Reads.get(id);
    if (read?.senderId === event.sender.id) read.controller.abort(new Error(MA2_READ_CANCELLED));
  });
  const ma2Discovery = new Ma2DiscoveryService();
  handle('link:ma2-network-setup-state', () => ma2NetworkSetup.state());
  handle('link:ma2-network-setup-plan', (_event, value: unknown) => ma2NetworkSetup.plan(ma2NetworkSetupRequestSchema.parse(value)));
  handle('link:ma2-network-setup-apply', async (_event, value: unknown) => { holdForShow(showGateNow, 'ma2.networkSetup'); await ma2NetworkReady; ma2Network.disconnect(); return ma2NetworkSetup.apply(z.string().uuid().parse(value)); });
  handle('link:ma2-network-setup-restore', async (_event, value: unknown) => { holdForShow(showGateNow, 'ma2.networkSetup'); await ma2NetworkReady; ma2Network.disconnect(); return ma2NetworkSetup.restore(z.string().uuid().parse(value)); });
  app.once('will-quit', () => ma2Discovery.cancel());
  handle('link:ma2-discover', async () => {
    await ma2NetworkReady; holdForShow(showGateNow, 'ma2.discover');
    const result = await ma2Discovery.search(ma2Network.status().profiles ?? []);
    await logger.record({ level: result.hosts.some(host => host.identity === 'ma2') ? 'info' : 'warning', category: 'device', device: 'MA2', message: `自动发现完成：找到 ${result.hosts.filter(host => host.identity === 'ma2').length} 台控台，另有 ${result.hosts.filter(host => host.identity === 'candidate').length} 个地址需要确认`, details: { hosts: result.hosts, ranges: result.ranges, warnings: result.warnings } });
    return result;
  });
  handle('link:ma2-discovery-cancel', () => ma2Discovery.cancel());
  handle('link:ma2-start-reading', async (_event, value: unknown) => { await ma2NetworkReady; await ma2Network.startReading(ma2NetworkTargetSchema.parse(value)); });
  handle('link:ma2-capabilities', async () => { await ma2NetworkReady; return ma2Network.checkCapabilities(showGateNow('ma2.check')); });
  const ma2NetworkReady = ma2Network.initialize();
  const ma2Audition=new Ma2AuditionService(ma2Network,state=>sendToRenderer('link:ma2-audition-state',state));
  ma2Network.setBeforeConnectionChange(()=>ma2Audition.beforeConnectionChange());
  stopAuditionForQuit=async()=>{
    if(!ma2Audition.status().targets.length)return;
    const result=await ma2Audition.stop();
    await logger.record({level:result.phase==='failed'?'error':'info',category:'operator',device:'MA2',message:'退出前停止本次灯光试听',details:{targets:result.targets}});
    if(result.phase==='failed')throw new Error('试听没能停止，请在灯光工作台查看没停下的目标，处理后再退出。');
  };
  handle('link:ma2-audition-play',async(_event,payload:unknown)=>{
    const request=ma2AuditionRequestSchema.parse(payload);await ma2NetworkReady;
    try{await ma2Audition.play(request);await logger.record({level:'info',category:'operator',device:'MA2',message:'灯光试听指令已发送',details:{action:request.action}});}
    catch(error){await logger.record({level:'error',category:'device',device:'MA2',message:String(error),result:'failed'});throw error;}
  });
  handle('link:ma2-audition-control',async(_event,payload:unknown)=>{
    const request=ma2AuditionControlSchema.parse(payload);
    if(request.action==='status')return ma2Audition.status();
    if(request.action==='acknowledge-closed'){
      const target=ma2Audition.status().targets.find(value=>value.id===request.targetId);
      if(!target?.connectionChanged||target.state!=='failed')throw new Error('旧连接记录已变化，请刷新后查看');
      const label=target.action.target==='sequence'?`序列 ${target.action.sequence}`:`执行器 ${target.action.executor}`;
      const answer=await dialog.showMessageBox(mainWindow!,{type:'warning',title:'确认原控台输出',message:`你已在原控台确认 ${label} 停下了吗？`,detail:`原连接：${target.network.host}:${target.network.port}。确认它已经停下后再清除记录。这个操作不会发送关灯指令。`,buttons:['取消','已确认停止，清除记录'],defaultId:0,cancelId:0,noLink:true});
      if(answer.response!==1)return ma2Audition.status();
      const result=ma2Audition.acknowledgeClosed(request.targetId);
      await logger.record({level:'warning',category:'operator',device:'MA2',message:'操作员确认原控台目标已停止，清除旧连接试听记录（未发送指令）',details:{target}});
      return result;
    }
    if(request.action==='stop-console'){
      try{
        const result=await ma2Audition.stopConsole(()=>ma2Network.stopConsoleCues());
        const pending = result.phase === 'failed';
        await logger.record({level:pending?'warning':'info',category:'operator',device:'MA2',message:pending?'当前控台已停止，仍有试听目标待确认':'已停止控台 Cue 并核对各页执行器',details:{audition:result.phase,remaining:result.targets.length}});
        return result;
      }catch(error){
        await logger.record({level:'error',category:'operator',device:'MA2',message:'停止控台 Cue 未完成',details:{reason:error instanceof Error?error.message:String(error)}});
        throw error;
      }
    }
    const result=await ma2Audition.stop();await logger.record({level:result.phase==='failed'?'error':'info',category:'operator',device:'MA2',message:result.phase==='failed'?'试听没能停止':'试听关闭指令已发送',details:{targets:result.targets}});return result;
  });
  app.once('will-quit', () => ma2Network.disconnect());
  const getMa2Connection = async (request: { dataDirectory: string; network?: import('@tb/schema').Ma2NetworkTarget | undefined }) => {
    await ma2NetworkReady;
    return request.network ? ma2Network.get(request.network) : ma2Connections.get(request.dataDirectory);
  };
  const sendMa2Cue = async (payload: unknown, stillOwed?: () => boolean): Promise<void> => {
    await ma2NetworkReady;
    const request = ma2PlaybackRequestSchema.parse(payload);
    try {
      const queue = stillOwed ? await ma2Network.playPendingOff(request, stillOwed) : await ma2Network.playCue(request);
      if (!queue) return;
      await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: request.action.action === 'off' ? 'MA2 关灯指令已发送' : 'MA2 Cue 网络指令已发送', result: 'succeeded', details: { action: request.action, queue } });
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'MA2', message: String(error), result: 'failed' });
      throw error;
    }
  };
  handle('link:ma2-play-cue', (_event, payload: unknown) => sendMa2Cue(payload));
  handle('link:ma2-play-cancel', (_event, sessionId: unknown) => { if (typeof sessionId !== 'string' || !/^[a-f0-9-]{36}$/i.test(sessionId)) throw new Error('无效的灯光会话'); ma2Network.cancelPlayback(sessionId); });
  handle('link:ma2-network-status', async () => { await ma2NetworkReady; return ma2Network.status(); });
  const stageService=new Ma2StageService(purpose=>{
    const local=ma2Network.stageConnection(purpose);
    if (!ma2DataRoot) throw new Error('没有找到 onPC 安装目录');
    return {...local,directory:()=>detectMa2DataDirectory(ma2DataRoot,local.version)};
  },join(app.getPath('userData'),'stage-layouts'),message=>{void logger.record({level:'warning',category:'device',device:'MA2',message}).catch(console.error);});
  handle('link:desk-stage', (_event, raw: unknown) => lightingDesk!.withNodes(async check => {
    const request = deskStageRequestSchema.parse(raw);
    if (request.kind === 'files') return deskStageSnapshotSchema.parse(readDeskStageFiles(request.xml));
    await ma2NetworkReady;
    check();
    try {
      const stage = deskStageSnapshotSchema.parse(await ma2Network.readDeskStage(request.kind, stageService, check));
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: '已读取软件控台灯位',
        details: { show: stage.show, model: stage.model?.show, fixtures: stage.inventory.fixtures.length } });
      check();
      return stage;
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'MA2', message: String(error), result: 'failed' });
      throw error;
    }
  }, () => authorizeProduct('link:desk-stage', raw)), 'listener');
  handle('link:ma2-stage-live-rig', async () => { await ma2NetworkReady; return stageService.readLiveRig(); });
  if (includesAiLighting && ma2Network.songLighting) {
    const songs = ma2Network.songLighting;
    const ma3dPreview = new Ma3dWindowPreview();
    handle('link:ma3d-preview-frame', (_event, first: unknown) => {
      if (typeof first !== 'boolean') throw new Error('舞台预览请求无效');
      return first ? ma3dPreview.open() : ma3dPreview.frame();
    });
    handle('link:ma2-song-light-stage', async (_event, value: unknown) => {
      await ma2NetworkReady;
      try { return await songs.readSongLightStage(songStageSourceSchema.parse(value)); }
      catch (error) {
        await logger.record({ level:'error', category:'device', device:'MA2', message:String(error), result:'failed' });
        throw error;
      }
    });
    handle('link:ma2-create-song-lights', async (_event, value: unknown) => {
      await ma2NetworkReady;
      try {
        const material = await songs.createSongLights(lightingSongSourceSchema.parse(value));
        await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: '已核对歌曲灯光素材', result: 'succeeded',
          details: { show: material.show, sequence: material.sequence, cues: material.cues.length } });
        return material;
      } catch (error) {
        await logger.record({ level: 'error', category: 'device', device: 'MA2', message: String(error), result: 'failed' });
        throw error;
      }
    });
  }
  handle('link:ma2-selected-light-library', async () => {
    await ma2NetworkReady;
    if (!ma2DataRoot) throw new Error('没有找到 onPC 安装目录，请检查本机安装的 grandMA2 onPC。');
    return installedFactoryEffects(ma2DataRoot, ma2Network.status());
  });
  handle('link:ma2-preset-material', async (_event, input: unknown) => {
    await ma2NetworkReady;
    const request = presetMaterialRequestSchema.parse(input);
    ma2Network.get(request.network);
    return stageService.createPresetMaterial(request);
  });
  handle('link:ma2-selected-light-prepare', async () => { await ma2NetworkReady; await stageService.prepareSelected(); });
  handle('link:ma2-selected-light-coverage', async (_event, requirements) => {
    await ma2NetworkReady;
    return stageService.selectedCoverage(effectRequirementsSchema.parse(requirements));
  });
  handle('link:ma2-selected-light-preview', async (_event, input: unknown) => {
    const started = performance.now();
    await ma2NetworkReady;
    const request = selectedLightRequestSchema.parse(input);
    const programmer = request.destination === 'programmer';
    let applied = started;
    try {
      const result = await stageService.previewSelected(request, () => { applied = performance.now(); });
      const finished = performance.now();
      await logger.record({ level: 'info', category: 'operator', device: 'MA2',
        message: programmer ? '已向控台发送效果供微调' : '控台已确认预设试听',
        result: 'succeeded', details: { effect: request.effect, applyMs: Math.round(applied - started),
          releaseMs: Math.round(finished - applied), elapsedMs: Math.round(finished - started), ...result } });
      return result;
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'MA2',
        message: (programmer ? '发送控台微调效果失败：' : '控台预设试听失败：') + String(error), result: 'failed' });
      throw error;
    }
  });
  handle('link:ma2-selected-light-save', (_event, input: unknown) => stageService.saveSelected(selectedCueSaveSchema.parse(input)));
  if (includesAiLighting) {
    handle('link:ma2-stage-rig-preview', (_event, input: unknown) => stageService.previewRigEffect(rigEffectRequestSchema.parse(input)));
    handle('link:ma2-stage-pick', async () => {
      const choice = await dialog.showOpenDialog(mainWindow!, {
        title: '选择现场 grandMA2 Show', properties: ['openFile'], filters: [{ name: 'grandMA2 Show', extensions: ['gz'] }],
      });
      if (choice.canceled || !choice.filePaths[0]) return null;
      const path = requireStageShowPath(choice.filePaths[0]);
      chosenFiles.choose(path);
      return path;
    });
    handle('link:ma2-stage-open', async (_event, source: unknown) => {
      await ma2NetworkReady;
      if (source === 'verified') return stageService.continueVerifiedShow();
      const path = linkFilePathSchema.parse(source);
      chosenFiles.require(path);
      return stageService.open(path);
    });
    handle('link:ma2-stage-perastage', (_event, token: unknown) =>
      stageService.openPerastage(z.string().uuid().parse(token), app.getPath('documents')));
    const modelPreparation = new LightingModelPreparation(app.isPackaged
      ? join(process.resourcesPath, 'lighting-model/prepare-lighting-model.ps1')
      : join(__dirname, '../../../../scripts/prepare-lighting-model.ps1'));
    handle('link:lighting-model-status', () => modelPreparation.status());
    handle('link:lighting-model-prepare', () => {
      holdForShow(showGateNow, 'lighting.plan');
      return modelPreparation.prepare();
    });
    const intentModel = new LightingIntentModel();
    handle('link:ma2-stage-plan-lighting', (_event, input: unknown) => {
      holdForShow(showGateNow, 'lighting.plan');
      return intentModel.plan(lightingBriefSchema.parse(input));
    });
    handle('link:ma2-stage-save',(_event,input:unknown)=>stageService.save(stageSaveSchema.parse(input)));
    handle('link:ma2-stage-calibrated',(_event,input:unknown)=>stageService.acceptCalibration(stageCalibrationSchema.parse(input)));
    handle('link:ma2-stage-identify',(_event,input:unknown)=>stageService.identifyRow(stageIdentifySchema.parse(input)));
    handle('link:ma2-stage-rig-tempo', (_event, raw: unknown) => { const input = musicTempoSchema.parse(raw); return stageService.setMusicTempo(input.id, input.bpm); });
    handle('link:ma2-stage-material', (_event, token:unknown) => stageService.readSavedMaterial(z.string().uuid().parse(token)));
  }
  handle('link:ma2-stage-identify-read',(_event,id:unknown)=>stageService.readIdentification(z.string().uuid().parse(id)));
  handle('link:ma2-stage-stop', (_event, input: unknown) => stageService.stopIdentification(stageStopRequestSchema.parse(input)));
  handle('link:ma2-current-show', async () => { await ma2NetworkReady; return ma2Network.currentShow(); });
  // The program's lighting Off and its running state, as the license rules want them (program-license.ts).
  const programOutputs = programLicense(licenseGate, { ready: ma2NetworkReady, status: () => ma2Network.status(), send: sendMa2Cue },
    error => { void logger.record({ level: 'warning', category: 'state', device: 'P1 跟随', message: `开始跟随 P1 时授权没有通过：${toUserErrorReason(error)}。之后的每一首歌照常检查授权`, result: 'failed' })
      .catch((recordError: unknown) => console.error('P1 跟随的授权日志未能保存', recordError)); });
  const lightsOff = new LightingOffService({ console: programOutputs.network,
    resending: count => { void logger.record({ level: 'warning', category: 'device', device: 'MA2', message: `控台重新连上了，补发 ${count} 条还没确认的关灯指令` })
      .catch((error: unknown) => console.error('关灯补发日志未能保存', error)); },
    failed: (message, song) => programFaults.closeFailed(message, { level: 'error', category: 'device', device: 'MA2', ...(song ? { itemId: song.itemId } : {}), message, result: 'failed' }),
    // M8: only on a web remote session already connected; nothing logs in for it.
    readBack: (network, executors) => ma2Network.live().readBack(network, executors),
    verified: results => {
      for (const { level, message, song } of lightingReadBackLogs(results)) {
        void logger.record({ level, category: 'device', device: 'MA2', ...(song ? { itemId: song.itemId } : {}), message })
          .catch((error: unknown) => console.error('关灯读回日志未能保存', error));
      }
    } });
  lightingOff = lightsOff;
  // What the read-back found, for the status details: sent when it changed.
  let lightingOffCheck = JSON.stringify(lightsOff.check());
  lightsOff.onChanged(() => {
    const check = lightsOff.check(), text = JSON.stringify(check);
    if (text === lightingOffCheck) return;
    lightingOffCheck = text;
    sendToRenderer('link:lighting-off-check', check);
  });
  handle('link:lighting-off-check-get', () => lightsOff.check());
  app.once('will-quit', () => lightsOff.close());
  // Off only: never refused for license (license-access.ts publicCalls).
  handle('link:lighting-off', (_event, value: unknown) => lightsOff.receive(value));
  const vjLaunchSequence = new Map<VjDeck, number>();
  let vjIntent = 0;
  const resolveVjClip = async <T extends Pick<VjLaunch, 'projectPath' | 'relativePath' | 'label'>>(asset: T): Promise<T & { path: string }> => {
    await projectAccess.assetFiles(asset.projectPath, [asset.relativePath]);
    const path = projectService.resolveMediaAsset(asset.projectPath, asset.relativePath);
    if (!(await stat(path)).isFile()) throw new Error(`VJ 素材「${asset.label}」文件读不了，请在工程里找回素材`);
    return { ...asset, path };
  };
  const resolveVjRegionAssets = async (media: readonly VjRegionMedia[] = []): Promise<Map<string, ResolvedVjRegionAsset>> =>
    new Map((await Promise.all(media.map(resolveVjClip))).map(asset => [asset.assetId, asset]));
  const ensureVjAccess = async (): Promise<void> => {
    await authorizeOutput();
    if (obs.getSnapshot().status !== 'connected') throw new Error('请先连接本机 OBS，再切换 OBS 混合画面');
    const profile = await requireProfile(profileStore);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(profile.obs.webSocketUrl).hostname)) throw new Error('播放工程素材需要连接同一台电脑的 OBS');
  };
  let displayRevision = 0;
  const checkStageDisplays = (): void => {
    const revision = ++displayRevision;
    if (obs.getSnapshot().status !== 'connected' || !obs.vj.snapshot().outputs.some(output => output.confirmed)) return;
    void obs.readProjectorDisplays().then(displays => {
      if (revision === displayRevision) obs.vj.checkDisplays(displays);
    }).catch((error: unknown) => {
      if (revision === displayRevision) obs.vj.reportCueFault('无法核对舞台显示器：' + (error instanceof Error ? error.message : String(error)));
    });
  };
  screen.on('display-removed', checkStageDisplays);
  screen.on('display-added', checkStageDisplays);
  screen.on('display-metrics-changed', checkStageDisplays);
  app.once('will-quit', () => {
    screen.off('display-removed', checkStageDisplays);
    screen.off('display-added', checkStageDisplays);
    screen.off('display-metrics-changed', checkStageDisplays);
  });
  const drops = new PhosphorDropBridge(offer => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    if ('placement' in offer) { sendToRenderer('link:phosphor-drop', offer); return; }
    const pt = screen.screenToDipPoint(offer), bounds = mainWindow.getContentBounds(), zoom = mainWindow.webContents.getZoomFactor();
    sendToRenderer('link:phosphor-drop', { id: offer.id, x: (pt.x - bounds.x) / zoom, y: (pt.y - bounds.y) / zoom });
  }, error => { void logger.record({ level: 'error', category: 'device', device: 'VJ', message: error.message }); });
  const vjParent = () => mainWindow!.getNativeWindowHandle().readBigUInt64LE().toString();
  const columns = new PhosphorColumns(drops, () => phosphorWorkspace!.position(vjParent(), null, true),
    key => sendToRenderer('link:phosphor-edited', key), () => {
      void rendererSaves.request().then(result => {
        if (result.status === 'failed') sendToRenderer('link:phosphor-error', result.message);
      }).catch((error: unknown) => logger.record({ level: 'error', category: 'device', device: 'VJ', message: String(error) }));
    });
  const vjControl = new VjStageControl(manual => obs.vj.setManual(manual), song => obs.vj.setSong(song),
    async (targets, current, projectId, scope, positionMs, paused) => {
      await authorizeOutput();
      if (current()) await columns.locate(targets, current, projectId, scope, positionMs, paused);
    });
  handle('link:phosphor-capture', (_event, value: unknown) => columns.capture(z.string().uuid().parse(value)));
  const phosphor = async (column: number, current: () => boolean, layer?: string, projectId?: string) => {
    await authorizeOutput();
    await columns.trigger(column, current, layer, projectId);
    if (current()) await logger.record({ level: 'info', category: 'device', device: 'VJ', message: 'VJ 已选中第 ' + column + (layer ? ' 列片段，图层 ' + layer : ' 列') });
  };
  handle('link:phosphor-screens', async (_event, value: unknown) => {
    const request = phosphorScreenRequestSchema.parse(value);
    const kind = request.action.kind;
    try {
      if (kind === 'open' || kind === 'identify') await authorizeOutput();
      return await columns.screens(request, () => {
        if (request.sessionId !== documentState.sessionId) throw new Error('当前工程已切换，请重新选择显示器。');
        if (kind !== 'read' && kind !== 'close') holdForShow(showGateNow, 'settings.devices');
      });
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'VJ', message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  });
  handle('link:phosphor-media', async (_event, value: unknown) => {
    const input = phosphorMediaSchema.parse(value);
    if (input.sessionId !== documentState.sessionId || input.projectPath !== documentState.projectPath) throw new Error('当前工程已切换，未添加大屏素材。');
    const asset = await resolveVjClip(input);
    return columns.placeMedia(input.sessionId, asset.path, asset.label);
  });
  handle('link:phosphor-columns', async () => (await columns.inspect()).columns);
  handle('link:phosphor-trigger', (_event, value: unknown) => {
    const target = phosphorTargetSchema.parse(value);
    return phosphor(target.column, () => true, target.layer);
  });
  const resolveVjGroup = async (launch: VjGroupLaunch) => {
    const [assets, regionAssets, displays] = await Promise.all([
      Promise.all(launch.clips.map(resolveVjClip)), resolveVjRegionAssets(launch.assets),
      launch.screens?.length ? obs.readProjectorDisplays() : Promise.resolve(null)
    ]);
    const bindings = displays ? (await obs.vj.readSetup(() => Promise.resolve(displays))).outputs : [];
    const outputs = displays ? launch.screens?.map(screen => ({ ...vjScreenTarget(screen, displays, bindings),
      regionOffsets: launch.regionOffsets?.filter(offset => offset.screen === screen.index) })) : [];
    return { assets, outputs, regionAssets };
  };
  const warmVj: LaunchVjMedia = async (launch, current) => {
    if (!current()) return;
    await ensureVjAccess();
    if ('clips' in launch) {
      const { assets, outputs, regionAssets } = await resolveVjGroup(launch);
      if (current()) await obs.vj.warm(assets, launch.mix, current, outputs, regionAssets);
    } else {
      const asset = await resolveVjClip(launch);
      if (current()) await obs.vj.warm([asset], undefined, current);
    }
  };
  const switchVjMedia: LaunchVjMedia = async (launch, passIsCurrent, editCanvas = false) => {
    if (!passIsCurrent()) return obs.vj.snapshot();
    const intent = ++vjIntent;
    if ('clips' in launch) {
      vjLaunchSequence.clear();
      const current = () => passIsCurrent() && intent === vjIntent;
      await ensureVjAccess();
      const { assets, outputs, regionAssets } = await resolveVjGroup(launch);
      return obs.vj.launchGroup(assets, launch.mix, current, outputs, regionAssets, editCanvas);
    }
    vjLaunchSequence.set(launch.deck, intent);
    const current = () => passIsCurrent() && vjLaunchSequence.get(launch.deck) === intent;
    await ensureVjAccess();
    return obs.vj.launch(await resolveVjClip(launch), current, editCanvas);
  };
  let switching: Promise<unknown> = Promise.resolve();
  const launchVjMedia: LaunchVjMedia = async (launch, current, editCanvas) => {
    const started = performance.now();
    const label = 'clips' in launch ? launch.clips.map(clip => clip.label).join('、') || '屏幕布局' : launch.label;
    const record = (message: string, failed: boolean) => {
      void logger.record({ level: failed ? 'error' : 'info', category: 'device', device: 'VJ', message,
        details: { elapsedMs: Math.round(performance.now() - started), label } })
        .catch((error: unknown) => console.error('大屏切换日志写入失败', error));
    };
    try {
      const operation = switching.then(() => switchVjMedia(launch, current, editCanvas));
      switching = operation.then(() => undefined, () => undefined);
      const state = await operation;
      record(current() ? 'OBS 已处理舞台画面切换' : '较早的舞台切换已取消', false);
      return state;
    } catch (error) {
      record('大屏切换失败：' + (error instanceof Error ? error.message : String(error)), true);
      throw error;
    }
  };
  nativeProgram = new NativeProgramService((project, request, callbacks) => {
    // A channel that cannot join (OBS, timecode) repeats song after song until fixed: a warning the first time, then info.
    const notice = (message: string, itemId: string | null): void => {
      void logger.record({ level: firstTimeWarning(seenNotices, message), category: 'state', device: '播放器', projectId: project.projectId,
        ...(itemId ? { itemId } : {}), message }).catch((error: unknown) => console.error('后台节目提示日志未能保存', error));
    };
    const host = new NativeProgramHost(project, request.projectPath, request.revision, {
      vjControl, warmVj, phosphor, launchVj: launchVjMedia,
      vjFault: message => obs.vj.reportCueFault(message),
      pixelVideoCache,
      releasePixelAudition: () => pixelWall?.release('节目已接管灯箱，实灯试调已停止') ?? null,
      executable: app.isPackaged ? join(process.resourcesPath, 'playback-engine/tblink-playback.exe')
        : process.env.TBLINK_PLAYBACK_ENGINE_EXE ?? join(__dirname, '../../../../tools/playback-engine/bin/tblink-playback.exe'),
      audio: () => nativePlayer?.status ?? null, deskRanges: () => ma2Network.playbackRanges(), authorize: () => authorizeOutput(), configuration: () => callbacks.configuration(),
      claimMidiOutput: (name, owner) => midiPortBroker.claimFormal(name, owner),
      midiOutputs: async () => (await player().devices('all', true)).midiOutputs,
      preciseSeeking: () => callbacks.configuration().preciseSeeking, changed: state => callbacks.changed(state),
      midiChanged: state => { if (state.state === 'running' || state.state === 'ready') callbacks.cueChanged(state.currentCueId); },
      midiRecovered: (report, itemId) => {
        void logger.record(actionMidiRecoveredEntry(report, project.projectId, itemId))
          .catch((error: unknown) => console.error('动作 MIDI 恢复日志未能保存', error));
      },
      obsChanged: state => { if (state.state === 'running' || state.state === 'ready') callbacks.cueChanged(state.currentCueId); }, notice,
      closedFault: (message, itemId, kind) => callbacks.closedFault(message, itemId, kind),
      retargetPicture: value => obsRequests.retarget(value),
      api: {
        selectNativeAudio: (path, snapshot, device, port) => snapshot ? player().selectAudio(path, snapshot, device, port) : nativePlayer?.selectAudio(path, null) ?? Promise.resolve(),
        pictureConnected: () => obs.getSnapshot().status === 'connected',
        retainPlayingPicture: (picture, itemId, generation) => nativeObs?.retainPlayingPicture(picture, itemId, generation) ?? false,
        prepareNativePlayback: value => playbackRequests.prepare(value), controlNativePlayback: value => playbackRequests.control(value),
        getNativePlaybackDevices: scope => player().devices(scope), prepareNativeObs: value => obsRequests.prepare(value),
        stopNativeObs: value => obsRequests.stop(value), preloadNativeObs: value => obsPreload.preload(value),
        cancelNativeObsPreload: value => obsPreload.cancel(value),
        // The next song while one is held (0.5.9 S8b): beside the song's own audio and picture, never through their controls.
        prepareNextNativePlayback: value => playbackRequests.next(value), prepareNextNativeObs: value => obsRequests.next(value),
        onNativeObsStatus: listener => { programObsListeners.add(listener); return () => { programObsListeners.delete(listener); }; }
      },
      lighting: lightsOff
    });
    nativeProgramHost = host;
    return { controller: host.controller, close: async () => {
      // Its stopped songs' last frames go with it (R14), also when the program did not close cleanly.
      try { await host.close(); } finally { await nativeObs?.close(host.controller.sessionId); }
      if (nativeProgramHost === host) nativeProgramHost = null;
    },
      // Read from the engine itself after this close failed (0.5.9 S6): no engine left, or one that is not sounding.
      engineStopped: () => !(nativePlayer?.engineSounding() ?? false) };
  }, event => sendToRenderer('link:native-program-event', event), () => authorizeOutput(), programOutputs.runningChanged, programFaults);
  // A plugin that waited for the show to stop is installed when it has (M5).
  showState = new ShowStateService(nativeProgram, show => {
    if (showGateNow('editor.preview').kind === 'wait') void pixelWall?.release('节目已接管，实灯试调已停止');
    sendToRenderer('link:show-state', show); ma2Network.showChanged();
  }, lightsOff);
  handle('link:show-state-get', () => showState!.current());
  handle('link:show-activity', (_event, value: unknown) => { showState!.report(value); });
  // P1 followed in the main process (0.5.9 P3f): everything of it is wired in p1-follow-wiring.ts.
  const follow = wireP1Follow({ handle: (channel, listener) => handle(channel, listener), send: sendToRenderer, broker: midiPortBroker,
    executable: engineExecutable, authorize: () => authorizeOutput(), midiOutputs: async () => (await player().devices('all', true)).midiOutputs,
    checkFiles: async (projectPath, project) => { await projectAccess.assetFiles(projectPath, projectFileReferences(project).map(file => file.relativePath)); },
    lights: lightsOff, faults: programFaults, record: entry => logger.record(entry), showChanged: () => showState?.p1Changed(),
    vjControl, warmVj, phosphor, launchVj: launchVjMedia, vjFault: message => obs.vj.reportCueFault(message),
    running: running => programOutputs.followRunningChanged(running), pool: () => nativeObsPreload, picture: () => nativeObs });
  p1Follow = follow;
  showState.followP1({ input: () => follow.showInput() });
  // Session registration captures cancellation synchronously; output adapters
  // validate and authorize every actual audio, OBS, MIDI and lighting request.
  handle('link:native-program-open', async (_event, value: unknown) => {
    const attachment = await nativeProgram!.open(value, async (projectPath, project) => {
      await projectAccess.assetFiles(projectPath, projectFileReferences(project).map(file => file.relativePath));
    });
    // The program is taken over already: a log that cannot be written must not leave the window without the answer.
    if (attachment !== 'opened') void logger.record({ level: 'warning', category: 'state', device: '播放器',
      message: `重新加载的界面已接回后台播放的节目${attachment === 'outdated' ? '；界面里的工程和正在播放的版本不同，正在播的这首照原样播完，之后的歌按界面里的工程播' : ''}` })
      .catch((error: unknown) => console.error('接回后台节目的日志未能保存', error));
    return attachment;
  }, 'listener');
  handle('link:native-program-control', (_event, value: unknown) => nativeProgram!.control(value), 'listener');
  // A newer version of the page's project (0.5.9 S7): kept in memory, no output starts from it, so no license is asked.
  handle('link:native-program-document', (_event, value: unknown) => nativeProgram!.document(value, async (projectPath, files) => {
    await projectAccess.assetFiles(projectPath, files);
  }), 'listener');
  handle('link:ma2-export-plugin', async (_event, payload: unknown) => {
    if (payload !== undefined) {
      try {
        const target = ma2PluginInstallSchema.parse(payload);
        const result = await installMidiPlugin(target, ma2MidiFiles(ma2PluginLua, ma2PluginXml, ma2MidiLua, ma2MidiSetup), {
          guard: () => holdForShow(showGateNow, 'ma2.connect'), manager: ma2Network, localDirectory: detectOnpcDirectory,
          selectDrive: async () => {
            let reason = '';
            try {
              const drive = await singleUsbDrive();
              if (drive) return drive;
            } catch (error) {
              reason = '自动识别失败，';
              await logger.record({ level: 'warning', category: 'operator', device: 'MA2', message: reason + String(error), result: 'failed' });
            }
            const picked = await dialog.showOpenDialog({ title: reason + '选择 U 盘最外层，将写入 gma2 下的 plugins 文件夹', properties: ['openDirectory'] });
            return picked.canceled ? null : picked.filePaths[0] ?? null;
          },
          confirm: async message => (await dialog.showMessageBox(mainWindow!, {
            type: 'warning', title: '安装 MIDI 插件到控台', message, noLink: true, defaultId: 0, cancelId: 0,
            detail: '请确认控台已停播且打开的是测试副本。将写入插件文件并导入两个空闲插件位。不会运行插件、修改 MIDI Remote 或保存 Show。',
            buttons: ['取消', '确认安装到此副本']
          })).response === 1
        });
        if (result) await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: result, result: 'succeeded' });
        return result;
      } catch (error) {
        await logger.record({ level: 'error', category: 'device', device: 'MA2', message: '安装 MIDI 插件失败：' + String(error), result: 'failed' });
        throw error;
      }
    }
    const selected = await dialog.showOpenDialog({ title: '选择 MA2 插件导出位置', properties: ['openDirectory', 'createDirectory'] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    const directory = await mkdtemp(join(selected.filePaths[0], 'TBLINK-MA2-Bridge-'));
    try {
      for (const [name, content] of [['tblink_bridge.lua', ma2PluginLua], ['tblink_bridge.xml', ma2PluginXml], ['安装说明.md', ma2PluginInstructions], ...ma2MidiFiles(ma2PluginLua, ma2PluginXml, ma2MidiLua, ma2MidiSetup)]) {
        if (!name || content === undefined) throw new Error('MA2 插件文件缺失，请重新安装联动台');
        await writeFile(join(directory, name), content, { flag: 'wx' });
      }
      await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: 'MA2 插件已导出', result: 'succeeded' });
      return directory;
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `插件导出失败：${error instanceof Error ? error.message : String(error)}`, result: 'failed' });
      throw error;
    }
  });
  handle('link:ma2-network-save', async (_event, payload: unknown) => { await ma2NetworkReady; return ma2Network.save(ma2NetworkSaveSchema.parse(payload)); });
  handle('link:ma2-network-connect', async (_event, value: unknown) => {
    await ma2NetworkReady;
    const request = ma2NetworkSetupRequestSchema.optional().parse(value);
    const initial = ma2Network.status();
    let connection = initial.connection;
    const checkTarget = (): void => {
      const current = ma2Network.status();
      if (request && (request.host !== initial.settings?.host || current.settings !== initial.settings || current.connection !== connection)) throw new Error('控台连接已切换，请重新点击连接');
    };
    const login = async () => {
      checkTarget();
      const status = await ma2Network.connect();
      connection = status.connection;
      return status;
    };
    await logger.record({ level: 'info', category: 'device', device: 'MA2', message: '开始登录控台', details: { host: initial.settings?.host } });
    const result = request && !initial.settings?.midi ? await ma2NetworkSetup.connectFromForm(request, login,
      () => { checkTarget(); holdForShow(showGateNow, 'ma2.networkSetup'); },
      async plan => { await logger.record({ level: 'info', category: 'device', device: 'MA2', message: '连接时准备电脑网卡', details: { host: plan.host, adapter: plan.adapter.name, address: plan.address, prefix: plan.prefix, needsChange: plan.needsChange, previousError: ma2Network.status().error } }); }
    ) : await login();
    const target = result.settings ? { host: result.settings.host, port: result.settings.port, monitorPort: result.settings.monitorPort } : null;
    await logger.record({ level: result.error ? 'error' : 'info', category: 'device', device: 'MA2', message: result.error ?? (result.state === 'connected' ? `MA2 ${result.version} 已登录（${result.settings?.host ?? '未知地址'}）` : 'MA2 连接已取消'), result: result.error ? 'failed' : result.state === 'connected' ? 'succeeded' : 'skipped',
      details: { target, ...result.unreachable ? { unreachable: true } : {} } });
    return result;
  });
  handle('link:ma2-network-disconnect', async () => { await ma2NetworkReady; return ma2Network.disconnectByOperator(); });
  handle('link:ma2-exchange', async (_event, value: unknown) => {
    const request = ma2BridgeRequestSchema.parse(value);
    return (await getMa2Connection(request)).bridge.request(request.operation, request.target, request.expected, request.desired);
  });
  handle('link:ma2-preview', async (event, value: unknown) => {
    const request = ma2PreviewRequestSchema.parse(value);
    const read = async () => {
      if (request.progressId) {
        const { network } = request;
        if (!network || request.syncSequences) throw new Error('只能中断只读的控台时间线检查');
        const task = beginMa2Read(event, request.progressId, true);
        try {
          await ma2NetworkReady;
          return await ma2Network.preview(network, request.target, request.timeOriginMs, task.signal, request.expectedSource);
        } catch (cause) {
          if (task.signal.aborted && cause === task.signal.reason) return null;
          throw cause;
        } finally { task.finish(); }
      }
      if (request.syncSequences) {
        const { service } = await getMa2Connection(request);
        const network = request.network;
        return service.previewEdit(request.target, request.timeOriginMs, request.syncSequences, network && (() => ma2Network.preview(network, request.target, request.timeOriginMs, undefined, request.expectedSource)), request.verifyOnApply === true);
      }
      if (request.network) { await ma2NetworkReady; return ma2Network.preview(request.network, request.target, request.timeOriginMs, undefined, request.expectedSource); }
      const snapshot = await (await getMa2Connection(request)).bridge.request('SNAPSHOT', request.target);
      return convertMa2Snapshot(snapshot, request.target, [], request.timeOriginMs);
    };
    if (!request.expectedSource) return read();
    const { bridge } = await getMa2Connection(request);
    return readMa2PreviewInShow(bridge, request.expectedSource, read);
  });
  /**
   * A console request that failed, in the run log. One the show held (the program moves, prepares or stops: isShowWait)
   * is a wait, not a failure (00-order §16): it is logged as waiting, with its own words, never as an error.
   */
  const recordMa2Failure = (what: string, failure: string, error: unknown, itemId?: string): Promise<unknown> => logger.record(isShowWait(error)
    ? { level: 'info', category: 'device', device: 'MA2', ...(itemId ? { itemId } : {}), message: `${what}在等节目：${error instanceof Error ? error.message : String(error)}`, result: 'queued' }
    : { level: 'error', category: 'device', device: 'MA2', ...(itemId ? { itemId } : {}), message: failure, result: 'failed' });
  handle('link:ma2-catalog', async (event, value: unknown) => {
    const request = ma2CatalogReadRequestSchema.parse(value);
    if (request.projectPath) projectAccess.requireShown(request.projectPath);
    holdForShow(showGateNow, 'ma2.sync.read');
    const task = beginMa2Read(event, request.progressId);
    try {
      await ma2NetworkReady;
      if (task.signal.aborted) throw new Error('扫描已取消');
      if (request.projectPath && (!request.projectId || (await projectService.open(request.projectPath)).projectId !== request.projectId)) throw new Error('读取进度记录和当前工程对不上');
      if (request.network && request.progressId && (request.projectPath || request.inventory)) {
        await ma2Network.startReading(request.network);
        task.signal.throwIfAborted();
      }
      const recovery = request.projectPath && request.projectId ? new Ma2ReadRecovery(request.projectPath, request.projectId, request.network ? `${request.network.host}:${request.network.port}` : '本机 onPC') : undefined;
      const checkpoint = recovery?.checkpoint.bind(recovery);
      const catalog = request.network ? await ma2Network.readCatalog(request.network, task.report, task.signal, request.targets, checkpoint, request.expectedSource, request.checkMtcFor, request.otherClockBindings, request.songPlayback, request.inventory) : await readMa2Catalog((await getMa2Connection(request)).bridge, showGateNow, undefined, task.report, task.signal, { targets: request.targets, checkpoint, expectedSource: request.expectedSource, inventory: request.inventory });
      for (const entry of catalog.entries) if (entry.error) await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `Timecode ${entry.target} 扫描失败：${entry.error}`, result: 'failed' });
      if (catalog.incomplete) await logger.record({ level: 'warning', category: 'device', device: 'MA2', message: catalog.incomplete, result: 'skipped' });
      else await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `已扫描 ${catalog.entries.length} 条 Timecode，其中 ${catalog.entries.filter(entry => entry.error).length} 条读取出错`, result: catalog.entries.some(entry => entry.error) ? 'failed' : 'succeeded' });
      return catalog;
    } catch (error) {
      await recordMa2Failure('扫描控台', `控台扫描没有完成：${error instanceof Error ? error.message : String(error)}`, error);
      throw error;
    } finally { task.finish(); }
  });
  handle('link:ma2-effect-library', async (event, value: unknown) => {
    const request = ma2CatalogRequestSchema.parse(value);
    if (request.projectPath) projectAccess.requireShown(request.projectPath);
    if (request.details === 'source' && (!request.network || request.targets?.length !== 0 || request.projectPath || request.expectedSource)) throw new Error('核对来源的请求无效');
    const directoryCheck = request.targets?.length === 0;
    const task = beginMa2Read(event, request.progressId);
    try {
      await ma2NetworkReady;
      if (task.signal.aborted) throw new Error('素材读取已取消');
      if (request.projectPath && (!request.projectId || (await projectService.open(request.projectPath)).projectId !== request.projectId)) throw new Error('素材读取进度和当前工程对不上');
      if (request.network && request.progressId && request.projectPath) {
        await ma2Network.startReading(request.network);
        task.signal.throwIfAborted();
      }
      const recovery = request.projectPath && request.projectId ? new Ma2MaterialRecovery(request.projectPath, request.projectId, request.network ? `${request.network.host}:${request.network.port}` : '本机 onPC') : undefined;
      const report = async (update: import('@tb/schema').Ma2ReadProgressUpdate): Promise<void> => { await recovery?.record(update); task.report?.(update); };
      const result = request.network ? await ma2Network.readLibrary(request.network, report, 'library', task.signal, request.targets, request.expectedSource, request.details) : await readMa2EffectLibrary((await getMa2Connection(request)).bridge, showGateNow, report, task.signal, request.targets, request.expectedSource, request.details);
      await recovery?.complete(result);
      // With no targets this is the live session's check of the sequence directory, asked
      // every few seconds: it reads no sequence, so a success is not a line in the log.
      if (!directoryCheck) await logger.record({ level: result.errors.length ? 'error' : 'info', category: 'device', device: 'MA2', message: `效果库读取 ${result.sequences.length} 条序列；异常：${JSON.stringify(result.errors)}`, result: result.errors.length ? 'failed' : 'succeeded' });
      return result;
    } catch (error) {
      await recordMa2Failure(directoryCheck ? '核对控台序列目录' : '读取效果库', `${directoryCheck ? '控台序列目录没有核对成功' : '效果库读取失败'}：${String(error)}`, error);
      throw error;
    } finally { task.finish(); }
  });
  handle('link:ma2-layout', async (_event,value:unknown) => {
    try { return await ma2Network.readLayout(ma2LayoutReadRequestSchema.parse(value)); }
    catch(error) { await recordMa2Failure('读取 Layout', `Layout 读取失败：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-cue-delete-prepare', async (event,value:unknown) => {
    if (hasForegroundRead()) throw new Error('请等待当前控台读取结束');
    const request = ma2CueDeletePrepareSchema.parse(value); projectAccess.requireShown(request.projectPath); const task = beginMa2Read(event,request.progressId);
    try { return await ma2Network.prepareCueDeletion(request,task.report); }
    catch(error) { await recordMa2Failure('检查空 Cue 删除清单', `检查空 Cue 删除清单失败：${String(error)}`, error); throw error; }
    finally { task.finish(); }
  });
  handle('link:ma2-cue-delete-commit', async (event,value:unknown) => {
    if (hasForegroundRead()) throw new Error('请等待当前控台读取结束');
    const request = ma2CueDeleteCommitSchema.parse(value); projectAccess.requireShown(request.projectPath); const task = beginMa2Read(event,request.progressId);
    try {
      const result = await ma2Network.commitCueDeletion(request,task.report);
      await logger.record({level:result.error?'error':'info',category:'device',device:'MA2',message:`已删除 ${result.deleted.length} 个空 Cue；备份 ${result.backups.join('；')}；${result.error??'控台确认无误'}`,result:result.error?'failed':'succeeded'});
      return result;
    } catch(error) { await recordMa2Failure('删除空 Cue', `空 Cue 没有删完：${String(error)}`, error); throw error; }
    finally { task.finish(); }
  });
  handle('link:ma2-song-check', async (_event, value: unknown) => ma2Network.checkSong(ma2SongCheckRequestSchema.parse(value)));
  handle('link:ma2-prepare-playback', async (event, value: unknown) => {
    const request = ma2PlaybackPrepareSchema.parse(value);
    const task = beginMa2Read(event, request.progressId);
    const started = performance.now();
    try {
      const changed = await ma2Network.prepareMtcPlayback(request.network, true, [], undefined, undefined, { ...task, expectedSource: request.expectedSource, muteSelectorTrack: request.muteSelectorTrack, songSettingsTargets: request.songSettingsTargets, songTriggerTargets: request.songTriggerTargets, selectorTriggerTarget: request.selectorTriggerTarget, selectorCommandTarget: request.selectorCommandTarget, selectorSettingsTarget: request.selectorSettingsTarget });
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `控台选曲检查完成，用了 ${Math.round(performance.now() - started)} ms`, details: { elapsedMs: Math.round(performance.now() - started), changed } });
      return changed;
    } catch (error) { await recordMa2Failure('准备控台选曲', `控台选曲没有准备完成：${String(error)}`, error); throw error; }
    finally { task.finish(); }
  });
  handle('link:ma2-timecode-ranges', async (_event, value: unknown) => {
    try {
      const source = ma2RangeSourceSchema.parse(value);
      const { bridge } = await getMa2Connection('dataDirectory' in source ? source : { dataDirectory: '', network: source });
      return await readMa2MtcRanges(bridge);
    }
    catch (error) { await recordMa2Failure('读取控台时间码节目范围', `读取控台时间码节目范围失败：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-song-sync', async (event, value: unknown) => {
    const request = ma2SongSyncRequestSchema.parse(value);
    const task = beginMa2Read(event, request.progressId);
    // 2026-11-09 实时同步慢: each pass logs how long it took, so a diagnostics package shows where the time goes.
    const started = performance.now();
    try {
      const result = await ma2Network.syncSong(request, task.report, task.signal);
      await logger.record({ level: 'info', category: 'device', device: 'MA2', itemId: request.itemId, message: `歌曲同步用了 ${Math.round(performance.now() - started)} ms${result.changed ? '，写入了控台' : '，控台已经一致'}`,
        details: { elapsedMs: Math.round(performance.now() - started), changed: result.changed, points: request.points.length } });
      if (result.changed) await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `歌曲序列 ${result.binding.sequence} · ${result.binding.executor ? `执行器 ${result.binding.executor}` : `Layout ${result.binding.layout}`} 已写入控台并确认，备份 ${result.backupFile}`, result: 'succeeded' });
      return result;
    } catch (error) {
      if (task.signal.aborted && error instanceof Error && error.message === MA2_READ_CANCELLED) {
        await logger.record({ level: 'info', category: 'device', device: 'MA2', itemId: request.itemId, message: '已按要求停止歌曲同步' });
      } else await recordMa2Failure('歌曲同步', `歌曲同步停止：${String(error)}`, error, request.itemId);
      throw error;
    }
    finally { task.finish(); }
  });
  handle('link:ma2-layouts', async (_event, value: unknown) => ma2Network.listLayouts(ma2LayoutDirectoryRequestSchema.parse(value)));
  handle('link:ma2-executor-pages', async (_event, value: unknown) => {
    try { return await ma2Network.listExecutorPages(ma2ExecutorPageDirectoryRequestSchema.parse(value)); }
    catch (error) { await recordMa2Failure('读取执行器页面目录', `读取执行器页面目录失败：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-live-connect', async (_event, value: unknown) => {
    const request = ma2LiveConnectSchema.parse(value); if (request.network.host !== 'midi') knownSecrets.add(request.password);
    try {
      const snapshot = await ma2Network.live().connect(request);
      const channel = ma2Network.live().buttonChannel(request);
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `执行器 Button 区按键走${channel.kind === 'webRemote' ? '网页遥控' : '控台插件'}（这台电脑选的是${channel.choice === 'webRemote' ? '网页遥控' : '控台插件'}）：${channel.reason === channel.webRemote.reason ? channel.reason : `${channel.reason}；${channel.webRemote.reason}`}`, result: 'succeeded' });
      return snapshot;
    } catch (error) { await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `连接实时推杆失败：${String(error)}`, result: 'failed' }); throw error; }
  });
  // Reads only what was chosen when the web remote was connected; the page asks every few seconds, so it is not logged.
  handle('link:ma2-executor-channel', (_event, value: unknown) => ma2Network.executorChannel(ma2LayoutDirectoryRequestSchema.parse(value)));
  handle('link:ma2-live-read', async (_event, value: unknown) => {
    try { return await ma2Network.live().read(ma2LiveRequestSchema.parse(value)); }
    catch (error) { await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `实时推杆读取失败：${String(error)}`, result: 'failed' }); throw error; }
  });
  handle('link:ma2-live-input', async (_event, value: unknown) => {
    try { await ma2Network.live().input(ma2LiveInputSchema.parse(value)); }
    catch (error) { await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `推杆操作未完成：${String(error)}`, result: 'failed' }); throw error; }
  });
  handle('link:ma2-live-release', () => ma2Network.live().release());
  // The console page asks every second for each row it shows (C1): read through the Button session's own one-second
  // cache, never logged in for; a read that fails is shown in its cells and not logged, as the fader reads before it.
  handle('link:ma2-button-live', (_event, value: unknown) => ma2Network.live().buttonLive(ma2ButtonLiveRequestSchema.parse(value)));
  // The console page asks every second while a session is not connected (C2); it reads only what is here, so it is not logged.
  handle('link:ma2-web-remote-state', (_event, value: unknown) => ma2Network.live().webRemoteState(ma2LayoutDirectoryRequestSchema.parse(value)));
  // Logging in again on its own (C2): each attempt, the success and the stop are written here; waiting is never an error.
  ma2Network.live().onReloginLog(entry => { void logger.record({ level: entry.level, category: 'device', device: 'MA2', message: entry.message, result: entry.result, details: entry.details }); });
  // The Telnet line logging in again on its own during the show (M5): the same kind of lines.
  ma2Network.onReloginLog(entry => { void logger.record({ level: entry.level, category: 'device', device: 'MA2', message: entry.message, result: entry.result, details: entry.details }); });
  handle('link:ma2-observe-executor', async (_event, value: unknown) => {
    try { return await ma2Network.live().observe(ma2ExecutorObserveRequestSchema.parse(value)); }
    catch (error) { await logger.record({ level: 'warning', category: 'device', device: 'MA2', message: `读不到控台执行器状态，这首歌不再核对控台在不在跟：${String(error)}`, result: 'failed' }); throw error; }
  });
  handle('link:ma2-observer-release', () => ma2Network.live().releaseObserver());
  handle('link:ma2-current-cue', async (_event, value: unknown) => {
    try { return await ma2Network.live().currentCue(ma2CurrentCueRequestSchema.parse(value)); }
    catch (error) { await recordMa2Failure('读取当前 Cue', `读取当前 Cue 失败：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-executor-page', async (_event, value: unknown) => {
    try { return await ma2Network.readExecutorPage(ma2ExecutorPageRequestSchema.parse(value)); }
    catch (error) { await recordMa2Failure('读取执行器页面', `读取执行器页面失败：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-executor-update', async (_event, value: unknown) => {
    const request = ma2ExecutorUpdateRequestSchema.parse(value);
    try {
      const result = await ma2Network.updateExecutor(request);
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `执行器 ${request.page}.${request.slot} ${request.action.kind} 已确认，备份 ${result.backupFile}`, result: 'succeeded' });
      return result;
    } catch (error) { await recordMa2Failure('修改执行器', `执行器修改需要确认：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-executor-channel-choice', async (_event, value: unknown) => {
    const { choice } = ma2ExecutorChannelChoiceRequestSchema.parse(value);
    try {
      if (await ma2Network.chooseExecutorChannel(choice)) await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `执行器 Button 区按键改选${choice === 'webRemote' ? '网页遥控' : '控台插件'}，按着的键已先松开`, result: 'succeeded' });
    } catch (error) { await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `执行器按键通道没有改：${String(error)}`, result: 'failed' }); throw error; }
  });
  handle('link:ma2-executor-input', async (_event, value: unknown) => {
    try {
      const press = await ma2Network.inputExecutor(ma2ExecutorInputSchema.parse(value));
      // While the web remote for Button keys is on trial, every press it sent is logged for the on-site check; renews are not.
      if (press) await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `网页遥控按下执行器 ${press.page}.${press.slot} 第 ${press.button + 1} 个键：网页遥控上叫「${press.name}」，页面上是 ${press.function}`, result: 'succeeded' });
    }
    // A key on the plugin while the plugin waits for the show to stop (M5) is a wait, not a failure.
    catch (error) { await recordMa2Failure('执行器按键', `执行器按键未完成：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-executor-release', async () => {
    try { await ma2Network.releaseExecutors(); }
    catch (error) { await logger.record({ level: 'error', category: 'device', device: 'MA2', message: `执行器松开后没有确认：${String(error)}`, result: 'failed' }); throw error; }
  });
  handle('link:ma2-layout-update', async (_event, value: unknown) => {
    try { const result = await ma2Network.updateLayout(ma2LayoutUpdateRequestSchema.parse(value)); await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `Layout ${result.layout} 的名称和位置已确认`, result: 'succeeded' }); return result; }
    catch (error) { await recordMa2Failure('修改 Layout', `Layout 修改未完成：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-new-cue', async (_event,value:unknown) => {
    try { const result=await ma2Network.newCue(ma2NewCueRequestSchema.parse(value));await logger.record({level:'info',category:'device',device:'MA2',message:`已新建序列 ${result.sequence}，Layout ${result.layout.layout} 已确认`,result:'succeeded'});return result; }
    catch(error) { await recordMa2Failure('新建 Cue', `新建 Cue 未完成：${String(error)}`, error); throw error; }
  });
  handle('link:ma2-rename', async (_event, value: unknown) => {
    const request = ma2RenameRequestSchema.parse(value);
    try {
      const { bridge } = await getMa2Connection(request);
      const result = await renameMa2Object(bridge, request);
      await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object: `Sequence ${result.sequence}`, files: [result.backupFile] });
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `控台改名已确认：Sequence ${result.sequence} ${result.kind === 'single' ? `Cue ${result.cue}` : ''} → ${result.name}；备份 ${result.backupFile}`, result: 'succeeded' });
      return result;
    } catch (error) {
      await recordMa2Failure('控台改名', `控台改名未确认：${String(error)}`, error);
      throw error;
    }
  });
  handle('link:ma2-timeline-delete', async (_event, value: unknown) => {
    const request = ma2TimelineDeleteRequestSchema.parse(value);
    try {
      const { bridge } = await getMa2Connection(request);
      const result = await ma2Network.deleteTimeline(request);
      await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object: `Timecode ${request.target}`, files: [result.backupFile] });
      if (result.selectionWarning) await recordMa2Failure('删除后准备控台选曲', result.selectionWarning, result.selectionWarning);
      await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: `Timecode ${request.target} 已删除，备份 ${result.backupFile}`, result: 'succeeded' });
      return result;
    } catch (error) { await recordMa2Failure('删除控台时间线', String(error), error); throw error; }
  });
  handle('link:ma2-timeline-edit', async (_event, value: unknown) => {
    const request = ma2TimelineEditRequestSchema.parse(value);
    const { bridge } = await getMa2Connection(request);
    try {
      const result = request.network ? await ma2Network.editTimeline(request) : await editMa2Timeline(bridge, request);
      if (result.backupFile) await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object: `Timecode ${request.target}`, files: [result.backupFile] });
      if (result.selectionWarning) await recordMa2Failure('修改起始码后准备控台选曲', result.selectionWarning, result.selectionWarning);
      return result;
    } catch (error) { await recordMa2Failure('修改控台时间线', String(error), error); throw error; }
  });
  handle('link:ma2-create', async (_event, value: unknown) => {
    const request = ma2CreateRequestSchema.parse(value);
    await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: `新建 Timecode ${request.target}`, result: 'running' });
    try {
      const result = await createMa2Timecode((await getMa2Connection(request)).bridge, request.target, request.name);
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `Timecode ${request.target} 已创建并确认`, result: 'succeeded' });
      return result;
    } catch (error) {
      await recordMa2Failure(`新建 Timecode ${request.target}`, error instanceof Error ? error.message : String(error), error);
      throw error;
    }
  });
  handle('link:ma2-executor', async (_event, value: unknown) => {
    const request = ma2ExecutorReadRequestSchema.parse(value);
    try {
      const result = await readMa2Executor((await getMa2Connection(request)).bridge, request);
      await logger.record({ level: 'info', category: 'device', device: 'MA2', message: `执行器 ${request.executor} 与 Cue 列表已读取`, result: 'succeeded' });
      return result;
    } catch (error) {
      await recordMa2Failure(`读取执行器 ${request.executor}`, error instanceof Error ? error.message : String(error), error);
      throw error;
    }
  });
  handle('link:ma2-cue-values', async (_event, value: unknown) => {
    const request = ma2CueAttributesRequestSchema.parse(value);
    const { bridge } = await getMa2Connection(request);
    return readCueValues(bridge, request);
  });
  handle('link:ma2-write-cue-values', async (_event, value: unknown) => {
    const request = ma2WriteCueValuesRequestSchema.parse(value);
    if (request.network) await ma2Network.checkEditingSource(request.network, request.expectedSource);
    const { bridge } = await getMa2Connection(request);
    const object = `Sequence ${request.sequence} Cue ${request.cue}`;
    try {
      const file = await writeOriginalCueValues(bridge, request);
      await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object, files: [file] }, 'recorded');
      await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: `${object} 的 ${request.edits.length} 项数值已在控台核对`, result: 'succeeded' });
      return request.edits.map(edit => ({ ...edit, value: Number(Math.fround(edit.value).toPrecision(8)) }));
    } catch (error) {
      await recordMa2Failure(`修改 ${object}`, error instanceof Error ? error.message : String(error), error);
      throw error;
    }
  });
  handle('link:ma2-cue-attribute-names', async (_event, value: unknown) => {
    const request = ma2CueAttributesRequestSchema.parse(value);
    const { bridge } = await getMa2Connection(request);
    return readCueAttributeNames(bridge, request);
  });
  handle('link:ma2-first-track-cues', async (_event, value: unknown) => {
    const request = ma2FirstTrackRequestSchema.parse(value);
    if (request.network) await ma2Network.checkEditingSource(request.network, request.expectedSource);
    const { bridge } = await getMa2Connection(request);
    const result = await addMa2FirstTrackCues(bridge, request);
    if (result.backupFile) await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object: `Sequence ${result.sequence}`, files: [result.backupFile] });
    return result;
  });
  handle('link:ma2-pool-route', async (_event, value: unknown) => {
    const request = ma2PoolRouteRequestSchema.parse(value);
    if (request.network) await ma2Network.checkEditingSource(request.network, request.expectedSource);
    const { bridge } = await getMa2Connection(request);
    return assignMa2PoolSequence(bridge, request);
  });
  handle('link:ma2-compare', (_event, value: unknown) => {
    const request = ma2CompareRequestSchema.parse(value);
    return compareMa2LightingReadback(request.document, request.bindingId, request.readback, request.consoleChanges);
  });
  handle('link:ma2-apply', async (_event, value: unknown) => {
    const request = ma2ApplyRequestSchema.parse(value);
    const { bridge, service } = await getMa2Connection(request);
    await logger.record({ level: 'info', category: 'operator', device: 'MA2', message: `开始同步 Timecode ${request.readback.target}`, result: 'running' });
    const result = await service.apply(request);
    if (result.status === 'verified' && result.backupFile) await ma2ConsoleBackups.record(bridge, { console: ma2ConsoleKey(request), object: `Timecode ${request.readback.target}`, files: [result.backupFile] }, 'recorded');
    await logger.record({ level: result.status === 'verified' ? 'info' : 'error', category: 'device', device: 'MA2', message: result.status === 'verified' ? 'MA2 已确认，等待应用到节目' : result.message, result: result.status === 'verified' ? 'succeeded' : 'failed', details: result.status === 'verified' ? { backupFile: result.backupFile } : { stage: result.stage, mayHaveWritten: result.mayHaveWritten, backupFile: result.backupFile } });
    return result;
  });
  handle('link:app-info', async (): Promise<LinkAppInfo> => {
    const disk = await statfs(app.getPath('userData'));
    return {
      ...buildIdentity(),
      platform: process.platform,
      maxProjectSchemaVersion: latestSchemaVersion,
      architecture: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      availableDiskBytes: disk.bavail * disk.bsize
    };
  });
  handle('link:update-status', (): LinkUpdateStatus => updateManager.getStatus());
  handle('link:update-check', (): Promise<LinkUpdateStatus> => updateManager.check());
  handle('link:update-download', (): Promise<LinkUpdateStatus> => updateManager.download());
  handle('link:update-install', async () => {
    if (showRunning() || nativePlaybackActive()) throw new Error('联动还没停止。请先到集成中心停止联动、等 OBS 清理完成，再安装更新');
    await updateManager.prepareInstall();
    const decision = await dialog.showMessageBox(mainWindow!, {
      type: 'question',
      title: '安装 Luma 更新',
      message: '联动台会退出并安装已下载的新版本。',
      detail: '退出前会像平时关闭软件一样，逐项确认未保存的工程、灯光试听和联动台启动的外部程序。更新完成后联动台会自动重新启动。',
      buttons: ['取消', '退出并安装'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (decision.response !== 1) return;
    // The same guard and quit flow as closing the window: unsaved changes, lighting audition,
    // external programs and music analysis are settled before the installer starts.
    await runQuit('update', () => {
      recordQuitStep('启动更新安装程序');
      try {
        updateManager.install();
      } catch (error) {
        allowWindowClose = false;
        throw error;
      }
    });
  });
  // The window only selects among projects the main process approved. A failed last-project
  // record is reported after the state is taken, so the quit guard still sees it.
  handle('link:set-document-state', async (_event, stateValue: unknown) => {
    const state = linkDocumentStateSchema.parse(stateValue);
    requireApprovedOrUnnamed(state.projectPath);
    documentState = state;
    if (state.sessionId) {
      void columns.bind(state.sessionId, state.projectId, state.phosphorScene).catch((error: unknown) => {
        const message = '恢复 VJ 画面失败。' + (error instanceof Error ? error.message : String(error));
        void logger.record({ level: 'error', category: 'device', device: 'VJ', message });
        if (documentState?.sessionId === state.sessionId) sendToRenderer('link:phosphor-error', message);
      });
    }
    await projectAccess.show(state.projectPath);
  });
  handle('link:resolve-unsaved-changes', (_event, reasonValue: unknown) => unsavedChanges.resolve(linkUnsavedChangesReasonSchema.parse(reasonValue)));
  handle('link:save-response', (_event, responseValue: unknown) => {
    const response = linkSaveResponseSchema.parse(responseValue);
    rendererSaves.answer(response.id, response.result);
  });
  handle('link:set-runtime-active', async (_event, activeValue: unknown) => {
    if (licenseChanging && activeValue === true) throw new Error('授权操作还没完成，请稍后再播放');
    const active = linkRuntimeActiveSchema.parse(activeValue);
    await licenseAccess.setActive(active);
    if (active && licenseChanging) { await licenseAccess.setActive(false); throw new Error('正在更换授权，请完成后再播放'); }
    runtimeActive = active;
  });
  handle('link:window-control', (event, actionValue: unknown) => {
    const action = linkWindowControlActionSchema.parse(actionValue);
    const targetWindow = BrowserWindow.fromWebContents(event.sender);
    if (!targetWindow) throw new Error('找不到联动台窗口');
    if (action === 'minimize') targetWindow.minimize();
    else if (action === 'toggleMaximize') {
      if (targetWindow.isMaximized()) targetWindow.unmaximize();
      else targetWindow.maximize();
    } else targetWindow.close();
  });
  handle('link:window-always-on-top', (event, enabledValue: unknown) => {
    const enabled = linkWindowAlwaysOnTopSchema.parse(enabledValue);
    const targetWindow = BrowserWindow.fromWebContents(event.sender);
    if (!targetWindow) throw new Error('找不到联动台窗口');
    targetWindow.setAlwaysOnTop(enabled);
  });
  handle('link:detect-local-integrations', async () => {
    const detection = await integrationDetector.detect((await profileStore.loadProfile())?.obs.executablePath);
    await Promise.all((['obs', 'p1', 'ma2', 'ma3d'] as const).map(async (id) => {
      const application = detection.applications[id];
      if (!application?.executablePath || !application.workingDirectory) return;
      chosenPrograms.choose(application.executablePath);
      await processManager.refresh(id, {
        executablePath: application.executablePath,
        workingDirectory: application.workingDirectory,
        arguments: [],
        startupTimeoutMs: 20_000,
        shutdownTimeoutMs: 10_000
      });
    }));
    return detection;
  });
  handle('link:loop-midi', async (_event, value: unknown) => {
    const action = loopMidiActionSchema.parse(value);
    if (action !== 'detect' && showRunning()) throw new Error('请先停止演出，再配置虚拟 MIDI');
    try {
      if (action === 'download') await shell.openExternal('https://www.tobias-erichsen.de/software/loopmidi.html');
      const result = loopMidiStatusSchema.parse(await (action === 'start' ? loopMidiService.start() : loopMidiService.detect()));
      await logger.record({ level: 'info', category: 'device', device: 'loopMIDI', message: `loopMIDI ${action}：${result.state}`, result: 'succeeded' });
      return result;
    } catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'loopMIDI', message: error instanceof Error ? error.message : String(error), result: 'failed' });
      throw error;
    }
  });
  handle('link:pick-executable', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 Windows 程序',
      properties: ['openFile'],
      filters: [{ name: '程序与快捷方式', extensions: ['exe', 'lnk'] }]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const path = chosenExecutable(result.filePaths[0], link => shell.readShortcutLink(link));
    chosenPrograms.choose(path);
    return path;
  });
  handle('link:pick-working-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { title: '选择启动文件夹', properties: ['openDirectory'] });
    const path = result.canceled ? null : result.filePaths[0] ?? null;
    if (path) chosenFolders.choose(path);
    return path;
  });
  handle('link:create-project', (_event, nameValue: unknown) => createEmptyLinkProject(linkProjectNameSchema.parse(nameValue)));
  const lightingFilters = [{ name: '灯光时间线', extensions: ['json'] }];
  const lightingFile = new LightingDocumentFile(async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { title: '打开灯光时间线', filters: lightingFilters, properties: ['openFile'] });
    return result.filePaths[0] ?? null;
  }, async defaultPath => {
    const result = await dialog.showSaveDialog(mainWindow!, { title: '保存灯光时间线', defaultPath, filters: lightingFilters });
    return result.canceled ? null : result.filePath ?? null;
  });
  handle('link:open-lighting-file', () => lightingFile.open());
  handle('link:save-lighting-file', (_event, document: unknown, path: unknown, saveAs: unknown) =>
    lightingFile.save(document, z.string().nullable().parse(path), z.boolean().parse(saveAs)));
  handle('link:pick-open-project', async (_event, mode: unknown) => {
    const packageOnly = z.literal('package').optional().parse(mode) === 'package';
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: packageOnly ? '导入工程包' : '打开工程',
      properties: ['openFile'],
      filters: packageOnly ? [{ name: 'Luma 工程包', extensions: ['tblinkpack'] }]
        : [{ name: 'Luma 工程或工程包', extensions: ['tblink', 'tblinkpack'] }]
    });
    let path = result.filePaths[0];
    if (result.canceled || !path) return null;
    if (packageOnly && extname(path).toLowerCase() !== '.tblinkpack') throw new Error('请选择 .tblinkpack 工程包。普通工程请用“打开工程”。');
    if (extname(path).toLowerCase() === '.tblinkpack') {
      const target = await dialog.showOpenDialog(mainWindow!, {
        title: '选择恢复位置，Luma 会在这里新建工程文件夹', properties: ['openDirectory', 'createDirectory'],
        buttonLabel: '恢复并打开'
      });
      if (target.canceled || !target.filePaths[0]) return null;
      path = await projectDocuments.unpack(path, target.filePaths[0]);
      await logger.record({ level: 'info', category: 'system', message: '已从换机工程包恢复工程和素材', details: { path } });
    }
    const document = await projectDocuments.openSelected(path, async reason => {
      const { response } = await dialog.showMessageBox(mainWindow!, { type: 'warning', title: '工程处理没有响应',
        message: '重启工程处理，并打开选中的工程？', detail: reason,
        buttons: ['重启并打开', '取消'], defaultId: 0, cancelId: 1, noLink: true });
      await logger.record({ level: 'warning', category: 'system', message: response === 0 ? '操作员确认重启工程处理并打开工程' : '操作员取消重启工程处理', details: { reason } });
      return response === 0;
    });
    if (!document) return null;
    projectAccess.opened(path);
    return { version: 1, path, ...document };
  });
  // Reopening only: the last project, the shown one (恢复到上次保存, archive restore) or another approved path.
  handle('link:open-project', async (_event, pathValue: unknown) => {
    const path = linkFilePathSchema.parse(pathValue);
    projectAccess.requireApproved(path);
    const document = await projectDocuments.open(path);
    projectAccess.opened(path);
    return { version: 1, path, ...document };
  });
  handle('link:last-project', () => projectAccess.lastProject());
  handle('link:export-project-package', async (_event, pathValue: unknown, contentValue: unknown) => {
    const source = linkOptionalFilePathSchema.parse(pathValue);
    if (source) projectAccess.requireShown(source);
    const content = projectDocumentTextSchema.parse(contentValue);
    const { name, external } = await projectDocuments.inspectPackage(source, content);
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: '导出工程包，包含时间线、机位编排和素材。OBS 场景集合需单独导出',
      defaultPath: safeFileName(name) + '.tblinkpack', filters: [{ name: 'Luma 工程包', extensions: ['tblinkpack'] }]
    });
    if (result.canceled || !result.filePath) return null;
    if (external.length) {
      const choice = await dialog.showMessageBox(mainWindow!, {
        type: 'question', title: '确认 VJ 外部素材', message: '把以下 ' + external.length + ' 项 VJ 素材一起放进工程包？',
        detail: '这些素材由 VJ 单独引用，序列帧会包含全部匹配的图片。请确认都可以随工程带走。\n\n' + external.join('\n'),
        buttons: ['一起打包', '取消导出'], defaultId: 1, cancelId: 1, noLink: true
      });
      if (choice.response !== 0) return null;
    }
    if (source) projectAccess.requireShown(source);
    await projectDocuments.pack(source, content, result.filePath, external);
    await logger.record({ level: 'info', category: 'system', message: '已导出换机工程包', details: { path: result.filePath } });
    return result.filePath;
  });
  handle('link:save-project', async (_event, pathValue: unknown, projectValue: unknown, optionsValue: unknown) => {
    const content = projectDocumentTextSchema.parse(projectValue);
    const options = projectSaveOptionsSchema.parse(optionsValue);
    let destination = linkOptionalFilePathSchema.parse(pathValue);
    // A named save writes the shown project; any other destination comes from the save dialog.
    if (destination) projectAccess.requireShown(destination);
    else {
      const fileName = `${safeFileName(await projectDocuments.inspect(content))}.tblink`;
      const result = await dialog.showSaveDialog(mainWindow!, {
        title: options.defaultPath ? '另存团播联动工程' : '保存团播联动工程',
        defaultPath: options.defaultPath ? join(dirname(options.defaultPath), fileName) : fileName,
        filters: [{ name: '团播联动工程', extensions: ['tblink'] }]
      });
      if (result.canceled || !result.filePath) return null;
      destination = result.filePath;
      projectAccess.approve(destination);
    }
    // A file 0.5.8 and earlier open is never turned into one they cannot without this question; the save keeps it beside.
    const olderFormat = await projectDocuments.olderFormat(destination, content);
    if (olderFormat && (await dialog.showMessageBox(mainWindow!, olderFormatSavePrompt(olderFormat.backupName, olderFormat.reasons, olderFormat.pictureEffects))).response !== 0) return null;
    let kept: string | null;
    try { kept = await projectDocuments.save(destination, content, { backupOriginal: options.backupOriginal === true, replaceOlderFormat: olderFormat !== null }); }
    catch (error) {
      await logger.record({ level:'error', category:'system', message:'工程保存失败，文件可能没有写入', result:'failed', details:{ path:destination, error:error instanceof Error ? error.message : String(error) } });
      throw error;
    }
    if (kept) await logger.record({ level:'info', category:'system', message:'工程已使用新格式，旧版本可打开的备份保存在工程旁边', result:'succeeded', details:{ path:destination, backup:kept } });
    // A save to the dialog's answer is the project the window shows from now on.
    projectAccess.opened(destination);
    return destination;
  });
  const copies = new RecoveryCopies(join(app.getPath('userData'), 'link-recovery'), projectDocuments);
  recoveryCopies = copies;
  // Copies are written and offered only after the startup cleanup, so it never removes one in use.
  // A failed cleanup is logged and retried at the next startup; it never blocks opening or editing.
  const pruning = copies.prune(path => shell.trashItem(path)).then(async pruned => {
    for (const entry of pruned) await logger.record({ level: 'info', category: 'system', message: entry.reason === 'orphan' ? `清除残留的恢复副本文件：${entry.file}`
      : `恢复副本${entry.reason === 'expired' ? '超过 30 天' : '超过 20 份'}，已移到回收站：${entry.manifest.name}`, details: entry.reason === 'orphan' ? {} : { projectPath: entry.manifest.projectPath, savedAt: entry.manifest.savedAt } });
  }).catch(async (error: unknown) => {
    await logger.record({ level: 'warning', category: 'system', message: '恢复副本没清理完，下次启动时再试', details: { error: error instanceof Error ? error.message : String(error) } });
  });
  // The renderer records a failed write once, with the reason shown to the operator.
  handle('link:write-recovery-copy', async (_event, payload: unknown) => {
    const copy = recoveryCopyWriteSchema.parse(payload);
    requireApprovedOrUnnamed(copy.projectPath);
    await pruning; return copies.write(copy);
  });
  handle('link:confirm-project-location', async (_event, purposeValue: unknown) => {
    const purpose = z.string().min(1).max(200).parse(purposeValue);
    const { response } = await dialog.showMessageBox(mainWindow!, { type: 'question', title: '选择工程保存位置', noLink: true,
      message: `${purpose}需要先保存工程。`, detail: '素材和读取进度会放在工程文件旁边。选好位置保存后继续，取消则不执行。',
      buttons: ['选择保存位置', '取消'], defaultId: 0, cancelId: 1 });
    return response === 0;
  });
  handle('link:project-document-worker', () => ({ stalled: projectDocuments.stalledReason() }));
  handle('link:restart-project-document-worker', async (_event, reasonValue: unknown) => {
    const reason = z.string().min(1).max(8192).parse(reasonValue);
    const { response } = await dialog.showMessageBox(mainWindow!, { type: 'warning', title: '工程处理没有响应', noLink: true,
      message: '保存没有完成：工程处理超过 30 秒没有响应。',
      detail: `${reason}\n\n重启工程处理后再保存一次。上一次未确认的保存可能已经写入，再次保存后以本次内容为准。`,
      buttons: ['重启并保存', '取消'], defaultId: 0, cancelId: 1 });
    if (response !== 0) return false;
    if (projectDocuments.stalledReason()) await projectDocuments.restart();
    await logger.record({ level: 'warning', category: 'system', message: '操作员确认重启工程处理并再保存一次', details: { reason } });
    return true;
  });
  handle('link:confirm-revert-to-saved', async (_event, payloadValue: unknown) => {
    const payload = z.object({ name: z.string().max(512), consoleSynced: z.boolean() }).strict().parse(payloadValue);
    const { response } = await dialog.showMessageBox(mainWindow!, { type: 'warning', title: '恢复到上次保存', noLink: true,
      message: `放弃对「${payload.name}」的所有未保存修改？`,
      detail: ['重新打开工程文件里上次保存的内容，撤销记录会清空，恢复副本会删除。', ...payload.consoleSynced ? ['已同步到控台的改动不会撤回。'] : []].join('\n'),
      buttons: ['恢复到上次保存', '取消'], defaultId: 1, cancelId: 1 });
    return response === 0;
  });
  handle('link:discard-recovery-copy', (_event, payload: unknown) => {
    const discard = recoveryCopyDiscardSchema.parse(payload);
    requireApprovedOrUnnamed(discard.projectPath);
    return copies.discard(discard);
  });
  handle('link:resolve-recovery-copy', async (_event, payload: unknown) => {
    const query = recoveryCopyQuerySchema.parse(payload);
    requireApprovedOrUnnamed(query.projectPath);
    await pruning;
    const content = await offerRecoveryCopy(query, {
      copies,
      read: path => projectDocuments.read(path),
      modifiedAt: async path => (await stat(path)).mtime,
      exists: path => stat(path).then(() => true, (error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
        throw error;
      }),
      ask: async offer => {
        const { response } = await dialog.showMessageBox(mainWindow!, recoveryPrompt(offer));
        const choice = response === 0 ? 'restore' as const : 'discard' as const;
        await logger.record({ level: 'info', category: 'system', message: choice === 'restore' ? `恢复未保存的改动：${offer.name}` : `丢弃恢复副本（已移到回收站）：${offer.name}` });
        return choice;
      },
      trash: path => shell.trashItem(path),
      log: message => { void logger.record({ level: 'info', category: 'system', message }).catch((error: unknown) => console.error('记录恢复副本失败', error)); }
    });
    return content === null ? null : { version: 1 as const, content };
  });
  const archiveSettings = new ProjectArchiveSettingsStore(join(app.getPath('userData'), 'link-integrations', 'archive-settings.json'), join(app.getPath('documents'), '团播联动台', '存档'));
  // A failed trim leaves the extra archive in place and is logged; it never blocks the sync that archived.
  handle('link:project-archives', (_event, payload: unknown) => {
    projectAccess.requireShown(projectArchiveRequestSchema.parse(payload).projectPath);
    return projectArchives(payload, projectDocuments, archiveSettings, path => shell.showItemInFolder(path), async path => {
      try { await shell.trashItem(path); return true; }
      catch (error) { await logger.record({ level: 'warning', category: 'system', message: '自动存档超出保留数量，但没能移到回收站', details: { path, error: error instanceof Error ? error.message : String(error) } }); return false; }
    });
  });
  handle('link:read-project-archive-settings', () => archiveSettings.read());
  handle('link:project-archive-settings', async (_event, payload: unknown) => {
    const request = projectArchiveSettingsActionSchema.parse(payload);
    const settings = await archiveSettings.read();
    if (request.action === 'save') await archiveSettings.write({ ...settings, enabled: request.enabled, keep: request.keep, nameTemplate: request.nameTemplate });
    if (request.action === 'reset-directory') await archiveSettings.write({ ...settings, directory: null });
    if (request.action === 'choose-directory') {
      const result = await dialog.showOpenDialog(mainWindow!, { title: '选择工程存档位置', defaultPath: archiveSettings.root(settings), properties: ['openDirectory', 'createDirectory'] });
      const directory = result.filePaths[0];
      if (!result.canceled && directory) await archiveSettings.write({ ...settings, directory });
    }
    if (request.action === 'open-directory') {
      const root = archiveSettings.root(settings);
      await mkdir(root, { recursive: true });
      const failure = await shell.openPath(root);
      if (failure) throw new Error(`无法打开存档位置：${failure}`);
    }
    return archiveSettings.status();
  });
  handle('link:import-reference-audio', async (_event, payloadValue: unknown) => {
    const payload = linkReferenceAudioImportPayloadSchema.parse(payloadValue);
    await projectAccess.requireImportSource(payload.projectPath, payload.sourcePath, chosenFiles);
    holdForShow(showGateNow, 'media.import');
    return mediaImport.importSong(payload.projectPath, payload.sourcePath, payload.durationMs);
  });
  handle('link:resolve-reference-audio-url', async (_event, payloadValue: unknown) => {
    const payload = linkReferenceAudioResolvePayloadSchema.parse(payloadValue);
    await projectAccess.assetFiles(payload.projectPath, [payload.relativePath]);
    const path = projectService.resolveReferenceAudio(payload.projectPath, payload.relativePath);
    return projectAccess.assetUrl(payload.projectPath, path);
  });
  handle('link:import-media-asset', async (_event, payloadValue: unknown) => {
    const payload = linkMediaAssetImportPayloadSchema.parse(payloadValue);
    await projectAccess.requireImportSource(payload.projectPath, payload.sourcePath, chosenFiles);
    holdForShow(showGateNow, 'media.import');
    return mediaImport.importAsset(payload);
  });
  handle('link:resolve-media-asset-url', async (_event, payloadValue: unknown) => {
    const payload = linkMediaAssetResolvePayloadSchema.parse(payloadValue);
    await projectAccess.assetFiles(payload.projectPath, [payload.relativePath]);
    return projectAccess.assetUrl(payload.projectPath, projectService.resolveMediaAsset(payload.projectPath, payload.relativePath));
  });
  handle('link:ensure-media-preview-url', async (_event, payloadValue: unknown) => {
    const payload = linkMediaPreviewPayloadSchema.parse(payloadValue);
    await projectAccess.assetFiles(payload.projectPath, [payload.relativePath]);
    const path = payload.kind === 'video'
      ? await mediaPreviewService.ensureVideoPreview(payload.projectPath, payload.relativePath, payload.sha256)
      : projectService.resolveMediaAsset(payload.projectPath, payload.relativePath);
    return projectAccess.assetUrl(payload.projectPath, path);
  });
  handle('link:ensure-media-thumbnail-url', async (_event, payloadValue: unknown) => {
    const payload = linkMediaPreviewPayloadSchema.extend({ strip: z.object({
      startMs: z.number().int().min(0).max(86_400_000), intervalMs: z.number().int().min(100).max(4000)
    }).strict().optional() }).strict().parse(payloadValue);
    if (payload.strip && payload.kind !== 'video') throw new Error('只有视频可以生成连续缩略图');
    if (payload.kind === 'audio') throw new Error('音频素材使用类型图标');
    await projectAccess.assetFiles(payload.projectPath, [payload.relativePath]);
    return projectAccess.assetUrl(payload.projectPath, await mediaPreviewService.ensureThumbnail(payload.projectPath, payload.relativePath, payload.sha256, payload.strip));
  });
  handle('link:ensure-media-audio-url', async (_event, payloadValue: unknown) => {
    const payload = linkMediaPreviewPayloadSchema.parse(payloadValue);
    if (payload.kind === 'image') throw new Error('图片素材不包含音轨');
    await projectAccess.assetFiles(payload.projectPath, [payload.relativePath]);
    return projectAccess.assetUrl(payload.projectPath, await mediaPreviewService.ensureAudioPreview(payload.projectPath, payload.relativePath, payload.sha256));
  });
  // Logged here once per song: the service remembers the failure and does not decode that song again in this run.
  const waveformService = new WaveformService(projectService, undefined, undefined, (sha256, message) => {
    void logger.record({ level: 'error', category: 'device', device: '波形', message, result: 'failed', details: { sha256 } }).catch((error: unknown) => console.error('波形日志保存失败', error));
  });
  const audioEditService = new AudioEditService(projectService, ibtExecutable(app.isPackaged ? process.resourcesPath : undefined));
  const musicAnalysis = new MusicAnalysisService(projectService, progress => sendToRenderer('link:music-analysis-progress', progress));
  const analysisRoot = app.isPackaged ? join(process.resourcesPath, 'music-analysis') : join(__dirname, '../../../../output/music-analysis');
  automaticMusic = new AutomaticMusicRuntime(projectService, {
    python: join(analysisRoot, app.isPackaged ? 'runtime/python.exe' : 'env/Scripts/python.exe'),
    worker: app.isPackaged ? join(analysisRoot, 'worker.py') : join(__dirname, '../../../../tools/music-analysis/worker.py'),
    bundle: join(analysisRoot, 'models'), ffmpeg: ffmpegPath?.replace('app.asar', 'app.asar.unpacked') ?? '',
    root: join(app.getPath('userData'), 'music-analysis'), device: app.isPackaged ? 'cpu' : 'cuda', devices: app.isPackaged ? ['cpu'] : ['cuda', 'cpu']
  }, job => {
    sendToRenderer('link:automatic-music-job', job);
    if (job.state === 'failed') void logger.record({ level: 'error', category: 'device', device: '音乐识别', message: job.message, result: 'failed' }).catch((error: unknown) => console.error('音乐识别日志保存失败', error));
  });
  handle('link:automatic-music-status', () => automaticMusic!.status());
  handle('link:automatic-music-start', async (_event, value: unknown) => {
    const request = automaticMusicRequestSchema.parse(value);
    await projectAccess.assetFiles(request.projectPath, [request.source.relativePath]);
    return automaticMusic!.start(request);
  });
  handle('link:automatic-music-control', (_event, value: unknown) => {
    const request = automaticMusicControlSchema.parse(value);
    if (request.action === 'cancel') return automaticMusic!.cancel(request.taskId);
    automaticMusic!.resume(request.taskId);
  });
  app.once('before-quit', () => musicAnalysis.close());
  musicMonitor = new MusicMonitorService(app.isPackaged ? join(process.resourcesPath, 'playback-engine/tblink-playback.exe') : process.env.TBLINK_PLAYBACK_ENGINE_EXE ?? join(__dirname, '../../../../tools/playback-engine/bin/tblink-playback.exe'), projectService, obs, error => { void logger.record({ level: 'error', category: 'device', device: '编排监听', message: error.message, result: 'failed' }).catch((failure: unknown) => console.error('监听日志保存失败', failure)); }, status => sendToRenderer('link:music-monitor-status', status));
  handle('link:start-music-monitor', async (_event, value: unknown) => {
    const request = musicMonitorRequestSchema.parse(value);
    await projectAccess.assetFiles(request.projectPath, [request.source.relativePath]);
    return musicMonitor!.start(request);
  });
  handle('link:stop-music-monitor', () => musicMonitor!.stop());
  handle('link:analyze-music', async (_event, value: unknown) => {
    if (showRunning()) throw new Error('请先停止播放，再分析音乐');
    const request = musicAnalysisRequestSchema.parse(value);
    await projectAccess.assetFiles(request.projectPath, [request.source.relativePath]);
    return musicAnalysis.analyze(request.taskId, request.projectPath, request.source);
  });
  handle('link:cancel-music-analysis', (_event, value: unknown) => { musicAnalysis.cancel(musicAnalysisControlSchema.parse(value).taskId); });
  handle('link:analyze-audio-beats', async (_event, value: unknown) => {
    const payload = audioAnalysisRequestSchema.parse(value);
    await projectAccess.assetFiles(payload.projectPath, [payload.source.relativePath]);
    return audioEditService.analyze(payload.projectPath, payload.source);
  });
  handle('link:render-audio-segments', async (_event, value: unknown) => {
    const payload = audioRenderRequestSchema.parse(value);
    if (showRunning()) throw new Error('请停止播放后编辑音频');
    await projectAccess.assetFiles(payload.projectPath, [payload.source, ...(payload.tracks ?? []).map(track => track.source)].map(source => source.relativePath));
    if (payload.durationMs !== undefined && !payload.tracks) throw new Error('歌曲总长只能和音轨一起渲染');
    return payload.tracks ? audioEditService.mix(payload.projectPath, payload.tracks, payload.durationMs) : audioEditService.render(payload.projectPath, payload.source, payload.segments);
  });
  handle('link:generate-waveform', (_event, payloadValue: unknown) => {
    const payload = linkWaveformGeneratePayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.projectPath);
    const sourcePath = projectAccess.assetPath(new URL(payload.url).pathname.slice(1));
    if (!sourcePath) throw new Error('波形素材链接已失效，请重新打开节目');
    return waveformService.ensure(payload.projectPath, sourcePath, payload.sha256, payload.durationMs, payload.rebuild);
  });
  handle('link:load-waveform-cache', (_event, payloadValue: unknown) => {
    const payload = linkWaveformCachePayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.projectPath);
    return projectService.loadWaveformCache(payload.projectPath, payload.sha256).then(cache => cache?.peaks ?? null);
  });
  handle('link:save-waveform-cache', (_event, payloadValue: unknown) => {
    const payload = linkWaveformCacheSavePayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.projectPath);
    // Peaks from the page come without a checked source file, so they are saved unverified.
    return projectService.saveWaveformCache(payload.projectPath, payload.sha256, payload.peaks, false);
  });
  handle('link:inspect-project-assets', async (_event, pathValue: unknown, projectValue: unknown) => {
    const path = linkFilePathSchema.parse(pathValue); const project = parseLinkProject(projectValue);
    await projectAccess.assetFiles(path, projectFileReferences(project).map(file => file.relativePath));
    return projectService.inspectAssets(path, project);
  });
  handle('link:inspect-media-assets', async (_event, value: unknown) => {
    const payload = linkMediaInspectionPayloadSchema.parse(value);
    await projectAccess.assetFiles(payload.projectPath, payload.assets.map(asset => asset.relativePath));
    return projectService.inspectMediaAssets(payload.projectPath, payload.assets, 'availability');
  });
  handle('link:find-missing-asset-files', (_event, value: unknown) => assetRelinkRequests.findMissing(linkProjectAssetFilesPayloadSchema.parse(value)));
  handle('link:pick-asset-source-directory', async (_event, pathValue: unknown) => {
    const projectPath = linkFilePathSchema.parse(pathValue);
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '选择原工程文件夹（原 .tblink 所在的文件夹）',
      defaultPath: dirname(projectPath),
      properties: ['openDirectory']
    });
    const directory = result.canceled ? null : result.filePaths[0] ?? null;
    assetRelinkRequests.pickedSourceDirectory(directory);
    return directory;
  });
  handle('link:relink-asset-files', (_event, value: unknown) => {
    if (showRunning()) throw new Error('请停止播放后找回素材');
    return assetRelinkRequests.relink(linkProjectAssetRelinkPayloadSchema.parse(value));
  });
  handle('link:p1-detect-current-project', async () => {
    const detection = await integrationDetector.detect();
    const title = detection.applications.p1.windowTitle?.trim() ?? '';
    if (!title.toLocaleLowerCase('en-US').endsWith('.hia')) {
      throw new Error('P1 现在没有打开已保存的 .hia 工程。请先在 P1 里保存工程，或手动选择 .hia 文件');
    }
    const candidate = title.replaceAll('/', '\\');
    const fileStat = await stat(candidate);
    if (!fileStat.isFile()) throw new Error(`找不到 P1 当前的工程文件：${candidate}`);
    chosenFiles.choose(candidate);
    return candidate;
  });
  handle('link:p1-pick-project', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 Hirender P1 音频工程',
      properties: ['openFile'],
      filters: [{ name: 'Hirender P1 音频工程', extensions: ['hia'] }]
    });
    const path = result.canceled ? null : result.filePaths[0] ?? null;
    if (path) chosenFiles.choose(path);
    return path;
  });
  const p1Imports = new Map<string, { senderId: number; controller: AbortController }>();
  handle('link:p1-import-cancel', (event, value: unknown) => {
    const id = z.string().uuid().parse(value);
    const task = p1Imports.get(id);
    if (task?.senderId === event.sender.id) task.controller.abort();
  });
  handle('link:p1-import-project', async (event, payloadValue: unknown) => {
    const payload = linkP1ProjectImportPayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.linkProjectPath); chosenFiles.require(payload.p1ProjectPath);
    const id = payload.progressId;
    if (id && p1Imports.has(id)) throw new Error('P1 导入任务编号重复');
    const controller = new AbortController();
    if (id) p1Imports.set(id, { senderId: event.sender.id, controller });
    try {
      const result = await p1ProjectService.importProject(payload.p1ProjectPath, payload.linkProjectPath, {
        signal: controller.signal,
        ...(id ? { onProgress: (progress: Omit<LinkP1ProjectImportProgress, 'id'>) => {
          if (!controller.signal.aborted && !event.sender.isDestroyed()) event.sender.send('link:p1-import-progress', linkP1ProjectImportProgressSchema.parse({ id, ...progress } satisfies LinkP1ProjectImportProgress));
        } } : {})
      });
      // Each song's MidiStartTime as P1 wrote it: the start its console timeline is lined up with.
      await logger.record({ level: result.skippedItems?.length ? 'warning' : 'info', category: 'operator', device: 'P1', result: 'succeeded',
        message: `已从 P1 读取 ${result.items.length} 首歌${result.skippedItems?.length ? `，${result.skippedItems.length} 首需要修复` : ''}`,
        details: { source: result.sourcePath, songs: result.items.map(item => ({ title: item.title, midiStartTime: item.p1Media.midiStartTime, durationMs: item.referenceAudio.durationMs, ...item.p1Media.sourceTrim ? { trim: item.p1Media.sourceTrim } : {} })),
          skipped: result.skippedItems?.map(item => ({ title: item.title, reason: item.reason })) ?? [] } });
      return result;
    } catch (error) {
      await logger.record({ level: 'error', category: 'operator', device: 'P1', result: 'failed', message: `P1 工程读取失败：${error instanceof Error ? error.message : String(error)}` });
      throw error;
    } finally { if (id) p1Imports.delete(id); }
  });
  handle('link:p1-preview-export', (_event, payloadValue: unknown) => {
    const payload = linkP1ProjectExportPreviewPayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.linkProjectPath); chosenFiles.require(payload.p1ProjectPath);
    return p1ProjectService.previewExport(payload.p1ProjectPath, payload.linkProjectPath, payload.project);
  });
  handle('link:p1-export-project', async (_event, payloadValue: unknown) => {
    const payload = linkP1ProjectExportPayloadSchema.parse(payloadValue);
    projectAccess.requireShown(payload.linkProjectPath); chosenFiles.require(payload.p1ProjectPath);
    const result = await p1ProjectService.exportProject(
      payload.p1ProjectPath,
      payload.linkProjectPath,
      payload.project,
      payload.expectedSourceSha256
    );
    await logger.record({ level: 'info', category: 'operator', device: 'P1', result: 'succeeded', message: `已写出 P1 工程：${result.outputPath}`,
      details: { songs: result.itemBindings.map(binding => ({ itemId: binding.itemId, midiStartTime: binding.p1Media.midiStartTime })) } });
    return result;
  });
  handle('link:load-profile', () => profileStore.loadProfile());
  let profileWrite = Promise.resolve();
  const saveIntegrationProfile = async (payloadValue: unknown): Promise<void> => {
    const result = linkIntegrationProfileSavePayloadSchema.safeParse(payloadValue);
    if (!result.success) {
      const issues = result.error.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code, message: issue.message }));
      await logger.record({ level: 'error', category: 'device', device: '连接配置', result: 'failed',
        message: '连接配置校验失败', details: { issues } });
      throw new Error(`连接配置校验失败：${issues.map(issue => `${issue.path}：${issue.message}`).join('；')}`);
    }
    const payload = result.data;
    const profile = payload.profile;
    const previous = await profileStore.loadProfile();
    requireChosenPrograms(profile, previous, chosenPrograms, chosenFolders);
    if (payload.obsPassword !== undefined) knownSecrets.add(payload.obsPassword);
    try {
      if (payload.obsPassword !== undefined) await profileStore.saveCredential(profile.obs.credentialId, payload.obsPassword);
      const volume = profile.internalPlayer?.masterVolume ?? 100;
      const previousVolume = previous?.internalPlayer?.masterVolume ?? 100;
      if (volume !== previousVolume) await player().setMasterVolume(volume);
      try { await profileStore.saveProfile(profile); }
      catch (error) {
        if (volume !== previousVolume) await player().setMasterVolume(previousVolume);
        throw error;
      }
    }
    catch (error) {
      await logger.record({ level: 'error', category: 'device', device: '连接配置', result: 'failed',
        message: `连接配置写入失败：${error instanceof Error ? error.message : String(error)}` });
      throw error;
    }
  };
  handle('link:save-profile', (_event, value: unknown) => {
    const write = () => saveIntegrationProfile(value);
    profileWrite = profileWrite.then(write, write);
    return profileWrite;
  });
  handle('link:security-availability', () => safeStorage.isEncryptionAvailable());
  handle('link:security-preflight', async () => {
    try {
      const profile = await requireProfile(profileStore);
      const password = await profileStore.loadObsPassword(profile.obs.credentialId);
      knownSecrets.add(password);
      const probe = JSON.stringify(redactValue({ password, message: `probe:${password}` }, [password]));
      return {
        credentialDecryptable: true,
        logRedactionReady: password.length === 0 || !probe.includes(password),
        error: null
      };
    } catch (error) {
      return {
        credentialDecryptable: false,
        logRedactionReady: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });
  // A pending installation, a failed login or a settings edit must never retarget a running show.
  let lastConnected: IntegrationProfile | null = null;
  const canSwitchCollection = () => !showRunning() && !nativePlaybackActive();
  const logCollectionFailure = (error: unknown) => obsSetupLog.record({ level: 'warning', category: 'device', device: 'obs',
    result: 'failed', message: 'OBS 已连接，原片定位升级未完成。' + String(error) });
  const connectWith = async (logFailure: boolean, verifiedProfile?: IntegrationProfile, candidatePassword?: string,
    copy?: MediaCollectionCopy | null): Promise<LinkObsSnapshot> => {
    const profile = verifiedProfile ?? await requireProfile(profileStore);
    let connected: LinkObsSnapshot;
    try {
      const password = candidatePassword ?? await profileStore.loadObsPassword(profile.obs.credentialId);
      knownSecrets.add(password);
      checkObsStartupAllowed();
      const address = profile.obs.webSocketUrl;
      connected = await obs.connect(address, password, profile.obs.startupTimeoutMs, error => localObsConnectFailure(address, error,
        async () => (await integrationDetector.detectObs(profile.obs.executablePath)).running, locateLocalObs),
        copy ? { plan: copy, canSwitch: canSwitchCollection, failed: logCollectionFailure } : undefined);
    } catch (error) {
      if (logFailure) await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed',
        message: `OBS 连接失败：${error instanceof Error ? error.message : String(error)}`, details: { address: profile.obs.webSocketUrl } });
      throw error;
    }
    if (connected.status === 'connected') {
      lastConnected = profile;
      try { await obs.checkShutter(); }
      catch (error) { await obsSetupLog.record({ level: 'warning', category: 'device', device: 'obs',
        message: 'OBS 已连接，无法核实慢门和粒子滤镜。' + String(error), result: 'failed' }); }
      connected = obs.getSnapshot();
    }
    // Resolve the local bridge during explicit connection, not inside the one
    // second playback admission window. Discovery failure does not undo auth.
    if (connected.status === 'connected' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(profile.obs.webSocketUrl).hostname)) {
      try { await nativeSeek.prepare(profile.obs.webSocketUrl); }
      catch (error) { await obsSetupLog.record({ level: 'warning', category: 'device', device: 'OBS 原生媒体',
        message: `OBS 已连接，但联动台的 OBS 媒体组件识别失败：${error instanceof Error ? error.message : String(error)}`, result: 'failed' }); }
    }
    return connected;
  };
  const reconnectObs = async (): Promise<LinkObsSnapshot> => {
    const target = lastConnected;
    if (!target) throw new Error('还没有确认过 OBS 的连接地址');
    if (target.obs.connectionMethod === 'automatic') {
      const process = await processManager.refresh('obs', processConfiguration(target, 'obs'));
      await verifyLocalObsTarget(target.obs, process, locateLocalObs);
    }
    return connectWith(false, target);
  };
  const reconnector = new ObsReconnector({ connect: reconnectObs, now: () => performance.now(),
    schedule: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
    log: entry => { void logger.record({ ...entry, category: 'device', device: 'obs' }).catch((error: unknown) => console.error('OBS 自动重连日志未能保存', error)); },
    changed: () => sendToRenderer('link:obs-status', obsWithReconnect(obs.getSnapshot())) });
  obsReconnector = reconnector;
  const connectObs = (): Promise<LinkObsSnapshot> => reconnector.manual(() => connectWith(true));
  handle('link:obs-disconnect', () => reconnector.manualDisconnect(async () => { lastConnected = null; await obs.disconnect(); }));
  handle('link:obs-snapshot', () => obsWithReconnect(obs.getSnapshot()));
  let inventoryWarningKey = '';
  handle('link:obs-inventory', async (): Promise<LinkObsInventory> => {
    const inventory = await obs.readInventory();
    const warnings = z.record(z.string(), z.string()).parse(inventory.sourceSizeErrors ?? {});
    const key = JSON.stringify(Object.entries(warnings).sort());
    if (key !== inventoryWarningKey && Object.keys(warnings).length > 0) {
      await obsSetupLog.record({ level: 'warning', category: 'device', device: 'obs', result: 'failed',
        message: '部分 OBS 来源读不到尺寸，其他场景已读取，可以继续播放', details: warnings });
    }
    inventoryWarningKey = key;
    return inventory;
  });
  handle('link:obs-media-scenes-prepare', async (_event, pathValue: unknown, projectValue: unknown, preciseSeekingValue: unknown) => {
    const canSend = showState!.beginPictureEdit('obs.standalonePrepare');
    const path = linkFilePathSchema.parse(pathValue); const plan = obsMediaScenePlanSchema.parse(projectValue);
    const preciseSeeking = z.boolean().parse(preciseSeekingValue);
    if (obs.getSnapshot().status !== 'connected') throw new Error('请先连接 OBS，再同步素材场景');
    await projectAccess.assetFiles(path, plan.mediaAssets.map(asset => asset.relativePath));
    const inspected = await projectService.inspectMediaAssets(path, plan.mediaAssets);
    const targets = materialSceneTargets(plan);
    for (const [index, target] of targets.entries()) {
      if (!canSend()) throw new Error('节目已切换，已取消这次素材准备');
      const { asset } = target;
      const absolutePath = projectService.resolveMediaAsset(path, asset.relativePath);
      if (!inspected[asset.id]?.fileAvailable) throw new Error(`素材文件读不了：${asset.name}`);
      const generation = { startedAt: 0 };
      const playbackPath = preciseSeeking && asset.kind === 'video'
        ? await mediaPreviewService.ensureObsSeekVideo(path, asset.relativePath, asset.sha256, 'hardware', () => {
          generation.startedAt = performance.now();
          sendToRenderer('link:obs-media-preparation', obsMediaPreparationSchema.parse({ assetName: asset.name, index, total: targets.length }));
          void logger.record({ level: 'info', category: 'device', device: 'obs', message: `正在准备 OBS 画面：${asset.name}（${index + 1}/${targets.length}）`, result: 'running' })
            .catch((error: unknown) => console.error('定位缓存日志未能写入', error));
        }) : absolutePath;
      if (generation.startedAt) await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', message: `OBS 画面已准备好：${asset.name}`,
        result: 'succeeded', details: { elapsedMs: Math.round(performance.now() - generation.startedAt) } });
      await obs.guardPlaybackOperation(canSend, () => obs.preparePlaybackMedia(() =>
        obs.mediaScenes.prepare(plan.projectId, asset, absolutePath, playbackPath, obsMediaCachePaths(path, asset.sha256), target)));
    }
  });
  handle('link:obs-source-create', (_event, value: unknown) => obs.sources.create(obsSourceCreateSchema.parse(value)));
  handle('link:obs-source-options', (_event, value: unknown) => obs.sources.options(obsSourceNameSchema.parse(value)));
  handle('link:obs-source-cancel', (_event, value: unknown) => obs.sources.cancel(obsSourceNameSchema.parse(value)));
  handle('link:obs-source-apply', async (_event, value: unknown) => {
    const payload = obsSourceApplySchema.parse(value);
    if (payload.projectAsset) await projectAccess.assetFiles(payload.projectAsset.projectPath, [payload.projectAsset.relativePath]);
    else if (payload.settings.path) chosenFiles.require(payload.settings.path);
    const settings = payload.projectAsset ? { ...payload.settings, path: projectService.resolveMediaAsset(payload.projectAsset.projectPath, payload.projectAsset.relativePath) } : payload.settings;
    return obs.sources.apply(payload.inputName, settings);
  });
  obs.liveEditor.subscribe(() => sendToRenderer('link:obs-live-changed', null));
  handle('link:obs-output-status', () => obs.readOutputStatus());
  handle('link:obs-projector-displays', () => obs.readProjectorDisplays());
  handle('link:obs-projector-open', (_event, value: unknown) => obs.openProjector(obsProjectorSelectionSchema.parse(value)));
  const editorHost = app.isPackaged ? join(process.resourcesPath, 'phosphor-host/tblink-phosphor-host.exe')
    : join(__dirname, '../../../../tools/phosphor-host/bin/tblink-phosphor-host.exe');
  if (includesPixelDesk) {
    function lampWorkspace(id: 'qlc' | 'madrix', product: 'QLC+' | 'MADRIX 5', executable: string): NativeEditorWorkspace {
      const workspace = new NativeEditorWorkspace(editorHost, join(app.getPath('userData'), id + '-runtime.json'),
        message => sendToRenderer('link:' + id + '-closed', message), product);
      handle('link:' + id + '-position', (_event, value: unknown) =>
        workspace.position(mainWindow!.getNativeWindowHandle().readBigUInt64LE().toString(), vjEditorBoundsSchema.nullable().parse(value)));
      handle('link:' + id + '-choose', async () => {
        const choice = await dialog.showOpenDialog(mainWindow!, { title: '选择已安装的 ' + product + ' 主程序', properties: ['openFile'],
          filters: [{ name: executable, extensions: ['exe'] }] });
        if (choice.canceled || !choice.filePaths[0]) return false;
        await workspace.select(choice.filePaths[0]);
        return true;
      });
      return workspace;
    }
    qlcWorkspace = lampWorkspace('qlc', 'QLC+', 'qlcplus5.exe');
    madrixWorkspace = lampWorkspace('madrix', 'MADRIX 5', 'MADRIX.exe');
    let qlcInstallation: Promise<void> | null = null;
    handle('link:qlc-install', () => {
      if (!process.env.LOCALAPPDATA) throw new Error('无法确定本机的软件安装目录。');
      qlcInstallation ??= installQlc(process.env.LOCALAPPDATA, fetch)
        .then(executable => qlcWorkspace!.select(executable))
        .finally(() => { qlcInstallation = null; });
      return qlcInstallation;
    });
    handle('link:madrix-download', () => shell.openExternal('https://www.madrix.com/download/MADRIX_Full_Install.exe'));
  }
  handle('link:phosphor-panel', async (_event, title: unknown) => {
    try {
      const panel = phosphorPanelSchema.parse(title);
      await columns.open();
      await drops.showPanel(panel);
    }
    catch (error) {
      await logger.record({ level: 'error', category: 'device', device: 'VJ', message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  });
  handle('link:phosphor-drop-accept', (_event, id: unknown) => drops.accept(z.string().uuid().parse(id), chosenFiles));
  phosphorWorkspace = new NativeEditorWorkspace(editorHost, join(app.getPath('userData'), 'phosphor-runtime.json'),
    message => sendToRenderer('link:phosphor-closed', message), 'Phosphor', drops);
  handle('link:phosphor-position', async (_event, value: unknown) => {
    const bounds = vjEditorBoundsSchema.nullable().parse(value);
    if (bounds) await columns.open();
    await phosphorWorkspace!.position(vjParent(), bounds);
  });
  handle('link:phosphor-choose', async () => {
    const choice = await dialog.showOpenDialog(mainWindow!, { title: '选择 Phosphor 编辑器', properties: ['openFile'],
      filters: [{ name: 'Phosphor.exe', extensions: ['exe'] }] });
    if (choice.canceled || !choice.filePaths[0]) return false;
    await phosphorWorkspace!.select(choice.filePaths[0]);
    return true;
  });
  handle('link:vj-state', () => obs.getSnapshot().status === 'connected'
    ? obs.vj.readSetup(() => obs.readProjectorDisplays()) : obs.vj.snapshot());
  obs.vj.subscribe(state => sendToRenderer('link:vj-engine-state', state));
  handle('link:vj-frame', (_event, target: unknown) => obs.readVjFrame(vjFrameTargetSchema.parse(target)));
  handle('link:vj-locate', async (_event, value: unknown) => {
    const { sessionId, projectId, itemId, positionMs, scrubbing, targets, scope, picture } = vjLocateSchema.parse(value);
    if (documentState?.sessionId !== sessionId || documentState.projectId !== projectId) return;
    // While the internal player owns the song it must resolve the drag against its own version.
    const stopped = scrubbing ? null : showState!.beginPictureEdit('editor.preview');
    const latest = stopped ? vjControl.editorPosition() : null;
    const current = () => documentState?.sessionId === sessionId && (!stopped || stopped()) && (!latest || latest());
    const obsCurrent = vjControl.obsPosition(current);
    try {
      if (scrubbing === 'finish') return await vjControl.finishDrag(projectId, itemId);
      if (scrubbing) return await vjControl.scrub(projectId, itemId, positionMs);
      await Promise.all([vjControl.locate(projectId, targets, current, scope, positionMs, true),
        picture && obsCurrent() && obs.getSnapshot().status === 'connected' ? launchVjMedia(picture, obsCurrent, true) : undefined]);
    } catch (error) {
      if (!current()) return;
      const message = '大屏定位失败。' + (error instanceof Error ? error.message : String(error));
      obs.vj.reportCueFault(message);
      await logger.record({ level: 'error', category: 'device', device: 'VJ', message });
      throw error;
    }
  });
  handle('link:vj-resume', async () => { await vjControl.resume(); return obs.vj.snapshot(); });
  handle('link:vj-canvas-transport', async (_event, value: unknown) => {
    const action = z.enum(['prepare', 'play', 'pause']).parse(value);
    if (action !== 'prepare') vjControl.take();
    return obs.vj.canvasTransport(action);
  });
  handle('link:vj-launch', (_event, value: unknown) => {
    const clip = vjLaunchSchema.parse(value);
    return launchVjMedia(clip, vjControl.take(), Boolean(clip.canvasMix));
  });
  handle('link:vj-group', (_event, value: unknown, editing: unknown) => launchVjMedia(vjGroupLaunchSchema.parse(value), vjControl.take(), z.boolean().optional().parse(editing)));
  handle('link:vj-blackout', (_event, value: unknown) => obs.vj.blackout(z.boolean().parse(value)));
  handle('link:vj-mix', (_event, value: unknown) => obs.vj.mixTo(vjMixSchema.parse(value)));
  handle('link:vj-eject', (_event, value: unknown) => {
    const deck = vjDeckSchema.parse(value);
    ++vjIntent;
    vjLaunchSequence.delete(deck);
    return obs.vj.eject(deck);
  });
  handle('link:vj-map-output', async (_event, value: unknown) => {
    const output = vjMapOutputSchema.parse(value);
    if (output.assets?.length) await ensureVjAccess();
    await obs.vj.map(output, await resolveVjRegionAssets(output.assets));
  });
  handle('link:vj-test-pattern', (_event, value: unknown) => obs.vj.testPattern(vjTestPatternSchema.parse(value)));
  handle('link:vj-drag-geometry', (_event, value: unknown) => obs.vj.dragGeometry(vjGeometryDragSchema.parse(value)));
  handle('link:obs-live-scene', () => obs.liveEditor.read());
  // A scene switched in OBS during a song: the song's picture decides whether it was taken over by hand (R8).
  obs.subscribeProgramScene(sceneName => nativeObs?.programSceneChanged(sceneName));
  handle('link:obs-live-edit', async (_event, value: unknown) => {
    try { await obs.liveEditor.edit(obsLiveEditSchema.parse(value)); }
    catch (error) { await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: String(error) }); throw error; }
  });
  const livePreview = new ObsLivePreview(async address => {
    if (!obs.editorPreview) throw new Error('本机 OBS 预览服务不可用');
    return obs.editorPreview.connectedPid(address);
  });
  obs.subscribe((state) => { if (state.status !== 'connected') nativeSeek.reset(); });
  handle('link:obs-preview-managed-look', async (_event, value: unknown) => {
    const canSend = showState!.beginPictureEdit('editor.preview');
    const allowed = () => { if (!canSend()) throw new Error('节目已切换，已取消这次预览调整'); };
    try {
      allowed();
      if (obs.getSnapshot().status !== 'connected') throw new Error('OBS 未连接');
      const { projectPath, event } = linkManagedMediaExecutionPayloadSchema.strict().parse(value);
      await projectAccess.assetFiles(projectPath, [event.relativePath]);
      const path = projectService.resolveMediaAsset(projectPath, event.relativePath);
      const failure = await obs.guardPlaybackOperation(canSend, () => obs.mediaScenes.relook(event, { path, allowed }));
      if (failure === false) return 'inactive';
      if (failure) throw new Error(failure);
      return 'applied';
    } catch (error) {
      await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: String(error) });
      throw error;
    }
  });
  handle('link:obs-seek-managed-media', async (_event, value: unknown) => {
    const canSend = showState!.beginPictureEdit('editor.preview');
    if (obs.getSnapshot().status !== 'connected') throw new Error('OBS 未连接');
    const payload = linkManagedMediaExecutionPayloadSchema.parse(value);
    await projectAccess.assetFiles(payload.projectPath, [payload.event.relativePath]);
    const absolutePath = projectService.resolveMediaAsset(payload.projectPath, payload.event.relativePath);
    const address = obs.getSnapshot().connectedAddress;
    if (!address) throw new Error('OBS 未连接');
    try {
      // Resolve the transport before starting a short video: process discovery can outlast the clip.
      await nativeSeek.prepare(address);
      await obs.guardPlaybackOperation(canSend, () => obs.mediaScenes.seek(payload.event, absolutePath,
        (name, position) => nativeSeek.seek(address, name, position, canSend), undefined, undefined, 'editor'));
    }
    catch (error) { await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: String(error) }); throw error; }
  });
  handle('link:obs-connect', () => connectObs());
  const obsCommandLine = async (process: ManagedProcessSnapshot) => {
    if (process.pid === null) return '';
    const access = processManager.inspectionAccess('obs');
    if (!process.executablePath || !process.startTime || !access) throw new Error('还没确认 OBS 程序身份，请重新点“一键连接”');
    return readObsCommandLine({ pid: process.pid, executablePath: process.executablePath, startTime: process.startTime, access }, identityHelper);
  };
  const collectionPlan = async (profile: IntegrationProfile, running: boolean, commandLine?: string) => {
    if (running && commandLine === undefined) commandLine = await obsCommandLine(await processManager.refresh('obs', processConfiguration(profile, 'obs')));
    const directory = await localObsConfigDirectory({ obs: profile.obs, roamingDirectory: app.getPath('appData'), running, commandLine: commandLine ?? '' });
    const args = running ? ['--collection', await obs.currentCollectionName()] : profile.obs.arguments;
    return prepareOriginalVideoCollection(directory, args, running);
  };
  const resolveLocalObs = async (readConfiguration: boolean) => {
    const saved = await requireProfile(profileStore);
    const installation = await localObsInstallation(saved, path => integrationDetector.detectObs(path));
    let profile = installation.profile;
    const process = await processManager.refresh('obs', processConfiguration(profile, 'obs'));
    if (process.pid === null) await processManager.assertNoUnverifiableInstance('obs', profile.obs.executablePath);
    else if (process.executablePath?.toLowerCase() !== profile.obs.executablePath.toLowerCase()) {
      throw new Error('正在管理的 OBS 与选中的程序位置不同。请在设置的程序维护中核对 OBS Studio 的位置');
    }
    const commandLine = readConfiguration ? await obsCommandLine(process) : '';
    if (portableObsCommand(commandLine) && !profile.obs.arguments.some(arg => arg === '--portable' || arg === '-p')) {
      profile = { ...profile, obs: { ...profile.obs, arguments: [...profile.obs.arguments, '--portable'] } };
    }
    return { profile, process, commandLine, version: process.fileVersion ?? installation.version };
  };
  const localObsConnection = async (installation: Awaited<ReturnType<typeof resolveLocalObs>>) => {
    const { process, commandLine } = installation, running = process.pid !== null;
    let profile = installation.profile;
    const local = await prepareLocalObsConnection({ obs: profile.obs, roamingDirectory: app.getPath('appData'), running, commandLine, obsVersion: installation.version });
    knownSecrets.add(local.password);
    profile = { ...profile, updatedAt: new Date().toISOString(), obs: { ...profile.obs, connectionMethod: 'automatic', webSocketUrl: local.address } };
    await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', message: '已自动读取本机 OBS 连接配置', details: { address: local.address, source: local.configurationPath, changed: local.changed } });
    return { profile, local };
  };
  const saveConnectedObs = (profile: IntegrationProfile, password: string): Promise<void> => {
    const write = async () => {
      const current = await requireProfile(profileStore);
      const snapshot = obs.getSnapshot();
      if (lastConnected !== profile || snapshot.connectedAddress !== profile.obs.webSocketUrl) throw new Error('OBS 连接已变化，未保存上一次的连接设置');
      await profileStore.saveCredential(profile.obs.credentialId, password);
      await profileStore.saveProfile({ ...current, updatedAt: new Date().toISOString(), obs: { ...current.obs,
        executablePath: profile.obs.executablePath, workingDirectory: profile.obs.workingDirectory, arguments: profile.obs.arguments,
        connectionMethod: 'automatic', webSocketUrl: snapshot.connectedAddress, credentialId: profile.obs.credentialId } });
    };
    profileWrite = profileWrite.then(write, write);
    return profileWrite;
  };
  // Both launch paths compare the bundled binaries before starting OBS. An existing
  // process is never closed by this automatic check.
  const prepareObsComponents = async (executable: string) => {
    const includeDecoder = await supportsOriginalVideo(executable) === true;
    await bridgeSetup.prepare(includeDecoder);
    return includeDecoder;
  };
  const connectLocalObs = async () => {
    if (showRunning()) throw new Error('请先停止节目再连接 OBS');
    try {
      const installation = await resolveLocalObs(true);
      const { profile, local } = await localObsConnection(installation);
      const { process, commandLine } = installation, running = process.pid !== null;
      let targetPid = process.pid;
      let copy: MediaCollectionCopy | null = null;
      if (!running) {
        try {
          const includeDecoder = await prepareObsComponents(profile.obs.executablePath);
          if (includeDecoder) copy = await collectionPlan(profile, false);
        }
        catch (error) { await obsSetupLog.record({ level: 'warning', category: 'device', device: 'obs', message: `OBS 预览组件需要单独修复：${String(error)}` }); }
        const started = await processManager.start('obs', processConfiguration(profile, 'obs'));
        if (started.pid === null) throw new Error('OBS 还没启动');
        targetPid = started.pid;
      }
      if (targetPid === null) throw new Error('还没确认 OBS 程序身份，请重新点“一键连接”');
      await waitForObsEndpoint(local.address, targetPid, profile.obs.startupTimeoutMs, locateLocalObs,
        async () => (await processManager.refresh('obs', processConfiguration(profile, 'obs'))).pid === targetPid);
      // Already the operator's connect: not counted as a second one.
      await connectWith(true, profile, local.password, copy);
      await saveConnectedObs(profile, local.password);
      if (obs.getSnapshot().videoPositioning === 'component' && await supportsOriginalVideo(profile.obs.executablePath) === false)
        obs.markVideoVersionUnsupported();
      if (running && obs.getSnapshot().videoPositioning === 'ready') try {
        if (await collectionPlan(profile, true, commandLine)) obs.markVideoCollectionUpgrade();
      } catch (error) {
        obs.markVideoCollectionUpgrade();
        await logCollectionFailure(error);
      }
      return localObsConnectionResultSchema.parse({ version: 1, address: local.address, password: local.password, snapshot: obsWithReconnect(obs.getSnapshot()) });
    } catch (error) {
      await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: `本机 OBS 自动连接失败：${error instanceof Error ? error.message : String(error)}` });
      throw error;
    }
  };
  let localConnection: ReturnType<typeof connectLocalObs> | undefined;
  handle('link:obs-connect-local', () => {
    // Startup and the one-click button may request the same cold start.
    localConnection ??= reconnector.manual(connectLocalObs).finally(() => { localConnection = undefined; });
    return localConnection;
  });
  let repairPassword: string | undefined;
  let bridgeMaintenance = false;
  let bridgeMaintenanceTask: Promise<void> | null = null;
  let upgradeCollection = false;
  let verifyVideo = false;
  let installingStudio = false;
  let repairCopy: MediaCollectionCopy | null = null;
  let repairProfile: IntegrationProfile | null = null;
  const bridgeSetup = new ObsBridgeSetup({
    install: async (allowElevation, includeDecoder) => {
      checkObsStartupAllowed();
      const files = obsPluginFiles.filter(file => includeDecoder || file.module === 'tblink-realtime-preview');
      return installObsPlugins(files.map(({ name, directory }) => ({ name, source: app.isPackaged
        ? join(process.resourcesPath, 'obs', name) : join(__dirname, '../../../../tools/obs', directory, name) })),
      allowElevation ? elevateObsPluginInstall : undefined);
    },
    process: async () => {
      const profile = repairProfile ?? await requireProfile(profileStore);
      const snapshot = await processManager.refresh('obs', processConfiguration(profile, 'obs'));
      // Plugin maintenance treats "not found" as "not running"; an elevated OBS would still hold the DLL.
      if (snapshot.pid === null && profile.obs.executablePath) await processManager.assertNoUnverifiableInstance('obs', profile.obs.executablePath);
      return snapshot;
    },
    confirm: async (kind, reason) => {
      const decision = await dialog.showMessageBox(mainWindow!, {
        type: 'question', title: '修复 OBS 组件',
        message: kind === 'restart' ? '需要重启 OBS 来加载组件' : '请先正常退出 OBS，再继续',
        detail: `${reason}\n\n${kind === 'restart' ? '请先保存 OBS 场景。确认后联动台会先检查推流和录像状态，再正常关闭这次由联动台启动的 OBS，安装组件并重新连接。' : '当前的 OBS 不是这次由联动台启动的，联动台不会关闭它。请保存场景并正常退出 OBS，然后点“已退出，继续”，联动台会完成安装、启动和连接。'}${kind === 'external' && processManager.inspectionAccess('obs') === 'limited' ? '\n\n这个 OBS 正以管理员身份运行。联动台不会提权启动程序，修复后会用普通方式打开 OBS；需要管理员身份时，可以之后自己重新打开 OBS 再点“一键连接”，新组件在两种方式下都能用。' : ''}`,
        buttons: [kind === 'restart' ? '保存好了，重启并修复' : '已退出，继续', '取消'], defaultId: 1, cancelId: 1
      });
      return decision.response === 0;
    },
    stop: async () => {
      if (showRunning()) throw new Error('请先停止播放，再修复 OBS 组件');
      const profile = repairProfile ?? await requireProfile(profileStore);
      if (obs.getSnapshot().status !== 'connected') await reconnector.manual(() => connectWith(true, profile, repairPassword));
      // The repair closes OBS itself: not reconnected until the repair connects it again.
      await reconnector.manualDisconnect(async () => { await processManager.stop('obs', profile.obs.shutdownTimeoutMs); await obs.disconnect(); });
      nativeSeek.reset();
    },
    start: async () => {
      const profile = repairProfile ?? await requireProfile(profileStore);
      const process = await processManager.refresh('obs', processConfiguration(profile, 'obs'));
      if (process.pid !== null) throw new Error('OBS 又启动了，请在节目停止后重新检查组件');
      await processManager.assertNoUnverifiableInstance('obs', profile.obs.executablePath);
      if (upgradeCollection) repairCopy = await collectionPlan(profile, false);
      const started = await processManager.start('obs', processConfiguration(profile, 'obs'));
      if (started.pid === null) throw new Error('OBS 启动后没有找到它的进程');
      await waitForObsEndpoint(profile.obs.webSocketUrl, started.pid, profile.obs.startupTimeoutMs, locateLocalObs);
    },
    connect: async () => {
      if (obs.getSnapshot().status !== 'connected') {
        const snapshot = await reconnector.manual(() => connectWith(true, repairProfile ?? undefined, repairPassword));
        if (snapshot.status !== 'connected') throw new Error('OBS 组件已安装，但 WebSocket 没有连上，请在「设备连接」里检查设置');
      }
    },
    verify: async () => {
      const profile = repairProfile ?? await requireProfile(profileStore);
      const probe = new ObsLivePreview(locateLocalObs);
      try { await probe.next(profile.obs.webSocketUrl); }
      finally { probe.close(); }
      const state = obs.getSnapshot();
      if (state.connectedAddress !== profile.obs.webSocketUrl) throw new Error('OBS 连接已变化，无法确认当前画面');
      if (verifyVideo) {
        await obs.checkShutter();
        const verified = obs.getSnapshot();
        if (verified.connectedAddress !== profile.obs.webSocketUrl || verified.slowShutter !== 'ready' || verified.particles !== 'ready' || verified.cards !== 'ready') {
          throw new Error('没有读到慢门、粒子或悬浮卡片滤镜，请确认已正常退出旧版 OBS，并用联动台打开本机 OBS');
        }
      }
      if (upgradeCollection && (state.videoPositioning === 'ready' || state.videoPositioning === 'collection')) {
        if (repairCopy) await obs.selectOriginalVideoCollection(repairCopy, canSwitchCollection);
        else if (await collectionPlan(profile, true)) {
          obs.markVideoCollectionUpgrade();
          throw new Error('当前场景集合里的原片需要升级。请保存并正常退出 OBS，联动台将为自有素材创建场景集合副本。');
        }
      }
    }
  });
  const detectStudio = async () => integrationDetector.detectObs((await profileStore.loadProfile())?.obs.executablePath ?? '');
  handle('link:obs-release-check', async () => {
    const [local, release] = await Promise.all([detectStudio(), latestObsRelease()]);
    return obsReleaseStatus(local, release.version);
  });
  handle('link:obs-release-install', async (_event, value: unknown): Promise<void> => {
    const version = obsReleaseVersionSchema.parse(value);
    if (installingStudio || bridgeMaintenance) throw new Error('正在维护 OBS，请稍等');
    const check = () => {
      checkObsStartupAllowed();
      if (!canSwitchCollection()) throw new Error('请先停止节目，再安装 OBS');
    };
    check();
    installingStudio = true;
    try {
      const release = await latestObsRelease();
      assertObsInstallAllowed(await detectStudio(), release, version);
      const decision = await dialog.showMessageBox(mainWindow!, {
        type: 'question', title: '安装 OBS Studio', message: '下载并打开 OBS Studio ' + version + ' 官方安装程序？',
        detail: '将核对安装包和发布者签名。请在安装窗口确认安装位置，完成后用联动台连接本机 OBS 以更新组件。',
        buttons: ['下载并安装', '取消'], defaultId: 1, cancelId: 1
      });
      if (decision.response !== 0) throw new Error('已取消安装 OBS');
      check();
      const file = await downloadObsInstaller(release, app.getPath('temp'));
      assertObsInstallAllowed(await detectStudio(), release, version);
      check();
      const failure = await shell.openPath(file);
      if (failure) throw new Error('无法打开 OBS 安装程序。' + failure);
      await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', message: '已打开 OBS Studio ' + version + ' 官方安装程序' });
    } finally { installingStudio = false; }
  });
  handle('link:obs-bridge-repair', async (_event, value?: unknown): Promise<void> => {
    const components = z.literal('components').optional().parse(value) === 'components';
    if (installingStudio) throw new Error('正在下载 OBS，请稍候');
    if (!canSwitchCollection()) throw new Error('请先停止播放，再修复 OBS 组件');
    if (bridgeMaintenance) throw new Error('正在修复 OBS 组件，请稍等');
    bridgeMaintenance = true;
    repairCopy = null;
    livePreview.close();
    try {
      await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', result: 'running', message: '开始检查 OBS 预览组件：安装、连接和画面验证' });
      bridgeMaintenanceTask = resolveLocalObs(true).then(async installation => {
        const candidate = installation.profile.obs.connectionMethod === 'manual' ? null : await localObsConnection(installation);
        const profile = candidate?.profile ?? installation.profile;
        const state = obs.getSnapshot();
        if (state.status === 'connected' && (state.connectedAddress !== profile.obs.webSocketUrl || installation.process.pid === null)) {
          throw new Error('当前连接与选定的本机 OBS 不一致，未修改组件。请先核对连接地址和程序位置。');
        }
        if (installation.process.pid !== null) await verifyLocalObsTarget(profile.obs, installation.process, locateLocalObs);
        repairProfile = profile;
        repairPassword = candidate?.local.password;
        upgradeCollection = !components && state.videoPositioning === 'collection';
        verifyVideo = components && await supportsOriginalVideo(profile.obs.executablePath) === true;
        if (components && !verifyVideo) throw new Error('这个 OBS 无法加载当前视频组件，请先检查 OBS 更新。预览可单独检查并修复');
        await bridgeSetup.repair(verifyVideo || upgradeCollection);
        if (candidate && lastConnected === profile) await saveConnectedObs(profile, candidate.local.password);
      });
      await bridgeMaintenanceTask;
      await obsSetupLog.record({ level: 'info', category: 'device', device: 'obs', result: 'succeeded', message: 'OBS 组件安装和画面检查都已通过' });
    } catch (error) {
      await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: String(error) });
      throw error;
    } finally { bridgeMaintenance = false; bridgeMaintenanceTask = null; verifyVideo = false; upgradeCollection = false; repairCopy = null; repairProfile = null; repairPassword = undefined; }
  });
  app.on('before-quit', () => livePreview.close());
  const previewEdge = z.number().int().positive().max(960).optional();
  handle('link:obs-live-frame', async (_event, value?: unknown) => {
    const maxEdge = previewEdge.parse(value);
    // Maintenance reports its own errors. The live frame must report the
    // actual read, including when the operator kept the running OBS open.
    if (bridgeMaintenanceTask) await Promise.allSettled([bridgeMaintenanceTask]);
    if (obs.getSnapshot().status !== 'connected') throw new Error('OBS 未连接');
    try {
      // The running OBS process can serve frames even when updating its DLL requires elevation.
      const liveAddress = obs.getSnapshot().connectedAddress;
      if (!liveAddress) throw new Error('OBS 未连接');
      return await livePreview.next(liveAddress, true, maxEdge);
    }
    catch (error) {
      await obsSetupLog.record({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: String(error) });
      throw error;
    }
  });
  handle('link:window-visible', () => Boolean(mainWindow?.isVisible() && !mainWindow.isMinimized()));
  handle('link:obs-live-close', () => { livePreview.close(); });
  obs.subscribe((state) => { if (state.status !== 'connected') { livePreview.close(); } });
  handle('link:obs-source-screenshot', (_event, payloadValue: unknown): Promise<string> => {
    const payload = linkObsSourcePreviewPayloadSchema.parse(payloadValue);
    return obs.getSourceScreenshot(payload.sourceName, payload.width, payload.height);
  });
  handle('link:obs-preview-script', async () => {
    if (!obs.editorPreview) throw new Error('本机 OBS 预览服务不可用');
    const path = await obs.editorPreview.exportScript();
    shell.showItemInFolder(path);
    return path;
  });
  handle('link:obs-preview-status', () => {
    if (!obs.editorPreview) throw new Error('本机 OBS 预览服务不可用');
    return obs.editorPreview.getStatus();
  });
  handle('link:obs-execute', (_event, actionValue: unknown, origin: unknown) => {
    const action = linkActionSchema.parse(actionValue);
    return z.literal('editor').optional().parse(origin) === 'editor'
      ? obs.guardPlaybackOperation(showState!.beginPictureEdit('editor.preview'), () => obs.execute(action))
      : obs.execute(action);
  });
  handle('link:obs-program-source-enabled', (_event, value: unknown) => {
    const request = z.object({ sourceName: z.string().min(1), enabled: z.boolean() }).strict().parse(value);
    return obs.setSourceEnabledInProgramScene(request.sourceName, request.enabled);
  });
  handle('link:obs-execute-managed-media', async (_event, payloadValue: unknown) => {
    const payload = linkManagedMediaExecutionPayloadSchema.parse(payloadValue);
    await projectAccess.assetFiles(payload.projectPath, [payload.event.relativePath]);
    const absolutePath = projectService.resolveMediaAsset(payload.projectPath, payload.event.relativePath);
    const file = await stat(absolutePath);
    if (!file.isFile()) throw new Error(`找不到媒体文件：${absolutePath}`);
    await obs.executeManagedMediaEvent(payload.event, absolutePath);
  });
  handle('link:process-start', async (_event, idValue: unknown): Promise<LinkProcessSnapshot> => {
    const id = linkExternalApplicationIdSchema.parse(idValue);
    const installation = id === 'obs' ? await resolveLocalObs(false) : null;
    const profile = installation?.profile ?? await requireProfile(profileStore);
    // Control connections must not depend on preview plugin maintenance.
    if (installation) {
      const current = installation.process;
      if (current.pid !== null) {
        if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(profile.obs.webSocketUrl).hostname)) {
          await waitForObsEndpoint(profile.obs.webSocketUrl, current.pid, profile.obs.startupTimeoutMs, locateLocalObs);
        }
        return current;
      }
      if (profile.obs.executablePath) await processManager.assertNoUnverifiableInstance('obs', profile.obs.executablePath);
      try { await prepareObsComponents(profile.obs.executablePath); }
      catch (error) {
        await obsSetupLog.record({ level: 'warning', category: 'device', device: 'obs', result: 'failed',
          message: `OBS 预览组件还没准备好，先继续连接 OBS；预览需要单独修复：${String(error)}` });
      }
    }
    const started = await processManager.start(id, processConfiguration(profile, id));
    if (id === 'obs' && started.owned && started.pid !== null) await waitForObsEndpoint(profile.obs.webSocketUrl, started.pid, profile.obs.startupTimeoutMs, locateLocalObs);
    return started;
  });
  handle('link:process-refresh', async (_event, idValue: unknown) => {
    const id = linkExternalApplicationIdSchema.parse(idValue);
    if (id === 'ma2' || id === 'ma3d') {
      const profile = await profileStore.loadProfile();
      const snapshot = await processManager.refresh(id, profile?.[id]);
      if (snapshot.status === 'running' && snapshot.executablePath) chosenPrograms.choose(snapshot.executablePath);
      return snapshot;
    }
    const profile = await requireProfile(profileStore);
    return processManager.refresh(id, processConfiguration(profile, id));
  });
  handle('link:process-stop', async (_event, idValue: unknown) => {
    const id = linkExternalApplicationIdSchema.parse(idValue);
    const profile = await requireProfile(profileStore);
    const configuration = processConfiguration(profile, id);
    // The operator closing OBS is their disconnect: it is not reconnected by itself.
    if (id === 'obs') return reconnector.manualDisconnect(() => processManager.stop(id, configuration.shutdownTimeoutMs));
    return processManager.stop(id, configuration.shutdownTimeoutMs);
  });
  handle('link:process-snapshots', async () => {
    const profile = await profileStore.loadProfile();
    const ids = ['obs', 'p1', 'ma2', 'ma3d'] as const;
    return Promise.all(ids.map(id => {
      if (id === 'ma2' || id === 'ma3d') return processManager.refresh(id, profile?.[id]);
      return profile ? processManager.refresh(id, processConfiguration(profile, id)) : Promise.resolve(processManager.getSnapshot(id));
    }));
  });
  // Refused entries reach the log through the IPC failure entry, once per 30 seconds with a repeat count.
  const windowLogRate = new WindowLogRate();
  handle('link:log-record', (_event, entryValue: unknown) => { windowLogRate.take(); return logger.record(parseLogRecord(entryValue)); });
  handle('link:log-query', (_event, filterValue: unknown) => logger.query(parseLogFilter(filterValue)));
  handle('link:log-open-folder', async () => {
    const directory = join(app.getPath('userData'), 'link-logs');
    await mkdir(directory, { recursive: true });
    const error = await shell.openPath(directory);
    if (error) throw new Error(`无法打开日志文件夹：${error}`);
  });
  handle('link:log-export', async (_event, rangeValue: unknown) => {
    const range = linkLogExportRangeSchema.parse(rangeValue ?? { days: 7 });
    const result = await dialog.showSaveDialog(mainWindow!, { title: '导出运行日志',
      defaultPath: `${app.getName()}-日志-${new Date().toISOString().replaceAll(':', '-')}.txt`,
      filters: [{ name: '文本日志', extensions: ['txt'] }] });
    if (result.canceled || !result.filePath) return null;
    await logger.exportText(result.filePath, buildIdentityLine(), range);
    return result.filePath;
  });
  /** What the main process knows about this machine and run, added to every diagnostic package. */
  const diagnosticEnvironment = async (): Promise<Record<string, unknown>> => {
    const license = await getLicenseStatus().then(status => ({ ...licenseLogDetails(status), message: status.message }),
      (error: unknown) => ({ error: `授权状态读取失败：${error instanceof Error ? error.message : String(error)}` }));
    const crashDumps = await recentCrashDumps(app.getPath('crashDumps')).catch((error: unknown) => `崩溃转储目录读取失败：${error instanceof Error ? error.message : String(error)}`);
    return {
      appVersion: buildVersion, ...buildIdentity(), packaged: app.isPackaged, platform: process.platform, arch: process.arch,
      osRelease: release(), cpu: cpus()[0]?.model ?? '未知', logicalProcessors: cpus().length,
      totalMemoryBytes: totalmem(), freeMemoryBytes: freemem(), uptimeSeconds: Math.round(process.uptime()), versions: process.versions,
      gpuFeatures: app.getGPUFeatureStatus(), processes: app.getAppMetrics(),
      obs: obs.getSnapshot(), ma2: ma2Network.status(), runtimeActive, p1Following: p1Follow?.running() === true, player: nativePlayer?.status ?? null,
      // Which networks this computer is on, for a console that cannot be reached; hardware addresses are left out.
      networkAdapters: Object.entries(networkInterfaces()).flatMap(([name, entries]) => (entries ?? []).filter(entry => entry.family === 'IPv4' && !entry.internal).map(entry => ({ name, address: entry.cidr ?? entry.address }))),
      license, update: updateManager.getStatus(), logSessionId: logger.sessionId,
      crashDumps, crashDumpContentsIncluded: false, collectedAt: new Date().toISOString()
    };
  };
  const feedbackSummary = () => {
    const obsSnapshot = obs.getSnapshot(), ma2Status = ma2Network.status();
    return feedbackEnvironment({ windowsRelease: release(), arch: process.arch, cpu: cpus()[0]?.model ?? '未知', totalMemoryBytes: totalmem(),
      obs: { status: obsSnapshot.status, obsVersion: obsSnapshot.obsVersion }, ma2: { state: ma2Status.state, version: ma2Status.version },
      runtimeActive: showRunning(), playerStatus: nativePlayer?.status?.status ?? null });
  };
  const writeDiagnostic = async (path: string, context: Readonly<Record<string, unknown>>, days: 1 | 7 | 30): Promise<void> => {
    await logger.exportDiagnosticPackage(path, { ...context, environment: await diagnosticEnvironment() }, { days });
  };
  const saveDiagnosticDialog = async (title: string): Promise<string | null> => {
    const result = await dialog.showSaveDialog(mainWindow!, { title,
      defaultPath: `${app.getName()}-诊断-${new Date().toISOString().replaceAll(':', '-')}.tbdiag.gz`,
      filters: [{ name: '团播联动台诊断包', extensions: ['tbdiag.gz'] }] });
    return result.canceled || !result.filePath ? null : result.filePath;
  };
  handle('link:diagnostic-export', async (_event, contextValue: unknown, rangeValue: unknown) => {
    const context = linkDiagnosticContextSchema.parse(contextValue);
    const range = linkLogExportRangeSchema.parse(rangeValue ?? { days: 7 });
    const path = await saveDiagnosticDialog('导出诊断包');
    if (!path) return null;
    await writeDiagnostic(path, context, range.days);
    await logger.record({ level: 'info', category: 'operator', device: '诊断', message: `已导出诊断包（最近 ${range.days} 天）：${path}`, result: 'succeeded' });
    return path;
  });
  // A report goes out even when the license cannot be read: that machine is the one most likely to need help.
  const unreadableIdentity = (error: unknown): FeedbackIdentity =>
    ({ machineCode: null, license: null, licensed: false, licenseSummary: `读取本机授权失败：${error instanceof Error ? error.message : String(error)}`, version: buildVersion });
  const licensedFeedbackIdentity = async (): Promise<FeedbackIdentity> => {
    try {
      const service = await getLicenseService(), status = await service.status();
      return { machineCode: status.machineCode, license: await service.signedLicense(), licensed: status.state === 'active',
        licenseSummary: `${licenseStateLabel[status.state]}${status.state === 'active' ? '' : `：${status.message}`}`, version: buildVersion };
    } catch (error) {
      return unreadableIdentity(error);
    }
  };
  const localTestFeedbackIdentity = async (): Promise<FeedbackIdentity> => {
    try {
      return { machineCode: (await getLocalTestStatus()).machineCode, license: null, licensed: false, licenseSummary: '本地测试模式（不校验授权）', version: buildVersion };
    } catch (error) {
      return unreadableIdentity(error);
    }
  };
  // Keep the local test branch out of any try block: Rollup keeps whatever a try block references, and a release
  // bundle that still carries the local test license is refused at packaging (scripts/require-release-build.mjs).
  const feedbackIdentity = (): Promise<FeedbackIdentity> => localTestAccess ? localTestFeedbackIdentity() : licensedFeedbackIdentity();
  const feedback = new FeedbackService({
    serverUrl: licenseConfig.serverUrl,
    identity: feedbackIdentity,
    environment: feedbackSummary, writeDiagnostic, temporaryDirectory: app.getPath('temp'),
    log: entry => logger.record(entry)
  });
  handle('link:feedback-submit', (_event, draftValue: unknown) => feedback.submit(linkFeedbackDraftSchema.parse(draftValue)));
  handle('link:feedback-save', async (_event, draftValue: unknown): Promise<LinkFeedbackResult> => {
    const draft = linkFeedbackDraftSchema.parse(draftValue);
    const path = await saveDiagnosticDialog('把问题反馈另存为诊断包');
    if (!path) return { outcome: 'cancelled' };
    const identity = await feedbackIdentity();
    await writeDiagnostic(path, feedbackContext(draft, { ...feedbackSummary(), license: identity.licenseSummary.slice(0, 160) }), feedbackRange(draft.occurredAt, Date.now()));
    await logger.record({ level: 'info', category: 'operator', device: '问题反馈', result: 'succeeded',
      message: `问题反馈已另存为文件（${feedbackCategoryLabels[draft.category]}，发生于 ${new Date(draft.occurredAt).toLocaleString('zh-CN', { hour12: false })}）：${path}`,
      details: { category: draft.category, occurredAt: draft.occurredAt, description: draft.description, path } });
    return { outcome: 'saved', path };
  });
}

/** Links stop resolving once their project is closed or replaced (ProjectAccess.assetPath). */
function registerAssetProtocol(access: Pick<ProjectAccess, 'assetPath'>): void {
  protocol.handle('tblink-asset', async (request) => {
    try { await authorizeOutput(); }
    catch (error) { return new Response(error instanceof Error ? error.message : '授权校验失败', { status: 403 }); }
    const url = new URL(request.url);
    const token = url.pathname.slice(1);
    const path = access.assetPath(token);
    if (!path) return new Response('Asset token not found', { status: 404 });
    return assetResponse(path, request, projectAssetMimeType(extname(path)));
  });
}

/** Resolves true once `finish` ran, false when the operator returned to the app. The order is quitInOrder's. */
async function runQuitFlow(profileStore: SecureProfileStore, processManager: ExternalProcessManager, obs: ObsWebSocketAdapter, finish: () => void): Promise<boolean> {
  const ask = (options: Electron.MessageBoxOptions) => mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options);
  return quitInOrder({
    stopAudition: async () => {
      recordQuitStep('退出前停止灯光试听');
      try { await stopAuditionForQuit?.(); return true; }
      catch (error) {
        // Operator decision 2026-10-19: a console that cannot confirm Off (e.g. disconnected)
        // must not keep the console app open for good; the operator chooses.
        const reason = error instanceof Error ? error.message : String(error);
        recordQuitStep('灯光试听停止未完成', { error: reason });
        const choice = await ask({ type: 'warning', title: '灯光试听没能停止', message: '退出前没能确认控台已经关掉这次试听。',
          detail: `${reason}\n\n如果仍然退出，控台上可能还保持着当前的灯光，请到控台手动处理。`, buttons: ['返回软件', '仍然退出'], defaultId: 0, cancelId: 0, noLink: true });
        if (choice.response !== 1) { recordQuitStep('返回软件处理灯光试听'); return false; }
        recordQuitStep('操作员选择仍然退出', { error: reason });
        return true;
      }
    },
    askExternalPrograms: async () => {
      const closeIds: ExternalApplicationId[] = [];
      const owned = (['p1', 'ma3d', 'ma2', 'obs'] as const).map((id) => processManager.getSnapshot(id))
        .filter((snapshot) => snapshot.owned && snapshot.pid !== null);
      for (const snapshot of owned) {
        recordQuitStep('确认外部程序', { id: snapshot.id, pid: snapshot.pid });
        const decision = await dialog.showMessageBox(mainWindow!, {
          type: 'question',
          title: '逐项确认外部程序',
          message: `${snapshot.id} 是这次由联动台启动的`,
          detail: `PID ${String(snapshot.pid)}\n${snapshot.executablePath ?? '路径未知'}\n\n退出联动台时要怎么处理这个程序？`,
          buttons: ['取消退出', '保留它，继续', '正常关闭它'],
          defaultId: 0,
          cancelId: 0,
          noLink: true
        });
        if (decision.response === 0) { recordQuitStep('取消退出', { id: snapshot.id }); return null; }
        if (decision.response === 2) closeIds.push(snapshot.id);
      }
      return closeIds;
    },
    songStarted: () => {
      if (!showRunning() && !nativePlaybackActive()) return false;
      showRuntimeActiveExitWarning();
      return true;
    },
    program: nativeProgram,
    // What the quit asks about is the lights-off list itself (R13): what the program's close owed and did not send, and
    // any Off still owed from before (a stop, a song change, a preview), once every Off on its way was answered.
    faults: { collect: async during => {
      const wall = pixelWall?.release('正在退出，实灯试调已停止')?.then(() => [],
        (error: unknown) => ['实灯试调未能关闭：' + toUserErrorReason(error)]);
      await during(); await p1Follow?.dispose(); await lightingOff?.settled();
      return [...(await wall ?? []), ...(lightingOff?.quitMessages() ?? [])];
    } },
    quitWithLightsOn: async lightsLeftOn => {
      // Asked like the audition's (2026-11-10); it is logged and shown in red as well.
      recordQuitStep('节目的灯光没能关闭', { error: lightsLeftOn.join('\n') });
      const choice = await ask(programLightsQuitPrompt(lightsLeftOn));
      if (choice.response !== 1) { recordQuitStep('返回软件处理节目的灯光'); return false; }
      recordQuitStep('操作员选择仍然退出', { error: lightsLeftOn.join('\n') });
      return true;
    },
    programClosed: closed => {
      recordQuitStep('退出没有完成，窗口重新打开节目');
      sendToRenderer('link:native-program-closed', nativeProgramClosedSchema.parse(closed));
    },
    closeOutputs: async () => {
      const monitor = monitorStopped(() => musicMonitor?.stop(), programFaults);
      try { await editorPreviewPicture?.close(); } finally { try { await closeEngine(); } finally { await monitor; } }
    },
    finish: async closeIds => {
      // Quitting: OBS is not reconnected any more, whether it is closed now or kept.
      obsReconnector?.disarm();
      const status = obs.getSnapshot().status;
      if (status === 'connecting' || status === 'reconnecting') {
        recordQuitStep('停止等待 OBS 连接');
        void obs.disconnect().catch((error: unknown) => recordQuitStep('结束 OBS 连接时出错', { error: String(error) }));
      }
      if (closeIds.length > 0) {
        const profile = await requireProfile(profileStore);
        const failures: string[] = [];
        for (const id of ['p1', 'ma3d', 'ma2', 'obs'] as const) {
          if (!closeIds.includes(id)) continue;
          const snapshot = processManager.getSnapshot(id);
          if (!snapshot.owned || snapshot.pid === null) continue;
          try {
            await processManager.stop(id, processConfiguration(profile, id).shutdownTimeoutMs);
          } catch (error) {
            failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (failures.length > 0) {
          await dialog.showMessageBox(mainWindow!, {
            type: 'warning',
            title: '有些外部程序还在运行',
            message: '以下程序没有关闭（联动台不会强制结束程序）：',
            detail: failures.join('\n'),
            buttons: ['确认并退出']
          });
        }
      }
      recordQuitStep('退出前关闭音乐分析');
      await automaticMusic?.close();
      await midiPorts?.dispose();
      if (discardOnQuit) await discardOpenDocumentRecovery();
      allowWindowClose = true;
      settleRepeatedLogs();
      recordQuitStep('退出流程完成');
      finish();
    },
    record: step => recordQuitStep(step)
  });
}

/** After 不保存: the open document's recovery copy is removed. A failure is logged and never blocks
 * the action; the copy is then offered again the next time the project opens. */
async function discardOpenDocumentRecovery(): Promise<void> {
  const { projectPath, projectId } = documentState;
  if (!recoveryCopies || !projectId) return;
  try {
    await recoveryCopies.discard({ version: 1, projectPath, projectId });
    recordQuitStep('已按“不保存”清除恢复副本', { projectPath });
  } catch (error) {
    recordQuitStep('恢复副本没能清除，下次打开工程时还会提示', { projectPath, error: error instanceof Error ? error.message : String(error) });
  }
}

function recoveryPrompt(offer: RecoveryOffer): Electron.MessageBoxOptions {
  const time = (value: Date): string => value.toLocaleString('zh-CN', { hour12: false });
  const detail = offer.kind === 'file'
    ? [`位置：${offer.projectPath}`, ...offer.movedFrom === undefined ? [] : [`原位置：${offer.movedFrom}（工程文件已移到当前位置）`],
      `未保存改动的最后修改：${time(offer.copySavedAt)}`, `工程文件上次保存：${time(offer.fileModifiedAt)}`, '',
      '恢复：载入这些改动，保存后才写入工程文件。', '丢弃：把恢复副本移到回收站，打开工程文件里的内容。',
      ...offer.copySavedAt < offer.fileModifiedAt ? ['', '恢复副本比工程文件旧，工程文件可能在别处改过，请确认后再选择。'] : []]
    : [`未保存改动的最后修改：${time(offer.copySavedAt)}`, '', '恢复：打开这些内容，保存时选择位置。', '丢弃：把恢复副本移到回收站。'];
  return { type: 'question', title: '发现未保存的改动', noLink: true, buttons: ['恢复', '丢弃'], defaultId: 0, cancelId: 0,
    message: offer.kind === 'file' ? `工程「${offer.name}」有未保存的改动。` : `未命名工程「${offer.name}」有未保存的改动。`, detail: detail.join('\n') };
}

/** Each quit stage with the flags that gate it, so a hang names its stage. */
/** Repeats merged into a summary still owed are written before the app goes. */
function settleRepeatedLogs(): void {
  void ipcLogger?.settleRepeats().catch((error: unknown) => console.error('合并的重复日志未能写入', error));
}

function recordQuitStep(step: string, details: Record<string, unknown> = {}): void {
  void ipcLogger?.record({ level: 'info', category: 'system', device: '退出流程', message: step,
    details: { runtimeActive, p1Following: p1Follow?.running() === true, nativePlayback: nativePlaybackActive(), documentDirty: documentState.dirty, allowWindowClose, quitFlowRunning,
      windows: BrowserWindow.getAllWindows().length, ...details } })
    .catch((error: unknown) => console.error('退出流程日志未能写入', error));
}

let runtimeExitWarningOpen = false;
function showRuntimeActiveExitWarning(): void {
  recordQuitStep('联动还没停止，暂不退出');
  if (runtimeExitWarningOpen) return;
  runtimeExitWarningOpen = true;
  const options = {
    type: 'warning' as const,
    title: '联动还没停止',
    message: '音频或联动还在运行。',
    detail: '请回到播放器停止播放；跟随 P1 时请先停止跟随 P1。如果还有画面联动，等相关来源清理完再退出。',
    buttons: ['返回软件'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  };
  // Keep native status and stop IPC responsive while the warning is visible.
  const warning = mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options);
  void warning.catch((error: unknown) => console.error('显示运行退出提示失败', error)).finally(() => { runtimeExitWarningOpen = false; });
}

function processConfiguration(profile: IntegrationProfile, id: ExternalApplicationId) {
  if (id === 'obs') {
    const root = join(dirname(profile.obs.executablePath), '../..');
    const portable = profile.obs.arguments.some((argument) => argument === '--portable' || argument === '-p')
      || existsSync(join(root, 'portable_mode')) || existsSync(join(root, 'obs_portable_mode'));
    if (!portable) return profile.obs;
    if (!process.env.ProgramData) throw new Error('找不到 OBS 组件所在的文件夹');
    const legacy = existsSync(join(root, 'core', 'obs-websocket', 'obs-websocket.dll'));
    return { ...profile.obs, environment: portablePluginEnvironment(app.getPath('userData'), process.env.ProgramData, legacy) };
  }
  const configuration = profile[id];
  if (!configuration) throw new Error(`${id === 'ma2' ? 'MA2 onPC' : id === 'ma3d' ? 'MA 3D' : 'P1'} 的程序路径还没设置，请在设备设置里选择程序`);
  return configuration;
}

async function requireProfile(store: SecureProfileStore) {
  const profile = await store.loadProfile();
  if (!profile) throw new Error('这台电脑还没有设备设置');
  return profile;
}

function handle<Arguments extends unknown[], Result>(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: Arguments) => Result | Promise<Result>,
  authorization: 'wrapper' | 'listener' = 'wrapper'
): void {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, ...args: Arguments) => {
    const started = performance.now();
    try {
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('拒绝非主窗口的 IPC 请求');
      // Native playback captures cancellation before awaiting authorization. Its
      // request adapter performs the same license check before calling the service.
      if (authorization === 'wrapper') await authorizeProduct(channel, args[0]);
      return await listener(event, ...args);
    } catch (error) {
      recordIpcFailure(channel, performance.now() - started, error);
      throw error;
    }
  });
}

const ipcFailureWindowMs = 30_000;
const ipcFailures = new Map<string, { loggedAt: number; suppressed: number }>();

/** The renderer only receives translated copy; the original stays in the run log.
 * Polled channels repeat the same failure, so one entry per cause per window. */
function recordIpcFailure(channel: string, elapsedMs: number, error: unknown): void {
  if (channel.startsWith('link:ma2-') && error instanceof Error && error.message === MA2_READ_CANCELLED) return;
  const waiting = channel.startsWith('link:ma2-') && error instanceof Error && error.message === MA2_BRIDGE_BUSY_BEFORE_REQUEST;
  const technicalError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (!ipcLogger) { console.error(`IPC ${channel} 失败（运行日志尚未就绪）`, error); return; }
  const key = `${channel}\n${technicalError}`, now = Date.now(), previous = ipcFailures.get(key);
  if (previous && now - previous.loggedAt < ipcFailureWindowMs) { previous.suppressed++; return; }
  ipcFailures.set(key, { loggedAt: now, suppressed: 0 });
  void ipcLogger.record({ level: waiting ? 'info' : 'error', category: 'system', device: 'IPC', message: waiting ? MA2_BRIDGE_BUSY_BEFORE_REQUEST : `${channel} 失败：${technicalError.split('\n')[0]!.slice(0, 300)}`,
    result: waiting ? 'queued' : 'failed', details: { channel, elapsedMs: Math.round(elapsedMs), technicalError: technicalError.slice(0, 8000),
      ...(previous ? { repeatsSinceLastEntry: previous.suppressed } : {}) } })
    .catch((logError: unknown) => console.error(`IPC ${channel} 失败日志未能写入`, logError, error));
}

function sendToRenderer(channel: string, payload: unknown): void {
  const window = mainWindow;
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

function safeFileName(value: string): string {
  const sanitized = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return sanitized || '未命名工程';
}

function parseLogRecord(
  value: unknown
): Omit<LinkLogEntry, 'id' | 'sessionId' | 'timestamp' | 'monotonicMs'> {
  const entry = linkLogRecordSchema.parse(value);
  return {
    level: entry.level,
    category: entry.category,
    message: entry.message,
    ...(entry.projectId !== undefined ? { projectId: entry.projectId } : {}),
    ...(entry.itemId !== undefined ? { itemId: entry.itemId } : {}),
    ...(entry.cueId !== undefined ? { cueId: entry.cueId } : {}),
    ...(entry.actionId !== undefined ? { actionId: entry.actionId } : {}),
    ...(entry.executionId !== undefined ? { executionId: entry.executionId } : {}),
    ...(entry.device !== undefined ? { device: entry.device } : {}),
    ...(entry.result !== undefined ? { result: entry.result } : {}),
    ...(entry.details !== undefined ? { details: entry.details } : {})
  };
}

function parseLogFilter(value: unknown): LinkLogFilter {
  const filter = linkLogFilterSchema.parse(value ?? {});
  return {
    ...(filter.sessionId !== undefined ? { sessionId: filter.sessionId } : {}),
    ...(filter.itemId !== undefined ? { itemId: filter.itemId } : {}),
    ...(filter.cueId !== undefined ? { cueId: filter.cueId } : {}),
    ...(filter.device !== undefined ? { device: filter.device } : {}),
    ...(filter.result !== undefined ? { result: filter.result } : {}),
    ...(filter.limit !== undefined ? { limit: filter.limit } : {})
  };
}

void bootstrap().catch((error: unknown) => {
  dialog.showErrorBox('Luma 启动失败', error instanceof Error ? error.stack ?? error.message : String(error));
  app.exit(1);
});
