import type { OBSWebSocket } from 'obs-websocket-js';
import { DEFAULT_VJ_MIX, DEFAULT_VJ_SOURCE_LOOK, FULL_VJ_MESH, FULL_VJ_SLICE, vjMeshSchema, type VjChainEffect, type VjRegion } from '@tb/schema';
import { describe, expect, it, vi } from 'vitest';
import { ObsVjEngine } from './obs-vj-engine';

const scenePrefix = '团播联动台·VJ·';
const monitor = { monitorIndex: 1, monitorName: 'LED', monitorWidth: 1920, monitorHeight: 1080, monitorPositionX: 1920, monitorPositionY: 0 };

function fixture(canvas = { baseWidth: 1920, baseHeight: 1080 }) {
  const scenes = [{ sceneName: '直播机位', sceneUuid: 'live' }];
  const items = new Map<string, { sourceName: string; sceneItemId: number; sceneItemEnabled: boolean }[]>();
  const settings = new Map<string, unknown>();
  const persistent = new Map<string, unknown>();
  const mediaStates = new Map<string, string>();
  let mediaCursor = 0;
  const unloaded = new Set<string>();
  const writes: Parameters<OBSWebSocket['callBatch']>[0] = [];
  const call = vi.fn((name: string, data: Record<string, unknown> = {}): unknown => {
    const sceneUuid = typeof data.sceneUuid === 'string' ? data.sceneUuid : '';
    switch (name) {
      case 'GetSceneList': return { scenes, currentProgramSceneName: '直播机位' };
      case 'CreateScene': {
        if (typeof data.sceneName !== 'string') throw new Error('missing scene name');
        const created = { sceneName: data.sceneName, sceneUuid: `scene-${scenes.length}` };
        scenes.push(created); return { sceneUuid: created.sceneUuid };
      }
      case 'GetPersistentData': return { slotValue: persistent.get(String(data.slotName)) ?? null };
      case 'SetPersistentData': {
        const value = data.slotValue;
        if (typeof value !== 'boolean' && value !== undefined) persistent.set(String(data.slotName), value);
        return undefined;
      }
      case 'GetInputSettings': return { inputSettings: settings.get(String(data.inputName)) ?? {} };
      case 'GetInputKindList': return { inputKinds: ['text_gdiplus_v2'] };
      case 'GetMediaInputStatus': return { mediaState: mediaStates.get(String(data.inputName)) ?? 'OBS_MEDIA_STATE_PLAYING', mediaCursor: mediaCursor += 33, mediaDuration: unloaded.has(String(data.inputName)) ? 0 : 5000 };
      case 'GetVideoSettings': return canvas;
      case 'SetSceneItemTransform': return {};
      case 'GetSourceScreenshot': return { imageData: 'data:image/jpg;base64,vj' };
      case 'GetSourceFilterKindList': return { sourceFilterKinds: ['tblink_vj_mesh', 'tblink_vj_region'] };
      case 'GetSourceFilterList': return { filters: [] };
      case 'GetSceneItemList': return { sceneItems: items.get(sceneUuid) ?? [] };
      case 'CreateSceneItem':
      case 'CreateInput': {
        const entry = items.get(sceneUuid) ?? [];
        const sourceName = typeof data.inputName === 'string' ? data.inputName : scenes.find(scene => scene.sceneUuid === data.sourceUuid)?.sceneName;
        if (!sourceName) throw new Error('missing source name');
        if (name === 'CreateInput') settings.set(sourceName, data.inputSettings);
        const sceneItemId = entry.length + 1;
        entry.push({ sourceName, sceneItemId, sceneItemEnabled: false });
        items.set(sceneUuid, entry);
        return { sceneItemId };
      }
      default: throw new Error(`unexpected ${name}`);
    }
  });
  const callBatch = vi.fn(async (requests: typeof writes) => {
    writes.push(...requests);
    for (const entry of requests) if (entry.requestType === 'TriggerMediaInputAction') {
      const data = entry.requestData;
      const paused = data?.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE';
      mediaStates.set(String(data?.inputName), paused ? 'OBS_MEDIA_STATE_PAUSED' : 'OBS_MEDIA_STATE_PLAYING');
    }
    for (const entry of requests) if (entry.requestType === 'SetSceneItemEnabled') {
      const item = items.get(String(entry.requestData?.sceneUuid))?.find(item => item.sceneItemId === entry.requestData?.sceneItemId);
      if (item) item.sceneItemEnabled = entry.requestData?.sceneItemEnabled === true;
    }
    for (const entry of requests) if (entry.requestType === 'SetInputSettings' && typeof entry.requestData?.inputName === 'string')
      {
        const name = entry.requestData.inputName;
        settings.set(name, entry.requestData.inputSettings);
        if (entry.requestData.inputSettings.local_file === '') unloaded.add(name);
        else if (entry.requestData.inputSettings.local_file) { unloaded.delete(name); mediaStates.set(name, 'OBS_MEDIA_STATE_PLAYING'); }
      }
    await Promise.resolve();
    return requests.map(entry => ({ requestType: entry.requestType, requestStatus: { result: true, code: 100 } }));
  });
  const project = vi.fn(async () => Promise.resolve());
  const engine = new ObsVjEngine({ call, callBatch } as unknown as OBSWebSocket, {
    run: operation => operation(), request: operation => operation(), guard: (_current, operation) => operation(),
    validateTarget: async () => Promise.resolve(), project
  });
  return { engine, call, callBatch, writes, scenes, project, items, persistent, settings };
}

describe('独立 VJ 引擎', () => {
  it('OBS 重连时识别用混合场景编号命名的旧片槽，并核实归属后切至预备素材', async () => {
    const { engine, scenes, items, persistent, settings } = fixture();
    const asset = { kind: 'video' as const, deck: 'A' as const, path: 'C:/show/first.mp4', label: '开场', loop: true };
    await engine.launch(asset);
    const source = scenes.find(scene => scene.sceneName === scenePrefix + '独立图层·A')!;
    const mixer = scenes.find(scene => scene.sceneName === scenePrefix + '独立输出')!;
    const live = items.get(source.sceneUuid)!.find(item => item.sceneItemEnabled)!;
    const oldName = live.sourceName.replace(source.sceneUuid, mixer.sceneUuid);
    settings.set(oldName, settings.get(live.sourceName));
    live.sourceName = oldName;
    engine.invalidate();
    const read = () => engine.readSetup(() => Promise.resolve({ connection: 1, monitors: [monitor] }));
    await expect(read()).rejects.toThrow('归属');
    persistent.set('tblink.vj.item.' + source.sceneUuid + '.' + oldName, live.sceneItemId);
    await expect(read()).resolves.toMatchObject({ A: 'first.mp4' });
    await engine.warm([{ ...asset, path: 'C:/show/next.mp4' }], undefined, () => true);
    expect(live.sceneItemEnabled).toBe(true);
    await engine.launch({ ...asset, path: 'C:/show/next.mp4' });
    expect(live.sceneItemEnabled).toBe(false);
  });

  it('编号只投向指定屏，操作员确认后本机绑定可读回', async () => {
    const { engine, project } = fixture();
    const target = { connection: 1, monitor, enabled: true };
    await engine.map({ connection: 1, monitor, slice: FULL_VJ_SLICE, open: false });
    await engine.testPattern({ ...target, identify: 'show' });
    expect(project).toHaveBeenCalledOnce();
    expect(engine.snapshot().outputs[0]).toMatchObject({ identifying: true });
    await engine.testPattern({ ...target, enabled: false, identify: 'confirm', logicalIndex: 0 });
    engine.invalidate();
    const state = await engine.readSetup(() => Promise.resolve({ connection: 2, monitors: [monitor] }));
    expect(state.outputs[0]).toMatchObject({ identifying: false, confirmed: true, logicalIndex: 0, monitor });
  });

  it('已确认显示器换位后冻结换片，重新识别后再允许输出', async () => {
    const { engine } = fixture();
    const target = { connection: 1, monitor, enabled: true };
    await engine.map({ connection: 1, monitor, slice: FULL_VJ_SLICE, open: false });
    await engine.testPattern({ ...target, identify: 'show' });
    await engine.testPattern({ ...target, enabled: false, identify: 'confirm', logicalIndex: 0 });
    const moved = { ...monitor, monitorPositionX: 0 };
    engine.checkDisplays({ connection: 1, monitors: [moved] });
    const asset = { deck: 'A' as const, kind: 'image' as const, path: 'D:/star.png', label: '开场', loop: false };
    await expect(engine.launch(asset)).rejects.toThrow('重新确认');
    expect(engine.snapshot().outputs[0]?.confirmed).toBe(false);
    await engine.testPattern({ ...target, monitor: moved, identify: 'show' });
    await engine.testPattern({ ...target, monitor: moved, enabled: false, identify: 'confirm', logicalIndex: 0 });
    await expect(engine.launch(asset)).resolves.toMatchObject({ A: '开场' });
  });

  it('切换中断后核对已发的显隐，保留故障提示且不重复触发素材', async () => {
    const { engine, call, callBatch } = fixture();
    const asset = { deck: 'A' as const, kind: 'image' as const, path: 'D:/first.png', label: '开场', loop: false };
    await engine.launch(asset);
    const send = callBatch.getMockImplementation()!;
    let failures = 0;
    callBatch.mockImplementation(async requests => {
      const index = requests.findIndex(entry => entry.requestType === 'SetSceneItemEnabled' && entry.requestData?.sceneItemEnabled === true);
      if (index < 0) return send(requests);
      failures++;
      await send(requests.slice(0, index + 1));
      throw new Error('OBS 中断');
    });
    await expect(engine.launch({ ...asset, path: 'D:/next.png' })).rejects.toThrow('已核对');
    expect(failures).toBe(1);
    expect(engine.snapshot().cueFault).toContain('大屏画面无法确认');
    expect(call.mock.calls.at(-1)?.[0]).toBe('GetSceneItemList');
  });

  it('预备下一段只写隐藏来源，切换复用素材并还原播放位置', async () => {
    const { engine, writes } = fixture();
    const asset = { deck: 'A' as const, kind: 'video' as const, path: 'D:/loop.mp4', label: '副歌', loop: true };
    await engine.warm([asset], undefined, () => true);
    expect(engine.snapshot().A).toBeNull();
    const at = writes.length;
    await engine.launch({ ...asset, offsetMs: 450 });
    expect(writes.slice(at).some(entry => entry.requestType === 'SetInputSettings')).toBe(false);
    expect(writes.slice(at).find(entry => entry.requestType === 'SetMediaInputCursor')?.requestData).toMatchObject({ mediaCursor: 450 });
  });

  it('手动放入视频解码第一帧后停住，预览可以播放和暂停，跟歌触发仍正常播放', async () => {
    const { engine, writes, project } = fixture();
    const clip = { kind: 'video' as const, deck: 'B' as const, path: 'C:/show/movie.mp4', label: '排练', loop: true, canvasMix: DEFAULT_VJ_MIX };
    expect((await engine.launch(clip, () => true, true)).canvasPlaying).toBe(false);
    expect(writes.at(-1)).toMatchObject({ requestType: 'SetMediaInputCursor', requestData: { mediaCursor: 0 } });
    await engine.launchGroup([{ ...clip, offsetMs: 1560 }], DEFAULT_VJ_MIX, () => true, [], new Map(), true);
    expect(writes.at(-1)).toMatchObject({ requestType: 'SetMediaInputCursor', requestData: { mediaCursor: 1560 } });
    expect((await engine.canvasTransport('play')).canvasPlaying).toBe(true);
    expect((await engine.canvasTransport('pause')).canvasPlaying).toBe(false);
    expect(writes.at(-1)).toMatchObject({ requestType: 'TriggerMediaInputAction', requestData: { mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' } });
    await engine.launch(clip, () => true, true);
    await engine.launch(clip, () => true, true);
    expect(writes.filter(entry => entry.requestType === 'SetInputSettings').some(entry => entry.requestData.inputSettings.local_file === '')).toBe(true);
    const mark = writes.length;
    await engine.launch(clip);
    expect(writes.slice(mark).some(entry => entry.requestType === 'TriggerMediaInputAction' && entry.requestData?.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE')).toBe(false);
    expect(project).not.toHaveBeenCalled();
  });

  it('无舞台屏时两层在本地混合，移动和透明度写到混合场景且不打开投影', async () => {
    const { engine, project, writes, call } = fixture();
    const clip = { kind: 'image' as const, path: 'C:/show/a.png', label: '背景', loop: false, canvasMix: DEFAULT_VJ_MIX };
    await engine.launch({ ...clip, deck: 'A' });
    const { mix } = await engine.launch({ ...clip, deck: 'B', label: '前景' });
    expect(mix.layered).toBe(true);
    await engine.mixTo({ ...mix, B: { ...mix.B, placement: { x: 25, y: -10, scale: 50 }, level: 0.64 } });
    const transforms = writes.filter(entry => entry.requestType === 'SetSceneItemTransform');
    expect(transforms.at(-1)?.requestData).toMatchObject({
      sceneItemTransform: { positionX: 1440, positionY: 432, scaleX: 0.5, scaleY: 0.5 }
    });
    const filters = writes.filter(entry => entry.requestType === 'SetSourceFilterSettings');
    expect(filters.at(-1)?.requestData).toMatchObject({ filterSettings: { opacity: 0.64 } });
    await engine.readFrame(null);
    expect(call).toHaveBeenCalledWith('GetSourceScreenshot', expect.objectContaining({ sourceName: scenePrefix + '独立输出' }));
    expect(engine.snapshot().outputs).toEqual([]);
    expect(project).not.toHaveBeenCalled();
  });

  it('直接触发图片和循环视频，混合和调色只作用于 VJ 图层', async () => {
    const { engine, call, writes } = fixture();
    await engine.launch({ deck: 'A', kind: 'video', label: '节拍', path: 'C:/show/a.mp4', loop: true });
    await engine.launch({ deck: 'B', kind: 'image', label: '背景', path: 'C:/show/b.png', loop: false });
    const mix = { ...DEFAULT_VJ_MIX, crossfade: 0.25, B: { ...DEFAULT_VJ_MIX.B, blend: 'screen' as const, hue: 40 } };
    expect(await engine.mixTo(mix)).toMatchObject({ A: '节拍', B: '背景', mix });
    expect(writes.find(entry => entry.requestType === 'SetInputMute')?.requestData).toMatchObject({ inputMuted: true });
    expect(writes.find(entry => entry.requestType === 'TriggerMediaInputAction')?.requestData).toMatchObject({ mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART' });
    const filterWrites = writes.filter(entry => entry.requestType === 'SetSourceFilterSettings').map(entry => entry.requestData);
    expect(filterWrites.find(data => typeof data?.sourceName === 'string' && data.sourceName.endsWith('B0·image')
      && JSON.stringify(data.filterSettings).includes('"hue_shift":40'))?.filterSettings).toMatchObject({ hue_shift: 40, opacity: 1 });
    expect(filterWrites.find(data => data?.sourceName === scenePrefix + '混合图层·B'
      && JSON.stringify(data.filterSettings).includes('"opacity":0.25'))?.filterSettings).toEqual({ opacity: 0.25 });
    expect(writes.filter(entry => entry.requestType === 'SetSceneItemBlendMode').at(-1)?.requestData).toMatchObject({ sceneItemBlendMode: 'OBS_BLEND_SCREEN' });
    await expect(engine.readFrame(null)).resolves.toBe('data:image/jpg;base64,vj');
    expect(call).toHaveBeenCalledWith('GetSourceScreenshot', expect.objectContaining({ sourceName: scenePrefix + '独立输出' }));
    await expect(engine.eject('A')).resolves.toMatchObject({ A: null, B: '背景' });
    expect(writes.every(entry => !['SetCurrentProgramScene', 'SetCurrentPreviewScene', 'StartStream'].includes(entry.requestType))).toBe(true);
  });

  it('竖屏小监看限制长边，只在首次取帧读取画布尺寸', async () => {
    const { engine, call } = fixture({ baseWidth: 1080, baseHeight: 1920 });
    await engine.launch({ deck: 'A', kind: 'image', label: '画面', path: 'C:/show/b.png', loop: false });
    call.mockClear();
    await engine.readFrame(null);
    await engine.readFrame(null);
    expect(call.mock.calls.filter(([name]) => name === 'GetVideoSettings')).toHaveLength(1);
    expect(call).toHaveBeenCalledWith('GetSourceScreenshot', expect.objectContaining({ imageHeight: 768 }));
  });

  it('两个显示器各自裁切同一个 VJ 输出，同时保留直播场景和其他场景', async () => {
    const { engine, writes, project, call } = fixture();
    await engine.launch({ deck: 'A', kind: 'image', label: '背景', path: 'C:/show/b.png', loop: false });
    const left = { connection: 1, monitor, slice: { ...FULL_VJ_SLICE, right: 50 }, open: true };
    const right = { ...left, monitor: { ...monitor, monitorIndex: 2 }, slice: { ...FULL_VJ_SLICE, left: 50, rotation: 90 as const } };
    await engine.map(left);
    await engine.map(right);
    expect(project.mock.calls).toEqual([[left, scenePrefix + '屏幕 2'], [right, scenePrefix + '屏幕 3']]);
    const transforms = writes.filter(entry => entry.requestType === 'SetSceneItemTransform').slice(-2);
    expect(transforms).toMatchObject([
      { requestData: { sceneItemTransform: { cropLeft: 0, cropRight: 960, rotation: 0 } } },
      { requestData: { sceneItemTransform: { cropLeft: 960, cropRight: 0, rotation: 90, positionX: 1920, boundsWidth: 1080 } } }
    ]);
    expect(engine.snapshot().outputs.map(display => display.index)).toEqual([1, 2]);
    await engine.readFrame(2);
    expect(call).toHaveBeenCalledWith('GetSourceScreenshot', expect.objectContaining({ sourceName: scenePrefix + '屏幕 3' }));
  });

  it('遇到用户自己的同名场景时报错，保留所有来源', async () => {
    const { engine, scenes, writes } = fixture();
    scenes.push({ sceneName: scenePrefix + '独立输出', sceneUuid: 'user-scene' });
    await expect(engine.launch({ deck: 'A', kind: 'image', label: '背景', path: 'C:/show/b.png', loop: false })).rejects.toThrow('同名场景');
    expect(writes).toEqual([]);
  });

  it('效果排在图层推子之前，且下一段素材接续同一条效果链', async () => {
    const { engine, writes } = fixture();
    const color: VjChainEffect = { id: '81f5123f-4ff5-42da-a0ab-396cad5337a1', kind: 'color', enabled: true, saturation: -0.2, brightness: 0, contrast: 0, hue: 0 };
    const sharp: VjChainEffect = { id: '1d4c8391-3561-4a49-b53d-342d1dd7c153', kind: 'sharpen', enabled: false, amount: 0.5 };
    await engine.mixTo({ ...DEFAULT_VJ_MIX, A: { ...DEFAULT_VJ_MIX.A, effects: [color, sharp] } });
    await engine.launch({ deck: 'A', kind: 'image', path: 'C:/show/a.png', label: 'A', loop: false });
    await engine.launch({ deck: 'A', kind: 'image', path: 'C:/show/b.png', label: 'B', loop: false });
    const indexed = writes.filter(entry => entry.requestType === 'SetSourceFilterIndex').slice(-3).map(entry => entry.requestData);
    expect(indexed).toMatchObject([
      { filterName: '团播联动台·VJ 调色', filterIndex: 0 },
      { filterName: `团播联动台·VJ 效果·${sharp.id}`, filterIndex: 1 },
      { filterName: `团播联动台·VJ 效果·${color.id}`, filterIndex: 2 }
    ]);
    const bypassed = writes.filter(entry => entry.requestType === 'SetSourceFilterEnabled');
    expect(bypassed).toHaveLength(2);
    expect(bypassed.at(-1)?.requestData).toMatchObject({ filterEnabled: false });
    expect(bypassed.at(-1)?.requestData?.sourceName).toContain('A1');
  });

  it('网格变形只写各屏的自有场景，断开后可读回相同显示器', async () => {
    const { engine, writes } = fixture();
    const mesh = FULL_VJ_MESH.map((point, index) => index === 4 ? { x: 65, y: 45 } : point);
    expect(vjMeshSchema.safeParse(mesh).success).toBe(true);
    expect(vjMeshSchema.safeParse(mesh.map((point, index) => index === 4 ? { x: 100, y: 0 } : point)).success).toBe(false);
    await engine.map({ connection: 1, monitor, slice: FULL_VJ_SLICE, mesh, open: false });
    expect(writes.find(entry => entry.requestType === 'CreateSourceFilter')?.requestData).toMatchObject({
      sourceName: scenePrefix + '屏幕 2', filterKind: 'tblink_vj_mesh', filterSettings: { x4: 0.65, y4: 0.45 }
    });
    engine.invalidate();
    const restored = await engine.readSetup(() => Promise.resolve({ connection: 2, monitors: [monitor] }));
    expect(restored.outputs).toEqual([{ monitor, identifying: false, index: monitor.monitorIndex, label: monitor.monitorName, slice: FULL_VJ_SLICE, mesh }]);
  });

  it('整组准备后再同批上屏、清掉本组未指定的层，并保留黑场', async () => {
    const { engine, call, writes } = fixture();
    const asset = { kind: 'image' as const, label: '背景', path: 'C:/show/a.png', loop: false };
    await engine.launch({ ...asset, deck: 'B' });
    await engine.mixTo({ ...DEFAULT_VJ_MIX, blackout: true });
    const requestsBefore = writes.length;
    const groupMix = { ...DEFAULT_VJ_MIX, extra: [{ deck: 'C' as const, name: '前景', settings: DEFAULT_VJ_MIX.A }] };
    const state = await engine.launchGroup([{ ...asset, deck: 'A' }, { ...asset, deck: 'C', label: '前景' }], groupMix);
    expect(state.loaded).toEqual([{ deck: 'A', label: '背景' }, { deck: 'C', label: '前景' }]);
    expect(state.mix.blackout).toBe(true);
    expect(writes.slice(requestsBefore).filter(entry => entry.requestType === 'SetSceneItemEnabled' && entry.requestData?.sceneItemEnabled === true)).toHaveLength(6);
    expect(call.mock.calls.some(([operation]) => operation === 'SetCurrentProgramScene')).toBe(false);
  });

  it('大屏独立区域定位后暂停到段内位置，进入空白时撤下区域视频', async () => {
    const { engine, writes } = fixture();
    const video = { assetId: 'clip', kind: 'video' as const, label: '区域视频', path: 'C:/show/clip.mp4' };
    const local: VjRegion = { id: 'baab32af-a86b-4780-afa3-599ace1c60c8', name: '左区', slice: FULL_VJ_SLICE, destination: { left: 0, top: 0, right: 50, bottom: 100 },
      source: { kind: 'asset', assetId: video.assetId, loop: true } };
    const output = { connection: 1, monitor, slice: FULL_VJ_SLICE, open: false, regions: [local],
      regionOffsets: [{ region: local.id, screen: 1, offsetMs: 1234 }] };
    await engine.launchGroup([], DEFAULT_VJ_MIX, () => true, [output], new Map([[video.assetId, video]]), true);
    expect(writes.filter(request => request.requestType === 'SetMediaInputCursor').at(-1)?.requestData).toMatchObject({ mediaCursor: 1234 });
    const before = writes.length;
    await engine.launchGroup([], DEFAULT_VJ_MIX);
    const cleared = writes.slice(before);
    expect(cleared.some(request => request.requestType === 'SetSourceFilterSettings'
      && JSON.stringify(request.requestData?.filterSettings) === JSON.stringify({ opacity: 0 }))).toBe(true);
    expect(cleared.some(request => request.requestType === 'TriggerMediaInputAction'
      && request.requestData?.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP')).toBe(true);
  });

  it('同一屏幕切换独立素材和推子前图层，区域画布调节保留视频播放位置', async () => {
    const { engine, call, callBatch, writes, scenes } = fixture();
    const video = { assetId: 'clip', kind: 'video' as const, label: '区域视频', path: 'C:/show/clip.mp4' };
    const assets = new Map([[video.assetId, video]]);
    const local: VjRegion = { id: 'baab32af-a86b-4780-afa3-599ace1c60c8', name: '左区', slice: FULL_VJ_SLICE, destination: { left: 0, top: 0, right: 50, bottom: 100 },
      source: { kind: 'asset', assetId: video.assetId, loop: true } };
    const layer: VjRegion = { ...local, id: '539465fc-94b4-44d9-860b-09ebe2a63cab', name: '右区', destination: { ...local.destination, left: 50, right: 100 }, source: { kind: 'layer', deck: 'A' } };
    const output = { connection: 1, monitor, slice: FULL_VJ_SLICE, open: false, regions: [local, layer] };
    await engine.map(output, assets);
    const look = { ...DEFAULT_VJ_SOURCE_LOOK, flipX: true, scaleY: 120, x: 10, rotation: 30, opacity: 0.65 };
    const checkpoint = writes.length;
    const updated = { ...output, regions: [{ ...local, look }, layer] };
    await engine.map(updated, assets);
    expect(writes.slice(checkpoint).map(request => request.requestType)).toEqual(['SetSceneItemTransform', 'SetSourceFilterSettings']);
    const transform = writes[checkpoint];
    expect(transform?.requestType === 'SetSceneItemTransform' && transform.requestData)
      .toMatchObject({ sceneItemTransform: { scaleX: -1, scaleY: 1.2, rotation: 30, positionX: 1152 } });
    const reframed = { ...updated.regions[0]!, slice: { ...FULL_VJ_SLICE, right: 75 }, destination: { left: 10, top: 10, right: 40, bottom: 90 } };
    const beforeDrag = writes.length;
    await engine.map({ ...updated, slice: reframed.slice, regions: [reframed, layer] }, assets);
    const geometryWrites = writes.slice(beforeDrag).filter(request => request.requestType === 'SetSceneItemTransform');
    expect(writes.length - beforeDrag).toBe(2);
    expect(geometryWrites.map(request => request.requestData.sceneItemTransform)).toMatchObject([
      { cropRight: 480 }, { positionX: 192, positionY: 108, boundsWidth: 576 }
    ]);
    await expect(engine.readFrame({ monitorIndex: 1, regionId: local.id })).resolves.toContain('data:image/');
    expect(call).toHaveBeenLastCalledWith('GetSourceScreenshot', expect.objectContaining({ sourceName: scenePrefix + '屏幕 2·区域·' + local.id + '·0' }));
    const mixRegion = { ...local, source: { kind: 'mix' as const } };
    const sliceOnly = { ...updated, regions: [mixRegion, layer] };
    await engine.launchGroup([{ ...video, deck: 'A', loop: true }], { ...DEFAULT_VJ_MIX, crossfade: 1 }, () => true, [sliceOnly], assets);
    const monitorScene = scenes.find(scene => scene.sceneName === scenePrefix + '屏幕 2')?.sceneUuid;
    const mixedScene = scenes.find(scene => scene.sceneName === scenePrefix + '独立输出')?.sceneUuid;
    const commit = callBatch.mock.calls.at(-1)?.[0] ?? [];
    for (const scene of [monitorScene, mixedScene]) {
      expect(commit.some(request => request.requestType === 'SetSceneItemEnabled'
        && request.requestData?.sceneItemEnabled === true && request.requestData.sceneUuid === scene)).toBe(true);
    }
    engine.invalidate();
    await expect(engine.readSetup(() => Promise.resolve({ connection: 1, monitors: [monitor] }))).resolves.toMatchObject({
      A: 'clip.mp4', mix: { crossfade: 1 }, outputs: [{ index: 1, regions: sliceOnly.regions }]
    });
    await engine.readFrame({ monitorIndex: 1, regionId: local.id });
    expect(call).toHaveBeenLastCalledWith('GetSourceScreenshot', expect.objectContaining({ sourceName: scenePrefix + '屏幕 2·区域·' + local.id + '·1' }));
  });

  it('指针尚未松开就向大屏写入变换，松手只保存一次，取消恢复原位置', async () => {
    const { engine, call } = fixture();
    const id = '1d4c8391-3561-4a49-b53d-342d1dd7c153';
    const destination = { left: 0, top: 0, right: 50, bottom: 50 };
    const region = { id, name: '左区', slice: FULL_VJ_SLICE, destination };
    await engine.map({ connection: 1, monitor, slice: FULL_VJ_SLICE, regions: [region], open: false });
    call.mockClear();
    const position = (left: number) => ({ kind: 'destination' as const, value: { ...destination, left, right: left + 50 } });
    const drag = { id: '6e917915-7dc9-41bb-880e-d8991a2f9e2d', connection: 1, monitor, regionId: id };
    await engine.dragGeometry({ ...drag, phase: 'begin', geometry: position(4) });
    await engine.dragGeometry({ id: drag.id, phase: 'move', geometry: position(10) });
    expect(call.mock.calls.filter(([name]) => name === 'SetSceneItemTransform').map(([, value]) => value)).toMatchObject([
      { sceneItemTransform: { positionX: 76.8 } }, { sceneItemTransform: { positionX: 192 } }
    ]);
    expect(call.mock.calls.filter(([name]) => name === 'SetPersistentData')).toHaveLength(0);
    expect(engine.snapshot().outputs[0]?.regions?.[0]?.destination).toEqual(destination);
    await expect(engine.dragGeometry({ id: drag.id, phase: 'finish', geometry: position(10) })).resolves
      .toMatchObject([{ destination: position(10).value }]);
    expect(call.mock.calls.filter(([name]) => name === 'SetSceneItemTransform')).toHaveLength(2);
    expect(call.mock.calls.filter(([name]) => name === 'SetPersistentData')).toHaveLength(1);
    await engine.dragGeometry({ ...drag, phase: 'begin', geometry: position(25) });
    await engine.dragGeometry({ id: drag.id, phase: 'cancel' });
    expect(call.mock.calls.filter(([name]) => name === 'SetSceneItemTransform').at(-1)?.[1]).toMatchObject({ sceneItemTransform: { positionX: 192 } });
    expect(call.mock.calls.filter(([name]) => name === 'SetPersistentData')).toHaveLength(1);
  });
});
