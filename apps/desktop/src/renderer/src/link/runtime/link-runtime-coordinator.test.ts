import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, type LinkAction } from '@tb/schema';
import type { LinkDesktopApi } from '@tb/core/link';
import { LinkRuntimeCoordinator } from './link-runtime-coordinator';
import { useRuntimeStore } from '../stores/runtime-store';
import { LatestPosition } from './latest-position';

const mocks = vi.hoisted(() => ({
  obsStatus: 'connected',
  activateManagedObsOutput: vi.fn(() => Promise.resolve()),
  executeObsAction: vi.fn<(action: LinkAction) => Promise<void>>(),
  executeMidiAction: vi.fn<(action: LinkAction) => Promise<void>>(() => Promise.resolve()),
  executeManagedMediaEvent: vi.fn<LinkDesktopApi['executeManagedMediaEvent']>(),
  seekManagedMedia: vi.fn<LinkDesktopApi['seekManagedMedia']>(),
  prepareObsMediaScenes: vi.fn<LinkDesktopApi['prepareObsMediaScenes']>().mockResolvedValue(),
  recordLog: vi.fn<(entry: Parameters<LinkDesktopApi['recordLog']>[0]) => Promise<void>>(() => Promise.resolve())
}));
vi.mock('../view-models/link-desktop-view-model', () => ({
  linkDesktopViewModel: {
    recordLog: mocks.recordLog,
    activateManagedObsOutput: mocks.activateManagedObsOutput,
    executeObsAction: mocks.executeObsAction,
    executeManagedMediaEvent: mocks.executeManagedMediaEvent,
    seekManagedMedia: mocks.seekManagedMedia,
    prepareObsMediaScenes: mocks.prepareObsMediaScenes
  }
}));
vi.mock('../stores/integration-store', () => ({
  useIntegrationStore: { getState: () => ({
    obs: { status: mocks.obsStatus },
    setMidiPorts: () => undefined,
    profile: { p1: { mtcInputPortProfileId: 'mtc', expectedFrameRate: '30' }, midiPortProfiles: [] }
  }) }
}));
vi.mock('../../registry/link-midi-adapter', () => ({
  LinkMidiAdapter: class {
    supports(action: LinkAction) { return action.kind.startsWith('midi.'); }
    execute(action: LinkAction) { return mocks.executeMidiAction(action); }
    openOutputs() { return Promise.resolve([]); }
    initialize() { return Promise.resolve([]); }
    subscribePorts() { return () => undefined; }
    dispose() { return undefined; }
  }
}));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); mocks.obsStatus = 'connected'; mocks.executeObsAction.mockReset(); mocks.executeManagedMediaEvent.mockReset(); mocks.seekManagedMedia.mockReset(); useRuntimeStore.getState().reset(); });

describe('LinkRuntimeCoordinator', () => {
  it('快速改位置：旧素材准备完成后不切旧画面，直接切最后点击的场景', async () => {
    let ready = (): void => { throw new Error('尚未准备'); };
    const preparing = new Promise<void>(resolve => { ready = resolve; });
    mocks.prepareObsMediaScenes.mockImplementationOnce(() => preparing);
    mocks.executeObsAction.mockResolvedValue();
    const project = parseLinkProject({ ...createEmptyLinkProject('快速定位'), playbackSource: 'internal', obsOutputMode: 'scenes',
      mediaAssets: [{ id: 'video', name: 'video', kind: 'video', relativePath: 'video.mp4', sha256: 'a'.repeat(64), byteLength: 10, durationMs: 10000, width: 360, height: 640 }],
      rundown: [{ id: 'song', title: '节目', visualLayers: [{ id: 'camera-layer', name: '机位' }, { id: 'video-layer', name: '视频' }],
        referenceMediaClips: [{ id: 'video-clip', assetId: 'video', label: '视频', layerId: 'video-layer', startTimecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 }, durationMs: 10000 }],
        cues: [{ id: 'camera', name: '机位', layerId: 'camera-layer', timecode: { hours: 0, minutes: 0, seconds: 6, frames: 0 }, durationMs: 2000,
          actions: [{ id: 'scene', label: '机位', kind: 'obs.setProgramScene', sceneName: 'Camera' }] }] }] });
    const coordinator = new LinkRuntimeCoordinator(project, 'C:/show/project.tblink');
    const settled = vi.fn(), failed = vi.fn();
    const queue = new LatestPosition((position, current) => coordinator.previewEditor('song', position, false, current), settled, failed);
    try {
      queue.push(1000); await Promise.resolve();
      queue.push(3000); queue.push(7000); ready();
      await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
      expect(mocks.seekManagedMedia).not.toHaveBeenCalled();
      expect(mocks.executeObsAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sceneName: 'Camera' }), 'editor');
      expect(failed).not.toHaveBeenCalled();
    } finally { coordinator.dispose(); }
  });
  it('只有音乐和灯光的歌：编辑器定位不要求 OBS 或工程保存位置，不发送任何画面请求', async () => {
    mocks.obsStatus = 'disconnected'; mocks.prepareObsMediaScenes.mockClear(); mocks.recordLog.mockClear();
    const project = parseLinkProject({ ...createEmptyLinkProject('只用灯光'), playbackSource: 'internal',
      rundown: [{ id: 'song', title: '歌曲', referenceAudio: { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 10000 } }] });
    const coordinator = new LinkRuntimeCoordinator(project, null);
    try {
      for (const position of [1000, 2000, 3000]) await expect(coordinator.previewEditor('song', position, false)).resolves.toBeUndefined();
      expect(mocks.executeObsAction).not.toHaveBeenCalled();
      expect(mocks.prepareObsMediaScenes).not.toHaveBeenCalled();
      expect(mocks.seekManagedMedia).not.toHaveBeenCalled();
      expect(mocks.recordLog.mock.calls.some(([entry]) => entry.level === 'error')).toBe(false);
    } finally { coordinator.dispose(); }
  });
  it('松手后旧视频帧定位失败仍记日志，同一视频最后选中的位置照常送到 OBS', async () => {
    const project = parseLinkProject({ ...createEmptyLinkProject('慢视频定位'),
      mediaAssets: [{ id: 'video', name: '视频', kind: 'video', relativePath: 'video.mp4', sha256: 'a'.repeat(64),
        byteLength: 200_000_000, durationMs: 44000, width: 2160, height: 3840 }],
      rundown: [{ id: 'song', title: '节目', visualLayers: [{ id: 'layer', name: '素材' }],
        referenceMediaClips: [{ id: 'clip', assetId: 'video', label: '视频', layerId: 'layer',
          startTimecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 }, durationMs: 44000 }], cues: [] }] });
    let rejectOld!: (error: Error) => void;
    const oldSeek = new Promise<void>((_, reject) => { rejectOld = reject; });
    mocks.seekManagedMedia.mockReturnValueOnce(oldSeek).mockResolvedValue();
    mocks.recordLog.mockClear();
    const coordinator = new LinkRuntimeCoordinator(project, 'C:/show/project.tblink');
    const settled = vi.fn(), failed = vi.fn();
    const queue = new LatestPosition((position, current) => coordinator.previewEditor('song', position, false, current), settled, failed);
    try {
      queue.push(1000);
      await vi.waitFor(() => expect(mocks.seekManagedMedia).toHaveBeenCalledOnce());
      queue.push(6000); queue.push(28100);
      rejectOld(new Error('旧位置没有就绪'));
      await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
      expect(mocks.seekManagedMedia.mock.calls.map(([request]) => request.event.sourceOffsetMs)).toEqual([1000, 28100]);
      expect(failed).not.toHaveBeenCalled();
      expect(mocks.recordLog.mock.calls.some(([entry]) => entry.message.includes('旧位置没有就绪'))).toBe(true);
      mocks.seekManagedMedia.mockRejectedValueOnce(new Error('此处没有就绪'));
      await expect(coordinator.previewEditor('song', 7000, false)).rejects.toThrow('此处没有就绪');
      await coordinator.previewEditor('song', 7000, false);
      await coordinator.previewEditor('song', 7500, false);
      expect(mocks.seekManagedMedia.mock.calls.map(([request]) => request.event.sourceOffsetMs)).toEqual([1000, 28100, 7000, 7500]);
    } finally { coordinator.dispose(); }
  });
  it('内部停止与暂停记录具体原因，不记为操作员动作；操作员停止照旧记录', async () => {
    vi.stubGlobal('window', globalThis); mocks.recordLog.mockClear();
    const project = parseLinkProject({ ...createEmptyLinkProject('停止来源'), playbackSource: 'internal', obsOutputMode: 'scenes',
      rundown: [{ id: 'song', title: '歌曲', cues: [] }] });
    const coordinator = new LinkRuntimeCoordinator(project, 'C:/shows/test.tblink');
    const entries = () => mocks.recordLog.mock.calls.map(([entry]) => entry);
    const stateReasons = () => entries().filter(entry => entry.category === 'state').map(entry => entry.details?.['reason']);
    const operatorMessages = () => entries().filter(entry => entry.category === 'operator').map(entry => entry.message);
    try {
      await coordinator.stopAndWait(false, '开始播放前停止上一首');
      expect(stateReasons()).toContain('开始播放前停止上一首');
      expect(operatorMessages()).toEqual([]);
      mocks.recordLog.mockClear();
      await coordinator.stopAndWait();
      expect(stateReasons()).toContain('操作员请求停止');
      expect(operatorMessages()).toEqual(['停止运行']);
    } finally { coordinator.dispose(); }
  });
  it('停止拖动直接更新 OBS，保持 idle，不准备正式音频或布防', async () => {
    mocks.executeObsAction.mockResolvedValue();
    const project = parseLinkProject({ ...createEmptyLinkProject('编辑预览'), playbackSource: 'internal', obsOutputMode: 'scenes',
      rundown: [{ id: 'song', title: '节目', cues: [{ id: 'camera', name: '机位', timecode: { hours: 0, minutes: 0, seconds: 2, frames: 0 },
        actions: [{ id: 'scene', label: '机位', kind: 'obs.setProgramScene', sceneName: 'Camera' }] }] }] });
    const coordinator = new LinkRuntimeCoordinator(project, 'C:\\show\\show.tblink');
    try {
      await coordinator.previewEditor('song', 3000, false);
      expect(mocks.executeObsAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sceneName: 'Camera' }), 'editor');
      expect(useRuntimeStore.getState().state).toBe('idle');
      mocks.executeObsAction.mockClear();
      const pending = coordinator.previewEditor('song', 4000, false);
      await coordinator.stopAndWait(); await pending;
      expect(mocks.executeObsAction).not.toHaveBeenCalled();
    } finally { coordinator.dispose(); }
  });
  it('定位失败后冻结后续拖动请求，显式停止后才能重新定位', async () => {
    mocks.executeObsAction.mockClear();
    mocks.executeObsAction.mockRejectedValueOnce(new Error('OBS 来源冲突')).mockResolvedValue();
    const project = parseLinkProject({ ...createEmptyLinkProject('错误冻结'), playbackSource: 'internal', obsOutputMode: 'scenes',
      rundown: [{ id: 'song', title: '节目', cues: [{ id: 'camera', name: '机位', timecode: { hours: 0, minutes: 0, seconds: 2, frames: 0 },
        actions: [{ id: 'scene', label: '机位', kind: 'obs.setProgramScene', sceneName: 'Camera' }] }] }] });
    const coordinator = new LinkRuntimeCoordinator(project, 'C:\\show\\show.tblink');
    try {
      await expect(coordinator.previewEditor('song', 3000, false)).rejects.toThrow('OBS 来源冲突');
      for (let position = 3100; position < 4000; position += 100) await coordinator.previewEditor('song', position, false);
      expect(mocks.executeObsAction).toHaveBeenCalledOnce();
      coordinator.cancelEditorPreview();
      await coordinator.previewEditor('song', 4000, false);
      expect(mocks.executeObsAction).toHaveBeenCalledTimes(2);
    } finally { coordinator.dispose(); }
  });
  it('一个机位出错后，手动点另一个机位仍可切换', async () => {
    mocks.executeObsAction.mockClear();
    mocks.executeObsAction.mockRejectedValueOnce(new Error('机位已删除')).mockResolvedValue();
    const project = parseLinkProject({ ...createEmptyLinkProject('机位切换'), rundown: [{ id: 'song', title: '节目',
      cues: ['A', 'B'].map((name, seconds) => ({ id: name, name, timecode: { hours: 0, minutes: 0, seconds, frames: 0 },
        actions: [{ id: 'action-' + name, label: name, kind: 'obs.setProgramScene', sceneName: name }] })) }] });
    const coordinator = new LinkRuntimeCoordinator(project, null);
    try {
      await expect(coordinator.previewEditor('song', 500, false)).rejects.toThrow('机位已删除');
      await coordinator.previewEditor('song', 1500, false);
      expect(mocks.executeObsAction).toHaveBeenCalledTimes(2);
      expect(mocks.executeObsAction).toHaveBeenLastCalledWith(expect.objectContaining({ sceneName: 'B' }), 'editor');
    } finally { coordinator.dispose(); }
  });
  it('显式停止将界面状态同步到已待机的控制器，不遗留暂停锁', async () => {
    const coordinator = new LinkRuntimeCoordinator(createEmptyLinkProject('停止状态同步'), null);
    useRuntimeStore.getState().setState({ state: 'paused', reason: '操作员暂停自动联动' });
    await coordinator.stopAndWait();
    expect(useRuntimeStore.getState().state).toBe('idle');
    expect(mocks.executeObsAction).not.toHaveBeenCalled();
    coordinator.dispose();
  });
});

