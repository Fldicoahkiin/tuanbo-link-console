import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, type PixelCue } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary } from '../stores/pixel-material-library';
import { pixelPresetCatalog } from '../view-models/pixel-materials';
import { useRuntimeStore } from '../stores/runtime-store';
import { pixelTimelineActions } from './pixel-timeline-actions';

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
