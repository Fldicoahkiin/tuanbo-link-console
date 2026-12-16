import { expect, it, vi } from 'vitest';
import { createObsProgramSnapshot } from '@tb/core/link';
import { createEmptyLinkProject, parseLinkProject, type NativeObsPrepare } from '@tb/schema';
import { EditorPreviewPicture } from './editor-preview-picture';
import type { NativeObsHost } from './native-obs-host';

function setup() {
  const project = parseLinkProject({ ...createEmptyLinkProject('现场'), playbackSource: 'p1', rundown: [{ id: 'song', title: '节目', cues: [
    { id: 'cam', name: '机位', durationMs: 1000, timecode: { hours: 0, minutes: 0, seconds: 8, frames: 0 },
      actions: [{ id: 'cut', kind: 'obs.setProgramScene', label: '近景', sceneName: '近景' }] }] }] });
  const sessionId = crypto.randomUUID(), snapshot = createObsProgramSnapshot(project, 'song', 0);
  const host = { prepare: vi.fn<NativeObsHost['prepare']>(), observe: vi.fn<NativeObsHost['observe']>(), retarget: vi.fn<NativeObsHost['retarget']>(),
    stopSource: vi.fn(() => Promise.resolve()), closeSource: vi.fn(() => Promise.resolve()) };
  const authorize = vi.fn<(request: NativeObsPrepare) => Promise<void>>(() => Promise.resolve()), checkShow = vi.fn<() => void>();
  const picture = new EditorPreviewPicture(host, authorize, checkShow);
  const start = () => picture.control({ kind: 'start', sessionId, version: 1, projectPath: 'D:/shows/A.tblink', preciseSeeking: false, positionMs: 2, snapshot });
  const position = (revision: number) => picture.control({ kind: 'position', sessionId, positionMs: 3200, snapshot: { ...snapshot, revision,
    item: { ...snapshot.item, cues: snapshot.item.cues.map(cue => ({ ...cue, timecode: { ...cue.timecode, seconds: 3 } })) } } });
  return { sessionId, start, position, host, authorize, checkShow, picture, snapshot };
}

it('移动机位随现有位置请求应用，保持原会话和播放时钟，只在修改时校验文件与授权', async () => {
  const t = setup();
  await t.start();
  await t.picture.control({ kind: 'position', sessionId: t.sessionId, positionMs: 3100 });
  await t.position(3); await t.position(2);
  expect(t.authorize).toHaveBeenCalledTimes(2);
  expect(t.authorize.mock.calls[1]?.[0]).toMatchObject({ projectPath: 'D:/shows/A.tblink', snapshot: { revision: 3 } });
  expect(t.host.retarget).toHaveBeenCalledTimes(1);
  const [applied, owner] = t.host.retarget.mock.calls[0]!;
  expect(applied.revision).toBe(3);
  expect(applied.snapshot.item.cues[0]?.timecode.seconds).toBe(3);
  expect(owner).toBe(t.host.prepare.mock.calls[0]![1]);
  expect(t.host.prepare).toHaveBeenCalledTimes(1);
  expect(t.host.observe.mock.lastCall?.[0].positionMs).toBe(3200);
});

it('准备期间保留最新已授权版本，旧文件校验返回、换节目或停止后不能覆盖现有画面', async () => {
  const t = setup();
  let admit!: () => void;
  t.authorize.mockImplementationOnce(() => new Promise(resolve => { admit = resolve; }));
  const starting = t.start();
  await vi.waitFor(() => expect(t.authorize).toHaveBeenCalledOnce());
  let first!: () => void;
  t.authorize.mockImplementationOnce(() => new Promise(resolve => { first = resolve; }));
  const older = t.position(1);
  await t.position(2);
  first(); await older;
  expect(t.host.retarget).not.toHaveBeenCalled();
  admit(); await starting;
  expect(t.host.retarget.mock.calls.map(([request]) => request.revision)).toEqual([2]);
  let finish!: () => void;
  t.authorize.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = t.position(3);
  await t.picture.control({ kind: 'stop', sessionId: t.sessionId });
  finish(); await pending;
  expect(t.host.retarget).toHaveBeenCalledOnce();
});

it('拒绝其他工程、素材音轨、未获准的文件和演出已接管的画面', async () => {
  const t = setup();
  await t.start();
  const update = { kind: 'position', sessionId: t.sessionId, positionMs: 3100 };
  await expect(t.picture.control({ ...update, snapshot: { ...t.snapshot, projectId: '另一个工程', revision: 1 } })).rejects.toThrow('节目不一致');
  await expect(t.picture.control({ ...update, snapshot: { ...t.snapshot, revision: 1, assets: [
    { id: 'audio', kind: 'audio', name: '音效', relativePath: 'assets/sound.wav', sha256: 'a'.repeat(64), byteLength: 128, durationMs: 1000 }
  ] } })).rejects.toThrow('素材声音');
  t.authorize.mockRejectedValueOnce(new Error('未批准的素材路径'));
  await expect(t.position(2)).rejects.toThrow('未批准');
  t.checkShow.mockImplementationOnce(() => { throw new Error('正在演出'); });
  await expect(t.position(3)).rejects.toThrow('正在演出');
  expect(t.host.retarget).not.toHaveBeenCalled();
});
