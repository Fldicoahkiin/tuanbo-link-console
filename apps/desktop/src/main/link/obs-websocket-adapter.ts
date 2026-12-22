import { ObsLiveEditor } from './obs-live-editor';
import { checkObsRequests, obsConnectFailure } from './obs-compatibility';
import { ObsRequestScheduler } from './obs-request-scheduler';
import { encodeObsAudioWindow, selectObsAudioWindow } from './obs-audio-window';
import { ObsSourceManager } from './obs-source-manager';
import { ObsMediaScenes } from './obs-media-scenes';
import { ObsVjEngine } from './obs-vj-engine';
import type { VjFrameTarget } from '@tb/schema';
import { CARD_FILTER_KIND, DANCE_FILTER_KIND, PARTICLE_FILTER_KIND, SHUTTER_FILTER_KIND } from './obs-picture-layout';
import { EXACT_OBS_VIDEO, type MediaCollectionCopy } from './obs-media-collection';
import { MemoryMaterialOwnLooks, type MaterialOwnLooks } from './obs-material-own-looks';
import type { ObsEditorPreview } from './obs-editor-preview';
import { mkdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { obsProjectorDisplaysSchema, type LinkAction, type ObsProjectorDisplays, type ObsProjectorSelection } from '@tb/schema';
import {
  MANAGED_OBS_SCENE_NAME,
  sameObsProjectorMonitor,
  type DecoderReading,
  type LinkActionExecutor,
  type LinkObsSceneItemTransform,
  type ManagedMediaEvent,
  type MusicReading,
  type PictureReading
} from '@tb/core/link';
import { OBSWebSocket, EventSubscription } from 'obs-websocket-js';

export type ObsConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type ObsConnectionSnapshot = {
  status: ObsConnectionStatus;
  obsVersion: string | null;
  webSocketVersion: string | null;
  error: string | null;
  /** Which connection this is: every time OBS becomes connected it gets a new number, so a check made on an earlier
   * connection is not shown for this one (status-center, check-basis.ts). */
  connection: number;
  connectedAddress?: string;
  revision: number;
  cards?: 'ready' | 'missing' | 'unknown';
  choreography?: 'ready' | 'missing' | 'unknown';
  particles?: 'ready' | 'missing' | 'unknown';
  slowShutter?: 'ready' | 'missing' | 'unknown';
  videoPositioning?: 'ready' | 'component' | 'collection' | 'unsupported';
};

export type ObsInventory = {
  scenes: string[];
  inputs: string[];
  inputKinds: Record<string, string>;
  /** Input kinds reported by this OBS connection. Used to avoid offering sources the installation cannot create. */
  availableInputKinds: string[];
  inputAudioStates: Record<string, { supported: boolean; muted: boolean | null; error: string | null }>;
  sceneItems: Record<string, string[]>;
  filters: Record<string, string[]>;
  transitions: string[];
  videoSettings: { baseWidth: number; baseHeight: number; outputWidth?: number; outputHeight?: number };
  sourceSizes: Record<string, { width: number; height: number }>;
  sourceSizeErrors?: Record<string, string>;
  sceneItemTransforms: Record<string, Record<string, LinkObsSceneItemTransform>>;
};

export type ObsOutputStatus = {
  streaming: boolean;
  recording: boolean;
};

type StatusListener = (snapshot: ObsConnectionSnapshot) => void;
/** `checked`: the connection on which OBS last confirmed that item is this source
 * and is shown; null from when a show goes out until OBS answers it, from when a
 * hide of it went out and did not succeed, and from when OBS reports a change to
 * that item or its scene, until it is checked again. */
type ShownSource = { sceneName: string; sceneItemId: number; checked: number | null };
/** One material the picture read-back asks about (R8): `inputName` the decoder standing for it now, null when nothing
 * of it is on air; `positionAt` where the music says it should be at a `performance.now()` time. */
export type PictureDecoderRead = { sourceName: string; inputName: string | null; positionAt: (at: number) => number };
/** The app's own audio input, which carries the music into the scenes it plays in. */
const MUSIC_INPUT_NAME = '团播联动台·内部正式音频';
const MEDIA_READ_STATES: Record<string, DecoderReading['state']> = {
  OBS_MEDIA_STATE_PLAYING: 'playing', OBS_MEDIA_STATE_PAUSED: 'paused', OBS_MEDIA_STATE_STOPPED: 'stopped', OBS_MEDIA_STATE_ENDED: 'ended',
  OBS_MEDIA_STATE_OPENING: 'opening', OBS_MEDIA_STATE_BUFFERING: 'opening', OBS_MEDIA_STATE_ERROR: 'error'
};

const MEDIA_ACTIONS: Record<Extract<LinkAction, { kind: 'obs.mediaAction' }>['action'], string> = {
  restart: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
  start: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
  stop: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP',
  pause: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
  next: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_NEXT',
  previous: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PREVIOUS'
};
const DEFAULT_REQUEST_TIMEOUT_MS = 2_000;
// OBS rebuilds the full source graph before acknowledging a collection change.
// The reply and the matching event share this single offline maintenance budget.
const COLLECTION_LOAD_MS = 10_000;

export class ObsWebSocketAdapter implements LinkActionExecutor {
  readonly id = 'obs-websocket-5';
  readonly liveEditor: ObsLiveEditor;
  readonly sources: ObsSourceManager;
  private changingCollection = false;
  readonly mediaScenes: ObsMediaScenes;
  readonly vj: ObsVjEngine;
  private readonly client: OBSWebSocket;
  private readonly requests: ObsRequestScheduler;
  private readonly listeners = new Set<StatusListener>();
  private readonly inventoryListeners = new Set<() => void>();
  private readonly programListeners = new Set<(sceneName: string) => void>();
  /** The music reaches OBS through the app's own audio item in the scenes a song plays (R8): then a scene on program
   * without it means the audience does not hear the song. False when it goes through desktop audio, or is off. */
  private musicThroughItem = false;
  private globalMusicActive = false;
  /** Per scene, whether it carries the app's audio item, directly or one nested scene or group down; emptied on any
   * change to scenes or their items, and on every connect. */
  private readonly musicCarried = new Map<string, boolean>();
  private musicEpoch = 0;
  /** A scene transition is running: the read-back does not judge the picture then. */
  private transitioning = false;
  /** Where each program-scene source was shown and not hidden since (a hide that
   * did not succeed does not count), so hiding it, or showing it again, acts on
   * that item. Kept across reconnects: OBS keeps its scene items when only the
   * websocket drops. A record not confirmed on the current connection, or one OBS
   * has since reported a change for, is checked against OBS before it is used. */
  private readonly shownInProgram = new Map<string, ShownSource>();
  /** Bumped by every connect, so a record from an earlier connection is checked first. */
  private connection = 0;
  private checkingReadiness = false;
  private availableRequests = new Set<string>();
  private availableInputKinds = new Set<string>();
  private snapshot: ObsConnectionSnapshot = {
    status: 'disconnected',
    obsVersion: null,
    webSocketVersion: null,
    error: null,
    connection: 0,
    revision: 0
  };

  constructor(
    private readonly screenshotsDirectory: string,
    client: OBSWebSocket = new OBSWebSocket(),
    private readonly requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    readonly editorPreview?: ObsEditorPreview,
    /** Where the console's material decoders keep their own look in OBS (0.5.9 E16): on this machine in the app. */
    ownLooks: MaterialOwnLooks = new MemoryMaterialOwnLooks(),
    textureDirectory?: string,
    private readonly confirmWindow?: (address: string, timeoutMs: number) => Promise<void>
  ) {
    this.client = client;
    this.requests = new ObsRequestScheduler(requestTimeoutMs, error => {
      this.mediaScenes.clear(); this.editorPreview?.clear();
      this.updateSnapshot({ status: 'error', error: error.message });
    });
    this.liveEditor = new ObsLiveEditor(client, (operation, label) => this.request(operation, label), operation => this.requests.run('control', operation),
      (sceneName, sceneItemId) => this.mediaScenes.beforeLiveTransform(sceneName, sceneItemId),
      (width, height) => this.mediaScenes.observeCanvas(width, height));
    this.sources = new ObsSourceManager(client, (operation, label) => this.request(operation, label), operation => this.requests.run('control', operation));
    // Material scenes put the song's picture on air: the `program` tier (OBS 请求谁先发).
    // Prepared inside `preparePlaybackMedia` they stay in `background`.
    this.vj = new ObsVjEngine(client, {
      run: operation => this.requests.run('control', operation),
      request: (operation, label) => this.request(operation, label),
      guard: (current, operation) => this.requests.guarded(current, operation),
      project: ({ connection, monitor }, sceneName) => this.openProjector({ connection, monitor, sceneName }),
      validateTarget: selection => this.requireProjectorDisplay(selection)
    });
    this.client.on('CurrentSceneCollectionChanging', () => this.vj.invalidate());
    this.client.on('ConnectionClosed', () => this.vj.invalidate());
    this.mediaScenes = new ObsMediaScenes(client, (operation, label) => {
      if (this.changingCollection) return Promise.reject(new Error('OBS 正在切换场景集合，已取消画面操作'));
      const current = this.mediaScenes.collectionGuard();
      return this.requests.guarded(current, () => this.request(operation, label)).then(result => {
        if (!current()) throw new Error('OBS 场景集合已更换，旧画面操作的结果已作废');
        return result;
      });
    }, operation => this.requests.run('program', () => this.requests.guarded(this.mediaScenes.collectionGuard(), operation)), ownLooks,
      () => this.markVideoCollectionUpgrade(), textureDirectory, operation => this.requests.maintenance(operation));
    for (const event of ['SceneCreated', 'SceneRemoved', 'SceneNameChanged', 'SceneListChanged'] as const) {
      this.client.on(event, () => this.mediaScenes.invalidateScenes());
    }
    this.client.on('SceneRemoved', ({ sceneName }) => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) this.mediaScenes.clear();
      else this.mediaScenes.invalidateCamera(sceneName);
    });
    this.client.on('SceneNameChanged', ({ oldSceneName }) => {
      if (oldSceneName === MANAGED_OBS_SCENE_NAME) this.mediaScenes.clear();
      else { this.mediaScenes.invalidateCamera(oldSceneName); this.mediaScenes.invalidateLayout(); }
    });
    this.client.on('InputNameChanged', () => this.mediaScenes.invalidateLayout());
    this.client.on('SceneItemEnableStateChanged', ({ sceneName, sceneItemId, sceneItemEnabled }) => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) this.mediaScenes.observeVisibility(sceneItemId, sceneItemEnabled);
      else if (!sceneItemEnabled) this.mediaScenes.cameraReferenceChanged(sceneName);
    });
    this.client.on('SceneItemListReindexed', ({ sceneName, sceneItems }) => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) this.mediaScenes.observeOrder(sceneItems);
    });
    this.client.on('SceneItemCreated', ({ sceneName, sceneUuid, sceneItemId, sourceName, sourceUuid }) => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) this.mediaScenes.observeCreated(sceneUuid, sourceName, sceneItemId, sourceUuid);
      else this.mediaScenes.cameraReferenceChanged(sceneName, { sourceUuid, sceneItemId });
    });
    this.client.on('SceneItemRemoved', ({ sceneName, sceneItemId, sourceName }) => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) {
        this.mediaScenes.invalidateCamera(sourceName, sceneItemId);
        this.mediaScenes.invalidateLayout();
      } else this.mediaScenes.cameraReferenceChanged(sceneName);
    });
    this.client.on('CurrentSceneCollectionChanging', () => {
      this.changingCollection = true;
      this.mediaScenes.clear();
    });
    this.client.on('CurrentSceneCollectionChanged', () => {
      this.mediaScenes.clear();
      this.changingCollection = false;
    });
    this.client.on('CurrentProgramSceneChanged', ({ sceneName }) => {
      this.mediaScenes.programChanged();
      for (const listener of this.programListeners) listener(sceneName);
    });
    this.client.on('SceneTransitionStarted', () => { this.transitioning = true; });
    this.client.on('SceneTransitionEnded', () => { this.transitioning = false; });
    const musicChanged = (): void => { this.musicCarried.clear(); this.musicEpoch++; };
    for (const event of ['SceneRemoved', 'SceneNameChanged', 'SceneListChanged', 'CurrentSceneCollectionChanged', 'InputNameChanged', 'SceneItemCreated',
      'SceneItemRemoved', 'SceneItemEnableStateChanged'] as const) this.client.on(event, musicChanged);
    this.client.on('CurrentProfileChanged', () => this.mediaScenes.invalidateCanvas());
    const inventoryChanged = (): void => { for (const listener of this.inventoryListeners) listener(); };
    for (const event of ['CurrentProfileChanged', 'SceneCreated', 'SceneRemoved', 'SceneNameChanged', 'SceneListChanged', 'CurrentSceneCollectionChanged', 'InputCreated', 'InputRemoved', 'InputNameChanged', 'SceneItemCreated', 'SceneItemRemoved'] as const) {
      this.client.on(event, inventoryChanged);
    }
    // What this app showed may have changed in OBS: another scene collection (an
    // item id may now name another source), its scene removed or renamed (the
    // record follows the new name), its item removed, or turned off by hand or
    // from the live canvas. The record is checked again before it is used. This
    // app's own hide forgets its record as it goes out, before OBS reports it,
    // and remembers it again, to be checked, if that hide does not succeed.
    this.client.on('CurrentSceneCollectionChanged', () => { this.recheckShown(() => true); });
    this.client.on('SceneRemoved', ({ sceneName }) => { this.recheckShown(shown => shown.sceneName === sceneName); });
    this.client.on('SceneNameChanged', ({ oldSceneName, sceneName }) => { this.recheckShown(shown => shown.sceneName === oldSceneName, sceneName); });
    this.client.on('SceneItemRemoved', ({ sceneName, sceneItemId }) => {
      this.recheckShown(shown => shown.sceneName === sceneName && shown.sceneItemId === sceneItemId);
    });
    this.client.on('SceneItemEnableStateChanged', ({ sceneName, sceneItemId, sceneItemEnabled }) => {
      if (!sceneItemEnabled) this.recheckShown(shown => shown.sceneName === sceneName && shown.sceneItemId === sceneItemId);
    });
    this.client.on('ConnectionClosed', (error) => {
      if (this.checkingReadiness) { this.connection++; this.checkingReadiness = false; }
      this.requests.invalidate(new Error(`OBS 连接已关闭：${error.message}`));
      this.availableInputKinds.clear();
      this.mediaScenes.clear();
      this.editorPreview?.clear();
      this.updateSnapshot({ status: 'disconnected', error: error.message });
    });
    this.client.on('ConnectionError', (error) => {
      if (this.checkingReadiness) { this.connection++; this.checkingReadiness = false; }
      this.requests.invalidate(new Error(`OBS 连接出错：${error.message}`));
      this.availableInputKinds.clear();
      this.editorPreview?.clear();
      this.updateSnapshot({ status: 'error', error: error.message });
    });
  }

  supports(action: LinkAction): boolean {
    return action.kind.startsWith('obs.');
  }

  getSnapshot(): ObsConnectionSnapshot {
    return { ...this.snapshot };
  }

  async checkShutter(): Promise<void> {
    this.assertConnected();
    const connection = this.connection;
    if (!this.availableRequests.has('GetSourceFilterKindList')) {
      this.updateSnapshot({ slowShutter: 'unknown', particles: 'unknown', choreography: 'unknown', cards: 'unknown' });
      return;
    }
    try {
      const list = await this.request(() => this.client.call('GetSourceFilterKindList'), '检查 OBS 慢门、粒子和舞台特效滤镜');
      this.requireCurrentConnection(connection);
      const particles = list.sourceFilterKinds.includes(PARTICLE_FILTER_KIND);
      const dance = list.sourceFilterKinds.includes(DANCE_FILTER_KIND);
      const cards = list.sourceFilterKinds.includes(CARD_FILTER_KIND);
      this.mediaScenes.configureParticleFilter(particles, dance, cards);
      this.updateSnapshot({
        slowShutter: list.sourceFilterKinds.includes(SHUTTER_FILTER_KIND) ? 'ready' : 'missing',
        cards: cards ? 'ready' : 'missing',
        choreography: dance ? 'ready' : 'missing',
        particles: particles ? 'ready' : 'missing'
      });
    } catch (error) {
      if (connection === this.connection && this.snapshot.status === 'connected') this.updateSnapshot({ slowShutter: 'unknown', particles: 'unknown', choreography: 'unknown', cards: 'unknown' });
      throw error;
    }
  }

  markVideoCollectionUpgrade(): void {
    if (this.snapshot.videoPositioning === 'ready') this.updateSnapshot({ videoPositioning: 'collection' });
  }

  markVideoVersionUnsupported(): void {
    if (this.snapshot.videoPositioning === 'component') this.updateSnapshot({ videoPositioning: 'unsupported' });
  }

  async currentCollectionName(): Promise<string> {
    return (await this.request(() => this.client.call('GetSceneCollectionList'), '读取正在使用的场景集合')).currentSceneCollectionName;
  }

  async selectOriginalVideoCollection(plan: MediaCollectionCopy, canSwitch: () => boolean): Promise<void> {
    if (this.snapshot.videoPositioning !== 'ready' && this.snapshot.videoPositioning !== 'collection') return;
    await this.openVideoCollection(plan, canSwitch);
    this.updateSnapshot({ videoPositioning: 'ready' });
  }

  private async openVideoCollection(plan: MediaCollectionCopy, canSwitch: () => boolean): Promise<void> {
    const connection = this.connection;
    const list = await this.request(() => this.client.call('GetSceneCollectionList'), '读取 OBS 场景集合');
    if (list.currentSceneCollectionName !== plan.copy && list.currentSceneCollectionName !== plan.original)
      throw new Error('OBS 已切到另一个场景集合，请重新检查组件');
    const switching = list.currentSceneCollectionName === plan.original;
    try {
      this.requireCurrentConnection(connection);
      if (switching) await this.switchStoppedCollection(plan.original, plan.copy, canSwitch);
      this.requireCurrentConnection(connection);
      const readback = await this.request(() => this.client.call('GetInputList', { inputKind: EXACT_OBS_VIDEO }), '核对升级的素材来源');
      this.requireCurrentConnection(connection);
      if (await this.currentCollectionName() !== plan.copy) throw new Error('OBS 已切到其他场景集合，请重新检查组件');
      this.requireCurrentConnection(connection);
      const upgraded = new Set(readback.inputs.map(input => input.inputName));
      if (!plan.inputs.every(name => upgraded.has(name))) throw new Error('OBS 未能确认升级后的所有素材来源');
    } catch (error) {
      if (switching && connection === this.connection && !this.changingCollection && this.snapshot.status !== 'error' && this.snapshot.status !== 'disconnected') {
        const current = await this.request(() => this.client.call('GetSceneCollectionList'), '核对升级过程中使用的集合');
        if (connection === this.connection && current.currentSceneCollectionName === plan.copy) await this.switchStoppedCollection(plan.copy, plan.original, canSwitch);
      }
      throw error;
    }
  }

  private async switchStoppedCollection(from: string, to: string, canSwitch: () => boolean): Promise<void> {
    const list = await this.request(() => this.client.call('GetSceneCollectionList'), '检查待打开的场景集合');
    if (list.currentSceneCollectionName !== from || list.sceneCollections.filter(name => name === to).length !== 1)
      throw new Error('OBS 场景集合已变化或还没加载副本，请重新检查组件');
    const status = await this.requests.run('background', () => this.queryOutputs());
    if (!canSwitch() || status.streaming || status.recording) throw new Error('OBS 已在输出，停止节目、推流和录像后再升级素材定位');
    let signal!: () => void;
    const changed = new Promise<void>(resolve => { signal = resolve; });
    const onChange = (event: { sceneCollectionName: string }): void => { if (event.sceneCollectionName === to) signal(); };
    this.client.on('CurrentSceneCollectionChanged', onChange);
    try {
      await this.requests.request(async () => {
        if (!canSwitch()) throw new Error('节目已经开始，请停止后再升级素材定位');
        await this.client.call('SetCurrentSceneCollection', { sceneCollectionName: to });
        await changed;
      }, '打开场景集合', COLLECTION_LOAD_MS);
    } finally { this.client.off('CurrentSceneCollectionChanged', onChange); }
  }

  /** Read-only audit: monitor audio must never be captured by desktop or process inputs. */
  async assertMusicMonitorIsolation(deviceId: string, isDefault: boolean, identity: { executable: string; title: string; windowClass: string; ownerExecutable: string }): Promise<void> {
    if (this.snapshot.status !== 'connected') throw new Error('请先连接 OBS，确认监听声音不会进入直播，再开启试听');
    const response = await this.request(() => this.client.call('GetInputList'), 'GetInputList');
    const special = await this.request(() => this.client.call('GetSpecialInputs'), 'GetSpecialInputs');
    const inputs = new Set([...collectNames(response.inputs.filter(input => typeof input.inputKind === 'string' && ['wasapi_output_capture', 'wasapi_process_output_capture'].includes(input.inputKind)), 'inputName'), ...Object.values(special).filter((name): name is string => typeof name === 'string' && name.length > 0)]);
    for (const inputName of inputs) {
      const input = await this.request(() => this.client.call('GetInputSettings', { inputName }), 'GetInputSettings');
      if (!['wasapi_output_capture', 'wasapi_process_output_capture'].includes(input.inputKind)) continue;
      const muted = await this.request(() => this.client.call('GetInputMute', { inputName }), 'GetInputMute');
      if (muted.inputMuted) continue;
      const settings = input.inputSettings;
      if (input.inputKind === 'wasapi_output_capture' && (settings.device_id === deviceId || (settings.device_id === 'default' || settings.device_id === undefined) && isDefault)) throw new Error(`监听设备正被 OBS 的“${inputName}”采集，请选择不会进入直播混音的设备`);
      if (input.inputKind === 'wasapi_process_output_capture' && typeof settings.window === 'string' && settings.window.toLowerCase().endsWith(`:${identity.ownerExecutable.toLowerCase()}`)) throw new Error(`OBS 的“${inputName}”会采集联动台的所有声音，请把它改成只采集联动台的音频窗口，再开启监听`);
      if (input.inputKind === 'wasapi_process_output_capture' && typeof settings.window === 'string' && (settings.window === encodeObsAudioWindow(identity.executable, identity.title, identity.windowClass) || settings.priority !== 0 && settings.window.includes(identity.executable))) throw new Error(`OBS 的“${inputName}”可能会采集到监听声音，请改成只采集联动台的音频窗口`);
    }
  }

  subscribeMusicMonitorRouteChange(listener: () => void): () => void {
    const events = ['InputSettingsChanged', 'InputMuteStateChanged', 'InputCreated', 'CurrentSceneCollectionChanging', 'ConnectionClosed'] as const;
    for (const event of events) this.client.on(event, listener);
    return () => { for (const event of events) this.client.off(event, listener); };
  }

  getRequestDiagnostics(): { stats: ReturnType<ObsRequestScheduler['getStats']>; timings: ReturnType<ObsRequestScheduler['getTimings']> } {
    return { stats: this.requests.getStats(), timings: this.requests.getTimings() };
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  subscribeInventoryChanges(listener: () => void): () => void {
    this.inventoryListeners.add(listener);
    return () => this.inventoryListeners.delete(listener);
  }

  /** `listener` hears the scene OBS now has on program, whoever switched it. */
  subscribeProgramScene(listener: (sceneName: string) => void): () => void {
    this.programListeners.add(listener);
    return () => this.programListeners.delete(listener);
  }

  async connect(url: string, password: string, timeoutMs = 10_000, diagnoseLocal?: (error: unknown) => Promise<string | null>,
    startup?: { plan: MediaCollectionCopy; canSwitch: () => boolean; failed: (error: unknown) => Promise<unknown> }): Promise<ObsConnectionSnapshot> {
    this.requests.invalidate(new Error('OBS 正在更换连接，旧请求已取消'));
    this.mediaScenes.clear(); this.changingCollection = false; this.availableInputKinds.clear();
    const connection = ++this.connection;
    const deadline = performance.now() + timeoutMs;
    this.checkingReadiness = false;
    this.musicCarried.clear(); this.musicEpoch++; this.transitioning = false;
    this.updateSnapshot({
      status: this.snapshot.status === 'disconnected' ? 'connecting' : 'reconnecting',
      error: null
    });
    try {
      await withTimeout(this.client.connect(url, password, { rpcVersion: 1, eventSubscriptions: EventSubscription.All | EventSubscription.SceneItemTransformChanged }), timeoutMs, 'OBS WebSocket 连接');
      this.requireCurrentConnection(connection);
      this.checkingReadiness = true;
      const version = await this.readWhenReady(connection, deadline, () => this.client.call('GetVersion'), 'OBS GetVersion 请求');
      this.requireCurrentConnection(connection);
      checkObsRequests(version.obsVersion, version.availableRequests);
      const kinds = await this.readWhenReady(connection, deadline, () => this.client.call('GetInputKindList'), 'OBS 来源类型检查');
      this.requireCurrentConnection(connection);
      if (this.confirmWindow) {
        const remaining = Math.ceil(deadline - performance.now());
        if (remaining <= 0) throw new Error('等待 OBS 启动超时，请查看 OBS 窗口是否有提示');
        await withTimeout(this.confirmWindow(url, Math.min(remaining, this.requestTimeoutMs)), remaining, '等待 OBS 主窗口响应');
        this.requireCurrentConnection(connection);
      }
      this.availableRequests = new Set(version.availableRequests);
      this.availableInputKinds = new Set(kinds.inputKinds);
      this.mediaScenes.clear(); this.changingCollection = false;
      this.mediaScenes.configureInputKinds(kinds.inputKinds);
      this.mediaScenes.configureLocalProgramRead(this.availableRequests.has('GetCurrentProgramScene')
        && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
      this.requests.connect();
      // Publishing 'connected' starts editor preloads immediately. A legacy input
      // discovered then used to cancel the pending switch to the prepared copy.
      let videoPositioning: ObsConnectionSnapshot['videoPositioning'] = kinds.inputKinds.includes(EXACT_OBS_VIDEO) ? 'ready' : 'component';
      if (startup && videoPositioning === 'ready') {
        try {
          await this.openVideoCollection(startup.plan, () => connection === this.connection && startup.canSwitch());
        } catch (error) {
          this.requireCurrentConnection(connection);
          // A refused upgrade can leave the original usable. An invalidated
          // scheduler or an unfinished switch must never publish 'connected'.
          if (this.snapshot.status === 'error' || this.changingCollection) throw error;
          videoPositioning = 'collection';
          await startup.failed(error);
        }
        this.requireCurrentConnection(connection);
      }
      this.checkingReadiness = false;
      this.editorPreview?.configure(url);
      this.updateSnapshot({
        status: 'connected',
        connectedAddress: url,
        videoPositioning,
        obsVersion: version.obsVersion,
        webSocketVersion: version.obsWebSocketVersion,
        error: null
      });
      return this.getSnapshot();
    } catch (error) {
      this.requireCurrentConnection(connection);
      this.checkingReadiness = false;
      await this.client.disconnect();
      this.requireCurrentConnection(connection);
      const message = await diagnoseLocal?.(error) ?? obsConnectFailure(error);
      this.requireCurrentConnection(connection);
      this.updateSnapshot({ status: 'error', error: message });
      throw new Error(`OBS WebSocket 连接失败：${message}`, { cause: error });
    }
  }

  private requireCurrentConnection(connection: number): void {
    if (connection !== this.connection) throw new Error('这次 OBS 连接已结束');
  }

  private async readWhenReady<T>(connection: number, deadline: number, read: () => Promise<T>, label: string): Promise<T> {
    for (;;) {
      this.requireCurrentConnection(connection);
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0) throw new Error('等待 OBS 启动超时，OBS 仍未就绪。请查看 OBS 窗口是否有提示。');
      try {
        return await withTimeout(read(), Math.min(remaining, this.requestTimeoutMs), label);
      } catch (error) {
        // obs-websocket 5.x NotReady. Only poll this read on the authenticated connection.
        if (!(error instanceof Error && 'code' in error && error.code === 207)) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(0, deadline - performance.now()))));
      }
    }
  }

  async disconnect(): Promise<void> {
    this.connection++;
    this.checkingReadiness = false;
    this.requests.invalidate(new Error('OBS 已断开，旧请求已取消'));
    this.availableInputKinds.clear();
    this.editorPreview?.clear();
    await this.client.disconnect();
    this.updateSnapshot({
      status: 'disconnected',
      obsVersion: null,
      webSocketVersion: null,
      error: null
    });
  }

  execute(action: LinkAction): Promise<void> {
    const urgent = action.kind === 'obs.mediaAction' && (action.action === 'stop' || action.action === 'pause');
    if (this.changingCollection) return Promise.reject(new Error('OBS 正在切换场景集合，已取消画面操作'));
    const current = this.mediaScenes.collectionGuard();
    return this.requests.run(urgent ? 'urgent' : 'program', () => this.requests.guarded(current, async () => {
      await this.executeAction(action);
      if (!current()) throw new Error('OBS 场景集合已更换，旧画面操作的结果已作废');
    }));
  }

  guardPlaybackOperation<T>(canSend: () => boolean, operation: () => Promise<T>, dispatched?: () => void): Promise<T> {
    return this.requests.guarded(canSend, operation, dispatched);
  }
  preparePlaybackMedia<T>(operation: () => Promise<T>): Promise<T> {
    return this.requests.run('background', operation);
  }

  private async executeAction(action: LinkAction): Promise<void> {
    if (!this.supports(action)) throw new Error(`OBS 适配器不支持 ${action.kind}`);
    if (this.snapshot.status !== 'connected') throw new Error('OBS WebSocket 还没连接');

    switch (action.kind) {
      case 'obs.setProgramScene': {
        const sceneName = action.sceneLayers ? MANAGED_OBS_SCENE_NAME : action.sceneName;
        const present = () => action.sceneLayers
          ? this.mediaScenes.compose(action.sceneName, action.sceneLayers, action.cameraLook, action.updateLayersOnly && !action.transition)
          : this.mediaScenes.switchScene(action.sceneName);
        if (action.transition && !action.transition.disabled) {
          const desiredTransition = action.transition;
          await this.request(() => this.client.call('SetCurrentSceneTransition', { transitionName: desiredTransition.name }), 'SetCurrentSceneTransition');
          const transition = await this.request(() => this.client.call('GetCurrentSceneTransition'), 'GetCurrentSceneTransition');
          if (!transition.transitionFixed) await this.request(() => this.client.call('SetCurrentSceneTransitionDuration', { transitionDuration: desiredTransition.durationMs }), 'SetCurrentSceneTransitionDuration');
          const override = await this.request(() => this.client.call('GetSceneSceneTransitionOverride', { sceneName }), 'GetSceneSceneTransitionOverride');
          if (override.transitionName) {
            await this.request(() => this.client.call('SetSceneSceneTransitionOverride', { sceneName, transitionName: '', transitionDuration: 0 }), 'SetSceneSceneTransitionOverride');
            try { await present(); }
            finally { await this.request(() => this.client.call('SetSceneSceneTransitionOverride', { sceneName, transitionName: override.transitionName, transitionDuration: override.transitionDuration }), '恢复场景转场覆盖'); }
            return;
          }
        }
        await present();
        return;
      }
      case 'obs.setSceneItemEnabled': {
        const sceneItemId = action.sceneName === MANAGED_OBS_SCENE_NAME
          ? await this.ensureManagedSceneItem(action.sourceName)
          : await this.getSceneItemId(action.sceneName, action.sourceName);
        await this.request(() => this.client.call('SetSceneItemEnabled', {
          sceneName: action.sceneName,
          sceneItemId,
          sceneItemEnabled: action.enabled
        }), 'SetSceneItemEnabled');
        return;
      }
      case 'obs.setSceneItemTransform': {
        const sceneItemId = action.sceneName === MANAGED_OBS_SCENE_NAME
          ? await this.ensureManagedSceneItem(action.sourceName)
          : await this.getSceneItemId(action.sceneName, action.sourceName);
        await this.request(() => this.client.call('SetSceneItemTransform', {
          sceneName: action.sceneName,
          sceneItemId,
          sceneItemTransform: {
            positionX: action.transform.positionX,
            positionY: action.transform.positionY,
            scaleX: action.transform.scaleX,
            scaleY: action.transform.scaleY,
            rotation: action.transform.rotation,
            cropTop: action.transform.cropTop,
            cropRight: action.transform.cropRight,
            cropBottom: action.transform.cropBottom,
            cropLeft: action.transform.cropLeft,
            ...(action.transform.alignment !== undefined ? { alignment: action.transform.alignment } : {})
          }
        }), 'SetSceneItemTransform');
        return;
      }
      case 'obs.setSceneItemIndex': {
        const sceneItemId = action.sceneName === MANAGED_OBS_SCENE_NAME
          ? await this.ensureManagedSceneItem(action.sourceName)
          : await this.getSceneItemId(action.sceneName, action.sourceName);
        await this.request(() => this.client.call('SetSceneItemIndex', {
          sceneName: action.sceneName,
          sceneItemId,
          sceneItemIndex: action.sceneItemIndex
        }), 'SetSceneItemIndex');
        return;
      }
      case 'obs.setSourceFilterEnabled':
        await this.request(() => this.client.call('SetSourceFilterEnabled', {
          sourceName: action.sourceName,
          filterName: action.filterName,
          filterEnabled: action.enabled
        }), 'SetSourceFilterEnabled');
        return;
      case 'obs.setInputMute':
        await this.request(() => this.client.call('SetInputMute', { inputName: action.inputName, inputMuted: action.muted }), 'SetInputMute');
        return;
      case 'obs.setInputVolume':
        await this.request(() => this.client.call('SetInputVolume', { inputName: action.inputName, inputVolumeDb: action.volumeDb }), 'SetInputVolume');
        return;
      case 'obs.mediaAction':
        await this.request(() => this.client.call('TriggerMediaInputAction', {
          inputName: action.inputName,
          mediaAction: MEDIA_ACTIONS[action.action]
        }), 'TriggerMediaInputAction');
        return;
      case 'obs.setTransition':
        await this.request(() => this.client.call('SetCurrentSceneTransition', { transitionName: action.transitionName }), 'SetCurrentSceneTransition');
        if (action.durationMs > 0) {
          await this.request(() => this.client.call('SetCurrentSceneTransitionDuration', { transitionDuration: action.durationMs }), 'SetCurrentSceneTransitionDuration');
        }
        return;
      case 'obs.saveSourceScreenshot':
        await this.saveScreenshot(action.sourceName, action.fileName);
        return;
      case 'midi.noteOn':
      case 'midi.noteOff':
      case 'midi.controlChange':
      case 'midi.programChange':
      case 'midi.showControl':
        throw new Error(`OBS 适配器不支持 ${action.kind}`);
    }
  }

  executeManagedMediaEvent(event: ManagedMediaEvent, absolutePath: string): Promise<void> {
    return this.requests.run(event.phase === 'stop' ? 'urgent' : 'program', () => {
      this.assertConnected();
      return this.mediaScenes.execute(event, absolutePath);
    });
  }

  setInternalAudioCapture(enabled: boolean, executable: string, title: string, audioDeviceId = 'default', sceneNames?: string[], windowClass?: string): Promise<void> {
    return this.requests.run(enabled ? 'control' : 'urgent', () => this.configureAudioCapture(enabled, executable, title, audioDeviceId, sceneNames, windowClass));
  }

  private async configureAudioCapture(enabled: boolean, executable: string, title: string, audioDeviceId: string, sceneNames?: string[], windowClass?: string): Promise<void> {
    this.assertConnected();
    // Until the scenes carry the item below, the read-back does not ask about it (R8).
    this.musicThroughItem = false; this.globalMusicActive = false; this.musicCarried.clear(); this.musicEpoch++;
    if (enabled && await this.hasDefaultDesktopAudio(audioDeviceId)) {
      await this.setInternalAudioCapture(false, executable, title, audioDeviceId);
      return;
    }
    const name = MUSIC_INPUT_NAME;
    const inputs = await this.request(() => this.client.call('GetInputList'), 'GetInputList');
    const kind = collectNameValueMap(inputs.inputs, 'inputName', 'inputKind')[name];
    if (!enabled && kind === undefined) return;
    if (kind !== undefined && kind !== 'wasapi_process_output_capture') throw new Error('联动台的音频来源名称被其他类型的来源占用了，请在 OBS 里改名');
    if (kind === undefined) {
      const kinds = await this.request(() => this.client.call('GetInputKindList'), 'GetInputKindList');
      if (!kinds.inputKinds.includes('wasapi_process_output_capture')) throw new Error('当前的 OBS 或 Windows 版本不支持应用音频采集，联动台的音乐暂时送不进 OBS');
    }
    await this.mediaScenes.ensureOutput();
    const initialWindow = windowClass ? encodeObsAudioWindow(executable, title, windowClass) : null;
    if (kind === undefined) {
      await this.request(() => this.client.call('CreateInput', { sceneName: MANAGED_OBS_SCENE_NAME, inputName: name,
        inputKind: 'wasapi_process_output_capture', inputSettings: initialWindow ? { window: initialWindow, priority: 0 } : {}, sceneItemEnabled: false }), 'CreateInput');
    }
    // A collection may carry this exact process capture globally. It stays active through every camera cut.
    const special = await this.request(() => this.client.call('GetSpecialInputs'), '读取 OBS 全局音频');
    const globalMusic = Object.values(special).includes(name);
    const sceneItemId = globalMusic ? null : await this.ensureManagedSceneItem(name);
    if (enabled) {
      const properties = await this.request(() => this.client.call('GetInputPropertiesListPropertyItems', {
        inputName: name, propertyName: 'window'
      }), 'GetInputPropertiesListPropertyItems');
      const windowValue = selectObsAudioWindow(properties.propertyItems, executable, title);
      if (initialWindow && windowValue !== initialWindow) throw new Error('OBS 采集的窗口和联动台的音频对不上');
      const settings = kind === undefined ? { window: initialWindow, priority: 0 }
        : (await this.request(() => this.client.call('GetInputSettings', { inputName: name }), 'GetInputSettings')).inputSettings;
      if (settings.window !== windowValue || settings.priority !== 0) {
        await this.request(() => this.client.call('SetInputSettings', { inputName: name,
          inputSettings: { window: windowValue, priority: 0 }, overlay: false }), 'SetInputSettings');
      }
      await this.request(() => this.client.call('SetInputAudioMonitorType', {
        inputName: name, monitorType: 'OBS_MONITORING_TYPE_NONE'
      }), 'SetInputAudioMonitorType');
      await this.request(() => this.client.call('SetInputVolume', { inputName: name, inputVolumeMul: 1 }), 'SetInputVolume');
    }
    await this.request(() => this.client.call('SetInputMute', { inputName: name, inputMuted: !enabled }), 'SetInputMute');
    if (sceneItemId !== null) await this.request(() => this.client.call('SetSceneItemEnabled', { sceneName: MANAGED_OBS_SCENE_NAME,
      sceneItemId, sceneItemEnabled: enabled }), 'SetSceneItemEnabled');
    // Scene playback adds only our dedicated audio input; existing visual items and filters are untouched.
    this.globalMusicActive = enabled && globalMusic;
    if (enabled && sceneNames && !globalMusic) {
      const current = await this.request(() => this.client.call('GetCurrentProgramScene'), 'GetCurrentProgramScene');
      const targets = new Set([...sceneNames, current.currentProgramSceneName]);
      targets.delete(MANAGED_OBS_SCENE_NAME);
      for (const sceneName of targets) {
        const items = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), 'GetSceneItemList');
        if (!collectNames(items.sceneItems, 'sourceName').includes(name)) {
          await this.request(() => this.client.call('CreateSceneItem', { sceneName, sourceName: name, sceneItemEnabled: true }), 'CreateSceneItem');
        } else {
          const id = await this.getSceneItemId(sceneName, name);
          await this.request(() => this.client.call('SetSceneItemEnabled', { sceneName, sceneItemId: id, sceneItemEnabled: true }), 'SetSceneItemEnabled');
        }
      }
      this.musicThroughItem = true;
    }
  }

  /** Puts our music item into a scene a newer plan of the song on air uses and its preparation did not (0.5.9 R9; within
   * 2026-09-10: only the app's own audio item, only in the song's target scenes). Only while the music goes through that
   * item (`musicThroughItem`); when OBS's desktop audio carries it nothing is added. For the scene, what preparation does
   * there and nothing else: the item is created, or switched on when it is there and off. The capture itself (its
   * settings, window, mute, volume, the managed scene's item) is not touched. `tier`: 'program' for a scene due now, so
   * that the item is there before the switch to it; 'background' otherwise. */
  addMusicToScene(sceneName: string, tier: 'program' | 'background'): Promise<boolean> {
    return this.requests.run(tier, async () => {
      this.assertConnected();
      if (!this.musicThroughItem || sceneName === MANAGED_OBS_SCENE_NAME) return false;
      const name = MUSIC_INPUT_NAME;
      const items = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), 'GetSceneItemList');
      const item = (items.sceneItems as { sourceName?: unknown; sceneItemId?: unknown; sceneItemEnabled?: unknown }[])
        .find(entry => entry.sourceName === name);
      if (!item) await this.request(() => this.client.call('CreateSceneItem', { sceneName, sourceName: name, sceneItemEnabled: true }), 'CreateSceneItem');
      else if (item.sceneItemEnabled !== true && typeof item.sceneItemId === 'number') {
        const sceneItemId = item.sceneItemId;
        await this.request(() => this.client.call('SetSceneItemEnabled', { sceneName, sceneItemId, sceneItemEnabled: true }), 'SetSceneItemEnabled');
      } else if (item.sceneItemEnabled === true) return false;
      // Only this scene is read again; what the read-back knows of the others stays.
      this.musicCarried.delete(sceneName);
      return true;
    });
  }

  /** The picture read back (R8, design 01 §4.8), at the `control` tier: never before a picture switch. Read requests
   * only: the scene on program, each decoder asked about, and, while the music goes through the app's own audio item,
   * whether that scene carries it (remembered per scene until scenes or items change). Changes nothing in OBS. */
  readPicture(decoders: readonly PictureDecoderRead[], layers?: readonly string[]): Promise<PictureReading> {
    if (this.changingCollection) return Promise.reject(new Error('OBS 正在切换场景集合，暂时无法核对画面'));
    const current = this.mediaScenes.collectionGuard();
    return this.requests.run('control', () => this.requests.guarded(current, async (): Promise<PictureReading> => {
      this.assertConnected();
      const transitioning = this.transitioning;
      const program = await this.request(() => this.client.call('GetCurrentProgramScene'), 'GetCurrentProgramScene');
      const programScene = program.currentProgramSceneName;
      const read: DecoderReading[] = [];
      for (const decoder of decoders) {
        const inputName = decoder.inputName;
        if (inputName === null) { read.push({ sourceName: decoder.sourceName, state: 'absent', driftMs: null }); continue; }
        const status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '读回素材播放位置');
        const state = MEDIA_READ_STATES[status.mediaState] ?? 'other';
        const driftMs = state === 'playing' && typeof status.mediaCursor === 'number'
          && !this.mediaScenes.isStartupCursor(inputName, status.mediaCursor) ? status.mediaCursor - decoder.positionAt(performance.now()) : null;
        read.push({ sourceName: decoder.sourceName, state, driftMs });
      }
      const music: MusicReading = this.globalMusicActive ? await this.globalMusicReading()
        : this.musicThroughItem ? await this.programMusic(programScene) : { kind: 'not-used' };
      const layout = layers && programScene === MANAGED_OBS_SCENE_NAME
        ? { outputLayersMatch: await this.mediaScenes.checkOutputLayers(layers) } : {};
      if (!current()) throw new Error('OBS 场景集合已更换，旧画面读回结果已作废');
      return { kind: 'read', programScene, transitioning: transitioning || this.transitioning, decoders: read, music, ...layout };
    }));
  }

  /** Whether `sceneName` carries the app's audio item, shown, directly or in a nested scene or group shown in it. */
  private async globalMusicReading(): Promise<MusicReading> {
    const routing = await this.request(() => this.client.call('GetSpecialInputs'), '核对全局音乐');
    if (!Object.values(routing).includes(MUSIC_INPUT_NAME)) return { kind: 'unknown', reason: 'OBS 的全局音频里找不到联动台的音乐' };
    const muted = await this.request(() => this.client.call('GetInputMute', { inputName: MUSIC_INPUT_NAME }), '核对全局音乐静音');
    return muted.inputMuted ? { kind: 'unknown', reason: '联动台的音乐在 OBS 混音器里已静音' } : { kind: 'carried' };
  }

  private async programMusic(sceneName: string): Promise<MusicReading> {
    const known = this.musicCarried.get(sceneName);
    if (known !== undefined) return { kind: known ? 'carried' : 'missing' };
    const epoch = this.musicEpoch;
    try {
      const items = sceneItemsOf((await this.request(() => this.client.call('GetSceneItemList', { sceneName }), '读回场景里的音乐')).sceneItems);
      let carried = items.some(item => item.enabled && item.sourceName === MUSIC_INPUT_NAME);
      for (const item of items) {
        if (carried) break;
        if (!item.enabled || !item.nested) continue;
        const inner = item.nested === 'group'
          ? (await this.request(() => this.client.call('GetGroupSceneItemList', { sceneName: item.sourceName }), '读回分组里的音乐')).sceneItems
          : (await this.request(() => this.client.call('GetSceneItemList', { sceneName: item.sourceName }), '读回嵌套场景里的音乐')).sceneItems;
        carried = sceneItemsOf(inner).some(entry => entry.enabled && entry.sourceName === MUSIC_INPUT_NAME);
      }
      if (epoch === this.musicEpoch) this.musicCarried.set(sceneName, carried);
      return { kind: carried ? 'carried' : 'missing' };
    } catch (error) {
      return { kind: 'unknown', reason: toErrorMessage(error) };
    }
  }

  private async hasDefaultDesktopAudio(audioDeviceId: string): Promise<boolean> {
    const special = await this.request(() => this.client.call('GetSpecialInputs'), 'GetSpecialInputs');
    const names = [special.desktop1, special.desktop2].filter((name): name is string => typeof name === 'string' && name.length > 0);
    let matched = 0;
    for (const inputName of names) {
      const muted = await this.request(() => this.client.call('GetInputMute', { inputName }), 'GetInputMute');
      const volume = await this.request(() => this.client.call('GetInputVolume', { inputName }), 'GetInputVolume');
      if (muted.inputMuted || volume.inputVolumeMul === 0) continue;
      const settings = await this.request(() => this.client.call('GetInputSettings', { inputName }), 'GetInputSettings');
      if (audioDeviceId !== 'default' || settings.inputSettings.device_id !== 'default') {
        throw new Error('OBS 开着桌面音频，但无法确认它和音乐用的是同一个设备。请先在 OBS 里关掉桌面音频，或把两边的播放设备都设成默认，避免声音被收两次');
      }
      const tracks = await this.request(() => this.client.call('GetInputAudioTracks', { inputName }), 'GetInputAudioTracks');
      if (tracks.inputAudioTracks['1'] !== true) throw new Error('OBS 的桌面音频没有送到音轨 1，无法保证音乐能进直播');
      matched += 1;
    }
    if (matched > 1) throw new Error('OBS 有两路桌面音频在同时采集默认设备，请只保留一路，避免声音被收两次');
    return matched === 1;
  }

  readInventory(details?: { scenes: ReadonlySet<string> | null; inputs: ReadonlySet<string> }): Promise<ObsInventory> {
    return this.requests.run('background', () => this.readInventoryInSession(details));
  }

  private async readInventoryInSession(details?: { scenes: ReadonlySet<string> | null; inputs: ReadonlySet<string> }): Promise<ObsInventory> {
    this.assertConnected();
    const [sceneResponse, inputResponse, transitionResponse, videoResponse] = await Promise.all([
      this.request(() => this.client.call('GetSceneList'), 'GetSceneList'),
      this.request(() => this.client.call('GetInputList'), 'GetInputList'),
      this.request(() => this.client.call('GetSceneTransitionList'), 'GetSceneTransitionList'),
      this.request(() => this.client.call('GetVideoSettings'), 'GetVideoSettings')
    ]);
    this.mediaScenes.observeCanvas(videoResponse.baseWidth, videoResponse.baseHeight);
    const scenes = collectNames(sceneResponse.scenes, 'sceneName');
    const inputs = collectNames(inputResponse.inputs, 'inputName');
    const inputKinds = collectNameValueMap(inputResponse.inputs, 'inputName', 'inputKind');
    const inputAudioStates: ObsInventory['inputAudioStates'] = {};
    const sourceSizes: ObsInventory['sourceSizes'] = {};
    const sourceSizeErrors: Record<string, string> = {};
    const transitions = collectNames(transitionResponse.transitions, 'transitionName');
    const sceneItems: Record<string, string[]> = {};
    const sceneItemTransforms: Record<string, Record<string, LinkObsSceneItemTransform>> = {};
    const filters: Record<string, string[]> = {};

    const pendingGroups = new Set<string>();
    await forEachBounded(details?.scenes ? scenes.filter(name => details.scenes!.has(name)) : scenes, async (sceneName) => {
      const response = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), 'GetSceneItemList');
      sceneItems[sceneName] = collectNames(response.sceneItems, 'sourceName');
      sceneItemTransforms[sceneName] = collectSceneItemTransforms(response.sceneItems);
      for (const groupName of collectNamesWhere(response.sceneItems, 'sourceName', 'isGroup')) pendingGroups.add(groupName);
    });
    const visitedGroups = new Set<string>();
    while (pendingGroups.size > 0) {
      const groupNames = [...pendingGroups].filter((groupName) => !visitedGroups.has(groupName));
      pendingGroups.clear();
      if (groupNames.length === 0) break;
      await forEachBounded(groupNames, async (groupName) => {
        visitedGroups.add(groupName);
        if (!this.availableRequests.has('GetGroupSceneItemList')) {
          sourceSizeErrors[groupName] = '当前 OBS 无法读取分组内的来源，其他场景仍可使用';
          return;
        }
        const response = await this.request(() => this.client.call('GetGroupSceneItemList', { sceneName: groupName }), 'GetGroupSceneItemList');
        sceneItems[groupName] = collectNames(response.sceneItems, 'sourceName');
        sceneItemTransforms[groupName] = collectSceneItemTransforms(response.sceneItems);
        for (const nestedGroupName of collectNamesWhere(response.sceneItems, 'sourceName', 'isGroup')) {
          if (!visitedGroups.has(nestedGroupName)) pendingGroups.add(nestedGroupName);
        }
      });
    }
    const detailInputs = details ? inputs.filter(name => details.inputs.has(name)) : inputs;
    const monitorInputs = detailInputs.filter((inputName) => inputKinds[inputName] === 'monitor_capture');
    const canReadMonitor = ['GetMonitorList', 'GetInputSettings', 'GetInputPropertiesListPropertyItems'].every(name => this.availableRequests.has(name));
    if (!canReadMonitor) for (const name of monitorInputs) sourceSizeErrors[name] = '当前 OBS 无法读取这台显示器的尺寸';
    const monitorResponse = monitorInputs.length > 0 && canReadMonitor
      ? await this.request(() => this.client.call('GetMonitorList'), 'GetMonitorList')
      : null;
    await forEachBounded(detailInputs, async (inputName) => {
      // dshow_input 可能是摄像头或采集卡。库存同步只需要保留来源名称，
      // 不读取设备属性、滤镜或静音状态，避免联动台触碰物理采集设备。
      if (inputKinds[inputName] === 'dshow_input') return;
      const response = await this.request(() => this.client.call('GetSourceFilterList', { sourceName: inputName }), 'GetSourceFilterList');
      filters[inputName] = collectNames(response.filters, 'filterName');
      if (inputKinds[inputName] === 'monitor_capture' && monitorResponse) {
        const [settings, properties] = await Promise.all([
          this.request(() => this.client.call('GetInputSettings', { inputName }), 'GetInputSettings'),
          this.request(() => this.client.call('GetInputPropertiesListPropertyItems', { inputName, propertyName: 'monitor_id' }), 'GetInputPropertiesListPropertyItems')
        ]);
        // A disconnected monitor must not erase unrelated scenes or prevent playback.
        // Only local geometry resolution is recoverable here; request failures still propagate.
        try {
          sourceSizes[inputName] = resolveMonitorCaptureSize(inputName, settings.inputSettings, properties.propertyItems, monitorResponse.monitors);
        } catch (error) {
          sourceSizeErrors[inputName] = toErrorMessage(error);
        }
      }
      try {
        const audio = await this.request(() => this.client.call('GetInputMute', { inputName }), 'GetInputMute');
        inputAudioStates[inputName] = { supported: true, muted: audio.inputMuted, error: null };
      } catch (error) {
        inputAudioStates[inputName] = { supported: false, muted: null, error: toErrorMessage(error) };
      }
    });

    return {
      scenes,
      inputs,
      inputKinds,
      availableInputKinds: [...this.availableInputKinds],
      inputAudioStates,
      sceneItems,
      filters,
      transitions,
      videoSettings: { baseWidth: videoResponse.baseWidth, baseHeight: videoResponse.baseHeight,
        outputWidth: videoResponse.outputWidth, outputHeight: videoResponse.outputHeight },
      sourceSizes,
      sourceSizeErrors,
      sceneItemTransforms
    };
  }

  getSourceScreenshot(sourceName: string, width?: number, height?: number): Promise<string> {
    return this.requests.run('preview', () => this.readSourceScreenshot(sourceName, width, height));
  }

  private async readSourceScreenshot(sourceName: string, width?: number, height?: number): Promise<string> {
    this.assertConnected();
    if (this.editorPreview) {
      const scenes = await this.request(() => this.client.call('GetSceneList'), '读取预览场景');
      if (scenes.scenes.some((scene) => scene.sceneName === sourceName)) {
        await this.touchScenePreview(sourceName, false, new Set());
      } else await this.editorPreview.touch(sourceName);
    }
    this.assertConnected();
    const response = await this.request(() => this.client.call('GetSourceScreenshot', {
      sourceName,
      imageFormat: 'png',
      ...(width === undefined || height === undefined ? {} : { imageWidth: width, imageHeight: height })
    }), 'GetSourceScreenshot');
    if (!response.imageData.startsWith('data:image/')) throw new Error('OBS 来源预览返回了无效图像');
    return response.imageData;
  }

  private async touchScenePreview(sceneName: string, group: boolean, visited: Set<string>): Promise<void> {
    if (visited.has(sceneName)) return;
    visited.add(sceneName);
    const result = await this.request(() => group
      ? this.client.call('GetGroupSceneItemList', { sceneName })
      : this.client.call('GetSceneItemList', { sceneName }), '读取场景预览来源');
    for (const item of result.sceneItems) {
      if (item.sceneItemEnabled !== true || typeof item.sourceName !== 'string') continue;
      if (item.isGroup === true || item.sourceType === 'OBS_SOURCE_TYPE_SCENE') {
        await this.touchScenePreview(item.sourceName, item.isGroup === true, visited);
      } else await this.editorPreview?.touch(item.sourceName);
    }
  }

  readOutputStatus(): Promise<ObsOutputStatus> {
    return this.requests.run('background', () => this.readOutputStatusInSession());
  }

  readProjectorDisplays(): Promise<ObsProjectorDisplays> {
    return this.requests.run('background', async () => {
      this.assertConnected();
      const connection = this.snapshot.connection;
      const { monitors } = await this.request(() => this.client.call('GetMonitorList'), '读取 OBS 显示器');
      const displays = obsProjectorDisplaysSchema.safeParse({ connection, monitors });
      if (!displays.success) throw new Error('OBS 返回的显示器信息不完整，请在 OBS 中检查显示器');
      return displays.data;
    });
  }

  openProjector({ connection, monitor, sceneName }: ObsProjectorSelection): Promise<void> {
    return this.requests.run('control', async () => {
      if (sceneName === MANAGED_OBS_SCENE_NAME) throw new Error('请选择给 VJ 大屏用的 OBS 场景');
      await this.requireProjectorDisplay({ connection, monitor }, true);
      const { scenes } = await this.request(() => this.client.call('GetSceneList'), '核对大屏场景');
      if (!scenes.some(scene => scene.sceneName === sceneName)) throw new Error('OBS 中找不到所选场景，请重新选择大屏画面');
      await this.request(() => this.client.call('OpenSourceProjector', {
        sourceName: sceneName, monitorIndex: monitor.monitorIndex
      }), '打开 OBS 场景投影');
    });
  }

  private async requireProjectorDisplay({ connection, monitor }: Omit<ObsProjectorSelection, 'sceneName'>, projecting = false): Promise<void> {
    const displays = await this.readProjectorDisplays();
    const current = displays.monitors.find(({ monitorIndex }) => monitorIndex === monitor.monitorIndex);
    if (displays.connection !== connection || !current || !sameObsProjectorMonitor(current, monitor)) {
      throw new Error('OBS 连接或显示器已变更，请刷新并重新选择 LED 显示器');
    }
    if (projecting && displays.monitors.length < 2) throw new Error('请连接大屏并在 Windows 中选择扩展显示，再打开投影。');
  }

  readVjFrame(target: VjFrameTarget): Promise<string | null> {
    return this.requests.run('preview', () => this.vj.readFrame(target));
  }

  private async readOutputStatusInSession(): Promise<ObsOutputStatus> {
    this.assertConnected();
    return this.queryOutputs();
  }

  private async queryOutputs(): Promise<ObsOutputStatus> {
    const [stream, record] = await Promise.all([
      this.request(() => this.client.call('GetStreamStatus'), 'GetStreamStatus'),
      this.request(() => this.client.call('GetRecordStatus'), 'GetRecordStatus')
    ]);
    return { streaming: stream.outputActive, recording: record.outputActive };
  }

  /** Full-scene mode: a show/hide-source cue acts on the scene now on program,
   * whatever scene it was authored against (operator decision 2026-10-19). A
   * source this app shows and has not hidden acts on the item it was shown in:
   * its hide, and a repeated show such as the reconnect rebuild's while OBS still
   * shows that item, go there even after the program moved on or OBS reconnected,
   * so nothing is left shown. A hide that went out and did not succeed does not
   * count as hidden: the one sent again after a reconnect goes to that item too. */
  setSourceEnabledInProgramScene(sourceName: string, enabled: boolean): Promise<void> {
    return this.requests.run('program', () => this.applySourceEnabledInProgramScene(sourceName, enabled));
  }

  private async applySourceEnabledInProgramScene(sourceName: string, enabled: boolean): Promise<void> {
    this.assertConnected();
    const connection = this.connection;
    const { sceneName, sceneItemId } = await this.shownItem(sourceName, enabled, connection) ?? await this.programSceneItem(sourceName);
    const placed: ShownSource = { sceneName, sceneItemId, checked: null };
    // Kept up to date as the request goes out: a show that went out may be on air,
    // a hide that went out forgets the item, until it is known whether it worked.
    // A request that never went out (pause, stop, a full queue) changes nothing.
    const hiding: { forgotten?: ShownSource } = {};
    const sent = (): void => {
      if (enabled) { this.shownInProgram.set(sourceName, placed); return; }
      const shown = this.shownInProgram.get(sourceName);
      if (shown?.sceneName === sceneName && shown.sceneItemId === sceneItemId) { this.shownInProgram.delete(sourceName); hiding.forgotten = shown; }
    };
    try {
      await this.requests.guarded(() => true, () => this.request(() => this.client.call('SetSceneItemEnabled',
        { sceneName, sceneItemId, sceneItemEnabled: enabled }), 'SetSceneItemEnabled'), sent);
    } catch (error) {
      // A hide that went out and did not succeed may not have happened: OBS may
      // have run it and its answer was lost (the connection dropped, the request
      // timed out), or it never reached OBS. The item is remembered again, to be
      // checked against OBS before its next use, unless a newer show took its
      // place, so the hide sent again after a reconnect still goes there.
      if (hiding.forgotten && !this.shownInProgram.has(sourceName)) this.shownInProgram.set(sourceName, { ...hiding.forgotten, checked: null });
      throw error;
    }
    // Up to four requests are in flight at once, so a hide or another show may have
    // gone out before this answer came back; only a record still this show's is confirmed.
    if (enabled && this.shownInProgram.get(sourceName) === placed) this.shownInProgram.set(sourceName, { ...placed, checked: connection });
  }

  /** The item this app showed `sourceName` in and has not hidden since, or null.
   * A record that is not confirmed is checked against OBS first. If its scene no
   * longer has that item, or the item is now another source (OBS restarted with
   * other scenes, the scene or item removed), the record is dropped and the
   * scene on program is used. If the item is there but off (OBS restarted and
   * loaded it hidden, or it was turned off in OBS or on the live canvas), this
   * app no longer shows it: a show uses the scene on program, while a hide still
   * turns that item off, so it does not act on the scene on program, where this
   * app showed nothing. A failed request rejects. */
  private async shownItem(sourceName: string, enabled: boolean, connection: number): Promise<ShownSource | null> {
    const shown = this.shownInProgram.get(sourceName);
    if (!shown || shown.checked === connection) return shown ?? null;
    const scenes = await this.request(() => this.client.call('GetSceneList'), 'GetSceneList');
    const items = collectNames(scenes.scenes, 'sceneName').includes(shown.sceneName)
      ? (await this.request(() => this.client.call('GetSceneItemList', { sceneName: shown.sceneName }), 'GetSceneItemList')).sceneItems : [];
    const item = items.find(entry => entry.sceneItemId === shown.sceneItemId && entry.sourceName === sourceName);
    const on = item?.sceneItemEnabled === true;
    if (this.shownInProgram.get(sourceName) === shown) {
      // An item that is off stays unconfirmed: the hide that goes to it forgets it.
      if (!item) this.shownInProgram.delete(sourceName);
      else if (on) this.shownInProgram.set(sourceName, { ...shown, checked: connection });
    }
    return item && (on || !enabled) ? shown : null;
  }

  /** OBS reported a change to what `affected` records name: each is checked again
   * before its next use. A new record object, so a check or show answer still on
   * its way does not confirm it. A renamed scene is followed. */
  private recheckShown(affected: (shown: ShownSource) => boolean, renamedTo?: string): void {
    for (const [sourceName, shown] of this.shownInProgram) {
      if (affected(shown)) this.shownInProgram.set(sourceName, { ...shown, sceneName: renamedTo ?? shown.sceneName, checked: null });
    }
  }

  /** The one item of this source in the scene now on program. */
  private async programSceneItem(sourceName: string): Promise<{ sceneName: string; sceneItemId: number }> {
    const current = await this.request(() => this.client.call('GetCurrentProgramScene'), 'GetCurrentProgramScene');
    const sceneName = current.currentProgramSceneName;
    if (!sceneName) throw new Error('读不到 OBS 当前的直播场景');
    const items = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), 'GetSceneItemList');
    const matches = items.sceneItems.filter(item => item.sourceName === sourceName);
    const sceneItemId = matches[0]?.sceneItemId;
    if (matches.length !== 1 || typeof sceneItemId !== 'number') {
      throw new Error(matches.length ? `当前直播场景“${sceneName}”里有多个“${sourceName}”来源，无法确定用哪一个` : `当前直播场景“${sceneName}”里没有“${sourceName}”来源`);
    }
    return { sceneName, sceneItemId };
  }

  private async getSceneItemId(sceneName: string, sourceName: string): Promise<number> {
    const response = await this.request(() => this.client.call('GetSceneItemId', { sceneName, sourceName }), 'GetSceneItemId');
    return response.sceneItemId;
  }

  private async ensureManagedSceneItem(sourceName: string): Promise<number> {
    await this.mediaScenes.ensureOutput();
    const response = await this.request(() => this.client.call('GetSceneItemList', { sceneName: MANAGED_OBS_SCENE_NAME }), 'GetSceneItemList');
    if (collectNames(response.sceneItems, 'sourceName').includes(sourceName)) {
      return this.getSceneItemId(MANAGED_OBS_SCENE_NAME, sourceName);
    }
    const created = await this.request(() => this.client.call('CreateSceneItem', {
      sceneName: MANAGED_OBS_SCENE_NAME,
      sourceName,
      sceneItemEnabled: false
    }), 'CreateSceneItem');
    return created.sceneItemId;
  }

  private async saveScreenshot(sourceName: string, fileName: string): Promise<void> {
    if (basename(fileName) !== fileName) throw new Error('截图文件名不能包含路径');
    const extension = extname(fileName).toLowerCase();
    const imageFormat = extension === '.jpg' || extension === '.jpeg'
      ? 'jpg'
      : extension === '.bmp' ? 'bmp' : extension === '.png' ? 'png' : null;
    if (imageFormat === null) throw new Error('截图只支持 .png、.jpg、.jpeg 或 .bmp');
    await mkdir(this.screenshotsDirectory, { recursive: true });
    await this.request(() => this.client.call('SaveSourceScreenshot', {
      sourceName,
      imageFormat,
      imageFilePath: join(this.screenshotsDirectory, fileName)
    }), 'SaveSourceScreenshot');
  }

  private request<T>(operation: () => Promise<T>, requestName: string): Promise<T> {
    return this.requests.request(operation, requestName);
  }

  private assertConnected(): void {
    if (this.snapshot.status !== 'connected') throw new Error('OBS WebSocket 还没连接');
  }

  private updateSnapshot(update: Partial<Omit<ObsConnectionSnapshot, 'connection'>>): void {
    const connection = update.status === 'connected' && this.snapshot.status !== 'connected' ? this.snapshot.connection + 1 : this.snapshot.connection;
    this.snapshot = { ...this.snapshot, ...update, connection, revision: this.snapshot.revision + 1 };
    if (this.snapshot.status !== 'connected') {
      delete this.snapshot.connectedAddress;
      delete this.snapshot.videoPositioning;
      delete this.snapshot.slowShutter;
      delete this.snapshot.particles;
      delete this.snapshot.choreography;
      delete this.snapshot.cards;
    }
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

/** A scene's items as the read-back needs them: name, shown, and whether it is a nested scene or a group. */
function sceneItemsOf(values: readonly Readonly<Record<string, unknown>>[]): { sourceName: string; enabled: boolean; nested: 'scene' | 'group' | null }[] {
  return values.flatMap(value => typeof value.sourceName === 'string' ? [{ sourceName: value.sourceName, enabled: value.sceneItemEnabled === true,
    nested: value.isGroup === true ? 'group' as const : value.sourceType === 'OBS_SOURCE_TYPE_SCENE' ? 'scene' as const : null }] : []);
}

function collectNames(values: readonly Readonly<Record<string, unknown>>[], property: string): string[] {
  const names = values.flatMap((value) => {
    const candidate = value[property];
    return typeof candidate === 'string' ? [candidate] : [];
  });
  return [...new Set(names)].sort((left, right) => left.localeCompare(right, 'zh-CN'));
}

function collectNamesWhere(
  values: readonly Readonly<Record<string, unknown>>[],
  nameProperty: string,
  booleanProperty: string
): string[] {
  return collectNames(values.filter((value) => value[booleanProperty] === true), nameProperty);
}

function collectNameValueMap(
  values: readonly Readonly<Record<string, unknown>>[],
  nameProperty: string,
  valueProperty: string
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const value of values) {
    const name = value[nameProperty];
    const candidate = value[valueProperty];
    if (typeof name === 'string' && typeof candidate === 'string') result[name] = candidate;
  }
  return result;
}

function collectSceneItemTransforms(values: readonly Readonly<Record<string, unknown>>[]): Record<string, LinkObsSceneItemTransform> {
  const result: Record<string, LinkObsSceneItemTransform> = {};
  for (const value of values) {
    const sourceName = value.sourceName;
    const transform = value.sceneItemTransform;
    if (typeof sourceName !== 'string' || !isRecord(transform)) continue;
    const parsed = parseSceneItemTransform(transform);
    if (parsed) result[sourceName] = parsed;
  }
  return result;
}

function parseSceneItemTransform(value: Readonly<Record<string, unknown>>): LinkObsSceneItemTransform | null {
  const numbers = ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotation', 'cropTop', 'cropRight', 'cropBottom', 'cropLeft', 'sourceWidth', 'sourceHeight', 'width', 'height', 'alignment'] as const;
  if (numbers.some((key) => typeof value[key] !== 'number' || !Number.isFinite(value[key]))) return null;
  return {
    positionX: value.positionX as number,
    positionY: value.positionY as number,
    scaleX: value.scaleX as number,
    scaleY: value.scaleY as number,
    rotation: value.rotation as number,
    cropTop: Math.max(0, Math.round(value.cropTop as number)),
    cropRight: Math.max(0, Math.round(value.cropRight as number)),
    cropBottom: Math.max(0, Math.round(value.cropBottom as number)),
    cropLeft: Math.max(0, Math.round(value.cropLeft as number)),
    sourceWidth: value.sourceWidth as number,
    sourceHeight: value.sourceHeight as number,
    outputWidth: value.width as number,
    outputHeight: value.height as number,
    alignment: Math.round(value.alignment as number)
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveMonitorCaptureSize(
  inputName: string,
  inputSettings: Record<string, unknown>,
  propertyItems: readonly Record<string, unknown>[],
  monitors: readonly Record<string, unknown>[]
): { width: number; height: number } {
  const monitorId = inputSettings.monitor_id;
  const selected = propertyItems.find((item) => item.itemValue === monitorId);
  const label = selected?.itemName;
  if (typeof monitorId !== 'string' || typeof label !== 'string') {
    throw new Error(`OBS 的显示器采集“${inputName}”没有返回能识别的显示器`);
  }
  const monitor = monitors.find((candidate) => {
    const width = candidate.monitorWidth;
    const height = candidate.monitorHeight;
    const x = candidate.monitorPositionX;
    const y = candidate.monitorPositionY;
    if (typeof width !== 'number' || typeof height !== 'number' || typeof x !== 'number' || typeof y !== 'number') return false;
    return Number.isFinite(width) && Number.isFinite(height) && Number.isFinite(x) && Number.isFinite(y)
      && label.replace(/\s/g, '').includes(`${width}x${height}@${x},${y}`);
  });
  if (!monitor || typeof monitor.monitorWidth !== 'number' || typeof monitor.monitorHeight !== 'number'
    || monitor.monitorWidth <= 0 || monitor.monitorHeight <= 0) {
    throw new Error(`OBS 显示器采集“${inputName}”无法对应到有效显示器尺寸`);
  }
  return { width: monitor.monitorWidth, height: monitor.monitorHeight };
}

async function forEachBounded<T>(values: T[], action: (value: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(4, values.length) }, async () => {
    while (cursor < values.length && !failed) {
      const value = values[cursor++]!;
      try { await action(value); } catch (error) { failed = true; throw error; }
    }
  }));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${operation}超时（${timeoutMs} ms）`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
