import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { orderedTracks, outputLayers, togglePictureTrackCommand, trackLayoutCommand } from './editor-track-layout';
import { createItemContentCommand, duplicateRundownItemCommand, removeVisualLayerCommand, setReferenceAudioCommand, updateVisualLayerCommand } from './link-command';

const at = (seconds: number) => ({ hours: 0, minutes: 0, seconds, frames: 0 });
const project = () => parseLinkProject({
  ...createEmptyLinkProject('节目单'), schemaVersion: 20, obsOutputMode: 'scenes',
  mediaAssets: [{ id: 'a', name: '舞台', kind: 'image', folderId: null, relativePath: 'assets/a.png',
    byteLength: 100, width: 1080, height: 1920, sha256: 'd'.repeat(64) }],
  rundown: [{ id: 's', title: '节目', visualLayers: [{ id: 'v', name: '画面' }, { id: 'c', name: '机位' }],
    referenceAudio: { assetId: 'm', relativePath: 'assets/m.wav', sha256: 'c'.repeat(64), durationMs: 10000 },
    referenceMediaClips: [{ id: 'p', assetId: 'a', startTimecode: at(0), durationMs: 10000, label: '舞台', layerId: 'v',
      effects: [{ id: 'f', kind: 'haze', offsetMs: 0, durationMs: 1000, disabled: true }] }],
    cues: [{ id: 'c1', name: '近景', timecode: at(5), layerId: 'c', durationMs: 5000,
      actions: [{ kind: 'obs.setProgramScene', id: 'a1', label: '切入', sceneName: '近景', transition: { name: '滑动', durationMs: 500 } }] }]
  }]
});
const effect = JSON.stringify(['p', 'f']), transition = JSON.stringify(['c1', 'a1']);
const layout = {
  order: ['a:track-m', 'lighting', 'v:v', 'v:c', 'effect:f', 'transition:t'], locked: [] as string[],
  groups: [{ id: 'effect:f', blocks: [effect] }, { id: 'transition:t', blocks: [transition] }]
};

describe('编辑器轨道', () => {
  it('跨类型移动只换行，画面轨换序时同步叠放顺序，保存后可读回', () => {
    const before = project();
    const first = trackLayoutCommand('s', layout, { id: 'lighting', target: 5 }).execute(before);
    expect(first.rundown[0]!.visualLayers).toBe(before.rundown[0]!.visualLayers);
    expect(first.rundown[0]!.referenceMediaClips).toBe(before.rundown[0]!.referenceMediaClips);
    expect(first.rundown[0]!.cues).toBe(before.rundown[0]!.cues);
    const moved = trackLayoutCommand('s', first.rundown[0]!.editorTracks!, { id: 'v:c', target: 0 }).execute(first);
    const saved = parseLinkProject(JSON.parse(JSON.stringify(moved)));
    expect(saved.schemaVersion).toBe(20);
    expect(saved.rundown[0]!.visualLayers.map(layer => layer.id)).toEqual(['c', 'v']);
    expect(saved.rundown[0]!.editorTracks?.order).toEqual(['v:c', 'a:track-m', 'v:v', 'effect:f', 'transition:t', 'lighting']);
    expect(saved.rundown[0]!.cues).toEqual(before.rundown[0]!.cues);
    expect(saved.rundown[0]!.referenceAudio).toEqual(before.rundown[0]!.referenceAudio);
    expect(before.rundown[0]!.editorTracks).toBeUndefined();
  });

  it('复制节目后沿用排序，新编号下的特效和转场仍受锁定保护', () => {
    const original = trackLayoutCommand('s', { ...layout, locked: ['effect:f','transition:t'] }).execute(project());
    const copy = duplicateRundownItemCommand('s').execute(original);
    const song = copy.rundown[1]!;
    expect(song.editorTracks!.order.slice(2, 4)).toEqual(song.visualLayers.map(layer => 'v:' + layer.id));
    for (const layer of song.visualLayers) expect(() => removeVisualLayerCommand(song.id, layer.id).execute(copy)).toThrow('解锁');
  });

  it('保留插入的新画面轨位置，删除已不存在的行', () => {
    expect(orderedTracks(['a:1','v:x','v:a','v:b','v:c','v:d','lighting'], ['v:a','lighting','gone','v:c','a:1']))
      .toEqual(['v:x','v:a','lighting','v:b','v:c','a:1','v:d']);
  });

  it('锁住音轨、特效和转场后，不能通过删除父轨、移动素材或替换音乐绕过锁', () => {
    const state = { ...layout, locked: ['effect:f', 'transition:t', 'a:track-m'] };
    const locked = trackLayoutCommand('s', state).execute(project());
    for (const command of [
      trackLayoutCommand('s', state, { id: 'a:track-m', target: 2 }),
      removeVisualLayerCommand('s', 'v'), removeVisualLayerCommand('s', 'c'),
      createItemContentCommand('移动', 's', item => { item.referenceMediaClips[0]!.startTimecode = at(1); }),
      togglePictureTrackCommand('s', [transition], true), setReferenceAudioCommand('s', null)
    ]) expect(() => command.execute(locked)).toThrow('解锁');
    const unlocked = trackLayoutCommand('s', layout).execute(locked);
    expect(removeVisualLayerCommand('s', 'c').execute(unlocked).rundown[0]!.cues).toHaveLength(0);
    expect(setReferenceAudioCommand('s', null).execute(unlocked).rundown[0]!.referenceAudio).toBeUndefined();
  });

  it('锁定的画面轨不能从属性栏修改内容，独奏不覆盖其余轨道原来的显隐值', () => {
    const before = project(), layer = before.rundown[0]!.visualLayers[0]!;
    const locked = updateVisualLayerCommand('s', { ...layer, locked: true, solo: true }).execute(before);
    const layers = locked.rundown[0]!.visualLayers;
    expect(outputLayers(layers).map(row => row.visible)).toEqual([true, false]);
    expect(layers[1]!.visible).toBe(true);
    expect(() => createItemContentCommand('清空', 's', item => { item.referenceMediaClips = []; }).execute(locked)).toThrow('解锁');
    expect(updateVisualLayerCommand('s', layer).execute(locked).rundown[0]!.visualLayers[0]!.locked).toBe(false);
  });

  it('隐藏再显示整行会保留单个特效的停用状态和转场时长', () => {
    const hidden = togglePictureTrackCommand('s', [effect, transition], true).execute(project());
    const shown = togglePictureTrackCommand('s', [effect, transition], false).execute(hidden);
    expect(hidden.rundown[0]!.referenceMediaClips[0]!.effects![0]!.trackHidden).toBe(true);
    expect(shown.rundown[0]!.referenceMediaClips[0]!.effects![0]).toMatchObject({ disabled: true, trackHidden: false });
    expect(shown.rundown[0]!.cues[0]!.actions[0]).toMatchObject({ transition: { durationMs: 500, disabled: false } });
  });
});
