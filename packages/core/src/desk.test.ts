import { describe, expect, it } from 'vitest';
import { programStart } from './program-start';
import { liveRevisionEffect } from './live-revision-effect';
import { ma2PendingChanges } from './ma2-pending-changes';
import { padSongCommand, padSongRender, songPaddingLimits } from './song-padding';
import { acceptMusicStructure } from './music-structure';
import { rundownItemSchema, createEmptyLinkProject, lightingDeskSchema, parseLinkProject, serializeLinkProject, type DeskTrack } from '@tb/schema';
import { demoDesk, emptyDesk, deskDefault, deskEditCommand, deskIdle, deskPoint, deskToggle, patchDesk, renderDesk } from './desk';
import { deskEffects, deskValues } from './desk-effects';
import { deskArrange, deskMusic, editDeskCue } from './desk-score';
import { applyProjectItemsChange, projectItemsChange } from './project-version-change';

describe('独立软件控台', () => {
  const rig = demoDesk();
  it('空舞台只保留灯型，不预置灯具、场景和地址', () => {
    const blank = lightingDeskSchema.parse(emptyDesk());
    expect(blank.profiles).toEqual(rig.profiles);
    expect(blank.fixtures).toEqual([]);
    expect(blank.scenes).toEqual([]);
    expect(renderDesk(blank, deskIdle, 0).universes.size).toBe(0);
    expect(rig.fixtures).toHaveLength(22);
    expect(rig.scenes).toHaveLength(13);
  });
  const track: DeskTrack = {
    bpm: 120,
    delay: 200,
    cues: [
      { at: 100, slot: 0, auto: true, fade: 200 },
      { at: 1000, slot: 1, auto: false, fade: 0 }
    ]
  };
  it('启用才升级，灯位和歌曲随增量和工程往返，旧版本拒绝覆盖', () => {
    const initial = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'one', title: '歌曲' }] });
    const command = deskEditCommand(rig, { id: 'one', track });
    const updated = command.execute(initial);
    expect(updated.schemaVersion).toBe(23);
    expect(parseLinkProject(JSON.parse(serializeLinkProject(updated)))).toEqual(updated);
    expect(applyProjectItemsChange(initial, projectItemsChange(initial, updated)!)).toEqual(updated);
    expect(() => parseLinkProject({ ...updated, schemaVersion: 19 })).toThrow();
    expect(command.undo(initial)).toBe(initial);
    expect(() => deskEditCommand({ ...rig, scenes: [] }).execute(updated)).toThrow('引用');
  });
  it('同一首歌加入控台不会改变 MTC 起点、OBS 准备、MIDI、音量或触发 MA2 写入', () => {
    const song = { id: 'song', title: '开场',
      referenceAudio: { assetId: 'a', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 10000 },
      playback: { volume: 72, endAction: 'next', startMs: 0, endMs: 0, mtcOffsetMs: 480000, shortcut: '' } };
    const before = parseLinkProject({ ...createEmptyLinkProject('演出'), playbackSource: 'internal', rundown: [song] });
    const after = deskEditCommand(rig, { id: 'song', track }).execute(before);
    const options = { revision: 1, positionMs: 500, sampleRate: 48000 as const, mtcPortName: null, check: true };
    const start = programStart(after, 'song', options);
    expect(start).toMatchObject({ allowMtc: true, snapshot: { offsetMs: 480000, positionMs: 500 } });
    expect(start).toEqual(programStart(before, 'song', options));
    expect(ma2PendingChanges(after)).toEqual(ma2PendingChanges(before));
    expect(liveRevisionEffect(before, after, { started: before, itemId: 'song' })).toEqual({
      volume: null, endAction: false, lighting: null, audio: false, removedHeld: false, actions: false, picture: false
    });
  });
  it('前空白带着场景点和乐句平移，裁剪同时保住延迟与渐变，撤销恢复原曲', () => {
    const audio = { assetId: 'a', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 4000 };
    const deskTrack: DeskTrack = {
      ...track, analysis: [{ start: 100, end: 4000, energy: 1, attack: 0, bass: 0, mood: '开场' }]
    };
    const before = parseLinkProject({
      ...createEmptyLinkProject('演出'), playbackSource: 'internal', schemaVersion: 20, desk: rig, timebase: { frameRate: '25', mode: 'per-item-reset' },
      rundown: [{ id: 'song', title: '歌曲', referenceAudio: audio, deskTrack }]
    });
    const padding = padSongRender(audio, 1000, 1000, '25');
    const mix = { ...audio, assetId: 'b', sha256: 'b'.repeat(64), relativePath: 'b.wav', durationMs: 6000 };
    const command = padSongCommand('song', {
      baseAudioSha256: audio.sha256, leadDeltaMs: 1000, tailMs: 1000,
      rendered: { ...mix, timeline: { source: mix, segments: [{ id: 's', startMs: 0, sourceOffsetMs: 0, durationMs: 6000 }], ...padding } }
    });
    const item = command.execute(before).rundown[0]!;
    const shifted = item.deskTrack!;
    expect(shifted.cues.map(cue => cue.at)).toEqual([1100, 2000]);
    expect(shifted.analysis?.[0]).toMatchObject({ start: 1100, end: 5000 });
    expect(deskPoint(shifted, 1299).cue).toBeUndefined();
    expect(deskPoint(shifted, 1300).cue?.slot).toBe(0);
    const edited = { ...item, deskTrack: { ...shifted, cues: [
      { at: 400, slot: 0, fade: 0, auto: false }, { at: 5200, slot: 1, fade: 200, auto: false }
    ] } };
    expect(songPaddingLimits(edited, '25')).toMatchObject({
      lead: { stop: 'point', maxRemoveMs: 400 }, tail: { stop: 'point', maxRemoveMs: 400 }
    });
    expect(command.undo(before)).toBe(before);
  });
  it('连续配接跳过放不下的域尾，拒绝重叠、越界和不存在的灯号', () => {
    const p = patchDesk(rig, '面光 4', '前排', 2, 509, 2);
    expect(p.fixtures.slice(-2).map((f) => [f.universe, f.address])).toEqual([
      [2, 509],
      [3, 1]
    ]);
    expect(() => patchDesk(rig, '面光 4', '前排', 1, 2, 1)).toThrow('重叠');
    expect(() => patchDesk(rig, '面光 4', '前排', 32, 509, 2)).toThrow();
    expect(lightingDeskSchema.safeParse({ ...rig, fixtures: [] }).success).toBe(false);
  });
  it('257 个不同配置可计算，按 7 类 31 种动作划分', () => {
    expect(deskEffects.length).toBe(257);
    expect(new Set(deskEffects.map((f) => f.name)).size).toBe(257);
    expect(new Set(deskEffects.map((f) => f.group)).size).toBe(7);
    expect(new Set(deskEffects.map((f) => f.form)).size).toBe(31);
    for (const effect of deskEffects)
      for (const index of [0, 1, 2, 3]) {
        const values = deskValues({ ...deskDefault, effect: effect.id }, 2.7, index, 4);
        expect(Object.values(values).every((v) => v >= 0 && v <= 1)).toBe(true);
      }
  });
  it('切换、叠加、释放和黑场都尊重开泡与光闸锁定', () => {
    const custom = structuredClone(rig);
    custom.profiles[3]!.channels[11] = { attribute: 'lamp', name: '开泡', home: 86, invert: true };
    const live = deskToggle(deskToggle(deskIdle, 0), 24);
    const frame = renderDesk(custom, live, 630);
    expect(frame.slot).toBe(0);
    expect(frame.lamps[0]!.values).not.toEqual(frame.lamps[1]!.values);
    const dark = renderDesk(custom, { ...live, blackout: true }, 630).universes.get(1)!;
    expect([dark[0], dark[11], dark[12]]).toEqual([0, 86, 255]);
    expect(deskToggle(deskToggle(live, 24), 0)).toMatchObject({ base: null, overlays: [] });
  });
  it('调光和颜色按 16 位拆成粗调与微调，黑场同时清零亮度的两个字节', () => {
    const custom = structuredClone(rig);
    const p = custom.profiles[3]!;
    p.channels[4]!.attribute = 'dimmerFine';
    p.channels[5]!.attribute = 'redFine';
    const live = deskToggle(deskIdle, 0);
    const look = custom.scenes[0]!.layers[0]!;
    look.brightness = 0.45;
    look.color = '#814020';
    const data = renderDesk(custom, live, 0).universes.get(1)!;
    expect([data[0], data[4], data[1], data[5]]).toEqual([115, 51, 129, 129]);
    const dark = renderDesk(custom, { ...live, blackout: true }, 0).universes.get(1)!;
    expect([dark[0], dark[4]]).toEqual([0, 0]);
  });
  it('从节目时间计算延迟和渐变，重定位不重放历史', () => {
    expect(deskPoint(track, 299).cue).toBeUndefined();
    expect(renderDesk(rig, deskIdle, 400, track).lamps[0]!.values.brightness).toBeCloseTo(0.425);
    expect(renderDesk(rig, deskIdle, 1200, track).slot).toBe(1);
    expect(renderDesk(rig, deskIdle, 300, track).slot).toBe(0);
  });
  it('声能与留白生成亮暗变化，分析缓存随手改的拍点失效', () => {
    const audio = { assetId: 'a', relativePath: 'song.wav', sha256: 'e'.repeat(64), durationMs: 12000 };
    const music = acceptMusicStructure({}, audio, {
      sourceSha256: audio.sha256, durationMs: 12000, bpm: 120, items: [
        ...Array.from({ length: 24 }, (_, i) => ({ id: 'b' + i, kind: 'beat' as const, name: '拍点', startMs: i * 500, endMs: null })),
        ...Array.from({ length: 6 }, (_, i) => ({ id: 'd' + i, kind: 'downbeat' as const, name: '强拍', startMs: i * 2000, endMs: null }))
      ]
    }, 'task');
    const item = rundownItemSchema.parse({ id: 'a', title: '音乐', referenceAudio: audio, music });
    const samples = new Int16Array(1200).fill(16000);
    samples.fill(0, 400, 800);
    const wave = { sampleRate: 1000, sampleCount: 12000, levels: [{ samplesPerBucket: 20, wave: samples, rhythm: null }], spectrum: null };
    const result = deskMusic(item, { ...track, cues: [] }, wave);
    const cues = deskArrange(rig, result, 0, 12000).cues;
    expect(cues.find(c => c.at === 4000)?.slot).toBe(8);
    expect(cues.find(c => c.at === 8000)?.slot).not.toBe(8);
    expect(deskMusic(item, result, wave).analysis).toBe(result.analysis);
    const changed = structuredClone(item);
    const moved = changed.music?.structure.beats[1];
    if (!moved) throw new Error('缺少用于修改的拍点');
    moved.atMs += 10;
    expect(deskMusic(changed, result, wave).source).not.toBe(result.source);
  });
  it('一键编排按最后覆盖到每盏灯的层判断收光，亮段也不会选到已被盖暗的场景', () => {
    const ids = rig.fixtures.map(f => f.id);
    const allDark = { ...deskDefault, fixtures: ids, brightness: 0 };
    const solo = { ...deskDefault, fixtures: [ids[0]!], brightness: 0.9 };
    const layered = lightingDeskSchema.parse({ ...rig, scenes: [
      { slot: 0, name: '先收再亮一盏', layers: [allDark, solo] },
      { slot: 1, name: '先亮再全收', layers: [solo, allDark] }
    ] });
    const analysis = [0.9, 0, 0.9].map((energy, i) => ({
      start: i * 2000, end: (i + 1) * 2000, energy, attack: 0, bass: 0, mood: '乐句'
    }));
    const result = deskArrange(layered, { ...track, cues: [], analysis }, 0, 6000);
    const levels = (ms: number) => renderDesk(layered, deskIdle, ms, result).lamps.map(l => l.values.brightness);
    expect(levels(3000).every(value => value === 0)).toBe(true);
    expect(levels(1000)[0]).toBeCloseTo(0.9);
    expect(levels(5000)[0]).toBeCloseTo(0.9);
    expect(result.cues.map(c => c.slot)).toEqual([0, 1, 0]);
  });
  it('框选只重新生成区间内的自动点，手动调整后一直保留，模型不能指定任意场景', () => {
    const analyzed = {
      ...track,
      analysis: [100, 800, 1000].map((start) => ({ start, end: start + 100, energy: 0.7, attack: 0.4, bass: 0.5, mood: '乐句' }))
    };
    const once = deskArrange(rig, analyzed, 500, 1200);
    expect(once.cues.map((c) => c.at)).toEqual([100, 800, 1000]);
    expect(deskArrange(rig, once, 500, 1200)).toEqual(once);
    expect(once.cues.at(-1)).toEqual(track.cues.at(-1));
    expect(editDeskCue(once, 800, { ...once.cues[1]!, at: 810 }).cues[1]?.auto).toBe(false);
    expect(() => deskArrange(rig, analyzed, 0, 1500, [{ index: 0, slot: 23 }])).toThrow();
  });
});
