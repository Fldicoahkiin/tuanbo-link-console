import { isCardFrame, layoutFilterKind, planLayout, type LayoutState, type PictureLayout } from './obs-picture-layout';
import type { ObsOperationRunner } from './obs-request-scheduler';
import type { OBSWebSocket } from 'obs-websocket-js';
import { EXACT_OBS_VIDEO } from './obs-media-collection';
import type { LinkAction, LinkMediaAsset } from '@tb/schema';
import { CAMERA_LOOK_PREFIX, MANAGED_OBS_SCENE_NAME, materialSceneNames, obsOutputSceneName, OBS_PICTURE_FILTER_KIND, obsMaterialPresentation, PICTURE_DRIFT_TOLERANCE_MS, type ManagedMediaEvent, type ObsMaterialFilterSettings, type RunningPictureSeek } from '@tb/core/link';
import { z } from 'zod';
import { includesObsMediaPath, reopenedObsMediaPath, sameObsMediaPath, verifyRelocatedObsMediaPath } from './obs-media-paths';
import { MemoryMaterialOwnLooks, ownLookOf, type MaterialOwnLooks } from './obs-material-own-looks';

type CameraLook = NonNullable<Extract<LinkAction, { kind: 'obs.setProgramScene' }>['cameraLook']>;
type Request = <T>(operation: () => Promise<T>, label: string) => Promise<T>;
type MediaState = { mediaState: string; mediaDuration: number; mediaCursor: number };
// OBS can send null despite the WebSocket declaration. The owned decoder
// reports -1 until it submits a frame. Neither identifies the file's start.
function hasMediaPosition(cursor: unknown): cursor is number {
  return typeof cursor === 'number' && Number.isFinite(cursor) && cursor >= 0;
}
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const jsonValue: z.ZodType<JsonValue> = z.lazy(() => z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue)]));
const filtersSchema = z.array(z.object({ filterName: z.string().min(1), filterKind: z.string().min(1),
  filterIndex: z.number().int().nonnegative(), filterEnabled: z.boolean(), filterSettings: z.record(z.string(), jsonValue) }));
const compositionItemsSchema = z.array(z.object({ sourceName: z.string().min(1), sceneItemId: z.number().int(),
  sourceUuid: z.string().optional(), sceneItemIndex: z.number().int().nonnegative(), sceneItemEnabled: z.boolean() }));
type OutputItem = z.infer<typeof compositionItemsSchema>[number] & { observed: number; row: number };
/** A null entry is ambiguous: OBS allows multiple scene items for one source. */
type MaterialItem = Pick<OutputItem, 'sourceName' | 'sceneItemId' | 'sourceUuid'>;
type CreatingMaterial = { observed?: MaterialItem; conflict?: boolean };
type MaterialIndex = { byName: Map<string, MaterialItem | null>; ids: Set<number> };
type OutputLayout = { byId: Map<number, OutputItem>; enabled: Set<OutputItem>; order: OutputItem[] };

function setVisibility(layout: OutputLayout, item: OutputItem, enabled: boolean): void {
  item.sceneItemEnabled = enabled;
  if (enabled) layout.enabled.add(item);
  else layout.enabled.delete(item);
}

/** OBS moves the corresponding UI rows on every reorder. Leave the longest
 * already-ordered subsequence of visible layers in place. Only insert its
 * neighbours, preserving the relative order of all other sources. */
function compositionOrderRequests(sceneName: string, layers: OutputItem[]): Requests {
  if (layers.every((item, index) => !index || item.sceneItemIndex < layers[index - 1]!.sceneItemIndex)) return [];
  const positions = layers.map(item => item.sceneItemIndex);
  const tails: number[] = [], previous: number[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    let low = 0, high = tails.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (positions[tails[mid]!]! < positions[i]!) low = mid + 1;
      else high = mid;
    }
    previous[i] = tails[low - 1] ?? -1;
    tails[low] = i;
  }
  const top = tails[tails.length - 1]!;
  const fixed = new Set<number>();
  for (let i = top; i >= 0; i = previous[i]!) fixed.add(i);
  const requests: Requests = [];
  for (let i = 0; i < layers.length; i++) {
    if (fixed.has(i)) continue;
    // Layers above the first fixed one go just above it, in top-down
    // order. After that each goes just below the previous layer. Account
    // for the old slot being removed before the insertion.
    const from = positions[i]!, neighbour = positions[i < top ? top : i - 1]!;
    const to = neighbour + Number(i < top) - Number(from < neighbour);
    if (from === to) continue;
    requests.push({ requestType: 'SetSceneItemIndex', requestData: { sceneName, sceneItemId: layers[i]!.sceneItemId, sceneItemIndex: to } });
    for (let j = 0; j < positions.length; j++) {
      const current = positions[j]!;
      if (current > from && current <= to) positions[j] = current - 1;
      if (current < from && current >= to) positions[j] = current + 1;
    }
    positions[i] = to;
  }
  return requests;
}

/** Mirror a confirmed move until the next full OBS ordering event. */
function moveInOrder(order: OutputItem[], item: OutputItem, target: number): void {
  const from = item.sceneItemIndex;
  if (from === target) return;
  const step = from < target ? 1 : -1;
  for (let i = from; i !== target; i += step) {
    const shifted = order[i + step]!;
    order[i] = shifted;
    shifted.sceneItemIndex = i;
  }
  order[target] = item;
  item.sceneItemIndex = target;
}
const IMAGE_RELEASE_BATCH_SIZE = 32;
/** OBS accepts a bounded request batch. Removing old inputs in one request per
 * source made the next playback wait behind hundreds of round trips. Keep the
 * cleanup batch below the same safe limit used for image release. */
const MATERIAL_CLEANUP_BATCH_SIZE = 64;
type Requests = Parameters<OBSWebSocket['callBatch']>[0];
/** The session book's word for a decoder holding the material's own look (as kept on this machine). */
const OWN_LOOK = 'own';
const STANDBY_SUFFIX = '·预备';
const MATERIAL_SCENE_PREFIX = '团播联动台·素材·';
/** The material decoder a standby copy belongs to: both show the same material, with the same own look in OBS. */
const primaryDecoder = (name: string): string => name.endsWith(STANDBY_SUFFIX) ? name.slice(0, -STANDBY_SUFFIX.length) : name;
/** What a clip asks of its decoder's look: the requests (none when it already has it), the look afterwards (OWN_LOOK
 * or the project's look as JSON), the decoder's live-edit count it was worked out at, and why it could not be worked
 * out (the clip is then shown as OBS has it, and told). */
type Look = { requests: Requests; after: string | null; edits: number; problem?: string } & FilterLook;
/** What a decoder's own input has under the console's picture filter name, as read from OBS (0.5.9 E17): nothing; our
 * filter, on or off, with the opacity it has (none in its settings: OBS's default, fully opaque); a filter of that
 * name the console did not make (another kind), which is never changed; or `doubt`: a write of ours failed or got no
 * answer, so what it is now is not known. No entry: not read on this connection yet. */
type FilterState = ({ kind: 'absent'; nextIndex?: number } | { kind: 'ours'; index: number; enabled: boolean; settings: ObsMaterialFilterSettings } | { kind: 'foreign' } | { kind: 'doubt' }) & { layout?: LayoutState };
/** Why a clip's opacity is not as the project has it: OBS did not take our write, the filter could not be read, or a
 * filter of our name is not ours. */
export type FilterProblem = { kind: 'set' | 'read' | 'split' | 'texture' | 'detail' | 'trail' | 'shutter' | 'particles' | 'dance'; reason: string } | { kind: 'foreign' };
/** The opacity part of a look (0.5.9 E17): the requests for the decoder's picture filter, sent on their own ahead of the
 * scene item's look, and what the filter is once they ran; why the opacity cannot be set as the clip wants; and
 * whether the filter is only read after the clip is shown (a late clip with no opacity on a decoder not read yet). */
type FilterLook = { filter: Requests; filterAfter: FilterState | null; filterProblem: FilterProblem | null; filterLater: boolean };
const NO_FILTER: FilterLook = { filter: [], filterAfter: null, filterProblem: null, filterLater: false };
const KEEP_LOOK: Look = { requests: [], after: null, edits: 0, ...NO_FILTER };
/** The console's one filter on a material decoder's own input, carrying the clip's opacity (0.5.9 E17). Never on a
 * material scene, never on a source of the user's; the operator's filters on the decoder are copied to its standby
 * without it. */
export const PICTURE_FILTER_NAME = '联动台·画面调节';
/** OBS's opacity of a `color_filter_v2` with no opacity in its settings. */
const FILTER_DEFAULTS = { opacity: 1, brightness: 0, contrast: 0, saturation: 0, gamma: 0, hue_shift: 0, color_multiply: 0xffffff };
const filterKeys = Object.keys(FILTER_DEFAULTS) as (keyof ObsMaterialFilterSettings)[];
/** Overlay only the changed keys, including neutral values when the next cut removes the color correction. */
function filterDelta(before: ObsMaterialFilterSettings, next: ObsMaterialFilterSettings) {
  const update: Record<string, number> = {};
  for (const key of filterKeys) {
    const wanted = next[key] ?? FILTER_DEFAULTS[key];
    if (wanted !== (before[key] ?? FILTER_DEFAULTS[key])) update[key] = wanted;
  }
  return Object.keys(update).length ? update : null;
}
/** Where a clip's look is worked out: off air while the decoder is primed, or on the way to showing it (a start or a
 * seek), where reading the filter must not hold up a clip that has no opacity. */
type LookPoint = 'prime' | 'late';
/** What a filter list says about the picture filter. */
function layoutProblem(layout: PictureLayout) {
  if (layout.choreography?.length) return 'dance';
  if (layout.particles) return 'particles';
  if (layout.detail?.shutter) return 'shutter';
  if (layout.detail) return layout.detail.trails ? 'trail' : 'detail';
  return layout.texture ? 'texture' : 'split';
}
function filterStateOf(filters: z.infer<typeof filtersSchema>): FilterState {
  const layout = filters.filter(f => layoutFilterKind(f.filterName));
  const ours = filters.find(filter => filter.filterName === PICTURE_FILTER_NAME);
  if (!ours) return { kind: 'absent', nextIndex: filters.length, layout };
  if (ours.filterKind !== OBS_PICTURE_FILTER_KIND) return { kind: 'foreign', layout };
  const settings = { ...FILTER_DEFAULTS };
  for (const key of filterKeys) {
    const value = ours.filterSettings[key];
    if (typeof value === 'number') settings[key] = value;
  }
  return { kind: 'ours', index: ours.filterIndex, enabled: ours.filterEnabled, settings, layout };
}
/** The crop a material's scene item has in OBS, from its kept own look: a clip with no crop of its own keeps it. */
const CROP_FIELDS = ['cropTop', 'cropRight', 'cropBottom', 'cropLeft'] as const;

/** Only the dedicated input in an application-owned material scene is controlled. */
/** A paused seek lands this far ahead of the music, covering seek and decode time. */
const MEDIA_START_LEAD_MS = 200;
/** Above the measured 66–100 ms steady cursor offset, so a clip in step is never repositioned. The read-back
 * (`picture-follow.ts`) finds a clip out of step by the same number. */
const MEDIA_DRIFT_TOLERANCE_MS = PICTURE_DRIFT_TOLERANCE_MS;
/** A moved clip counts as in place within this (the start of a clip uses the same, `execute`). */
const MOVED_IN_STEP_MS = 30;

/** A batch OBS stopped part way (or never ran): `executed` requests before the
 * failure took effect, in order. */
class MediaBatchError extends Error {
  constructor(message: string, readonly executed: number) { super(message); }
}

/** A start OBS carried out whole whose check afterwards failed: the clip is on air
 * (shown, its sound, its scene) and counts as started. Thrown as before; the type only
 * tells the output layer that the clip is on the picture. */
export class MediaOnAirError extends Error {
  readonly onAir = true;
}
/** Found out of step with the music after the start: the drift check puts it back in
 * step once it is off by more than its tolerance. */
export class MediaOutOfStepError extends MediaOnAirError {}

/** Why a picture step failed, to follow "原因：" in a red text and to end before
 * the next sentence there. */
export function failureReason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/[。.；;\s]+$/u, '');
}

/** The red text of a clip shown without the look the project gives it, because the look could not be worked out. */
export function lookFailure(event: Pick<ManagedMediaEvent, 'assetName'>, reason: string): string {
  return `素材“${event.assetName}”照常在播，但没有按工程里的位置和大小摆，用的是 OBS 里现在的样子。原因：${reason.replace(/[。.；;\s]+$/u, '')}。下一段用到这个素材时会再按工程摆；一直这样，请重新连接 OBS，或把运行日志发给我们`;
}

/** The red text of a clip shown without the opacity the project gives it (0.5.9 E17). */
export function opacityFailure(event: Pick<ManagedMediaEvent, 'assetName'>, problem: FilterProblem): string {
  switch (problem.kind) {
    case 'dance': return '素材“' + event.assetName + '”的舞台效果没有生效。请检查 OBS 视频组件和特效层数。' + problem.reason;
    case 'particles': return '素材“' + event.assetName + '”照常在播，但粒子特效没有生效。请在设备设置中点击“安装或更新组件”，然后重开 OBS。' + problem.reason;
    case 'shutter': return '素材“' + event.assetName + '”照常在播，但慢门没有生效。请在设备设置中点击“安装或更新组件”，然后重开 OBS。' + problem.reason;
    case 'trail': return '素材“' + event.assetName + '”照常在播，但残影没有生效。请在设备设置里更新 OBS 视频组件并重开 OBS。' + problem.reason;
    case 'detail': return '素材“' + event.assetName + '”照常在播，但模糊或像素化没有生效。请检查 OBS 的缩放滤镜。' + problem.reason;
    case 'texture': return '素材“' + event.assetName + '”照常在播，但画面纹理设置失败。' + problem.reason + '。请检查 OBS 的图像蒙版滤镜和纹理文件';
    case 'split': return '素材“' + event.assetName + '”照常在播，但分屏设置失败。' + problem.reason + '。请检查 OBS 的素材滤镜后重新连接';
    case 'set': return `素材“${event.assetName}”照常在播，但不透明度没有按工程设好。原因：${problem.reason.replace(/[。.；;\s]+$/u, '')}。下一段用到这个素材时会再按工程设；一直这样，请重新连接 OBS，或把运行日志发给我们`;
    case 'read': return `素材“${event.assetName}”照常在播，但没能读到它在 OBS 里的滤镜，不透明度可能不对。原因：${problem.reason.replace(/[。.；;\s]+$/u, '')}。下一段用到这个素材时会再读一次；一直这样，请重新连接 OBS，或把运行日志发给我们`;
    case 'foreign': return `素材“${event.assetName}”照常在播，但不透明度没有设置：素材来源上已经有一个叫“${PICTURE_FILTER_NAME}”的滤镜，不是联动台建的。请在 OBS 里把它改名或删掉`;
  }
}

export class ObsMediaScenes {
  private readonly prepared = new Map<string, { path: string; playbackPath: string; sha256: string; playbackPaths: readonly string[]; sceneName: string; sceneItemId: number; kind: LinkMediaAsset['kind']; inputKind: string; stalledOpening?: boolean }>();
  private videoInputKind = 'ffmpeg_source';
  private particleFilterMissing = false;
  private danceMissing = false;
  private cardsMissing = false;
  private readonly visionChecked = new Map<string, number>();
  configureParticleFilter(available: boolean, dance = true, cards = false): void {
    this.cardsMissing = !cards;
    this.danceMissing = !dance;
    this.particleFilterMissing = !available;
  }
  configureInputKinds(kinds: readonly string[]): void {
    this.particleFilterMissing = false;
    this.danceMissing = false;
    this.cardsMissing = false;
    this.visionChecked.clear();
    this.videoInputKind = kinds.includes(EXACT_OBS_VIDEO) ? EXACT_OBS_VIDEO : 'ffmpeg_source';
  }
  private readonly active = new Set<string>();
  /** Creating an ffmpeg input or changing its file starts OBS's asynchronous decoder reset.
   * Only its first use may resume that reset. An existing input, including one left by
   * another song, can report PLAYING/PAUSED after STOP while its decoder is idle. */
  private readonly openingDecoders = new Map<string, number>();
  // STOP acknowledges dispatch. The previous ffmpeg reset may still replace a later PAUSE or RESTART.
  private readonly stoppingDecoders = new Map<string, number>();
  /** Clip each running decoder was last started for, and whether that clip's own
   * sound plays. A start of the same clip continues it; a scene switch back to the
   * decoder's scene gives it that sound again. */
  private readonly startedClips = new Map<string, { clipId: string; audible: boolean; editor?: boolean; startup?: { cursor: number; until: number } }>();
  // Filters on an OBS scene affect every use of that scene. Isolate them on a nested scene we own.
  private readonly cameraLooks = new Map<string, string>();
  /** The one nested item we created or verified. A null ID awaits OBS's creation event or reply. */
  private readonly cameraReferenceIds = new Map<string, number | null>();
  private readonly cameraItems = new Map<string, number>();
  private outputItems: OutputLayout | null = null;
  private materials: MaterialIndex | null = null;
  private readonly creating = new Map<string, CreatingMaterial>();
  private readingItems: Promise<OutputLayout> | null = null;
  private visibilityRevision = 0;
  private orderRevision = 0;
  private outputEpoch = 0;
  private collectionRevision = 0;
  private outputUuid: string | null = null;
  private restoredItemIds = false;
  private readonly savedMaterials = new Map<string, number>();
  private preparingCameras: Promise<void> = Promise.resolve();
  private preparingLooks: Promise<void> = Promise.resolve();
  private cameraRevision = 0;
  private layoutLayers: readonly string[] = [];
  private checkLocalProgram = false;
  private programRevision = 0;

  configureLocalProgramRead(enabled: boolean): void { this.checkLocalProgram = enabled; }
  programChanged(): void { this.programRevision++; }

  /** Selecting the same output synchronously blocks on the OBS UI thread even
   * though only the layers changed. Ask OBS at this cut, never trust the last
   * command or the preview scene. Explicit switches and seeks always select. */
  private async outputSwitch(verify: boolean): Promise<Requests> {
    const uuid = this.outputUuid;
    if (verify && this.checkLocalProgram && uuid) {
      const revision = this.programRevision;
      const actual = await this.request(() => this.client.call('GetCurrentProgramScene'), '核对 OBS 正式画面');
      if (revision === this.programRevision && this.outputUuid === uuid && actual.currentProgramSceneUuid === uuid
        && actual.currentProgramSceneName === MANAGED_OBS_SCENE_NAME) return [];
    }
    return [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }];
  }

  invalidateLayout(): void {
    this.outputEpoch++; this.outputItems = null; this.readingItems = null; this.materials = null;
  }

  /** Creating our own disabled inputs changes the stacking order. Keep only
   * verified identities for the other files in the preparation batch. Never
   * use these partial results for a live cut. Events and replies may cross. */
  observeCreated(sceneUuid: string, sourceName: string, id: number, uuid: string): void {
    const pending = this.creating.get(sourceName);
    if (pending && this.outputUuid && sceneUuid === this.outputUuid) {
      const previous = pending.observed;
      if (previous && (previous.sceneItemId !== id || previous.sourceUuid !== uuid)) pending.conflict = true;
      pending.observed = { sourceName, sceneItemId: id, sourceUuid: uuid };
    }
    const index = this.materials;
    if (!index || !this.outputUuid || sceneUuid !== this.outputUuid || !Number.isSafeInteger(id)
      || typeof uuid !== 'string' || !uuid) { this.invalidateLayout(); return; }
    const known = index.byName.get(sourceName);
    if (known?.sceneItemId === id && known.sourceUuid === uuid) return;
    if (!pending || this.readingItems || known !== undefined || index.ids.has(id)) {
      if (pending && (known !== undefined || index.ids.has(id))) pending.conflict = true;
      this.invalidateLayout(); return;
    }
    this.outputItems = null;
    index.byName.set(sourceName, { sourceName, sceneItemId: id, sourceUuid: uuid });
    index.ids.add(id);
  }

  private async createHiddenInput(sourceName: string, inputKind: string, inputSettings: Record<string, JsonValue>, label: string) {
    const token: CreatingMaterial = {};
    this.creating.set(sourceName, token);
    try {
      const created = await this.request(() => this.client.call('CreateInput', {
        sceneName: MANAGED_OBS_SCENE_NAME, inputName: sourceName, inputKind, inputSettings, sceneItemEnabled: false
      }), label);
      if (this.creating.get(sourceName) !== token) throw new Error('OBS 场景集合已更换，旧素材准备已作废');
      const observed = token.observed ?? this.materials?.byName.get(sourceName);
      if (token.conflict || observed === null || (observed && (observed.sceneItemId !== created.sceneItemId ||
        (created.inputUuid && observed.sourceUuid !== created.inputUuid))) ||
        (!observed && this.materials?.ids.has(created.sceneItemId))) {
        throw new Error('OBS 新建素材与读回的来源不一致，请重新核对输出场景');
      }
      this.observeCreated(this.outputUuid ?? '', sourceName, created.sceneItemId, created.inputUuid);
      return created;
    } catch (error) {
      if (this.creating.get(sourceName) === token) this.invalidateLayout();
      throw error;
    } finally {
      if (this.creating.get(sourceName) === token) this.creating.delete(sourceName);
    }
  }

  private async materialItem(sourceName: string): Promise<MaterialItem | undefined> {
    if (!this.materials) await this.readOutputItems();
    if (!this.materials) throw new Error('OBS 输出来源已变化，请重新核对素材');
    const match = this.materials.byName.get(sourceName);
    if (match === null) throw new Error('输出里有多个同名素材，请在 OBS 核对：' + sourceName);
    return match;
  }

  /** An OBS event observed during a batch takes precedence over that batch's
   * older request. Unknown entries and membership changes require a full read. */
  observeVisibility(id: number, enabled: boolean): void {
    const layout = this.outputItems, item = layout?.byId.get(id);
    if (!layout && !this.readingItems && this.materials?.ids.has(id)) return;
    if (!layout || !item || typeof enabled !== 'boolean') { this.invalidateLayout(); return; }
    item.observed = ++this.visibilityRevision;
    setVisibility(layout, item, enabled);
  }

  /** Reordering is reported as a complete permutation of item IDs. Never
   * guess the order from the event's array order or accept a partial update. */
  observeOrder(rows: unknown): void {
    const layout = this.outputItems;
    if (!layout || !Array.isArray(rows) || rows.length !== layout.byId.size) { this.invalidateLayout(); return; }
    const order = new Array<OutputItem>(rows.length);
    const seen = new Set<OutputItem>();
    const entries: readonly unknown[] = rows;
    for (const row of entries) {
      if (!row || typeof row !== 'object' || !('sceneItemId' in row) || !('sceneItemIndex' in row)) { this.invalidateLayout(); return; }
      const id = row.sceneItemId, index = row.sceneItemIndex;
      const item = typeof id === 'number' ? layout.byId.get(id) : undefined;
      if (!item || seen.has(item) || typeof index !== 'number' || !Number.isInteger(index)
        || index < 0 || index >= rows.length || order[index]) { this.invalidateLayout(); return; }
      order[index] = item;
      seen.add(item);
    }
    layout.order = order;
    order.forEach((item, index) => { item.sceneItemIndex = index; });
    this.orderRevision++;
  }

  private async readOutputItems(): Promise<OutputLayout> {
    if (this.outputItems) return this.outputItems;
    if (this.readingItems) return this.readingItems;
    const reading = this.loadOutputItems(this.outputEpoch).finally(() => {
      if (this.readingItems === reading) this.readingItems = null;
    });
    this.readingItems = reading;
    return reading;
  }

  private async loadOutputItems(epoch: number): Promise<OutputLayout> {
    const current = this.collectionGuard();
    const response = await this.request(() => this.client.call('GetSceneItemList', { sceneName: MANAGED_OBS_SCENE_NAME }), '读取输出图层');
    if (!current()) throw new Error('OBS 场景集合已更换，旧图层清单已作废');
    const parsed = compositionItemsSchema.safeParse(response.sceneItems);
    if (!parsed.success) throw new Error('OBS 输出场景项身份无效，请检查来源列表', { cause: parsed.error });
    const items = parsed.data;
    const byName: MaterialIndex['byName'] = new Map();
    const layout: OutputLayout = { byId: new Map(), enabled: new Set(), order: new Array<OutputItem>(items.length) };
    for (const [row, entry] of items.entries()) {
      if (layout.byId.has(entry.sceneItemId) || entry.sceneItemIndex >= items.length || layout.order[entry.sceneItemIndex]) {
        throw new Error('OBS 输出场景项编号或顺序有误，请检查来源列表');
      }
      const item = { ...entry, row, observed: 0 };
      layout.order[item.sceneItemIndex] = item;
      layout.byId.set(item.sceneItemId, item);
      byName.set(item.sourceName, byName.has(item.sourceName) ? null : item);
      if (item.sceneItemEnabled) layout.enabled.add(item);
    }
    if (!this.restoredItemIds && this.outputUuid) {
      for (const item of response.sceneItems) {
        const material = typeof item.sourceName === 'string' && item.sourceName.startsWith(MATERIAL_SCENE_PREFIX) && item.sceneItemEnabled === true;
        if ((!material && (item.sourceType !== 'OBS_SOURCE_TYPE_SCENE' || item.isGroup)) || typeof item.sourceUuid !== 'string'
          || typeof item.sourceName !== 'string' || typeof item.sceneItemId !== 'number') continue;
        const key = this.ownershipKey(item.sourceUuid, material ? 'media' : 'camera');
        const saved = await this.request(() => this.client.call('GetPersistentData', key), '核对上次放入输出的来源');
        if (!current()) throw new Error('OBS 场景集合已更换，旧图层清单已作废');
        if (epoch !== this.outputEpoch) break;
        if (saved.slotValue === item.sceneItemId) (material ? this.savedMaterials : this.cameraItems).set(item.sourceName, item.sceneItemId);
      }
      if (epoch === this.outputEpoch) this.restoredItemIds = true;
    }
    if (epoch !== this.outputEpoch) throw new Error('读取期间 OBS 输出来源已变化，请重新核对素材');
    this.materials = { byName, ids: new Set(layout.byId.keys()) };
    this.outputItems = layout;
    return layout;
  }
  private async rememberMaterial(name: string, id: number, uuid?: string): Promise<void> {
    if (this.savedMaterials.get(name) === id) return;
    if (!uuid) {
      const item = (await this.readOutputItems()).byId.get(id);
      if (item?.sourceName !== name || !item.sourceUuid) return;
      uuid = item.sourceUuid;
    }
    if (!this.outputUuid) return;
    await this.request(() => this.client.call('SetPersistentData', { ...this.ownershipKey(uuid, 'media'), slotValue: id }), '记住联动台放入的素材');
    this.savedMaterials.set(name, id);
  }
  private readonly primed = new Map<string, 'preparing' | 'ready'>();
  private readonly editorSeeks = new Map<string, symbol>();
  private readonly positioning = new Map<string, Promise<unknown>>();

  /** A program preparation and an editor seek share the same physical decoder, including its readback. */
  private positionDecoder<T>(inputName: string, operation: () => Promise<T>): Promise<T> {
    return this.run(() => {
      const previous = this.positioning.get(inputName);
      const next = previous ? previous.then(operation, operation) : operation();
      this.positioning.set(inputName, next);
      return next.finally(() => {
        if (this.positioning.get(inputName) === next) this.positioning.delete(inputName);
      });
    });
  }
  /** What this session knows a decoder's scene item shows (0.5.9 E16): OWN_LOOK (the material's own look, as kept on
   * this machine) or a project look as JSON. No entry: not known (never written this session, a write of ours out or
   * not confirmed, or moved on the live canvas). The material's own look itself is kept on the machine (`ownLooks`),
   * so what a clip shows never depends on what this session did before. */
  private readonly looks = new Map<string, string>();
  /** Live-canvas transform writes per decoder this session: a look worked out before one is not booked after it. */
  private readonly liveEdits = new Map<string, number>();
  /** Material scene items the live canvas wrote to: `scene\nitem id` → source name. */
  private readonly liveItems = new Map<string, string>();
  /** Materials whose kept own look this run cannot trust, with the store's reason: a record could not be dropped when
   * the scene was created anew, or could not be read for a copy. No look of ours goes to their decoders this run; each
   * start says why. Forgotten on `clear()`: the store then answers again (and fails again, the same way). */
  private readonly untrusted = new Map<string, string>();
  /** A decoder's picture filter as read from OBS on this connection, and kept up to date by our writes (0.5.9 E17).
   * Read once, where the decoder is prepared; read again only after a write of ours failed (`doubt`) or a read failed. */
  private readonly filterStates = new Map<string, FilterState>();
  /** Why the picture filter could not be set while the decoder was primed off air: told by the clip's start or seek,
   * which then does not send it again. */
  private readonly filterProblems = new Map<string, FilterProblem>();
  private canvas: { width: number; height: number } | null = null;
  constructor(private readonly client: OBSWebSocket, private readonly request: Request, private readonly run: ObsOperationRunner,
    private readonly ownLooks: MaterialOwnLooks = new MemoryMaterialOwnLooks(), private readonly legacyVideo?: () => void,
    private readonly textureDirectory?: string, private readonly maintenance: ObsOperationRunner = operation => operation()) {}
  /** OBS disconnected or reconnected: this session's book goes; the material's own looks kept on the machine stay. */
  clear(): void {
    this.cancelMaterialCleanup(); this.materialUsers.clear();
    this.collectionRevision++; this.programChanged();
    this.invalidateScenes();
    this.creatingOutput = null; this.preparingCameras = Promise.resolve(); this.preparingLooks = Promise.resolve();
    this.creating.clear(); this.preparingMaterials.clear(); this.prepared.clear(); this.active.clear(); this.startedClips.clear();
    this.cameraItems.clear(); this.cameraLooks.clear(); this.cameraReferenceIds.clear(); this.savedMaterials.clear(); this.outputUuid = null; this.restoredItemIds = false;
    this.invalidateLayout(); this.layoutLayers = []; this.primed.clear(); this.looks.clear(); this.liveItems.clear();
    this.editorSeeks.clear(); this.liveEdits.clear(); this.openingDecoders.clear(); this.stoppingDecoders.clear(); this.untrusted.clear(); this.filterStates.clear(); this.filterProblems.clear(); this.canvas = null;
  }

  collectionGuard(): () => boolean {
    const revision = this.collectionRevision;
    return () => this.collectionRevision === revision;
  }

  /** Before the live canvas writes a transform to a scene item (0.5.9 E16): when it is one of our material decoders, its
   * own look is kept on this machine first (if none is kept yet), and this session no longer knows what it shows. Found
   * by our material scene and source names, so a material this session never prepared counts too. Runs inside the live
   * canvas's own request turn; a failure refuses the write. */
  async beforeLiveTransform(sceneName: string, sceneItemId: number): Promise<void> {
    if (sceneName !== MANAGED_OBS_SCENE_NAME) return;
    const key = `${sceneName}\n${sceneItemId}`;
    let sourceName = this.liveItems.get(key);
    if (sourceName === undefined) {
      const items = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), '读取素材场景');
      const found = items.sceneItems.find(entry => entry.sceneItemId === sceneItemId);
      sourceName = typeof found?.sourceName === 'string' ? found.sourceName : '';
    }
    if (!sourceName.startsWith(MATERIAL_SCENE_PREFIX) || !primaryDecoder(sourceName).endsWith('·来源')) return;
    this.liveEdits.set(sourceName, (this.liveEdits.get(sourceName) ?? 0) + 1);
    this.looks.delete(sourceName);
    if (!this.liveItems.has(key) && !await this.ownLooks.read(primaryDecoder(sourceName))) {
      const own = await this.request(() => this.client.call('GetSceneItemTransform', { sceneName, sceneItemId }), '读取素材在 OBS 里原来的样子');
      await this.ownLooks.keep(primaryDecoder(sourceName), ownLookOf(own.sceneItemTransform));
    }
    this.liveItems.set(key, sourceName);
  }

  /** A second decoder inside the same owned scene. The logical scene remains
   * stable for composition, while only the visible input changes at a boundary. */
  async prepareStandby(primaryName: string): Promise<string> {
    const sourceName = `${primaryName}·预备`;
    return this.positionDecoder(sourceName, async () => {
      const primary = this.prepared.get(primaryName);
      if (!primary || primary.kind === 'image') throw new Error('预备解码目标不是已准备的音视频');
      if (this.active.has(sourceName)) throw new Error('正在播放的素材不能重新准备');
      const settings = await this.request(() => this.client.call('GetInputSettings', { inputName: primaryName }), '读取预备素材配置');
      if (settings.inputKind !== primary.inputKind || typeof settings.inputSettings.local_file !== 'string'
        || !includesObsMediaPath(primary.playbackPaths, settings.inputSettings.local_file)) throw new Error('准备的素材设置和原来源对不上');
      const playbackPath = settings.inputSettings.local_file, hardwareDecode = settings.inputSettings.hw_decode;
      if (typeof hardwareDecode !== 'boolean') throw new Error('预备素材解码配置无效');
      const found = await this.materialItem(sourceName);
      let sourceUuid = found?.sourceUuid;
      let sceneItemId: number;
      let inputKind = primary.inputKind;
      if (found) {
        if (typeof found.sceneItemId !== 'number') throw new Error('预备素材场景项身份无效');
        const existing = await this.request(() => this.client.call('GetInputSettings', { inputName: sourceName }), '检查预备素材设置');
        if (primary.kind === 'video' && existing.inputKind === 'ffmpeg_source') inputKind = 'ffmpeg_source';
        const existingPath = existing.inputSettings.local_file;
        if (existing.inputKind !== inputKind || typeof existingPath !== 'string'
          || !includesObsMediaPath(primary.playbackPaths, existingPath) && !await verifyRelocatedObsMediaPath(existingPath, primary.path, primary.sha256, primary.playbackPaths)) throw new Error('准备用的素材名称已被其他来源占用');
        if (!sameObsMediaPath(existingPath, playbackPath) || existing.inputSettings.hw_decode !== hardwareDecode
          || existing.inputSettings.restart_on_activate !== false || existing.inputSettings.close_when_inactive !== false
          || existing.inputSettings.looping !== false) {
          await this.request(() => this.client.call('SetInputSettings', { inputName: sourceName,
            inputSettings: { local_file: playbackPath, hw_decode: hardwareDecode,
              restart_on_activate: false, close_when_inactive: false, looping: false }, overlay: true }), '更新自有预备素材缓存');
          this.openingDecoders.set(sourceName, found.sceneItemId);
        }
        sceneItemId = found.sceneItemId;
      } else {
        const created = await this.createHiddenInput(sourceName, primary.inputKind,
          { ...settings.inputSettings, restart_on_activate: false, close_when_inactive: false, looping: false }, '创建隐藏预备解码器');
        sourceUuid = created.inputUuid;
        sceneItemId = created.sceneItemId;
        this.openingDecoders.set(sourceName, sceneItemId);
        // A new input has no filters at all (E17); the copy below reads it once more all the same.
        this.filterStates.set(sourceName, { kind: 'absent' }); this.filterProblems.delete(sourceName);
      }
      this.prepared.set(sourceName, { ...primary, sceneItemId, inputKind });
      await this.batch([
        { requestType: 'SetInputMute', requestData: { inputName: sourceName, inputMuted: true } },
        { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId, sceneItemEnabled: false } }
      ]);
      await this.copyPresentation(primaryName, sourceName);
      await this.rememberMaterial(sourceName, sceneItemId, sourceUuid);
      return sourceName;
    });
  }

  async copyPresentation(from: string, to: string): Promise<void> {
    return this.run(async () => {
      const source = this.prepared.get(from), target = this.prepared.get(to);
      if (!source || !target || source.path !== target.path || this.active.has(to)) throw new Error('预备画面必须来自同一素材的非活动解码器');
      // The copy gets the material's own look (E16): the one kept on this machine, or else the source decoder's
      // transform, which the console then never changed. The clip the copy is prepared for then sets its own look, if
      // it has one (`prime`).
      // A kept look that cannot be read leaves the copy as the source has it, and the material is not trusted this run.
      let own: Awaited<ReturnType<MaterialOwnLooks['read']>> = null;
      try { own = await this.ownLooks.read(primaryDecoder(from)); }
      catch (error) { this.distrust(primaryDecoder(from), error); this.distrust(primaryDecoder(to), error); }
      const transform = own ?? (await this.request(() => this.client.call('GetSceneItemTransform', { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: source.sceneItemId }), '读取预备画面变换')).sceneItemTransform;
      this.looks.delete(to);
      await this.request(() => this.client.call('SetSceneItemTransform', { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemTransform: transform }), '复制预备画面变换');
      this.looks.set(to, OWN_LOOK);
      // The operator's filters only: the console's picture filter on either decoder is its clip's (E17), set by `prime`.
      // The two lists say what each decoder's picture filter is, so neither is read again for it on this connection.
      const fromList = filtersSchema.parse((await this.request(() => this.client.call('GetSourceFilterList', { sourceName: from }), '读取预备画面滤镜')).filters);
      this.filterStates.set(from, filterStateOf(fromList));
      const toList = filtersSchema.parse((await this.request(() => this.client.call('GetSourceFilterList', { sourceName: to }), '检查预备画面滤镜')).filters);
      this.filterStates.set(to, filterStateOf(toList));
      const filters = fromList.filter(filter => filter.filterName !== PICTURE_FILTER_NAME && !layoutFilterKind(filter.filterName));
      const previous = toList.filter(filter => filter.filterName !== PICTURE_FILTER_NAME && !layoutFilterKind(filter.filterName));
      for (const filter of previous) if (!filters.some(item => item.filterName === filter.filterName && item.filterKind === filter.filterKind)) {
        await this.request(() => this.client.call('RemoveSourceFilter', { sourceName: to, filterName: filter.filterName }), '移除过期预备滤镜');
      }
      for (const [position, filter] of filters.entries()) {
        const filterName = filter.filterName;
        const existing = previous.some(item => item.filterName === filter.filterName && item.filterKind === filter.filterKind);
        if (!existing) await this.request(() => this.client.call('CreateSourceFilter', { sourceName: to, filterName,
          filterKind: String(filter.filterKind), filterSettings: filter.filterSettings }), '创建预备滤镜');
        else await this.request(() => this.client.call('SetSourceFilterSettings', { sourceName: to, filterName,
          filterSettings: filter.filterSettings, overlay: false }), '更新预备滤镜');
        await this.request(() => this.client.call('SetSourceFilterEnabled', { sourceName: to, filterName, filterEnabled: filter.filterEnabled === true }), '准备滤镜状态');
        // Its place among the operator's filters, as on the source decoder (the same index when ours is not there).
        await this.request(() => this.client.call('SetSourceFilterIndex', { sourceName: to, filterName, filterIndex: position }), '准备滤镜顺序');
      }
    });
  }

  private readonly legacyScenes = new Set<string>();
  private readonly preparingMaterials = new Map<string, Promise<void>>();
  private creatingOutput: Promise<void> | null = null;
  private sceneRevision = 0;
  private checkedScenes = -1;

  /** Input changes do not change the list of scenes. A scene event while
   * GetSceneList is pending must leave the next check outstanding. */
  invalidateScenes(): void {
    this.sceneRevision++;
  }

  /** Unrelated SceneCreated/ListChanged notifications must not invalidate the on-air camera. */
  invalidateCamera(name: string, itemId?: number): void {
    if (itemId !== undefined && this.cameraItems.get(name) !== itemId) return;
    this.cameraItems.delete(name);
    this.forgetCameraLook(name);
  }

  /** The inner reference changed. Keep the outer item ID so the next cut can hide it. */
  cameraReferenceChanged(name: string, created?: { sourceUuid: string; sceneItemId: number }): void {
    if (!name.startsWith(CAMERA_LOOK_PREFIX)) return;
    if (created && name === CAMERA_LOOK_PREFIX + created.sourceUuid) {
      // The event can come before or after our CreateSceneItem reply. An
      // additional copy of the same camera still has a different item ID.
      const expected = this.cameraReferenceIds.get(name);
      if (expected === null || expected === created.sceneItemId) {
        this.cameraReferenceIds.set(name, created.sceneItemId);
        return;
      }
    }
    this.forgetCameraLook(name);
  }

  private forgetCameraLook(name: string): void {
    this.cameraRevision++;
    this.cameraReferenceIds.delete(name);
    for (const [camera, wrapper] of this.cameraLooks) {
      if (name !== camera && name !== wrapper) continue;
      this.cameraLooks.delete(camera);
      this.cameraReferenceIds.delete(wrapper);
      this.looks.delete(wrapper);
      this.filterStates.delete(wrapper);
      this.filterProblems.delete(wrapper);
    }
  }

  /** Concurrent material preparations share the existence check and the one create. */
  ensureOutput(): Promise<void> {
    if (this.creatingOutput) return this.creatingOutput;
    if (this.outputUuid && this.checkedScenes === this.sceneRevision) return Promise.resolve();
    const revision = this.sceneRevision;
    const current = this.collectionGuard();
    const pending = this.request(() => this.client.call('GetSceneList'), '读取场景').then(async inventory => {
      if (!current()) throw new Error('OBS 场景集合已更换，旧场景清单已作废');
      this.legacyScenes.clear();
      for (const scene of inventory.scenes) if (typeof scene.sceneName === 'string' && scene.sceneName.startsWith(MATERIAL_SCENE_PREFIX)) this.legacyScenes.add(scene.sceneName);
      const output = inventory.scenes.find(scene => scene.sceneName === MANAGED_OBS_SCENE_NAME);
      const uuid = output?.sceneUuid ?? (!output ? (await this.request(() => this.client.call('CreateScene', { sceneName: MANAGED_OBS_SCENE_NAME }), '创建联动台输出')).sceneUuid : null);
      if (!current()) throw new Error('OBS 场景集合已更换，旧输出已作废');
      if (typeof uuid === 'string' && this.outputUuid !== uuid) {
        this.outputUuid = uuid; this.openingDecoders.clear(); this.stoppingDecoders.clear(); this.cameraItems.clear(); this.cameraLooks.clear(); this.cameraReferenceIds.clear(); this.savedMaterials.clear(); this.restoredItemIds = false; this.invalidateLayout();
      }
      if (typeof uuid === 'string') this.checkedScenes = revision;
    }).finally(() => { if (this.creatingOutput === pending) this.creatingOutput = null; });
    this.creatingOutput = pending;
    return pending;
  }

  prepare(projectId: string, asset: LinkMediaAsset, path: string, playbackPath = path, cachePaths: readonly string[] = [], names = materialSceneNames(projectId, asset), hardwareDecode = asset.kind === 'video'): Promise<void> {
    // Parallel tracks copy their initial look from the same base input. Finish
    // that input (including its filters) before another track inspects it.
    const baseNames = materialSceneNames(projectId, asset);
    const key = baseNames.sourceName;
    const previous = this.preparingMaterials.get(key);
    const pending = this.run(async () => {
      if (previous) await previous;
      if (names.sourceName !== key && !this.prepared.has(key)) {
        await this.prepareInput(projectId, asset, path, playbackPath, cachePaths, baseNames, hardwareDecode);
      }
      await this.prepareInput(projectId, asset, path, playbackPath, cachePaths, names, hardwareDecode);
    }).finally(() => {
      if (this.preparingMaterials.get(key) === pending) this.preparingMaterials.delete(key);
    });
    this.preparingMaterials.set(key, pending);
    return pending;
  }

  private prepareInput(projectId: string, asset: LinkMediaAsset, path: string, playbackPath: string,
    cachePaths: readonly string[], names: ReturnType<typeof materialSceneNames>, hardwareDecode: boolean): Promise<void> {
    return this.positionDecoder(names.sourceName, async () => {
      const { sceneName, sourceName } = names;
      const playbackPaths = [path, playbackPath, ...cachePaths];
      const base = materialSceneNames(projectId, asset);
      if (sceneName !== base.sceneName && !sceneName.startsWith(`${base.sceneName}·轨道·`) || sourceName !== `${sceneName}·来源`) throw new Error('素材场景身份无效');
      let inputKind = asset.kind === 'image' ? 'image_source' : asset.kind === 'video' ? this.videoInputKind : 'ffmpeg_source';
      await this.ensureOutput();
      const item = await this.materialItem(sourceName);
      let sourceUuid = item?.sourceUuid;
      const exists = item !== undefined;
      if (!exists && this.legacyScenes.has(sceneName)) throw new Error(`旧素材场景的名称已被占用：${sceneName}。请先打开整理后的场景集合副本`);
      let sceneItemId: number;
      if (exists) {
        if (!item || typeof item.sceneItemId !== 'number') throw new Error(`素材场景的名称被占用，或来源已被删除：${sceneName}`);
        const settings = await this.request(() => this.client.call('GetInputSettings', { inputName: sourceName }), 'GetInputSettings');
        // Existing operator collections stay live until their owned videos are upgraded in a separate saved copy.
        if (asset.kind === 'video' && settings.inputKind === 'ffmpeg_source') inputKind = 'ffmpeg_source';
        const existingPath = settings.inputSettings[asset.kind === 'image' ? 'file' : 'local_file'];
        if (settings.inputKind !== inputKind || typeof existingPath !== 'string'
          || !includesObsMediaPath(playbackPaths, existingPath) && !await verifyRelocatedObsMediaPath(existingPath, path, asset.sha256, cachePaths)) {
          throw new Error(`OBS 里的素材来源和工程文件对不上，没有覆盖：${sourceName}。OBS 里的文件：${typeof existingPath === 'string' ? existingPath : '没有设置有效文件'}；工程里的文件：${path}`);
        }
        if (asset.kind === 'video' && inputKind !== this.videoInputKind) this.legacyVideo?.();
        // Another pass can still own this input (including a held last frame). Its verified
        // settings and transform belong to that pass until the preload pool hands it over.
        const current = this.prepared.get(sourceName);
        if (this.active.has(sourceName) && current?.sceneItemId === item.sceneItemId) {
          // A new song has claimed the same live image while the previous one releases its batch.
          if (current.kind === 'image') this.prepared.set(sourceName, { ...current });
          return;
        }
        this.prepared.set(sourceName, { path, playbackPath, sha256: asset.sha256, playbackPaths, sceneName, sceneItemId: item.sceneItemId, kind: asset.kind, inputKind });
        if (!sameObsMediaPath(existingPath, playbackPath)) {
          await this.request(() => this.client.call('SetInputSettings', {
            inputName: sourceName, inputSettings: { [asset.kind === 'image' ? 'file' : 'local_file']: playbackPath }, overlay: true
          }), '切换素材定位文件');
          if (asset.kind !== 'image') this.openingDecoders.set(sourceName, item.sceneItemId);
        }
        if (asset.kind === 'image' && settings.inputSettings.unload !== false) await this.request(() => this.client.call('SetInputSettings', {
          inputName: sourceName, inputSettings: { unload: false }, overlay: true
        }), '准备图片解码');
        if (asset.kind !== 'image' && (settings.inputSettings.restart_on_activate !== false || settings.inputSettings.close_when_inactive !== false
          || settings.inputSettings.looping !== false || settings.inputSettings.hw_decode !== hardwareDecode)) {
          await this.request(() => this.client.call('SetInputSettings', {
            inputName: sourceName,
            inputSettings: { restart_on_activate: false, close_when_inactive: false, looping: false, hw_decode: hardwareDecode },
            overlay: true
          }), '关闭素材切场景时重播');
          if (settings.inputSettings.hw_decode !== hardwareDecode) this.openingDecoders.set(sourceName, item.sceneItemId);
        }
        sceneItemId = item.sceneItemId;
      } else {
        // Created anew: the creation look is the material's own look now, whatever was kept for it before (E16).
        // A record that cannot be dropped does not stop the creation: the material is not trusted this run instead.
        try { await this.ownLooks.drop(sourceName); } catch (error) { this.distrust(sourceName, error); }
        this.looks.delete(sourceName); this.looks.delete(`${sourceName}${STANDBY_SUFFIX}`);
        for (const name of [sourceName, `${sourceName}${STANDBY_SUFFIX}`]) { this.filterStates.delete(name); this.filterProblems.delete(name); }
        const created = await this.createHiddenInput(sourceName, inputKind, asset.kind === 'image' ? { file: playbackPath, unload: false }
            : { is_local_file: true, local_file: playbackPath, looping: false, restart_on_activate: false, close_when_inactive: false, hw_decode: hardwareDecode }, 'CreateInput');
        sourceUuid = created.inputUuid;
        sceneItemId = created.sceneItemId;
        if (asset.kind !== 'image') this.openingDecoders.set(sourceName, sceneItemId);
        // A new input has no filters at all (E17).
        this.filterStates.set(sourceName, { kind: 'absent' });
        this.prepared.set(sourceName, { path, playbackPath, sha256: asset.sha256, playbackPaths, sceneName, sceneItemId, kind: asset.kind, inputKind });
        if (asset.kind !== 'audio') {
          const canvas = await this.canvasSize();
          await this.request(() => this.client.call('SetSceneItemTransform', { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId, sceneItemTransform: {
            positionX: canvas.width / 2, positionY: canvas.height / 2, alignment: 0,
            boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: canvas.width, boundsHeight: canvas.height
          } }), 'SetSceneItemTransform');
        }
      }
      if (asset.kind !== 'image') {
        await this.request(() => this.client.call('SetInputMute', { inputName: sourceName, inputMuted: true }), '准备素材静音');
        const status = await this.stoppedBeforeReuse(sourceName) ??
          await this.request(() => this.client.call('GetMediaInputStatus', { inputName: sourceName }), '准备素材状态');
        if (status.mediaState === 'OBS_MEDIA_STATE_PLAYING') {
          await this.request(() => this.client.call('TriggerMediaInputAction', { inputName: sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' }), '准备素材暂停');
          await this.waitForState(sourceName, 'OBS_MEDIA_STATE_PAUSED', false, true);
        }
      }
      this.prepared.set(sourceName, { path, playbackPath, sha256: asset.sha256, playbackPaths, sceneName, sceneItemId, kind: asset.kind, inputKind });
      this.active.delete(sourceName);
      this.primed.delete(sourceName);
      if (!exists && sourceName !== base.sourceName && asset.kind !== 'audio') await this.copyPresentation(base.sourceName, sourceName);
      // The picture filter is read here, once per decoder per connection, off the show path (E17). A read that fails
      // does not stop the preparation: the state stays unread, and the clip's look reads it again and tells it when
      // it matters (`filterFor`).
      if (asset.kind !== 'audio' && !this.filterStates.has(sourceName)) await this.readFilter(sourceName);
      await this.rememberMaterial(sourceName, sceneItemId, sourceUuid);
    });
  }

  /** Decode the opening frame while muted and off-air. A primed input is still
   * checked on entry; neither a sent restart nor an old texture means ready. */
  async prime(event: ManagedMediaEvent, path: string, restart: (restartExisting: boolean) => Promise<void>): Promise<void> {
    return this.positionDecoder(event.sourceName, async () => {
      const target = this.prepared.get(event.sourceName);
      if (!target || target.path !== path || target.sceneName !== event.sceneName || event.phase !== 'start'
        || event.assetKind === 'image') throw new Error('仅可预热已准备的音视频素材');
      if (this.stoppingDecoders.has(event.sourceName)) await this.stoppedBeforeReuse(event.sourceName);
      this.primed.set(event.sourceName, 'preparing');
      await this.request(() => this.client.call('SetInputMute', { inputName: event.sourceName, inputMuted: true }), '预热素材静音');
      // The clip's look goes on while the decoder is off air, so its start shows it as it should be at once.
      if (!this.active.has(event.sourceName)) {
        this.filterProblems.delete(event.sourceName);
        const look = await this.lookFor(event.sourceName, event.transform, event.sourceSize, 'prime');
        await this.sendLook(event.sourceName, look);
        // An opacity that could not be set leaves the decoder prepared; the clip's start tells it (E17).
        const failed = await this.sendFilter(event.sourceName, look);
        if (failed !== null) this.filterProblems.set(event.sourceName, failed);
      }
      const opening = this.openingDecoders.get(event.sourceName) === target.sceneItemId;
      this.openingDecoders.delete(event.sourceName);
      await restart(!opening);
      await this.confirmSeek(event, target.sceneItemId);
      // A decoded CPU frame is not a prepared GPU texture. Render the paused
      // owned source once off-air so first activation does not upload four
      // full-size video textures on the playback boundary. This does not select
      // a program scene or remove the normal preview.
      if (event.assetKind === 'video') {
        const frame = await this.request(() => this.client.call('GetSourceScreenshot', {
          sourceName: event.sourceName, imageFormat: 'png', imageWidth: 32, imageHeight: 32
        }), '预备素材画面纹理');
        if (typeof frame.imageData !== 'string' || !frame.imageData.startsWith('data:image/png;base64,')) throw new Error('准备的素材没有返回可用画面');
      }
      this.primed.set(event.sourceName, 'ready');
    });
  }

  async releasePrimed(inputNames: readonly string[]): Promise<void> {
    return this.run(async () => {
      for (const inputName of new Set(inputNames)) {
        if (!this.primed.has(inputName)) continue;
        await this.positionDecoder(inputName, async () => {
          if (!this.primed.has(inputName) || this.isEditorPreview(inputName)) return;
          await this.batch([
            { requestType: 'TriggerMediaInputAction', requestData: { inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } },
            { requestType: 'SetInputMute', requestData: { inputName, inputMuted: true } }
          ]);
          this.primed.delete(inputName);
        });
      }
    });
  }

  async releaseImages(inputNames: readonly string[]): Promise<void> {
    return this.run(async () => {
      // A later song may acquire an image while an earlier batch is in flight.
      const images = [...new Set(inputNames)].flatMap(inputName => {
        const target = this.prepared.get(inputName);
        if (!target || this.isEditorPreview(inputName)) return [];
        if (target.kind !== 'image') throw new Error(`释放目标不是已准备的自有图片：${inputName}`);
        return [{ inputName, target }];
      });
      for (let i = 0; i < images.length; i += IMAGE_RELEASE_BATCH_SIZE) {
        const layout = await this.readOutputItems();
        const requests: Requests = [];
        const group = images.slice(i, i + IMAGE_RELEASE_BATCH_SIZE);
        for (const { inputName, target } of group) {
          if (this.prepared.get(inputName) !== target || this.isEditorPreview(inputName)) continue;
          if (layout.byId.get(target.sceneItemId)?.sourceName !== inputName || this.materials?.byName.get(inputName)?.sceneItemId !== target.sceneItemId) {
            throw new Error(`OBS 中的图片来源已变化，没有卸载：${inputName}`);
          }
          requests.push(
            { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemEnabled: false } },
            { requestType: 'SetInputSettings', requestData: { inputName, inputSettings: { unload: true }, overlay: true } }
          );
        }
        if (requests.length) await this.batch(requests);
        for (const { inputName, target } of group) if (this.prepared.get(inputName) === target && !this.isEditorPreview(inputName)) this.active.delete(inputName);
      }
    });
  }

  // A source name is shared across song revisions, replays and the two decoder
  // slots. Only a settled selection or a stopped song can allow idle disposal.
  // null means preparation/playback (including paused playback) is in progress.
  private readonly materialUsers = new Map<symbol, readonly string[] | null>();
  private cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  private cleanupRevision = 0;

  private cancelMaterialCleanup(): void {
    this.cleanupRevision++;
    clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
  }

  beginMaterialUse(owner: symbol): void {
    this.cancelMaterialCleanup();
    this.materialUsers.set(owner, null);
  }

  finishMaterialUse(owner: symbol, retained: readonly string[], onFailure: (error: unknown) => void): void {
    if (!this.materialUsers.has(owner)) return;
    this.cancelMaterialCleanup();
    if (retained.length) this.materialUsers.set(owner, retained);
    else this.materialUsers.delete(owner);
    if (!this.outputUuid || [...this.materialUsers.values()].includes(null)) return;
    const revision = this.cleanupRevision;
    // Let a stop/seek/replay burst settle before freeing unused GPU resources.
    this.cleanupTimer = setTimeout(() => {
      if (revision !== this.cleanupRevision) return;
      this.cleanupTimer = undefined;
      void this.maintenance(() => this.cleanupUnusedMaterials()).catch(onFailure);
    }, 1000);
    this.cleanupTimer.unref?.();
  }

  cleanupUnusedMaterials(keepNames: readonly string[] = []): Promise<void> {
    return this.disposeMaterials(null, keepNames);
  }

  removeMaterials(names: readonly string[], keepNames: readonly string[] = []): Promise<void> {
    return this.disposeMaterials(new Set(names), keepNames);
  }

  private disposeMaterials(wanted: ReadonlySet<string> | null, keepNames: readonly string[]): Promise<void> {
    const revision = this.cleanupRevision;
    const keep = new Set(keepNames.map(primaryDecoder));
    for (const names of this.materialUsers.values()) {
      if (!names) return Promise.resolve();
      for (const name of names) keep.add(primaryDecoder(name));
    }
    const current = (): boolean => revision === this.cleanupRevision;
    const unused = (name: string): boolean => !keep.has(primaryDecoder(name)) && !this.active.has(name)
      && !this.primed.has(name) && !this.isEditorPreview(name) && !this.positioning.has(name)
      && !this.preparingMaterials.has(primaryDecoder(name));
    return this.run(async () => {
      await this.ensureOutput();
      if (!current()) return;
      const layout = await this.readOutputItems();
      const stale = layout.order.filter(item => item.sourceName.startsWith(MATERIAL_SCENE_PREFIX)
        && (!wanted || wanted.has(item.sourceName)) && !layout.enabled.has(item) && unused(item.sourceName)
        && this.materials?.byName.get(item.sourceName) === item);
      for (let offset = 0; current() && offset < stale.length; offset += MATERIAL_CLEANUP_BATCH_SIZE) {
        const candidates = stale.slice(offset, offset + MATERIAL_CLEANUP_BATCH_SIZE);
        // Recheck at dispatch, not just when the request enters the background queue.
        await this.request(async () => {
          if (!current()) return;
          const group = candidates.filter(item => unused(item.sourceName) && !layout.enabled.has(item)
            && this.prepared.get(item.sourceName)?.sceneItemId === item.sceneItemId);
          if (!group.length) return;
          const removal = this.removeMaterialItems(group);
          // A request OBS has already accepted cannot be cancelled. Only a new
          // preparation of the very same decoder needs to wait for its reply.
          for (const item of group) this.positioning.set(item.sourceName, removal);
          try { await removal; }
          finally {
            for (const { sourceName } of group) if (this.positioning.get(sourceName) === removal) this.positioning.delete(sourceName);
          }
        }, '释放闲置素材来源');
      }
    });
  }

  private async removeMaterialItems(group: readonly MaterialItem[]): Promise<void> {
    const current = this.collectionGuard();
    try {
      const results = await this.client.callBatch(group.map(item => ({ requestType: 'RemoveInput',
        requestData: { inputName: item.sourceName } })), { executionType: 0, haltOnFailure: true });
      if (!current()) return;
      for (const [index, item] of group.entries()) {
        const status = results[index]?.requestStatus;
        if (!status?.result) throw new MediaBatchError(`移除闲置素材失败：${status?.comment ?? 'OBS 响应不完整'}`, index);
        this.prepared.delete(item.sourceName);
        this.startedClips.delete(item.sourceName);
        this.openingDecoders.delete(item.sourceName);
        this.stoppingDecoders.delete(item.sourceName);
        this.looks.delete(item.sourceName);
        this.filterStates.delete(item.sourceName);
        this.filterProblems.delete(item.sourceName);
        this.liveEdits.delete(item.sourceName);
        this.liveItems.delete(`${MANAGED_OBS_SCENE_NAME}\n${item.sceneItemId}`);
        this.savedMaterials.delete(item.sourceName);
      }
    } finally {
      if (current()) this.invalidateLayout();
    }
  }

  async execute(event: ManagedMediaEvent, path: string, previousSource?: string, retirement: 'stop' | 'pause' = 'stop', held?: ReadonlyMap<string, string>): Promise<void> {
    return this.run(async () => {
      const startedAt = performance.now();
      const target = this.prepared.get(event.sourceName);
      if (!target || target.path !== path || target.sceneName !== event.sceneName) throw new Error(`素材场景还没准备好，请重新做开播前检查：${event.assetName}`);
      this.openingDecoders.delete(event.sourceName);
      const requests: Parameters<OBSWebSocket['callBatch']>[0] = [];
      // Retiring the previous decoder goes out in the first write of a handover,
      // ahead of the new decoder, so the material never has two decoders on air,
      // nor the old one running past its clip, while the new one is still being located.
      let retiring: Parameters<OBSWebSocket['callBatch']>[0] = [];
      if (previousSource && previousSource !== event.sourceName) {
        const previous = this.prepared.get(previousSource);
        if (event.phase !== 'start' || !previous || previous.sceneName !== target.sceneName || previous.path !== path) throw new Error('接续只能替换同一素材的解码器');
        retiring = [
          { requestType: 'SetInputMute', requestData: { inputName: previousSource, inputMuted: true } },
          { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: previous.sceneItemId, sceneItemEnabled: false } },
          { requestType: 'TriggerMediaInputAction', requestData: { inputName: previousSource, mediaAction: retirement === 'pause' ? 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' : 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } }
        ];
      }
      // `start`: the batch position of the first retirement request. The old
      // decoder is off air once its mute and hide ran, whatever its pause or
      // stop then does.
      const retire = (start: number): { sourceName: string; through: number } | undefined => previousSource && retiring.length ? { sourceName: previousSource, through: start + 2 } : undefined;
      // Set when this start seeked and released the decoder in step with the music.
      let seekedStart: { lateMs: number } | null = null, primedStart = false;
      // How far from the music a decoder this start leaves running may be
      // afterwards: the drift check's tolerance for one on air for this clip already.
      let inStepMs = 100;
      // Why the clip's look could not be worked out: it is shown as OBS has it all the same, and told after (E16).
      let lookProblem: string | null = null;
      // Why the clip's opacity could not be set (E17): shown all the same, and told after.
      let filterProblem: FilterProblem | null = null;
      if (event.phase === 'start') {
        // A primed decoder has the clip's look already. An image, a decoder started unprimed and one on air for the
        // clip this one continues get it in the batch that shows them, ahead of the show (E16); its opacity goes just
        // ahead of that batch, on its own (E17).
        const look = await this.lookFor(event.sourceName, event.transform, event.sourceSize, 'late');
        let lookSent = false;
        lookProblem = look.problem ?? null;
        filterProblem = await this.sendFilter(event.sourceName, look);
        if (look.requests.length) this.looks.delete(event.sourceName);
        const wasActive = this.active.has(event.sourceName);
        // On air for this clip already (it plays on from the clip this one continues
        // in the file, or the clip comes back from under a camera): in step within
        // the drift check's tolerance, like any clip playing on. Its media clock is
        // not moved at the cut (a pause and seek would freeze the picture, and its
        // sound); the drift check puts it back in step beyond that.
        const continuing = wasActive && this.startedClips.get(event.sourceName)?.clipId === event.clipId;
        if (continuing) inStepMs = MEDIA_DRIFT_TOLERANCE_MS;
        const ready = this.primed.get(event.sourceName) === 'ready';
        if (this.primed.has(event.sourceName) && !ready) throw new Error(`素材还没准备好：${event.assetName}`);
        let primed = false, pausedAtEntry = false;
        if (ready) {
          const status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '检查预热素材');
          // Sent late, or moved in OBS since: it then starts like an unprepared
          // clip, on air first and located in step with the music. The scene
          // switch is never skipped (2026-11-09).
          pausedAtEntry = status.mediaState === 'OBS_MEDIA_STATE_PAUSED';
          primed = pausedAtEntry && hasMediaPosition(status.mediaCursor) && Math.abs(status.mediaCursor - event.sourceOffsetMs) <= 100;
        }
        this.primed.delete(event.sourceName);
        primedStart = primed;
        let restarted: MediaState | undefined;
        if (event.assetKind !== 'image' && !primed && !wasActive) {
          const others = await this.startLayout(event, target.sceneName, previousSource, held);
          // Restart only a decoder with no frame to show, or one starting from the
          // file's beginning (从零启动先激活自有场景，再执行重播). A prepared
          // decoder paused elsewhere goes on air as it is and is located from
          // there: a restart would show the file's opening frames first
          // (docs/OBS_SCENE_WORKFLOW.md: 不静默回到开头).
          const restart = !pausedAtEntry || event.sourceOffsetMs === 0;
          // Other materials are muted before the old decoder retires, and the
          // new decoder's own requests follow the retirement directly: only a
          // failure on those leaves this material with no picture.
          await this.startBatch([
            ...others, ...retiring, ...look.requests,
            { requestType: 'SetInputMute', requestData: { inputName: event.sourceName, inputMuted: true } },
            { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemEnabled: true } },
            ...(event.deferSceneSwitch ? [] : [{ requestType: 'SetCurrentProgramScene' as const, requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }]),
            ...(restart ? [{ requestType: 'TriggerMediaInputAction' as const, requestData: { inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' } }] : [])
          ], event, others.length + retiring.length + look.requests.length + 1, retire(others.length));
          retiring = []; lookSent = true;
          if (restart) restarted = await this.waitForState(event.sourceName, 'OBS_MEDIA_STATE_PLAYING');
        }
        if (event.assetKind !== 'image' && !primed && !restarted) {
          let state = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), 'GetMediaInputStatus');
          const tail = wasActive && target.inputKind === 'ffmpeg_source' && this.nearVideoEnd(event.sourceName, state)
            && Math.abs(state.mediaCursor - (event.sourceOffsetMs + performance.now() - startedAt)) > (continuing ? MEDIA_DRIFT_TOLERANCE_MS : MOVED_IN_STEP_MS);
          const awayFromStart = target.inputKind === 'ffmpeg_source' && event.assetKind === 'video' && event.sourceOffsetMs > 100;
          if (wasActive && (tail || this.isEndTransition(state, awayFromStart))) {
            // At EOF ffmpeg resets its cursor before publishing ENDED. A Seek
            // sent in this interval is accepted by OBS but ignored by the
            // inactive decoder. Wait for this transition; do not resend Seek.
            state = await this.settleEndTransition(event.sourceName, state, tail);
          }
          if (state.mediaState !== 'OBS_MEDIA_STATE_PAUSED' && state.mediaState !== 'OBS_MEDIA_STATE_PLAYING') {
            await this.request(() => this.client.call('TriggerMediaInputAction', { inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' }), '重启已结束素材');
            await this.waitForState(event.sourceName, 'OBS_MEDIA_STATE_PLAYING');
          }
        }
        const replacing = this.layoutLayers.length > 0;
        const others = await this.startLayout(event, target.sceneName, previousSource, held);
        requests.push(...others, ...retiring, ...(lookSent ? [] : look.requests));
        // The new decoder counts as on air once its show ran. It is shown before
        // its sound is set, so a failure in between never leaves it audible while
        // hidden. Only a decoder verified paused at the entry point can play without a restart.
        const reach = requests.length;
        if (event.assetKind !== 'image' && !primed) seekedStart = await this.positionMedia(event.sourceName, () => event.sourceOffsetMs + performance.now() - startedAt, continuing ? MEDIA_DRIFT_TOLERANCE_MS : MOVED_IN_STEP_MS, restarted);
        requests.push({ requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemEnabled: true } });
        if (event.assetKind !== 'image') requests.push({ requestType: 'SetInputMute', requestData: { inputName: event.sourceName, inputMuted: !event.embeddedAudioEnabled } });
        // On OBS 33, selecting a large scene can block the rest of a serial
        // batch for hundreds of ms while OBS rebuilds the sources panel. The
        // prepared decoder has restart_on_activate off. After showing and
        // setting its sound, let it follow the music throughout the switch.
        // Cold RESTART above still requires the scene to be active first.
        const play = primed ? requests.length : undefined;
        if (play !== undefined) requests.push({ requestType: 'TriggerMediaInputAction', requestData: { inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' } });
        if (!event.deferSceneSwitch) requests.push(...await this.outputSwitch(replacing && (event.assetKind === 'image' || primed || continuing)));
        await this.startBatch(requests, event, reach, retire(others.length), play);
        if (look.requests.length) this.settleLook(event.sourceName, look);
        // A clip with no opacity was shown without waiting for the filter to be read; read it now (E17).
        if (look.filterLater) filterProblem = await this.filterAfterShow(event.sourceName);
      } else {
        this.primed.delete(event.sourceName);
        if (event.assetKind !== 'image') requests.push(
          { requestType: 'TriggerMediaInputAction', requestData: { inputName: event.sourceName, mediaAction: retirement === 'pause' ? 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' : 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } },
          { requestType: 'SetInputMute', requestData: { inputName: event.sourceName, inputMuted: true } }
        );
        requests.push({ requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemEnabled: false } });
        await this.batch(requests);
        this.active.delete(event.sourceName); this.startedClips.delete(event.sourceName);
      }
      if (event.phase === 'start' && event.assetKind !== 'image') {
        // The clip is on air and already counts as started: a start found late or
        // out of step here is reported, and the drift check still puts it back in
        // step with the music (recovery rule B) instead of leaving it off.
        // The state acknowledgement already contains the actual decoded cursor.
        // Validate that same observation instead of adding a second RPC after
        // every layer start, which needlessly spends the output deadline.
        const status = await this.waitForState(event.sourceName, 'OBS_MEDIA_STATE_PLAYING', target.inputKind === EXACT_OBS_VIDEO);
        const expected = Math.round(event.sourceOffsetMs + performance.now() - startedAt);
        // OBS 33's ffmpeg source can report the same 1531 ms cursor from the
        // first PLAY acknowledgement through the first drift check, even as
        // frames advance normally. Only distrust this exact early reading.
        const started = this.startedClips.get(event.sourceName);
        if (started && (primedStart || seekedStart) && target.inputKind === 'ffmpeg_source' &&
          status.mediaCursor - expected > MEDIA_DRIFT_TOLERANCE_MS) {
          started.startup = { cursor: status.mediaCursor, until: performance.now() + Math.min(2000, status.mediaCursor - expected) };
        }
        // Seeked and primed starts were verified before
        // PLAY: the paused frame, and for a seek the moment the music reached it.
        // A decoder that OBS reset behind the music is still caught. A decoder left
        // running on air for this clip is judged by the tolerance it was left by.
        if (seekedStart && seekedStart.lateMs > 100) throw new MediaOutOfStepError(`素材开始播放时比音乐晚了 ${Math.round(seekedStart.lateMs)} ms：${event.assetName} 定位解码太慢`);
        const tolerance = seekedStart ? 100 : inStepMs;
        if (!hasMediaPosition(status.mediaCursor) || status.mediaCursor < expected - tolerance || !seekedStart && !primedStart && status.mediaCursor > expected + tolerance) {
          const message = `切场景后素材位置对不上：${event.assetName}，按音乐应该在 ${expected} ms，OBS 实际在 ${status.mediaCursor ?? '未知'} ms`;
          // A position OBS did not report is not known to be out of step, and the
          // drift check cannot correct it either.
          throw hasMediaPosition(status.mediaCursor) ? new MediaOutOfStepError(message) : new MediaOnAirError(message);
        }
      }
      // On air all the same, with the look OBS has (E16).
      if (lookProblem !== null) throw new MediaOnAirError(lookFailure(event, lookProblem));
      if (filterProblem !== null) throw new MediaOnAirError(opacityFailure(event, filterProblem));
    });
  }

  /** Whether this decoder may still be on air, as far as OBS executed our requests. */
  isEditorPreview(inputName: string): boolean {
    return this.editorSeeks.has(inputName) || this.active.has(inputName) && this.startedClips.get(inputName)?.editor === true;
  }
  isActive(inputName: string): boolean { return this.active.has(inputName); }

  /** The material's next clip goes on in the file where the clip on this decoder
   * ends, and its own decoder is not ready: this decoder plays on for it. From
   * here on it counts as started for `to` (its clip and its own sound), so the
   * drift check and a scene switch back follow the new clip, and the clip's start
   * continues it without moving its media clock. Sends nothing to OBS. False,
   * changing nothing, when the decoder is not on air for `fromClipId`. */
  continueClip(inputName: string, fromClipId: string, to: Pick<ManagedMediaEvent, 'clipId' | 'embeddedAudioEnabled'>): boolean {
    if (!this.active.has(inputName) || this.startedClips.get(inputName)?.clipId !== fromClipId) return false;
    this.startedClips.set(inputName, { clipId: to.clipId, audible: to.embeddedAudioEnabled });
    return true;
  }

  /** A switch to a camera mutes the media of other scenes. A switch back to a
   * material's scene (a camera ended over a clip still playing) gives its decoder
   * the sound of its clip again, after the switch, as the clip's start did. */
  async switchScene(sceneName: string): Promise<void> {
    return this.run(async () => {
      const material = sceneName.startsWith(MATERIAL_SCENE_PREFIX);
      const layout = material ? await this.layerRequests([sceneName]) : [];
      const sound = [...this.muteOtherSources(sceneName), ...this.ownSound(new Set([sceneName]))];
      const program = obsOutputSceneName(sceneName);
      if (material) this.layoutLayers = [sceneName];
      else if (program !== MANAGED_OBS_SCENE_NAME) this.layoutLayers = [];
      if (!layout.length && !sound.length) {
        await this.request(() => this.client.call('SetCurrentProgramScene', { sceneName: program }), 'SetCurrentProgramScene');
        return;
      }
      await this.batch([...layout, { requestType: 'SetCurrentProgramScene', requestData: { sceneName: program } }, ...sound]);
    });
  }

  /** Build the inventory after the last new input, before the first live cut. */
  async prepareOutputLayout(): Promise<void> {
    await this.run(() => this.readOutputItems());
  }

  /** Prepare camera references disabled. This also runs while another song owns the output. */
  async prepareComposition(sceneName: string, layers: string[], upcoming: readonly string[] = []): Promise<void> {
    return this.run(async () => {
      this.checkComposition(sceneName, layers);
      await this.ensureOutput();
      await this.prepareCameras([...new Set([...layers, ...upcoming])]);
      await this.readOutputItems();
    });
  }

  private checkComposition(sceneName: string, layers: readonly string[]): void {
    if (!sceneName.startsWith('团播联动台·叠加·') || layers.includes(MANAGED_OBS_SCENE_NAME) || layers.includes(sceneName))
      throw new Error('叠加必须使用独立的联动台输出，不能包含自己');
    if (new Set(layers).size !== layers.length) throw new Error('同一个素材或场景不能同时叠加两次，请用不同的素材');
  }

  private ownershipKey(uuid: string, kind: 'camera' | 'media'): { realm: string; slotName: string } {
    return { realm: 'OBS_WEBSOCKET_DATA_REALM_GLOBAL', slotName: `tblink.${kind}.${this.outputUuid}.${uuid}` };
  }

  private cameraGuard(current = this.collectionGuard()): () => void {
    const revision = this.cameraRevision;
    return () => {
      if (!current() || revision !== this.cameraRevision) throw new Error('准备期间 OBS 机位已变化，请重新核对机位');
    };
  }

  private prepareCameras(layers: readonly string[]): Promise<void> {
    if (layers.every(name => name.startsWith(MATERIAL_SCENE_PREFIX) || this.cameraItems.has(name))) return Promise.resolve();
    const current = this.collectionGuard();
    const prepare = () => this.addMissingCameras(layers, this.cameraGuard(current));
    const pending = this.preparingCameras.then(prepare, prepare);
    this.preparingCameras = pending;
    return pending;
  }

  private async addMissingCameras(layers: readonly string[], check: () => void): Promise<void> {
    check();
    const cameras = layers.filter(name => !name.startsWith(MATERIAL_SCENE_PREFIX) && name !== MANAGED_OBS_SCENE_NAME && !this.cameraItems.has(name));
    if (!cameras.length) return;
    const sceneName = MANAGED_OBS_SCENE_NAME;
    const inventory = await this.request(() => this.client.call('GetSceneList'), '读取叠加机位');
    const byName = new Map(inventory.scenes.map(scene => [scene.sceneName, scene]));
    const outputUuid = byName.get(sceneName)?.sceneUuid;
    if (typeof outputUuid !== 'string' || outputUuid !== this.outputUuid) throw new Error('OBS 中的联动台输出已更换，请重新准备画面');
    const items = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), '读取叠加图层');
    const byId = new Map(items.sceneItems.map(item => [item.sceneItemId, item]));
    for (const name of cameras) {
      check();
      const camera = byName.get(name);
      if (typeof camera?.sceneUuid !== 'string') throw new Error(`OBS 中找不到机位「${name}」`);
      // An item the operator put here independently has a different ID and stays theirs.
      const key = this.ownershipKey(camera.sceneUuid, 'camera');
      const saved = await this.request(() => this.client.call('GetPersistentData', key), '读取联动台放入的机位');
      check();
      const existing = byId.get(saved.slotValue);
      if (existing?.sourceUuid === camera.sceneUuid && typeof existing.sceneItemId === 'number') { this.cameraItems.set(name, existing.sceneItemId); continue; }
      const { sceneItemId } = await this.request(() => this.client.call('CreateSceneItem', { sceneName, sourceName: name, sceneItemEnabled: false }), '添加叠加机位');
      check();
      await this.request(() => this.client.call('SetPersistentData', { ...key, slotValue: sceneItemId }), '记住联动台放入的机位');
      check();
      this.cameraItems.set(name, sceneItemId); this.invalidateLayout();
    }
  }

  async checkOutputLayers(wanted: readonly string[]): Promise<boolean> {
    const response = await this.request(() => this.client.call('GetSceneItemList', { sceneName: MANAGED_OBS_SCENE_NAME }), '核对正在显示的素材');
    const layers = compositionItemsSchema.parse(response.sceneItems).filter(item => item.sceneItemEnabled)
      .sort((a, b) => b.sceneItemIndex - a.sceneItemIndex).flatMap(item => {
        const material = this.prepared.get(item.sourceName);
        if (material?.sceneItemId === item.sceneItemId) return [material.sceneName];
        if (this.savedMaterials.get(item.sourceName) === item.sceneItemId) return [item.sourceName.replace(/·来源(?:·预备)?$/u, '')];
        return this.cameraItems.get(item.sourceName) === item.sceneItemId ? [item.sourceName] : [];
      });
    return wanted.length === layers.length && wanted.every((name, index) => {
      const expected = this.cameraLooks.get(name);
      return (expected && this.layoutLayers[index] === expected ? expected : name) === layers[index];
    });
  }

  /** Select and stack only items owned by the console. Audio capture and user items are outside this set. */
  private async layerRequests(layers: readonly string[], starting?: string, retiring?: string, held?: ReadonlyMap<string, string>): Promise<Requests> {
    const sceneName = MANAGED_OBS_SCENE_NAME;
    const inventory = await this.readOutputItems();
    const owned = (name: string): OutputItem | undefined => {
      const id = this.prepared.get(name)?.sceneItemId ?? this.savedMaterials.get(name) ?? this.cameraItems.get(name);
      const item = id === undefined ? undefined : inventory.byId.get(id);
      return item?.sourceName === name ? item : undefined;
    };
    const names = layers.map(layer => {
      if (!layer.startsWith(MATERIAL_SCENE_PREFIX)) return layer;
      if (starting && this.prepared.get(starting)?.sceneName === layer) return starting;
      return [...this.active].find(name => this.prepared.get(name)?.sceneName === layer) ?? `${layer}·来源`;
    });
    const wanted = names.map(name => {
      const item = owned(name);
      if (!item) throw new Error('OBS 里找不到这一段要显示的来源，请重新同步素材');
      return item;
    });
    const visible = new Set(wanted);
    const candidates = new Set(wanted);
    for (const item of inventory.enabled) if (owned(item.sourceName) === item) candidates.add(item);
    const requests: Requests = [];
    for (const item of [...candidates].sort((a, b) => a.row - b.row)) {
      const name = item.sourceName;
      // Keep the predecessor until its handover batch or the next song's first frame.
      if (name === starting || name === retiring || held?.has(name)) continue;
      const enabled = visible.has(item) && (starting !== undefined || layers.length > 1 || this.cameraItems.has(name) || this.active.has(name));
      if (item.sceneItemEnabled !== enabled)
        requests.push({ requestType: 'SetSceneItemEnabled', requestData: { sceneName, sceneItemId: item.sceneItemId, sceneItemEnabled: enabled } });
    }
    requests.push(...compositionOrderRequests(sceneName, wanted));
    const entering = starting && wanted.length === 1 && wanted[0];
    // Ordinary predecessors are disabled in this batch. A held frame
    // alone can still cover the new one after the visibility changes.
    if (entering && held?.size) {
      let top = entering.sceneItemIndex;
      for (const item of candidates) {
        if (item.sceneItemEnabled && item.sourceName !== retiring && held.has(item.sourceName)) top = Math.max(top, item.sceneItemIndex);
      }
      if (top > entering.sceneItemIndex) {
        requests.push({ requestType: 'SetSceneItemIndex', requestData: { sceneName, sceneItemId: entering.sceneItemId, sceneItemIndex: top } });
      }
    }
    return requests;
  }

  /** Build an isolated reference before the cut. Never adopt a scene based on its name alone. */
  async prepareCameraLooks(names: readonly string[]): Promise<void> {
    if (!names.length) return;
    return this.run(async () => {
      await this.ensureOutput();
      await this.ensureCameraLooks(names);
    });
  }

  private ensureCameraLooks(names: readonly string[]): Promise<void> {
    if (names.every(name => this.cameraLooks.has(name))) return Promise.resolve();
    const current = this.collectionGuard();
    const prepare = async () => {
      const missing = [...new Set(names)].filter(name => !this.cameraLooks.has(name));
      if (!missing.length) return;
      const check = this.cameraGuard(current);
      check();
      const inventory = await this.request(() => this.client.call('GetSceneList'), '读取特效机位');
      const ids = new Map(inventory.scenes.map(scene => [scene.sceneName, scene.sceneUuid]));
      const wrappers = new Map<string, string>();
      for (const name of missing) {
        check();
        if (name === MANAGED_OBS_SCENE_NAME || name.startsWith(CAMERA_LOOK_PREFIX) || name.startsWith(MATERIAL_SCENE_PREFIX))
          throw new Error('请为机位选择原有 OBS 场景，不能选择联动台输出');
        const camera = ids.get(name);
        if (typeof camera !== 'string' || !camera) throw new Error(`OBS 中找不到机位「${name}」`);
        const wrapper = CAMERA_LOOK_PREFIX + camera;
        await this.prepareCameraReference(name, camera, wrapper, ids.has(wrapper), ids.get(wrapper));
        wrappers.set(name, wrapper);
      }
      check();
      // Read the potentially large output once, after all references exist.
      await this.prepareCameras([...wrappers.values()]);
      check();
      for (const [name, wrapper] of wrappers) this.cameraLooks.set(name, wrapper);
    };
    const pending = this.preparingLooks.then(prepare, prepare);
    this.preparingLooks = pending;
    return pending;
  }

  private async prepareCameraReference(name: string, camera: string, sceneName: string, existing: boolean, uuid: unknown): Promise<void> {
    const key = { realm: 'OBS_WEBSOCKET_DATA_REALM_GLOBAL', slotName: 'tblink.cameraLook.' + camera };
    if (existing) {
      const saved = await this.request(() => this.client.call('GetPersistentData', key), '核对机位特效场景归属');
      if (typeof uuid !== 'string' || !uuid || uuid !== saved.slotValue)
        throw new Error(`无法确认「${sceneName}」属于联动台，请检查 OBS 中的同名场景`);
      const response = await this.request(() => this.client.call('GetSceneItemList', { sceneName }), '检查特效机位');
      const items = compositionItemsSchema.parse(response.sceneItems);
      if (items.length !== 1 || items[0]?.sourceUuid !== camera || !items[0].sceneItemEnabled)
        throw new Error(`「${sceneName}」中的机位已变化，请检查 OBS 场景`);
      this.cameraReferenceIds.set(sceneName, items[0].sceneItemId);
    } else {
      const created = await this.request(() => this.client.call('CreateScene', { sceneName }), '创建机位特效场景');
      if (!created.sceneUuid) throw new Error('OBS 没有返回机位特效场景编号，请检查 OBS 版本');
      this.cameraReferenceIds.set(sceneName, null);
      const reference = await this.request(() => this.client.call('CreateSceneItem', { sceneName, sourceName: name, sceneItemEnabled: true }), '引用原机位');
      await this.request(() => this.client.call('SetPersistentData', { ...key, slotValue: created.sceneUuid }), '记住机位特效场景');
      const observed = this.cameraReferenceIds.get(sceneName);
      if (observed !== null && observed !== reference.sceneItemId) throw new Error('准备期间 OBS 机位已变化，请重新核对机位');
      this.cameraReferenceIds.set(sceneName, reference.sceneItemId);
    }
  }

  private async applyCameraLook(name: string, look: CameraLook): Promise<string | null> {
    const sceneItemId = this.cameraItems.get(name);
    if (sceneItemId === undefined) throw new Error('联动台输出里没有找到特效机位，请重新连接 OBS');
    const canvas = await this.canvasSize();
    const presentation = obsMaterialPresentation(look.transform, canvas, canvas);
    const filter = await this.filterFor(name, presentation.filterSettings, 'prime', presentation);
    const problem = await this.sendFilter(name, { ...KEEP_LOOK, ...filter });
    if (problem) {
      const advice = problem.kind === 'foreign' ? '存在同名滤镜，请检查机位特效场景中的滤镜'
        : problem.kind === 'dance' || problem.kind === 'particles' || problem.kind === 'shutter' || problem.kind === 'trail' ? '请在设备设置中更新 OBS 视频组件并重开 OBS。' + problem.reason
          : '请检查 OBS 中的机位特效场景。' + problem.reason;
      return advice;
    }
    const sceneItemTransform = { cropTop: 0, cropLeft: 0, cropRight: 0, cropBottom: 0, ...presentation.sceneItemTransform };
    const after = JSON.stringify(sceneItemTransform);
    if (this.looks.get(name) !== after) {
      try {
        await this.sendLook(name, { ...KEEP_LOOK, after, requests: [{ requestType: 'SetSceneItemTransform',
          requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId, sceneItemTransform } }] });
      } catch (error) {
        if (!(error instanceof MediaBatchError)) throw error;
        return failureReason(error);
      }
    }
    return null;
  }

  async compose(sceneName: string, layers: string[], look?: CameraLook, updateLayersOnly = false): Promise<void> {
    return this.run(async () => {
      this.checkComposition(sceneName, layers);
      if (!this.outputUuid) await this.ensureOutput();
      let effectError: string | null = null;
      let wrapper: string | undefined;
      if (look) {
        if (!layers.includes(look.sceneName)) throw new Error('当前画面不包含指定机位，请重新选择');
        if (!this.cameraLooks.has(look.sceneName)) await this.ensureCameraLooks([look.sceneName]);
        const name = this.cameraLooks.get(look.sceneName);
        if (!name) throw new Error('OBS 机位已变化，请重新核对机位');
        // A refused filter must not hold the previous camera on Program. Use
        // the original layer in this same cut, never a partly changed wrapper.
        const problem = await this.applyCameraLook(name, look);
        if (problem !== null) effectError = '机位「' + look.sceneName + '」的特效未能应用，已请求切到原机位。' + problem;
        else {
          wrapper = name;
          layers = layers.map(layer => layer === look.sceneName ? name : layer);
        }
        // Animation ticks must not restart a transition or undo a manual scene switch.
        if (look.updateOnly && layers.length === this.layoutLayers.length &&
          layers.every((layer, index) => layer === this.layoutLayers[index])) {
          if (effectError) throw new MediaOnAirError(effectError);
          return;
        }
      }
      await this.prepareCameras(layers);
      const visible = new Set(layers);
      const requests = await this.layerRequests(layers);
      if (look && wrapper && this.cameraLooks.get(look.sceneName) !== wrapper) throw new Error('OBS 机位已变化，请重新核对机位');
      for (const inputName of this.active) {
        const source = this.prepared.get(inputName);
        if (source && source.kind !== 'image' && !visible.has(source.sceneName))
          requests.push({ requestType: 'SetInputMute', requestData: { inputName, inputMuted: true } });
      }
      const selection = await this.outputSwitch(updateLayersOnly && this.layoutLayers.length > 0);
      requests.push(...selection, ...this.ownSound(visible));
      if (requests.length) await this.batch(requests);
      this.layoutLayers = layers.slice();
      if (effectError) throw new MediaOnAirError(effectError);
    });
  }

  /** Shows the clip from the middle and locates it. Resolves with the red text of a look that could not be worked out
   * (the clip is shown and located as OBS has it), or null: the caller logs it, since a located clip's failure would
   * read as not located (E16). */
  async seek(event: ManagedMediaEvent, path: string, native: (name: string, position: number) => Promise<void>, held?: ReadonlyMap<string, string>, running?: RunningPictureSeek, origin: 'program' | 'editor' = 'program'): Promise<string | null> {
    // Reserve before waiting for OBS. A replacement preload must not restart a decoder
    // while the editor's batch is in flight, including a second seek queued on this one.
    const ticket = origin === 'editor' ? Symbol() : null;
    if (ticket) this.editorSeeks.set(event.sourceName, ticket);
    return this.positionDecoder(event.sourceName, async () => {
      const target = this.prepared.get(event.sourceName);
      if (event.phase !== 'start' || !target || target.path !== path || target.sceneName !== event.sceneName) throw new Error('要定位的素材还没准备好，或和工程对不上');
      if (this.stoppingDecoders.has(event.sourceName)) await this.stoppedBeforeReuse(event.sourceName);
      this.openingDecoders.delete(event.sourceName);
      const others = await this.startLayout(event, target.sceneName, undefined, held);
      // A look that could not be worked out is left out here and the clip shown as OBS has it; the session book stays
      // unknown, so the decoder's next start tries again.
      const look = await this.lookFor(event.sourceName, event.transform, event.sourceSize, 'late');
      if (look.requests.length) this.looks.delete(event.sourceName);
      let filterProblem = await this.sendFilter(event.sourceName, look);
      // A clip started from the middle (or rebuilt after a reconnect) is this
      // decoder's clip once it is shown, also when locating it fails below: the
      // drift check reaches it once it plays, and a later switch mutes it.
      await this.startBatch([
        ...others, ...look.requests,
        { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId, sceneItemEnabled: true } },
        ...(event.assetKind !== 'image' ? [{ requestType: 'SetInputMute' as const, requestData: { inputName: event.sourceName, inputMuted: true } }] : []),
        ...(event.deferSceneSwitch ? [] : [{ requestType: 'SetCurrentProgramScene' as const, requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }])
      ], event, others.length + look.requests.length);
      // A seek takes ownership of the decoder even when it used to hold a preloaded opening.
      // The old preparation must not stop this frame when an edit replaces the preparation.
      this.primed.delete(event.sourceName);
      const started = this.startedClips.get(event.sourceName);
      if (origin === 'editor' && started) started.editor = true;
      if (look.requests.length) this.settleLook(event.sourceName, look);
      if (look.filterLater) filterProblem = await this.filterAfterShow(event.sourceName);
      if (event.assetKind !== 'image') {
        await this.prepareSeekDecoder(event, target.sceneItemId);
        if (running && target.inputKind === EXACT_OBS_VIDEO) {
          const state = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '读取素材播放位置');
          await this.positionPlayingVideo(event.sourceName, running.sourcePosition, state);
          running.playing();
        } else {
          await native(event.sourceName, Math.round(event.sourceOffsetMs));
          await this.confirmSeek(event, target.sceneItemId);
        }
        if (event.embeddedAudioEnabled) await this.request(() => this.client.call('SetInputMute', {
          inputName: event.sourceName, inputMuted: false
        }), '恢复片段原声');
      }
      return look.problem !== undefined ? lookFailure(event, look.problem) : filterProblem !== null ? opacityFailure(event, filterProblem) : null;
    }).finally(() => {
      if (ticket && this.editorSeeks.get(event.sourceName) === ticket) this.editorSeeks.delete(event.sourceName);
    });
  }

  /** Called inside the owning seek/prime operation, before its decoded-position readback. */
  async positionWithWebSocket(inputName: string, positionMs: number, restart: boolean): Promise<void> {
    const target = this.prepared.get(inputName);
    if (!target || target.kind === 'image') throw new Error('素材还没准备好，不能定位');
    const status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '读取素材状态');
    const reset = restart && !await this.canPosition(status, target.sceneItemId, target.kind);
    if (reset) {
      if (target.inputKind === 'ffmpeg_source' && (status.mediaState === 'OBS_MEDIA_STATE_STOPPED' || status.mediaState === 'OBS_MEDIA_STATE_ENDED')) {
        await this.reopenHiddenMedia(inputName);
      } else await this.restartForPositioning(inputName, target.sceneItemId, target.kind, null);
    }
    if (reset || status.mediaState !== 'OBS_MEDIA_STATE_PAUSED') {
      await this.request(() => this.client.call('TriggerMediaInputAction', {
        inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE'
      }), '暂停素材');
      await this.waitForState(inputName, 'OBS_MEDIA_STATE_PAUSED');
    }
    await this.setPausedCursor(inputName, positionMs);
  }

  /** OBS can acknowledge RESTART without starting a hidden, stopped ffmpeg
   * source. Reopen it once while off air, retaining the same input and filters.
   * This is the initial preparation command, never a retry of a failed start. */
  private async reopenHiddenMedia(inputName: string): Promise<void> {
    const target = this.prepared.get(inputName), sceneUuid = this.outputUuid;
    const layout = await this.readOutputItems();
    const item = target && layout.byId.get(target.sceneItemId);
    const inputUuid = item?.sourceUuid;
    if (!sceneUuid || !target || !item || !inputUuid || item.sourceName !== inputName || this.materials?.byName.get(inputName)?.sceneItemId !== target.sceneItemId
      || this.savedMaterials.get(inputName) !== item.sceneItemId || this.primed.get(inputName) !== 'preparing') {
      throw new Error('无法确认预备素材的来源，请重新同步素材');
    }
    const sceneItemId = item.sceneItemId;
    const [settings, muted, visible, active, owner] = await Promise.all([
      this.request(() => this.client.call('GetInputSettings', { inputUuid }), '核对预热素材文件'),
      this.request(() => this.client.call('GetInputMute', { inputUuid }), '核对预热素材静音'),
      this.request(() => this.client.call('GetSceneItemEnabled', { sceneUuid, sceneItemId }), '核对预热素材显隐'),
      this.request(() => this.client.call('GetSourceActive', { sourceUuid: inputUuid }), '核对预热素材使用情况'),
      this.request(() => this.client.call('GetPersistentData', this.ownershipKey(inputUuid, 'media')), '核对预热素材归属')
    ]);
    const file = settings.inputSettings.local_file;
    if (this.outputUuid !== sceneUuid || this.prepared.get(inputName) !== target || this.active.has(inputName)
      || this.primed.get(inputName) !== 'preparing' || owner.slotValue !== sceneItemId || item.sceneItemEnabled
      || visible.sceneItemEnabled !== false || muted.inputMuted !== true || active.videoActive !== false || active.videoShowing !== false
      || settings.inputKind !== 'ffmpeg_source' || settings.inputSettings.is_local_file !== true || typeof file !== 'string') {
      throw new Error('无法确认素材已隐藏、静音且仍由联动台管理，未重新打开文件。请检查 OBS 来源。');
    }
    const localFile = reopenedObsMediaPath(file, target.playbackPath);
    const startedAt = performance.now();
    await this.request(() => this.client.call('SetInputSettings', {
      inputUuid, inputSettings: { local_file: localFile }, overlay: true
    }), '重新打开隐藏的素材文件');
    await this.waitForDecodedFrame(inputName, sceneItemId, target.kind, null, startedAt);
  }
  private async canPosition(status: MediaState, sceneItemId: number, kind: LinkMediaAsset['kind']): Promise<boolean> {
    const ended = status.mediaDuration > 0 && status.mediaCursor >= status.mediaDuration - 1;
    return !ended && ['OBS_MEDIA_STATE_PLAYING', 'OBS_MEDIA_STATE_PAUSED'].includes(status.mediaState) && this.hasFrame(sceneItemId, kind);
  }

  private async hasFrame(sceneItemId: number, kind: LinkMediaAsset['kind']): Promise<boolean> {
    if (kind === 'audio') return true;
    const frame = await this.request(() => this.client.call('GetSceneItemTransform', { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId }), '检查素材解码画面');
    return Number(frame.sceneItemTransform.sourceWidth) > 0 && Number(frame.sceneItemTransform.sourceHeight) > 0;
  }

  private async restartForPositioning(inputName: string, sceneItemId: number, kind: LinkMediaAsset['kind'], assetName: string | null): Promise<void> {
    // An ended or frameless decoder must produce its first frame before pausing to seek.
    // Two render ticks alone do not prove that the asynchronous media decoder is ready.
    const startedAt = performance.now();
    await this.request(() => this.client.call('TriggerMediaInputAction', {
      inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART'
    }), '启动素材定位解码');
    await this.waitForDecodedFrame(inputName, sceneItemId, kind, assetName, startedAt);
  }

  private async waitForDecodedFrame(inputName: string, sceneItemId: number, kind: LinkMediaAsset['kind'], assetName: string | null,
    restartedAt: number): Promise<void> {
    const deadline = performance.now() + 2000;
    do {
      const current = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '确认定位解码状态');
      if (current.mediaState === 'OBS_MEDIA_STATE_PLAYING' && typeof current.mediaCursor === 'number'
        && current.mediaCursor >= 0 && current.mediaCursor <= performance.now() - restartedAt + 100 && await this.hasFrame(sceneItemId, kind)) return;
      if (current.mediaState === 'OBS_MEDIA_STATE_ERROR') break;
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    } while (performance.now() < deadline);
    if (assetName === null) throw new Error('OBS 没有准备好隐藏的素材。请在设备设置中检查 OBS 预览组件。');
    throw new Error(`素材“${assetName}”没有画面输出，请在 OBS 中检查该素材`);
  }

  private async prepareSeekDecoder(event: ManagedMediaEvent, sceneItemId: number): Promise<void> {
    let status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '读取定位前素材状态');
    const hasFrame = () => this.hasFrame(sceneItemId, event.assetKind);
    const source = this.prepared.get(event.sourceName);
    const exact = source?.inputKind === EXACT_OBS_VIDEO;
    const finishing = this.nearVideoEnd(event.sourceName, status);
    if (!exact && event.assetKind === 'video' && (finishing || this.isEndTransition(status, true))) {
      status = await this.settleEndTransition(event.sourceName, status, finishing);
    }
    // A failed pause at EOF can leave ffmpeg reporting PAUSED at the opening indefinitely.
    // Only a new seek may reopen it. A healthy paused opening frame is reusable.
    const stalled = source?.stalledOpening && status.mediaState === 'OBS_MEDIA_STATE_PAUSED' && this.atOpening(status);
    const ended = stalled || (exact && finishing) || (status.mediaDuration > 0 && status.mediaCursor >= status.mediaDuration - 1);
    if (!ended && ['OBS_MEDIA_STATE_PLAYING', 'OBS_MEDIA_STATE_PAUSED'].includes(status.mediaState) && await hasFrame()) return;
    // An ended or frameless decoder must produce its first frame before pausing to seek.
    // Two render ticks alone do not prove that the asynchronous media decoder is ready.
    await this.request(() => this.client.call('TriggerMediaInputAction', {
      inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART'
    }), '启动素材定位解码');
    const restartedAt = performance.now(), deadline = restartedAt + 2000;
    let firstCursor: number | undefined;
    do {
      const current = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '确认定位解码状态');
      if (current.mediaState === 'OBS_MEDIA_STATE_PLAYING' && hasMediaPosition(current.mediaCursor)
        && current.mediaCursor <= performance.now() - restartedAt + 100 && await hasFrame()) {
        // A just-ended source can still expose its old opening preload while
        // RESTART is queued. Confirm that the restarted decoder is advancing.
        if ((!exact && !finishing && !stalled) || (firstCursor !== undefined && current.mediaCursor > firstCursor)) return;
        firstCursor = current.mediaCursor;
      }
      if (current.mediaState === 'OBS_MEDIA_STATE_ERROR') break;
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    } while (performance.now() < deadline);
    throw new Error(`素材“${event.assetName}”没有画面输出，已停止播放`);
  }

  private originalVideo(inputName: string): boolean {
    const source = this.prepared.get(inputName);
    return source?.kind === 'video' && source.inputKind === 'ffmpeg_source' && sameObsMediaPath(source.path, source.playbackPath);
  }

  private seekAdvice(inputName: string): string {
    if (this.originalVideo(inputName) && this.videoInputKind === EXACT_OBS_VIDEO)
      return '。这个视频仍在用旧的 OBS 来源。停止节目后，请在 OBS 设备设置中点“检查并修复组件”，打开场景集合副本';
    return this.originalVideo(inputName) ? '。需要准确定位时，请在「设置 → 画面」打开「视频定位缓存」，再同步素材到 OBS' : '';
  }

  /** libobs drains queued media actions on its graphics tick. Cross that tick
   * before accepting a nearby cursor from a previous pause. The decoder then
   * reports -1 until the selected frame has been submitted to OBS. */
  private async waitForSeekDispatch(inputName: string): Promise<boolean> {
    if (this.prepared.get(inputName)?.inputKind !== EXACT_OBS_VIDEO) return false;
    await this.waitForMediaDispatch();
    return true;
  }

  private async waitForMediaDispatch(): Promise<void> {
    const results = await this.request(() => this.client.callBatch([
      { requestType: 'Sleep', requestData: { sleepFrames: 2 } }
    ], { executionType: 1, haltOnFailure: true }), '等待 OBS 处理视频定位');
    if (!results[0]?.requestStatus.result) throw new Error('OBS 没有确认处理视频定位');
  }

  private async setPausedCursor(inputName: string, mediaCursor: number): Promise<void> {
    // The last asynchronously queued PLAY frame must reach the output before
    // the decoder replaces the texture with its selected paused frame.
    await this.waitForSeekDispatch(inputName);
    await this.request(() => this.client.call('SetMediaInputCursor', { inputName, mediaCursor }), '定位素材');
  }

  private async confirmSeek(event: ManagedMediaEvent, sceneItemId: number): Promise<void> {
    const exact = await this.waitForSeekDispatch(event.sourceName);
    const source = this.prepared.get(event.sourceName);
    let pausedAtOpening = false;
    const original = this.originalVideo(event.sourceName);
    let deadline = performance.now() + 2000;
    const sentAt = performance.now();
    let advanced = false;
    let observed = '还没有状态';
    let width: number | undefined, height: number | undefined;
    do {
      const status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '确认素材定位位置');
      pausedAtOpening = status.mediaState === 'OBS_MEDIA_STATE_PAUSED' && this.atOpening(status);
      if (event.assetKind !== 'audio' && (!exact || hasMediaPosition(status.mediaCursor))
        && (!(width && height) || Math.abs(status.mediaCursor - event.sourceOffsetMs) <= 100)) {
        const frame = await this.request(() => this.client.call('GetSceneItemTransform', { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId }), '确认素材定位画面');
        width = Number(frame.sceneItemTransform.sourceWidth);
        height = Number(frame.sceneItemTransform.sourceHeight);
      }
      observed = `${status.mediaState}，位置 ${status.mediaCursor}ms / ${status.mediaDuration}ms，画面 ${typeof width === 'number' ? width : '未知'}×${typeof height === 'number' ? height : '未知'}`;
      if (status.mediaState === 'OBS_MEDIA_STATE_PAUSED' && hasMediaPosition(status.mediaCursor)
        && Math.abs(status.mediaCursor - event.sourceOffsetMs) <= 100
        && (event.assetKind === 'audio' || typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0)) {
        if (source) delete source.stalledOpening;
        return;
      }
      // A paused seek on an original GOP video can land on the preceding keyframe.
      // Every frame of the generated cache is independently seekable. PLAY
      // would race a pending seek there and briefly show an unrelated frame.
      if (original && !advanced && event.assetKind === 'video' && status.mediaState === 'OBS_MEDIA_STATE_PAUSED'
        && performance.now() - sentAt >= 150 && hasMediaPosition(status.mediaCursor) && event.sourceOffsetMs - status.mediaCursor > 100
        && event.sourceOffsetMs - status.mediaCursor <= 10000 && Number(width) > 0 && Number(height) > 0) {
        advanced = true;
        await this.decodeToCursor(event.sourceName, event.sourceOffsetMs, status.mediaCursor);
        deadline = performance.now() + 2000;
      }
      if (status.mediaState === 'OBS_MEDIA_STATE_ERROR') break;
      // The native response acknowledges a command, not the decoded frame. Only poll; never resend.
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    } while (performance.now() < deadline);
    if (source?.inputKind === 'ffmpeg_source' && source.kind === 'video' && pausedAtOpening && event.sourceOffsetMs > 100) source.stalledOpening = true;
    throw new Error(`素材“${event.assetName}”没能定位到 ${event.sourceOffsetMs} ms，最后的状态：${observed}${this.seekAdvice(event.sourceName)}`);
  }

  private async decodeToCursor(inputName: string, target: number, keyframe: number): Promise<void> {
    const { inputMuted } = await this.request(() => this.client.call('GetInputMute', { inputName }), '读取素材静音状态');
    const mute = (value: boolean) => this.request(() => this.client.call('SetInputMute', { inputName, inputMuted: value }), '设置定位时的素材静音');
    const action = (mediaAction: string) => this.request(() => this.client.call('TriggerMediaInputAction', { inputName, mediaAction }), '解码到指定位置');
    if (!inputMuted) await mute(true);
    try {
      const started = performance.now();
      await action('OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY');
      try {
        const deadline = performance.now() + target - keyframe + 2000;
        let state = await this.waitForState(inputName, 'OBS_MEDIA_STATE_PLAYING');
        for (;;) {
          if (state.mediaState !== 'OBS_MEDIA_STATE_PLAYING' || performance.now() >= deadline)
            throw new Error(`视频解码未到达所选位置${this.seekAdvice(inputName)}`);
          // OBS exposes the larger of the next audio and video timestamps. When
          // prefetched audio jumps ahead of elapsed playback, this cursor cannot
          // attest a video frame. Never use elapsed time to declare a frame ready.
          if (state.mediaCursor >= target - 18) {
            if (state.mediaCursor - keyframe > performance.now() - started + 100)
              throw new Error(`OBS 的声音读数提前了，无法确认视频画面已到 ${target} ms${this.seekAdvice(inputName)}`);
            break;
          }
          await new Promise<void>(resolve => setTimeout(resolve, Math.min(50, Math.max(5, target - state.mediaCursor - 18))));
          state = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '核对正在解码的位置');
        }
      } finally {
        await action('OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE');
        await this.waitForState(inputName, 'OBS_MEDIA_STATE_PAUSED');
      }
    } finally { if (!inputMuted) await mute(false); }
  }

  private async startLayout(event: ManagedMediaEvent, layer: string, retiring: string | undefined, held?: ReadonlyMap<string, string>): Promise<Requests> {
    if (event.deferSceneSwitch) return this.layoutLayers.includes(layer) ? this.layerRequests(this.layoutLayers, event.sourceName, retiring, held) : [];
    this.layoutLayers = [layer];
    return [...await this.layerRequests([layer], event.sourceName, retiring, held), ...this.muteOtherSources(layer)];
  }

  private muteOtherSources(sceneName: string): Parameters<OBSWebSocket['callBatch']>[0] {
    const requests: Parameters<OBSWebSocket['callBatch']>[0] = [];
    for (const inputName of this.active) {
      const source = this.prepared.get(inputName);
      if (!source || source.sceneName === sceneName || source.kind === 'image') continue;
      requests.push(
        { requestType: 'SetInputMute', requestData: { inputName, inputMuted: true } }
      );
    }
    return requests;
  }

  /** The sound of the clip each playing decoder in these scenes was started for. */
  private ownSound(scenes: ReadonlySet<string>): Parameters<OBSWebSocket['callBatch']>[0] {
    return [...this.active].flatMap(inputName => {
      const source = this.prepared.get(inputName), started = this.startedClips.get(inputName);
      return source && started && source.kind !== 'image' && scenes.has(source.sceneName)
        ? [{ requestType: 'SetInputMute' as const, requestData: { inputName, inputMuted: !started.audible } }] : [];
    });
  }

  /** What `decoder` needs for a clip's look (E16, the mapping in core `media-obs-transform.ts`), from the project and
   * what is kept on this machine only, never from what this session did before:
   * - a clip with a look: the project's look, unless the session knows the decoder has it. Before the console's first
   *   ever write to the material, its own look is read and kept on this machine (on disk before the write goes out). A
   *   clip with no crop of its own keeps the crop of the material's own look (E17);
   * - a clip without one: nothing when nothing is kept for the material (OBS's look as it is, as in 0.5.8); otherwise
   *   the kept own look, unless the session knows the decoder has it.
   * The opacity goes with it as the decoder's picture filter (`filterFor`). Only material decoders of ours are written;
   * audio has no picture. A look that cannot be worked out (reading the own look, keeping it, reading the canvas size, a
   * crop of a source whose size is not known) sends nothing and says why: the clip is still shown. */
  private async lookFor(decoder: string, transform: ManagedMediaEvent['transform'], sourceSize: ManagedMediaEvent['sourceSize'], point: LookPoint): Promise<Look> {
    const target = this.prepared.get(decoder);
    if (!target || target.kind === 'audio') return KEEP_LOOK;
    const current = this.looks.get(decoder), item = { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: target.sceneItemId };
    const edits = this.liveEdits.get(decoder) ?? 0, key = primaryDecoder(decoder);
    const set = (sceneItemTransform: Record<string, JsonValue>): Requests => [{ requestType: 'SetSceneItemTransform', requestData: { ...item, sceneItemTransform } }];
    const untrusted = this.untrusted.get(key);
    if (untrusted !== undefined) return { ...KEEP_LOOK, edits, problem: untrusted };
    try {
      let own = await this.ownLooks.read(key);
      if (!transform) {
        const filter = await this.filterFor(decoder, undefined, point);
        return !own || current === OWN_LOOK ? { ...KEEP_LOOK, edits, ...filter } : { requests: set(own), after: OWN_LOOK, edits, ...filter };
      }
      const presentation = obsMaterialPresentation(transform, await this.canvasSize(), sourceSize);
      if (!own) {
        const read = await this.request(() => this.client.call('GetSceneItemTransform', item), '读取素材在 OBS 里原来的样子');
        own = ownLookOf(read.sceneItemTransform);
        await this.ownLooks.keep(key, own);
      }
      const kept = own;
      const keptCrop = Object.fromEntries(CROP_FIELDS.flatMap(field => typeof kept[field] === 'number' ? [[field, kept[field]]] : []));
      const look: Record<string, JsonValue> = { ...presentation.sceneItemTransform, ...(presentation.sceneItemTransform.cropTop === undefined ? keptCrop : {}) }, after = JSON.stringify(look);
      const filter = await this.filterFor(decoder, presentation.filterSettings, point, presentation);
      return current === after ? { ...KEEP_LOOK, edits, ...filter } : { requests: set(look), after, edits, ...filter };
    } catch (error) {
      return { ...KEEP_LOOK, edits, problem: failureReason(error) };
    }
  }

  /** The decoder's picture filter for an opacity (0.5.9 E17; undefined: fully opaque, the filter off), from what OBS
   * has, as read on this connection (`filterPlan`). A decoder not read yet, or in doubt after a write of ours failed, is
   * read here first; on the way to showing a clip with no opacity it is read only after the show (`filterLater`), so a
   * read never holds such a clip up. An opacity the decoder's priming could not set is told by the clip's start or seek
   * that follows it, and not worked out again there. */
  private async filterFor(decoder: string, settings: ObsMaterialFilterSettings | undefined, point: LookPoint, layout: PictureLayout = {}): Promise<FilterLook> {
    const primed = point === 'late' ? this.filterProblems.get(decoder) : undefined;
    if (primed !== undefined) { this.filterProblems.delete(decoder); return { ...NO_FILTER, filterProblem: primed }; }
    let state = this.filterStates.get(decoder);
    if (state === undefined || state.kind === 'doubt') {
      if (point === 'late' && settings === undefined && !layout.split && !layout.texture && !layout.choreography?.length && !layout.particles && !layout.detail) return { ...NO_FILTER, filterLater: true };
      const doubt = state?.kind === 'doubt', unread = await this.readFilter(decoder);
      // Not red for a clip with no opacity on a decoder that was simply not read yet.
      if (unread !== null) return { ...NO_FILTER, filterProblem: layout.split || layout.texture || layout.choreography?.length || layout.particles || layout.detail ? { kind: layoutProblem(layout), reason: unread.reason } : settings !== undefined || doubt ? unread : null };
      state = this.filterStates.get(decoder);
      if (state === undefined || state.kind === 'doubt') return NO_FILTER;
    }
    const active = layout.choreography?.find(f => f.mode<8);
    if (!active) this.visionChecked.delete(decoder);
    // Read the native worker's result once per effect after it has had time to start.
    if (active && !this.danceMissing && active.elapsed>=350 && this.visionChecked.get(decoder)!==active.token) {
      this.visionChecked.set(decoder,active.token);
      const unread = await this.readFilter(decoder);
      if (unread) return { ...NO_FILTER, filterProblem: unread };
      const checked = this.filterStates.get(decoder);
      if (checked && checked.kind!=='doubt') state = checked;
      if (state.layout?.some(f => f.filterEnabled && layoutFilterKind(f.filterName)==='dance' &&
        f.filterSettings.token===active.token && Number(f.filterSettings.recognition)<0)) {
        const plan = this.filterPlan(decoder,state,settings,{ ...layout, choreography:layout.choreography?.filter(f=>f.mode>=8) });
        return {...plan, filterProblem:{kind:'dance', reason:'本机人物识别启动失败，请检查显卡和 OBS 视频组件。'}};
      }
    }
    return this.filterPlan(decoder, state, settings, layout);
  }

  private filterPlan(decoder: string, state: Exclude<FilterState, { kind: 'doubt' }>, settings: ObsMaterialFilterSettings | undefined, desired: PictureLayout = {}): FilterLook {
    let color = this.colorPlan(decoder, state, settings);
    // Keep restoring the base picture even when this installation lacks the
    // plugin. Do not issue a request that OBS already reported as unsupported.
    const missing = desired.choreography?.some(frame => isCardFrame(frame) ? this.cardsMissing : this.danceMissing);
    if (desired.choreography?.length && (missing || desired.choreography.length > 4)) {
      const reason = missing ? '请安装或更新 OBS 视频组件并重开 OBS。' : '同一画面最多同时使用四层舞台效果，请错开或移除一层。';
      desired = { ...desired };
      delete desired.choreography;
      color = { ...color, filterProblem: color.filterProblem ?? { kind: 'dance', reason } };
    }
    if (desired.particles && this.particleFilterMissing) {
      desired = { ...desired };
      delete desired.particles;
      color = { ...color, filterProblem: color.filterProblem ?? { kind: 'particles', reason: '当前 OBS 没有加载粒子滤镜' } };
    }
    if (!desired.split && !desired.texture && !desired.choreography?.length && !desired.particles && !desired.detail && !state.layout?.length) return color;
    try {
      const layout = planLayout(decoder, state.layout ?? [], desired, this.textureDirectory, state.kind === 'ours' ? state.index : undefined);
      const next = color.filterAfter ?? state;
      const created = layout.after.length - (state.layout?.length ?? 0);
      const filterAfter: FilterState = { ...next, layout: layout.after };
      if (filterAfter.kind === 'ours') filterAfter.index = layout.colorIndex ?? filterAfter.index + created;
      if (filterAfter.kind === 'absent') filterAfter.nextIndex = (filterAfter.nextIndex ?? 0) + created;
      // A failed particle/texture creation stops the OBS batch. Clear an old
      // transition's hue before that can happen. New color filters still go last.
      const filter = state.kind === 'ours' ? [...color.filter, ...layout.requests] : [...layout.requests, ...color.filter];
      return { ...color, filter, filterAfter };
    } catch (error) {
      return { ...color, filterProblem: { kind: layoutProblem(desired), reason: failureReason(error) },
        filterAfter: { ...(color.filterAfter ?? state), layout: state.layout ?? [] } };
    }
  }

  /** Only what it takes from what OBS has to the opacity the clip wants: our filter made when it is not there, switched
   * off (never removed) when the clip needs none, its settings written only when the opacity differs, switched on only
   * when it is off. A filter of that name the console did not make is never changed. */
  private colorPlan(decoder: string, state: Exclude<FilterState, { kind: 'doubt' }>, settings: ObsMaterialFilterSettings | undefined): FilterLook {
    const sourceName = decoder, filterName = PICTURE_FILTER_NAME;
    switch (state.kind) {
      case 'absent':
        return settings === undefined ? NO_FILTER : { ...NO_FILTER,
          filter: [{ requestType: 'CreateSourceFilter', requestData: { sourceName, filterName, filterKind: OBS_PICTURE_FILTER_KIND, filterSettings: settings } }],
          filterAfter: { kind: 'ours', index: state.nextIndex ?? 0, enabled: true, settings } };
      case 'foreign':
        return settings === undefined ? NO_FILTER : { ...NO_FILTER, filterProblem: { kind: 'foreign' } };
      case 'ours': {
        if (settings === undefined) return state.enabled ? { ...NO_FILTER,
          filter: [{ requestType: 'SetSourceFilterEnabled', requestData: { sourceName, filterName, filterEnabled: false } }],
          filterAfter: { ...state, enabled: false } } : NO_FILTER;
        const update = filterDelta(state.settings, settings);
        const filter: Requests = [
          ...(update ? [{ requestType: 'SetSourceFilterSettings' as const, requestData: { sourceName, filterName, filterSettings: update, overlay: true } }] : []),
          ...(!state.enabled ? [{ requestType: 'SetSourceFilterEnabled' as const, requestData: { sourceName, filterName, filterEnabled: true } }] : [])
        ];
        return filter.length ? { ...NO_FILTER, filter, filterAfter: { ...state, enabled: true, settings } } : NO_FILTER;
      }
    }
  }

  /** Reads what the decoder's own input has under the picture filter's name, into the session's book (0.5.9 E17).
   * Resolves with why it could not be read, or null; a failed read leaves the book as it was (not read, or in doubt),
   * so the next look reads it again. Not repeated here. */
  private async readFilter(decoder: string): Promise<{ kind: 'read'; reason: string } | null> {
    try {
      const list = filtersSchema.parse((await this.request(() => this.client.call('GetSourceFilterList', { sourceName: decoder }), '读取素材来源的滤镜')).filters);
      this.filterStates.set(decoder, filterStateOf(list));
      return null;
    } catch (error) {
      return { kind: 'read', reason: failureReason(error) };
    }
  }

  /** A clip with no opacity was shown before its decoder's filter was read: read it now and switch our filter off if it
   * is on. Red only when the read fails on a decoder in doubt after a write of ours, or the switch-off fails. */
  private async filterAfterShow(decoder: string): Promise<FilterProblem | null> {
    const doubt = this.filterStates.get(decoder)?.kind === 'doubt', unread = await this.readFilter(decoder);
    if (unread !== null) return doubt ? unread : null;
    const state = this.filterStates.get(decoder);
    if (state === undefined || state.kind === 'doubt') return null;
    return this.sendFilter(decoder, { ...KEEP_LOOK, ...this.filterPlan(decoder, state, undefined) });
  }

  /** Sends the picture filter part of a look in a batch of its own, ahead of the batch that shows the clip, so OBS
   * refusing it (a filter kind it does not know, a filter of ours removed by hand since it was read) never keeps the
   * clip off the picture. Resolves with why the opacity is not as the clip wants, or null. A write that fails or gets no
   * answer leaves the decoder in doubt: the next look on it reads it once and sends what it then needs. Not resent. */
  private async sendFilter(decoder: string, look: Look): Promise<FilterProblem | null> {
    if (!look.filter.length) return look.filterProblem;
    this.filterStates.set(decoder, { kind: 'doubt' });
    try { await this.batch(look.filter); }
    catch (error) {
      const failed = error instanceof MediaBatchError ? look.filter[error.executed] : undefined;
      for (const request of failed ? [failed] : look.filter) {
        const data = 'requestData' in request && request.requestData;
        const kind = data && 'filterName' in data && typeof data.filterName === 'string' && layoutFilterKind(data.filterName);
        if (kind) return { kind, reason: failureReason(error) };
      }
      return { kind: 'set', reason: failureReason(error) };
    }
    if (look.filterAfter !== null) this.filterStates.set(decoder, look.filterAfter);
    return look.filterProblem;
  }

  /** Sends a look on its own, for a decoder off air. */
  private async sendLook(decoder: string, look: Look): Promise<void> {
    if (!look.requests.length) return;
    this.looks.delete(decoder);
    await this.batch(look.requests);
    this.settleLook(decoder, look);
  }

  /** OBS carried the look out: the book says which one the decoder has, unless the live canvas moved it since. */
  private settleLook(decoder: string, look: Look): void {
    if (look.after === null || (this.liveEdits.get(decoder) ?? 0) !== look.edits) this.looks.delete(decoder);
    else this.looks.set(decoder, look.after);
  }

  /** The kept own look of this material decoder cannot be trusted this run (the store failed): `lookFor` says why. */
  private distrust(decoder: string, error: unknown): void {
    if (!this.untrusted.has(decoder)) this.untrusted.set(decoder, failureReason(error));
    this.looks.delete(decoder); this.looks.delete(`${decoder}${STANDBY_SUFFIX}`);
  }

  /** Live scene reads, inventory and the next material edit must agree after an OBS profile change. */
  observeCanvas(width: number, height: number): void {
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) this.canvas = { width, height };
  }

  invalidateCanvas(): void { this.canvas = null; }

  private async canvasSize(): Promise<{ width: number; height: number }> {
    if (!this.canvas) {
      const video = await this.request(() => this.client.call('GetVideoSettings'), '读取 OBS 画布尺寸');
      this.canvas = { width: video.baseWidth, height: video.baseHeight };
    }
    return this.canvas;
  }

  private async batch(requests: Parameters<OBSWebSocket['callBatch']>[0]): Promise<void> {
    const epoch = this.outputEpoch, revision = this.visibilityRevision, orderRevision = this.orderRevision;
    let results: Awaited<ReturnType<OBSWebSocket['callBatch']>>;
    try { results = await this.request(() => this.client.callBatch(requests, { executionType: 0, haltOnFailure: true }), '素材场景批量控制'); }
    catch (error) { this.invalidateLayout(); throw error; }
    // A hidden editor frame is no longer a candidate for this material. Keep program
    // decoders (covered clips play on) and reservations for pending editor seeks.
    for (let i = 0; i < results.length && results[i]!.requestStatus.result; i++) {
      const request = requests[i];
      if (request?.requestType === 'TriggerMediaInputAction') {
        const action = request.requestData;
        if (action && 'inputName' in action && typeof action.inputName === 'string') {
          if (action.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' && this.prepared.get(action.inputName)?.inputKind === 'ffmpeg_source')
            this.stoppingDecoders.set(action.inputName, performance.now());
          else this.stoppingDecoders.delete(action.inputName);
        }
      }
      if (request?.requestType !== 'SetSceneItemEnabled') continue;
      const data = request.requestData;
      if (!data || !('sceneItemEnabled' in data) || data.sceneItemEnabled || data.sceneName !== MANAGED_OBS_SCENE_NAME) continue;
      for (const name of this.active) {
        if (!this.startedClips.get(name)?.editor || this.prepared.get(name)?.sceneItemId !== data.sceneItemId) continue;
        this.active.delete(name);
        this.startedClips.delete(name);
        break;
      }
    }
    if (results.length !== requests.length || results.some(entry => !entry.requestStatus.result)) this.invalidateLayout();
    if (epoch === this.outputEpoch && this.outputItems) {
      for (const request of requests) {
        if (request.requestType !== 'SetSceneItemEnabled' && request.requestType !== 'SetSceneItemIndex') continue;
        const data = request.requestData;
        if (!data || !('sceneItemId' in data) || data.sceneName !== MANAGED_OBS_SCENE_NAME) continue;
        const item = this.outputItems.byId.get(data.sceneItemId);
        if (!item) continue;
        if ('sceneItemEnabled' in data && item.observed <= revision) setVisibility(this.outputItems, item, data.sceneItemEnabled);
        if ('sceneItemIndex' in data && orderRevision === this.orderRevision) {
          if (data.sceneItemIndex >= this.outputItems.order.length) { this.invalidateLayout(); break; }
          moveInOrder(this.outputItems.order, item, data.sceneItemIndex);
        }
      }
    }
    const failed = results.findIndex((result) => !result.requestStatus.result);
    const failure = results[failed];
    if (failure && !failure.requestStatus.result) throw new MediaBatchError(`${failure.requestType}：${failure.requestStatus.comment}`, failed);
    if (results.length !== requests.length) throw new MediaBatchError('OBS 素材控制响应不完整', results.length);
  }

  /** Sends one batch of a start or seek. The books follow what OBS executed: the previous
   * decoder retires once OBS ran the batch up to `retire.through` (its mute and
   * hide), and the starting decoder is on air (active, started for this clip, so
   * the drift check reaches it) once the request at index `reach` (its show) ran.
   * A request that was never sent changes nothing, so a failure never leaves two
   * decoders of one material on air in the books, nor one that OBS never showed.
   * A failure between the two leaves the material with no picture, and the error
   * says so. A primed decoder is played by the request at `play`: a failure after
   * its show and up to that leaves it on air paused on its first frame, and the
   * error says so. Nothing is sent again. */
  private async startBatch(requests: Parameters<OBSWebSocket['callBatch']>[0], event: ManagedMediaEvent, reach: number,
    retire?: { sourceName: string; through: number }, play?: number): Promise<void> {
    let executed = 0;
    try {
      await this.batch(requests);
      executed = requests.length;
    } catch (error) {
      if (error instanceof MediaBatchError) executed = error.executed;
      if (retire && executed >= retire.through && executed <= reach) {
        throw new Error(`上一段的画面已经退下，这一段的画面没能显示出来。原因：${failureReason(error)}。后面的素材照常播`);
      }
      if (play !== undefined && executed > play) {
        throw new Error(`已发送播放指令，但没能确认 OBS 切到输出场景。请检查 OBS 当前画面。原因：${failureReason(error)}`);
      }
      if (play !== undefined && executed > reach && executed <= play) {
        throw new Error(event.assetKind === 'audio' ? `这一段的声音没有播起来。原因：${failureReason(error)}。后面的素材照常播`
          : `这一段的画面停在第一帧，没有播起来。原因：${failureReason(error)}。后面的素材照常播`);
      }
      throw error;
    } finally {
      if (retire && executed >= retire.through) { this.active.delete(retire.sourceName); this.startedClips.delete(retire.sourceName); }
      if (executed > reach) { this.active.add(event.sourceName); this.startedClips.set(event.sourceName, { clipId: event.clipId, audible: event.embeddedAudioEnabled }); }
    }
  }

  private async stoppedBeforeReuse(inputName: string): Promise<MediaState | undefined> {
    const sent = this.stoppingDecoders.get(inputName);
    if (sent === undefined) return;
    this.stoppingDecoders.delete(inputName);
    if (this.openingDecoders.has(inputName) || performance.now() - sent >= 150) return;
    // STOPPED itself can be transient while the demuxer is still closing.
    // Drain only a recent STOP of this same input, never the whole show.
    await this.waitForMediaDispatch();
    return this.waitForState(inputName, 'OBS_MEDIA_STATE_PAUSED', false, true);
  }

  private async waitForState(inputName: string, expected: string, requirePresentedFrame = false, allowStopped = false): Promise<MediaState> {
    const deadline = performance.now() + 2000;
    do {
      const status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '确认素材实际状态');
      if (allowStopped && (status.mediaState === 'OBS_MEDIA_STATE_ENDED' || status.mediaState === 'OBS_MEDIA_STATE_STOPPED')) return status;
      if (status.mediaState === expected && (!requirePresentedFrame || hasMediaPosition(status.mediaCursor))) return status;
      if (status.mediaState === 'OBS_MEDIA_STATE_ERROR' || performance.now() >= deadline) throw new Error(`素材“${inputName}”未进入 ${expected}：OBS 状态 ${status.mediaState}，位置 ${status.mediaCursor} ms`);
      // Poll acknowledgement only: never resend a failed playback action.
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    } while (performance.now() < deadline);
    throw new Error(`等待素材状态超时：${inputName}`);
  }

  private nearVideoEnd(inputName: string, state: MediaState): boolean {
    return this.prepared.get(inputName)?.kind === 'video' && state.mediaState === 'OBS_MEDIA_STATE_PLAYING'
      && state.mediaDuration > 0 && state.mediaCursor > 0 && state.mediaDuration - state.mediaCursor <= MEDIA_START_LEAD_MS;
  }

  private atOpening(state: MediaState): boolean {
    return hasMediaPosition(state.mediaCursor) && state.mediaCursor <= 100;
  }

  private isEndTransition(state: MediaState, checkOpening: boolean): boolean {
    return state.mediaState === 'OBS_MEDIA_STATE_PLAYING' && (state.mediaCursor === 0 || (checkOpening && this.atOpening(state))
      || state.mediaDuration > 0 && state.mediaCursor >= state.mediaDuration - 1);
  }

  private async settleEndTransition(inputName: string, initial: MediaState, finishing: boolean): Promise<MediaState> {
    let state = initial;
    const deadline = performance.now() + 2000;
    // OBS 33 reports PLAYING at duration, then 0 and even 45 ms before ENDED.
    // Once the tail was observed, a rewound cursor alone cannot release a seek.
    while (finishing ? state.mediaState === 'OBS_MEDIA_STATE_PLAYING' : this.isEndTransition(state, true)) {
      await new Promise<void>(resolve => setTimeout(resolve, finishing ? 12 : 4));
      state = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '等待素材片尾解码状态确认');
      if (performance.now() >= deadline) throw new Error(`没能确认素材的解码状态：${inputName}`);
    }
    return state;
  }

  /** A newer plan moved the playing clip on this decoder, or trimmed its start (0.5.9 R9): put in step at `aligned`
   * where it plays, no restart. Nothing when the decoder no longer plays that clip. */
  async moveClip(event: ManagedMediaEvent, aligned: () => number): Promise<void> {
    await this.run(async () => {
      if (!this.active.has(event.sourceName) || this.startedClips.get(event.sourceName)?.clipId !== event.clipId) return;
      await this.alignPlayingClip(event.sourceName, aligned, MOVED_IN_STEP_MS);
    });
  }
  /** A newer plan changed the look of the clip on this decoder (0.5.9 R9; E16 position, size and rotation, E17 mirror,
   * crop and opacity): `lookFor`, then its opacity filter in a batch of its own and the scene item's transform in one
   * write, as when the decoder is primed. Only what differs from what the session knows goes out; the rules of
   * `lookFor` and `filterFor` hold (an untrusted material, a filter of that name that is not ours). Resolves with why it
   * could not be set, or null. */
  async relook(event: ManagedMediaEvent): Promise<string | null>;
  async relook(event: ManagedMediaEvent, preview: { path: string; allowed: () => void }): Promise<string | null | false>;
  async relook(event: ManagedMediaEvent, preview?: { path: string; allowed: () => void }): Promise<string | null | false> {
    return this.run(async () => {
      if (preview) {
        preview.allowed();
        const target = this.prepared.get(event.sourceName);
        if (event.phase !== 'start' || !target || target.kind === 'audio' || target.path !== preview.path ||
            target.sceneName !== event.sceneName || !this.active.has(event.sourceName) ||
            this.startedClips.get(event.sourceName)?.clipId !== event.clipId) {
          // The cursor may be over a material that is only preloaded, or has already left the picture.
          return false;
        }
      }
      const look = await this.lookFor(event.sourceName, event.transform, event.sourceSize, 'prime');
      preview?.allowed();
      const filterProblem = await this.sendFilter(event.sourceName, look);
      await this.sendLook(event.sourceName, look);
      return look.problem !== undefined ? lookFailure(event, look.problem) : filterProblem !== null ? opacityFailure(event, filterProblem) : null;
    });
  }

  /** Recovery rule B for a long-running clip: when OBS's cursor has drifted
   * from the music by more than the tolerance, reposition it in step. Returns
   * the drift that was corrected, or null when the clip was in step or is not
   * this decoder's playing clip. */
  /** `mayCorrect` is asked with a drift beyond the tolerance before anything is corrected: false
   * (the clip was corrected within the last minute, 0.5.9 R5) leaves the clip as it is. */
  /** A paused start's first reported position may be decode-ahead. A changed
   * reading or the clock reaching that position ends the exception permanently. */
  isStartupCursor(inputName: string, cursor: number): boolean {
    const started = this.startedClips.get(inputName);
    if (!started?.startup) return false;
    if (cursor === started.startup.cursor && performance.now() < started.startup.until) return true;
    delete started.startup;
    return false;
  }

  async correctDrift(event: ManagedMediaEvent, aligned: () => number, mayCorrect: (driftMs: number) => boolean = () => true): Promise<number | null> {
    return this.run(async () => {
      if (!this.active.has(event.sourceName) || this.startedClips.get(event.sourceName)?.clipId !== event.clipId) return null;
      let status = await this.request(() => this.client.call('GetMediaInputStatus', { inputName: event.sourceName }), '读取素材播放位置');
      if (status.mediaState !== 'OBS_MEDIA_STATE_PLAYING') return null;
      if (!hasMediaPosition(status.mediaCursor) && this.prepared.get(event.sourceName)?.inputKind === EXACT_OBS_VIDEO)
        status = await this.waitForState(event.sourceName, 'OBS_MEDIA_STATE_PLAYING', true);
      if (!hasMediaPosition(status.mediaCursor)) return null;
      if (this.isStartupCursor(event.sourceName, status.mediaCursor)) return null;
      const drift = Math.round(status.mediaCursor - aligned());
      if (Math.abs(drift) <= MEDIA_DRIFT_TOLERANCE_MS || !mayCorrect(drift)) return null;
      await this.alignPlayingClip(event.sourceName, aligned, MEDIA_DRIFT_TOLERANCE_MS);
      return drift;
    });
  }

  private async alignPlayingClip(inputName: string, aligned: () => number, tolerance: number): Promise<void> {
    const placed = await this.positionMedia(inputName, aligned, tolerance);
    if (placed && placed.lateMs > 100) throw new MediaOutOfStepError(`素材定位完成时音乐已往前播放了 ${Math.round(placed.lateMs)} ms${this.seekAdvice(inputName)}`);
  }

  /** The owned decoder chases the running music while it decodes the GOP. Its
   * cursor is -1 until it has handed a real video frame to OBS. */
  private async positionPlayingVideo(inputName: string, aligned: () => number, state: MediaState): Promise<{ lateMs: number }> {
    if (state.mediaState !== 'OBS_MEDIA_STATE_PLAYING') {
      await this.request(() => this.client.call('TriggerMediaInputAction', { inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' }), '继续播放素材');
      await this.waitForState(inputName, 'OBS_MEDIA_STATE_PLAYING');
    }
    const target = Math.max(0, Math.round(aligned()));
    await this.request(() => this.client.call('SetMediaInputCursor', { inputName, mediaCursor: target }), '按音乐定位正在播放的素材');
    await this.waitForSeekDispatch(inputName);
    let actual: MediaState;
    const deadline = performance.now() + 2000;
    do {
      actual = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '确认正在播放的素材位置');
      const drift = aligned() - actual.mediaCursor;
      if (actual.mediaState === 'OBS_MEDIA_STATE_PLAYING' && hasMediaPosition(actual.mediaCursor) && Math.abs(drift) <= 100)
        return { lateMs: Math.max(0, drift) };
      if (actual.mediaState !== 'OBS_MEDIA_STATE_PLAYING' || performance.now() >= deadline) break;
      await new Promise<void>(resolve => setTimeout(resolve, 16));
    } while (true);
    throw new MediaOutOfStepError(`播放中的素材没能跟上音乐：${inputName}，音乐位置 ${Math.round(aligned())} ms，OBS 实际在 ${actual.mediaCursor} ms`);
  }

  /** Starts the decoder in step with the music. `aligned` is the source position
   * the music is at now. The decoder is held paused on a frame slightly ahead
   * and started when the music reaches it, so seek and decode time do not leave
   * the picture behind. Returns null when the decoder was already in step, or
   * how late it was released when the seek settled after the music passed it. */
  private async positionMedia(inputName: string, aligned: () => number, inStepMs: number, restarted?: MediaState): Promise<{ lateMs: number } | null> {
    const status = restarted ?? await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '读取素材实际位置');
    // The output error budget is not a seek tolerance: a new clip at 100ms
    // must not reuse a stale zero cursor. A continuing clip is handled by the
    // session's active-clip check before reaching this method.
    // A decoder already running in step (a fresh restart from zero, the same
    // clip returning from under a camera) is left alone; pausing it would stutter.
    if (status.mediaState === 'OBS_MEDIA_STATE_PLAYING' && hasMediaPosition(status.mediaCursor) && Math.abs(status.mediaCursor - aligned()) <= inStepMs) return null;
    let cursor = status.mediaState === 'OBS_MEDIA_STATE_PAUSED' && hasMediaPosition(status.mediaCursor)
      && status.mediaCursor >= aligned() - 1 && status.mediaCursor <= aligned() + MEDIA_START_LEAD_MS ? status.mediaCursor : null;
    if (cursor === null) {
      if (this.prepared.get(inputName)?.inputKind === EXACT_OBS_VIDEO) return this.positionPlayingVideo(inputName, aligned, status);
      if (status.mediaState === 'OBS_MEDIA_STATE_PLAYING') {
        await this.request(() => this.client.call('TriggerMediaInputAction', { inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' }), '暂停解码后精确定位');
        // OBS dispatches media controls on its task queue. The RPC reply does
        // not acknowledge the decoder pause, which must precede a paused seek.
        await this.waitForState(inputName, 'OBS_MEDIA_STATE_PAUSED');
      }
      const target = Math.round(aligned() + MEDIA_START_LEAD_MS);
      await this.setPausedCursor(inputName, target);
      const deadline = performance.now() + 2000;
      let actual: number | null = null;
      do {
        const result = await this.request(() => this.client.call('GetMediaInputStatus', { inputName }), '确认素材定位');
        actual = result.mediaCursor;
        if (result.mediaState === 'OBS_MEDIA_STATE_PAUSED' && hasMediaPosition(actual)
          && actual >= target && actual <= target + 100) { cursor = actual; break; }
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      } while (performance.now() < deadline);
      if (cursor === null) throw new Error(`素材没有定位到位：${inputName}，目标 ${target} ms，OBS 实际在 ${actual ?? '未知'} ms${this.seekAdvice(inputName)}`);
    }
    const hold = cursor - aligned();
    if (hold > 0) await new Promise<void>((resolve) => setTimeout(resolve, hold));
    const lateMs = Math.max(0, aligned() - cursor);
    await this.request(() => this.client.call('TriggerMediaInputAction', { inputName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' }), '定位确认后继续素材');
    return { lateMs };
  }
}
