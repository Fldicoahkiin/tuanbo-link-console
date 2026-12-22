import type { OBSWebSocket } from 'obs-websocket-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { danceLayers, danceFrames, CAMERA_LOOK_PREFIX, MANAGED_OBS_SCENE_NAME, materialSceneNames, type ManagedMediaEvent } from '@tb/core/link';
import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, type LinkMediaAsset } from '@tb/schema';
import { MediaOnAirError, MediaOutOfStepError, ObsMediaScenes, failureReason } from './obs-media-scenes';

const asset: LinkMediaAsset = { id: 'clip', name: '舞蹈.mp4', kind: 'video', folderId: null, relativePath: 'assets/dance.mp4', sha256: 'a'.repeat(64), byteLength: 10 };
const names = materialSceneNames('project', asset);
const event: ManagedMediaEvent = { ...names, id: 'start', phase: 'start', frameNumber: 194, itemId: 'song', clipId: 'clip', layerId: 'layer', layerIndex: 0, layerCount: 1, assetId: asset.id, assetName: asset.name, assetKind: 'video', relativePath: asset.relativePath, sourceOffsetMs: 2300, embeddedAudioEnabled: false };

/** `aheadOnPlay`: OBS's transient cursor right after PLAY, reported ahead of the decoder. */
function fixture(resetOnSceneSwitch = false, startsNearOrigin = false, aheadOnPlay = 0, created?: (name: string, id: number) => void) {
  const calls: Array<{ requestType: string; requestData?: unknown }> = [];
  const responses = new Map<string, unknown>([
    ['GetSceneList', { scenes: [] }], ['CreateInput', { sceneItemId: 1 }],
    ['GetVideoSettings', { baseWidth: 1080, baseHeight: 1920 }],
    ['GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 1080, sourceHeight: 1920 } }],
    ['GetSourceScreenshot', { imageData: 'data:image/png;base64,test' }],

  ]);
  let mediaState = 'OBS_MEDIA_STATE_STOPPED';
  let sceneSwitches = 0;
  let mediaCursor = startsNearOrigin ? 33 : 2300;
  let pendingCursor: number | undefined;
  let deferSeek = false;
  let deferPause = false;
  const setMediaState = (state: string, cursor: number): void => { mediaState = state; mediaCursor = cursor; };
  const apply = (data: unknown): void => {
    if (typeof data !== 'object' || data === null) return;
    if ('mediaCursor' in data && typeof data.mediaCursor === 'number') {
      if (!deferSeek) mediaCursor = data.mediaCursor;
      else pendingCursor = data.mediaCursor;
    }
    if (!('mediaAction' in data)) return;
    if (deferPause && data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE') return;
    if (data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART') mediaCursor = 0;
    mediaState = data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' ? 'OBS_MEDIA_STATE_PAUSED' : 'OBS_MEDIA_STATE_PLAYING';
    if (data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY') mediaCursor += aheadOnPlay;
    if (mediaState === 'OBS_MEDIA_STATE_PLAYING' && pendingCursor !== undefined) {
      mediaCursor = pendingCursor; pendingCursor = undefined;
    }
  };
  const items = new Map<string, { sourceName: string; sceneItemId: number; sceneItemIndex: number; sceneItemEnabled: boolean }>();
  const nested = new Map<string, typeof items>();
  const stored = new Map<string, unknown>();
  const sceneNames = new Set<string>();
  function inventory(type: string, data: unknown): unknown {
    const values: Record<string, unknown> = data !== null && typeof data === 'object' ? { ...data } : {};
    const response = responses.get(type);
    if (type === 'GetSceneList') {
      const given = response as { scenes: { sceneName: string }[] };
      return { scenes: [...new Set([...sceneNames, ...given.scenes.map(scene => scene.sceneName)])].map(sceneName => ({ sceneName, sceneUuid: sceneName })) };
    }
    const parent = String(values.sceneName);
    if (parent.startsWith(CAMERA_LOOK_PREFIX) && !nested.has(parent)) nested.set(parent, new Map());
    const children = nested.get(parent) ?? items;
    if (type === 'GetSceneItemList') {
      const given = response as { sceneItems: { sourceName: string; sceneItemId: number; sceneItemIndex?: number; sceneItemEnabled?: boolean }[] } | undefined;
      const rows = new Map(children);
      for (const row of given?.sceneItems ?? []) rows.set(row.sourceName, {
        sceneItemIndex: rows.size, sceneItemEnabled: false, ...rows.get(row.sourceName), ...row });
      return { sceneItems: [...rows.values()].map(item => ({ ...item, sourceUuid: item.sourceName })) };
    }
    if (type === 'CreateScene') { sceneNames.add(String(values.sceneName)); return { sceneUuid: values.sceneName }; }
    if (type === 'CreateInput' || type === 'CreateSceneItem') {
      const sourceName = String(values.inputName ?? values.sourceName), sceneItemId = children.size + 1;
      children.set(sourceName, { sourceName, sceneItemId, sceneItemIndex: children.size, sceneItemEnabled: values.sceneItemEnabled === true });
      if (type === 'CreateInput' && created) { created(sourceName, sceneItemId); return { sceneItemId, inputUuid: sourceName }; }
      return { sceneItemId };
    }
    if (type === 'GetPersistentData') return { slotValue: stored.get(String(values.slotName)) ?? null };
    if (type === 'SetPersistentData') stored.set(String(values.slotName), values.slotValue);
    if (type === 'SetSceneItemEnabled') {
      const item = [...items.values()].find(entry => entry.sceneItemId === values.sceneItemId);
      if (item) item.sceneItemEnabled = values.sceneItemEnabled === true;
    }
    return response;
  }
  const client = {
    call: (requestType: string, requestData?: unknown) => { calls.push({ requestType, requestData }); apply(requestData); return Promise.resolve(inventory(requestType, requestData) ?? (requestType === 'GetMediaInputStatus' ? { mediaState, mediaCursor, mediaDuration: 5000 } : {})); },
    callBatch: (batch: Array<{ requestType: string; requestData?: unknown }>) => {
      if (batch.some((entry) => entry.requestType === 'SetCurrentProgramScene')) sceneSwitches += 1;
      if (resetOnSceneSwitch && sceneSwitches === 2) responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: 0 });
      calls.push(...batch); batch.forEach(entry => { inventory(entry.requestType, entry.requestData); apply(entry.requestData); }); return Promise.resolve(batch.map(({ requestType }) => ({ requestType, requestStatus: { result: true, code: 100 } })));
    }
  };
  return { client, calls, responses, setMediaState, deferSeek: () => { deferSeek = true; }, deferPause: () => { deferPause = true; }, scenes: new ObsMediaScenes(client as unknown as OBSWebSocket, (operation) => operation(), (operation) => operation()) };
}

function seekTargets(calls: Array<{ requestType: string; requestData?: unknown }>): number[] {
  return calls.flatMap(call => call.requestType === 'SetMediaInputCursor' && typeof call.requestData === 'object' && call.requestData !== null
    && 'mediaCursor' in call.requestData && typeof call.requestData.mediaCursor === 'number' ? [call.requestData.mediaCursor] : []);
}
/** Under fake timers, lets a start pass its hold until the music reaches the seeked frame. */
async function held<T>(operation: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(400); return operation;
}

describe('批量准备和连续切换自有来源', () => {
  const output = MANAGED_OBS_SCENE_NAME;
  const image: LinkMediaAsset = { ...asset, kind: 'image', name: '背景.png', relativePath: 'assets/back.png' };
  const picture = { ...event, ...materialSceneNames('project', image), assetKind: image.kind, assetName: image.name, relativePath: image.relativePath };
  const path = 'C:/back.png';
  const program = { currentProgramSceneName: output, currentProgramSceneUuid: output };

  it.each([true, false])('512 张图的创建事件先到=%s，准备阶段只读一次清单，开播前必须读回全部图层', async early => {
    const { scenes, calls } = fixture(false, false, 0, (name, id) => {
      if (early) scenes.observeCreated(output, name, id, name);
    });
    const files = Array.from({ length: 512 }, (_, i) => ({ ...image, id: 'file-' + i, sha256: i.toString(16).padStart(64, '0') }));
    for (let start = 0; start < files.length; start += 4) {
      await Promise.all(files.slice(start, start + 4).map(async (file, offset) => {
        await scenes.prepare('project', file, path);
        const { sourceName } = materialSceneNames('project', file);
        if (!early) scenes.observeCreated(output, sourceName, start + offset + 1, sourceName);
      }));
    }
    const reads = () => calls.filter(row => row.requestType === 'GetSceneItemList').length;
    expect(calls.filter(row => row.requestType === 'CreateInput')).toHaveLength(files.length);
    expect(reads()).toBe(1);
    await scenes.prepareOutputLayout();
    await scenes.prepareOutputLayout();
    expect(reads()).toBe(2);
    scenes.observeCreated(output, '外部来源', 700, 'other');
    await scenes.prepareOutputLayout();
    expect(reads()).toBe(3);
  });

  it.each(['身份不符', '两个编号', '集合已换'])('拒绝交错到达的创建回执，%s', async reason => {
    const { scenes, calls } = fixture(false, false, 0, (name, id) => {
      if (reason === '集合已换') { scenes.clear(); return; }
      if (reason === '两个编号') scenes.observeCreated(output, name, id + 1, name);
      scenes.observeCreated(output, name, id, reason === '身份不符' ? 'other' : name);
      scenes.invalidateLayout();
    });
    await expect(scenes.prepare('project', image, path)).rejects.toThrow(/已作废|与读回的来源不一致/);
    expect(calls.some(row => row.requestType === 'SetSceneItemTransform' || row.requestType === 'SetPersistentData')).toBe(false);
  });

  it.each([true, false])('旧画面需要保留=%s，只有仍可能遮挡新画面才调整顺序', async keep => {
    const { scenes, calls } = fixture();
    const other = { ...image, id: 'other', name: '上一张.png' };
    const earlier = { ...picture, ...materialSceneNames('project', other), assetId: other.id, assetName: other.name };
    await scenes.prepare('project', image, path);
    await scenes.prepare('project', other, path);
    await scenes.execute(earlier, path);
    calls.length = 0;
    await scenes.execute(picture, path, undefined, 'stop', keep ? new Map([[earlier.sourceName, path]]) : undefined);
    expect(calls.filter(row => row.requestType === 'SetSceneItemIndex')).toHaveLength(keep ? 1 : 0);
    expect(calls.filter(row => row.requestType === 'SetSceneItemEnabled')).toHaveLength(keep ? 1 : 2);
  });

  it('只在正式画面和输出编号都读回一致时省去重复选择，切走后和读回中途变化都重选', async () => {
    const { scenes, calls, responses, client } = fixture();
    scenes.configureLocalProgramRead(true);
    await scenes.prepare('project', image, path);
    const switchCount = () => calls.filter(row => row.requestType === 'SetCurrentProgramScene').length;
    const cut = () => scenes.execute(picture, path);
    await cut();
    expect(switchCount()).toBe(1);
    responses.set('GetCurrentProgramScene', program);
    await cut();
    expect(switchCount()).toBe(1);
    expect(calls.filter(row => row.requestType === 'SetSceneItemEnabled' && (row.requestData as { sceneItemEnabled: boolean }).sceneItemEnabled)).toHaveLength(2);
    responses.set('GetCurrentProgramScene', { ...program, currentProgramSceneName: '机位', currentPreviewSceneName: output });
    await cut();
    responses.set('GetCurrentProgramScene', { ...program, currentProgramSceneUuid: 'other' });
    await cut();
    expect(switchCount()).toBe(3);
    responses.set('GetCurrentProgramScene', program);
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => {
      if (type === 'GetCurrentProgramScene') scenes.programChanged();
      return call(type, data);
    });
    await cut();
    expect(switchCount()).toBe(4);
    scenes.configureLocalProgramRead(false);
    calls.length = 0;
    await cut();
    expect(switchCount()).toBe(1);
    expect(calls.some(row => row.requestType === 'GetCurrentProgramScene')).toBe(false);
  });
});

describe('素材独立场景播放', () => {
  it('重复准备同一预备来源复用图层清单，仍核对每次的文件和激活重播设置', async () => {
    const { scenes, responses, calls } = fixture();
    const standby = names.sourceName + '·预备';
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: standby, sceneItemId: 2 }] });
    scenes.invalidateLayout();
    const settings = { local_file: 'C:/dance.mp4', hw_decode: true, restart_on_activate: true, close_when_inactive: false, looping: false };
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: settings });
    responses.set('GetSourceFilterList', { filters: [] });
    calls.length = 0;
    await scenes.prepareStandby(names.sourceName);
    settings.restart_on_activate = false;
    await scenes.prepareStandby(names.sourceName);
    expect(calls.filter(entry => entry.requestType === 'GetSceneItemList')).toHaveLength(1);
    expect(calls.filter(entry => entry.requestType === 'GetInputSettings')).toHaveLength(4);
    expect(calls.filter(entry => entry.requestType === 'SetInputSettings')).toEqual([{
      requestType: 'SetInputSettings', requestData: { inputName: standby, inputSettings: { ...settings }, overlay: true }
    }]);
  });
  it('预备来源重复时拒绝改动，避免选中另一个同名来源', async () => {
    const { scenes, client, responses, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', hw_decode: true } });
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => type === 'GetSceneItemList'
      ? Promise.resolve({ sceneItems: [2, 3].map(sceneItemId => ({ sourceName: names.sourceName + '·预备', sceneItemId,
        sceneItemEnabled: false, sceneItemIndex: sceneItemId - 2 })) })
      : call(type, data));
    scenes.invalidateLayout();
    calls.length = 0;
    await expect(scenes.prepareStandby(names.sourceName)).rejects.toThrow('多个同名素材');
    expect(calls.some(entry => entry.requestType.startsWith('Set') || entry.requestType === 'CreateInput')).toBe(false);
  });
  it('切换场景集合后，旧的场景清单不能在新集合创建输出', async () => {
    const { scenes, client, calls } = fixture();
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementationOnce((type, data) => {
      const result = call(type, data);
      return result.then(value => { scenes.clear(); return value; });
    });
    await expect(scenes.ensureOutput()).rejects.toThrow('已更换');
    expect(calls.some(entry => entry.requestType === 'CreateScene')).toBe(false);
    await scenes.ensureOutput();
    expect(calls.filter(entry => entry.requestType === 'CreateScene')).toHaveLength(1);
  });
  it('同一集合里的来源刚被删除，旧列表不能用于修改来源，新的读取仍有效', async () => {
    const { scenes, client, calls } = fixture();
    await scenes.ensureOutput();
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementationOnce(async (type, data) => {
      const response = await call(type, data);
      scenes.invalidateLayout();
      return response;
    });
    calls.length = 0;
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('来源已变化');
    expect(calls.map(entry => entry.requestType)).toEqual(['GetSceneItemList']);
    await scenes.prepareOutputLayout();
    expect(calls.map(entry => entry.requestType)).toEqual(['GetSceneItemList', 'GetSceneItemList']);
  });
  it('同一批并行准备三轨共用的视频时，主来源只创建一次', async () => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSourceFilterList', { filters: [] });
    const tracks = [names.sceneName, ...['b', 'c'].map(id => `${names.sceneName}·轨道·${id}`)];
    await Promise.all(tracks.map(sceneName => scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/dance.mp4', [],
      { sceneName, sourceName: `${sceneName}·来源` })));
    expect(calls.filter(call => call.requestType === 'CreateInput')).toHaveLength(3);
    expect(calls.filter(call => call.requestType === 'SetSceneItemTransform')).toHaveLength(5);
  });
  it('本机只改时间线图层时核对正式输出，首次、手动切走、显式选场景或远程仍要选择', async () => {
    const { scenes, calls, responses } = fixture();
    const stack = '团播联动台·叠加·联排';
    const program = { currentProgramSceneName: MANAGED_OBS_SCENE_NAME, currentProgramSceneUuid: MANAGED_OBS_SCENE_NAME };
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位' }, { sceneName: '备机' }] });
    await scenes.prepareComposition(stack, ['机位', '备机']);
    scenes.configureLocalProgramRead(true);
    responses.set('GetCurrentProgramScene', program);
    const switches = () => calls.filter(row => row.requestType === 'SetCurrentProgramScene').length;
    await scenes.compose(stack, ['机位'], undefined, true);
    expect(switches()).toBe(1);
    await scenes.compose(stack, ['备机'], undefined, true);
    expect(switches()).toBe(1);
    expect(calls.filter(row => row.requestType === 'SetSceneItemEnabled')).toHaveLength(3);
    await scenes.compose(stack, ['备机']);
    expect(switches()).toBe(2);
    responses.set('GetCurrentProgramScene', { ...program, currentProgramSceneUuid: 'other' });
    await scenes.compose(stack, ['机位'], undefined, true);
    expect(switches()).toBe(3);
    scenes.configureLocalProgramRead(false);
    responses.set('GetCurrentProgramScene', program);
    await scenes.compose(stack, ['备机'], undefined, true);
    expect(switches()).toBe(4);
  });
  it('显隐事件不重读所有来源，批量请求在途时的最新读回优先，未知编号重新核对', async () => {
    const { scenes, calls, responses, client } = fixture();
    const output = '团播联动台·叠加·显隐';
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位' }] });
    await scenes.prepareComposition(output, ['机位']);
    calls.length = 0;
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementationOnce(requests => {
      scenes.observeVisibility(1, false);
      return batch(requests);
    });
    await scenes.compose(output, ['机位']);
    await scenes.compose(output, ['机位']);
    scenes.observeVisibility(1, true);
    await scenes.compose(output, ['机位']);
    expect(calls.filter(call => call.requestType === 'SetSceneItemEnabled')).toHaveLength(2);
    expect(calls.some(call => call.requestType === 'GetSceneItemList')).toBe(false);
    scenes.observeVisibility(999, true);
    await scenes.compose(output, ['机位']);
    expect(calls.filter(call => call.requestType === 'GetSceneItemList')).toHaveLength(1);
  });

  it('重排事件按编号和位置核对，在途回执不能覆盖新顺序，残缺或重复的事件重新读取', async () => {
    const { scenes, client, calls, responses } = fixture();
    const output = '团播联动台·叠加·换序';
    responses.set('GetSceneList', { scenes: [{ sceneName: '甲' }, { sceneName: '乙' }] });
    await scenes.prepareComposition(output, ['甲', '乙']);
    const order = [{ sceneItemId: 1, sceneItemIndex: 0 }, { sceneItemId: 2, sceneItemIndex: 1 }];
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementationOnce(requests => {
      scenes.observeOrder([...order].reverse());
      return batch(requests);
    });
    await scenes.compose(output, ['甲', '乙']);
    calls.length = 0;
    await scenes.compose(output, ['乙', '甲']);
    expect(calls.map(call => call.requestType)).toEqual(['SetCurrentProgramScene']);
    for (const rows of [order.slice(1), [order[0]!, order[0]!], [order[0]!, { sceneItemId: 2, sceneItemIndex: 0 }],
      [order[0]!, { sceneItemId: 9, sceneItemIndex: 1 }]]) {
      calls.length = 0;
      scenes.observeOrder(rows);
      await scenes.prepareOutputLayout();
      expect(calls.map(call => call.requestType)).toEqual(['GetSceneItemList']);
    }
  });
  it('图层换序与逐项移动结果相同，隐藏来源保持相对次序，重复切换不重排', async () => {
    const { scenes, calls, client, responses } = fixture();
    const output = '团播联动台·叠加·交错';
    const names = Array.from({ length: 16 }, (_, i) => '机位-' + i);
    const order = names.map((_, i) => i + 1);
    responses.set('GetSceneList', { scenes: names.map(sceneName => ({ sceneName })) });
    await scenes.prepareComposition(output, names);
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementation(requests => {
      for (const request of requests) if (request.requestType === 'SetSceneItemIndex') {
        const { sceneItemId, sceneItemIndex } = request.requestData as { sceneItemId: number; sceneItemIndex: number };
        order.splice(order.indexOf(sceneItemId), 1);
        order.splice(sceneItemIndex, 0, sceneItemId);
      }
      return batch(requests);
    });
    for (let cut = 0; cut < 64; cut++) {
      const visible = Array.from({ length: 2 + cut % 7 }, (_, i) => 1 + (cut * 3 + i * 5) % names.length);
      const wanted = visible.map(id => names[id - 1]!);
      const hidden = order.filter(id => !visible.includes(id));
      // Independent quadratic reference for the minimum move count.
      const lengths: number[] = [];
      for (const id of visible) {
        const before = order.indexOf(id);
        lengths.push(1 + Math.max(0, ...lengths.filter((_, j) => order.indexOf(visible[j]!) > before)));
      }
      await scenes.compose(output, wanted);
      expect(calls.filter(row => row.requestType === 'SetSceneItemIndex')).toHaveLength(visible.length - Math.max(...lengths));
      expect(order.filter(id => visible.includes(id)).reverse()).toEqual(visible);
      expect(order.filter(id => !visible.includes(id))).toEqual(hidden);
      calls.length = 0;
      await scenes.compose(output, wanted);
      expect(calls.map(call => call.requestType)).toEqual(['SetCurrentProgramScene']);
      calls.length = 0;
    }
  });

  it('分批准备已有素材共读一次输出列表，每个来源仍核对设置，列表变化后重新核对', async () => {
    const { scenes, calls, responses } = fixture();
    const assets = Array.from({ length: 128 }, (_, i) => ({ ...asset, id: 'asset' + i, name: i + '.png', kind: 'image' as const }));
    const sceneItems = assets.map((file, i) => ({ sourceName: materialSceneNames('project', file).sourceName, sceneItemId: i + 1 }));
    responses.set('GetSceneItemList', { sceneItems });
    responses.set('GetInputSettings', { inputKind: 'image_source', inputSettings: { file: 'C:/overlay.png', unload: false } });
    responses.set('GetSourceFilterList', { filters: [] });
    for (let offset = 0; offset < assets.length; offset += 8) {
      await Promise.all(assets.slice(offset, offset + 8).map(file => scenes.prepare('project', file, 'C:/overlay.png')));
    }
    expect(calls.filter(call => call.requestType === 'GetInputSettings')).toHaveLength(128);
    expect(calls.filter(call => call.requestType === 'GetSceneList')).toHaveLength(1);
    expect(calls.filter(call => call.requestType === 'GetSceneItemList')).toHaveLength(1);
    expect(calls.filter(call => call.requestType === 'SetPersistentData')).toHaveLength(128);
    scenes.invalidateLayout();
    responses.set('GetSceneItemList', { sceneItems: sceneItems.slice(1) });
    await scenes.prepare('project', assets[0]!, 'C:/overlay.png');
    expect(calls.filter(call => call.requestType === 'CreateInput')).toHaveLength(1);
  });
  it.each([[1, 1, 0, 1], [1, 2, 0, 0], [1, 2, 0, 2]])('清单编号或顺序不可信时不按错误的编号操作素材 %s/%s/%s/%s', async (a, b, first, second) => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSceneItemList', { sceneItems: [
      { sourceName: names.sourceName, sceneItemId: a, sceneItemIndex: first },
      { sourceName: '操作员的来源', sceneItemId: b, sceneItemIndex: second }
    ] });
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4' } });
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('场景项');
    expect(calls.some(call => call.requestType.startsWith('Set') || call.requestType === 'CreateInput')).toBe(false);
  });
  it('清单里同名来源出现两次时，不写入任何一个来源', async () => {
    const { scenes, client, calls } = fixture();
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => type === 'GetSceneItemList'
      ? Promise.resolve({ sceneItems: [1, 2].map(sceneItemId => ({ sourceName: names.sourceName, sceneItemId,
        sceneItemIndex: sceneItemId - 1, sceneItemEnabled: false })) }) : call(type, data));
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('多个同名素材');
    expect(calls.some(entry => entry.requestType.startsWith('Set') || entry.requestType === 'CreateInput')).toBe(false);
  });
  it('OBS 读回已加载原片定位后，仅新视频和其预备来源使用新类型，音频仍用原有来源', async () => {
    const { scenes, calls, responses } = fixture();
    scenes.configureInputKinds(['image_source', 'ffmpeg_source', 'tblink_media_source']);
    responses.set('GetSourceFilterList', { filters: [] });
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'tblink_media_source',
      inputSettings: { local_file: 'C:/dance.mp4', hw_decode: true } });
    await scenes.prepareStandby(names.sourceName);
    await scenes.prepare('project', { ...asset, id: 'audio', kind: 'audio' }, 'C:/sound.wav');
    expect(calls.filter(call => call.requestType === 'CreateInput').map(call => call.requestData)).toMatchObject([
      { inputKind: 'tblink_media_source' }, { inputKind: 'tblink_media_source' }, { inputKind: 'ffmpeg_source' }
    ]);
  });
  // The music clock is performance.now() and this fixture's cursor does not run. On the real clock a busy
  // runner fires the start's hold late and ages the music past the frame before the check (Windows CI,
  // 2026-11-01 and 2026-11-11: about 2608 against 2500). Every test here runs on a clock that moves in
  // 20 ms steps only when the event loop is free; a test that steps time itself installs its own.
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 20 }); });
  afterEach(() => { vi.useRealTimers(); });
  it.each([true, false])('预备解码器只接受已核验的同素材旧缓存，拒绝其他文件（自有=%s）', async owned => {
    const { scenes, client, calls, responses } = fixture();
    const currentCache = 'C:/cache/new-hash.mkv', oldCache = 'C:/cache/old-hash.mkv';
    const standby = `${names.sourceName}·预备`;
    await scenes.prepare('project', asset, 'C:/dance.mp4', currentCache, [oldCache]);
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: standby, sceneItemId: 2 }] });
    scenes.invalidateLayout();
    responses.set('GetSourceFilterList', { filters: [] });
    const original = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => {
      const result = original(type, data);
      if (type !== 'GetInputSettings') return result;
      const primary = typeof data === 'object' && data !== null && 'inputName' in data && data.inputName === names.sourceName;
      return result.then(() => ({ inputKind: 'ffmpeg_source', inputSettings: {
        local_file: primary ? currentCache : owned ? oldCache : 'C:/unrelated.mp4', hw_decode: primary
      } }));
    });
    calls.length = 0;
    if (owned) {
      await expect(scenes.prepareStandby(names.sourceName)).resolves.toBe(standby);
      expect(calls).toContainEqual({ requestType: 'SetInputSettings', requestData: { inputName: standby,
        inputSettings: { local_file: currentCache, hw_decode: true, restart_on_activate: false, close_when_inactive: false, looping: false }, overlay: true } });
      expect(calls.some(call => call.requestType === 'SetCurrentProgramScene' || call.requestType.startsWith('Remove'))).toBe(false);
    } else {
      await expect(scenes.prepareStandby(names.sourceName)).rejects.toThrow('其他来源占用');
      expect(calls.some(call => call.requestType.startsWith('Set') || call.requestType === 'CreateInput')).toBe(false);
    }
  });
  it('重复准备同一预备来源复用图层清单，仍核对每次的文件和激活重播设置', async () => {
    const { scenes, responses, calls } = fixture();
    const standby = names.sourceName + '·预备';
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: standby, sceneItemId: 2 }] });
    scenes.invalidateLayout();
    const settings = { local_file: 'C:/dance.mp4', hw_decode: true, restart_on_activate: true, close_when_inactive: false, looping: false };
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: settings });
    responses.set('GetSourceFilterList', { filters: [] });
    calls.length = 0;
    await scenes.prepareStandby(names.sourceName);
    settings.restart_on_activate = false;
    await scenes.prepareStandby(names.sourceName);
    expect(calls.filter(entry => entry.requestType === 'GetSceneItemList')).toHaveLength(1);
    expect(calls.filter(entry => entry.requestType === 'GetInputSettings')).toHaveLength(4);
    expect(calls.filter(entry => entry.requestType === 'SetInputSettings')).toEqual([{
      requestType: 'SetInputSettings', requestData: { inputName: standby, inputSettings: { ...settings }, overlay: true }
    }]);
  });
  it('预备来源重复时拒绝改动，避免选中另一个同名来源', async () => {
    const { scenes, client, responses, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', hw_decode: true } });
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => type === 'GetSceneItemList'
      ? Promise.resolve({ sceneItems: [2, 3].map(sceneItemId => ({ sourceName: names.sourceName + '·预备', sceneItemId,
        sceneItemEnabled: false, sceneItemIndex: sceneItemId - 2 })) })
      : call(type, data));
    scenes.invalidateLayout();
    calls.length = 0;
    await expect(scenes.prepareStandby(names.sourceName)).rejects.toThrow('多个同名素材');
    expect(calls.some(entry => entry.requestType.startsWith('Set') || entry.requestType === 'CreateInput')).toBe(false);
  });
  it('切换场景集合后，旧的场景清单不能在新集合创建输出', async () => {
    const { scenes, client, calls } = fixture();
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementationOnce((type, data) => {
      const result = call(type, data);
      return result.then(value => { scenes.clear(); return value; });
    });
    await expect(scenes.ensureOutput()).rejects.toThrow('已更换');
    expect(calls.some(entry => entry.requestType === 'CreateScene')).toBe(false);
    await scenes.ensureOutput();
    expect(calls.filter(entry => entry.requestType === 'CreateScene')).toHaveLength(1);
  });
  it('同一批并行准备三轨共用的视频时，主来源只创建一次', async () => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSourceFilterList', { filters: [] });
    const tracks = [names.sceneName, ...['b', 'c'].map(id => `${names.sceneName}·轨道·${id}`)];
    await Promise.all(tracks.map(sceneName => scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/dance.mp4', [],
      { sceneName, sourceName: `${sceneName}·来源` })));
    expect(calls.filter(call => call.requestType === 'CreateInput')).toHaveLength(3);
    expect(calls.filter(call => call.requestType === 'SetSceneItemTransform')).toHaveLength(5);
  });
  it('同素材第二轨创建独立来源，复制原有画面滤镜，单独定位不会改变第一轨播放位置', async () => {
    const { scenes, calls, responses, setMediaState } = fixture();
    responses.set('GetSourceFilterList', { filters: [] });
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const sceneName = `${names.sceneName}·轨道·abc`;
    const second = { sceneName, sourceName: `${sceneName}·来源` };
    await scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/dance.mp4', [], second);
    expect(calls.filter(call => call.requestType === 'CreateInput').map(call => call.requestData)).toEqual(expect.arrayContaining([
      expect.objectContaining({ inputName: names.sourceName }), expect.objectContaining({ inputName: second.sourceName })
    ]));
    calls.length = 0;
    const native = vi.fn<(name: string, position: number) => Promise<void>>().mockImplementation((_name, position) => { setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve(); });
    await scenes.seek({ ...event, ...second }, 'C:/dance.mp4', native);
    expect(native).toHaveBeenCalledWith(second.sourceName, 2300);
    expect(calls.some(call => call.requestType === 'SetMediaInputCursor' && JSON.stringify(call.requestData).includes(names.sourceName))).toBe(false);
  });
  it('近期复用的素材只暂停、静音和隐藏；正式清理仍发送停止', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4', undefined, 'pause');
    expect(calls).toEqual([
      { requestType: 'TriggerMediaInputAction', requestData: { inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' } },
      { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } },
      { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: false } }
    ]);
    calls.length = 0;
    await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4');
    expect(calls[0]).toEqual({ requestType: 'TriggerMediaInputAction', requestData: { inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } });
  });
  it('预备来源复制画面与滤镜，仅写同一素材的非活动解码器；碰撞拒绝覆盖', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const standby = `${names.sourceName}·预备`;
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', hw_decode: false } });
    responses.set('GetSceneItemList', { sceneItems: [] });
    responses.set('GetSourceFilterList', { filters: [{ filterName: '颜色', filterKind: 'color_filter_v2', filterIndex: 0, filterEnabled: true, filterSettings: { brightness: 0.1 } }] });
    calls.length = 0;
    await expect(scenes.prepareStandby(names.sourceName)).resolves.toBe(standby);
    expect(calls).toContainEqual({ requestType: 'SetSourceFilterSettings', requestData: { sourceName: standby, filterName: '颜色', filterSettings: { brightness: 0.1 }, overlay: false } });
    expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
    expect(calls).toContainEqual({ requestType: 'SetInputMute', requestData: { inputName: standby, inputMuted: true } });
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: standby, sceneItemId: '无效' }] });
    scenes.invalidateLayout();
    calls.length = 0;
    await expect(scenes.prepareStandby(names.sourceName)).rejects.toThrow('身份无效');
    expect(calls.some(call => call.requestType.startsWith('Set') || call.requestType === 'CreateInput')).toBe(false);
  });

  it('预备必须完成原生定位与纹理读取，失败不能作为已就绪输入直接播放', async () => {
    const { scenes, responses, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetSourceScreenshot', { imageData: '' });
    await expect(scenes.prime(event, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 2300); return Promise.resolve(); })).rejects.toThrow('可用画面');
    calls.length = 0;
    await expect(scenes.execute(event, 'C:/dance.mp4')).rejects.toThrow('素材还没准备好');
    expect(calls).toEqual([]);
  });
  it('暂停指令返回但 OBS 仍播放时不能提前定位，也不重复发送暂停', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState, deferPause } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4'); await held(scenes.execute(event, 'C:/dance.mp4'));
      calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 50); deferPause();
      // A new clip of the same source: its stale cursor is never taken as in step.
      const execution = scenes.execute({ ...event, clipId: 'next', sourceOffsetMs: 100, deferSceneSwitch: true }, 'C:/dance.mp4');
      await vi.advanceTimersByTimeAsync(40);
      expect(calls.filter(call => call.requestType === 'SetMediaInputCursor')).toHaveLength(0);
      expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toHaveLength(1);
      setMediaState('OBS_MEDIA_STATE_PAUSED', 50);
      await vi.advanceTimersByTimeAsync(20); await held(execution);
      expect(calls.filter(call => call.requestType === 'SetMediaInputCursor')).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it('新片段的 100ms 起点不能被旧零点或异步定位应答冒充', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState, deferSeek } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 50); deferSeek();
      let completed = false;
      const execution = scenes.execute({ ...event, clipId: 'next', sourceOffsetMs: 100, deferSceneSwitch: true }, 'C:/dance.mp4')
        .then(() => { completed = true; });
      await vi.advanceTimersByTimeAsync(20);
      expect(completed).toBe(false);
      // Seek lands one lead ahead of the music-aligned 100 ms start.
      expect(calls.filter(call => call.requestType === 'SetMediaInputCursor').map(call => call.requestData))
        .toEqual([{ inputName: names.sourceName, mediaCursor: 300 }]);
      setMediaState('OBS_MEDIA_STATE_PAUSED', 320);
      await vi.advanceTimersByTimeAsync(20); await held(execution);
      expect(completed).toBe(true);
      expect(calls.filter(call => call.requestType === 'SetMediaInputCursor')).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it('片尾游标先归零、状态后变 ENDED 时等重置结束才重播定位，不能把定位发给已失效解码器', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4'); await held(scenes.execute(event, 'C:/dance.mp4'));
      calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 0);
      const execution = scenes.execute({ ...event, clipId: 'next', sourceOffsetMs: 100, deferSceneSwitch: true }, 'C:/dance.mp4');
      await vi.advanceTimersByTimeAsync(12);
      expect(calls.some(call => call.requestType === 'SetMediaInputCursor' || call.requestType === 'TriggerMediaInputAction')).toBe(false);
      setMediaState('OBS_MEDIA_STATE_ENDED', 0);
      await vi.advanceTimersByTimeAsync(4); await held(execution);
      expect(calls.filter(call => call.requestType === 'SetMediaInputCursor')).toHaveLength(1);
      expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction').map(call => call.requestData))
        .toContainEqual({ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' });
    } finally { vi.useRealTimers(); }
  });
  it('准备阶段建好后续机位，正式切换不再查询目录或创建来源', async () => {
    const { scenes, calls, responses, client } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位1' }, { sceneName: '机位2' }] });
    const output = '团播联动台·叠加·预备';
    await scenes.prepareComposition(output, [names.sceneName, '机位1'], ['机位1', '机位2']);
    expect(calls.filter(call => call.requestType === 'CreateSceneItem')).toHaveLength(2);
    calls.length = 0;
    const batches = vi.spyOn(client, 'callBatch');
    await scenes.compose(output, [names.sceneName, '机位2']);
    expect(batches).toHaveBeenCalledOnce();
    expect(calls.some(call => ['GetSceneList', 'GetSceneItemList', 'CreateSceneItem'].includes(call.requestType))).toBe(false);
    expect(calls.filter(call => call.requestType === 'SetSceneItemEnabled')).toHaveLength(2);
    expect(calls.at(-1)?.requestType).toBe('SetCurrentProgramScene');
  });

  it('叠加批次部分失败不记录成功布局，明确再次执行时重新读取而不自动重试', async () => {
    const { scenes, calls, responses, client } = fixture();
    const output = '团播联动台·叠加·失败';
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位1' }, { sceneName: '机位2' }, { sceneName: output }] });
    responses.set('GetSceneItemList', { sceneItems: [] }); responses.set('CreateSceneItem', { sceneItemId: 3 });
    await scenes.prepareComposition(output, ['机位1'], ['机位2']);
    calls.length = 0;
    const batches = vi.spyOn(client, 'callBatch').mockResolvedValueOnce([
      { requestType: 'SetSceneItemEnabled', requestStatus: { result: false, code: 500 } }
    ]);
    await expect(scenes.compose(output, ['机位2'])).rejects.toThrow('SetSceneItemEnabled');
    expect(batches).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
    await scenes.compose(output, ['机位2']);
    expect(calls.some(call => call.requestType === 'GetSceneItemList')).toBe(true);
    expect(calls.at(-1)?.requestType).toBe('SetCurrentProgramScene');
  });

  it('显隐事件不重读所有来源，批量请求在途时的最新读回优先，未知编号重新核对', async () => {
    const { scenes, calls, responses, client } = fixture();
    const output = '团播联动台·叠加·显隐';
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位' }] });
    await scenes.prepareComposition(output, ['机位']);
    calls.length = 0;
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementationOnce(requests => {
      scenes.observeVisibility(1, false);
      return batch(requests);
    });
    await scenes.compose(output, ['机位']);
    await scenes.compose(output, ['机位']);
    scenes.observeVisibility(1, true);
    await scenes.compose(output, ['机位']);
    expect(calls.filter(call => call.requestType === 'SetSceneItemEnabled')).toHaveLength(2);
    expect(calls.some(call => call.requestType === 'GetSceneItemList')).toBe(false);
    scenes.observeVisibility(999, true);
    await scenes.compose(output, ['机位']);
    expect(calls.filter(call => call.requestType === 'GetSceneItemList')).toHaveLength(1);
  });

  it('重排事件按编号和位置核对，在途回执不能覆盖新顺序，残缺或重复的事件重新读取', async () => {
    const { scenes, client, calls, responses } = fixture();
    const output = '团播联动台·叠加·换序';
    responses.set('GetSceneList', { scenes: [{ sceneName: '甲' }, { sceneName: '乙' }] });
    await scenes.prepareComposition(output, ['甲', '乙']);
    const order = [{ sceneItemId: 1, sceneItemIndex: 0 }, { sceneItemId: 2, sceneItemIndex: 1 }];
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementationOnce(requests => {
      scenes.observeOrder([...order].reverse());
      return batch(requests);
    });
    await scenes.compose(output, ['甲', '乙']);
    calls.length = 0;
    await scenes.compose(output, ['乙', '甲']);
    expect(calls.map(call => call.requestType)).toEqual(['SetCurrentProgramScene']);
    for (const rows of [order.slice(1), [order[0]!, order[0]!], [order[0]!, { sceneItemId: 2, sceneItemIndex: 0 }],
      [order[0]!, { sceneItemId: 9, sceneItemIndex: 1 }]]) {
      calls.length = 0;
      scenes.observeOrder(rows);
      await scenes.prepareOutputLayout();
      expect(calls.map(call => call.requestType)).toEqual(['GetSceneItemList']);
    }
  });
  it('四视频四图片被机位覆盖和恢复时保持相对顺序，不重复提交图层排序；真正换序仍正确', async () => {
    const { scenes, calls, responses, client } = fixture();
    const output = '团播联动台·叠加·负载';
    const media = ['视频1', '视频2', '视频3', '视频4'];
    const images = ['图片1', '图片2', '图片3', '图片4'];
    const layers = [...images, ...media];
    const order = ['机位1', '机位2', ...[...layers].reverse()];
    const ids = new Map(order.map((name, index) => [name, index + 1]));
    responses.set('GetSceneList', { scenes: [output, ...order].map(sceneName => ({ sceneName })) });
    responses.set('GetSceneItemList', { sceneItems: order.map((sourceName, sceneItemIndex) => ({
      sourceName, sceneItemId: ids.get(sourceName), sceneItemIndex, sceneItemEnabled: layers.includes(sourceName)
    })).reverse() }); // The response array itself is not the stacking order.
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => {
      if (type === 'GetPersistentData' && data && typeof data === 'object' && 'slotName' in data)
        return Promise.resolve({ slotValue: ids.get(String(data.slotName).split('.').at(-1) ?? '') });
      return call(type, data);
    });
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementation(requests => {
      for (const request of requests) {
        if (request.requestType !== 'SetSceneItemIndex') continue;
        const data = request.requestData as { sceneItemId: number; sceneItemIndex: number };
        const from = order.findIndex(name => ids.get(name) === data.sceneItemId);
        const [name] = order.splice(from, 1); order.splice(data.sceneItemIndex, 0, name!);
      }
      return batch(requests);
    });
    await scenes.prepareComposition(output, layers, ['机位1', '机位2']);
    calls.length = 0;
    for (let index = 0; index < 8; index++) {
      const visible = [...images, `机位${index % 2 + 1}`];
      await scenes.compose(output, visible);
      expect(order.filter(name => visible.includes(name)).reverse()).toEqual(visible);
      await scenes.compose(output, layers);
      expect(order.filter(name => layers.includes(name)).reverse()).toEqual(layers);
    }
    expect(calls.filter(call => call.requestType === 'SetSceneItemIndex')).toHaveLength(0);
    expect(calls.filter(call => call.requestType === 'SetCurrentProgramScene')).toHaveLength(16);
    const changed = [...layers].reverse();
    await scenes.compose(output, changed);
    expect(calls.some(call => call.requestType === 'SetSceneItemIndex')).toBe(true);
    expect(order.filter(name => changed.includes(name)).reverse()).toEqual(changed);
  });

  it('图层换序与逐项移动结果相同，隐藏来源保持相对次序，重复切换不重排', async () => {
    const { scenes, calls, client, responses } = fixture();
    const output = '团播联动台·叠加·交错';
    const names = Array.from({ length: 16 }, (_, i) => '机位-' + i);
    const order = names.map((_, i) => i + 1);
    responses.set('GetSceneList', { scenes: names.map(sceneName => ({ sceneName })) });
    await scenes.prepareComposition(output, names);
    const batch = client.callBatch;
    vi.spyOn(client, 'callBatch').mockImplementation(requests => {
      for (const request of requests) if (request.requestType === 'SetSceneItemIndex') {
        const { sceneItemId, sceneItemIndex } = request.requestData as { sceneItemId: number; sceneItemIndex: number };
        order.splice(order.indexOf(sceneItemId), 1);
        order.splice(sceneItemIndex, 0, sceneItemId);
      }
      return batch(requests);
    });
    for (let cut = 0; cut < 64; cut++) {
      const visible = Array.from({ length: 2 + cut % 7 }, (_, i) => 1 + (cut * 3 + i * 5) % names.length);
      const wanted = visible.map(id => names[id - 1]!);
      const hidden = order.filter(id => !visible.includes(id));
      await scenes.compose(output, wanted);
      expect(order.filter(id => visible.includes(id)).reverse()).toEqual(visible);
      expect(order.filter(id => !visible.includes(id))).toEqual(hidden);
      calls.length = 0;
      await scenes.compose(output, wanted);
      expect(calls.map(call => call.requestType)).toEqual(['SetCurrentProgramScene']);
    }
  });

  it('每次明确选择叠加场景都发送切换，重复布局仍不重建图层', async () => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位1' }, { sceneName: '机位2' }] });
    responses.set('GetSceneItemList', { sceneItems: [] }); responses.set('CreateSceneItem', { sceneItemId: 3 });
    const output = '团播联动台·叠加·回读';
    await scenes.prepareComposition(output, ['机位1'], ['机位2']);
    calls.length = 0;
    await scenes.compose(output, ['机位2']);
    expect(calls.some(call => call.requestType === 'SetSceneItemEnabled')).toBe(true);
    expect(calls.filter(call => call.requestType === 'SetCurrentProgramScene')).toHaveLength(1);
    calls.length = 0;
    await scenes.compose(output, ['机位2']);
    expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }]);
    scenes.clear(); calls.length = 0;
    await scenes.switchScene(output);
    expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }]);
  });

  it('已经活动的同来源片段从零重用只定位，不停止或重建解码器', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.execute(event, 'C:/dance.mp4');
    calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 4500);
    await scenes.execute({ ...event, id: 'adjacent', clipId: 'next', sourceOffsetMs: 0, deferSceneSwitch: true }, 'C:/dance.mp4');
    expect(calls.some(call => call.requestType === 'SetMediaInputCursor')).toBe(true);
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction').map(call => call.requestData))
      .not.toContainEqual({ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' });
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction').map(call => call.requestData))
      .not.toContainEqual({ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' });
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction').map(call => call.requestData))
      .toContainEqual({ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' });
  });

  it('图片在节目准备时解码，节目释放后只卸载本次自有图片', async () => {
    const { scenes, calls } = fixture(), image = { ...asset, kind: 'image' as const, relativePath: 'assets/overlay.png' };
    const target = materialSceneNames('project', image);
    await scenes.prepare('project', image, 'C:/overlay.png');
    expect(calls.find(call => call.requestType === 'CreateInput')?.requestData).toMatchObject({ inputSettings: { unload: false } });
    calls.length = 0; await scenes.releaseImages([target.sourceName]);
    expect(calls).toEqual([
      { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: false } },
      { requestType: 'SetInputSettings', requestData: { inputName: target.sourceName, inputSettings: { unload: true }, overlay: true } }
    ]);
    calls.length = 0; await scenes.releaseImages(['用户图片']); expect(calls).toEqual([]);
  });
  it('保留当前节目时也保留同一素材的预备来源，切片不需要重新建来源', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', hw_decode: true } });
    responses.set('GetSourceFilterList', { filters: [] });
    await scenes.prepareStandby(names.sourceName);
    calls.length = 0;
    await scenes.cleanupUnusedMaterials([names.sourceName]);
    expect(calls.filter(entry => entry.requestType === 'RemoveInput')).toEqual([]);
  });
  it('旧会话退出时不能删除已经被下一首接手播放的同名来源', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.execute(event, 'C:/dance.mp4');
    calls.length = 0;
    await scenes.removeMaterials([names.sourceName]);
    expect(calls.filter(entry => entry.requestType === 'RemoveInput')).toEqual([]);
    expect(scenes.isActive(names.sourceName)).toBe(true);
  });
  it('同一素材换歌和重播时旧清理让路，空闲后只回收不再需要的来源', async () => {
    vi.useFakeTimers();
    const { scenes, calls, responses } = fixture();
    const first = Symbol(), second = Symbol(), selection = Symbol(), failure = vi.fn();
    scenes.beginMaterialUse(first);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', hw_decode: true } });
    responses.set('GetSourceFilterList', { filters: [] });
    const standby = await scenes.prepareStandby(names.sourceName);
    const other = { ...asset, id: 'other', name: 'other.mp4' };
    await scenes.prepare('project', other, 'C:/other.mp4');
    calls.length = 0;
    scenes.finishMaterialUse(first, [standby], failure);
    scenes.beginMaterialUse(second);
    scenes.finishMaterialUse(first, [], failure);
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls).toEqual([]);
    scenes.beginMaterialUse(selection);
    scenes.finishMaterialUse(selection, [names.sourceName], failure);
    scenes.finishMaterialUse(second, [], failure);
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls.filter(entry => entry.requestType === 'RemoveInput').map(entry => entry.requestData)).toEqual([
      { inputName: materialSceneNames('project', other).sourceName }
    ]);
    expect(failure).not.toHaveBeenCalled();
  });
  it('清理还在读取 OBS 时重播，过期清单没有删除权限', async () => {
    vi.useFakeTimers();
    const { scenes, calls, client } = fixture();
    const owner = Symbol(), failure = vi.fn();
    scenes.beginMaterialUse(owner);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    scenes.invalidateLayout();
    let resume!: () => void;
    const waiting = new Promise<void>(resolve => { resume = resolve; });
    const original = client.call;
    vi.spyOn(client, 'call').mockImplementation(async (type, data) => {
      if (type === 'GetSceneItemList') await waiting;
      return original(type, data);
    });
    scenes.finishMaterialUse(owner, [], failure);
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.call).toHaveBeenCalledWith('GetSceneItemList', expect.anything());
    scenes.beginMaterialUse(Symbol());
    resume();
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.some(entry => entry.requestType === 'RemoveInput')).toBe(false);
    expect(failure).not.toHaveBeenCalled();
  });
  it('闲置来源移除失败只报告一次，其他素材仍能直接起播', async () => {
    vi.useFakeTimers();
    const { scenes, client } = fixture();
    const owner = Symbol(), failure = vi.fn();
    scenes.beginMaterialUse(owner);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.prepare('project', { ...asset, id: 'other', name: 'other.mp4' }, 'C:/other.mp4');
    vi.spyOn(client, 'callBatch').mockRejectedValueOnce(new Error('OBS 拒绝清理'));
    scenes.finishMaterialUse(owner, [names.sourceName], failure);
    await vi.advanceTimersByTimeAsync(3000);
    expect(failure).toHaveBeenCalledTimes(1);
    scenes.beginMaterialUse(owner);
    await held(scenes.execute(event, 'C:/dance.mp4'));
    expect(scenes.isActive(names.sourceName)).toBe(true);
  });
  it('空闲时清理旧的联动台素材来源，不碰用户来源', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    await scenes.cleanupUnusedMaterials();
    expect(calls).toContainEqual({ requestType: 'RemoveInput', requestData: { inputName: names.sourceName } });
    expect(calls.some(call => call.requestType === 'RemoveInput' && call.requestData && typeof call.requestData === 'object'
      && 'inputName' in call.requestData && call.requestData.inputName === '用户来源')).toBe(false);

    const current = fixture();
    await current.scenes.prepare('project', asset, 'C:/dance.mp4');
    current.calls.length = 0;
    await current.scenes.cleanupUnusedMaterials([names.sourceName]);
    expect(current.calls.some(call => call.requestType === 'RemoveInput')).toBe(false);
  });
  it('清理大量旧素材时使用有上限的批量请求', async () => {
    const { scenes, client, calls } = fixture();
    const files = Array.from({ length: 130 }, (_, index) => ({ ...asset, id: `old-${index}`, name: `old-${index}.mp4` }));
    for (const file of files) await scenes.prepare('project', file, 'C:/dance.mp4');
    calls.length = 0;
    const batches = vi.spyOn(client, 'callBatch');
    await scenes.cleanupUnusedMaterials();
    expect(batches.mock.calls.map(([entries]) => entries.length)).toEqual([64, 64, 2]);
    expect(batches.mock.calls.flatMap(([entries]) => entries).every(entry => entry.requestType === 'RemoveInput')).toBe(true);
  });
  it('结束当前节目时只移除当前会话的素材，不影响已预载的下一首', async () => {
    const { scenes, calls } = fixture();
    const current = { ...asset, id: 'current', name: 'current.mp4' };
    const next = { ...asset, id: 'next', name: 'next.mp4' };
    await scenes.prepare('project', current, 'C:/current.mp4');
    await scenes.prepare('project', next, 'C:/next.mp4');
    const currentName = materialSceneNames('project', current).sourceName;
    const nextName = materialSceneNames('project', next).sourceName;
    calls.length = 0;
    await scenes.removeMaterials([currentName, `${currentName}·预备`]);
    expect(calls).toContainEqual({ requestType: 'RemoveInput', requestData: { inputName: currentName } });
    expect(calls).not.toContainEqual({ requestType: 'RemoveInput', requestData: { inputName: nextName } });
  });
  it('后台预载清理保留当前正在播放的素材', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.execute(event, 'C:/dance.mp4');
    calls.length = 0;
    await scenes.cleanupUnusedMaterials();
    expect(calls.some(call => call.requestType === 'RemoveInput')).toBe(false);
  });
  it.each([false, true])('停歌时分批释放图片，下一首已重新接手的同名来源不再卸载（原先在画面上 %s）', async shown => {
    const { scenes, client, calls, responses } = fixture();
    const images = Array.from({ length: 72 }, (_, i) => ({ ...asset, kind: 'image' as const, id: String(i), name: i + '.png' }));
    for (const file of images) await scenes.prepare('project', file, 'C:/overlay.png');
    const sources = images.map(file => materialSceneNames('project', file).sourceName);
    if (shown) await scenes.execute({ ...event, ...materialSceneNames('project', images[71]!), assetKind: 'image' }, 'C:/overlay.png');
    const batch = client.callBatch;
    responses.set('GetInputSettings', { inputKind: 'image_source', inputSettings: { file: 'C:/overlay.png', unload: false } });
    const batches = vi.spyOn(client, 'callBatch').mockImplementationOnce(async entries => {
      const result = await batch(entries);
      await scenes.prepare('project', images[71]!, 'C:/overlay.png');
      return result;
    });
    calls.length = 0;
    await scenes.releaseImages([...sources, sources[0]!]);
    expect(batches.mock.calls.every(([entries]) => entries.length <= 64)).toBe(true);
    expect(calls.filter(call => call.requestType === 'SetInputSettings').map(call => call.requestData))
      .toEqual(sources.slice(0, -1).map(inputName => ({ inputName, inputSettings: { unload: true }, overlay: true })));
  });
  it('开场素材提前静音解码并停在零点，正式启动只继续且核对播放状态', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const opening = { ...event, sourceOffsetMs: 0, deferSceneSwitch: true };
    await scenes.prime(opening, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 0); return Promise.resolve(); });
    expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
    calls.length = 0; await scenes.execute({ ...opening, sourceOffsetMs: 33 }, 'C:/dance.mp4');
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction').map(call => call.requestData))
      .toEqual([{ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' }]);
    expect(calls.some(call => call.requestType === 'SetMediaInputCursor')).toBe(false);
    expect(calls.at(-1)?.requestType).toBe('GetMediaInputStatus');
  });

  it.each([false, true])('切场景阻塞 600 ms，预热解码器在同批里跟着音乐走，保留原声选择=%s', async sound => {
    vi.useFakeTimers();
    try {
      const { scenes, client, calls, setMediaState } = fixture();
      const file = 'C:/dance.mp4';
      await scenes.prepare('project', asset, file);
      await scenes.prime(event, file, () => {
        setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs);
        return Promise.resolve();
      });
      const execute = client.callBatch;
      const send = vi.spyOn(client, 'callBatch').mockImplementation(async batch => {
        const results: Awaited<ReturnType<typeof execute>> = [];
        let playing = false;
        for (const step of batch) {
          if (step.requestType === 'TriggerMediaInputAction') playing = true;
          if (step.requestType === 'SetCurrentProgramScene') {
            vi.advanceTimersByTime(600);
            if (playing) setMediaState('OBS_MEDIA_STATE_PLAYING', event.sourceOffsetMs + 600);
          }
          results.push(...await execute([step]));
        }
        return results;
      });
      calls.length = 0;
      await scenes.execute({ ...event, embeddedAudioEnabled: sound }, file);
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]![0]).toEqual([
        { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: true } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: !sound } },
        { requestType: 'TriggerMediaInputAction', requestData: { inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' } },
        { requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }
      ]);
      expect(calls.at(-1)?.requestType).toBe('GetMediaInputStatus');
    } finally { vi.useRealTimers(); }
  });

  it.each(['TriggerMediaInputAction', 'SetCurrentProgramScene'])('预热后 %s 失败只报一次，区分没播起来和切场景失败，停止时仍可清理', async failed => {
    const { scenes, client, setMediaState, calls } = fixture();
    const file = 'C:/dance.mp4';
    await scenes.prepare('project', asset, file);
    await scenes.prime(event, file, () => {
      setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs);
      return Promise.resolve();
    });
    const execute = client.callBatch;
    const send = vi.spyOn(client, 'callBatch').mockImplementationOnce(async batch => {
      const through = batch.findIndex(step => step.requestType === failed);
      expect(through).toBeGreaterThan(0);
      return [...await execute(batch.slice(0, through)), { requestType: failed, requestStatus: { result: false, code: 500 } }];
    });
    calls.length = 0;
    await expect(scenes.execute(event, file)).rejects.toThrow(failed === 'TriggerMediaInputAction' ? /停在第一帧/ : /没能确认 OBS 切到输出场景/);
    expect(send).toHaveBeenCalledOnce();
    expect(scenes.isActive(names.sourceName)).toBe(true);
    expect(calls.filter(row => row.requestType === 'TriggerMediaInputAction')).toHaveLength(failed === 'TriggerMediaInputAction' ? 0 : 1);
    await scenes.execute({ ...event, phase: 'stop' }, file);
    expect(scenes.isActive(names.sourceName)).toBe(false);
  });

  it('预热素材在 PLAY 前已核对位置；PLAY 后 OBS 报告的超前游标不判为失败', async () => {
    const { scenes, setMediaState } = fixture(false, false, 500);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const opening = { ...event, sourceOffsetMs: 0, deferSceneSwitch: true };
    await scenes.prime(opening, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 0); return Promise.resolve(); });
    await expect(scenes.execute({ ...opening, sourceOffsetMs: 23 }, 'C:/dance.mp4')).resolves.toBeUndefined();
  });
  it('预热素材 PLAY 后 OBS 报它比音乐落后 250 ms：报位置对不上（新开播的按 100 ms 核对，300 ms 的容差只给已经在画面上播着这一段的解码器），它仍算在画面上', async () => {
    const { scenes, setMediaState } = fixture(false, false, -250);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const opening = { ...event, sourceOffsetMs: 1000, deferSceneSwitch: true };
    await scenes.prime(opening, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 1000); return Promise.resolve(); });
    const starting = scenes.execute({ ...opening, sourceOffsetMs: 1023 }, 'C:/dance.mp4');
    await expect(starting).rejects.toThrow(/^切场景后素材位置对不上：舞蹈\.mp4，按音乐应该在 10\d\d ms，OBS 实际在 750 ms$/);
    await expect(starting).rejects.toBeInstanceOf(MediaOutOfStepError);
    expect(scenes.isActive(names.sourceName)).toBe(true);
  });
  it.each([['晚到 600 ms', 600, 0], ['在 OBS 里被改过位置', 0, 2000]])('预热素材位置对不上（%s）：照常切到素材场景，按音乐位置定位后再播放，不报错（2026-11-09 不能漏切）', async (_case, offset, moved) => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      const opening = { ...event, sourceOffsetMs: 0 };
      await scenes.prime(opening, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 0); return Promise.resolve(); }); calls.length = 0;
      if (moved) setMediaState('OBS_MEDIA_STATE_PAUSED', moved);
      await expect(held(scenes.execute({ ...opening, sourceOffsetMs: offset }, 'C:/dance.mp4'))).resolves.toBeUndefined();
      const actions = calls.map(call => JSON.stringify(call.requestData));
      const switched = calls.findIndex(call => call.requestType === 'SetCurrentProgramScene');
      const restart = actions.findIndex(action => action.includes('ACTION_RESTART'));
      expect(switched).toBeGreaterThanOrEqual(0);
      // Starting from the file's beginning, the scene is switched first and the decoder restarted.
      if (!offset) { expect(restart).toBeGreaterThan(switched); expect(seekTargets(calls)).toEqual([]); return; }
      // Late, the decoder paused on its prepared frame is located from there, never restarted at the file's beginning.
      const seek = calls.findIndex(call => call.requestType === 'SetMediaInputCursor');
      expect(restart).toBe(-1); expect(seek).toBeGreaterThan(switched);
      expect(seekTargets(calls)).toHaveLength(1); expect(seekTargets(calls)[0]).toBeGreaterThan(offset);
      expect(actions.map(action => action.includes('ACTION_PLAY')).lastIndexOf(true)).toBeGreaterThan(seek);
    } finally { vi.useRealTimers(); }
  });
  it('已成功停止的预备素材不在统一清理时再次停止，其他预备目标仍须清理', async () => {
    const { scenes, calls, setMediaState } = fixture();
    const second = { ...asset, id: 'next-video', name: '下一段' };
    const secondEvent = { ...event, ...materialSceneNames('project', second), assetId: second.id };
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.prepare('project', second, 'C:/dance.mp4');
    for (const target of [event, secondEvent]) await scenes.prime(target, 'C:/dance.mp4', () => {
      setMediaState('OBS_MEDIA_STATE_PAUSED', target.sourceOffsetMs); return Promise.resolve();
    });
    calls.length = 0;
    await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4');
    await scenes.releasePrimed([event.sourceName, secondEvent.sourceName]);
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toEqual([
      { requestType: 'TriggerMediaInputAction', requestData: { inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } },
      { requestType: 'TriggerMediaInputAction', requestData: { inputName: secondEvent.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } }
    ]);
  });
  it('预热失败仍保留待清理目标，取消后停止解码并静音，不切正式场景', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_ERROR', mediaCursor: 0 });
    await expect(scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4', () => Promise.resolve())).rejects.toThrow('没能定位到');
    calls.length = 0; await scenes.releasePrimed([names.sourceName]);
    expect(calls).toEqual([
      { requestType: 'TriggerMediaInputAction', requestData: { inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } },
      { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } }
    ]);
    calls.length = 0; await scenes.releasePrimed([names.sourceName]); expect(calls).toEqual([]);
  });
  it('结束当前节目只释放其预备目标，不停止下一首已预热的解码器', async () => {
    const { scenes, calls, setMediaState } = fixture();
    const second = { ...asset, id: 'next-song', name: '下一首' };
    const secondEvent = { ...event, ...materialSceneNames('project', second), assetId: second.id };
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.prepare('project', second, 'C:/dance.mp4');
    for (const target of [event, secondEvent]) await scenes.prime(target, 'C:/dance.mp4', () => {
      setMediaState('OBS_MEDIA_STATE_PAUSED', target.sourceOffsetMs); return Promise.resolve();
    });
    calls.length = 0;
    await scenes.releasePrimed([event.sourceName, event.sourceName]);
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toHaveLength(1);
    expect(calls).toEqual([
      { requestType: 'TriggerMediaInputAction', requestData: { inputName: event.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP' } },
      { requestType: 'SetInputMute', requestData: { inputName: event.sourceName, inputMuted: true } }
    ]);
    calls.length = 0;
    await scenes.releasePrimed([secondEvent.sourceName]);
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toHaveLength(1);
  });
  it('开场结构在准备阶段建好但不切正式画面，正式触发不再创建图层', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位' }] });
    responses.set('GetSceneItemList', { sceneItems: [] }); responses.set('CreateSceneItem', { sceneItemId: 3 });
    const output = '团播联动台·叠加·开场';
    await scenes.prepareComposition(output, [names.sceneName, '机位']);
    expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
    expect(calls.filter(call => call.requestType === 'CreateSceneItem')).toHaveLength(1);
    calls.length = 0;
    await scenes.compose(output, [names.sceneName, '机位']);
    expect(calls.at(-1)?.requestType).toBe('SetCurrentProgramScene');
    expect(calls.some(call => call.requestType === 'CreateSceneItem')).toBe(false);
  });
  it('叠加只在独立输出内排列嵌套场景，上轨道在上，重复布局不重新创建', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    responses.set('GetSceneList', { scenes: [{ sceneName: '机位' }] });
    responses.set('GetSceneItemList', { sceneItems: [] });
    responses.set('CreateSceneItem', { sceneItemId: 3 });
    const output = '团播联动台·叠加·测试';
    await scenes.compose(output, [names.sceneName, '机位']);
    expect(calls.filter(call => call.requestType === 'SetSceneItemIndex').map(call => call.requestData)).toEqual([
      { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 2, sceneItemIndex: 0 }
    ]);
    expect(calls.some(call => ['SetInputSettings', 'SetSceneItemTransform', 'RemoveScene', 'RemoveInput'].includes(call.requestType))).toBe(false);
    calls.length = 0;
    await scenes.compose(output, [names.sceneName, '机位']);
    expect(calls.map(call => call.requestType)).toEqual(['SetCurrentProgramScene']);
    await expect(scenes.compose('用户机位', [names.sceneName])).rejects.toThrow('独立');
  });
  it('叠加中的媒体启动与定位不抢走正式机位，也不静音同场其他层', async () => {
    // The start compares OBS's cursor with the music's elapsed time; a busy test machine must not count as music time.
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      const { scenes, calls, responses } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
      await scenes.execute({ ...event, deferSceneSwitch: true }, 'C:/dance.mp4');
      responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PAUSED', mediaCursor: 2300 });
      await scenes.seek({ ...event, deferSceneSwitch: true }, 'C:/dance.mp4', () => Promise.resolve());
      expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it('从中间开播或重连后定位的片段播放后同样做漂移检查，偏差超过 300 ms 按音乐重定位', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      await scenes.seek(event, 'C:/dance.mp4', (_name, position) => { setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve(); });
      // The program's PLAY reaches it; OBS then runs 500 ms ahead of the music.
      calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 2800);
      expect(await held(scenes.correctDrift(event, () => 2300))).toBe(500);
      expect(seekTargets(calls)).toEqual([2500]);
      expect(await scenes.correctDrift({ ...event, clipId: 'other' }, () => 2300)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('定位中途出错时片段已经切上画面：照常报错、不重发定位，之后的漂移检查仍按音乐校正它，切走时也会静音它', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      const native = vi.fn<(name: string, position: number) => Promise<void>>(() => Promise.reject(new Error('原生定位没有回应')));
      const seeking = expect(scenes.seek(event, 'C:/dance.mp4', native)).rejects.toThrow('原生定位没有回应');
      await held(seeking);
      expect(native).toHaveBeenCalledTimes(1);
      expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(true);
      // It plays on air, 500 ms ahead of the music.
      calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 2800);
      expect(await held(scenes.correctDrift(event, () => 2300))).toBe(500);
      expect(seekTargets(calls)).toEqual([2500]);
      calls.length = 0;
      await scenes.switchScene('机位1');
      expect(calls).toContainEqual({ requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } });
    } finally { vi.useRealTimers(); }
  });
  it('拖动只定位已准备的自有素材，不重载来源或重新启动媒体', async () => {
    const { scenes, calls, responses } = fixture();
    const native = vi.fn(() => Promise.resolve());
    await expect(scenes.seek(event, 'C:/dance.mp4', native)).rejects.toThrow('还没准备好');
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PAUSED', mediaCursor: 2300 });
    await scenes.seek(event, 'C:/dance.mp4', native);
    expect(native).toHaveBeenCalledWith(event.sourceName, 2300);
    expect(calls.some((call) => ['SetInputSettings', 'TriggerMediaInputAction', 'SetMediaInputCursor'].includes(call.requestType))).toBe(false);
    await expect(scenes.seek(event, 'C:/other.mp4', native)).rejects.toThrow('和工程对不上');
    expect(native).toHaveBeenCalledTimes(1);
  });
  it('结束片段使用停止，避免暂停在 EOF 后无法重新定位', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4');
    expect(calls.find(call => call.requestType === 'TriggerMediaInputAction')?.requestData).toEqual({
      inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP'
    });
  });
  it('已有会话暂停在片尾，定位前结束旧解码会话；正常暂停不受影响', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    setMediaState('OBS_MEDIA_STATE_PAUSED', 5000);
    const native = vi.fn(() => {
      expect(calls.find(call => call.requestType === 'TriggerMediaInputAction')?.requestData).toEqual({ inputName: names.sourceName, mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' });
      setMediaState('OBS_MEDIA_STATE_PAUSED', 2300);
      return Promise.resolve();
    });
    await scenes.seek(event, 'C:/dance.mp4', native);
    expect(native).toHaveBeenCalledTimes(1);
  });
  it.each([null, -1])('片头预热后的读数为 %s 时不能把它当成零毫秒的有效画面', async cursor => {
    const { scenes, client, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const opening = { ...event, sourceOffsetMs: 0 };
    await scenes.prime(opening, 'C:/dance.mp4', () => { setMediaState('OBS_MEDIA_STATE_PAUSED', 0); return Promise.resolve(); });
    calls.length = 0;
    const call = client.call;
    let first = true;
    client.call = (type, data) => {
      if (first && type === 'GetMediaInputStatus') {
        first = false;
        return Promise.resolve({ mediaState: 'OBS_MEDIA_STATE_PAUSED', mediaCursor: cursor, mediaDuration: 5000 });
      }
      return call(type, data);
    };
    await scenes.execute(opening, 'C:/dance.mp4');
    expect(calls.filter(entry => JSON.stringify(entry.requestData ?? {}).includes('ACTION_RESTART'))).toHaveLength(1);
  });

  it.each(['editor', 'program'] as const)('%s 在最后一帧定位，等片尾回零和迟到的结束通知，再确认新解码推进', async origin => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/cache/obs-seek-jpeg2000/video.seek-intra.mkv');
      setMediaState('OBS_MEDIA_STATE_PLAYING', 4966);
      calls.length = 0;
      const seek = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs); return Promise.resolve(); });
      const result = scenes.seek(event, 'C:/dance.mp4', seek, undefined, undefined, origin);
      for (const cursor of [5000, 0, 45]) {
        await vi.advanceTimersByTimeAsync(20);
        setMediaState('OBS_MEDIA_STATE_PLAYING', cursor);
      }
      await vi.advanceTimersByTimeAsync(20);
      expect(calls.some(call => call.requestType === 'TriggerMediaInputAction')).toBe(false);
      expect(seek).not.toHaveBeenCalled();
      setMediaState('OBS_MEDIA_STATE_ENDED', 0);
      await vi.advanceTimersByTimeAsync(50);
      expect(calls.filter(call => JSON.stringify(call.requestData ?? {}).includes('ACTION_RESTART'))).toHaveLength(1);
      expect(seek).not.toHaveBeenCalled();
      setMediaState('OBS_MEDIA_STATE_PLAYING', 33);
      await vi.advanceTimersByTimeAsync(30);
      await expect(result).resolves.toBeNull();
      expect(seek).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('定位的首次读数已经是片尾回绕后的 45 毫秒，不能把它当成正常片头', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/cache/obs-seek-jpeg2000/video.seek-intra.mkv');
      setMediaState('OBS_MEDIA_STATE_PLAYING', 45);
      const seek = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs); return Promise.resolve(); });
      const result = scenes.seek(event, 'C:/dance.mp4', seek);
      await vi.advanceTimersByTimeAsync(35);
      expect(seek).not.toHaveBeenCalled();
      setMediaState('OBS_MEDIA_STATE_ENDED', 0);
      await vi.advanceTimersByTimeAsync(15);
      await expect(result).resolves.toBeNull();
      expect(seek).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it.each([0, 45])('上一次定位停死在 %s 毫秒，只在下一次独立定位时重新打开，正常片头仍可直接定位', async cursor => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/cache/obs-seek-jpeg2000/video.seek-intra.mkv');
      setMediaState('OBS_MEDIA_STATE_PAUSED', cursor);
      calls.length = 0;
      const stuck = vi.fn(() => Promise.resolve());
      const failed = expect(scenes.seek(event, 'C:/dance.mp4', stuck)).rejects.toThrow('没能定位到');
      await vi.advanceTimersByTimeAsync(2100);
      await failed;
      expect(stuck).toHaveBeenCalledOnce();
      expect(calls.some(call => call.requestType === 'TriggerMediaInputAction')).toBe(false);
      const seek = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', 1800); return Promise.resolve(); });
      const result = scenes.seek({ ...event, sourceOffsetMs: 1800 }, 'C:/dance.mp4', seek);
      await vi.advanceTimersByTimeAsync(40);
      expect(seek).not.toHaveBeenCalled();
      setMediaState('OBS_MEDIA_STATE_PLAYING', 33);
      await vi.advanceTimersByTimeAsync(30);
      await expect(result).resolves.toBeNull();
      expect(seek).toHaveBeenCalledOnce();
      expect(calls.filter(call => JSON.stringify(call.requestData ?? {}).includes('ACTION_RESTART'))).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('定位缓存旧画面仍在零时只等目标帧，不能擅自播放前面的内容', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4', 'C:/cache/obs-seek-jpeg2000/video.seek-intra.mkv');
      setMediaState('OBS_MEDIA_STATE_PAUSED', 0);
      const seek = vi.fn(() => {
        setTimeout(() => setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs), 390);
        return Promise.resolve();
      });
      const result = scenes.seek(event, 'C:/dance.mp4', seek);
      const expected = expect(result).resolves.toBeNull();
      await vi.advanceTimersByTimeAsync(2200);
      await expected;
      expect(seek).toHaveBeenCalledOnce();
      expect(calls.some(entry => JSON.stringify(entry.requestData ?? {}).includes('ACTION_PLAY'))).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('正在播放的自有解码器返回空位置，接近片头也要等实际画面才能报已跟上', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, responses, calls, setMediaState, client } = fixture();
      scenes.configureInputKinds(['tblink_media_source']);
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      setMediaState('OBS_MEDIA_STATE_PLAYING', 2300);
      const call = client.call;
      client.call = (type, data) => {
        const result = call(type, data);
        if (type === 'SetMediaInputCursor') responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: null });
        return result;
      };
      const playing = vi.fn();
      const result = scenes.seek(event, 'C:/dance.mp4', () => Promise.reject(new Error('不应另发定位')), undefined,
        { sourcePosition: () => 33, playing });
      await vi.advanceTimersByTimeAsync(120);
      expect(playing).not.toHaveBeenCalled();
      responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: 33 });
      await vi.advanceTimersByTimeAsync(30);
      await result;
      expect(playing).toHaveBeenCalledOnce();
      expect(seekTargets(calls)).toEqual([33]);
    } finally { vi.useRealTimers(); }
  });

  it('长视频停在前一个关键帧时静音向前解码，并核对最终暂停的位置', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, responses, setMediaState, client } = fixture();
      responses.set('GetInputMute', { inputMuted: false });
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      const original = client.call;
      client.call = (type, data) => {
        const result = original(type, data);
        if (type === 'TriggerMediaInputAction' && data && typeof data === 'object' && 'mediaAction' in data
          && data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY') {
          for (let ms = 25; ms <= 500; ms += 25) setTimeout(() => setMediaState('OBS_MEDIA_STATE_PLAYING', 1800 + ms), ms);
        }
        return result;
      };
      const seek = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', 1800); return Promise.resolve(); });
      const operation = scenes.seek(event, 'C:/dance.mp4', seek);
      await vi.advanceTimersByTimeAsync(850);
      await operation;
      expect(seek).toHaveBeenCalledOnce();
      expect(calls).toContainEqual({ requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: false } });
    } finally { vi.useRealTimers(); }
  });

  it('原视频刚继续就跳到音频预读的位置时不把它当成画面到位，指出视频定位设置', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, setMediaState, calls } = fixture(false, false, 500);
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      setMediaState('OBS_MEDIA_STATE_PAUSED', 500);
      const native = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', 1800); return Promise.resolve(); });
      const failure = expect(scenes.seek(event, 'C:/dance.mp4', native)).rejects.toThrow('「设置 → 画面」打开「视频定位缓存」');
      await vi.advanceTimersByTimeAsync(400);
      await failure;
      expect(native).toHaveBeenCalledOnce();
      expect(calls.filter(call => call.requestType === 'GetSceneItemTransform').length).toBeLessThan(5);
    } finally { vi.useRealTimers(); }
  });

  it('同一个来源的编辑定位等预热完成读回，彼此不会同时改动解码器', async () => {
    const { scenes, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const steps: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const prime = scenes.prime(event, 'C:/dance.mp4', async () => {
      steps.push('prime'); await gate; setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs);
    });
    await vi.waitFor(() => expect(steps).toEqual(['prime']));
    const seek = scenes.seek({ ...event, sourceOffsetMs: 4200 }, 'C:/dance.mp4', (_name, position) => {
      steps.push('seek'); setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve();
    });
    await vi.advanceTimersByTimeAsync(40);
    expect(steps).toEqual(['prime']);
    release();
    await Promise.all([prime, seek]);
    expect(steps).toEqual(['prime', 'seek']);
  });

  it('原片精确来源解码中保持暂停，回到零也要等第一帧实际提交', async () => {
    const { scenes, setMediaState, calls } = fixture();
    scenes.configureInputKinds(['tblink_media_source']);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    setMediaState('OBS_MEDIA_STATE_PAUSED', 4000);
    let completed = false;
    const seek = scenes.seek({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4', () => {
      setMediaState('OBS_MEDIA_STATE_PAUSED', -1);
      return Promise.resolve();
    }).then(() => { completed = true; });
    await vi.advanceTimersByTimeAsync(240);
    expect(completed).toBe(false);
    expect(calls.some(call => call.requestType === 'Sleep')).toBe(true);
    expect(calls.some(call => call.requestType === 'TriggerMediaInputAction'
      && JSON.stringify(call.requestData ?? {}).includes('OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY'))).toBe(false);
    setMediaState('OBS_MEDIA_STATE_PAUSED', 0);
    await vi.advanceTimersByTimeAsync(40);
    await seek;
  });

  it('重复准备素材时，等同一来源预热完再检查和暂停，避免打断首帧解码', async () => {
    const { scenes, calls, responses, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: {
      local_file: 'C:/dance.mp4', restart_on_activate: false, close_when_inactive: false, looping: false, hw_decode: true
    } });
    let release!: () => void;
    const decoding = new Promise<void>(resolve => { release = resolve; });
    const start = vi.fn(async () => {
      setMediaState('OBS_MEDIA_STATE_PLAYING', 41);
      await decoding;
      setMediaState('OBS_MEDIA_STATE_PAUSED', event.sourceOffsetMs);
    });
    const prime = scenes.prime(event, 'C:/dance.mp4', start);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    calls.length = 0;
    const prepare = scenes.prepare('project', asset, 'C:/dance.mp4');
    await vi.advanceTimersByTimeAsync(40);
    const earlyActions = calls.filter(call => call.requestType === 'TriggerMediaInputAction');
    release();
    await Promise.all([prime, prepare]);
    expect(earlyActions).toEqual([]);
  });

  it('原生指令已返回但尚无解码画面，不能宣称定位成功或自动重试', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, responses } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PAUSED', mediaCursor: 2300 });
      const native = vi.fn(() => {
        responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 0, sourceHeight: 0 } });
        return Promise.resolve();
      });
      const failure = expect(scenes.seek(event, 'C:/dance.mp4', native)).rejects.toThrow('没能定位到');
      await vi.advanceTimersByTimeAsync(2020); await failure;
      expect(native).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  function hiddenDecoder() {
    const test = fixture();
    const { responses, client, setMediaState } = test;
    responses.set('GetInputMute', { inputMuted: true });
    responses.set('GetSourceActive', { videoActive: false, videoShowing: false });
    responses.set('GetSceneItemEnabled', { sceneItemEnabled: false });
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4', is_local_file: true } });
    const send = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => {
      if (type === 'SetInputSettings') setMediaState('OBS_MEDIA_STATE_PLAYING', 33);
      return send(type, data);
    });
    return test;
  }
  it.each(['STOPPED', 'ENDED'])('隐藏来源 %s 时预热只重新打开已核对的同一个文件，确认首帧再定位', async state => {
    const { scenes, calls, setMediaState } = hiddenDecoder();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    setMediaState('OBS_MEDIA_STATE_' + state, 0);
    await scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4',
      () => scenes.positionWithWebSocket(event.sourceName, 0, true));
    expect(calls.filter(call => call.requestType === 'SetInputSettings')).toEqual([{
      requestType: 'SetInputSettings', requestData: { inputUuid: event.sourceName, inputSettings: { local_file: 'C:\\dance.mp4' }, overlay: true }
    }]);
    expect(calls.some(call => JSON.stringify(call).includes('RESTART') || call.requestType === 'SetSceneItemEnabled'
      || call.requestType === 'SetCurrentProgramScene')).toBe(false);
    expect(seekTargets(calls)).toEqual([0]);
  });
  it.each([
    ['GetInputMute', { inputMuted: false }],
    ['GetSceneItemEnabled', { sceneItemEnabled: true }],
    ['GetSourceActive', { videoActive: false, videoShowing: true }],
    ['GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { is_local_file: true, local_file: 'C:/other.mp4' } }]
  ] as const)('预热前发现来源已在使用或文件被替换，不重开也不发播放指令（%s）', async (type, result) => {
    const { scenes, calls, responses } = hiddenDecoder();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    responses.set(type, result);
    await expect(scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4',
      () => scenes.positionWithWebSocket(event.sourceName, 0, true))).rejects.toThrow('重新');
    expect(calls.some(call => ['SetInputSettings', 'SetMediaInputCursor', 'TriggerMediaInputAction'].includes(call.requestType))).toBe(false);
  });
  it('WebSocket 再次预热时，显示正在播放但首帧仍为 0×0，不提前暂停或定位', async () => {
    const { scenes, responses, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    setMediaState('OBS_MEDIA_STATE_PAUSED', 0);
    responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 0, sourceHeight: 0 } });
    const warming = scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4',
      () => scenes.positionWithWebSocket(event.sourceName, 0, true));
    await vi.advanceTimersByTimeAsync(140);
    const mediaActions = () => calls.filter(call => call.requestType === 'TriggerMediaInputAction');
    expect(mediaActions()).toHaveLength(1);
    expect(seekTargets(calls)).toEqual([]);
    responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 640, sourceHeight: 360 } });
    await vi.advanceTimersByTimeAsync(40);
    await warming;
    expect(mediaActions()).toHaveLength(2);
    expect(seekTargets(calls)).toEqual([0]);
    expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
  });
  it('WebSocket 复用已暂停的有效画面时，不让隐藏来源重复重播', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    setMediaState('OBS_MEDIA_STATE_PAUSED', 800);
    await scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4',
      () => scenes.positionWithWebSocket(event.sourceName, 0, true));
    expect(calls.some(call => call.requestType === 'TriggerMediaInputAction')).toBe(false);
    expect(seekTargets(calls)).toEqual([0]);
  });
  it('完全停止的隐藏视频只报播放中但没有解出画面时，不报预热完成，不反复重播', async () => {
    const { scenes, responses, calls } = hiddenDecoder();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    calls.length = 0;
    responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 0, sourceHeight: 0 } });
    const warming = scenes.prime({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4',
      () => scenes.positionWithWebSocket(event.sourceName, 0, true));
    const failed = expect(warming).rejects.toThrow('检查 OBS 预览组件');
    await vi.advanceTimersByTimeAsync(2050);
    await failed;
    expect(calls.filter(call => call.requestType === 'SetInputSettings')).toHaveLength(1);
    expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toHaveLength(0);
    expect(calls.some(call => call.requestType === 'SetCurrentProgramScene')).toBe(false);
    expect(seekTargets(calls)).toEqual([]);
  });
  it('暂停状态没有首帧时，等解码器真正输出后才进行一次定位', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, responses, setMediaState, calls } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
      setMediaState('OBS_MEDIA_STATE_PAUSED', 23);
      responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 0, sourceHeight: 0 } });
      const native = vi.fn(() => { setMediaState('OBS_MEDIA_STATE_PAUSED', 2300); return Promise.resolve(); });
      const seek = scenes.seek(event, 'C:/dance.mp4', native);
      await vi.advanceTimersByTimeAsync(120);
      expect(native).not.toHaveBeenCalled();
      responses.set('GetSceneItemTransform', { sceneItemTransform: { sourceWidth: 1080, sourceHeight: 1920 } });
      await vi.advanceTimersByTimeAsync(20); await seek;
      expect(native).toHaveBeenCalledTimes(1);
      expect(calls.filter(call => call.requestType === 'TriggerMediaInputAction')).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it('解码器重启耗时 300ms 时按音乐此刻位置定位，等音乐到达该帧再播放，画面不落后于音乐', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState, client } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
      const batch = client.callBatch;
      client.callBatch = entries => {
        const result = batch(entries);
        if (entries.some(entry => JSON.stringify(entry.requestData).includes('RESTART'))) {
          setMediaState('OBS_MEDIA_STATE_OPENING', 0); setTimeout(() => setMediaState('OBS_MEDIA_STATE_PLAYING', 0), 300);
        }
        return result;
      };
      const start = performance.now();
      const execution = scenes.execute(event, 'C:/dance.mp4');
      await vi.advanceTimersByTimeAsync(1000); await execution;
      expect(seekTargets(calls)).toHaveLength(1);
      const lead = seekTargets(calls)[0]! - 2300;
      expect(lead).toBeGreaterThanOrEqual(500); expect(lead).toBeLessThan(560);
      const actions = calls.map(call => JSON.stringify(call.requestData));
      expect(actions.lastIndexOf(actions.filter(action => action.includes('ACTION_PLAY')).at(-1) ?? 'none')).toBeGreaterThan(calls.findIndex(call => call.requestType === 'SetMediaInputCursor'));
      expect(performance.now() - start).toBeGreaterThanOrEqual(500);
    } finally { vi.useRealTimers(); }
  });
  it('同一片段从机位下返回且与音乐相差 100ms 以内时不暂停重定位，避免画面卡顿', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); await scenes.execute(event, 'C:/dance.mp4');
    calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 3380);
    await scenes.execute({ ...event, sourceOffsetMs: 3300 }, 'C:/dance.mp4');
    expect(seekTargets(calls)).toEqual([]);
    expect(calls.some(call => JSON.stringify(call.requestData ?? {}).includes('ACTION_PAUSE'))).toBe(false);
  });
  it('片尾回到同一片段且音乐对齐时不动，换到同一来源的另一段时等旧播放结束再按音乐定位', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      calls.length = 0;
      setMediaState('OBS_MEDIA_STATE_PLAYING', 4966);
      await scenes.execute({ ...event, sourceOffsetMs: 4966 }, 'C:/dance.mp4');
      expect(calls.some(call => call.requestType === 'TriggerMediaInputAction')).toBe(false);
      const next = scenes.execute({ ...event, clipId: 'next' }, 'C:/dance.mp4');
      await vi.advanceTimersByTimeAsync(40);
      setMediaState('OBS_MEDIA_STATE_PLAYING', 45);
      await vi.advanceTimersByTimeAsync(40);
      expect(seekTargets(calls)).toEqual([]);
      setMediaState('OBS_MEDIA_STATE_ENDED', 0);
      await held(next);
      expect(seekTargets(calls)).toHaveLength(1);
      expect(seekTargets(calls)[0]).toBeGreaterThanOrEqual(event.sourceOffsetMs + 80);
    } finally { vi.useRealTimers(); }
  });

  it('长片段漂移超过 300ms 才按音乐精确重定位并返回偏差；在容差内、未播放或非本片段不动', async () => {
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); await scenes.execute(event, 'C:/dance.mp4');
    calls.length = 0; setMediaState('OBS_MEDIA_STATE_PLAYING', 8250);
    expect(await scenes.correctDrift(event, () => 8000)).toBeNull();
    expect(await scenes.correctDrift({ ...event, clipId: 'other' }, () => 7000)).toBeNull();
    setMediaState('OBS_MEDIA_STATE_PAUSED', 9000); expect(await scenes.correctDrift(event, () => 8000)).toBeNull();
    expect(seekTargets(calls)).toEqual([]);
    vi.useFakeTimers();
    try {
      setMediaState('OBS_MEDIA_STATE_PLAYING', 8450);
      expect(await held(scenes.correctDrift(event, () => 8000))).toBe(450);
      expect(seekTargets(calls)).toEqual([8200]);
      expect(calls.at(-1)?.requestData).toMatchObject({ mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY' });
    } finally { vi.useRealTimers(); }
  });
  // The music clock is performance.now() and this fixture's cursor does not run, so on real time a busy
  // runner aged the music past the frame between PLAY and the check (Windows CI, 2026-11-01: 2606 against 2500).
  it('暂停完成精确定位后再继续，首次入场及机位返回每次只定位一次', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls } = fixture(false, true);
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      await scenes.switchScene('机位');
      await held(scenes.execute({ ...event, sourceOffsetMs: 6534 }, 'C:/dance.mp4'));
      expect(seekTargets(calls)).toHaveLength(2);
      seekTargets(calls).forEach((target, index) => expect(target - [2300, 6534][index]!).toBeGreaterThanOrEqual(200));
      seekTargets(calls).forEach((target, index) => expect(target - [2300, 6534][index]!).toBeLessThan(400));
    } finally { vi.useRealTimers(); }
  });
  it('预检不重播未激活的来源，避免重播与暂停争用解码器', async () => {
    const { scenes, calls } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    expect(calls.some((entry) => entry.requestType === 'TriggerMediaInputAction')).toBe(false);
    expect(calls.some((entry) => entry.requestType === 'SetCurrentProgramScene')).toBe(false);
  });
  it('从零开始先激活素材场景再重播，避免未激活来源残留旧位置', async () => {
    const { scenes, calls, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: 0 });
    await scenes.execute({ ...event, sourceOffsetMs: 0 }, 'C:/dance.mp4');
    const sceneIndex = calls.findIndex((entry) => entry.requestType === 'SetCurrentProgramScene');
    const restartIndex = calls.findIndex((entry) => entry.requestType === 'TriggerMediaInputAction'
      && typeof entry.requestData === 'object' && entry.requestData !== null && 'mediaAction' in entry.requestData
      && entry.requestData.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART');
    expect(sceneIndex).toBeGreaterThanOrEqual(0);
    expect(restartIndex).toBeGreaterThan(sceneIndex);
    expect(calls.filter(entry => entry.requestType === 'GetMediaInputStatus')).toHaveLength(2);
    expect(seekTargets(calls)).toEqual([]);
  });
  it('切场景前位置正确、切场景后被 OBS 重置时不能报告成功', async () => {
    const { scenes } = fixture(true);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const starting = scenes.execute(event, 'C:/dance.mp4');
    await expect(starting).rejects.toThrow(/切场景后素材位置对不上：舞蹈\.mp4，按音乐应该在 2\d{3} ms，OBS 实际在 0 ms/);
    // OBS carried the start out: the clip is on air, only out of step with the music.
    await expect(starting).rejects.toBeInstanceOf(MediaOutOfStepError);
    expect(scenes.isActive(names.sourceName)).toBe(true);
  });
  it('切场景后 OBS 没报出素材位置：报位置对不上（OBS 实际在 未知 ms），但不当作只是和音乐差了一点（漂移检查读不到位置，也校正不了它）', async () => {
    const { scenes, client, responses } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    // The first scene switch activates the decoder before it is positioned; the
    // second is the start's own show and switch.
    const callBatch = client.callBatch;
    let switches = 0;
    client.callBatch = (batch) => {
      const result = callBatch(batch);
      if (batch.some((entry) => entry.requestType === 'SetCurrentProgramScene') && ++switches === 2) responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: null });
      return result;
    };
    const starting = scenes.execute(event, 'C:/dance.mp4');
    await expect(starting).rejects.toThrow(/^切场景后素材位置对不上：舞蹈\.mp4，按音乐应该在 2\d{3} ms，OBS 实际在 未知 ms$/);
    await expect(starting).rejects.not.toBeInstanceOf(MediaOutOfStepError);
  });
  it('开始做完以后的核对没过：错误照旧抛出，类型标明素材已在画面上；位置对不上算没对齐，没报位置不算（2026-11-11 R3b）', async () => {
    const run = async (cursor: number | null): Promise<unknown> => {
      const { scenes, client, responses } = fixture();
      await scenes.prepare('project', asset, 'C:/dance.mp4');
      const callBatch = client.callBatch;
      let switches = 0;
      client.callBatch = (batch) => {
        const result = callBatch(batch);
        if (batch.some((entry) => entry.requestType === 'SetCurrentProgramScene') && ++switches === 2) responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: cursor });
        return result;
      };
      return scenes.execute(event, 'C:/dance.mp4').then(() => null, (error: unknown) => error);
    };
    const unknown = await run(null), behind = await run(0);
    expect(unknown).toBeInstanceOf(MediaOnAirError); expect(unknown).not.toBeInstanceOf(MediaOutOfStepError);
    expect(behind).toBeInstanceOf(MediaOutOfStepError); expect(behind).toBeInstanceOf(MediaOnAirError);
  });
  it('播放时启动解码器并按位置切换，回读实际状态', async () => {
    const { scenes, calls } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4'); calls.length = 0;
    await scenes.execute(event, 'C:/dance.mp4');
    expect(calls.slice(0, 4).map((call) => call.requestType)).toEqual(['SetInputMute', 'SetSceneItemEnabled', 'SetCurrentProgramScene', 'TriggerMediaInputAction']);
    // One seek, one lead ahead of the music-aligned 2300 ms start.
    expect(seekTargets(calls)).toHaveLength(1); expect(seekTargets(calls)[0]! - 2300).toBeGreaterThanOrEqual(200); expect(seekTargets(calls)[0]! - 2300).toBeLessThan(400);
    expect(calls[2]?.requestData).toEqual({ sceneName: MANAGED_OBS_SCENE_NAME });
  });
  it('机位插入只静音底层视频，切回对应位置不发重播或重新定位', async () => {
    const { scenes, calls, responses } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.execute(event, 'C:/dance.mp4'); calls.length = 0;
    await scenes.switchScene('拉腿机位');
    expect(calls.map((call) => call.requestType)).toEqual(['SetCurrentProgramScene', 'SetInputMute']);
    responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_PLAYING', mediaCursor: 7300 });
    calls.length = 0; await scenes.execute({ ...event, sourceOffsetMs: 7300 }, 'C:/dance.mp4');
    expect(calls.some((call) => call.requestType === 'SetMediaInputCursor')).toBe(false);
    expect(calls.filter((call) => call.requestType === 'TriggerMediaInputAction')).toHaveLength(0);
  });
  it.each([true, false])('机位结束切回仍在播的素材：切场景之后按片段的设置恢复它的声音（开着原声=%s），被机位盖住时一直静音', async embedded => {
    vi.useFakeTimers();
    try {
      const { scenes, calls } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute({ ...event, embeddedAudioEnabled: embedded }, 'C:/dance.mp4'));
      calls.length = 0; await scenes.switchScene('拉腿机位');
      expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: '拉腿机位' } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } }]);
      calls.length = 0; await scenes.switchScene(names.sceneName);
      expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: !embedded } }]);
      // A decoder stopped since is not touched.
      await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4');
      calls.length = 0; await scenes.switchScene(names.sceneName);
      expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }]);
    } finally { vi.useRealTimers(); }
  });
  it.each([[true, false], [false, true]])('解码器接着往下播、改算下一段（原声开着=%s 换成开着=%s）：之后机位结束切回时，声音按下一段的设置恢复，不按上一段的；不是它上面那一段时什么也不改', async (before, after) => {
    vi.useFakeTimers();
    try {
      const { scenes, calls } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute({ ...event, embeddedAudioEnabled: before }, 'C:/dance.mp4'));
      calls.length = 0;
      expect(scenes.continueClip(names.sourceName, 'other', { clipId: 'next', embeddedAudioEnabled: after })).toBe(false);
      expect(scenes.continueClip(names.sourceName, event.clipId, { clipId: 'next', embeddedAudioEnabled: after })).toBe(true);
      // It sends nothing itself: the next clip's own start sets the sound when it goes through.
      expect(calls).toEqual([]);
      await scenes.switchScene('拉腿机位');
      calls.length = 0; await scenes.switchScene(names.sceneName);
      expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: !after } }]);
    } finally { vi.useRealTimers(); }
  });
  it.each([false, true])('解码器接着往下播、改算下一段后，下一段的开始只做上画面那一步：显示、按它的设置开声音、切到它的场景（叠加里=%s 时不切），不暂停、不定位、不重播', async deferred => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      expect(scenes.continueClip(names.sourceName, event.clipId, { clipId: 'next', embeddedAudioEnabled: true })).toBe(true);
      // The decoder has played on to where the next clip starts in the file, 60 ms ahead of the
      // music: in step for a start that continues it (100 ms), so its media clock is left alone.
      setMediaState('OBS_MEDIA_STATE_PLAYING', 3460);
      calls.length = 0;
      await held(scenes.execute({ ...event, id: 'next', clipId: 'next', sourceOffsetMs: 3400, embeddedAudioEnabled: true, deferSceneSwitch: deferred }, 'C:/dance.mp4'));
      expect(calls.filter(call => call.requestType !== 'GetMediaInputStatus')).toEqual([
        { requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: true } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: false } },
        ...(deferred ? [] : [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } }])]);
      expect(scenes.isActive(names.sourceName)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it.each([[250, false], [-250, false], [400, true], [-400, true]])('解码器接着往下播、改算下一段后，它和音乐差 %s ms：300 ms（漂移检查的容差）以内不暂停、不定位，开始也不报位置对不上；超过才按音乐重新定位（%s）', async (ahead, located) => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, setMediaState } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      expect(scenes.continueClip(names.sourceName, event.clipId, { clipId: 'next', embeddedAudioEnabled: false })).toBe(true);
      setMediaState('OBS_MEDIA_STATE_PLAYING', 3400 + ahead);
      calls.length = 0;
      const starting = scenes.execute({ ...event, id: 'next', clipId: 'next', sourceOffsetMs: 3400 }, 'C:/dance.mp4');
      await vi.advanceTimersByTimeAsync(400);
      await expect(starting).resolves.toBeUndefined();
      const transport = calls.filter(call => call.requestType === 'SetMediaInputCursor' || JSON.stringify(call.requestData ?? {}).includes('ACTION_PAUSE'));
      expect(transport.length > 0).toBe(located);
      expect(scenes.isActive(names.sourceName)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('解码器接着往下播、和音乐差 400 ms 被按音乐重新定位，放开后 OBS 报它比音乐落后 250 ms：照样报位置对不上（定位过的按 100 ms 核对，和新开播的一样），它仍算在画面上', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, client, setMediaState } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      await held(scenes.execute(event, 'C:/dance.mp4'));
      expect(scenes.continueClip(names.sourceName, event.clipId, { clipId: 'next', embeddedAudioEnabled: false })).toBe(true);
      setMediaState('OBS_MEDIA_STATE_PLAYING', 3400 + 400);
      // The seek lands on its target; once played, OBS reports the decoder 250 ms short of it.
      const call = client.call;
      let target = 0;
      client.call = (requestType, requestData) => {
        const result = call(requestType, requestData);
        if (requestType === 'SetMediaInputCursor' && typeof requestData === 'object' && requestData !== null && 'mediaCursor' in requestData && typeof requestData.mediaCursor === 'number') target = requestData.mediaCursor;
        if (requestType === 'TriggerMediaInputAction' && JSON.stringify(requestData).includes('ACTION_PLAY')) setMediaState('OBS_MEDIA_STATE_PLAYING', target - 250);
        return result;
      };
      const starting = scenes.execute({ ...event, id: 'next', clipId: 'next', sourceOffsetMs: 3400 }, 'C:/dance.mp4');
      const failure = starting.then(() => null, (error: unknown) => error);
      await vi.advanceTimersByTimeAsync(400);
      expect(target).toBeGreaterThan(3400);
      expect(await failure).toBeInstanceOf(MediaOutOfStepError);
      expect(String(await failure)).toMatch(/切场景后素材位置对不上：舞蹈\.mp4，按音乐应该在 3\d{3} ms，OBS 实际在 3\d{3} ms/);
      expect(scenes.isActive(names.sourceName)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('叠加里开着原声的素材被机位盖住后，切回叠加时切场景之后恢复它的声音', async () => {
    vi.useFakeTimers();
    try {
      const { scenes, calls, responses } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
      responses.set('GetSceneList', { scenes: [{ sceneName: '机位1' }, { sceneName: '机位2' }, { sceneName: names.sceneName }] });
      responses.set('GetSceneItemList', { sceneItems: [] }); responses.set('CreateSceneItem', { sceneItemId: 3 });
      const output = '团播联动台·叠加·原声';
      await scenes.prepareComposition(output, [names.sceneName, '机位2'], ['机位1']);
      await held(scenes.execute({ ...event, embeddedAudioEnabled: true, deferSceneSwitch: true }, 'C:/dance.mp4'));
      await scenes.compose(output, [names.sceneName, '机位2']);
      await scenes.switchScene('机位1');
      expect(calls.at(-1)).toEqual({ requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } });
      calls.length = 0; await scenes.compose(output, [names.sceneName, '机位2']);
      expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: MANAGED_OBS_SCENE_NAME } },
        { requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: false } }]);
      // Left out of the composition, it is muted before the switch, as before.
      calls.length = 0; await scenes.compose(output, ['机位2']);
      expect(calls.filter(call => call.requestType === 'SetInputMute')).toEqual([{ requestType: 'SetInputMute', requestData: { inputName: names.sourceName, inputMuted: true } }]);
    } finally { vi.useRealTimers(); }
  });
  it('分批准备已有素材共读一次输出列表，每个来源仍核对设置，列表变化后重新核对', async () => {
    const { scenes, calls, responses } = fixture();
    const assets = Array.from({ length: 128 }, (_, i) => ({ ...asset, id: 'asset' + i, name: i + '.png', kind: 'image' as const }));
    const sceneItems = assets.map((file, i) => ({ sourceName: materialSceneNames('project', file).sourceName, sceneItemId: i + 1 }));
    responses.set('GetSceneItemList', { sceneItems });
    responses.set('GetInputSettings', { inputKind: 'image_source', inputSettings: { file: 'C:/overlay.png', unload: false } });
    responses.set('GetSourceFilterList', { filters: [] });
    for (let offset = 0; offset < assets.length; offset += 8) {
      await Promise.all(assets.slice(offset, offset + 8).map(file => scenes.prepare('project', file, 'C:/overlay.png')));
    }
    expect(calls.filter(call => call.requestType === 'GetInputSettings')).toHaveLength(128);
    expect(calls.filter(call => call.requestType === 'GetSceneList')).toHaveLength(1);
    expect(calls.filter(call => call.requestType === 'GetSceneItemList')).toHaveLength(1);
    expect(calls.filter(call => call.requestType === 'SetPersistentData')).toHaveLength(128);
    scenes.invalidateLayout();
    responses.set('GetSceneItemList', { sceneItems: sceneItems.slice(1) });
    await scenes.prepare('project', assets[0]!, 'C:/overlay.png');
    expect(calls.filter(call => call.requestType === 'CreateInput')).toHaveLength(1);
  });
  it.each([[1, 1, 0, 1], [1, 2, 0, 0], [1, 2, 0, 2]])('清单编号或顺序不可信时不按错误的编号操作素材 %s/%s/%s/%s', async (a, b, first, second) => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSceneItemList', { sceneItems: [
      { sourceName: names.sourceName, sceneItemId: a, sceneItemIndex: first },
      { sourceName: '操作员的来源', sceneItemId: b, sceneItemIndex: second }
    ] });
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: { local_file: 'C:/dance.mp4' } });
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('场景项');
    expect(calls.some(call => call.requestType.startsWith('Set') || call.requestType === 'CreateInput')).toBe(false);
  });
  it('清单里同名来源出现两次时，不写入任何一个来源', async () => {
    const { scenes, client, calls } = fixture();
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => type === 'GetSceneItemList'
      ? Promise.resolve({ sceneItems: [1, 2].map(sceneItemId => ({ sourceName: names.sourceName, sceneItemId,
        sceneItemIndex: sceneItemId - 1, sceneItemEnabled: false })) }) : call(type, data));
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('多个同名素材');
    expect(calls.some(entry => entry.requestType.startsWith('Set') || entry.requestType === 'CreateInput')).toBe(false);
  });
  it('重新使用已有素材场景也关闭激活重播和隐藏卸载，保留其他来源设置', async () => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSceneList', { scenes: [{ sceneName: names.sceneName }] });
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: names.sourceName, sceneItemId: 1 }] });
    responses.set('GetInputSettings', { inputKind: 'ffmpeg_source', inputSettings: {
      local_file: 'C:/dance.mp4', restart_on_activate: true, close_when_inactive: true, looping: true, speed_percent: 100
    } });
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    expect(calls.filter((call) => call.requestType === 'SetInputSettings')).toEqual([{
      requestType: 'SetInputSettings', requestData: { inputName: names.sourceName,
        inputSettings: { restart_on_activate: false, close_when_inactive: false, looping: false, hw_decode: true }, overlay: true }
    }]);
    expect(calls.some((call) => call.requestType === 'SetSceneItemTransform' || call.requestType.startsWith('Remove'))).toBe(false);
  });
  it('OBS 接受指令但未播放时必须报错，停止仍可清理该来源', async () => {
    const { scenes, responses, calls } = fixture(); await scenes.prepare('project', asset, 'C:/dance.mp4');
    responses.set('GetMediaInputStatus', { mediaState: 'OBS_MEDIA_STATE_ERROR', mediaCursor: 0 });
    await expect(scenes.execute(event, 'C:/dance.mp4')).rejects.toThrow('未进入');
    await scenes.execute({ ...event, phase: 'stop' }, 'C:/dance.mp4');
    expect(calls.at(-1)).toEqual({ requestType: 'SetSceneItemEnabled', requestData: { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: false } });
  });
  it('同名场景没有对应素材时拒绝覆盖，普通机位只切场景', async () => {
    const { scenes, responses, calls } = fixture();
    responses.set('GetSceneList', { scenes: [{ sceneName: names.sceneName }] });
    responses.set('GetSceneItemList', { sceneItems: [{ sourceName: '显示器采集', sceneItemId: 1 }] });
    await expect(scenes.prepare('project', asset, 'C:/dance.mp4')).rejects.toThrow('被占用');
    expect(calls.some((call) => call.requestType.startsWith('Set') || call.requestType.startsWith('Remove'))).toBe(false);
    calls.length = 0; await scenes.switchScene('拉腿机位');
    expect(calls).toEqual([{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: '拉腿机位' } }]);
  });
});

it('红字里“原因：”后面的原因不带句末标点，后面接着写怎么办时不出现两个句号', () => {
  expect(failureReason(new Error('OBS 没有回应。'))).toBe('OBS 没有回应');
  expect(failureReason(new Error('素材状态读不到；'))).toBe('素材状态读不到');
  expect(failureReason('SetInputMute：OBS 没能执行 SetInputMute. ')).toBe('SetInputMute：OBS 没能执行 SetInputMute');
  expect(failureReason(new Error('SetSceneItemEnabled：OBS 没能执行 SetSceneItemEnabled'))).toBe('SetSceneItemEnabled：OBS 没能执行 SetSceneItemEnabled');
});

describe('0.5.9 R9：播放中改了在画面上的片段', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('挪了位置或剪了开头：在播的解码器原地对到新位置，不重新开始；差不到 30 ms 不动；换了片段的解码器不碰', async () => {
    vi.useFakeTimers();
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.seek(event, 'C:/dance.mp4', (_name, position) => { setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve(); });
    setMediaState('OBS_MEDIA_STATE_PLAYING', 2300); calls.length = 0;
    await held(scenes.moveClip({ ...event, sourceOffsetMs: 4300 }, () => 4300));
    expect(seekTargets(calls)).toEqual([4500]);
    expect(calls.some(call => JSON.stringify(call.requestData ?? null).includes('RESTART'))).toBe(false);
    setMediaState('OBS_MEDIA_STATE_PLAYING', 4310); calls.length = 0;
    await scenes.moveClip({ ...event, sourceOffsetMs: 4300 }, () => 4300);
    expect(calls.map(call => call.requestType)).toEqual(['GetMediaInputStatus']);
    calls.length = 0;
    await scenes.moveClip({ ...event, clipId: 'other', sourceOffsetMs: 9000 }, () => 9000);
    expect(calls).toEqual([]);
  });
  it('拖动播放中的片段时，旧目标已经落后于声卡就明确报告，只定位一次', async () => {
    vi.useFakeTimers();
    const { scenes, calls, setMediaState } = fixture();
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    await scenes.seek(event, 'C:/dance.mp4', (_name, position) => { setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve(); });
    setMediaState('OBS_MEDIA_STATE_PLAYING', 2300); calls.length = 0;
    let music = 4300;
    const moving = expect(scenes.moveClip(event, () => music)).rejects.toThrow('音乐已往前播放了 500 ms');
    await vi.advanceTimersByTimeAsync(60);
    music = 5000;
    await vi.advanceTimersByTimeAsync(180);
    await moving;
    expect(seekTargets(calls)).toEqual([4500]);
  });
  it('原片播放中改片段时只送一次当前目标，解码期间继续播放并等实际画面跟上声卡', async () => {
    vi.useFakeTimers();
    const { scenes, client, calls, setMediaState } = fixture();
    scenes.configureInputKinds(['tblink_media_source']);
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    setMediaState('OBS_MEDIA_STATE_PAUSED', 2300);
    await scenes.seek(event, 'C:/dance.mp4', (_name, position) => { setMediaState('OBS_MEDIA_STATE_PAUSED', position); return Promise.resolve(); });
    setMediaState('OBS_MEDIA_STATE_PLAYING', 2300); calls.length = 0;
    const call = client.call;
    vi.spyOn(client, 'call').mockImplementation((type, data) => {
      const result = call(type, data);
      if (type === 'SetMediaInputCursor') setMediaState('OBS_MEDIA_STATE_PLAYING', -1);
      return result;
    });
    const since = performance.now();
    const aligned = () => 4300 + performance.now() - since;
    let completed = false;
    const moving = scenes.moveClip(event, aligned).then(() => { completed = true; });
    await vi.advanceTimersByTimeAsync(600);
    expect(completed).toBe(false);
    setMediaState('OBS_MEDIA_STATE_PLAYING', Math.round(aligned()));
    await vi.advanceTimersByTimeAsync(32);
    await moving;
    expect(seekTargets(calls)).toEqual([4300]);
    expect(calls.some(call => call.requestType === 'TriggerMediaInputAction')).toBe(false);
  });
  it('改了样子（E16 位置大小、E17 镜像裁剪不透明度）：在播的解码器上写一次场景项，不透明度单独一批改联动台的滤镜；一样的不再发；不要不透明度了就关掉滤镜、不删', async () => {
    const { scenes, calls, responses } = fixture();
    responses.set('GetSourceFilterList', { filters: [] });
    await scenes.prepare('project', asset, 'C:/dance.mp4');
    const opaque = { x: 0.5, y: 0.5, scale: 0.5, scaleX: 1, scaleY: 1, rotation: 0, flipX: true }, look = { ...opaque, opacity: 0.5 };
    calls.length = 0;
    expect(await scenes.relook({ ...event, transform: look })).toBeNull();
    const writes = (): string[] => calls.map(call => call.requestType).filter(type => type.startsWith('Set') || type.startsWith('Create') || type.startsWith('Remove'));
    expect(writes()).toEqual(['CreateSourceFilter', 'SetSceneItemTransform']);
    expect(calls.find(call => call.requestType === 'CreateSourceFilter')?.requestData).toEqual({ sourceName: names.sourceName, filterName: '联动台·画面调节',
      filterKind: 'color_filter_v2', filterSettings: { opacity: 0.5 } });
    calls.length = 0;
    expect(await scenes.relook({ ...event, transform: look })).toBeNull();
    expect(writes()).toEqual([]);
    calls.length = 0;
    expect(await scenes.relook({ ...event, transform: { ...look, opacity: 0.25 } })).toBeNull();
    expect(writes()).toEqual(['SetSourceFilterSettings']);
    // No opacity any more: our filter is switched off, never removed; the scene item keeps its look.
    calls.length = 0;
    expect(await scenes.relook({ ...event, transform: opaque })).toBeNull();
    expect(writes()).toEqual(['SetSourceFilterEnabled']);
    expect(calls.find(call => call.requestType === 'SetSourceFilterEnabled')?.requestData).toEqual({ sourceName: names.sourceName, filterName: '联动台·画面调节', filterEnabled: false });
  });
});

it('重新连接后只撤下上次确认归属的素材，保留操作员放进输出的其他来源', async () => {
  const { scenes, calls, client } = fixture();
  const image: LinkMediaAsset = { ...asset, id: 'first', name: '上次画面', kind: 'image' };
  const next = { ...image, id: 'second', name: '这次画面' };
  const show = (item: LinkMediaAsset): ManagedMediaEvent => ({ ...event, ...materialSceneNames('project', item),
    assetId: item.id, assetName: item.name, assetKind: 'image', sourceOffsetMs: 0 });
  await scenes.prepare('project', image, 'first.png');
  await scenes.execute(show(image), 'first.png');
  await client.call('CreateSceneItem', { sourceName: '台标', sceneItemEnabled: true });
  scenes.clear();
  await scenes.prepare('project', next, 'second.png');
  calls.length = 0;
  await scenes.execute(show(next), 'second.png');
  expect(calls.filter(call => call.requestType === 'SetSceneItemEnabled').map(call => call.requestData)).toEqual([
    { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 1, sceneItemEnabled: false },
    { sceneName: MANAGED_OBS_SCENE_NAME, sceneItemId: 3, sceneItemEnabled: true }
  ]);
});

it('机位滤镜只写自有引用，动画帧不反复切场景，结束后可回到无特效的原机位', async () => {
  const { scenes, calls, responses } = fixture();
  const output = '团播联动台·叠加·机位测试', camera = '近景', wrapper = '团播联动台·机位特效·近景';
  responses.set('GetSceneList', { scenes: [{ sceneName: camera }] });
  responses.set('GetSourceFilterList', { filters: [] });
  await scenes.prepareCameraLooks([camera]);
  expect(calls).toContainEqual({ requestType: 'CreateSceneItem', requestData: { sceneName: wrapper, sourceName: camera, sceneItemEnabled: true } });
  calls.length = 0;
  const look = { sceneName: camera, transform: { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, detail: 'slowShutter' as const } };
  await scenes.compose(output, [camera], look);
  expect(calls.find(call => call.requestType === 'CreateSourceFilter')?.requestData).toMatchObject({ sourceName: wrapper, filterKind: 'tblink_slow_shutter' });
  expect(calls.some(call => JSON.stringify(call.requestData ?? {}).includes('"sourceName":"近景"'))).toBe(false);
  scenes.invalidateScenes();
  scenes.invalidateCamera('无关机位');
  expect(await scenes.checkOutputLayers([camera])).toBe(true);
  calls.length = 0;
  await scenes.compose(output, [camera], { ...look, updateOnly: true, transform: { ...look.transform, scale: 1.2 } });
  expect(calls.map(call => call.requestType)).toEqual(['SetSceneItemTransform']);
  await scenes.switchScene(camera);
  expect(calls.at(-1)).toMatchObject({ requestType: 'SetCurrentProgramScene', requestData: { sceneName: camera } });
});

it('机位悬浮分身只处理自有引用，更新动画不创建来源或重复切机位', async () => {
  const { scenes, calls, responses } = fixture();
  const camera = '全身', output = '团播联动台·叠加·机位测试';
  responses.set('GetSceneList', { scenes: [{ sceneName: camera }] });
  responses.set('GetSourceFilterList', { filters: [] });
  await scenes.prepareCameraLooks([camera]);
  scenes.configureParticleFilter(true, true, true);
  calls.length = 0;
  const transform = (phase: number) => ({ ...DEFAULT_REFERENCE_CANVAS_TRANSFORM,
    choreography: danceFrames('camera', danceLayers('floatingCards'), phase, 4000, 1) });
  await scenes.compose(output, [camera], { sceneName: camera, transform: transform(.25) });
  expect(calls.find(c => c.requestType === 'CreateSourceFilter')?.requestData).toMatchObject({
    sourceName: CAMERA_LOOK_PREFIX + camera, filterKind: 'tblink_floating_cards', filterSettings: { mode: 34, phase: 2500 }
  });
  expect(calls.some(c => c.requestType === 'CreateInput')).toBe(false);
  calls.length = 0;
  await scenes.compose(output, [camera], { sceneName: camera, transform: transform(.5), updateOnly: true });
  expect(calls).toMatchObject([{ requestType: 'SetSourceFilterSettings',
    requestData: { sourceName: CAMERA_LOOK_PREFIX + camera, filterSettings: { phase: 5000 } } }]);
});

it('同名的机位特效场景没有归属记录时拒绝改写', async () => {
  const { scenes, calls, responses } = fixture();
  responses.set('GetSceneList', { scenes: [{ sceneName: '近景' }, { sceneName: '团播联动台·机位特效·近景' }] });
  await expect(scenes.prepareCameraLooks(['近景'])).rejects.toThrow('无法确认');
  expect(calls.some(call => call.requestType === 'CreateSceneItem' || call.requestType.includes('Filter'))).toBe(false);
});

it('128 个特效机位共用一份输出清单，同时预备同一个机位也只建一个引用', async () => {
  const { scenes, calls, responses } = fixture();
  const cameras = Array.from({ length: 128 }, (_, i) => '镜头' + i);
  responses.set('GetSceneList', { scenes: cameras.map(sceneName => ({ sceneName })) });
  await Promise.all([scenes.prepareCameraLooks(cameras), scenes.prepareCameraLooks(cameras)]);
  expect(calls.filter(call => call.requestType === 'GetSceneList').length).toBeLessThanOrEqual(3);
  expect(calls.filter(call => call.requestType === 'GetSceneItemList')).toHaveLength(1);
  expect(calls.filter(call => call.requestType === 'CreateSceneItem')).toHaveLength(256);
  expect(calls.filter(call => call.requestType === 'SetPersistentData')).toHaveLength(256);
});

it('OBS 拒绝慢门时仍在同一切点显示原机位，保留叠加并上报特效失败', async () => {
  const { scenes, calls, responses, client } = fixture();
  const camera = '主机位', overlay = '前景', output = '团播联动台·叠加·测试';
  responses.set('GetSceneList', { scenes: [{ sceneName: camera }, { sceneName: overlay }] });
  responses.set('GetSourceFilterList', { filters: [] });
  await scenes.prepareCameraLooks([camera]);
  await scenes.prepareComposition(output, [overlay, camera]);
  calls.length = 0;
  vi.spyOn(client, 'callBatch').mockResolvedValueOnce([
    { requestType: 'CreateSourceFilter', requestStatus: { result: false, code: 500 } }
  ]);
  await expect(scenes.compose(output, [overlay, camera], {
    sceneName: camera, transform: { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, detail: 'slowShutter' }
  })).rejects.toThrow('已请求切到原机位');
  expect(calls.filter(call => call.requestType === 'SetCurrentProgramScene')).toHaveLength(1);
  expect(calls.filter(call => call.requestType === 'SetSceneItemEnabled')).toHaveLength(2);
  expect(calls.some(call => call.requestType === 'SetSceneItemTransform')).toBe(false);
});

it('机位引用被隐藏后重新核对，不切空画面，不改操作员设置', async () => {
  const { scenes, calls, responses } = fixture();
  const camera = '近景', wrapper = CAMERA_LOOK_PREFIX + camera;
  responses.set('GetSceneList', { scenes: [{ sceneName: camera }] });
  await scenes.prepareCameraLooks([camera]);
  scenes.cameraReferenceChanged(wrapper);
  responses.set('GetSceneItemList', { sceneItems: [{ sourceName: camera, sceneItemId: 1, sceneItemEnabled: false }] });
  calls.length = 0;
  await expect(scenes.compose('团播联动台·叠加·测试', [camera], {
    sceneName: camera, transform: DEFAULT_REFERENCE_CANVAS_TRANSFORM
  })).rejects.toThrow('机位已变化');
  expect(calls.every(call => call.requestType.startsWith('Get'))).toBe(true);
});

it('读取归属时机位被替换，不能沿用旧编号写入同名机位', async () => {
  const { scenes, calls, responses, client } = fixture();
  responses.set('GetSceneList', { scenes: [{ sceneName: '近景' }] });
  const send = client.call.bind(client);
  vi.spyOn(client, 'call').mockImplementation(async (type, data) => {
    const reply = await send(type, data);
    if (type === 'GetPersistentData') scenes.invalidateCamera('近景');
    return reply;
  });
  await expect(scenes.prepareComposition('团播联动台·叠加·测试', ['近景'])).rejects.toThrow('机位已变化');
  expect(calls.some(call => call.requestType === 'CreateSceneItem' || call.requestType === 'SetPersistentData')).toBe(false);
});

it.each(['原机位', '新增机位'])('特效引用新增来源后停止切换，保留新增内容和上一画面（%s）', async sourceUuid => {
  const { scenes, calls, responses, client } = fixture();
  const camera = '原机位', wrapper = CAMERA_LOOK_PREFIX + camera;
  responses.set('GetSceneList', { scenes: [{ sceneName: camera }] });
  const send = client.call.bind(client);
  const own = { sourceUuid: camera, sceneItemId: 1 };
  vi.spyOn(client, 'call').mockImplementation(async (type, data) => {
    if (type === 'CreateSceneItem' && typeof data === 'object' && data && 'sceneName' in data && data.sceneName === wrapper)
      scenes.cameraReferenceChanged(wrapper, own);
    return send(type, data);
  });
  await scenes.prepareCameraLooks([camera]);
  calls.length = 0;
  scenes.cameraReferenceChanged(wrapper, own);
  await scenes.prepareCameraLooks([camera]);
  expect(calls).toHaveLength(0);
  scenes.cameraReferenceChanged(wrapper, { sourceUuid, sceneItemId: 2 });
  responses.set('GetSceneItemList', { sceneItems: [{ sourceName: '新增来源', sceneItemId: 2, sceneItemEnabled: true }] });
  await expect(scenes.compose('团播联动台·叠加·测试', [camera], {
    sceneName: camera, transform: DEFAULT_REFERENCE_CANVAS_TRANSFORM
  })).rejects.toThrow('机位已变化');
  expect(calls.every(call => call.requestType.startsWith('Get'))).toBe(true);
});
