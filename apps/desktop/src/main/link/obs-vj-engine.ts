import type { OBSWebSocket } from 'obs-websocket-js';
import { vjMixSchema, vjScreenConfirmationSchema, DEFAULT_VJ_MIX, DEFAULT_VJ_SOURCE_LOOK, FULL_VJ_SLICE, VJ_DECKS, vjSavedMappingSchema, type NativePlayerStatus, type ObsProjectorDisplays, type VjDeck, type VjDeckState, type VjFrameTarget, type VjGeometry, type VjGeometryDrag, type VjLaunch, type VjMapOutput, type VjMix, type VjRegion, type VjRegionMedia, type VjTestPattern } from '@tb/schema';
import { OBS_PICTURE_FILTER_KIND, PixelSoundInput, VJ_MIXER_LABEL, VJ_OBS_PREFIX, sameObsProjectorMonitor, vjFaderWeight, vjLayerOrder, vjLayerSettings, vjLayerPresentation, vjOutputSceneName, vjRegionTransform, vjSliceTransform, vjSourceTransform } from '@tb/core/link';
import type { ObsOperationRunner } from './obs-request-scheduler';
import { VJ_MASTER_FILTER as filterName, VJ_MESH_KIND, VJ_REGION_KIND, vjEffectRequests, vjMeshRequests, vjPatternRequests, vjRegionRequests } from './obs-vj-filters';

type Request = <T>(operation: () => Promise<T>, label: string) => Promise<T>;
type Batch = Parameters<OBSWebSocket['callBatch']>[0];
type Scene = { name: string; uuid: string };
type Bank = 0 | 1;
type Slot = { name: string; id: number; index: Bank; title: string; video: boolean };
type Layer = { source: Scene; feed: Scene; item: number };
type ScreenDisplay = VjDeckState['outputs'][number];
type ScreenMapping = { scene: Scene; monitor: VjMapOutput['monitor']; display: ScreenDisplay; bank?: Bank; regions: Map<string, Scene>; assets: Map<string, Slot> };
type PreparedScreen = { output: VjMapOutput; mapping: ScreenMapping; requests: Batch };
type TransformTarget = { scene: Scene; id: number };
type GeometryDrag = {
  id: string; selection: VjTestPattern['monitor']; mapping: ScreenMapping; region: VjRegion; kind: VjGeometry['kind'];
  target: TransformTarget; width: number; height: number; last?: string;
};
type Dependencies = {
  run: ObsOperationRunner;
  request: Request;
  guard: <T>(current: () => boolean, operation: () => Promise<T>) => Promise<T>;
  project: (output: VjMapOutput, scene: string) => Promise<void>;
  validateTarget: (output: Pick<VjMapOutput, 'monitor' | 'connection'>) => Promise<void>;
};
// Older sets named a deck's inputs after the mixer UUID; both generations record ownership against the source scene item.
function deckInputSlot(name: unknown, source: Scene, mixer: Scene | null, deck: VjDeck) {
  if (typeof name !== 'string') return null;
  for (const owner of [source, mixer]) {
    if (!owner) continue;
    const prefix = VJ_OBS_PREFIX + owner.uuid + '·' + deck;
    if (!name.startsWith(prefix)) continue;
    const suffix = name.substring(prefix.length);
    if (/^[01]·(image|video)$/.test(suffix)) return { name, index: suffix[0] === '0' ? 0 as const : 1 as const, video: suffix.endsWith('video') };
  }
  return null;
}

const dataKey = (slotName: string) => ({ realm: 'OBS_WEBSOCKET_DATA_REALM_GLOBAL', slotName: `tblink.vj.${slotName}` });
const screenLabel = (index: number): string => `屏幕 ${index + 1}`;
const regionLabel = (scene: Scene, id: string, bank?: Bank): string =>
  `${scene.name.slice(VJ_OBS_PREFIX.length)}·区域·${id}${bank === undefined ? '' : `·${bank}`}`;
type Media = Pick<VjLaunch, 'kind' | 'label' | 'loop' | 'speed' | 'offsetMs'> & { path: string };
type ImageOrVideo = Media & Pick<VjLaunch, 'deck' | 'take' | 'canvasMix'>;
export type ResolvedVjRegionAsset = Omit<VjRegionMedia, 'projectPath' | 'relativePath'> & { path: string };
type RegionAssets = ReadonlyMap<string, ResolvedVjRegionAsset>;

function geometryTransform(region: VjRegion, kind: VjGeometry['kind'], width: number, height: number): Record<string, number | string> {
  if (kind === 'look') return vjSourceTransform(region.look ?? DEFAULT_VJ_SOURCE_LOOK, width, height);
  return kind === 'slice' ? vjSliceTransform(region.slice, width, height) : vjRegionTransform(region.destination, width, height);
}

/** Owns one independent mixer scene and up to one mapping scene per screen. The live mix is never changed. */
export class ObsVjEngine {
  private pending: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private previewSize: { imageWidth: number } | { imageHeight: number } | null = null;
  private active: Partial<Record<VjDeck, Slot>> = {};
  private mix: VjMix = structuredClone(DEFAULT_VJ_MIX);
  private uncertainMix = false;
  private mixer: Scene | null = null;
  private readonly preparedScreens = new Map<number, { signature: string; screen: PreparedScreen }>();
  private readonly prepared = new Map<VjDeck, { key: string; slot: Slot }>();
  private readonly layers = new Map<VjDeck, Layer>();
  private song: VjDeckState['song'];
  private manual = false;
  private canvasPlaying: boolean | undefined;
  private cueFault: string | undefined;
  private restoredMappings = false;
  private readonly missingScreens = new Set<number>();
  private geometryDrag: GeometryDrag | null = null;
  private readonly sound = new Map<VjDeck, PixelSoundInput>();
  private soundValues = new Map<VjDeck, number>();
  private lastSoundAt = -Infinity;
  private soundPending = false;
  private soundBlocked = false;
  private readonly mapped = new Map<number, ScreenMapping>();
  private readonly songScreens = new Map<number, ScreenMapping>();
  private readonly silencedRegions = new Set<string>();
  private readonly listeners = new Set<(state: VjDeckState) => void>();

  constructor(private readonly client: OBSWebSocket, private readonly deps: Dependencies) {}

  invalidate(): void {
    this.previewSize = null;
    this.canvasPlaying = undefined;
    this.generation++;
    this.active = {};
    this.mixer = null;
    this.layers.clear();
    this.prepared.clear();
    this.preparedScreens.clear();
    this.uncertainMix = false;
    this.restoredMappings = false;
    this.geometryDrag = null;
    this.soundValues.clear();
    this.sound.clear();
    this.soundBlocked = false;
    this.mapped.clear();
    this.songScreens.clear();
    this.silencedRegions.clear();
    this.publish();
  }

  checkDisplays(displays: ObsProjectorDisplays): void {
    for (const mapping of this.mapped.values()) {
      if (!mapping.display.confirmed || displays.monitors.some(monitor => sameObsProjectorMonitor(monitor, mapping.monitor))) continue;
      this.missingScreens.add(mapping.display.logicalIndex ?? mapping.display.index);
      mapping.display = { ...mapping.display, confirmed: false, identifying: false };
      this.reportCueFault('舞台显示器已断开或发生变化。请在屏幕设置重新识别。');
    }
  }

  subscribe(listener: (state: VjDeckState) => void): void { this.listeners.add(listener); }

  private publish(): VjDeckState {
    const state = this.snapshot();
    for (const listener of this.listeners) listener(state);
    return state;
  }

  snapshot(): VjDeckState {
    return { song: this.song, manual: this.manual, canvasPlaying: this.canvasPlaying, A: this.active.A?.title ?? null, B: this.active.B?.title ?? null, mix: this.mix,
      loaded: VJ_DECKS.flatMap(deck => {
        const slot = this.active[deck];
        return slot ? [{ deck, label: slot.title }] : [];
      }),
      outputs: [...this.mapped.values()].map(entry => entry.display), ...(this.cueFault ? { cueFault: this.cueFault } : {}) };
  }

  setSong(song: VjDeckState['song']): void {
    this.song = song;
    this.publish();
  }

  setManual(manual: boolean): void {
    if (this.manual === manual) return;
    this.manual = manual;
    this.publish();
  }

  reportCueFault(message: string): void {
    this.cueFault = message;
    this.publish();
  }

  readSetup(displays: () => Promise<ObsProjectorDisplays>): Promise<VjDeckState> {
    if (this.restoredMappings) return Promise.resolve(this.snapshot());
    return this.serial(async () => {
      if (this.restoredMappings) return this.snapshot();
      const { scenes } = await this.deps.request(() => this.client.call('GetSceneList'), '读取大屏设置');
      const found = scenes.find(scene => scene.sceneName === VJ_OBS_PREFIX + VJ_MIXER_LABEL);
      if (!this.mixer && typeof found?.sceneUuid === 'string' && await this.hasScene(found.sceneUuid)) {
        await this.restoreMixer({ name: VJ_OBS_PREFIX + VJ_MIXER_LABEL, uuid: found.sceneUuid });
      }
      const existing = scenes.filter(scene => typeof scene.sceneName === 'string' && scene.sceneName.startsWith(VJ_OBS_PREFIX + '屏幕 '));
      if (existing.length) {
        const { monitors } = await displays();
        for (const monitor of monitors) {
          const name = vjOutputSceneName(monitor.monitorIndex);
          const uuid = existing.find(scene => scene.sceneName === name)?.sceneUuid;
          if (typeof uuid !== 'string' || !await this.hasScene(uuid)) continue;
          const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey(`mapping.${uuid}`)), '读取大屏取景和校正');
          if (slotValue === null || slotValue === undefined) continue;
          const saved = vjSavedMappingSchema.parse(slotValue);
          if (!sameObsProjectorMonitor(saved.monitor, monitor)) continue;
          await this.restoreMapping({ name, uuid }, saved, saved.bank, existing);
        }
      }
      this.restoredMappings = true;
      return this.publish();
    });
  }

  async readFrame(target: VjFrameTarget): Promise<string | null> {
    const generation = this.generation;
    const scene = target === null ? this.mixer : typeof target === 'number' ? this.mapped.get(target)?.scene
      : 'deck' in target ? this.layers.get(target.deck)?.source : this.mapped.get(target.monitorIndex)?.regions.get(target.regionId);
    if (!scene || (target === null && !Object.keys(this.active).length)) return null;
    if (!this.previewSize) {
      const { baseWidth, baseHeight } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 监看尺寸');
      if (generation !== this.generation) return null;
      this.previewSize = baseWidth >= baseHeight ? { imageWidth: Math.min(baseWidth, 768) } : { imageHeight: Math.min(baseHeight, 768) };
    }
    const { imageData } = await this.deps.request(() => this.client.call('GetSourceScreenshot', {
      sourceName: scene.name, imageFormat: 'jpg', ...this.previewSize, imageCompressionQuality: 65
    }), '读取 VJ 大屏画面');
    if (!imageData.startsWith('data:image/')) throw new Error('OBS 返回的 VJ 画面无法显示');
    return this.generation === generation ? imageData : null;
  }

  warm(assets: readonly ImageOrVideo[], mix: VjMix | undefined, current: () => boolean,
    outputs: readonly VjMapOutput[] = [], regionAssets: RegionAssets = new Map()): Promise<void> {
    return this.serial(async () => {
      for (const asset of assets) {
        if (!current()) return;
        const source = this.layers.get(asset.deck)?.source ?? await this.ownedScene('独立图层·' + asset.deck);
        const mixer = this.mixer ?? await this.findOwnedScene(VJ_OBS_PREFIX + VJ_MIXER_LABEL);
        const visible = await this.visibleDeckSlot(source, mixer, asset.deck);
        const bank = visible?.index === 0 ? 1 : 0;
        if (current()) await this.layerSlot(source, asset, bank, mix ?? this.mix);
      }
      for (const output of outputs) {
        if (!current()) return;
        await this.screenSlot(output, await this.mixerScene(), regionAssets, this.mix.blackout);
      }
    });
  }

  private async screenSlot(output: VjMapOutput, mixer: Scene, assets: RegionAssets, blackout: boolean): Promise<PreparedScreen> {
    const index = output.monitor.monitorIndex;
    const signature = JSON.stringify([output, [...assets], blackout, this.mapped.get(index)?.display]);
    const ready = this.preparedScreens.get(index);
    if (ready?.signature === signature) {
      await this.deps.validateTarget(output);
      return ready.screen;
    }
    const screen = await this.prepareScreen(output, mixer, assets, blackout);
    this.preparedScreens.set(index, { signature, screen });
    return screen;
  }

  private async layerSlot(source: Scene, asset: ImageOrVideo, bank: Bank, mix: VjMix, editCanvas = false): Promise<Slot> {
    const effects = vjLayerSettings(mix, asset.deck)?.effects ?? [];
    const key = JSON.stringify([source.uuid, bank, asset.kind, asset.path, asset.label, asset.loop, asset.speed, effects]);
    const prepared = this.prepared.get(asset.deck);
    if (!editCanvas && prepared?.key === key) return prepared.slot;
    this.prepared.delete(asset.deck);
    const slot = await this.prepareSlot(source, asset, source.uuid + '·' + asset.deck + bank, bank, effects, editCanvas);
    this.prepared.set(asset.deck, { key, slot });
    return slot;
  }

  launch(asset: ImageOrVideo, current: () => boolean = () => true, editCanvas = false): Promise<VjDeckState> {
    return this.serial(async () => {
      if (!current()) return this.snapshot();
      await this.mixerScene();
      const useFader = (asset.deck === 'A' || asset.deck === 'B') && (asset.take || (!this.active.A && !this.active.B));
      const mix = asset.canvasMix ? { ...asset.canvasMix, layered: true as const, blackout: this.mix.blackout } : useFader ? { ...this.mix, layered: undefined, crossfade: asset.deck === 'A' ? 0 : 1 } : this.mix;
      return this.switchClips([asset], mix, false, current, [], new Map(), editCanvas);
    });
  }

  launchGroup(assets: readonly ImageOrVideo[], mix: VjMix, current: () => boolean = () => true,
    outputs: readonly VjMapOutput[] = [], regionAssets: RegionAssets = new Map(), editCanvas = false): Promise<VjDeckState> {
    return this.serial(async () => {
      if (!current()) return this.snapshot();
      await this.mixerScene();
      return this.switchClips(assets, { ...mix, blackout: this.mix.blackout }, true, current, outputs, regionAssets, editCanvas);
    });
  }

  private async switchClips(assets: readonly ImageOrVideo[], mix: VjMix, replace: boolean, current: () => boolean,
    outputs: readonly VjMapOutput[] = [], regionAssets: RegionAssets = new Map(), editCanvas = false): Promise<VjDeckState> {
    if (!current()) return this.snapshot();
    if (this.missingScreens.size && (outputs.length || !assets.every(asset => asset.canvasMix))) throw new Error('舞台显示器已变化，请先在屏幕设置重新确认');
    const scene = await this.mixerScene();
    const next = replace ? {} : { ...this.active };
    const switches: Batch = [];
    const gap = replace && !assets.length && !outputs.length && !this.manual;
    const stopping: Slot[] = [];
    if (gap) {
      // A region may feed its own file and bypass the mixer. Only withdraw screens
      // this song still owns. Keep the projector, calibration and manual mappings.
      for (const [index, mapping] of this.songScreens) {
        if (this.mapped.get(index) !== mapping) continue;
        for (const slot of mapping.assets.values()) {
          stopping.push(slot);
          switches.push(this.filterRequest(slot.name, { opacity: 0 }));
          if (slot.video) switches.push(this.stopVideo(slot));
        }
      }
    }
    for (const asset of assets) {
      const previous = this.active[asset.deck];
      const settings = vjLayerSettings(mix, asset.deck);
      if (!settings) throw new Error(`VJ 图层 ${asset.deck} 不在当前配置里`);
      const layer = await this.layer(scene, asset.deck);
      const bank: Bank = previous?.index === 0 ? 1 : 0;
      const candidate = await this.layerSlot(layer.source, asset, bank, mix, editCanvas);
      this.prepared.delete(asset.deck);
      if (!current()) return this.snapshot();
      next[asset.deck] = candidate;
      switches.push(this.visibility(layer.source, candidate.id, true), this.visibility(scene, layer.item, true));
      if (candidate.video && !editCanvas) {
        switches.push(this.restartVideo(candidate));
        if (asset.offsetMs) switches.push({ requestType: 'SetMediaInputCursor', requestData: { inputName: candidate.name, mediaCursor: asset.offsetMs } });
      }
    }
    for (const deck of VJ_DECKS) {
      const previous = this.active[deck];
      if (!previous || previous === next[deck]) continue;
      const layer = this.layers.get(deck)!;
      switches.push(this.visibility(layer.source, previous.id, false));
      if (!next[deck]) switches.push(this.visibility(scene, layer.item, false));
      if (previous.video) switches.push(this.stopVideo(previous));
    }
    const controls = await this.layerRequests(scene, next, mix, true);
    const prepared: PreparedScreen[] = [];
    for (const output of outputs) {
      if (!current()) return this.snapshot();
      prepared.push(await this.screenSlot(output, scene, regionAssets, mix.blackout));
    }
    if (!current()) return this.snapshot();
    await this.deps.guard(current, () => this.switchDeck([...controls, ...switches, ...prepared.flatMap(screen => screen.requests)],
      replace ? '整组切换 VJ 画面' : '切换 VJ 片段', current));
    if (gap) {
      for (const slot of stopping) this.silencedRegions.add(slot.name);
      this.songScreens.clear();
    }
    this.uncertainMix = false;
    this.active = next;
    this.canvasPlaying = undefined;
    await this.rememberMix(scene, mix);
    this.mix = mix;
    if (editCanvas) {
      const loaded = new Map(assets.map(asset => [next[asset.deck]!.name, asset.offsetMs ?? 0]));
      const regionClips: Slot[] = [];
      for (const { output, mapping } of prepared) {
        for (const [id, slot] of mapping.assets) {
          if (!slot.video) continue;
          regionClips.push(slot);
          loaded.set(slot.name, output.regionOffsets?.find(offset => offset.region === id)?.offsetMs ?? 0);
        }
      }
      try { await this.controlCanvasVideos(false, loaded, regionClips); }
      catch (error) { this.reportCueFault(error instanceof Error ? error.message : String(error)); throw error; }
    }
    this.cueFault = undefined;
    for (const screen of prepared) {
      this.acceptScreen(screen);
      if (!this.manual) this.songScreens.set(screen.output.monitor.monitorIndex, screen.mapping);
    }
    for (const { output, mapping } of prepared) await this.saveMapping(output, mapping);
    return this.publish();
  }

  canvasTransport(action: 'prepare' | 'play' | 'pause'): Promise<VjDeckState> {
    return this.serial(async () => {
      if (action === 'prepare' && (this.canvasPlaying !== undefined || this.song || [...this.mapped.values()].some(s => s.display.confirmed))) return this.snapshot();
      await this.controlCanvasVideos(action === 'play');
      return this.publish();
    });
  }

  private async waitForCanvasMedia(inputName: string, ready: (state: { mediaState: string; mediaCursor?: number | null; mediaDuration?: number | null }) => boolean, label: string): Promise<void> {
    const deadline = performance.now() + 2000;
    do {
      const status = await this.deps.request(() => this.client.call('GetMediaInputStatus', { inputName }), label);
      if (ready(status)) return;
      await new Promise(resolve => setTimeout(resolve, 32));
    } while (performance.now() < deadline);
    throw new Error(label + '超时，请检查素材文件。');
  }

  private async controlCanvasVideos(playing: boolean, newClips: ReadonlyMap<string, number> = new Map(), regions: readonly Slot[] = []): Promise<void> {
    const videos = [...Object.values(this.active).filter(slot => slot.video), ...regions];
    const read = (slot: Slot) => this.deps.request(() => this.client.call('GetMediaInputStatus', { inputName: slot.name }), '核对 VJ 素材播放状态');
    const states = await Promise.all(videos.map(read));
    const requests: Batch = [];
    for (const [i, slot] of videos.entries()) {
      const state = states[i]!.mediaState;
      if (playing && state === 'OBS_MEDIA_STATE_PLAYING' || !playing && state === 'OBS_MEDIA_STATE_PAUSED') continue;
      if (playing && (state === 'OBS_MEDIA_STATE_ENDED' || state === 'OBS_MEDIA_STATE_STOPPED')) requests.push(this.restartVideo(slot));
      else requests.push({ requestType: 'TriggerMediaInputAction', requestData: { inputName: slot.name,
        mediaAction: playing ? 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' : 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' } });
    }
    await this.batch(requests, playing ? '播放 VJ 画布' : '暂停 VJ 画布');
    const held = ['OBS_MEDIA_STATE_PAUSED', 'OBS_MEDIA_STATE_STOPPED', 'OBS_MEDIA_STATE_ENDED', 'OBS_MEDIA_STATE_NONE'];
    await Promise.all(videos.map(slot => this.waitForCanvasMedia(slot.name, status => playing ? status.mediaState === 'OBS_MEDIA_STATE_PLAYING'
      : newClips.has(slot.name) ? status.mediaState === 'OBS_MEDIA_STATE_PAUSED' : held.includes(status.mediaState), '核对 VJ 素材播放状态')));
    // A newly paused ffmpeg_source can report PAUSED before presenting its first frame.
    // Only newly inserted clips need a seek. An ordinary pause retains the decoder's current frame.
    const stills: Batch = videos.filter(slot => newClips.has(slot.name)).map(slot => ({
      requestType: 'SetMediaInputCursor', requestData: { inputName: slot.name, mediaCursor: newClips.get(slot.name) ?? 0 }
    }));
    await this.batch(stills, '显示时间线位置的画面');
    this.canvasPlaying = playing && videos.length > 0;
  }

  mixTo(mix: VjMix): Promise<VjDeckState> {
    return this.serial(() => this.applyMix(mix));
  }

  blackout(enabled: boolean): Promise<VjDeckState> {
    return this.serial(() => this.applyMix({ ...this.mix, blackout: enabled }));
  }

  private async applyMix(mix: VjMix): Promise<VjDeckState> {
    const scene = this.mixer;
    const assetBlackout: Batch = mix.blackout === this.mix.blackout ? [] : [...this.mapped.values()].flatMap(screen =>
      [...screen.assets.values()].map(slot => this.filterRequest(slot.name, { opacity: mix.blackout || this.silencedRegions.has(slot.name) ? 0 : 1 })));
    if (scene) {
      const next = { ...this.active };
      const removed: Batch = [];
      for (const deck of VJ_DECKS) {
        const slot = next[deck];
        if (!slot || vjLayerSettings(mix, deck)) continue;
        const layer = this.layers.get(deck)!;
        removed.push(this.visibility(layer.source, slot.id, false), this.visibility(scene, layer.item, false));
        if (slot.video) removed.push(this.stopVideo(slot));
        delete next[deck];
      }
      const layoutChanged = vjLayerOrder(mix).join() !== vjLayerOrder(this.mix).join();
      const requests = await this.layerRequests(scene, next, mix, layoutChanged, true);
      this.uncertainMix = true;
      await this.batch([...requests, ...removed, ...assetBlackout], '调整 VJ 混合和效果');
      this.uncertainMix = false;
      this.active = next;
    } else await this.batch(assetBlackout, '调整 VJ 区域黑场');
    if (scene) await this.rememberMix(scene, mix);
    this.mix = mix;
    this.soundBlocked = false;
    return this.publish();
  }

  observeAudio(status: NativePlayerStatus, failed: (error: unknown) => void): void {
    const now = performance.now();
    if (this.soundPending || this.soundBlocked || now - this.lastSoundAt < 90 || !this.mixer) return;
    const decks = VJ_DECKS.filter(deck => this.active[deck] && vjLayerSettings(this.mix, deck)?.sound);
    if (!decks.length) return;
    this.lastSoundAt = now;
    this.soundPending = true;
    const generation = this.generation;
    void this.serial(async () => {
      const requests: Batch = [];
      const next = new Map(this.soundValues);
      for (const deck of decks) {
        const slot = this.active[deck], sound = vjLayerSettings(this.mix, deck)?.sound;
        if (!slot || !sound) continue;
        const input = this.sound.get(deck) ?? new PixelSoundInput();
        this.sound.set(deck, input);
        const value = Math.round(input.read(status, status.itemId, sound.band) * 32) / 32;
        if ((next.get(deck) ?? 0) === value) continue;
        next.set(deck, value);
        requests.push({ requestType: 'SetSourceFilterSettings', requestData: {
          sourceName: slot.name, filterName, filterSettings: vjLayerPresentation(deck, this.mix, value, true).filter, overlay: true
        } });
      }
      await this.batch(requests, '调整 VJ 声控');
      this.soundValues = next;
    }).catch((error: unknown) => {
      if (this.generation === generation) { this.soundBlocked = true; failed(error); }
    }).finally(() => { this.soundPending = false; });
  }

  eject(deck: VjDeck): Promise<VjDeckState> {
    return this.serial(async () => {
      const current = this.active[deck];
      if (!this.mixer || !current) return this.snapshot();
      const next = { ...this.active };
      delete next[deck];
      const requests = await this.layerRequests(this.mixer, next, this.mix, true);
      const layer = this.layers.get(deck)!;
      requests.push(this.visibility(layer.source, current.id, false), this.visibility(this.mixer, layer.item, false));
      if (current.video) requests.push(this.stopVideo(current));
      await this.switchDeck(requests, '清空 VJ 图层');
      this.active = next;
      return this.publish();
    });
  }

  map(output: VjMapOutput, assets: RegionAssets = new Map()): Promise<void> {
    return this.serial(async () => {
      if (this.geometryDrag?.selection.monitorIndex === output.monitor.monitorIndex) await this.cancelGeometry(this.geometryDrag);
      const mixer = await this.mixerScene();
      const prepared = await this.prepareGeometryUpdate(output) ?? await this.prepareScreen(output, mixer, assets, this.mix.blackout);
      await this.switchDeck(prepared.requests, '应用 VJ 大屏映射');
      this.acceptScreen(prepared);
      this.publish();
      await this.saveMapping(output, prepared.mapping);
      if (output.open) await this.deps.project(output, prepared.mapping.scene.name);
    });
  }

  dragGeometry(input: VjGeometryDrag): Promise<VjRegion[] | null> {
    return this.serial(async () => {
      if (input.phase === 'begin') {
        if (this.geometryDrag) await this.cancelGeometry(this.geometryDrag);
        await this.deps.validateTarget(input);
        const mapping = this.mapped.get(input.monitor.monitorIndex);
        const region = mapping?.display.regions?.find(entry => entry.id === input.regionId);
        if (!mapping || !region || !sameObsProjectorMonitor(mapping.monitor, input.monitor)) throw new Error('找不到这个大屏区域，请先应用映射');
        const target = await this.geometryTarget(mapping, region, input.geometry.kind);
        if (!target) throw new Error('找不到大屏区域的画面来源，请重新应用映射');
        const { baseWidth: width, baseHeight: height } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 画布尺寸');
        this.geometryDrag = { id: input.id, selection: input.monitor, mapping, region, target, width, height, kind: input.geometry.kind };
      }
      const active = this.geometryDrag;
      if (input.phase === 'cancel') {
        if (active?.id === input.id) await this.cancelGeometry(active);
        return null;
      }
      if (!active || active.id !== input.id || active.kind !== input.geometry.kind) throw new Error('大屏映射已切换，请重新拖动');
      const geometry = input.geometry;
      const region = geometry.kind === 'look' ? { ...active.region, look: { ...(active.region.look ?? DEFAULT_VJ_SOURCE_LOOK), ...geometry.value } }
        : geometry.kind === 'slice' ? { ...active.region, slice: { ...active.region.slice, ...geometry.value } } : { ...active.region, destination: geometry.value };
      await this.writeGeometry(active, region);
      if (input.phase !== 'finish') return null;
      const regions = active.mapping.display.regions!.map(entry => entry.id === region.id ? region : entry);
      const first = regions[0]!;
      const display = { ...active.mapping.display, slice: first.slice, regions };
      await this.saveMapping({ monitor: active.selection, slice: first.slice, mesh: first.mesh, regions }, active.mapping);
      this.geometryDrag = null;
      active.mapping.display = display;
      this.publish();
      return regions;
    });
  }

  private async writeGeometry(active: GeometryDrag, region: VjRegion): Promise<void> {
    const transform = geometryTransform(region, active.kind, active.width, active.height);
    const encoded = JSON.stringify(transform);
    if (active.last === encoded) return;
    const { scene, id } = active.target;
    await this.deps.request(() => this.client.call('SetSceneItemTransform', {
      sceneUuid: scene.uuid, sceneItemId: id, sceneItemTransform: transform
    }), '更新 VJ 大屏位置');
    active.last = encoded;
  }

  private async cancelGeometry(active: GeometryDrag): Promise<void> {
    delete active.last;
    await this.writeGeometry(active, active.region);
    this.geometryDrag = null;
  }

  testPattern(output: VjTestPattern): Promise<void> {
    return this.serial(async () => {
      await this.deps.validateTarget(output);
      const previous = this.mapped.get(output.monitor.monitorIndex);
      const mapped = previous && sameObsProjectorMonitor(previous.monitor, output.monitor) ? previous : undefined;
      if (previous && !mapped && output.identify !== 'show') throw new Error('显示器已变化，请重新显示屏幕编号');
      const target = mapped?.scene ?? await this.ownedScene(screenLabel(output.monitor.monitorIndex));
      if (output.enabled && !output.identify) await this.requireFilter(VJ_REGION_KIND);
      if (output.identify) {
        const entry = mapped ?? this.newMapping(target, { monitor: output.monitor, slice: FULL_VJ_SLICE });
        await this.identify(output, entry, output.identify);
        return;
      }
      const regions = mapped?.display.regions;
      const requests = vjPatternRequests(target.name, await this.readMappingFilters(target.name), output.enabled && !regions);
      for (const region of regions ?? []) {
        const scene = mapped?.regions.get(region.id);
        if (!scene) throw new Error('找不到已应用的 VJ 区域，请重新应用映射');
        requests.push(...vjRegionRequests(scene.name, await this.readMappingFilters(scene.name), region, output.enabled));
      }
      await this.batch(requests, '切换 VJ 校正测试图');
      const entry = mapped ?? this.newMapping(target, { monitor: output.monitor, slice: FULL_VJ_SLICE });
      entry.display = { ...entry.display, test: output.enabled };
      this.mapped.set(output.monitor.monitorIndex, entry);
      this.publish();
    });
  }

  private async identify(output: VjTestPattern, mapping: ScreenMapping, action: 'show' | 'confirm' | 'cancel'): Promise<void> {
    const { scene, display } = mapping;
    if (!sameObsProjectorMonitor(mapping.monitor, output.monitor)) throw new Error('显示器已变化，请刷新后重新识别');
    const numberScene = await this.ownedScene('识别·' + (display.index + 1));
    const name = numberScene.name + '·编号';
    if (action !== 'show' && !display.identifying) throw new Error('请先在这块屏上显示编号');
    const id = await this.ownedItem(numberScene, name, async () => {
      const { inputKinds } = await this.deps.request(() => this.client.call('GetInputKindList'), '读取大屏文字来源');
      const kind = inputKinds.filter(value => /^text_gdiplus(?:_v[0-9]+)?$/.test(value)).sort().at(-1);
      if (!kind) throw new Error('OBS 缺少文字来源，无法显示识别编号');
      const result = await this.deps.request(() => this.client.call('CreateInput', { sceneUuid: numberScene.uuid, inputName: name,
        inputKind: kind, inputSettings: { text: '↑  TOP     ' + (display.index + 1), font: { face: 'Arial', size: 108 },
          bk_opacity: 100, bk_color: 0 }, sceneItemEnabled: false }), '建立屏幕编号');
      return result.sceneItemId;
    });
    await this.batch([this.visibility(numberScene, id, action === 'show')], '切换屏幕编号');
    if (action === 'show') {
      try {
        const saved = await this.readMapping(scene);
        if (!saved || !sameObsProjectorMonitor(saved.monitor, output.monitor))
          await this.saveMapping({ monitor: output.monitor, slice: FULL_VJ_SLICE }, mapping);
        await this.deps.project({ ...output, slice: FULL_VJ_SLICE, open: true }, numberScene.name);
      }
      catch (error) { await this.batch([this.visibility(numberScene, id, false)], '撤回屏幕编号'); throw error; }
    }
    if (action === 'confirm') {
      await this.deps.request(() => this.client.call('SetPersistentData', { ...dataKey('confirmed.' + scene.uuid), slotValue: { monitor: output.monitor, logicalIndex: output.logicalIndex ?? display.index } }), '保存本机舞台屏');
      const logicalIndex = output.logicalIndex ?? display.index;
      await this.deps.request(() => this.client.call('SetPersistentData', { ...dataKey('logical.' + logicalIndex), slotValue: scene.uuid }), '保存舞台屏对应关系');
      for (const other of this.mapped.values()) {
        if (other !== mapping && other.display.logicalIndex === logicalIndex) other.display = { ...other.display, confirmed: false };
      }
      this.missingScreens.delete(logicalIndex);
      if (!this.missingScreens.size) this.cueFault = undefined;
      display.logicalIndex = logicalIndex;
    }
    mapping.display = { ...display, identifying: action === 'show', confirmed: action === 'confirm' || display.confirmed };
    this.mapped.set(display.index, mapping);
    this.publish();
  }

  private async attachScene(scene: Scene, source: Scene): Promise<number> {
    return this.ownedItem(scene, source.name, async () => (await this.deps.request(() => this.client.call('CreateSceneItem', {
      sceneUuid: scene.uuid, sourceUuid: source.uuid, sceneItemEnabled: false
    }), '接入 VJ 画面')).sceneItemId);
  }

  private async visibleOwnedItem(scene: Scene, matches: (source: string) => boolean): Promise<number | null> {
    const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: scene.uuid }), '读取 VJ 来源');
    const item = sceneItems.find(item => item.sceneItemEnabled === true && typeof item.sourceName === 'string' && matches(item.sourceName));
    const { sceneItemId: id, sourceName } = item ?? {};
    if (typeof id !== 'number' || typeof sourceName !== 'string') return null;
    const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey(`item.${scene.uuid}.${sourceName}`)), '核对 VJ 来源归属');
    return slotValue === id ? id : null;
  }

  private async geometryTarget(mapping: ScreenMapping, region: VjRegion, kind: VjGeometry['kind']): Promise<TransformTarget | null> {
    const mapped = mapping.regions.get(region.id);
    if (!mapped || mapping.bank === undefined) return null;
    const name = regionLabel(mapping.scene, region.id, mapping.bank) + '·画布';
    const scene = kind === 'look' ? await this.findOwnedScene(VJ_OBS_PREFIX + name) : kind === 'slice' ? mapped : mapping.scene;
    if (!scene) return null;
    const id = await this.visibleOwnedItem(scene, source => kind === 'look' ? source.startsWith(VJ_OBS_PREFIX)
      : source === (kind === 'slice' ? VJ_OBS_PREFIX + name : mapped.name));
    return id === null ? null : { scene, id };
  }

  private async prepareGeometryUpdate(output: VjMapOutput): Promise<PreparedScreen | null> {
    const previous = this.mapped.get(output.monitor.monitorIndex);
    const regions = output.regions;
    const old = previous?.display.regions;
    if (!previous || previous.bank === undefined || !regions || !old || regions.length !== old.length) return null;
    const withoutGeometry = (region: VjRegion): string => JSON.stringify({ id: region.id, name: region.name, source: region.source });
    if (regions.some((region, index) => withoutGeometry(region) !== withoutGeometry(old[index]!))) return null;
    const changed = regions.flatMap((region, index) => {
      const before = old[index]!;
      const look = JSON.stringify(region.look) !== JSON.stringify(before.look);
      const slice = JSON.stringify(region.slice) !== JSON.stringify(before.slice);
      const destination = JSON.stringify(region.destination) !== JSON.stringify(before.destination);
      const calibration = JSON.stringify(region.mesh) !== JSON.stringify(before.mesh) || JSON.stringify(region.mask) !== JSON.stringify(before.mask);
      return look || slice || destination || calibration ? [{ region, look, slice, destination, calibration }] : [];
    });
    if (!changed.length) return null;
    await this.deps.validateTarget(output);
    const { baseWidth, baseHeight } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 画布尺寸');
    const requests: Batch = [];
    for (const { region, look, slice, destination, calibration } of changed) {
      const mapped = previous.regions.get(region.id);
      if (!mapped) return null;
      for (const kind of (['look', 'slice', 'destination'] as const).filter(kind => ({ look, slice, destination })[kind])) {
        const target = await this.geometryTarget(previous, region, kind);
        if (!target) return null;
        requests.push(this.transform(target.scene, target.id, geometryTransform(region, kind, baseWidth, baseHeight)));
        if (kind === 'look') requests.push(this.filterRequest(target.scene.name, { opacity: (region.look ?? DEFAULT_VJ_SOURCE_LOOK).opacity }));
      }
      if (calibration) {
        if (region.mesh || region.mask) await this.requireFilter(VJ_REGION_KIND);
        requests.push(...vjRegionRequests(mapped.name, await this.readMappingFilters(mapped.name), region, previous.display.test === true));
      }
    }
    return { output, requests, mapping: { ...previous, display: { ...previous.display, slice: output.slice, regions } } };
  }

  private async prepareScreen(output: VjMapOutput, mixer: Scene, assets: RegionAssets, blackout: boolean): Promise<PreparedScreen> {
    this.preparedScreens.delete(output.monitor.monitorIndex);
    await this.deps.validateTarget(output);
    const target = await this.ownedScene(screenLabel(output.monitor.monitorIndex));
    const previous = this.mapped.get(output.monitor.monitorIndex);
    const { baseWidth: width, baseHeight: height } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 画布尺寸');
    const visible = new Set<number>();
    const test = previous?.display.test === true;
    const mapping = this.newMapping(target, output);
    if (test) mapping.display.test = true;
    const requests: Batch = [];
    if (output.regions) {
      const oldBank = previous?.bank ?? (await this.readMapping(target))?.bank;
      mapping.bank = oldBank === 0 ? 1 : 0;
      if (test || output.regions.some(region => region.mesh || region.mask)) await this.requireFilter(VJ_REGION_KIND);
      for (const [index, region] of output.regions.entries()) {
        const prepared = await this.prepareRegion({ target, mixer, region, bank: mapping.bank, width, height, test, blackout }, assets);
        mapping.regions.set(region.id, prepared.scene);
        if (prepared.media) mapping.assets.set(region.id, prepared.media);
        const item = await this.attachScene(target, prepared.scene);
        visible.add(item);
        requests.push(this.transform(target, item, vjRegionTransform(region.destination, width, height)),
          { requestType: 'SetSceneItemIndex', requestData: { sceneUuid: target.uuid, sceneItemId: item, sceneItemIndex: index } },
          this.visibility(target, item, true));
        if (prepared.media?.video) {
          requests.push(this.restartVideo(prepared.media));
          const cursor = output.regionOffsets?.find(offset => offset.region === region.id)?.offsetMs;
          if (cursor) requests.push({ requestType: 'SetMediaInputCursor', requestData: { inputName: prepared.media.name, mediaCursor: cursor } });
        }
      }
      requests.push(...await this.mappingFilters(target.name, null),
        ...vjPatternRequests(target.name, await this.readMappingFilters(target.name), false));
    } else {
      const item = await this.attachScene(target, mixer);
      visible.add(item);
      requests.push(this.transform(target, item, vjSliceTransform(output.slice, width, height)),
        ...await this.mappingFilters(target.name, output.mesh), this.visibility(target, item, true));
    }
    const inactive = await this.inactiveItems(target, name => name === mixer.name || name.startsWith(target.name + '·区域·'), visible);
    const stopOld = [...(previous?.assets.values() ?? [])].filter(slot => slot.video).map(slot => this.stopVideo(slot));
    return { output, mapping, requests: [...inactive, ...requests, ...stopOld] };
  }

  private async prepareRegion({ target, mixer, region, bank, width, height, test, blackout }: {
    target: Scene; mixer: Scene; region: VjRegion; bank: Bank; width: number; height: number; test: boolean; blackout: boolean;
  }, assets: RegionAssets): Promise<{ scene: Scene; media: Slot | undefined }> {
    const name = regionLabel(target, region.id, bank);
    const scene = await this.ownedScene(name);
    const canvas = await this.ownedScene(name + '·画布');
    let feed = mixer;
    let media: Slot | undefined;
    const source = region.source;
    if (source?.kind === 'layer') feed = (await this.layer(mixer, source.deck)).source;
    if (source?.kind === 'asset') {
      const asset = assets.get(source.assetId);
      if (!asset) throw new Error('找不到大屏区域「' + region.name + '」的素材');
      feed = await this.ownedScene(name + '·素材');
      media = await this.prepareSlot(feed, { ...asset, loop: source.loop }, feed.uuid + '·素材', bank);
      await this.batch([
        ...await this.inactiveItems(feed, name => name.startsWith(VJ_OBS_PREFIX + feed.uuid + '·素材·'), new Set([media.id])),
        this.visibility(feed, media.id, true), this.filterRequest(media.name, { opacity: blackout ? 0 : 1 })
      ], '预备 VJ 区域素材');
    }
    const feedItem = await this.attachScene(canvas, feed);
    const canvasItem = await this.attachScene(scene, canvas);
    const look = region.look ?? DEFAULT_VJ_SOURCE_LOOK;
    await this.ensureColorFilter(canvas.name);
    const filters = vjRegionRequests(scene.name, await this.readMappingFilters(scene.name), region, test);
    await this.batch([
      ...await this.inactiveItems(canvas, name => name.startsWith(VJ_OBS_PREFIX), new Set([feedItem])),
      this.transform(canvas, feedItem, vjSourceTransform(look, width, height)), this.visibility(canvas, feedItem, true),
      this.filterRequest(canvas.name, { opacity: look.opacity }),
      ...await this.inactiveItems(scene, name => name.startsWith(VJ_OBS_PREFIX), new Set([canvasItem])),
      this.transform(scene, canvasItem, vjSliceTransform(region.slice, width, height)),
      ...filters, this.visibility(scene, canvasItem, true)
    ], '预备 VJ 区域「' + region.name + '」');
    return { scene, media };
  }

  private async inactiveItems(target: Scene, candidate: (source: string) => boolean, active: ReadonlySet<number>): Promise<Batch> {
    const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: target.uuid }), '核对 VJ 来源');
    const requests: Batch = [];
    for (const { sourceName, sceneItemId, sceneItemEnabled } of sceneItems) {
      if (sceneItemEnabled !== true || typeof sourceName !== 'string' || typeof sceneItemId !== 'number' || active.has(sceneItemId) || !candidate(sourceName)) continue;
      const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey('item.' + target.uuid + '.' + sourceName)), '核对 VJ 来源归属');
      if (slotValue === sceneItemId) requests.push(this.visibility(target, sceneItemId, false));
    }
    return requests;
  }

  private newMapping(scene: Scene, output: Pick<VjMapOutput, 'monitor' | 'slice' | 'mesh' | 'regions'>): ScreenMapping {
    return { scene, monitor: output.monitor, display: { monitor: output.monitor, index: output.monitor.monitorIndex, label: output.monitor.monitorName, slice: output.slice,
      ...(output.mesh ? { mesh: output.mesh } : {}), ...(output.regions ? { regions: output.regions } : {}) }, regions: new Map(), assets: new Map() };
  }

  private async restoreMapping(scene: Scene, output: Pick<VjMapOutput, 'monitor' | 'slice' | 'mesh' | 'regions'>, bank: Bank | undefined,
    scenes: readonly { sceneName?: unknown; sceneUuid?: unknown }[]): Promise<void> {
    const mapping = this.newMapping(scene, output);
    const confirmation = await this.deps.request(() => this.client.call('GetPersistentData', dataKey('confirmed.' + scene.uuid)), '核对本机舞台屏');
    const saved = vjScreenConfirmationSchema.safeParse(confirmation.slotValue);
    if (saved.success && sameObsProjectorMonitor(saved.data.monitor, output.monitor)) {
      const binding = await this.deps.request(() => this.client.call('GetPersistentData', dataKey('logical.' + saved.data.logicalIndex)), '核对舞台屏对应关系');
      mapping.display.confirmed = binding.slotValue === scene.uuid;
      mapping.display.logicalIndex = saved.data.logicalIndex;
    }
    mapping.display.identifying = (await this.visibleOwnedItem(scene, name => name === scene.name + '·识别编号')) !== null;
    if (bank !== undefined) mapping.bank = bank;
    for (const region of output.regions ?? []) {
      const name = VJ_OBS_PREFIX + regionLabel(scene, region.id, bank);
      const uuid = scenes.find(entry => entry.sceneName === name)?.sceneUuid;
      if (typeof uuid !== 'string' || !await this.hasScene(uuid)) continue;
      mapping.regions.set(region.id, { name, uuid });
      if (bank === undefined || region.source?.kind !== 'asset') continue;
      const feed = scenes.find(entry => entry.sceneName === name + '·素材')?.sceneUuid;
      if (typeof feed !== 'string' || !await this.hasScene(feed)) continue;
      const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: feed }), '读取 VJ 区域素材');
      const asset = sceneItems.find(item => item.sceneItemEnabled === true && (item.sourceName === `${VJ_OBS_PREFIX}${feed}·素材·image`
        || item.sourceName === `${VJ_OBS_PREFIX}${feed}·素材·video`));
      const { sceneItemId: id, sourceName } = asset ?? {};
      if (typeof id !== 'number' || typeof sourceName !== 'string') continue;
      const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey(`item.${feed}.${sourceName}`)), '核对 VJ 素材归属');
      if (slotValue === id) mapping.assets.set(region.id, { id, name: sourceName,
        index: bank, title: region.name, video: sourceName.endsWith('·video') });
    }
    this.mapped.set(output.monitor.monitorIndex, mapping);
  }

  private acceptScreen({ output, mapping }: PreparedScreen): void {
    for (const slot of mapping.assets.values()) this.silencedRegions.delete(slot.name);
    this.preparedScreens.delete(output.monitor.monitorIndex);
    if (this.geometryDrag?.selection.monitorIndex === output.monitor.monitorIndex) this.geometryDrag = null;
    const previous = this.mapped.get(output.monitor.monitorIndex);
    if (previous && sameObsProjectorMonitor(previous.monitor, output.monitor)) {
      mapping.display = { ...mapping.display, logicalIndex: previous.display.logicalIndex, confirmed: previous.display.confirmed, identifying: previous.display.identifying };
    }
    this.mapped.set(output.monitor.monitorIndex, mapping);
  }

  private async readMapping(scene: Scene) {
    const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey('mapping.' + scene.uuid)), '读取 VJ 大屏映射');
    return slotValue === null || slotValue === undefined ? null : vjSavedMappingSchema.parse(slotValue);
  }

  private async saveMapping(output: Pick<VjMapOutput, 'monitor' | 'slice' | 'mesh' | 'regions'>, mapping: ScreenMapping): Promise<void> {
    const regions = output.regions?.map(({ id, name, slice, destination, mesh, mask, source, look }) => ({
      id, name, slice, destination, ...(mesh ? { mesh } : {}), ...(mask ? { mask } : {}),
      ...(source ? { source } : {}), ...(look ? { look } : {})
    }));
    const slotValue = { monitor: output.monitor, slice: output.slice, mesh: output.mesh ?? null,
      ...(regions ? { regions } : {}), ...(mapping.bank === undefined ? {} : { bank: mapping.bank }) };
    await this.deps.request(() => this.client.call('SetPersistentData', { ...dataKey('mapping.' + mapping.scene.uuid), slotValue }), '记录 VJ 大屏取景和校正');
  }

  private async mappingFilters(sourceName: string, mesh: VjMapOutput['mesh']): Promise<Batch> {
    if (mesh === undefined) return [];
    if (mesh) await this.requireFilter(VJ_MESH_KIND);
    return vjMeshRequests(sourceName, await this.readMappingFilters(sourceName), mesh);
  }

  private async readMappingFilters(sourceName: string) {
    const { filters } = await this.deps.request(() => this.client.call('GetSourceFilterList', { sourceName }), '读取 VJ 大屏校正');
    return filters;
  }

  private async requireFilter(kind: string): Promise<void> {
    const { sourceFilterKinds } = await this.deps.request(() => this.client.call('GetSourceFilterKindList'), '检查 VJ 校正组件');
    if (!sourceFilterKinds.includes(kind)) throw new Error('请在设备设置更新 OBS 预览组件，再重新打开 OBS');
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const current = () => generation === this.generation;
    const result = this.pending.then(() => this.deps.run(() => this.deps.guard(current, async () => {
      if (!current()) throw new Error('OBS 场景集合或连接已变更，请重新选择 VJ 输出');
      return operation();
    })));
    this.pending = result.catch(() => undefined);
    return result;
  }

  private async mixerScene(): Promise<Scene> {
    if (this.mixer) return this.mixer;
    const mixer = await this.ownedScene(VJ_MIXER_LABEL);
    await this.restoreMixer(mixer);
    return mixer;
  }

  private async visibleDeckSlot(source: Scene, mixer: Scene | null, deck: VjDeck) {
    const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: source.uuid }), '核对当前大屏素材');
    const visible = sceneItems.flatMap(item => {
      const slot = item.sceneItemEnabled === true ? deckInputSlot(item.sourceName, source, mixer, deck) : null;
      return slot ? [{ ...slot, id: item.sceneItemId }] : [];
    });
    if (visible.length > 1) throw new Error('大屏同一图层有多个素材在显示，请先核对输出');
    const slot = visible[0];
    if (!slot) return null;
    const id = await this.visibleOwnedItem(source, name => name === slot.name);
    if (id === null || id !== slot.id) throw new Error('无法确认当前大屏素材归属');
    return { ...slot, id };
  }

  private async restoreMixer(mixer: Scene): Promise<void> {
    const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: mixer.uuid }), '核对当前大屏图层');
    const active: Partial<Record<VjDeck, Slot>> = {};
    const layers = new Map<VjDeck, Layer>();
    for (const deck of VJ_DECKS) {
      const name = VJ_OBS_PREFIX + '混合图层·' + deck;
      const item = sceneItems.find(entry => entry.sourceName === name && entry.sceneItemEnabled === true);
      if (!item || typeof item.sceneItemId !== 'number') continue;
      const feed = await this.findOwnedScene(name);
      const source = await this.findOwnedScene(VJ_OBS_PREFIX + '独立图层·' + deck);
      if (!feed || !source || await this.visibleOwnedItem(mixer, value => value === name) !== item.sceneItemId)
        throw new Error('无法确认舞台图层归属，请检查 OBS 自有场景');
      const slot = await this.visibleDeckSlot(source, mixer, deck);
      if (!slot) throw new Error('无法确认舞台图层的当前画面，请在 OBS 核对该层来源');
      const { inputSettings } = await this.deps.request(() => this.client.call('GetInputSettings', { inputName: slot.name }), '读取当前大屏素材');
      const file = slot.video ? inputSettings.local_file : inputSettings.file;
      const path = typeof file === 'string' ? file : '';
      active[deck] = { ...slot, title: path.split(/[\\/]/).pop() || deck };
      layers.set(deck, { feed, source, item: item.sceneItemId });
    }
    const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey('mix.' + mixer.uuid)), '读取大屏混合设置');
    if (slotValue != null) {
      if (typeof slotValue !== 'string') throw new Error('OBS 保存的大屏混合设置无法读取');
      this.mix = vjMixSchema.parse(JSON.parse(slotValue));
    }
    this.active = active;
    for (const [deck, layer] of layers) this.layers.set(deck, layer);
    this.mixer = mixer;
  }

  private async rememberMix(scene: Scene, mix: VjMix): Promise<void> {
    if (JSON.stringify(this.mix) === JSON.stringify(mix)) return;
    await this.deps.request(() => this.client.call('SetPersistentData', { ...dataKey('mix.' + scene.uuid), slotValue: JSON.stringify(mix) }), '记录舞台混合设置');
  }

  private async layer(mixer: Scene, deck: VjDeck): Promise<Layer> {
    const previous = this.layers.get(deck);
    if (previous) return previous;
    const source = await this.ownedScene(`独立图层·${deck}`);
    const feed = await this.ownedScene(`混合图层·${deck}`);
    await this.ensureColorFilter(feed.name);
    const sourceItem = await this.attachScene(feed, source);
    const item = await this.attachScene(mixer, feed);
    await this.batch([
      ...await this.inactiveItems(source, name => Boolean(deckInputSlot(name, source, mixer, deck)), new Set()),
      this.visibility(feed, sourceItem, true)
    ], '初始化 VJ 图层');
    const layer = { source, feed, item };
    this.layers.set(deck, layer);
    return layer;
  }

  private async findOwnedScene(name: string): Promise<Scene | null> {
    const { scenes } = await this.deps.request(() => this.client.call('GetSceneList'), '读取 VJ 的 OBS 场景');
    const existing = scenes.find(scene => scene.sceneName === name);
    if (existing) {
      if (typeof existing.sceneUuid !== 'string') throw new Error('OBS 没有返回 VJ 场景编号，请检查 OBS 版本');
      if (!await this.hasScene(existing.sceneUuid)) throw new Error(`OBS 中已有同名场景「${name}」，请先在 OBS 里改名`);
      return { name, uuid: existing.sceneUuid };
    }
    return null;
  }

  private async ownedScene(label: string): Promise<Scene> {
    const name = VJ_OBS_PREFIX + label;
    const existing = await this.findOwnedScene(name);
    if (existing) return existing;
    const { sceneUuid } = await this.deps.request(() => this.client.call('CreateScene', { sceneName: name }), '新建独立 VJ 场景');
    const key = dataKey(`scene.${sceneUuid}`);
    await this.deps.request(() => this.client.call('SetPersistentData', { ...key, slotValue: sceneUuid }), '记住 VJ 场景');
    return { name, uuid: sceneUuid };
  }

  private async hasScene(uuid: string): Promise<boolean> {
    const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', dataKey(`scene.${uuid}`)), '核对 VJ 场景');
    return slotValue === uuid;
  }

  private async ownedItem(scene: Scene, name: string, create: () => Promise<number>): Promise<number> {
    const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid: scene.uuid }), '读取 VJ 来源');
    const matching = sceneItems.filter(item => item.sourceName === name);
    const key = dataKey(`item.${scene.uuid}.${name}`);
    if (matching.length > 0) {
      const { slotValue } = await this.deps.request(() => this.client.call('GetPersistentData', key), '核对 VJ 来源');
      if (matching.length !== 1 || typeof slotValue !== 'number' || slotValue !== matching[0]?.sceneItemId) throw new Error(`VJ 场景中有同名来源「${name}」，请检查 OBS 场景`);
      return slotValue;
    }
    const id = await create();
    await this.deps.request(() => this.client.call('SetPersistentData', { ...key, slotValue: id }), '记住 VJ 来源');
    return id;
  }

  private async prepareSlot(scene: Scene, asset: Media, key: string, index: Bank, effects?: NonNullable<ReturnType<typeof vjLayerSettings>>['effects'], editCanvas = false): Promise<Slot> {
    const name = `${VJ_OBS_PREFIX}${key}·${asset.kind}`;
    const video = asset.kind === 'video';
    const settings = video ? { is_local_file: true, local_file: asset.path, looping: asset.loop, speed_percent: asset.speed ?? 100, restart_on_activate: false, close_when_inactive: false } : { file: asset.path };
    let created = false;
    const id = await this.ownedItem(scene, name, async () => {
      created = true;
      return (await this.deps.request(() => this.client.call('CreateInput', {
        sceneUuid: scene.uuid, inputName: name, inputKind: video ? 'ffmpeg_source' : 'image_source',
        inputSettings: settings, sceneItemEnabled: false
      }), '建立 VJ 素材来源')).sceneItemId;
    });
    if (editCanvas && video && !created) {
      const { inputSettings } = await this.deps.request(() => this.client.call('GetInputSettings', { inputName: name }), '核对预备图层的视频');
      if (inputSettings.local_file === asset.path) {
        // OBS ignores Restart on a hidden, stopped ffmpeg_source. Release its old decoder before reopening the same file.
        await this.batch([{ requestType: 'SetInputSettings', requestData: { inputName: name, inputSettings: { local_file: '' }, overlay: true } }], '释放预备图层的视频');
        await this.waitForCanvasMedia(name, status => !status.mediaDuration, '等待 OBS 释放预备图层的视频');
      }
    }
    const { filters } = await this.deps.request(() => this.client.call('GetSourceFilterList', { sourceName: name }), '读取 VJ 效果');
    const filter = filters.find(entry => entry.filterName === filterName);
    const { baseWidth, baseHeight } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 画布尺寸');
    await this.batch([
      this.visibility(scene, id, false),
      { requestType: 'SetInputSettings', requestData: { inputName: name, inputSettings: settings, overlay: true } },
      ...(video ? [{ requestType: 'SetInputMute' as const, requestData: { inputName: name, inputMuted: true } }] : []),
      ...this.ensureColorRequest(name, filter),
      ...vjEffectRequests(name, filters, effects ?? []),
      { requestType: 'SetSceneItemTransform', requestData: { sceneUuid: scene.uuid, sceneItemId: id, sceneItemTransform: {
        positionX: 0, positionY: 0, alignment: 5, boundsAlignment: 0, boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsWidth: baseWidth, boundsHeight: baseHeight, rotation: 0
      } } }
    ], '准备 VJ 素材');
    if (editCanvas && video) {
      let firstCursor: number | undefined;
      await this.waitForCanvasMedia(name, status => {
        if (status.mediaState !== 'OBS_MEDIA_STATE_PLAYING' || status.mediaCursor == null) return false;
        firstCursor ??= status.mediaCursor;
        return status.mediaCursor !== firstCursor || Boolean(status.mediaDuration && status.mediaDuration <= 40);
      }, '等待 OBS 解码预览素材');
    }
    return { name, id, index, title: asset.label, video };
  }

  private async layerRequests(scene: Scene, slots: Partial<Record<VjDeck, Slot>>, mix: VjMix, layoutChanged: boolean, updateEffects = false): Promise<Batch> {
    const requests: Batch = [];
    for (const deck of vjLayerOrder(mix)) {
      const slot = slots[deck];
      if (!slot) continue;
      const layer = this.layers.get(deck)!;
      const audio = this.soundValues.get(deck);
      const { blendMode, filter } = vjLayerPresentation(deck, mix, audio, true);
      const effects = vjLayerSettings(mix, deck)?.effects ?? [];
      if ((updateEffects || slot === this.active[deck]) && (this.uncertainMix || JSON.stringify(effects) !== JSON.stringify(vjLayerSettings(this.mix, deck)?.effects ?? []))) {
        const { filters } = await this.deps.request(() => this.client.call('GetSourceFilterList', { sourceName: slot.name }), '读取 VJ 图层效果');
        requests.push(...vjEffectRequests(slot.name, filters, effects));
      }
      const previous = layoutChanged || this.uncertainMix ? null : vjLayerPresentation(deck, this.mix, audio, true);
      if (JSON.stringify(previous?.filter) !== JSON.stringify(filter)) requests.push(this.filterRequest(slot.name, filter));
      const placement = vjLayerSettings(mix, deck)?.placement;
      const priorPlacement = vjLayerSettings(this.mix, deck)?.placement;
      if ((placement || priorPlacement || this.uncertainMix) && (!previous || JSON.stringify(placement) !== JSON.stringify(priorPlacement))) {
        const { baseWidth, baseHeight } = await this.deps.request(() => this.client.call('GetVideoSettings'), '读取 VJ 画布尺寸');
        const { x, y, scale } = placement ?? { x: 0, y: 0, scale: 100 };
        requests.push(this.transform(scene, layer.item, vjSourceTransform({ ...DEFAULT_VJ_SOURCE_LOOK, x, y, scaleX: scale, scaleY: scale }, baseWidth, baseHeight)));
      }
      const fade = vjFaderWeight(deck, mix);
      if (!previous || vjFaderWeight(deck, this.mix) !== fade) requests.push(this.filterRequest(layer.feed.name, { opacity: fade }));
      if (previous?.blendMode !== blendMode) requests.push({
        requestType: 'SetSceneItemBlendMode', requestData: { sceneUuid: scene.uuid, sceneItemId: layer.item, sceneItemBlendMode: blendMode }
      });
    }
    if (layoutChanged) for (const deck of [...vjLayerOrder(mix)].reverse()) {
      const layer = this.layers.get(deck);
      if (slots[deck] && layer) requests.push({ requestType: 'SetSceneItemIndex', requestData: { sceneUuid: scene.uuid, sceneItemId: layer.item, sceneItemIndex: 0 } });
    }
    return requests;
  }

  private async ensureColorFilter(source: string): Promise<void> {
    const existing = (await this.readMappingFilters(source)).find(filter => filter.filterName === filterName);
    await this.batch(this.ensureColorRequest(source, existing), '预备 VJ 画面调节');
  }

  private ensureColorRequest(sourceName: string, existing: { filterKind?: unknown } | undefined): Batch {
    if (existing && existing.filterKind !== OBS_PICTURE_FILTER_KIND) throw new Error('OBS 中有同名的 VJ 滤镜，请检查该来源');
    return existing ? [] : [{ requestType: 'CreateSourceFilter', requestData: { sourceName, filterName, filterKind: OBS_PICTURE_FILTER_KIND } }];
  }

  private filterRequest(sourceName: string, filterSettings: Record<string, number>): Batch[number] {
    return { requestType: 'SetSourceFilterSettings', requestData: { sourceName, filterName, filterSettings, overlay: true } };
  }

  private transform(scene: Scene, sceneItemId: number, sceneItemTransform: Record<string, number | string>): Batch[number] {
    return { requestType: 'SetSceneItemTransform', requestData: { sceneUuid: scene.uuid, sceneItemId, sceneItemTransform } };
  }

  private restartVideo(slot: Slot): Batch[number] {
    return { requestType: 'TriggerMediaInputAction', requestData: { inputName: slot.name, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' } };
  }

  private visibility(scene: Scene, sceneItemId: number, sceneItemEnabled: boolean): Batch[number] {
    return { requestType: 'SetSceneItemEnabled', requestData: { sceneUuid: scene.uuid, sceneItemId, sceneItemEnabled } };
  }

  private stopVideo(slot: Slot): Batch[number] {
    return { requestType: 'TriggerMediaInputAction', requestData: { inputName: slot.name, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } };
  }

  private async switchDeck(requests: Batch, label: string, current: () => boolean = () => true): Promise<void> {
    const generation = this.generation;
    try { await this.batch(requests, label); }
    catch (error) {
      if (generation !== this.generation) throw error;
      if (!current()) {
        this.invalidate();
        throw error;
      }
      // OBS batches stop at the first error; individual visibility changes may already be live.
      const wanted = new Map<string, Map<number, boolean>>();
      for (const entry of requests) {
        if (entry.requestType !== 'SetSceneItemEnabled') continue;
        const data = entry.requestData;
        if (!data?.sceneUuid || typeof data.sceneItemId !== 'number' || typeof data.sceneItemEnabled !== 'boolean') continue;
        const items = wanted.get(data.sceneUuid) ?? new Map<number, boolean>();
        items.set(data.sceneItemId, data.sceneItemEnabled);
        wanted.set(data.sceneUuid, items);
      }
      let checked = 0;
      let matched = 0;
      let receipt: string;
      try {
        for (const [sceneUuid, expected] of wanted) {
          const { sceneItems } = await this.deps.request(() => this.client.call('GetSceneItemList', { sceneUuid }), '核对大屏切换结果');
          for (const [id, enabled] of expected) {
            const actual = sceneItems.find(item => item.sceneItemId === id);
            if (typeof actual?.sceneItemEnabled === 'boolean') { checked++; if (actual.sceneItemEnabled === enabled) matched++; }
          }
        }
        receipt = checked ? '已核对 ' + checked + ' 个来源，其中 ' + matched + ' 个与目标一致' : '未读到来源状态';
      } catch (readError) { receipt = '读回失败：' + (readError instanceof Error ? readError.message : String(readError)); }
      this.invalidate();
      const failure = new Error('大屏画面无法确认。' + receipt + '。' + (error instanceof Error ? error.message : String(error)), { cause: error });
      this.reportCueFault(failure.message);
      throw failure;
    }
  }

  private async batch(requests: Batch, label: string): Promise<void> {
    if (requests.length === 0) return;
    const results = await this.deps.request(() => this.client.callBatch(requests, { executionType: 1, haltOnFailure: true }), label);
    const failure = results.map(result => result.requestStatus).find(status => !status.result);
    if (failure && !failure.result) throw new Error(`${label}失败。OBS 返回：${failure.comment}`);
    if (results.length !== requests.length) throw new Error(`${label}失败。OBS 没有完成全部操作`);
  }
}
