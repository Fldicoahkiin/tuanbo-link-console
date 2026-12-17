import { describe, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, type AudioTrack } from '@tb/schema';
import { compileRundownTimelineCues, materialSceneNames } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { hasRecoverableVideo } from './recover-program-audio';
import { createWorkspaceActions } from './workspace-actions';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { setReferenceAudioCommand } from '@tb/core/link';

const source = { assetId: 'audio', relativePath: 'assets/source.wav', sha256: 'b'.repeat(64), durationMs: 12000 };
vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: {
  ensureMediaAudioUrl: vi.fn(() => Promise.resolve('audio-url')),
  importMediaAsset: vi.fn(),
  importReferenceAudio: vi.fn(() => Promise.resolve(source)),
  renderAudioSegments: vi.fn(({ tracks }: { tracks: AudioTrack[] }) => {
    const rendered = { ...source, durationMs: Math.max(...tracks.flatMap(track => track.segments.map(segment => segment.startMs + segment.durationMs))) };
    return Promise.resolve({ ...rendered, timeline: { source: rendered, segments: [{ id: 'mix', startMs: 0, sourceOffsetMs: 0, durationMs: rendered.durationMs }], tracks } });
  })
}, linkFileViewModel: { getPathForFile: (file: File) => file.name } }));

it('首页按当前素材清单识别能恢复的视频原声，静音片段和其他类型不参与', () => {
  fixture(false, false, true);
  const project = useDocumentStore.getState().project!;
  const item = project.rundown[0]!;
  expect(hasRecoverableVideo(project, item)).toBe(true);
  expect(hasRecoverableVideo(project, { ...item, referenceMediaClips: item.referenceMediaClips.map(clip => ({ ...clip, embeddedAudioEnabled: false })) })).toBe(false);
  expect(hasRecoverableVideo({ ...project, mediaAssets: [] }, item)).toBe(false);
  expect(hasRecoverableVideo(project, item)).toBe(true);
});

function fixture(locked = false, withCue = false, withClip = false, visible = true) {
  const project = parseLinkProject({ ...createEmptyLinkProject('素材场景'), obsOutputMode: 'scenes',
    mediaAssets: [{ id: 'video', name: '片段.mp4', kind: 'video', relativePath: 'assets/video.mp4', sha256: 'a'.repeat(64), byteLength: 10, durationMs: 12000, width: 1080, height: 1920 }],
    rundown: [{ id: 'song', title: '节目', referenceMediaClips: withClip ? [{ id: 'clip', assetId: 'video', label: '视频', startTimecode: { hours: 0, minutes: 0, seconds: 1, frames: 0 }, durationMs: 2000, layerId: 'layer' }] : [], cues: withCue ? [{ id: 'cue', name: '机位', timecode: { hours: 0, minutes: 0, seconds: 1, frames: 0 }, durationMs: 2000, layerId: 'layer', actions: [{id: 'action', label: '场景', kind: 'obs.setProgramScene', sceneName: 'Camera'}] }] : [], visualLayers: [{ id: 'layer', name: '画面', visible, locked }] }]
  });
  useDocumentStore.getState().setProject(project, 'C:/test/show.tblink');
  // The editor works on the opened project, where an empty track is already gone.
  const opened = useDocumentStore.getState().project!;
  const notify = vi.fn(), setSelectedClipId = vi.fn();
  const actions = createWorkspaceActions({ project: opened, projectPath: 'C:/test/show.tblink', documentId: useDocumentStore.getState().documentId, item: opened.rundown[0]!, cue: null,
    playheadMs: 3000, coordinator: null, execute: useDocumentStore.getState().execute, notify,
    setSelectedCueId: vi.fn(), setSelectedClipId, setSelectedAssetId: vi.fn(), setSelectedObsResource: vi.fn() });
  return { actions, notify, setSelectedClipId, sceneName: materialSceneNames(project.projectId, project.mediaAssets[0]!).sceneName };
}

describe('从文件直接编排素材', () => {
  const image = { id: 'still', name: '图层.psd', kind: 'image' as const, folderId: null, relativePath: 'assets/reference-media/example.png',
    sha256: 'c'.repeat(64), byteLength: 10, width: 1920, height: 1080 };
  const video = { ...image, kind: 'video' as const, id: 'timed', name: '过场.mxf', relativePath: 'assets/reference-media/example.mxf',
    sha256: 'd'.repeat(64), durationMs: 2000 };
  const drop = { start: 0, layer: 'layer', pictureOnly: false };
  const files = [new File([], image.name), new File([], video.name)];
  it('多文件连续放置，碰到机位时整组在上方同一轨，原声只混一次，撤销重做连同素材库', async () => {
    const { actions, notify } = fixture(false, true);
    const before = useDocumentStore.getState().project;
    vi.spyOn(linkDesktopViewModel, 'importMediaAsset').mockResolvedValueOnce(image).mockResolvedValueOnce(video).mockResolvedValueOnce(video);
    const sound = vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockClear().mockResolvedValue(source);
    const mix = vi.spyOn(linkDesktopViewModel, 'renderAudioSegments').mockClear();
    await actions.importMedia([...files, files[1]!], null, drop);
    expect(notify.mock.calls.filter(([, tone]) => tone === 'error')).toEqual([]);
    const project = useDocumentStore.getState().project!;
    const item = project.rundown[0]!;
    expect(project.mediaAssets).toHaveLength(3);
    expect(item.visualLayers).toHaveLength(2);
    expect(item.referenceMediaClips.map(clip => [clip.layerId, clip.startTimecode.seconds, clip.durationMs]))
      .toEqual([0, 5, 7].map(seconds => [item.visualLayers[0]!.id, seconds, seconds === 0 ? 5000 : 2000]));
    expect(item.referenceAudio?.timeline?.tracks?.map(track => track.segments[0]!.startMs)).toEqual([5000, 7000]);
    expect(item.referenceMediaClips[1]?.embeddedAudioEnabled).toBe(false);
    expect(mix).toHaveBeenCalledTimes(1);
    expect(sound).toHaveBeenCalledTimes(1);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
    useDocumentStore.getState().redo();
    const redone = useDocumentStore.getState().project!;
    expect({ ...redone, updatedAt: project.updatedAt }).toEqual(project);
  });

  it('Shift 只放画面，复用相同文件，保留原有机位和音轨', async () => {
    const { actions } = fixture(false, true);
    vi.spyOn(linkDesktopViewModel, 'importMediaAsset').mockResolvedValueOnce({ ...video, sha256: 'a'.repeat(64) });
    const sound = vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockClear();
    await actions.importMedia([files[1]!], null, { ...drop, pictureOnly: true });
    const project = useDocumentStore.getState().project!;
    expect(project.mediaAssets).toHaveLength(1);
    expect(project.rundown[0]!.referenceMediaClips[0]).toMatchObject({ assetId: 'video', embeddedAudioEnabled: false });
    expect(project.rundown[0]!.referenceAudio).toBeUndefined();
    expect(sound).not.toHaveBeenCalled();
  });

  it('轨道锁定时不读文件，序列中途损坏时不擅自跳过或改变切点', async () => {
    const locked = fixture(true, true);
    const read = vi.spyOn(linkDesktopViewModel, 'importMediaAsset').mockClear();
    await locked.actions.importMedia(files, null, drop);
    expect(read).not.toHaveBeenCalled();
    const { actions, notify } = fixture(false, true);
    const before = useDocumentStore.getState().project;
    read.mockResolvedValueOnce(image).mockRejectedValueOnce(new Error('视频损坏'));
    await actions.importMedia(files, null, drop);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('视频损坏'), 'error');
    expect(useDocumentStore.getState().project).toBe(before);
  });
});

describe('拖入 OBS 场景', () => {
  it('批量导入 VJ 视频和图片只入库，不在播放头叠加片段，也不提取原声', async () => {
    const { actions, notify } = fixture();
    const asset = useDocumentStore.getState().project!.mediaAssets[0]!;
    vi.spyOn(linkDesktopViewModel, 'importMediaAsset')
      .mockResolvedValueOnce({ ...asset, id: 'video-a', name: 'a.mp4', relativePath: 'assets/a.mp4', sha256: 'b'.repeat(64) })
      .mockResolvedValueOnce({ ...asset, id: 'image', kind: 'image', name: 'b.png', relativePath: 'assets/b.png', sha256: 'c'.repeat(64) });
    const audio = vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockClear();
    await actions.importMedia([new File([], 'a.mp4'), new File([], 'b.png'), new File([], '原声.wav')], null, 'vj-library');
    const project = useDocumentStore.getState().project!;
    expect(project.mediaAssets.map(file => file.id)).toEqual(['video', 'video-a', 'image']);
    expect(project.rundown[0]!.referenceMediaClips).toHaveLength(0);
    expect(audio).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('原声.wav：请选择视频或图片作为 VJ 素材', 'error');
  });
  it('重复拖入已入库的 VJ 素材可继续选择，不创建副本或修改时间线', async () => {
    const { actions, notify } = fixture();
    const before = useDocumentStore.getState().project!;
    const asset = before.mediaAssets[0]!;
    vi.spyOn(linkDesktopViewModel, 'importMediaAsset').mockResolvedValueOnce({ ...asset, id: 'other-copy' });
    await actions.importMedia([new File([], 'copy.mp4')], null, 'vj-library');
    expect(useDocumentStore.getState().project).toBe(before);
    expect(notify).toHaveBeenCalledWith(`素材库已有「${asset.name}」，已选中。`);
  });

  it('从文件夹拖入 VJ 时间线，已有视频与新图片从落点起按顺序放在同一条 VJ 轨', async () => {
    const { actions } = fixture(false, true);
    const before = useDocumentStore.getState().project!;
    const video = before.mediaAssets[0]!;
    vi.spyOn(linkDesktopViewModel, 'importMediaAsset').mockResolvedValueOnce(video)
      .mockResolvedValueOnce({ ...video, id: 'photo', kind: 'image', name: 'photo.png', sha256: 'c'.repeat(64) });
    await actions.importVjToTimeline([new File([], 'video.mp4'), new File([], 'photo.png')], 2000, null);
    const current = useDocumentStore.getState().project!;
    const item = current.rundown[0]!;
    const added = item.cues.filter(cue => cue.actions.some(action => action.kind === 'vj.launch'));
    expect(added.map(cue => cue.timecode.seconds)).toEqual([2, 14]);
    expect(new Set(added.map(cue => cue.layerId)).size).toBe(1);
    expect(added[0]?.layerId).not.toBe(before.rundown[0]!.cues[0]?.layerId);
    expect(item.pixelTrack).toEqual(before.rundown[0]!.pixelTrack);
    expect(current.mediaAssets).toHaveLength(2);
  });

  it('VJ 片段加入自己的时间线，可与已有机位同时出现，撤销保留原机位', () => {
    const { actions } = fixture(false, true);
    const before = useDocumentStore.getState().project!;
    const camera = before.rundown[0]!.cues[0]!;
    const trigger = { id: 'vj-action', kind: 'vj.launch' as const, label: '背景视频', assetId: 'video', deck: 'A' as const, take: true, loop: true };
    expect(actions.addVjCue(trigger)).toBe(true);
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.cues.find(cue => cue.id === camera.id)).toEqual(camera);
    const stage = item.cues.find(cue => cue.actions.some(action => action.id === trigger.id))!;
    expect(stage.layerId).toBeTruthy();
    expect(stage.layerId).not.toBe(camera.layerId);
    expect(item.pixelTrack).toEqual(before.rundown[0]!.pixelTrack);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('外接大屏与 OBS 混合各占自己的轨道，落到另一种输出的轨道也不共用显隐开关', () => {
    const { actions } = fixture();
    const native = { id: 'screen', kind: 'vj.phosphorColumn' as const, label: '背景', column: 1 };
    const obs = { id: 'mix', kind: 'vj.launch' as const, label: '混合', assetId: 'video', deck: 'A' as const, take: true, loop: true };
    const track = (id: string) => useDocumentStore.getState().project!.rundown[0]!.cues.find(c => c.actions.some(a => a.id === id))!.layerId;
    expect(actions.addVjCue(native, 0, null, 1000)).toBe(true);
    expect(actions.addVjCue(obs, 2000, track('screen'), 1000)).toBe(true);
    expect(track('screen')).not.toBe(track('mix'));
    expect(actions.addVjCue({ ...native, id: 'next' }, 4000, track('mix'), 1000)).toBe(true);
    expect(track('next')).toBe(track('screen'));
  });
  it('循环视频每次从头静音播放，整个区间用同一轨，一次撤销', () => {
    const { actions } = fixture();
    const before = useDocumentStore.getState().project;
    expect(actions.addVjMaterial('video', 3)).toBe(true);
    const clips = useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips;
    expect(clips.map(clip => clip.startTimecode.seconds)).toEqual([3, 15, 27]);
    expect(clips.map(clip => clip.sourceOffsetMs)).toEqual([0, 0, 0]);
    expect(clips.every(clip => clip.embeddedAudioEnabled === false)).toBe(true);
    expect(new Set(clips.map(clip => clip.layerId)).size).toBe(1);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('动作 MIDI 在播放头创建单个触发点，撤销还原轨道和动作', () => {
    const { actions } = fixture();
    const before = useDocumentStore.getState().project;
    const note = { id: 'resolume', kind: 'midi.noteOn' as const, label: 'Resolume 片段', portProfileId: 'action', channel: 2, note: 61, velocity: 110, durationMs: 80 };
    expect(actions.addMidiCue(note)).toBe(true);
    const cue = useDocumentStore.getState().project!.rundown[0]!.cues[0]!;
    expect(cue).toMatchObject({ name: note.label, timecode: { seconds: 3 }, actions: [note] });
    expect(cue.durationMs).toBeUndefined();
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('只有隐藏轨时，新加的 VJ 触发点仍进入正式播放时间线', () => {
    const { actions } = fixture(false, true, false, false);
    const note = { id: 'chorus', kind: 'midi.noteOn' as const, label: '副歌', portProfileId: 'vj-output', channel: 1, note: 62, velocity: 127 };
    expect(actions.addMidiCue(note)).toBe(true);
    const project = useDocumentStore.getState().project!;
    const scheduled = compileRundownTimelineCues(project.rundown[0]!, project.timebase.frameRate);
    expect(scheduled.map(event => event.cue.actions)).toEqual([[note]]);
  });
  it('VJ 画面立即落在播放头，可撤销，不提取或混入视频原声', () => {
    const { actions } = fixture();
    const audio = vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockClear();
    actions.addAssetClip('video', 4000, undefined, true);
    const state = useDocumentStore.getState();
    expect(state.project!.rundown[0]!.referenceMediaClips[0]).toMatchObject({ embeddedAudioEnabled: false, startTimecode: { seconds: 4 } });
    expect(state.project!.rundown[0]!.referenceAudio).toBeUndefined();
    expect(audio).not.toHaveBeenCalled();
    state.undo();
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips).toHaveLength(0);
  });
  it('添加原声只调用正式提取，不再生成监听用低采样率预览；解码失败不丢弃音轨', async () => {
    const { actions, notify } = fixture();
    const preview = vi.spyOn(linkDesktopViewModel, 'ensureMediaAudioUrl').mockClear();
    vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockRejectedValueOnce(new Error('读取失败'));
    actions.addAssetClip('video', 0);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('添加视频原声失败：读取失败', 'error'));
    expect(preview).not.toHaveBeenCalled();
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips).toHaveLength(0);
  });
  it('30 fps 非整毫秒落点生成合法整数音频位置，短音轨不使用视频全长', async () => {
    const { actions } = fixture();
    vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockResolvedValueOnce({ ...source, durationMs: 1250 });
    actions.addAssetClip('video', 1033.3333333333);
    await vi.waitFor(() => expect(useDocumentStore.getState().project!.rundown[0]!.referenceAudio).toBeDefined());
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.referenceAudio?.timeline?.tracks?.[0]?.segments[0]).toMatchObject({ startMs: 1033, durationMs: 1250 });
    expect(item.referenceMediaClips[0]?.durationMs).toBe(12000);
    expect(item.referenceMediaClips[0]?.startTimecode.frames).toBe(1);
  });
  it('已有音乐时追加独立视频音轨，并关闭视频重复出声', async () => {
    fixture();
    useDocumentStore.getState().execute(setReferenceAudioCommand('song', source));
    const state = useDocumentStore.getState();
    const notify = vi.fn();
    const actions = createWorkspaceActions({ project: state.project!, projectPath: state.path, documentId: state.documentId, item: state.project!.rundown[0]!, cue: null, playheadMs: 0, coordinator: null, execute: state.execute, notify, setSelectedCueId: vi.fn(), setSelectedClipId: vi.fn(), setSelectedAssetId: vi.fn(), setSelectedObsResource: vi.fn() });
    actions.addAssetClip('video', 4000);
    await vi.waitFor(() => expect(useDocumentStore.getState().project!.rundown[0]!.referenceAudio?.timeline?.tracks).toHaveLength(2));
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.referenceAudio?.timeline?.tracks?.[1]?.segments[0]).toMatchObject({ startMs: 4000, sourceOffsetMs: 0, durationMs: 12000 });
    expect(item.referenceMediaClips[0]?.embeddedAudioEnabled).toBe(false);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(state.project);
  });
  it('提取途中切换工程不会把视频或音轨写入新工程', async () => {
    const { actions, notify } = fixture();
    let finish: ((value: typeof source) => void) | undefined;
    vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    actions.addAssetClip('video', 0);
    await vi.waitFor(() => expect(finish).toBeDefined());
    useDocumentStore.getState().setProject(createEmptyLinkProject('另一个工程'), 'C:/test/other.tblink');
    const before = useDocumentStore.getState().project;
    finish!(source);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('工程被修改了'), 'error'));
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('无音轨视频保留画面并明确提示，解码异常不能伪装成无音轨', async () => {
    const { actions, notify } = fixture();
    vi.spyOn(linkDesktopViewModel, 'importReferenceAudio').mockRejectedValueOnce(new Error('素材不包含音频轨道'));
    actions.addAssetClip('video', 0);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('这个视频没有声音')));
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips).toHaveLength(1);
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceAudio).toBeUndefined();
  });
  it('视频下拖新建轨道保留片段属性并一次撤销，原来的空轨道去掉', () => {
    const { actions } = fixture(false, false, true);
    const before = useDocumentStore.getState().project;
    actions.moveClip('clip', 6000, null);
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.visualLayers.map(layer => layer.id)).toEqual(['track-clip']);
    expect(item.referenceMediaClips[0]).toMatchObject({ id: 'clip', durationMs: 2000, layerId: 'track-clip', startTimecode: { seconds: 6 } });
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('一次按键做的几次分割（Ctrl+Shift+B）一次撤销全部回去，选中不动；单独分割照旧一次一步、选中右半段', () => {
    const { actions, setSelectedClipId } = fixture(false, false, true);
    const before = useDocumentStore.getState().project;
    const clips = () => useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips;
    actions.clipGroup.cutAt(['clip'], 2000, 'split');
    expect(clips()).toHaveLength(2);
    expect(setSelectedClipId).not.toHaveBeenCalled();
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);

    actions.splitClip('clip', 2000);
    const right = clips().find(clip => clip.id !== 'clip')!.id;
    expect(setSelectedClipId).toHaveBeenLastCalledWith(right);
    actions.splitClip('clip', 1500);
    useDocumentStore.getState().undo();
    expect(clips()).toHaveLength(2);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('底部新建素材轨道与内容一次撤销、重做', async () => {
    const { actions } = fixture(false, true);
    const before = useDocumentStore.getState().project;
    expect(actions.addAssetClip('video', 4000, null)).toBe(true);
    await vi.waitFor(() => expect(useDocumentStore.getState().project!.rundown[0]!.referenceAudio).toBeDefined());
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.visualLayers).toHaveLength(2);
    expect(item.referenceMediaClips[0]).toMatchObject({ layerId: item.visualLayers[1]!.id, startTimecode: { seconds: 4 } });
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
    useDocumentStore.getState().redo();
    expect(useDocumentStore.getState().project!.rundown[0]).toEqual(item);
  });
  it('场景下拖新建底部轨道，取消操作可一次撤销', () => {
    const { actions } = fixture(false, true);
    const before = useDocumentStore.getState().project;
    actions.moveCue('cue', 4000, null);
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.visualLayers.map(layer => layer.id)).toEqual(['track-cue']);
    expect(item.cues[0]).toMatchObject({ layerId: 'track-cue', timecode: { seconds: 4 } });
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
  });
  it('锁定内容不能通过下拖新建轨道', () => {
    const { actions, notify } = fixture(true, true);
    const before = useDocumentStore.getState().project;
    actions.moveCue('cue', 4000, null);
    expect(useDocumentStore.getState().project).toEqual(before);
    expect(notify).toHaveBeenCalledWith('轨道“画面”已锁定，先解锁再改', 'error');
  });
  it('当前工程素材场景创建媒体片段，保留时长和入点并支持撤销', async () => {
    const { actions, sceneName } = fixture(false, true);
    expect(actions.addObsResource({ id: sceneName, kind: 'scene', name: sceneName }, 3000, 'layer')).toBe(true);
    await vi.waitFor(() => expect(useDocumentStore.getState().project!.rundown[0]!.referenceAudio).toBeDefined());
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.cues).toHaveLength(1);
    expect(item.referenceMediaClips).toEqual([expect.objectContaining({ assetId: 'video', sourceOffsetMs: 0, durationMs: 12000,
      layerId: 'layer', startTimecode: { hours: 0, minutes: 0, seconds: 3, frames: 0 } })]);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips).toHaveLength(0);
  });
  it('普通机位仍创建场景切换片段，默认 5 秒', () => {
    const { actions } = fixture(false, true);
    expect(actions.addObsResource({ id: 'camera', kind: 'scene', name: '机位一' }, 3000, 'layer')).toBe(true);
    const item = useDocumentStore.getState().project!.rundown[0]!;
    expect(item.referenceMediaClips).toHaveLength(0);
    expect(item.cues[1]).toMatchObject({ durationMs: 5000, layerId: 'layer', actions: [{ kind: 'obs.setProgramScene', sceneName: '机位一' }] });
  });
  it('素材场景不能绕过轨道锁定', () => {
    const { actions, sceneName, notify } = fixture(true, true);
    expect(actions.addObsResource({ id: sceneName, kind: 'scene', name: sceneName }, 3000, 'layer')).toBe(false);
    expect(notify).toHaveBeenCalledWith('轨道“画面”已锁定，先解锁再放', 'error');
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips).toHaveLength(0);
  });
});


describe('时间线右键复制机位', () => {
  it('复制到指定时间，生成独立 Cue 和动作编号并可撤销', () => {
    const { actions } = fixture(false, true);
    actions.duplicateCue('cue', 5000);
    const cues = useDocumentStore.getState().project!.rundown[0]!.cues;
    expect(cues).toHaveLength(2);
    expect(cues[1]).toMatchObject({ durationMs: 2000, timecode: { seconds: 5 }, actions: [{ sceneName: 'Camera' }] });
    expect(cues[1]!.id).not.toBe(cues[0]!.id);
    expect(cues[1]!.actions[0]!.id).not.toBe(cues[0]!.actions[0]!.id);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project!.rundown[0]!.cues).toHaveLength(1);
  });
  it('锁定图层拒绝复制', () => {
    const { actions, notify } = fixture(true, true);
    actions.duplicateCue('cue', 5000);
    expect(useDocumentStore.getState().project!.rundown[0]!.cues).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith('轨道“画面”已锁定，先解锁再放', 'error');
  });
});

describe('镜像、转 90°、裁剪和不透明度（0.5.9 E17）', () => {
  it('按大画布摆放视频后离线打开保持同一大小，撤销同时恢复画布和片段', () => {
    const { actions } = fixture(false, false, true);
    const before = useDocumentStore.getState().project!;
    const clip = before.rundown[0]!.referenceMediaClips[0]!;
    const canvas = { width: 2160, height: 3840 };
    actions.transformClip('clip', { ...clip.canvasTransform, scale: 2 }, undefined, canvas);
    const saved = useDocumentStore.getState().project!;
    expect(saved.outputCanvas).toEqual(canvas);
    expect(before.outputCanvas).toEqual({ width: 1080, height: 1920 });
    expect(useDocumentStore.getState().past).toHaveLength(1);
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project).toEqual(before);
    useDocumentStore.getState().setProject(parseLinkProject(JSON.parse(JSON.stringify(saved))), 'C:/test/reopened.tblink');
    expect(useDocumentStore.getState().project!.outputCanvas).toEqual(canvas);
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips[0]!.canvasTransform.scale).toBe(2);
  });

  it('只改透明度不改工程尺寸，旧片段再次适应画布即使缩放相同也记录尺寸', () => {
    const { actions } = fixture(false, false, true);
    const before = useDocumentStore.getState().project!;
    const clip = before.rundown[0]!.referenceMediaClips[0]!;
    const canvas = { width: 2160, height: 3840 };
    actions.transformClip('clip', { ...clip.canvasTransform, opacity: 0.6 }, undefined, canvas);
    expect(useDocumentStore.getState().project!.outputCanvas).toEqual(before.outputCanvas);
    useDocumentStore.getState().undo();
    actions.transformClip('clip', clip.canvasTransform, undefined, canvas, 'fit');
    expect(useDocumentStore.getState().project!.outputCanvas).toEqual(canvas);
  });

  it('拖一次不透明度滑块是一步撤销，改了就送到 OBS；锁着的轨道不让改', () => {
    const { actions } = fixture(false, false, true);
    const before = useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips[0]!;
    actions.transformClip('clip', { ...before.canvasTransform, opacity: 0.5 }, 'drag-1');
    actions.transformClip('clip', { ...before.canvasTransform, opacity: 0.3 }, 'drag-1');
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips[0]).toMatchObject({ obsTransform: 'project', canvasTransform: { opacity: 0.3 } });
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips[0]).toEqual(before);
    actions.transformClip('clip', { ...before.canvasTransform, flipX: true });
    actions.transformClip('clip', { ...before.canvasTransform, flipX: true, flipY: true });
    useDocumentStore.getState().undo();
    expect(useDocumentStore.getState().project!.rundown[0]!.referenceMediaClips[0]!.canvasTransform).toEqual({ ...before.canvasTransform, flipX: true });
    const locked = fixture(true, false, true);
    const kept = useDocumentStore.getState().project;
    locked.actions.transformClip('clip', { ...before.canvasTransform, opacity: 0.5 }, 'drag-2');
    expect(useDocumentStore.getState().project).toEqual(kept);
    expect(locked.notify).toHaveBeenCalledWith(expect.stringContaining('已锁定'), 'error');
  });
});
