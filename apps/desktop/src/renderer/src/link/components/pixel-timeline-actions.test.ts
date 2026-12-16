import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, serializeLinkProject, type PixelCue } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary } from '../stores/pixel-material-library';
import { pixelPresetCatalog } from '../view-models/pixel-materials';
import { useRuntimeStore } from '../stores/runtime-store';
import { importMadrixPatch, madrixPatchDefaults } from '../view-models/madrix-patch';
import { pixelTimelineActions } from './pixel-timeline-actions';

vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: {}, linkFileViewModel: {} }));

const cue: PixelCue = {
  id: 'clip', name: '已修剪的灯效', startMs: 1500, durationMs: 700,
  sourceOffsetMs: 200, sourceDurationMs: 1200, fadeOutMs: 100,
  effect: 'rings', periodMs: 800, color: '#daa864', secondColor: '#16273b'
};
const replacement = { name: '备选灯效', effect: 'solid' as const, periodMs: 1000, durationMs: 300, color: '#ffffff', secondColor: '#000000' };
function open() {
  useDocumentStore.getState().setProject(parseLinkProject({ ...createEmptyLinkProject('灯箱'), schemaVersion: 5,
    rundown: [{ id: 'song', title: '歌', pixelTrack: { width: 32, height: 8, cues: [cue] } }] }), null);
}
const item = () => useDocumentStore.getState().project!.rundown[0]!;
const clip = () => item().pixelTrack!.cues[0]!;

beforeEach(open);
afterEach(() => {
  vi.restoreAllMocks();
  useRuntimeStore.getState().reset();
});

it('按导入的舞台给新歌编整首，工程重开保留四段与灯组，撤销只移除示例', () => {
  const initial = parseLinkProject({ ...createEmptyLinkProject('现场'), rundown: [{ id: 'song', title: '歌',
    referenceAudio: { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 8000 } }] });
  useDocumentStore.getState().setProject(initial, null);
  const actions = () => pixelTimelineActions(item(), false, vi.fn(), vi.fn());
  const stage = importMadrixPatch([
    'Identifier,Type,Mode,Channel Count,Universe,Channel,Position X,Position Y,Position Z',
    '5,DMX,1 pixel,3,1,1,0,0,0'
  ].join('\n'), madrixPatchDefaults);
  actions().saveStage(stage, undefined);
  actions().addExample();
  const project = useDocumentStore.getState().project!;
  const saved = parseLinkProject(JSON.parse(serializeLinkProject(project)));
  expect(saved.pixelStage).toEqual(stage);
  const track = saved.rundown[0]!.pixelTrack!;
  expect(track.useStage).toBe(true);
  expect(track.cues.map(cue => [cue.startMs, cue.durationMs])).toEqual([[0, 1000], [1000, 3000], [4000, 3000], [7000, 1000]]);
  expect(track.cues[2]?.layers?.[0]?.periodMs).toBe(500);
  expect(() => actions().addExample()).toThrow('空灯箱轨');
  useDocumentStore.getState().undo();
  expect(item().pixelTrack!.cues).toHaveLength(0);
  expect(useDocumentStore.getState().project!.pixelStage).toEqual(stage);
});

it.each([
  { kind: '出厂预设', key: 'preset:16', stored: false },
  { kind: '自定义预设', key: 'preset:4', stored: true },
  { kind: '收藏', key: 'favorite-id', stored: true },
  { kind: '导入素材', key: 'media:import-id', stored: true }
])('拖$kind卡片使用卡上保存的版本，拖中央预览才使用未保存的修改', async ({ key, stored }) => {
  const saved = stored ? replacement : pixelPresetCatalog.get(key)!;
  const edited = { ...saved, name: '未保存的调色', color: '#ff0099' };
  vi.spyOn(pixelMaterialLibrary, 'list').mockResolvedValue(stored ? [{ id: key, name: saved.name }] : []);
  const read = vi.spyOn(pixelMaterialLibrary, 'load').mockResolvedValue(saved);
  const notify = vi.fn();
  const actions = () => pixelTimelineActions(item(), false, vi.fn(), notify);

  usePixelMaterialDraft.getState().choose(edited, key);
  await actions().onPixelDrop(key, 4000, () => true);
  expect(item().pixelTrack!.cues[1]).toMatchObject({ ...saved, startMs: 4000 });
  expect(read).toHaveBeenCalledTimes(stored ? 1 : 0);
  if (stored) expect(read).toHaveBeenCalledWith(key);

  usePixelMaterialDraft.getState().choose(edited, key);
  await actions().onPixelDrop('draft', 12000, () => true);
  expect(item().pixelTrack!.cues[2]).toMatchObject({ ...edited, startMs: 12000 });
  expect(read).toHaveBeenCalledTimes(stored ? 1 : 0);
  expect(notify).not.toHaveBeenCalled();
});

it('浏览新素材时移动片段只改变起点，保留灯效、相位与正在浏览的素材', () => {
  const notify = vi.fn();
  const actions = () => pixelTimelineActions(item(), false, vi.fn(), notify);
  usePixelMaterialDraft.getState().choose(replacement, 'draft');
  actions().onPixelEdit(clip(), { kind: 'move', startMs: 3000, durationMs: cue.durationMs });
  expect(clip()).toEqual({ ...cue, startMs: 3000 });
  expect(usePixelMaterialDraft.getState().draft).toBe(replacement);
  actions().placePixelMaterial(replacement, clip().startMs, clip());
  expect(clip()).toEqual({ ...replacement, id: cue.id, startMs: 3000 });
  useDocumentStore.getState().undo();
  expect(clip()).toEqual({ ...cue, startMs: 3000 });
  expect(notify).not.toHaveBeenCalled();
});

it('停播点击片段才定位，读取播放头和时间线编辑只改变选段', () => {
  const select = vi.fn(), seek = vi.fn();
  const actions = pixelTimelineActions(item(), false, select, vi.fn());
  actions.onPixelSelect(0, seek);
  expect(seek).toHaveBeenCalledTimes(1);
  actions.onPixelSelect(0);
  actions.onPastePixel(clip(), 3000);
  expect(select).toHaveBeenCalledTimes(3);
  expect(seek).toHaveBeenCalledTimes(1);
});

it('时间线和属性都在实际写入时核对播放状态、轨道和工程', () => {
  const notify = vi.fn();
  const actions = pixelTimelineActions(item(), false, vi.fn(), notify);
  const locked = pixelTimelineActions(item(), true, vi.fn(), notify);
  expect(() => locked.placePixelMaterial(replacement, 0)).toThrow('停止播放');
  useRuntimeStore.setState({ state: 'running' });
  expect(() => actions.applyPixelPatch(16, 4, {})).toThrow('停止播放');
  actions.onPixelEdit(clip(), { kind: 'remove' });
  expect(notify).toHaveBeenCalledWith(expect.stringContaining('停止播放'), 'error');
  useRuntimeStore.getState().reset();
  actions.applyPixelPatch(16, 4, {});
  expect(() => actions.placePixelMaterial(replacement, 0)).toThrow('轨道已变化');
  expect(item().pixelTrack).toMatchObject({ width: 16, height: 4, cues: [cue] });
  open();
  expect(() => actions.applyPixelPatch(8, 2, {})).toThrow('工程已切换');
  expect(item().pixelTrack).toMatchObject({ width: 32, height: 8, cues: [cue] });
});

it('拖入还没录入触发的图层会指出处理入口，已经录入的触发保留原时刻', async () => {
  const notify = vi.fn();
  const paint = { color: replacement.color, secondColor: replacement.secondColor, periodMs: replacement.periodMs, effect: 'triggerFlash' as const, blend: 'normal' as const, opacity: 1 };
  const drop = async (hits: { atMs: number; pad: number }[], at: number) => {
    const material = { ...replacement, layers: [{ ...paint, triggers: { lengthMs: 500, hits } }] };
    usePixelMaterialDraft.getState().choose(material, 'draft');
    await pixelTimelineActions(item(), false, vi.fn(), notify).onPixelDrop('draft', at, () => true);
    expect(item().pixelTrack?.cues.find(c => c.startMs === at)?.layers?.[0]?.triggers?.hits).toEqual(hits);
  };
  await drop([], 3000);
  expect(notify).toHaveBeenCalledWith(expect.stringContaining('片段开头触发'), 'info');
  notify.mockClear();
  await drop([{ atMs: 180, pad: 2 }], 4000);
  expect(notify).not.toHaveBeenCalled();
});

it('从文件夹拖入多个灯箱素材按时长连续放置，遇到坏文件整批不写入', async () => {
  const make = (name: string) => new File([JSON.stringify({ version: 1, material: {...replacement,name} })], name+'.tblamp');
  const notify=vi.fn();
  const drop=(files: File[],at: number)=>pixelTimelineActions(item(), false, vi.fn(), notify).onPixelDrop(files,at,()=>true);
  await drop([make('甲'),make('乙')],4000);
  expect(item().pixelTrack?.cues.slice(1).map(c=>[c.name,c.startMs])).toEqual([['甲',4000],['乙',4300]]);
  const saved=item().pixelTrack;
  await drop([make('丙'),new File(['wrong'],'坏文件.tblamp')],6000);
  expect(notify).toHaveBeenCalledWith(expect.any(String),'error');
  expect(item().pixelTrack).toBe(saved);
});
