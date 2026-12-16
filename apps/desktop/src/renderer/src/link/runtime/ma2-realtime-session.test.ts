import { useMa2ReadStore } from '../stores/ma2-read-store';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, createLightingDocument, lightingDocumentSchema, type Ma2SongBinding, type Ma2SongSyncRequest, type Ma2SongSyncResult } from '@tb/schema';
import { legacyMa2Renames, ma2SongPoints, newMa2TimelineCommand, pendingMa2Renames, projectLightingLibrary, renameConsoleCueCommand, setLightingCommand, setLightingLibraryCommand, SHOW_WAIT_CLOCK_MOVING } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useMa2SyncStore } from '../stores/ma2-sync-store';
import { useShowStateStore } from '../stores/show-state-store';
import { startMa2SongSync, stopMa2SongSync, tickMa2SongSync, ma2SongSyncSettings, markPendingMa2Songs, flushPendingMa2Songs } from './ma2-song-sync';
import { useProgramSelectionStore } from '../stores/program-selection-store';
import { useMtcStartAllocationStore } from '../stores/mtc-start-allocation-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { setMa2ConsoleChanges, setMa2WriteMode, useMa2RealtimePreference } from './ma2-realtime-preference';
import { prepareMa2RealtimeSession, pauseMa2RealtimeSession, recheckMa2Songs, refreshMa2RealtimeSession, retryMa2RealtimeSession, pendingSongSummary, unlinkedSongSummary, songsWithoutConsoleShow, syncMa2Once, writeMissingConsoleShows } from './ma2-realtime-session';
import { convertMa2LegacyNames, legacyMa2ConsoleNames } from './ma2-legacy-names';

it('按钮与同步调度共用同一次准备，取得控台确认后即可继续写入', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  const first = prepareMa2RealtimeSession();
  expect(prepareMa2RealtimeSession()).toBe(first);
  expect(await first).toBe(true);
  expect(status).toHaveBeenCalledOnce();
});

vi.hoisted(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined }); });
const { recordLog } = vi.hoisted(() => ({ recordLog: vi.fn<(entry: { level: string; message: string }) => Promise<void>>(() => Promise.resolve()) }));
vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: { recordLog } }));
const { archive } = vi.hoisted(() => ({ archive: vi.fn() }));
vi.mock('./ma2-project-archive', () => ({ archiveMa2Project: archive }));
const source = { show: 'Show', generation: 'session', version: '3.7.0.5' };
const status = vi.fn(), catalog = vi.fn(), metadata = vi.fn(), cancel = vi.fn(), sync = vi.fn(), check = vi.fn(), rename = vi.fn();
const playbackPreparation = vi.fn();
const startReading = vi.fn(() => Promise.resolve());
const storage = new Map<string, string>();
function project() {
  const value = createEmptyLinkProject('自动同步');
  value.schemaVersion = 2;
  value.ma2MaterialLibrary = { version: 1, source: '192.0.2.1:30000', library: { directory: { ...source, entries: [] }, readAt: new Date().toISOString(), sequences: [], fixtureUsage: [], errors: [] } };
  value.rundown = ['first', 'second'].map(id => {
    const lighting = createLightingDocument();
    lighting.timelineDestination = { name: id, timecode: id === 'first' ? 9000 : 9001, sequence: id === 'first' ? 9000 : 9001, executor: id === 'first' ? '1000.101' : '1000.102' };
    lighting.tracks = [{ id: `track-${id}`, name: '灯光', kind: 'ma2', color: '#68c9ed', group: '', muted: false, solo: false, locked: false, channel: 1, controller: 7, portProfileId: '', noteNames: {}, clips: [{ id: `clip-${id}`, name: '编排', start: 0, duration: 10000, timeLock: 'time', muted: false, events: [{ id: `point-${id}`, kind: 'empty-cue', at: 0, label: '开场', runMode: 'independent' }] }] }];
    return { id, title: id, enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting };
  });
  return value;
}

/** The show as main reports it (useShowStateStore): idle, the program moving, or paused (held). */
const RUNNING = { phase: 'running', source: 'internal', itemId: 'song', program: null } as const;
const HELD = { phase: 'held', source: 'internal', itemId: 'song', reason: 'paused', program: null } as const;
const IDLE = { phase: 'idle', program: null } as const;

beforeEach(() => {
  vi.clearAllMocks(); storage.clear(); storage.set('tblink.ma2-connection-method.v1', 'network');
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal('window', { tbLink: { getMa2NetworkStatus: status, startMa2Reading: startReading, readMa2Catalog: catalog, readMa2EffectLibrary: metadata, cancelMa2Read: cancel, syncMa2Song: sync, checkMa2Song: check, renameMa2Object: rename } });
  status.mockResolvedValue({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' } });
  catalog.mockResolvedValue({ directory: { ...source, entries: [] }, readAt: new Date().toISOString(), entries: [] });
  metadata.mockResolvedValue(project().ma2MaterialLibrary!.library);
  cancel.mockResolvedValue(undefined);
  archive.mockResolvedValue('C:/archive.tblink');
  useMa2SyncStore.setState({ songs: {} });
  useMa2SyncStore.setState({ names: { state: 'idle', message: '' }, session: { status: 'waiting', message: '' }, previewPlaying: false });
  useShowStateStore.setState({ show: IDLE });
  useMa2RealtimePreference.setState({ enabled: true, once: null, writeMode: 'merge', consoleChanges: 'read-back' });
  useMtcStartAllocationStore.setState({ error: null, context: '', retryAt: 0 });
  useDocumentStore.getState().setProject(project(), 'song.tblink');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([
  ['没有保存工程', '请先保存工程', () => useDocumentStore.setState({ path: null })],
  ['没有读取素材', '请先读取控台素材', () => { const value = project(); delete value.ma2MaterialLibrary; useDocumentStore.getState().setProject(value, 'song.tblink'); }],
  ['素材来源尚未确认', '请重新读取控台素材', () => { const value = project(); value.ma2MaterialLibrary!.library!.sourceUnverified = true; useDocumentStore.getState().setProject(value, 'song.tblink'); }],
  ['素材正在读取', '正在读取或准备控台', () => useMa2MaterialReadStore.setState({ busy: true })],
  ['没有选网络连接', '网络连接 MA2', () => storage.set('tblink.ma2-connection-method.v1', 'midi')]
])('点击同步但%s：显示原因，不假装写入', async (_label, message, setup) => {
  setup();
  try {
    expect(await prepareMa2RealtimeSession()).toBe(false);
    expect(useMa2SyncStore.getState().session.message).toContain(message);
    expect(sync).not.toHaveBeenCalled();
  } finally { useMa2MaterialReadStore.setState({ busy: false }); }
});

it('默认开启后整曲进入歌曲序列同步，不再调用隐式 Timecode 9999 创建', async () => {
  await prepareMa2RealtimeSession();
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
  expect(useMa2SyncStore.getState().songs.first?.settings.executorPage).toBe(1000);
  expect(useMa2SyncStore.getState().session.status).toBe('ready');
  expect(catalog).not.toHaveBeenCalled();
  expect(metadata).toHaveBeenCalledExactlyOnceWith({ dataDirectory: '', network: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' }, targets: [], details: 'source' });
  expect(pendingSongSummary(useDocumentStore.getState().project)).toHaveLength(2);
});

it('控台会话在写入前变化，立即重新核对实际来源后再让这首歌继续', async () => {
  expect(await prepareMa2RealtimeSession()).toBe(true);
  const songs = useMa2SyncStore.getState().songs;
  useMa2SyncStore.setState({ songs: { ...songs, first: { ...songs.first!, needsSourceCheck: true } } });
  metadata.mockClear();
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(metadata).toHaveBeenCalledOnce();
  expect(useMa2SyncStore.getState().songs.first?.needsSourceCheck).toBe(false);
});

it('同一控台核对错误只记一次，其他工程修改不重复报错；恢复后能识别新的故障', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  metadata.mockRejectedValue(new Error('控台暂时不能确认素材目录'));
  const errors = () => recordLog.mock.calls.filter(([entry]) => entry.level === 'error');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().session.status).toBe('blocked');
  useDocumentStore.setState(state => ({ revision: state.revision + 1 }));
  vi.advanceTimersByTime(1500);
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(errors()).toHaveLength(1);
  metadata.mockResolvedValue(project().ma2MaterialLibrary!.library);
  vi.advanceTimersByTime(1500);
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useMa2SyncStore.getState().session.status).toBe('ready');
  vi.advanceTimersByTime(5500);
  metadata.mockRejectedValue(new Error('控台暂时不能确认素材目录'));
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(errors()).toHaveLength(2);
});

it('断线的等待状态保持稳定，重连确认控台后所有歌曲马上结束等待连接', async () => {
  expect(await prepareMa2RealtimeSession()).toBe(true);
  status.mockResolvedValue({ state: 'disconnected' });
  await prepareMa2RealtimeSession();
  const waiting = useMa2SyncStore.getState().songs;
  await prepareMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs).toBe(waiting);
  expect(Object.values(waiting).every(song => song.waitingForConnection)).toBe(true);
  status.mockResolvedValue({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' } });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(Object.values(useMa2SyncStore.getState().songs).every(song => !song.waitingForConnection && song.state === 'pending')).toBe(true);
  expect(sync).not.toHaveBeenCalled();
});
it('只登录时后台不启动读取，手动同步当前节目会准备连接并继续同一次核对', async () => {
  const settings = { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' };
  status.mockResolvedValue({ state: 'connected', settings, awaitingRead: true });
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(startReading).not.toHaveBeenCalled();
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(startReading).toHaveBeenCalledExactlyOnceWith(settings);
  expect(useMa2RealtimePreference.getState().onceItemId).toBe('first');
});
it('读取结束后当前节目仍无目标，结束这一次请求，下一首可以马上同步', async () => {
  const value = project();
  delete value.rundown[0]!.lighting!.timelineDestination;
  useDocumentStore.getState().setProject(value, 'song.tblink');
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2RealtimePreference.getState()).toMatchObject({ once: null, onceItemId: null });
  expect(sync).not.toHaveBeenCalled();
  syncMa2Once('second');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useMa2SyncStore.getState().songs.second?.state).toBe('pending');
});

it('连接正常但没有 Cue 或关联时，点同步说明没有可同步的灯光', async () => {
  const value = project();
  for (const item of value.rundown) { item.lighting!.tracks = []; delete item.lighting!.timelineDestination; }
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().session.status).toBe('waiting');
  expect(useMa2SyncStore.getState().session.message).toContain('尚未匹配控台时间线');
  expect(sync).not.toHaveBeenCalled();
});
it('多个 Timecode 同起点时，同步状态直接显示歧义原因，不显示已就绪或猜一个导入', async () => {
  const value = project(); value.rundown = value.rundown.slice(0, 1);
  const song = value.rundown[0]!; song.lighting!.tracks = []; delete song.lighting!.timelineDestination;
  song.referenceAudio = { assetId: 'audio', relativePath: 'audio.wav', sha256: 'a'.repeat(64), durationMs: 5000 };
  song.playback = { volume: 100, endAction: 'stop', startMs: 0, endMs: 0, mtcOffsetMs: 0, shortcut: '' };
  value.ma2ReadState = { source: '192.0.2.1:30000', catalog: { directory: { ...source, entries: [901, 902].map(target => ({ target, name: `Timecode ${target}` })) },
    readAt: new Date().toISOString(), entries: [901, 902].map(target => ({ target, name: `Timecode ${target}`, eventCount: 1, frameFormat: '30 FPS', offset: '0', slot: 'TC Slot 2',
      events: [{ path: '0', time: '30', action: 'Goto', executor: '1.101', cue: '1', name: null }], error: null, warnings: [] })) },
    pairs: {}, failures: [], message: '', selectedTarget: null, query: '', filter: 'all' };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().session.status).toBe('waiting');
  expect(useMa2SyncStore.getState().session.message).toContain('901、902');
  expect(useMa2SyncStore.getState().session.message).toContain('分不清');
  expect(useMa2SyncStore.getState().songs).toEqual({});
});
it('旧工程存着 MIDI 直控或网络发命令的歌，打开后按时间码进入同步并写到控台（2026-11-01）', async () => {
  const value = project();
  value.rundown[0]!.lighting = lightingDocumentSchema.parse({ ...value.rundown[0]!.lighting, outputMode: 'network' });
  value.rundown[1]!.lighting = lightingDocumentSchema.parse({ ...value.rundown[1]!.lighting, outputMode: 'direct' });
  useDocumentStore.getState().setProject(value, 'song.tblink');
  sync.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  await prepareMa2RealtimeSession();
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
  expect(pendingSongSummary(useDocumentStore.getState().project)).toHaveLength(2);
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).toEqual(['first', 'second']);
});
it('同一工程已有歌曲绑定仍自动接纳新歌，原绑定页不受默认页影响', async () => {
  const value = project();
  const binding: Ma2SongBinding = { endpoint: '192.0.2.1:30000', show: 'Show', sequence: 9000, name: 'first', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }] };
  value.rundown[0]!.lighting!.consoleSong = binding;
  useDocumentStore.getState().setProject(value, 'song.tblink');
  await prepareMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs.first?.settings.executorPage).toBe(1234);
  expect(useMa2SyncStore.getState().songs.second?.settings.executorPage).toBe(1000);
});
function boundFirst(patch: Partial<Ma2SongBinding> = {}) {
  const value = project();
  const lighting = value.rundown[0]!.lighting!;
  lighting.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9000, name: 'first', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }], ...patch };
  return value;
}
const answer = (request: Ma2SongSyncRequest): Promise<Ma2SongSyncResult> => Promise.resolve({ binding: { ...request.binding!, points: request.points.map((point, index) => ({ id: point.id, cue: `${index + 1}.000` })) }, layout: null, backupFile: '', changed: true,
  library: { directory: { ...source, entries: [{ target: 9000, name: 'first' }] }, readAt: new Date().toISOString(), sequences: [{ sequence: 9000, name: 'first', cues: request.points.map((_, index) => ({ index: index + 1, number: `${index + 1}.000`, name: '开场' })) }], fixtureUsage: [], errors: [] } });
it('已绑定歌曲清空时直接同步删除，回读 0 步，不再等核对清单', async () => {
  const value = boundFirst();
  value.rundown[0]!.lighting!.tracks[0]!.clips[0]!.events = [];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  sync.mockImplementation(answer);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(sync.mock.calls[0]?.[0]).toMatchObject({ points: [], binding: { sequence: 9000, executor: '1234.101' } });
  expect(sync.mock.calls[0]?.[0]).not.toHaveProperty('confirmedDeletions');
  expect(useDocumentStore.getState().project?.rundown[0]?.lighting?.consoleSong).toMatchObject({ sequence: 9000, executor: '1234.101', points: [] });
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
});
it('执行器被解除分配的歌曲照常完整同步，由同步把序列放回按钮页', async () => {
  useDocumentStore.getState().setProject(boundFirst({ assignment: 'unassigned' }), 'song.tblink');
  sync.mockImplementation(answer);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  expect(useMa2SyncStore.getState().songs.first).toBeDefined();
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1); expect(check).not.toHaveBeenCalled();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
});
const answerOwn = (request: Ma2SongSyncRequest): Promise<Ma2SongSyncResult> => {
  const sequence = request.binding!.sequence;
  return Promise.resolve({ binding: { ...request.binding!, baselineXml: `<synced-${sequence}/>`, points: request.points.map((point, index) => ({ id: point.id, cue: `${index + 1}.000` })) }, layout: null, backupFile: '', changed: true,
    library: { directory: { ...source, entries: [{ target: sequence, name: request.name }] }, readAt: new Date().toISOString(), sequences: [{ sequence, name: request.name, cues: request.points.map((_, index) => ({ index: index + 1, number: `${index + 1}.000`, name: '开场' })) }], fixtureUsage: [], errors: [] } });
};

it.each(['歌曲时间线引用了其他序列。Timecode 9907 的灯光点引用序列 9422', '歌曲时间线含有原控台动作。Timecode 9907 的 Go 需要保留在原轨道'])('控台修改了原动作后一次核对即可指出原因并保留点：%s', async message => {
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  sync.mockRejectedValueOnce(new Error(`Error invoking remote method: ${message}`));
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'blocked', needsSourceCheck: true, requestId: null });
  expect(sync).toHaveBeenCalledTimes(1);
});

it('原序列写入期间改成已有时间线，旧读回不能把原序列重新挂回歌曲', async () => {
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  sync.mockImplementationOnce((request: Ma2SongSyncRequest) => {
    const lighting = structuredClone(useDocumentStore.getState().project!.rundown[0]!.lighting!);
    delete lighting.consoleSong;
    lighting.ma2Bindings = [{ id: 'selected', timecode: 9907, name: '已选时间线', sourceXml: '<MA/>', readAt: '2026-11-16T00:00:00Z', baselineTracks: [], mappings: [], playback: 'editable', timeOriginMs: 0 }];
    useDocumentStore.getState().execute(setLightingCommand('first', lighting, '选择时间线'));
    return answerOwn(request);
  });
  await tickMa2SongSync();
  const lighting = useDocumentStore.getState().project!.rundown[0]!.lighting!;
  expect(lighting.consoleSong).toBeUndefined();
  expect(lighting.ma2Bindings?.map(binding => binding.timecode)).toEqual([9907]);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', requestId: null });
  expect(useMa2SyncStore.getState().songs.first?.message).toContain('已更换控台时间线');
});
it('首次写入等待控台回执时重做新建时间线，原回执不能改掉新选择', async () => {
  const value = project(), first = value.rundown[0]!;
  first.referenceAudio = { assetId: 'audio', relativePath: 'assets/song.wav', sha256: 'a'.repeat(64), durationMs: 5000 };
  first.playback = { mtcOffsetMs: 60_000, volume: 100, endAction: 'stop', startMs: 0, endMs: 0, shortcut: '' };
  first.lighting!.tracks[0]!.clips[0]!.events = [{ id: 'look', kind: 'ma2', action: 'goto', at: 0, executor: '1.103', sequence: 3, cue: '1', label: '红幕' }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const next = { name: '新选择', timecode: 9008, sequence: 9008, executor: '1000.108' };
  useDocumentStore.getState().execute(newMa2TimelineCommand('first', next, 120_000));
  useDocumentStore.getState().undo();
  sync.mockImplementationOnce((request: Ma2SongSyncRequest) => {
    expect(request.destination?.timecode).toBe(9000);
    useDocumentStore.getState().redo();
    const place = request.destination!;
    return answerOwn({ ...request, binding: { name: place.name, executor: place.executor, sequence: place.sequence, endpoint: '192.0.2.1:30000', show: source.show, layout: null, baselineXml: '<MA/>', points: [],
      timecode: { number: place.timecode, offset: 1800, slot: 'TC Slot 2', revision: 'b'.repeat(64) } } });
  });
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledOnce();
  const current = useDocumentStore.getState().project!.rundown[0]!;
  expect(current.lighting!.timelineDestination).toEqual(next);
  expect(current.lighting!.consoleSong).toBeUndefined();
  expect(current.playback!.mtcOffsetMs).toBe(120_000);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', checking: false });
});
function bothBound() {
  const value = boundFirst();
  value.rundown[1]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9001, name: 'second', executor: '1234.102', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-second', cue: '1.000' }] };
  return value;
}
it('手动改为同步乙时，甲的存档完成后不能再向控台写甲', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  sync.mockImplementation(answerOwn);
  await prepareMa2RealtimeSession();
  syncMa2Once('first');
  await prepareMa2RealtimeSession();
  archive.mockImplementationOnce(() => {
    syncMa2Once('second');
    return Promise.resolve('C:/archive.tblink');
  });
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).not.toContain('first');
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', checking: false, writing: false });
  await prepareMa2RealtimeSession();
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).toEqual(['second']);
});
it('首轮有多首待同步时切歌，当前请求完成后按新的选择重新排队', async () => {
  const value = bothBound();
  const third = structuredClone(value.rundown[1]!);
  third.id = third.title = 'third';
  third.lighting!.consoleSong!.sequence = 9002;
  third.lighting!.consoleSong!.executor = '1234.103';
  value.rundown.push(third);
  useDocumentStore.getState().setProject(value, 'song.tblink');
  useProgramSelectionStore.getState().set(value.projectId, 'first');
  sync.mockImplementationOnce((request: Ma2SongSyncRequest) => {
    useProgramSelectionStore.getState().set(value.projectId, 'third');
    return answerOwn(request);
  }).mockImplementation(answerOwn);
  await prepareMa2RealtimeSession();
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).toEqual(['first']);
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).toEqual(['first', 'third', 'second']);
});
it('已确认的歌：编辑器里打开的歌在下一轮半秒检查时即可复查，其他歌 30 秒才复查一次', async () => {
  vi.useFakeTimers();
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  vi.advanceTimersByTime(2001); await tickMa2SongSync();
  expect(check).not.toHaveBeenCalled();
  vi.advanceTimersByTime(28000); await tickMa2SongSync();
  expect(check).toHaveBeenCalledTimes(1);
  useProgramSelectionStore.getState().set(useDocumentStore.getState().project!.projectId, 'first');
  vi.advanceTimersByTime(299); await tickMa2SongSync();
  expect(check).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(201); await tickMa2SongSync();
  expect(check).toHaveBeenCalledTimes(2);
  expect(sync).toHaveBeenCalledTimes(1);
});
it('打开的歌先同步；复查别的歌时来了编辑，这一轮不再复查其余的歌，下一轮先同步这次编辑', async () => {
  vi.useFakeTimers();
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  useProgramSelectionStore.getState().set(useDocumentStore.getState().project!.projectId, 'second');
  sync.mockImplementation(answerOwn);
  await prepareMa2RealtimeSession();
  await tickMa2SongSync();
  expect(sync.mock.calls.map(call => (call[0] as Ma2SongSyncRequest).itemId)).toEqual(['second', 'first']);
  useProgramSelectionStore.getState().set(useDocumentStore.getState().project!.projectId, 'first');
  check.mockImplementation(() => {
    // The operator edits the other song while this one is being compared with the console.
    const lighting = structuredClone(useDocumentStore.getState().project!.rundown[1]!.lighting!);
    const event = lighting.tracks[0]!.clips[0]!.events[0]!;
    if (event.kind !== 'empty-cue' && event.kind !== 'ma2') throw new Error('fixture 应为 Cue 点');
    event.label = '开场改';
    useDocumentStore.getState().execute(setLightingCommand('second', lighting));
    markPendingMa2Songs();
    return Promise.resolve(false);
  });
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(check).toHaveBeenCalledTimes(1);
  expect(check.mock.calls[0]?.[0]).toMatchObject({ sequence: 9000 });
  expect(useMa2SyncStore.getState().songs.second?.state).toBe('pending');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(3);
  expect(sync.mock.calls[2]?.[0]).toMatchObject({ itemId: 'second' });
});
it('一分钟内的连续编辑只存一次同步前存档，过了一分钟再编辑才存新档', async () => {
  vi.useFakeTimers();
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  sync.mockImplementation(answerOwn);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(archive).toHaveBeenCalledTimes(1);
  const edit = (label: string): void => {
    const lighting = structuredClone(useDocumentStore.getState().project!.rundown[0]!.lighting!);
    const event = lighting.tracks[0]!.clips[0]!.events[0]!;
    if (event.kind !== 'empty-cue' && event.kind !== 'ma2') throw new Error('fixture 应为 Cue 点');
    event.label = label;
    useDocumentStore.getState().execute(setLightingCommand('first', lighting));
    markPendingMa2Songs();
  };
  edit('主歌'); vi.advanceTimersByTime(20000); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2); expect(archive).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(40001);
  edit('副歌'); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(3); expect(archive).toHaveBeenCalledTimes(2);
});
it('有起始码的已确认歌曲：改别的歌不再把它标成待同步；在它复查时改它，复查完立即转为待同步', async () => {
  vi.useFakeTimers();
  const value = boundFirst();
  value.rundown[0]!.playback = { volume: 100, endAction: 'pause', startMs: 0, endMs: 0, mtcOffsetMs: 480_000, shortcut: '' };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(sync.mock.calls[0]?.[0]).toMatchObject({ timecodeStartMs: 480_000 });
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  const edit = (itemId: string): void => {
    const index = useDocumentStore.getState().project!.rundown.findIndex(item => item.id === itemId);
    const lighting = structuredClone(useDocumentStore.getState().project!.rundown[index]!.lighting!);
    const event = lighting.tracks[0]!.clips[0]!.events[0]!;
    if (event.kind !== 'empty-cue' && event.kind !== 'ma2') throw new Error('fixture 应为 Cue 点');
    event.label = `${event.label}改`;
    useDocumentStore.getState().execute(setLightingCommand(itemId, lighting));
    markPendingMa2Songs();
  };
  // The comparison waits for an idle moment; run it now so the check below sees its answer.
  edit('second'); flushPendingMa2Songs();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  check.mockImplementation(() => { edit('first'); return Promise.resolve(false); });
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(check).toHaveBeenCalledTimes(1);
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('pending');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2);
});
it('改了已确认的歌：编辑时间当下记下，待同步的比较排到空闲时；同步这一轮开始前一定先比较完', async () => {
  vi.useFakeTimers();
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  expect(useMa2SyncStore.getState().songs.first?.localEditedAt).toBeUndefined();
  const edit = (): void => {
    const lighting = structuredClone(useDocumentStore.getState().project!.rundown[0]!.lighting!);
    const event = lighting.tracks[0]!.clips[0]!.events[0]!;
    if (event.kind !== 'empty-cue' && event.kind !== 'ma2') throw new Error('fixture 应为 Cue 点');
    event.label = `${event.label}改`;
    useDocumentStore.getState().execute(setLightingCommand('first', lighting));
    markPendingMa2Songs();
  };
  edit();
  expect(useMa2SyncStore.getState().songs.first?.localEditedAt).toEqual(expect.any(Number));
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  vi.advanceTimersByTime(200);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', message: '修改已暂存，等待同步' });
  // Not yet compared when the pass starts: the pass compares first and syncs the edit.
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  edit();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(3);
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
});
it('回读后绑定没变但空 Cue 已有了控台编号：照样写回歌曲，下一轮只复查不再整首同步', async () => {
  vi.useFakeTimers();
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  sync.mockImplementation(answer); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  const event = useDocumentStore.getState().project!.rundown[0]!.lighting!.tracks[0]!.clips[0]!.events[0]!;
  expect(event).toMatchObject({ kind: 'ma2', sequence: 9000, cue: '1.000' });
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1); expect(check).toHaveBeenCalledTimes(1);
});
it('同一同步连续失败 3 次后停下并写明原因，不再每隔几秒重试；编辑或点刷新同步后再试', async () => {
  vi.useFakeTimers();
  sync.mockRejectedValue(new Error('控台操作未完成：Sequence occupied'));
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  for (let attempt = 0; attempt < 6; attempt++) { await tickMa2SongSync(); vi.advanceTimersByTime(30001); }
  expect(sync).toHaveBeenCalledTimes(3);
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('blocked');
  expect(useMa2SyncStore.getState().songs.first?.message).toContain('Sequence occupied');
  expect(useMa2SyncStore.getState().songs.first?.message).toContain('刷新同步');
  refreshMa2RealtimeSession('first');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(4);
  // Without an itemId every song is read again, a paused one included.
  refreshMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs.second?.state).toBe('pending');
});
it('刷新同步让已确认的歌重新完整核对控台，而不是只做复查', async () => {
  // Only the first song has lighting: the refresh's own session check must not start another song meanwhile.
  const value = boundFirst(); value.rundown[1]!.lighting!.tracks = []; delete value.rundown[1]!.lighting!.timelineDestination;
  useDocumentStore.getState().setProject(value, 'song.tblink');
  sync.mockImplementation(answer);
  await prepareMa2RealtimeSession();
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first']);
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  refreshMa2RealtimeSession('first');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2); expect(check).not.toHaveBeenCalled();
  expect(archive).toHaveBeenCalledTimes(1);
});
it('同步失败退避重试时同一份本地内容只存档一次，编辑后才存新档', async () => {
  vi.useFakeTimers();
  sync.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(3); expect(archive).toHaveBeenCalledTimes(1);
  const lighting = structuredClone(useDocumentStore.getState().project!.rundown[0]!.lighting!);
  const event = lighting.tracks[0]!.clips[0]!.events[0]!;
  if (event.kind !== 'empty-cue') throw new Error('fixture 应为空 Cue');
  event.label = '开场改';
  useDocumentStore.getState().execute(setLightingCommand('first', lighting));
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(4);
  expect(archive).toHaveBeenCalledTimes(2);
});
it('没有起始码的歌连上控台就按控台节目分配起点，撤销也保留（否则撤销后会马上再分配，把要撤的修改挤掉），并带着起点同步', async () => {
  const value = project();
  value.rundown[0]!.referenceAudio = { assetId: 'audio', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 120_000 };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  // 控台节目从 600 s 起长 200 s：新歌从 810 s 开始。
  const ranges = vi.fn().mockResolvedValue({ show: 'Show', entries: [{ target: 1, name: 'A', offset: '18000', length: '6000', slot: 'TC Slot 2', frame: '30 FPS', last: '5940' }] });
  vi.stubGlobal('window', { tbLink: { getMa2NetworkStatus: status, readMa2Catalog: catalog, readMa2EffectLibrary: metadata, cancelMa2Read: cancel, syncMa2Song: sync, checkMa2Song: check, renameMa2Object: rename, ma2TimecodeRanges: ranges } });
  sync.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(ranges).toHaveBeenCalledExactlyOnceWith({ host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' });
  // Only the start: no end action of its own, so the song keeps following the player's 播放方式.
  expect(useDocumentStore.getState().project!.rundown[0]!.playback).toEqual({ volume: 100, startMs: 0, endMs: 0, mtcOffsetMs: 810_000, shortcut: '' });
  expect(sync.mock.calls[0]![0]).toMatchObject({ timecodeStartMs: 810_000, timecodeLengthMs: 120_000 });
  expect(useDocumentStore.getState().past).toHaveLength(0);
  useDocumentStore.getState().undo();
  expect(useDocumentStore.getState().project!.rundown[0]!.playback?.mtcOffsetMs).toBe(810_000);
});
it('明确新建的多步 Cue 不受默认位置修改影响，保持指定位置并记录控台确认', async () => {
  const value = project();
  value.rundown[0]!.referenceAudio = { assetId: 'audio', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 120_000 };
  const events = value.rundown[0]!.lighting!.tracks[0]!.clips[0]!.events;
  events.push({ ...events[0]!, id: 'point-second-step', at: 2000 });
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const ranges = vi.fn().mockResolvedValue({ show: 'Show', entries: [] });
  status.mockResolvedValue({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' }, passwordSaved: true, version: '3.7.0.5', error: '' });
  // Page refresh is a separate read after the song was confirmed.
  vi.stubGlobal('window', { tbLink: { getMa2NetworkStatus: status, readMa2EffectLibrary: metadata, syncMa2Song: sync, ma2TimecodeRanges: ranges,
    readMa2ExecutorPage: vi.fn().mockResolvedValue({ page: 1000, name: '歌曲', readAt: new Date().toISOString(), items: [{ slot: 101, width: 1, name: 'first', sequence: 9000, kind: 'sequence', button: null, reference: [] }] }) } });
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  const current = useDocumentStore.getState();
  current.execute(setLightingLibraryCommand({ ...projectLightingLibrary(current.project!), consoleWorkspace: { layout: 999, name: '歌曲 Cue', columns: 8, executorPage: 2000, nextSequence: 8000 } }));
  sync.mockImplementation((request: Ma2SongSyncRequest): Promise<Ma2SongSyncResult> => Promise.resolve({
    binding: { endpoint: '192.0.2.1:30000', show: 'Show', sequence: 9000, executor: '1000.101', layout: null, name: request.name, baselineXml: '<baseline/>',
      points: request.points.map((point, index) => ({ id: point.id, cue: `${index + 1}.000`, atMs: point.atMs })),
      timecode: { number: 9000, offset: request.timecodeStartMs! * 30 / 1000, slot: 'TC Slot 2', revision: 'b'.repeat(64) } },
    changed: true, layout: null, backupFile: '', library: value.ma2MaterialLibrary!.library!
  }));
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(sync.mock.calls[0]![0]).toMatchObject({ settings: { executorPage: 1000, nextSequence: 9000 }, destination: { sequence: 9000, timecode: 9000, executor: '1000.101' }, timecodeStartMs: 60_000, points: [{ atMs: 0 }, { atMs: 2000 }] });
  expect(useDocumentStore.getState().project?.rundown[0]?.lighting?.consoleSong).toMatchObject({ sequence: 9000, executor: '1000.101', timecode: { number: 9000, offset: 1800 } });
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('verified');
  expect(useMa2SyncStore.getState().songs.first?.message).toContain('序列 9000 · Timecode 9000 · 2 步已确认');
});
it('还没加 Cue 的歌连上控台就分配 MTC 起点；没编灯、已配对的歌不动；分配失败显示原因、不挡其他歌，30 秒后再试', async () => {
  vi.useFakeTimers();
  const value = project();
  const audio = { assetId: 'audio', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 120_000 };
  value.rundown[0]!.referenceAudio = audio; value.rundown[0]!.lighting!.tracks[0]!.clips[0]!.events = []; delete value.rundown[0]!.lighting!.timelineDestination;
  value.rundown.push({ id: 'plain', title: 'plain', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], referenceAudio: audio });
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const ranges = vi.fn().mockRejectedValueOnce(new Error('MA2 响应超时')).mockResolvedValue({ show: 'Show', entries: [] });
  vi.stubGlobal('window', { tbLink: { getMa2NetworkStatus: status, readMa2Catalog: catalog, readMa2EffectLibrary: metadata, cancelMa2Read: cancel, syncMa2Song: sync, checkMa2Song: check, renameMa2Object: rename, ma2TimecodeRanges: ranges } });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  // The other song still enrolled; the failure is logged once and waits.
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['second']);
  expect(useMtcStartAllocationStore.getState().error).toBe('MA2 响应超时');
  expect(recordLog).toHaveBeenCalledWith(expect.objectContaining({ message: '分配 MTC 起点失败：MA2 响应超时' }));
  await prepareMa2RealtimeSession();
  expect(ranges).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(30_001);
  await prepareMa2RealtimeSession();
  expect(ranges).toHaveBeenCalledTimes(2);
  const songs = useDocumentStore.getState().project!.rundown;
  expect(songs.map(item => item.playback?.mtcOffsetMs)).toEqual([60_000, undefined, undefined]);
  expect(useMtcStartAllocationStore.getState().error).toBeNull();
  await prepareMa2RealtimeSession();
  expect(ranges).toHaveBeenCalledTimes(2);
});
it('连上控台时分配没成功的歌，首次同步前再分配一次，并按歌曲里实际写入的起点同步', async () => {
  const value = project();
  value.rundown[0]!.referenceAudio = { assetId: 'audio', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 120_000 };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const ranges = vi.fn().mockRejectedValueOnce(new Error('MA2 响应超时')).mockResolvedValue({ show: 'Show', entries: [] });
  vi.stubGlobal('window', { tbLink: { getMa2NetworkStatus: status, readMa2Catalog: catalog, readMa2EffectLibrary: metadata, cancelMa2Read: cancel, syncMa2Song: sync, checkMa2Song: check, renameMa2Object: rename, ma2TimecodeRanges: ranges } });
  sync.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  expect(useDocumentStore.getState().project!.rundown[0]!.playback).toBeUndefined();
  await tickMa2SongSync();
  expect(ranges).toHaveBeenCalledTimes(2);
  expect(useDocumentStore.getState().project!.rundown[0]!.playback?.mtcOffsetMs).toBe(60_000);
  expect(sync.mock.calls[0]![0]).toMatchObject({ timecodeStartMs: 60_000 });
});
it('已同步过但还没有时间码节目的歌：列为「要同步到控台才能演出」，点击后重新完整同步并带上起始码', async () => {
  const value = project();
  value.rundown[0]!.playback = { volume: 100, endAction: 'pause', startMs: 0, endMs: 0, mtcOffsetMs: 480_000, shortcut: '' };
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: 'Show', sequence: 9000, name: 'first', executor: '1000.101', layout: null, baselineXml: '<baseline/>', points: [] };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(songsWithoutConsoleShow(useDocumentStore.getState().project)).toEqual([{ itemId: 'first', title: 'first' }]);
  // Already checked in this session: a periodic check alone would not rewrite it.
  useMa2SyncStore.setState({ songs: { first: { sessionId: 'old', itemId: 'first', documentId: useDocumentStore.getState().documentId, name: 'first', settings: ma2SongSyncSettings(value, 'first'), state: 'verified', message: '',
    acknowledged: JSON.stringify([ma2SongPoints(value.rundown[0]!.lighting!), 'first', 480_000]), remoteRevision: 'a'.repeat(64) } } });
  sync.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  writeMissingConsoleShows(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(check).not.toHaveBeenCalled();
  expect((sync.mock.calls[0]![0] as Ma2SongSyncRequest).timecodeStartMs).toBe(480_000);
});
it('有本地修改的歌先同步，已确认歌曲的周期复查排在后面', async () => {
  const value = project();
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9000, name: 'first', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }] };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  await prepareMa2RealtimeSession();
  const lighting = value.rundown[0]!.lighting!;
  const first = useMa2SyncStore.getState().songs.first!;
  useMa2SyncStore.setState(state => ({ songs: { ...state.songs, first: { ...first, state: 'verified', acknowledged: JSON.stringify([ma2SongPoints(lighting), 'first']), remoteRevision: 'a'.repeat(64) } } }));
  const order: string[] = [];
  check.mockImplementation(() => { order.push('check:first'); return Promise.resolve(false); });
  sync.mockImplementation((request: Ma2SongSyncRequest) => { order.push(`sync:${request.itemId}`); return Promise.reject(new Error('测试不写入')); });
  await tickMa2SongSync();
  expect(order).toEqual(['sync:second', 'check:first']);
});
it('复查发现控台变化后转入同步，期间显示同步中', async () => {
  const value = project();
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9000, name: 'first', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }] };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  const lighting = value.rundown[0]!.lighting!;
  const first = useMa2SyncStore.getState().songs.first!;
  useMa2SyncStore.setState(state => ({ songs: { ...state.songs, first: { ...first, state: 'verified', acknowledged: JSON.stringify([ma2SongPoints(lighting), 'first']), remoteRevision: 'a'.repeat(64) } } }));
  check.mockResolvedValue(true);
  const during: string[] = [];
  sync.mockImplementation(() => { during.push(useMa2SyncStore.getState().songs.first!.state); return Promise.reject(new Error('测试不写入')); });
  await tickMa2SongSync();
  expect(during).toEqual(['syncing']);
});
it('中文歌名同步后工程里仍是中文，下一轮只复查不重写；控台上改过的歌名才回读', async () => {
  vi.useFakeTimers();
  const value = project();
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9000, name: '联动歌曲', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }] };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const respond = (name: string) => sync.mockImplementation((request: Ma2SongSyncRequest): Promise<Ma2SongSyncResult> => Promise.resolve({ binding: { ...request.binding!, name, baselineXml: `<baseline-${name}/>` }, layout: null, removed: [], backupFile: '', changed: true, conflicts: [],
    library: { directory: { ...source, entries: [{ target: 9000, name }] }, readAt: new Date().toISOString(), sequences: [{ sequence: 9000, name, cues: [{ index: 1, number: '1.000', name: 'KaiChang' }] }], fixtureUsage: [], errors: [] } }));
  respond('LianDongGeQu');
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  const song = () => useDocumentStore.getState().project!.rundown[0]!.lighting!;
  expect(song().consoleSong?.name).toBe('联动歌曲');
  expect(ma2SongPoints(song()).map(point => point.name)).toEqual(['开场']);
  check.mockResolvedValue(false);
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1); expect(check).toHaveBeenCalledTimes(1);
  respond('Renamed On Console'); check.mockResolvedValue(true);
  vi.advanceTimersByTime(30001); await tickMa2SongSync();
  expect(song().consoleSong?.name).toBe('Renamed On Console');
});
function legacyProject() {
  const value = project();
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, sequence: 9000, name: '联动歌曲', executor: '1234.101', layout: null, baselineXml: '<baseline/>', points: [{ id: 'point-first', cue: '1.000' }] };
  value.ma2MaterialLibrary!.library!.sequences = [{ sequence: 9000, name: '联动歌曲', cues: [{ index: 1, number: '1.000', name: '开场' }] }, { sequence: 2, name: 'Pool', cues: [{ index: 1, number: '1.100', name: 'Front' }] }];
  return value;
}
it('统计控台上以前写入的中文歌名和 Cue 名；已是拼音或控台改过的不计', () => {
  const value = legacyProject();
  expect(legacyMa2ConsoleNames(value)).toMatchObject({ songs: ['first'], count: 2 });
  value.ma2MaterialLibrary!.library!.sequences[0]!.cues[0]!.name = 'KaiChang';
  expect(legacyMa2ConsoleNames(value)).toMatchObject({ songs: ['first'], count: 1 });
  value.ma2MaterialLibrary!.library!.sequences[0]!.name = 'Console Song';
  expect(legacyMa2ConsoleNames(value).count).toBe(0);
});
it('只有点击转换后，歌曲下一次同步才带上改写标志；完成后清除，不再改写', async () => {
  useDocumentStore.getState().setProject(legacyProject(), 'song.tblink');
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  sync.mockRejectedValue(new Error('测试不写入'));
  expect(useMa2SyncStore.getState().songs.first?.rewriteLegacyNames).toBeUndefined();
  expect(await convertMa2LegacyNames(useDocumentStore.getState().documentId)).toBe(2);
  expect(rename).not.toHaveBeenCalled();
  await tickMa2SongSync();
  expect(sync.mock.calls.at(-1)?.[0]).toMatchObject({ itemId: 'first', rewriteLegacyNames: true });
});
it('以前以中文确认的改名不自动写，点击转换后逐条写入拼音并确认', async () => {
  let value = legacyProject();
  value = renameConsoleCueCommand({ sequence: 2, cue: '1.100', kind: 'single' }, '面光', { endpoint: '192.0.2.1:30000', show: source.show }).execute(value);
  const library = value.ma2MaterialLibrary!.userLibrary!;
  value.ma2MaterialLibrary = { ...value.ma2MaterialLibrary!, userLibrary: { ...library, consoleRenames: library.consoleRenames!.map(record => ({ ...record, confirmedName: '面光' })) } };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(pendingMa2Renames(value)).toEqual([]); expect(legacyMa2Renames(value)).toHaveLength(1);
  rename.mockImplementation((request: { change: { sequence: number; cue: string; kind: string } }) => Promise.resolve({ sequence: request.change.sequence, cue: request.change.cue, kind: request.change.kind, show: source.show, generation: source.generation, name: 'MianGuang', backupFile: `tblink_label_${'a'.repeat(32)}.xml` }));
  useMa2RealtimePreference.setState({ enabled: false });
  expect(await convertMa2LegacyNames(useDocumentStore.getState().documentId)).toBe(3);
  expect(useMa2SyncStore.getState().songs.first?.rewriteLegacyNames).toBe(true);
  expect(sync).not.toHaveBeenCalled();
  expect(rename).toHaveBeenCalledOnce(); expect(rename.mock.calls[0]?.[0]).toMatchObject({ change: { name: '面光', confirmedName: '面光' } });
  expect(legacyMa2Renames(useDocumentStore.getState().project)).toEqual([]);
  expect(archive).toHaveBeenCalledOnce();
});
it('未保存、未连接时等待，不弹保存窗口、不自动重连或创建', async () => {
  useDocumentStore.getState().setProject(project(), null);
  await prepareMa2RealtimeSession(); expect(status).not.toHaveBeenCalled();
  useDocumentStore.getState().setProject(project(), 'song.tblink');
  status.mockResolvedValue({ state: 'disconnected' });
  await prepareMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs).toEqual({});
});
it('播放中不启动目录扫描，不把读取被播放打断误报为同步故障', async () => {
  useShowStateStore.setState({ show: RUNNING });
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(metadata).not.toHaveBeenCalled(); expect(status).not.toHaveBeenCalled();
  expect(useMa2SyncStore.getState().session.status).toBe('waiting');
});
it('暂停时照常核对控台、启动逐首同步（第 3 题）', async () => {
  useShowStateStore.setState({ show: HELD });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
});
it('控台换了 IP：按编号认作同一台控台，素材来源跟过去，歌曲照常进入同步（2026-10-30）', async () => {
  status.mockResolvedValue({ state: 'connected', settings: { host: '192.0.2.2', port: 30000, monitorPort: 30001, username: 'test' } });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useDocumentStore.getState().project?.ma2MaterialLibrary?.source).toBe('192.0.2.2:30000');
  expect(useMa2SyncStore.getState().session.status).not.toBe('blocked');
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
  expect(recordLog.mock.calls.some(([entry]) => entry.level === 'info' && entry.message.includes('按编号接着同步'))).toBe(true);
});
it('会话检查偶发失败后，下一次核对成功即解除待核对，不需要手动按钮', async () => {
  vi.useFakeTimers();
  metadata.mockRejectedValueOnce(new Error('控台的 Show 或序列有变化，请重新读取'));
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().session).toMatchObject({ status: 'blocked', message: '控台的 Show 或序列有变化，请重新读取' });
  vi.advanceTimersByTime(1001);
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useMa2SyncStore.getState().session.status).not.toBe('blocked');
  expect(useMa2SyncStore.getState().session.message).not.toContain('序列有变化');
});
it('会话检查持续失败时保持待核对，不来回跳也不重复写日志', async () => {
  vi.useFakeTimers();
  metadata.mockRejectedValue(new Error('MA2 响应超时，操作没有确认，不会自动重试'));
  const statuses: string[] = [];
  const unsubscribe = useMa2SyncStore.subscribe(state => { if (statuses.at(-1) !== state.session.status) statuses.push(state.session.status); });
  try {
    await prepareMa2RealtimeSession();
    for (let attempt = 0; attempt < 3; attempt++) { vi.advanceTimersByTime(1001); await prepareMa2RealtimeSession(); }
  } finally { unsubscribe(); }
  expect(statuses).toEqual(['waiting', 'blocked']);
  expect(recordLog).toHaveBeenCalledTimes(1);
});
it('歌曲自己的同步失败不会被会话检查成功清掉', async () => {
  vi.useFakeTimers();
  await prepareMa2RealtimeSession();
  useMa2SyncStore.setState(state => ({ songs: { ...state.songs, first: { ...state.songs.first!, state: 'blocked', message: 'Timecode 1 有 1 处冲突', failedItem: useDocumentStore.getState().project?.rundown.find(item => item.id === 'first') } } }));
  vi.advanceTimersByTime(5001);
  await prepareMa2RealtimeSession();
  expect(metadata).toHaveBeenCalledTimes(2);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'blocked', message: 'Timecode 1 有 1 处冲突' });
  expect(useMa2SyncStore.getState().session.status).toBe('ready');
});
it('控台上已有时间码的歌（方式 1）也进入同一个逐首同步，和新歌一样', async () => {
  const value = project();
  const preview = { name: 'TC', readAt: new Date().toISOString(), sourceXml: '<MA/>' };
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 9901, ...preview, baselineTracks: [], mappings: [], trackMappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
  expect(catalog).not.toHaveBeenCalled();
  expect(pendingSongSummary(useDocumentStore.getState().project).map(item => item.itemId)).toEqual(['second']);
});
it('切歌后上一首的目录读取报错，不覆盖当前节目的同步状态', async () => {
  const value = project();
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: 'Timecode 3', sourceXml: '<MA/>', readAt: new Date().toISOString(), baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  let failRead: (reason: Error) => void = () => { throw new Error('读取尚未开始'); };
  catalog.mockImplementationOnce(() => new Promise((_resolve, reject) => { failRead = reject; }));
  syncMa2Once('first');
  const first = prepareMa2RealtimeSession();
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledOnce());
  syncMa2Once('second');
  const secondSession = useMa2SyncStore.getState().session;
  failRead(new Error('上一首的控台目录读取失败'));
  expect(await first).toBe(false);
  expect(useMa2SyncStore.getState().session).toBe(secondSession);
  expect(recordLog).not.toHaveBeenCalled();
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['second']);
});

it('控台把本曲起点移走时，先显示实读的差异，不重建选曲时间线', async () => {
  const value = project(), song = value.rundown[0]!;
  const readAt = new Date().toISOString();
  const directory = { ...source, entries: [{ target: 3, name: '节目' }] };
  const row = { target: 3, name: '节目', eventCount: 0, offset: '0', frameFormat: '30 FPS', slot: 'TC Slot 2', error: null, warnings: [], events: [] };
  song.playback = { volume: 100, endAction: 'stop', startMs: 0, endMs: 0, mtcOffsetMs: 0, shortcut: '' };
  song.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA/>', readAt, timeOriginMs: 0, baselineTracks: [], mappings: [] }];
  value.ma2ReadState = { source: '192.0.2.1:30000', catalog: { directory, readAt, entries: [row] }, pairs: {}, failures: [], message: '', selectedTarget: null, query: '', filter: 'all' };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const prepare = vi.fn(); window.tbLink.prepareMa2Playback = prepare;
  catalog.mockResolvedValueOnce({ directory, readAt, entries: [], needsPlaybackPreparation: true, songOffsets: [{ target: 3, offset: '30' }] })
    .mockResolvedValueOnce({ directory, readAt, entries: [{ ...row, offset: '30' }] });
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().songs.first?.message).toContain('00:00:01:00');
  expect(prepare).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
});

it('桥重新安装后只重读本曲，其他已确认时间线保留原内容和读取时间', async () => {
  const value = project(), song = value.rundown[0]!;
  const oldTime = '2026-11-01T01:00:00.000Z', readAt = new Date().toISOString();
  const directory = { ...source, entries: [{ target: 3, name: '本曲' }, { target: 8, name: '其他曲' }] };
  const rows = directory.entries.map(entry => ({ ...entry, eventCount: 0, offset: '0', frameFormat: '30 FPS', slot: 'TC Slot 2', error: null, warnings: [], events: [] }));
  value.ma2ReadState = { source: '192.0.2.1:30000', catalog: { directory: { ...directory, generation: 'previous' }, entries: rows, readAt: oldTime },
    pairs: {}, failures: [], message: '', selectedTarget: null, query: '', filter: 'all' };
  song.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '本曲', sourceXml: '<MA/>', readAt: oldTime, timeOriginMs: 0, baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  catalog.mockResolvedValueOnce({ directory, readAt, entries: [], songOffsets: [{ target: 3, offset: '0' }] })
    .mockResolvedValueOnce({ directory, readAt, entries: [rows[0]!] });
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  const saved = useDocumentStore.getState().project?.ma2ReadState?.catalog;
  expect(saved?.entries).toEqual([rows[0], { ...rows[1], readAt: oldTime }]);
  expect(saved?.incomplete).toBeUndefined();
  expect(catalog.mock.calls[1]?.[0].targets).toEqual([3]);
});

it('从空 Show 切回后只补读已关联的节目，保存真实起点和事件，并保留其他歌曲的编排', async () => {
  const value = project();
  const readAt = new Date().toISOString();
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA/>', readAt, timeOriginMs: 0, baselineTracks: [], mappings: [] }];
  value.ma2ReadState = { source: '192.0.2.1:30000', catalog: { directory: { ...source, show: 'Empty', entries: [] }, readAt, entries: [] },
    pairs: {}, failures: [], message: '', selectedTarget: null, query: '', filter: 'all' };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const other = useDocumentStore.getState().project!.rundown[1];
  const directory = { ...source, entries: [{ target: 3, name: '节目' }, { target: 8, name: '另一首' }] };
  const answer = { directory, readAt, entries: [], songOffsets: [{ target: 3, offset: '0' }] };
  const row = { target: 3, name: '节目', eventCount: 1, offset: '0', frameFormat: '30 FPS', slot: 'TC Slot 2', error: null, warnings: [],
    events: [{ path: '0', time: '30', action: 'Goto', executor: '1.103', cue: '2', name: null }] };
  catalog.mockResolvedValueOnce(answer).mockResolvedValueOnce({ directory, readAt, entries: [row] }).mockResolvedValue(answer);
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(catalog.mock.calls[1]?.[0]).toMatchObject({ targets: [3], expectedSource: source });
  const after = useDocumentStore.getState().project!;
  expect(after.ma2ReadState?.catalog).toMatchObject({ entries: [row], directory });
  expect(after.ma2ReadState?.catalog.incomplete).toContain('其余时间线');
  expect(after.rundown[1]).toBe(other);
  expect(sync).not.toHaveBeenCalled();
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(catalog.mock.calls.filter(([request]) => request.targets?.length)).toHaveLength(1);
});

it('确认当前节目会检查同一 Show 中其他时间线移入的冲突，并结束这次手动同步', async () => {
  const value = project();
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA/>', readAt: new Date().toISOString(), playback: 'editable', timeOriginMs: 0, baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const directory = { ...source, entries: [{ target: 2, name: '另一首' }, { target: 3, name: '节目' }] };
  const message = 'Timecode 3 和 2 的时间范围重叠，请修改其中一条的 MTC 起始码';
  const answer = { directory, readAt: new Date().toISOString(), entries: [] };
  catalog.mockResolvedValueOnce({ ...answer, playbackConflict: message }).mockResolvedValue(answer);
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(catalog.mock.calls[0]?.[0]).toMatchObject({ targets: [], checkMtcFor: [3] });
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'blocked', message });
  expect(useMa2RealtimePreference.getState().once).toBeNull();
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
});

it('原生时间线使用其他时码槽时，按已经绑定的原轨核对，保留其编辑用途', async () => {
  const value = project();
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA><Timecode index="2" slot="TC Slot 1"/></MA>', readAt: new Date().toISOString(), baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  catalog.mockResolvedValueOnce({ directory: { ...source, entries: [{ target: 3, name: '节目' }] }, readAt: new Date().toISOString(), entries: [] });
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(catalog.mock.calls[0]?.[0]).toMatchObject({ checkMtcFor: [3], otherClockBindings: [{ target: 3, slot: 'TC Slot 1' }] });
});
it.each([true, false])('手动同步在选曲设置失效时恢复同一 Show，并以第二次读回为准（恢复 %s）', async restored => {
  const value = project();
  value.rundown[0]!.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA/>', readAt: new Date().toISOString(), baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const answer = { directory: { ...source, entries: [{ target: 3, name: '节目' }] }, readAt: new Date().toISOString(), entries: [] };
  catalog.mockResolvedValueOnce({ ...answer, needsPlaybackPreparation: true })
    .mockResolvedValueOnce(restored ? answer : { ...answer, needsPlaybackPreparation: true });
  window.tbLink.prepareMa2Playback = playbackPreparation;
  playbackPreparation.mockResolvedValueOnce(true);
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(restored);
  expect(playbackPreparation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedSource: source }));
  expect(catalog).toHaveBeenCalledTimes(2);
  if (!restored) expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'blocked' });
});

it.each(['另一场演出', source.show])('当前节目原 Timecode 在「%s」中缺失时结束本次同步并保留素材；恢复原编号可继续', async show => {
  const value = project();
  const lighting = value.rundown[0]!.lighting!;
  lighting.ma2Bindings = [{ id: 'bound', timecode: 3, name: '原灯光', sourceXml: '<MA/>', readAt: new Date().toISOString(), playback: 'editable', timeOriginMs: 0, baselineTracks: [], mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const saved = useDocumentStore.getState().project;
  startMa2SongSync('second', 'second', ma2SongSyncSettings(value, 'second'));
  const second = { ...useMa2SyncStore.getState().songs.second!, state: 'verified' as const, checkedAt: 100 };
  useMa2SyncStore.setState({ songs: { second } });
  const directory = { ...source, show, entries: [{ target: 9001, name: '其他时间线' }] };
  const answer = { directory, readAt: new Date().toISOString(), entries: [] };
  catalog.mockResolvedValue(answer);
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'blocked', needsSourceCheck: true });
  expect(useMa2SyncStore.getState().songs.first?.message).toContain(`当前 Show「${show}」没有「first」关联的 Timecode 3`);
  expect(useMa2SyncStore.getState().session.status).not.toBe('blocked');
  expect(useMa2SyncStore.getState().songs.second?.state).toBe(show === source.show ? 'verified' : 'pending');
  expect(useDocumentStore.getState().project).toBe(saved);
  expect(useMa2RealtimePreference.getState().once).toBeNull();
  expect(sync).not.toHaveBeenCalled();
  expect(metadata).not.toHaveBeenCalled();
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(catalog).toHaveBeenCalledTimes(1);

  catalog.mockResolvedValue({ ...answer, directory: { ...directory, entries: [{ target: 3, name: '控台上的新名称' }] } });
  metadata.mockResolvedValue({ ...value.ma2MaterialLibrary!.library, directory: { ...source, show, entries: [] } });
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useMa2SyncStore.getState().session.status).toBe('ready');
});

it('桥重启后先核对同一 Show 的新 generation，再续接原歌曲，不反复读整曲', async () => {
  vi.useFakeTimers();
  await prepareMa2RealtimeSession();
  const sessions = Object.fromEntries(Object.entries(useMa2SyncStore.getState().songs).map(([key, song]) => [key, song.sessionId]));
  metadata.mockResolvedValue({ ...project().ma2MaterialLibrary!.library, directory: { ...source, generation: 'restarted-bridge', entries: [] } });
  await prepareMa2RealtimeSession();
  expect(metadata).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5001);
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useDocumentStore.getState().project?.ma2MaterialLibrary?.library?.directory.generation).toBe('restarted-bridge');
  expect(Object.fromEntries(Object.entries(useMa2SyncStore.getState().songs).map(([key, song]) => [key, song.sessionId]))).toEqual(sessions);
  expect(catalog).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
});
it('控台上 Show 另存了新名字（或重启后打开）：不用重新读取，素材和歌曲的控台位置跟着改名，照常同步（2026-10-30）', async () => {
  const value = project();
  value.rundown[0]!.lighting!.consoleSong = { endpoint: '192.0.2.1:30000', show: source.show, layout: null, executor: '1000.101', sequence: 9000, name: 'first', baselineXml: '<MA/>', points: [] };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  metadata.mockResolvedValue({ ...value.ma2MaterialLibrary!.library, directory: { ...source, show: 'Show 10.28', generation: 'other', entries: [{ target: 9000, name: 'first' }] } });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(metadata).toHaveBeenCalledTimes(2);
  expect(metadata.mock.calls[0]?.[0]).toMatchObject({ details: 'source', targets: [] });
  expect(metadata.mock.calls[1]?.[0]).not.toHaveProperty('details');
  const after = useDocumentStore.getState().project!;
  expect(after.ma2MaterialLibrary?.library?.directory.show).toBe('Show 10.28');
  expect(after.rundown[0]!.lighting!.consoleSong).toMatchObject({ show: 'Show 10.28', sequence: 9000 });
  expect(useMa2SyncStore.getState().session.status).not.toBe('blocked');
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']);
});
it('会话目录回读途中切换为 MIDI，不应用迟到 generation 或创建歌曲队列', async () => {
  let finish: (value: unknown) => void = () => { throw new Error('metadata not started'); };
  metadata.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const promise = prepareMa2RealtimeSession();
  await vi.waitFor(() => expect(metadata).toHaveBeenCalledOnce());
  const before = useDocumentStore.getState();
  storage.set('tblink.ma2-connection-method.v1', 'midi');
  finish({ ...project().ma2MaterialLibrary!.library, directory: { ...source, generation: 'late', entries: [] } });
  expect(await promise).toBe(false);
  expect(useDocumentStore.getState().revision).toBe(before.revision);
  expect(useMa2SyncStore.getState().songs).toEqual({});
});
it('暂停持久化并取消在途任务，下一轮不会重新开启', async () => {
  await prepareMa2RealtimeSession();
  useMa2SyncStore.setState(state => ({ songs: { ...state.songs, first: { ...state.songs.first!, requestId: 'task-in-flight', state: 'syncing' } } }));
  pauseMa2RealtimeSession(); await prepareMa2RealtimeSession();
  expect(storage.get('tblink.ma2-realtime-enabled.v1')).toBe('false');
  expect(cancel).toHaveBeenCalledExactlyOnceWith('task-in-flight');
  expect(Object.values(useMa2SyncStore.getState().songs).every(song => song.state === 'paused')).toBe(true);
});
it('手动发起本曲同步不会被首次会话初始化清掉', async () => {
  const value = useDocumentStore.getState().project!;
  startMa2SongSync('first', '自定义名称', ma2SongSyncSettings(value, 'first'));
  const sessionId = useMa2SyncStore.getState().songs.first?.sessionId;
  await prepareMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ sessionId, name: '自定义名称' });
});
it('人工重新核对时恢复暂停歌曲，仍在取消中的歌曲不会并发重发', async () => {
  await prepareMa2RealtimeSession(); pauseMa2RealtimeSession();
  useMa2SyncStore.setState(state => ({ songs: { ...state.songs, first: { ...state.songs.first!, requestId: 'still-running' } } }));
  retryMa2RealtimeSession();
  await vi.waitFor(() => expect(useMa2SyncStore.getState().songs.second?.state).toBe('pending'));
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('paused');
  expect(useMa2RealtimePreference.getState().enabled).toBe(false);
});
it('断线后进入等待，保持待同步修改且不尝试写控台', async () => {
  await prepareMa2RealtimeSession();
  status.mockResolvedValue({ state: 'disconnected' });
  await tickMa2SongSync();
  expect(Object.values(useMa2SyncStore.getState().songs).every(song => song.state === 'pending' && song.waitingForConnection)).toBe(true);
  expect(archive).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
});
it('正在收发歌曲时主动停止，结束进度、保留修改，不记为同步失败', async () => {
  await prepareMa2RealtimeSession();
  stopMa2SongSync('second');
  sync.mockImplementationOnce(() => {
    stopMa2SongSync('first');
    return Promise.reject(new Error('已按要求停止控台操作'));
  });
  await tickMa2SongSync();
  expect(cancel).toHaveBeenCalledOnce();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({
    state: 'paused', requestId: null, progress: null, message: '已停止同步，改动已保留'
  });
  expect(recordLog.mock.calls.some(([entry]) => entry.level === 'error')).toBe(false);
});
it('开始播放中断写入时保留待同步状态，不把歌曲永久锁住', async () => {
  await prepareMa2RealtimeSession();
  stopMa2SongSync('second');
  sync.mockImplementationOnce(() => {
    useShowStateStore.setState({ show: RUNNING });
    return Promise.reject(new Error('播放已开始，后续步骤未发送'));
  });
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', requestId: null });
  expect(useMa2SyncStore.getState().songs.first?.message).toContain(SHOW_WAIT_CLOCK_MOVING);
});
it('存档期间暂停也会取消尚未发出的同步，不会在暂停后偷偷写入', async () => {
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  let finish: (value: string) => void = () => { throw new Error('archive not started'); };
  archive.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
  const tick = tickMa2SongSync();
  await vi.waitFor(() => expect(archive).toHaveBeenCalledOnce());
  stopMa2SongSync('first'); finish('C:/archive.tblink'); await tick;
  expect(sync).not.toHaveBeenCalled(); expect(useMa2SyncStore.getState().songs.first?.state).toBe('paused');
});
it('等待连接查询时改为 MIDI，不继续存档或发送网络同步', async () => {
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  let finish: (value: unknown) => void = () => { throw new Error('status not started'); };
  status.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const before = status.mock.calls.length;
  const tick = tickMa2SongSync();
  await vi.waitFor(() => expect(status.mock.calls.length).toBe(before + 1));
  storage.set('tblink.ma2-connection-method.v1', 'midi');
  finish({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' } });
  await tick;
  expect(sync).not.toHaveBeenCalled(); expect(archive).not.toHaveBeenCalled();
});
it('同曲开始新会话后，旧会话迟到回包不改工程或新会话状态', async () => {
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  let finish: (value: unknown) => void = () => { throw new Error('sync not started'); };
  sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const tick = tickMa2SongSync();
  await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce());
  const before = useDocumentStore.getState();
  startMa2SongSync('first', '新会话', ma2SongSyncSettings(before.project!, 'first'));
  const sessionId = useMa2SyncStore.getState().songs.first!.sessionId;
  finish({ binding: { sequence: 9000 }, changed: true }); await tick;
  expect(useDocumentStore.getState().revision).toBe(before.revision);
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ sessionId, name: '新会话', state: 'pending' });
});
it('存档过程中开始播放时暂不写控台，停止后保留原队列', async () => {
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  archive.mockImplementationOnce(() => { useShowStateStore.setState({ show: RUNNING }); return Promise.resolve('C:/archive.tblink'); });
  await tickMa2SongSync();
  expect(sync).not.toHaveBeenCalled();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending' });
});

it('只手动同步：关掉实时同步后点“同步一次”，按选的同步方式每首歌同步一次，之后实时同步还是关着（2026-11-04）', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  pauseMa2RealtimeSession();
  expect(await prepareMa2RealtimeSession()).toBe(false);
  setMa2WriteMode('direct'); setMa2ConsoleChanges('software');
  expect(storage.get('tblink.ma2-write-mode.v1')).toBe('direct');
  syncMa2Once();
  await vi.waitFor(() => expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']));
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2);
  expect(sync.mock.calls.map(call => call[0] as Ma2SongSyncRequest)).toEqual([expect.objectContaining({ writeMode: 'direct', consoleChanges: 'software' }), expect.objectContaining({ writeMode: 'direct', consoleChanges: 'software' })]);
  expect(useMa2RealtimePreference.getState()).toMatchObject({ enabled: false, once: null });
  expect(Object.values(useMa2SyncStore.getState().songs).map(song => song.state)).toEqual(['verified', 'verified']);
  // An edit afterwards waits for the next 同步一次.
  const lighting = structuredClone(useDocumentStore.getState().project!.rundown[0]!.lighting!);
  const event = lighting.tracks[0]!.clips[0]!.events[0]!;
  if (event.kind !== 'empty-cue' && event.kind !== 'ma2') throw new Error('fixture 应为 Cue 点');
  event.label = '改过';
  useDocumentStore.getState().execute(setLightingCommand('first', lighting)); markPendingMa2Songs();
  expect(await prepareMa2RealtimeSession()).toBe(false);
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2);
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('pending');
});
it('实时同步开启时刷新当前节目，其他歌曲保留确认结果及下次检查时间', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession();
  await tickMa2SongSync();
  const other = useMa2SyncStore.getState().songs.first;
  sync.mockClear();
  refreshMa2RealtimeSession('second');
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(useMa2SyncStore.getState().songs.first).toBe(other);
  expect(useMa2SyncStore.getState().songs.second?.state).toBe('verified');
});
it('同步一次时控台没连上：一直等到连上再同步，不算结束；暂停可以取消（2026-11-04）', async () => {
  pauseMa2RealtimeSession();
  status.mockResolvedValue({ state: 'disconnected' });
  syncMa2Once();
  await vi.waitFor(() => expect(useMa2SyncStore.getState().session.message).toContain('等待控台连接'));
  expect(useMa2RealtimePreference.getState().once).not.toBeNull();
  pauseMa2RealtimeSession();
  expect(useMa2RealtimePreference.getState()).toMatchObject({ enabled: false, once: null });
});
it('从当前节目请求一次同步，只处理这首歌，不顺带写其他节目', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  pauseMa2RealtimeSession();
  syncMa2Once('second');
  await vi.waitFor(() => expect(useMa2SyncStore.getState().songs.second).toBeDefined());
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(useMa2SyncStore.getState().songs.second?.state).toBe('verified');
  expect(useMa2SyncStore.getState().songs.first?.state).not.toBe('verified');
  expect(useMa2RealtimePreference.getState()).toMatchObject({ enabled: false, once: null, onceItemId: null });
});
it('同步一次已通过会话检查、逐首同步前断线：尝试过不算完成，连上后仍执行本次同步', async () => {
  useDocumentStore.getState().setProject(bothBound(), 'song.tblink');
  sync.mockImplementation(answerOwn);
  pauseMa2RealtimeSession(); syncMa2Once();
  await vi.waitFor(() => expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first', 'second']));
  status.mockResolvedValue({ state: 'disconnected' });
  await tickMa2SongSync();
  expect(sync).not.toHaveBeenCalled();
  expect(useMa2RealtimePreference.getState().once).not.toBeNull();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('pending');
  status.mockResolvedValue({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' } });
  useMa2SyncStore.setState(state => ({ songs: Object.fromEntries(Object.entries(state.songs).map(([id, song]) => [id, { ...song, nextCheckAt: 0 }])) }));
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledTimes(2);
  expect(useMa2RealtimePreference.getState().once).toBeNull();
});
it('改了同步方式：每首歌下次同步时完整读一遍控台，按新的方式检查（2026-11-04）', async () => {
  useDocumentStore.getState().setProject(boundFirst(), 'song.tblink');
  sync.mockImplementation(answerOwn); check.mockResolvedValue(false);
  await prepareMa2RealtimeSession(); stopMa2SongSync('second');
  await tickMa2SongSync();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'verified' });
  setMa2WriteMode('overwrite'); recheckMa2Songs();
  expect(useMa2SyncStore.getState().songs.first).toMatchObject({ state: 'pending', remoteRevision: undefined });
  await tickMa2SongSync();
  expect(check).not.toHaveBeenCalled();
  expect(sync).toHaveBeenCalledTimes(2);
  expect(sync.mock.calls[1]?.[0]).toMatchObject({ writeMode: 'overwrite', consoleChanges: 'read-back' });
});

it('没有匹配也没有明确新建位置的节目，即使有 Cue 也不能自动创建控台序列', async () => {
  const value = project();
  for (const item of value.rundown) delete item.lighting!.timelineDestination;
  useDocumentStore.getState().setProject(value, 'song.tblink');
  expect(await prepareMa2RealtimeSession()).toBe(false);
  await tickMa2SongSync();
  expect(sync).not.toHaveBeenCalled();
  expect(useMa2SyncStore.getState().session.message).toContain('新建时间线并指定位置');
  expect(pendingSongSummary(value)).toEqual([]);
  expect(unlinkedSongSummary(value)).toEqual([{ itemId: 'first', title: 'first', count: 1 }, { itemId: 'second', title: 'second', count: 1 }]);
});


it('显式新建空时间线也会注册同步，不再等待第一条 Cue', async () => {
  const value = project();
  value.rundown = [value.rundown[0]!];
  value.rundown[0]!.lighting!.tracks[0]!.clips[0]!.events = [];
  value.rundown[0]!.playback = { volume: 100, startMs: 0, endMs: 0, mtcOffsetMs: 60000, shortcut: '' };
  useDocumentStore.getState().setProject(value, 'song.tblink');
  sync.mockRejectedValue(new Error('测试控台未响应'));
  await prepareMa2RealtimeSession();
  expect(useMa2SyncStore.getState().songs.first?.state).toBe('pending');
  expect(pendingSongSummary(value)).toEqual([{ itemId: 'first', title: 'first', count: 0, page: 1000 }]);
  expect(unlinkedSongSummary(value)).toEqual([]);
  await tickMa2SongSync();
  expect(sync).toHaveBeenCalledWith(expect.objectContaining({ points: [], destination: { name: 'first', sequence: 9000, timecode: 9000, executor: '1000.101' }, timecodeStartMs: 60000 }), expect.anything());
});

it('当前节目确认后，另一首只有 Cue 的草稿不在待同步队列，刷新也不会偷偷创建', async () => {
  const value = project(); delete value.rundown[1]!.lighting!.timelineDestination;
  useDocumentStore.getState().setProject(value, 'song.tblink');
  await prepareMa2RealtimeSession();
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first']);
  expect(pendingSongSummary(value).map(song => song.itemId)).toEqual(['first']);
  expect(unlinkedSongSummary(value).map(song => song.itemId)).toEqual(['second']);
  refreshMa2RealtimeSession();
  await vi.waitFor(() => expect(useMa2SyncStore.getState().session.status).toBe('ready'));
  expect(Object.keys(useMa2SyncStore.getState().songs)).toEqual(['first']);
});

it('一键连接重读目录期间暂时失去已确认素材，只等待，不计为歌曲同步失败', async () => {
  await prepareMa2RealtimeSession();
  const original = useDocumentStore.getState().project!;
  useDocumentStore.setState({ project: { ...original, ma2MaterialLibrary: { ...original.ma2MaterialLibrary!, library: { ...original.ma2MaterialLibrary!.library!, sourceUnverified: true } } } });
  await tickMa2SongSync();
  for (const entry of Object.values(useMa2SyncStore.getState().songs)) {
    expect(entry.state).toBe('pending');
    expect(entry.consecutiveFailures ?? 0).toBe(0);
    expect(entry.message).toContain('等待确认控台素材');
  }
  expect(sync).not.toHaveBeenCalled();
  expect(recordLog.mock.calls.some(([entry]) => entry.level === 'error')).toBe(false);
  useDocumentStore.setState({ project: original });
});

it('明确读取时间线或准备选曲期间，后台同步等待且不消耗失败次数', async () => {
  useMa2ReadStore.setState({ busy: true });
  try {
    expect(await prepareMa2RealtimeSession()).toBe(false);
    await tickMa2SongSync();
    expect(useMa2SyncStore.getState().session.message).toContain('正在读取或准备控台');
    expect(sync).not.toHaveBeenCalled();
  } finally { useMa2ReadStore.setState({ busy: false }); }
});

it('控台已确认后的定时检查只询问 Show 和连接，读取遇到播放时显示等待', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  expect(await prepareMa2RealtimeSession()).toBe(true);
  vi.setSystemTime(Date.now() + 6000);
  metadata.mockClear();
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(metadata.mock.calls).toHaveLength(1);
  expect(metadata.mock.calls[0]?.[0]).toMatchObject({ details: 'source', targets: [] });
  vi.setSystemTime(Date.now() + 6000);
  metadata.mockRejectedValueOnce(new Error(SHOW_WAIT_CLOCK_MOVING));
  expect(await prepareMa2RealtimeSession()).toBe(false);
  expect(useMa2SyncStore.getState().session).toMatchObject({ status: 'waiting' });
});

it('原曲起点已确认且有原轨时，重叠只提示处理选曲，允许同步原编排', async () => {
  const value = project();
  const song = value.rundown[0]!;
  delete song.lighting!.timelineDestination;
  song.playback = { volume: 100, startMs: 0, endMs: 0, mtcOffsetMs: 0, shortcut: '' };
  song.lighting!.ma2Bindings = [{ id: 'bound', timecode: 3, name: '节目', sourceXml: '<MA/>', readAt: new Date().toISOString(),
    playback: 'editable', timeOriginMs: 0, baselineTracks: structuredClone(song.lighting!.tracks), mappings: [] }];
  useDocumentStore.getState().setProject(value, 'song.tblink');
  const message = 'Timecode 3 和 2 的时间范围重叠，请修改其中一条的 MTC 起始码';
  const directory = { ...source, entries: [{ target: 2, name: '另一首' }, { target: 3, name: '节目' }] };
  catalog.mockResolvedValueOnce({ directory, readAt: new Date().toISOString(), entries: [], songOffsets: [{ target: 3, offset: '0' }], playbackConflict: message });
  syncMa2Once('first');
  expect(await prepareMa2RealtimeSession()).toBe(true);
  expect(useMa2SyncStore.getState().songs.first?.playbackClockNote).toContain(message);
  expect(playbackPreparation).not.toHaveBeenCalled();
});
