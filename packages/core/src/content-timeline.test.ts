import { describe, expect, it } from 'vitest';
import { choreographyEffects, isCardEffect, DEFAULT_REFERENCE_CANVAS_TRANSFORM, frameRatioKinds, frameRatios, type PictureTuning, addedMotionKinds, detailEffectKinds, clipTransitionKinds, gradeEffectKinds, linkActionSchema, linkManagedMediaEventSchema, particleEffectKinds, requiredSchemaVersion, textureEffectKinds, splitEffectKinds, createEmptyLinkProject, parseLinkProject, type LinkCue, type LinkProject, type ReferenceMediaClip, type RundownItem, type VisualLayer } from '@tb/schema';
import {
  editClipPicturesCommand, cutClipsAtCommand, placeClipBundleCommand, contentPlaceTaken, contentTimeRange, contentTrimBounds, impliedSceneEnds, moveContentCommand, normalizeContentTimeline, placeContentCommand,
  removeContentCommand, splitContentCommand, trimContentCommand, withContentTimeline
} from './content-timeline';
import { SceneOutputTimeline } from './scene-output-timeline';
import { TimelineStateIndex } from './timeline-state';
import { obsMaterialPresentation, stagePlacement } from './media-obs-transform';
import { frameNumberToTimecode } from './mtc-timecode';
import { setProjectFrameRateCommand, type LinkCommand } from './link-command';

const at = (frame: number) => frameNumberToTimecode(frame, '30');
const track = (id: string, extra: Partial<VisualLayer> = {}): VisualLayer => ({ id, name: id, visible: true, locked: false, ...extra });
const camera = (id: string, start: number, frames: number | undefined, layerId?: string): LinkCue => ({
  id, name: id, enabled: true, notes: '', timecode: at(start), ...(frames === undefined ? {} : { durationMs: Math.round(frames / 30 * 1000) }),
  ...(layerId ? { layerId } : {}), actions: [{ id: `${id}-scene`, label: id, kind: 'obs.setProgramScene', sceneName: `机位 ${id}` }]
});
const instant = (id: string, start: number, layerId?: string): LinkCue => ({
  id, name: id, enabled: true, notes: '', timecode: at(start), ...(layerId ? { layerId } : {}),
  actions: [{ id: `${id}-midi`, label: id, kind: 'midi.programChange', portProfileId: 'port', channel: 1, program: 1 }]
});
const clip = (id: string, assetId: string, start: number, frames: number, layerId?: string, sourceOffsetMs = 0): ReferenceMediaClip => ({
  id, assetId, label: id, startTimecode: at(start), sourceOffsetMs, durationMs: Math.round(frames / 30 * 1000),
  ...(layerId ? { layerId } : {}), canvasTransform: DEFAULT_REFERENCE_CANVAS_TRANSFORM
});

function project(item: Partial<RundownItem>, frameRate: LinkProject['timebase']['frameRate'] = '30'): LinkProject {
  return parseLinkProject({ ...createEmptyLinkProject('时间线'), timebase: { frameRate, mode: 'per-item-reset' }, obsOutputMode: 'scenes', mediaAssets: [
    { id: 'video', name: '视频', kind: 'video', folderId: null, relativePath: 'assets/video.mp4', sha256: 'a'.repeat(64), byteLength: 1, durationMs: 20_000, width: 1080, height: 1920 },
    { id: 'image', name: '图片', kind: 'image', folderId: null, relativePath: 'assets/image.png', sha256: 'b'.repeat(64), byteLength: 1, width: 1080, height: 1920 },
    { id: 'sound', name: '音效', kind: 'audio', folderId: null, relativePath: 'assets/sound.wav', sha256: 'c'.repeat(64), byteLength: 1, durationMs: 3_000 }
  ], rundown: [{ id: 'song', title: '歌', enabled: true, notes: '', visualLayers: [], referenceMediaClips: [], cues: [], ...item }] });
}
const song = (value: LinkProject): RundownItem => value.rundown[0]!;

it.each(choreographyEffects)('舞台效果 %s 保存在对应格式，跨切点按歌定位，退出后撤下', effect => {
  const base = project({ visualLayers: [{id:'v',name:'视频', visible:true,locked:false}], referenceMediaClips:[
    clip('first','video',0,30,'v'),clip('second','image',30,60,'v')
  ] });
  const add = editClipPicturesCommand('song',['first'],{effect, atMs:500,durationMs:2000});
  const changed = parseLinkProject(JSON.parse(JSON.stringify(add.execute(base))));
  const version = isCardEffect(effect) ? 26 : 25;
  expect(changed.schemaVersion).toBe(version);
  expect(() => parseLinkProject({...changed,schemaVersion:version-1})).toThrow('必须使用 schema ' + version);
  const output = new SceneOutputTimeline(changed,'song');
  const read = (at:number) => output.at(at).media[0]?.transform?.choreography;
  expect(read(14)).toBeUndefined();
  expect(read(30)?.length).toBeGreaterThan(0);
  expect(read(75)).toBeUndefined();
  const middle = read(45);
  expect(middle?.length).toBeGreaterThan(0);
  expect(middle?.length).toBeLessThanOrEqual(4);
  if (middle?.length===1 && !['queenEntrance','drumDrop','fairyDance','machineWake'].includes(effect))
    expect(middle[0]).toMatchObject({phase:5000,elapsed:1000});
  expect(read(17)).toBeDefined();
  expect(read(45)).toEqual(middle);
  expect(base.rundown[0]?.referenceMediaClips[0]?.effects).toBeUndefined();
});

it('特效按播放头选中切分后的片段，移动到另一段末尾也不退回片头', () => {
  const base = project({ visualLayers: [track('main')], referenceMediaClips: [
    clip('a', 'video', 0, 176, 'main'), clip('b', 'image', 176, 420, 'main'), clip('c', 'video', 596, 120, 'main')
  ] });
  const timeline = new TimelineStateIndex(base, song(base));
  expect(timeline.effectTarget(5367, 'c')?.clip.id).toBe('a');
  expect(timeline.effectTarget(19867, 'a')?.clip.id).toBe('c');
  expect(timeline.effectTarget(25000, 'c')).toBeUndefined();
  const placed = editClipPicturesCommand('song', ['c'], { effect: 'glitch', atMs: 19867 }).execute(base);
  const id = song(placed).referenceMediaClips[2]!.effects![0]!.id;
  const move = editClipPicturesCommand('song', ['a'], { effect: 'glitch', atMs: 5367, moveFrom: { clipId: 'c', effectId: id } });
  const moved = parseLinkProject(move.execute(placed));
  expect(song(moved).referenceMediaClips[2]!.effects).toBeUndefined();
  expect(song(moved).referenceMediaClips[0]!.effects).toMatchObject([{ kind: 'glitch', offsetMs: 5367, durationMs: 500 }]);
  const output = new SceneOutputTimeline(moved, 'song');
  expect(output.motionAt(160)).toBe(false);
  expect(output.motionAt(161, 'a')).toBe(true);
  expect(output.motionAt(176, 'b')).toBe(true);
  expect(output.motionAt(250, 'b')).toBe(true);
  expect(output.motionAt(251)).toBe(false);
  expect(song(moved).referenceMediaClips[1]!.effects).toMatchObject([
    { kind: 'glitch', offsetMs: 0, durationMs: 2500, motionSource: { offsetMs: 500, durationMs: 3000 } }
  ]);
  expect(move.undo(placed)).toEqual(placed);
  expect(() => move.execute(moved)).toThrow(/重新/);
  expect(() => editClipPicturesCommand('song', ['c'], { effect: 'shake', atMs: 5367 }).execute(base)).toThrow(/片段/);
});

it('同轨连续三个片段共用特效进度，换位置后遇到空白保留原长和原位', () => {
  const clips = [clip('left', 'video', 0, 30, 'v'), clip('middle', 'video', 30, 30, 'v'), clip('right', 'image', 60, 90, 'v')];
  const base = project({ visualLayers: [track('v')], referenceMediaClips: [...clips].reverse() });
  const add = editClipPicturesCommand('song', ['left'], { effect: 'impact', atMs: 500 });
  const value = parseLinkProject(add.execute(base));
  const whole = project({ visualLayers: [track('v')], referenceMediaClips: [clip('all', 'video', 0, 150, 'v')] });
  const single = new SceneOutputTimeline(editClipPicturesCommand('song', ['all'], { effect: 'impact', atMs: 500 }).execute(whole), 'song');
  const timeline = new SceneOutputTimeline(value, 'song');
  for (const frame of [15, 29, 30, 31, 59, 60, 61, 104, 105]) {
    const look = timeline.at(frame).media[0]?.transform;
    const expected = single.at(frame).media[0]?.transform;
    if (expected) expect(look?.scale).toBeCloseTo(expected.scale, 12);
    else expect(look).toBeUndefined();
  }
  const move = (atMs: number) => editClipPicturesCommand('song', ['middle'], { effect: 'impact', atMs,
    moveFrom: { clipId: 'left', effectId: add.effectId } });
  const moved = parseLinkProject(move(1500).execute(value));
  expect(song(moved).referenceMediaClips.map(entry => entry.effects?.[0]?.durationMs)).toEqual([2500, 500, undefined]);
  const ref = { clipId: 'middle', effectId: song(moved).referenceMediaClips[1]!.effects![0]!.id };
  const rejected = editClipPicturesCommand('song', ['right'], { effect: 'impact', atMs: 3500, moveFrom: ref });
  expect(() => rejected.execute(moved)).toThrow(/不够长/);
  expect(song(moved).referenceMediaClips.map(entry => entry.effects?.[0]?.durationMs)).toEqual([2500, 500, undefined]);
});

it('重叠时优先编辑选中的画面，拖放只认目标轨；跨片段保留停用和分组，锁定时整步拒绝', () => {
  const base = project({ visualLayers: [track('front'), track('back')], referenceMediaClips: [
    clip('low', 'video', 0, 180, 'back'), clip('high', 'image', 0, 180, 'front'), clip('music', 'sound', 180, 60)
  ] });
  const timeline = new TimelineStateIndex(base, song(base));
  expect(timeline.effectTarget(1000)?.clip.id).toBe('high');
  expect(timeline.effectTarget(1000, 'low')?.clip.id).toBe('low');
  expect(timeline.effectTarget(1000, 'high', 'back')?.clip.id).toBe('low');
  expect(timeline.effectTarget(6200, 'music')).toBeUndefined();
  const placed = editClipPicturesCommand('song', ['high', 'low'], { effect: 'shake', atMs: 1000 }).execute(base);
  const original = song(placed).referenceMediaClips[0]!.effects![0]!;
  original.disabled = true;
  const layout = { order: ['effect:row'], locked: [] as string[],
    groups: [{ id: 'effect:row', blocks: [JSON.stringify(['low', original.id])] }] };
  song(placed).editorTracks = layout;
  const move = editClipPicturesCommand('song', ['high'], { effect: 'shake', atMs: 2500,
    moveFrom: { clipId: 'low', effectId: original.id } });
  const next = song(parseLinkProject(move.execute(placed)));
  expect(next.referenceMediaClips[1]!.effects).toMatchObject([{ id: original.id }, { id: move.effectId, disabled: true, offsetMs: 2500 }]);
  expect(next.editorTracks?.groups[0]?.blocks).toEqual([JSON.stringify(['high', move.effectId])]);
  layout.locked.push('effect:row');
  expect(() => move.execute(placed)).toThrow(/解锁/);
  layout.locked.length = 0;
  song(placed).visualLayers[0]!.locked = true;
  expect(() => move.execute(placed)).toThrow(/锁定/);
  expect(song(placed).referenceMediaClips[0]!.effects).toEqual([original]);
});

it('片段数超过函数参数上限时仍能计算整首节目范围', () => {
  const item = song(project({}));
  const point = instant('point', 30);
  const cues = Array<LinkCue>(150_000).fill(point);
  cues.push(camera('end', 60, 30));
  expect(contentTimeRange({ ...item, cues }, '30')).toEqual({ startMs: 1000, endMs: 3000 });
});
const tracks = (value: LinkProject): string[] => song(value).visualLayers.map(layer => layer.id);
const layerOf = (value: LinkProject, id: string): string | undefined => [...song(value).cues, ...song(value).referenceMediaClips].find(entry => entry.id === id)?.layerId;

/** What the output shows at every frame where anything starts or ends. */
function pictures(value: LinkProject): string[] {
  const timeline = new SceneOutputTimeline(value, 'song');
  const item = song(value);
  const frames = new Set<number>([0]);
  for (const entry of [...item.cues.map(cue => cue.timecode), ...item.referenceMediaClips.map(entry => entry.startTimecode)]) {
    const frame = entry.hours * 108_000 + entry.minutes * 1_800 + entry.seconds * 30 + entry.frames;
    for (const offset of [-1, 0, 1, 15, 29, 30, 60, 90, 150, 300]) if (frame + offset >= 0) frames.add(frame + offset);
  }
  return [...frames].sort((a, b) => a - b).map(frame => {
    const { camera: shown, clipIds } = timeline.picture(frame);
    return `${frame}:${shown?.id ?? '-'}:${clipIds.join('+')}`;
  });
}

describe('放到时间线上', () => {
  it('轨道这段空着就放上去，被占了就在这条轨道正上方新建一条', () => {
    let value = project({ visualLayers: [track('upper'), track('lower')], cues: [camera('a', 0, 90, 'lower'), camera('top', 0, 30, 'upper')] });
    value = placeContentCommand('song', { cue: camera('b', 90, 30) }, { track: 'lower' }).execute(value);
    expect(layerOf(value, 'b')).toBe('lower');
    value = placeContentCommand('song', { cue: camera('c', 60, 60) }, { track: 'lower' }).execute(value);
    expect(tracks(value)).toEqual(['upper', 'track-c', 'lower']);
    expect(layerOf(value, 'c')).toBe('track-c');
  });

  it('加到最上面：顶层空着就放顶层，否则新建最上层；新轨道区在最下面', () => {
    let value = project({});
    value = placeContentCommand('song', { clip: clip('one', 'video', 0, 60) }, 'top').execute(value);
    expect(tracks(value)).toEqual(['track-one']);
    value = placeContentCommand('song', { clip: clip('two', 'image', 60, 60) }, 'top').execute(value);
    expect(layerOf(value, 'two')).toBe('track-one');
    value = placeContentCommand('song', { clip: clip('three', 'image', 30, 60) }, 'top').execute(value);
    value = placeContentCommand('song', { clip: clip('four', 'image', 0, 10) }, { newTrack: 'bottom' }).execute(value);
    expect(tracks(value)).toEqual(['track-three', 'track-one', 'track-four']);
  });

  it('新机位默认 5 秒；时间点 Cue 不占时间，可以和片段放在同一位置', () => {
    let value = project({ visualLayers: [track('only')], cues: [camera('a', 0, 300, 'only')] });
    value = placeContentCommand('song', { cue: camera('b', 300, undefined) }, { track: 'only' }).execute(value);
    expect(song(value).cues.find(cue => cue.id === 'b')?.durationMs).toBe(5_000);
    value = placeContentCommand('song', { cue: instant('midi', 30) }, { track: 'only' }).execute(value);
    expect(layerOf(value, 'midi')).toBe('only');
  });

  it('锁定的轨道不能放也不能移出', () => {
    const value = project({ visualLayers: [track('locked', { locked: true }), track('free')], cues: [camera('a', 0, 30, 'locked'), camera('b', 0, 30, 'free')] });
    expect(() => placeContentCommand('song', { cue: camera('c', 60, 30) }, { track: 'locked' }).execute(value)).toThrow('已锁定');
    expect(() => moveContentCommand('song', { kind: 'cue', id: 'a' }, 60, { track: 'free' }).execute(value)).toThrow('已锁定');
  });
});

describe('移动、修剪、切割、删除', () => {
  it('拖到别的轨道被占的位置，在那条轨道上方新建；原轨道空了就去掉', () => {
    let value = project({ visualLayers: [track('upper'), track('lower')], cues: [camera('a', 0, 60, 'upper'), camera('b', 0, 90, 'lower')] });
    value = moveContentCommand('song', { kind: 'cue', id: 'a' }, 1_000, { track: 'lower' }).execute(value);
    expect(tracks(value)).toEqual(['track-a', 'lower']);
    expect(song(value).cues.find(cue => cue.id === 'a')?.timecode).toEqual(at(30));
    value = moveContentCommand('song', { kind: 'cue', id: 'a' }, 4_000, { track: 'lower' }).execute(value);
    expect(tracks(value)).toEqual(['lower']);
  });

  it('拖动时就知道松手后会不会新建轨道，和移动的结果一致', () => {
    const value = project({ visualLayers: [track('upper'), track('lower')],
      cues: [camera('a', 0, 60, 'upper'), camera('b', 0, 90, 'lower'), instant('m', 0, 'upper')] });
    expect(contentPlaceTaken(value, 'song', { kind: 'cue', id: 'a' }, 1_000, 'lower')).toBe(true);
    expect(contentPlaceTaken(value, 'song', { kind: 'cue', id: 'a' }, 3_000, 'lower')).toBe(false);
    expect(contentPlaceTaken(value, 'song', { kind: 'cue', id: 'a' }, 500, 'upper')).toBe(false);
    expect(contentPlaceTaken(value, 'song', { kind: 'cue', id: 'm' }, 0, 'lower')).toBe(false);
    for (const startMs of [1_000, 3_000]) {
      const moved = moveContentCommand('song', { kind: 'cue', id: 'a' }, startMs, { track: 'lower' }).execute(value);
      expect(layerOf(moved, 'a') !== 'lower').toBe(contentPlaceTaken(value, 'song', { kind: 'cue', id: 'a' }, startMs, 'lower'));
    }
  });

  it('修剪停在同轨邻居和素材两端', () => {
    const value = project({ visualLayers: [track('only')], referenceMediaClips: [clip('left', 'image', 0, 30, 'only'), clip('film', 'video', 60, 60, 'only', 1_000), clip('right', 'image', 150, 30, 'only')] });
    const ref = { kind: 'clip', id: 'film' } as const;
    expect(contentTrimBounds(value, 'song', ref)).toEqual({ minStartMs: 1_000, maxEndMs: 5_000 });
    const trimmed = trimContentCommand('song', ref, 0, 10_000).execute(value);
    expect(song(trimmed).referenceMediaClips.find(entry => entry.id === 'film')).toMatchObject({ startTimecode: at(30), sourceOffsetMs: 0, durationMs: 4_000 });
    const sourceEnd = project({ visualLayers: [track('only')], referenceMediaClips: [clip('film', 'video', 0, 15, 'only', 19_500)] });
    expect(contentTrimBounds(sourceEnd, 'song', ref).maxEndMs).toBe(500);
    expect(song(trimContentCommand('song', ref, 0, 900).execute(sourceEnd)).referenceMediaClips[0]).toMatchObject({ durationMs: 500, sourceOffsetMs: 19_500 });
    const cameras = project({ visualLayers: [track('only')], cues: [camera('a', 0, 30, 'only'), camera('b', 60, 30, 'only')] });
    expect(song(trimContentCommand('song', { kind: 'cue', id: 'a' }, 0, 9_000).execute(cameras)).cues[0]?.durationMs).toBe(2_000);
  });

  it('切割素材按帧分开且两段合起来正好是原来用的素材', () => {
    let value = project({ visualLayers: [track('only')], referenceMediaClips: [{ ...clip('clip', 'video', 30, 135, 'only', 500), durationMs: 4_500 }] });
    value = splitContentCommand('song', { kind: 'clip', id: 'clip' }, 3_000, 'clip-right').execute(value);
    expect(song(value).referenceMediaClips).toMatchObject([
      { id: 'clip', sourceOffsetMs: 500, durationMs: 2_000 },
      { id: 'clip-right', startTimecode: at(90), sourceOffsetMs: 2_500, durationMs: 2_500, layerId: 'only' }
    ]);
    const frame = splitContentCommand('song', { kind: 'clip', id: 'clip-right' }, 3_034, 'frame-right').execute(value);
    expect(song(frame).referenceMediaClips).toMatchObject([{ id: 'clip', durationMs: 2_000 }, { id: 'clip-right', durationMs: 33 }, { id: 'frame-right', sourceOffsetMs: 2_533, durationMs: 2_467 }]);
    expect(() => splitContentCommand('song', { kind: 'clip', id: 'clip' }, 1_000, 'bad').execute(value)).toThrow('中间');
  });

  it('29.97df 切割后总长不变、不越过源文件', () => {
    const base = setProjectFrameRateCommand('29.97df').execute(project({ visualLayers: [track('only')] }));
    const value = placeContentCommand('song', { clip: { ...clip('clip', 'video', 0, 30), durationMs: 1_001 } }, { track: 'only' }).execute(base);
    const split = splitContentCommand('song', { kind: 'clip', id: 'clip' }, 15 * 1_001 / 30, 'right').execute(value);
    expect(song(split).referenceMediaClips).toMatchObject([{ id: 'clip', sourceOffsetMs: 0, durationMs: 501 }, { id: 'right', sourceOffsetMs: 501, durationMs: 500 }]);
  });

  it('机位也能切割，后半段动作换新 ID', () => {
    const value = splitContentCommand('song', { kind: 'cue', id: 'a' }, 1_000, 'a-right', () => 'new-action')
      .execute(project({ visualLayers: [track('only')], cues: [camera('a', 0, 90, 'only')] }));
    expect(song(value).cues).toMatchObject([
      { id: 'a', durationMs: 1_000, actions: [{ id: 'a-scene' }] },
      { id: 'a-right', timecode: at(30), durationMs: 2_000, layerId: 'only', actions: [{ id: 'new-action', sceneName: '机位 a' }] }
    ]);
  });

  it('删除后空轨道去掉，其他轨道不动', () => {
    const value = removeContentCommand('song', [{ kind: 'cue', id: 'a' }, { kind: 'clip', id: 'still' }])
      .execute(project({ visualLayers: [track('one'), track('two'), track('three')], cues: [camera('a', 0, 30, 'one'), instant('midi', 0, 'three')], referenceMediaClips: [clip('still', 'image', 0, 30, 'two')] }));
    expect(tracks(value)).toEqual(['three']);
  });
});

describe('旧工程打开时补齐规则，播出不变', () => {
  it('没有长度的机位补到它实际播出到的位置：下一个机位或画面开始，没有就到歌曲结束', () => {
    const value = project({
      visualLayers: [track('cut'), track('media'), track('hidden', { visible: false })],
      referenceAudio: { assetId: 'song', relativePath: 'assets/song.wav', sha256: 'd'.repeat(64), durationMs: 20_000 },
      cues: [camera('one', 0, undefined, 'cut'), camera('two', 300, undefined, 'cut'), camera('three', 450, undefined, 'cut')],
      referenceMediaClips: [clip('film', 'video', 150, 60, 'media'), clip('ignored', 'video', 60, 30, 'hidden'), clip('sfx', 'sound', 30, 30, 'media')]
    });
    expect(impliedSceneEnds(value, song(value))).toEqual(new Map([['one', 150], ['two', 450], ['three', 600]]));
    const normalized = normalizeContentTimeline(value);
    expect(song(normalized).cues.map(cue => cue.durationMs)).toEqual([5_000, 5_000, 5_000]);
    expect(pictures(value)).toEqual(expect.arrayContaining(['30:one:sfx', '180:-:film', '210:one:', '360:two:', '750:three:']));
    expect(pictures(normalized)).toEqual(pictures(value));
  });

  it('没分轨道的片段和 Cue：素材先放，压在素材上的机位放到它上面', () => {
    const value = project({ cues: [camera('cut', 30, 60), instant('midi', 0)], referenceMediaClips: [clip('film', 'video', 0, 60), clip('later', 'image', 90, 30)] });
    const normalized = normalizeContentTimeline(value);
    expect(tracks(normalized)).toEqual(['track-cut', 'track-film']);
    expect(['film', 'later', 'cut', 'midi'].map(id => layerOf(normalized, id))).toEqual(['track-film', 'track-film', 'track-cut', 'track-film']);
  });

  it('同一轨道重叠的部分：后开始的抬到它压住的部分上面，画面和原来一样', () => {
    const value = project({
      visualLayers: [track('top'), track('mixed', { locked: true }), track('empty')],
      cues: [camera('a', 0, 100, 'mixed'), camera('c', 120, 80, 'mixed'), camera('d', 130, 20, 'mixed'), camera('cover', 400, 30, 'top')],
      referenceMediaClips: [clip('b', 'video', 50, 100, 'mixed'), clip('sfx', 'sound', 10, 30, 'mixed')]
    });
    const normalized = normalizeContentTimeline(value);
    expect(tracks(normalized)).toEqual(['top', 'track-d', 'track-c', 'track-sfx', 'mixed']);
    expect(['a', 'sfx', 'b', 'c', 'd'].map(id => layerOf(normalized, id))).toEqual(['mixed', 'track-sfx', 'track-sfx', 'track-c', 'track-d']);
    expect(song(normalized).visualLayers.filter(layer => layer.id.startsWith('track-')).every(layer => layer.locked)).toBe(true);
    expect(pictures(value)).toEqual(expect.arrayContaining(['60:a:b', '130:d:', '160:c:', '430:cover:']));
    expect(pictures(normalized)).toEqual(pictures(value));
  });

  it('没什么要改时原样返回，补过的再补一次不变', () => {
    const tidy = project({ visualLayers: [track('one')], cues: [camera('a', 0, 30, 'one')] });
    expect(normalizeContentTimeline(tidy)).toBe(tidy);
    const once = normalizeContentTimeline(project({ visualLayers: [track('one'), track('none')], cues: [camera('a', 0, 60, 'one'), camera('b', 10, 30, 'one')] }));
    expect(tracks(once)).toEqual(['track-b', 'one']);
    expect(normalizeContentTimeline(once)).toBe(once);
  });

  it('每次修改后整理一次；灯光修改不碰内容时间线', () => {
    const untidy = project({ visualLayers: [track('one'), track('none')], cues: [camera('a', 0, 30, 'one')] });
    const edit: LinkCommand = { id: 'edit', label: '改名', execute: value => ({ ...value, name: '新名字' }), undo: before => before };
    expect(tracks(withContentTimeline(edit).execute(untidy))).toEqual(['one']);
    expect(tracks(withContentTimeline({ ...edit, scope: 'lighting' }).execute(untidy))).toEqual(['one', 'none']);
  });
});

describe('没有画面时保持的机位', () => {
  it('嵌套的两个机位都结束后，保持最后下画面的那个', () => {
    const value = project({ visualLayers: [track('upper'), track('lower')], cues: [camera('outer', 0, 100, 'lower'), camera('inner', 10, 10, 'upper')] });
    const timeline = new SceneOutputTimeline(value, 'song');
    expect(timeline.picture(15).camera?.id).toBe('inner');
    expect(timeline.picture(50).camera?.id).toBe('outer');
    expect(timeline.picture(150).camera?.id).toBe('outer');
  });
});

it('旧工程同一个机位 Cue 的 VJ 动作单独编排，保留时间和轨道开关，删除机位轨不影响 VJ', () => {
  const original = camera('cam', 30, 30, 'shared');
  original.actions.push({ id: 'stage-action', kind: 'vj.launch', label: '背景', assetId: 'video', deck: 'A', loop: true, take: true });
  const source = project({ visualLayers: [{ id: 'shared', name: '原轨', locked: false, visible: false }], cues: [original] });
  const normalized = normalizeContentTimeline(source);
  const item = song(normalized);
  const picture = item.cues.find(cue => cue.id === 'cam')!;
  const stage = item.cues.find(cue => cue.actions.some(action => action.id === 'stage-action'))!;
  expect(picture.actions.map(action => action.kind)).toEqual(['obs.setProgramScene']);
  expect(stage.id).not.toBe(picture.id);
  expect(stage.layerId).not.toBe(picture.layerId);
  expect(stage.timecode).toEqual(picture.timecode);
  expect(item.visualLayers.find(layer => layer.id === stage.layerId)).toMatchObject({ visible: false });
  expect(normalizeContentTimeline(normalized)).toBe(normalized);
  const after = removeContentCommand(item.id, [{ kind: 'cue', id: 'cam' }]).execute(normalized);
  expect(song(after).cues).toEqual([stage]);
});

describe('成组剪辑', () => {
  const layers = ['over', 'main', 'controls'];
  const original = project({ visualLayers: layers.map(id => track(id)), referenceMediaClips: [
    clip('first', 'video', 0, 60, 'over', 100), clip('later', 'image', 120, 60, 'over'), clip('back', 'image', 30, 120, 'main')
  ], cues: [camera('camera', 0, 600, 'controls'), instant('lights', 110, 'controls')] });
  const bundle = { clips: song(original).referenceMediaClips, layers };
  const ids = bundle.clips.map(entry => entry.id);

  it('框选机位、素材和动作复制到播放头，保持相对位置，操作和片段都换编号，撤销重做可复用', () => {
    const entries = { ...bundle, cues: song(original).cues };
    const { command, ids: copies } = placeClipBundleCommand('song', entries, 1000);
    const after = command.execute(original);
    const cues = song(after).cues.filter(cue => copies.includes(cue.id));
    expect(cues.map(cue => cue.timecode)).toEqual([at(30), at(140)]);
    expect(cues[0]!.layerId).toBe(cues[1]!.layerId);
    expect(cues[0]!.layerId).not.toBe('controls');
    expect(cues[0]!.actions[0]!.id).not.toBe('camera-scene');
    expect(song(after).referenceMediaClips).toHaveLength(6);
    expect(song(command.execute(original))).toEqual(song(after));
    expect(command.undo(original)).toEqual(original);
    const cleared = removeContentCommand('song', [...ids.map(id => ({ id, kind: 'clip' as const })),
      ...entries.cues.map(cue => ({ id: cue.id, kind: 'cue' as const }))]).execute(original);
    expect(song(command.execute(cleared)).cues.map(cue => cue.timecode)).toEqual([at(30), at(140)]);
    const move = placeClipBundleCommand('song', entries, 2000, 'move');
    const moved = song(move.command.execute(original));
    expect(moved.cues.map(cue => [cue.id, cue.timecode, cue.actions[0]?.id])).toEqual([
      ['camera', at(60), 'camera-scene'], ['lights', at(170), 'lights-midi']
    ]);
    expect(moved.visualLayers.map(layer => layer.id)).toEqual(layers);
  });

  it('复制到整组之后保留间隔和跨轨关系，不改机位和 MIDI，一次撤销、重做不换编号', () => {
    const { command, ids: copies } = placeClipBundleCommand('song', bundle, 'after');
    const result = command.execute(original);
    const added = song(result).referenceMediaClips.filter(entry => copies.includes(entry.id));
    expect(added.map(entry => entry.startTimecode)).toEqual([at(210), at(180), at(300)]);
    expect(added.map(entry => entry.layerId)).toEqual(['main', 'over', 'over']);
    expect(song(result).cues).toEqual(song(original).cues);
    expect(command.undo(original)).toEqual(original);
    expect(song(command.execute(original))).toEqual(song(result));
  });

  it('按每段检测冲突，整行一起上移，剪切导致的空轨会按原上下顺序恢复', () => {
    const { command, ids: copies } = placeClipBundleCommand('song', bundle, 1000);
    const pasted = command.execute(original);
    expect(layerOf(pasted, copies[0]!)).toBe(layerOf(pasted, copies[1]!));
    expect(tracks(pasted)).toEqual([layerOf(pasted, copies[0]!), 'over', layerOf(pasted, copies[2]!), 'main', 'controls']);
    const cut = removeContentCommand('song', ids.map(id => ({ id, kind: 'clip' }))).execute(original);
    expect(tracks(cut)).toEqual(['controls']);
    const restored = command.execute(cut);
    expect(tracks(restored)).toEqual([layerOf(restored, copies[0]!), layerOf(restored, copies[2]!), 'controls']);
    const picture = new SceneOutputTimeline(restored, 'song').picture(70);
    expect(picture.camera?.id).toBe('camera');
    expect(new Set(picture.clipIds)).toEqual(new Set([copies[0], copies[2]]));
  });

  it('移动时不与自己冲突，批量修剪只改穿过播放头的片段，偏移按原素材累加', () => {
    const moved = placeClipBundleCommand('song', bundle, 1000, 'move').command.execute(original);
    expect(tracks(moved)).toEqual(layers);
    const trimmed = cutClipsAtCommand('song', ids, 2500, 'start').execute(moved);
    const clips = song(trimmed).referenceMediaClips;
    expect(clips.find(entry => entry.id === 'first')).toMatchObject({ startTimecode: at(75), durationMs: 500, sourceOffsetMs: 1600 });
    expect(clips.find(entry => entry.id === 'back')).toMatchObject({ startTimecode: at(75), durationMs: 3500 });
    expect(clips.find(entry => entry.id === 'later')).toMatchObject({ startTimecode: at(150), durationMs: 2000 });
    const split = cutClipsAtCommand('song', ids, 1500, 'split');
    expect(song(split.execute(original)).referenceMediaClips).toHaveLength(5);
    expect(song(split.execute(original))).toEqual(song(split.execute(original)));
    expect(song(cutClipsAtCommand('song', ids, 1500, 'end').execute(original)).referenceMediaClips.map(c => c.durationMs)).toEqual([1500, 2000, 500]);
  });

  it('分割同一视频后可跨切点移动转场，短镜头两边等长，目标无效时保留原转场', () => {
    const base = project({ visualLayers: [track('main'), track('back')], referenceMediaClips: [
      clip('first', 'video', 0, 90, 'main'), clip('other', 'video', 30, 30, 'back')
    ] });
    const second = splitContentCommand('song', { kind: 'clip', id: 'first' }, 1000, 'second').execute(base);
    const third = splitContentCommand('song', { kind: 'clip', id: 'second' }, 1200, 'third').execute(second);
    const saved = parseLinkProject(editClipPicturesCommand('song', ['second'], { transition: 'cutZoom', durationMs: 600 }).execute(third));
    const cut = song(saved).referenceMediaClips[1]!.effects![0]!;
    expect(cut.durationMs).toBe(200);
    const move = (target: string) => editClipPicturesCommand('song', [target], {
      transition: 'cutZoom', durationMs: cut.durationMs, moveFrom: { clipId: 'second', effectId: cut.id }
    }).execute(saved);
    expect(() => move('other')).toThrow('相接');
    expect(song(saved).referenceMediaClips[1]!.effects).toEqual([cut]);
    const moved = parseLinkProject(move('third'));
    expect(song(moved).referenceMediaClips.map(entry => entry.sourceOffsetMs)).toEqual([0, 1000, 1200, 0]);
    expect(song(moved).referenceMediaClips[1]!.effects).toBeUndefined();
    const plan = new SceneOutputTimeline(moved, 'song').transitionSides;
    expect(plan.get('second')).toMatchObject([{ outgoing: true, durationMs: 100, offsetMs: 100 }]);
    expect(plan.get('third')).toMatchObject([{ outgoing: false, durationMs: 100, offsetMs: 0 }]);
    song(saved).visualLayers[0]!.locked = true;
    expect(() => move('third')).toThrow('锁定');
  });

  it.each(clipTransitionKinds)('素材转场 %s 只跨同轨相接的两段，换转场、停用、删除不影响原素材', transition => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [
      clip('left', 'video', 0, 60, 'main'), clip('right', 'image', 60, 90, 'main')
    ] });
    const apply = editClipPicturesCommand('song', ['right'], { transition, durationMs: 600 });
    const saved = parseLinkProject(apply.execute(base));
    const timeline = new SceneOutputTimeline(saved, 'song');
    const read = (frame: number) => timeline.at(frame).media[0]!;
    expect(read(50).transform).toBeUndefined();
    expect(read(59).clipId).toBe('left');
    expect(read(59).transform).toBeDefined();
    expect(read(59).transform).not.toEqual(read(53).transform);
    expect(read(60).clipId).toBe('right');
    expect(read(60).transform).toBeDefined();
    expect(read(60).transform).not.toEqual(read(66).transform);
    expect(read(69).transform).toBeUndefined();
    const cut = song(saved).referenceMediaClips[1]!.effects![0]!;
    const swapped = editClipPicturesCommand('song', ['right'], { transition: 'cutWhite', durationMs: 300 }).execute(saved);
    expect(song(swapped).referenceMediaClips[1]!.effects).toEqual([{ ...cut, kind: 'cutWhite', durationMs: 300 }]);
    const cleared = editClipPicturesCommand('song', ['right'], { transition: null, durationMs: 300 }).execute(saved);
    expect(song(cleared).referenceMediaClips).toEqual(song(base).referenceMediaClips);
    cut.trackHidden = true;
    const hidden = new SceneOutputTimeline(saved, 'song');
    for (const frame of [59, 60]) expect(hidden.at(frame).media[0]!.transform).toBeUndefined();
    cut.trackHidden = false;
    song(saved).referenceMediaClips[1]!.startTimecode = at(61);
    const separated = new SceneOutputTimeline(saved, 'song');
    expect(separated.at(59).media[0]!.transform).toBeUndefined();
    expect(separated.at(61).media[0]!.transform).toBeUndefined();
    expect(() => apply.execute(saved)).toThrow('相接');
  });

  it.each(['impact', 'shake', 'heartbeat', 'glitch', 'breathe', 'sway', 'spin', 'bounce',
    'flash', 'blackout', 'neon', 'iris', ...addedMotionKinds] as const)('动态特效 %s 保存后按位置变化，定位、分割、退出一致', effect => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('video1', 'video', 0, 180, 'main')] });
    const placed = parseLinkProject(editClipPicturesCommand('song', ['video1'], { effect, atMs: 500 }).execute(base));
    const timeline = new SceneOutputTimeline(placed, 'song');
    const editor = new TimelineStateIndex(placed, song(placed));
    const atFrame = (frame: number) => timeline.at(frame).media[0]?.transform;
    expect(atFrame(14)).toBeUndefined();
    expect(atFrame(105)).toBeUndefined();
    expect(timeline.cutPoints()).toEqual([0, 15, 105, 180]);
    expect(timeline.preloadEntries()).toHaveLength(1);
    const canvas = { width: 1080, height: 1920 };
    const samples = [15, 18, 21, 27, 42, 45, 75, 93].map(frame => {
      const look = atFrame(frame)!;
      const ms = frame / 30 * 1000;
      expect(linkManagedMediaEventSchema.parse(timeline.at(frame).media[0]).transform).toEqual(look);
      expect(editor.motionLook('video1', ms)).toEqual(look);
      expect(editor.at(ms).clips[0]!.clip.canvasTransform).toEqual(look);
      return JSON.stringify(obsMaterialPresentation(look, canvas, canvas));
    });
    expect(new Set(samples).size).toBeGreaterThan(2);
    expect(JSON.stringify(obsMaterialPresentation(atFrame(18)!, canvas, canvas))).toBe(samples[1]);
    const split = parseLinkProject(splitContentCommand('song', { kind: 'clip', id: 'video1' }, 1500, 'right').execute(placed));
    const divided = new SceneOutputTimeline(split, 'song');
    for (const frame of [27, 45, 75]) expect(divided.at(frame).media[0]!.transform).toEqual(atFrame(frame));
    song(placed).referenceMediaClips[0]!.effects![0]!.trackHidden = true;
    const hidden = new SceneOutputTimeline(placed, 'song');
    expect(hidden.motionAt(18)).toBe(false);
    expect(hidden.at(18).media[0]?.transform).toBeUndefined();
  });

  it('慢门只能加到视频上，接到图片时在切点结束', () => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [
      clip('v', 'video', 0, 30, 'main'), clip('i', 'image', 30, 60, 'main'), clip('b', 'video', 90, 60, 'main')
    ] });
    expect(() => editClipPicturesCommand('song', ['i'], { effect: 'slowShutter' }).execute(base)).toThrow('慢门需要连续画面');
    const placed = editClipPicturesCommand('song', ['v'], { effect: 'slowShutter' }).execute(base);
    expect(song(placed).referenceMediaClips.map(c => c.effects?.[0]?.durationMs)).toEqual([1000, undefined, undefined]);
    const timeline = new SceneOutputTimeline(placed, 'song');
    expect(timeline.at(29).media[0]!.transform?.detail).toBe('slowShutter');
    expect(timeline.at(30).media[0]!.transform?.detail).toBeUndefined();
  });

  it.each([...frameRatioKinds, ...gradeEffectKinds, ...splitEffectKinds, ...textureEffectKinds, ...detailEffectKinds])('持续效果 %s 只在边界更新，分割后仍为一段，不改变素材和声音', effect => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('v', 'video', 0, 180, 'main')] });
    const placed = parseLinkProject(editClipPicturesCommand('song', ['v'], { effect, atMs: 500 }).execute(base));
    expect(placed.schemaVersion).toBe(21);
    expect(() => parseLinkProject({ ...placed, schemaVersion: 20 })).toThrow('必须使用 schema 21');
    const timeline = new SceneOutputTimeline(placed, 'song');
    expect(timeline.motionAt(30)).toBe(false);
    const event = timeline.at(15).media[0]!;
    expect(linkManagedMediaEventSchema.parse(event).transform).toEqual(event.transform);
    expect(timeline.at(80).media[0]!.transform).toBe(event.transform);
    expect(timeline.at(105).media[0]).toEqual(timeline.at(0).media[0]);
    expect(timeline.at(80).media).toHaveLength(1);
    expect(event.embeddedAudioEnabled).toBe(timeline.at(0).media[0]!.embeddedAudioEnabled);
    const picture = obsMaterialPresentation(event.transform!, placed.outputCanvas, event.sourceSize);
    if (event.transform?.split) {
      expect(picture.split?.repeat).toMatchObject({ cx: 1080, cy: 1920 });
      expect(picture.split?.tileWidth).toBeLessThanOrEqual(1);
    } else if (event.transform?.detail) {
      expect(picture.detail?.kind).toBe(effect);
      if (picture.detail?.down) expect(picture.detail.up.resolution).toBe('1080x1920');
    } else if (event.transform?.frameCrop) {
      const [w, h] = frameRatios[event.transform.frameCrop.kind].split(':').map(Number);
      const view = stagePlacement(event.transform, event.sourceSize!, placed.outputCanvas);
      expect(Math.abs(view.width * placed.outputCanvas.width - view.height * placed.outputCanvas.height * w! / h!)).toBeLessThan(1.2);
    } else if (event.transform?.texture) {
      expect(picture.texture?.file).toBe(effect + '.png');
    } else expect(picture.filterSettings?.saturation).toBeLessThanOrEqual(1);
    const divided = splitContentCommand('song', { kind: 'clip', id: 'v' }, 1500, 'r').execute(placed);
    const halves = song(divided).referenceMediaClips;
    expect(halves[1]!.effects![0]!.motionSource).toEqual({ offsetMs: 1000, durationMs: 3000 });
    expect(new SceneOutputTimeline(divided, 'song').at(60).media[0]!.transform).toEqual(event.transform);
  });

  it.each(['irisClose', 'curtainClose', 'boxClose', 'fadeOut', 'slideOut', 'spinOut', 'shrinkOut', 'tvOff'] as const)('短退场 %s 在最后一帧合拢，分割时不提前收起', effect => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('v', 'video', 0, 180, 'main')] });
    const placed = editClipPicturesCommand('song', ['v'], { effect, atMs: 0 }).execute(base);
    const id = song(placed).referenceMediaClips[0]!.effects![0]!.id;
    const shortened = editClipPicturesCommand('song', ['v'], { effectEdit: { id, change: { offsetMs: 0, durationMs: 200 } } }).execute(placed);
    const timeline = new SceneOutputTimeline(shortened, 'song');
    expect(timeline.at(5).media[0]!.transform?.opacity).toBe(0);
    expect(timeline.at(6).media[0]!.transform).toBeUndefined();
    const split = new SceneOutputTimeline(splitContentCommand('song', { kind: 'clip', id: 'v' }, 100, 'right').execute(shortened), 'song');
    for (const frame of [2, 3, 5]) expect(split.at(frame).media[0]!.transform).toEqual(timeline.at(frame).media[0]!.transform);
  });

  it('递进分屏按色块四等分，途中切开素材仍从相同拍子继续', () => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('v', 'video', 0, 180, 'main')] });
    const placed = editClipPicturesCommand('song', ['v'], { effect: 'gridCascade', atMs: 0, durationMs: 2000 }).execute(base);
    const divided = splitContentCommand('song', { kind: 'clip', id: 'v' }, 800, 'right').execute(placed);
    const timeline = new SceneOutputTimeline(parseLinkProject(divided), 'song');
    expect([0, 15, 24, 30, 45, 60].map(frame => timeline.at(frame).media[0]!.transform?.split))
      .toEqual([undefined, 'doubleColumns', 'doubleColumns', 'quad', 'nine', undefined]);
  });

  it('上下关幕在原裁剪内合拢，最后完全收起，结束时恢复原样', () => {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('v', 'video', 0, 180, 'main')] });
    const crop = { top: 0.1, bottom: 0.2, left: 0.25, right: 0 };
    const before = { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, crop, opacity: 0.6 };
    const adjusted = editClipPicturesCommand('song', ['v'], { transform: before }).execute(base);
    const timeline = new SceneOutputTimeline(editClipPicturesCommand('song', ['v'], { effect: 'irisClose', atMs: 0 }).execute(adjusted), 'song');
    const look = (frame: number) => timeline.at(frame).media[0]!.transform;
    expect(look(0)).toEqual(before);
    expect(look(45)?.crop?.top).toBeGreaterThan(crop.top);
    expect(look(45)?.crop?.left).toBe(crop.left);
    expect(look(89)?.opacity).toBe(0);
    expect(look(90)).toEqual(before);
  });

  it('特效只在色块范围生效，可叠加、移动、停用、删除，工程和原画面不丢', () => {
    const add = editClipPicturesCommand('song', ['first'], { effect: 'mirror', atMs: 500 });
    const placed = add.execute(original);
    const first = (p: LinkProject) => song(p).referenceMediaClips.find(clip => clip.id === 'first')!;
    const id = first(placed).effects![0]!.id;
    expect(first(add.execute(original))).toEqual(first(placed));
    expect(first(placed).canvasTransform).toEqual(first(original).canvasTransform);
    const moved = editClipPicturesCommand('song', ['first'], { effectEdit: { id, change: { offsetMs: 200, durationMs: 600 } } }).execute(placed);
    const layered = parseLinkProject(editClipPicturesCommand('song', ['first'], { effect: 'haze', atMs: 400 }).execute(moved));
    expect(layered.schemaVersion).toBe(20);
    const timeline = new SceneOutputTimeline(layered, 'song');
    const look = (frame: number) => timeline.at(frame).media.find(event => event.clipId === 'first')?.transform;
    expect(timeline.cutPoints()).toEqual(expect.arrayContaining([6, 12, 24]));
    expect(look(5)).toBeUndefined();
    expect(look(6)).toMatchObject({ flipX: true });
    expect(look(12)).toMatchObject({ flipX: true, opacity: 0.5 });
    expect(look(24)?.flipX).toBeFalsy();
    expect(look(24)?.opacity).toBe(0.5);
    const disabled = editClipPicturesCommand('song', ['first'], { effectEdit: { id, change: 'toggle' } }).execute(layered);
    expect(new SceneOutputTimeline(disabled, 'song').at(6).media[0]?.transform).toBeUndefined();
    const clean = editClipPicturesCommand('song', ['first'], { effectEdit: { id, change: 'remove' } }).execute(moved);
    expect(first(clean)).toEqual(first(original));
    expect(song(clean).cues).toEqual(song(original).cues);
    const halves = song(splitContentCommand('song', { kind: 'clip', id: 'first' }, 500, 'two').execute(moved)).referenceMediaClips;
    expect(halves.find(c => c.id === 'first')?.effects?.[0]).toMatchObject({ offsetMs: 200, durationMs: 300 });
    expect(halves.find(c => c.id === 'two')?.effects?.[0]).toMatchObject({ offsetMs: 0, durationMs: 300 });
  });

  it('调色保存后可读回，批量调整不改变位置、裁剪、原声或机位', () => {
    const adjustment = { temperature: -25, tint: 8, saturation: 40, hue: -50, brightness: 22, contrast: 30, gamma: 5, strength: 75 };
    const command = editClipPicturesCommand('song', ids, { adjustment });
    const saved = parseLinkProject(JSON.parse(JSON.stringify(command.execute(original))));
    expect(saved.schemaVersion).toBe(20);
    expect(() => parseLinkProject({ ...saved, schemaVersion: 3 })).toThrow();
    for (const clip of song(saved).referenceMediaClips.filter(clip => ids.includes(clip.id))) {
      const originalClip = song(original).referenceMediaClips.find(c => c.id === clip.id)!;
      expect(clip).toMatchObject({ ...originalClip, obsTransform: 'project', canvasTransform: { ...originalClip.canvasTransform, adjustment } });
    }
    expect(song(saved).cues).toEqual(song(original).cues);
    expect(command.undo(original)).toEqual(original);
  });

  it('粘贴画面属性及替换只改选中的画面，太短、锁轨或音频拒绝整组修改', () => {
    const transform = { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, opacity: 0.55 };
    const styled = editClipPicturesCommand('song', ids, { transform }).execute(original);
    const swapped = editClipPicturesCommand('song', ['first'], { assetId: 'image' }).execute(styled);
    expect(song(swapped).referenceMediaClips[0]).toMatchObject({ assetId: 'image', id: 'first', durationMs: 2000, sourceOffsetMs: 0,
      startTimecode: at(0), layerId: 'over', canvasTransform: transform, obsTransform: 'project', embeddedAudioEnabled: false });
    expect(song(swapped).cues).toEqual(song(original).cues);
    const locked = structuredClone(original);
    song(locked).visualLayers[1]!.locked = true;
    expect(() => editClipPicturesCommand('song', ids, { transform }).execute(locked)).toThrow(/锁定/);
    expect(() => placeClipBundleCommand('song', bundle, 2000, 'move').command.execute(locked)).toThrow(/锁定/);
    expect(() => editClipPicturesCommand('song', ids, { assetId: 'sound' }).execute(original)).toThrow(/图片或视频/);
    const long = project({ visualLayers: [track('main')], referenceMediaClips: [clip('long', 'image', 0, 700, 'main')] });
    expect(() => editClipPicturesCommand('song', ['long'], { assetId: 'video' }).execute(long)).toThrow(/不够长/);
    expect(song(long).referenceMediaClips[0]!.assetId).toBe('image');
  });
});

it('批量删除同一个跨切点特效和另一个特效，保留其他片段，锁定或过期时整批拒绝', () => {
  const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('v', 'video', 0, 180, 'main')] });
  const mono = editClipPicturesCommand('song', ['v'], { effect: 'mono', atMs: 500 });
  const slow = editClipPicturesCommand('song', ['v'], { effect: 'slowShutter', atMs: 2500 });
  const keep = editClipPicturesCommand('song', ['v'], { effect: 'haze', atMs: 4000 });
  const placed = keep.execute(slow.execute(mono.execute(base)));
  const split = splitContentCommand('song', { kind: 'clip', id: 'v' }, 1500, 'r').execute(placed);
  const removeEffects = [{ clipId: 'v', effectId: mono.effectId }, { clipId: 'r', effectId: mono.effectId },
    { clipId: 'r', effectId: slow.effectId }];
  const remove = editClipPicturesCommand('song', ['v', 'r'], { removeEffects });
  const after = remove.execute(split);
  expect(song(after).referenceMediaClips.map(c => c.effects?.map(e => e.id))).toEqual([undefined, [keep.effectId]]);
  expect(remove.undo(split)).toEqual(split);
  const locked = structuredClone(split);
  song(locked).visualLayers[0]!.locked = true;
  expect(() => remove.execute(locked)).toThrow(/锁/);
  expect(() => remove.execute(after)).toThrow(/变化/);
  expect(song(locked).referenceMediaClips).toEqual(song(split).referenceMediaClips);
});

describe('片段属性', () => {
  const base = project({ visualLayers: [track('main')], referenceMediaClips: [
    clip('v', 'video', 0, 60, 'main'), clip('b', 'video', 60, 90, 'main'), clip('c', 'image', 150, 90, 'main')
  ] });

  it('画幅跨切点更改比例、取景和开合，保存与定位不重启动画，删除恢复原画面', () => {
    const add = editClipPicturesCommand('song', ['v'], { effect: 'frame4x5', atMs: 1000, durationMs: 3000 });
    const touched = add.execute(base);
    const change = editClipPicturesCommand('song', ['v', 'b'], { effectEdit: { id: add.effectId,
      change: { kind: 'frame1x1', tuning: { framing: 'both', focus: 25 } } } });
    const saved = parseLinkProject(JSON.parse(JSON.stringify(change.execute(touched))));
    const timeline = new SceneOutputTimeline(saved, 'song');
    const picture = (frame: number) => {
      const event = timeline.at(frame).media[0]!;
      return obsMaterialPresentation(event.transform!, canvas, event.sourceSize).sceneItemTransform;
    };
    const canvas = { width: 1080, height: 1920 };
    expect(timeline.motionAt(45)).toBe(true);
    expect(picture(30).cropTop).toBe(0);
    expect(picture(40).cropTop).toBeGreaterThan(0);
    for (const frame of [59, 60, 75, 60]) expect(picture(frame)).toMatchObject({ cropLeft: 0, cropRight: 0, cropTop: 210, cropBottom: 630 });
    expect(picture(119).cropBottom).toBe(0);
    expect(timeline.at(120).media[0]?.transform).toBeUndefined();
    expect(song(saved).referenceMediaClips.slice(0, 2).every(c => c.effects?.[0]?.id === add.effectId)).toBe(true);
    expect(() => editClipPicturesCommand('song', ['v'], { effectEdit: { id: add.effectId,
      change: { kind: 'cutWhite', tuning: {} } } }).execute(saved)).toThrow(/不能互换/);
  });

  it('每个特效只调整自己的参数，分屏、调色和慢门叠加，重置不影响其他色块', () => {
    const grade = editClipPicturesCommand('song', ['v'], { effect: 'mono', durationMs: 2000 });
    const shutter = editClipPicturesCommand('song', ['v'], { effect: 'slowShutter', durationMs: 2000 });
    const split = editClipPicturesCommand('song', ['v'], { effect: 'tripleRows', durationMs: 2000 });
    const tune = (id: string, kind: 'mono' | 'slowShutter' | 'tripleRows', tuning: PictureTuning) =>
      editClipPicturesCommand('song', ['v'], { effectEdit: { id, change: { kind, tuning } } });
    const stack = grade.execute(shutter.execute(split.execute(base)));
    const s1 = tune(grade.effectId, 'mono', { strength: 37 }).execute(stack);
    const s2 = tune(shutter.effectId, 'slowShutter', { exposures: 12 }).execute(s1);
    const s3 = tune(split.effectId, 'tripleRows', { focus: 25, zoom: 120 }).execute(s2);
    const render = (value: LinkProject) => {
      const event = linkManagedMediaEventSchema.parse(new SceneOutputTimeline(value, 'song').at(0).media[0]);
      return obsMaterialPresentation(event.transform!, value.outputCanvas, event.sourceSize);
    };
    expect(render(s3)).toMatchObject({ filterSettings: { saturation: -0.37 }, detail: { shutter: { exposures_per_second: 12 } },
      sceneItemTransform: { scaleX: 1.2, scaleY: 1.2 }, split: { tile: { top: 320 } } });
    expect(render(tune(shutter.effectId, 'slowShutter', {}).execute(s3))).toMatchObject({
      filterSettings: { saturation: -0.37 }, detail: { shutter: { exposures_per_second: 8 } } });
    expect(() => tune(shutter.effectId, 'slowShutter', { exposures: 0 }).execute(s3)).toThrow();
  });

  it('调节运镜强度和变速，保留属性和时间线色块，旧特效也升级文件格式', () => {
    const add = editClipPicturesCommand('song', ['v'], { effect: 'impact', durationMs: 2000 });
    const old = add.execute(base);
    const updated = editClipPicturesCommand('song', ['v'], { effectEdit: {
      id: add.effectId, change: { kind: 'impact', tuning: { strength: 50, curve: 'easeIn' } }
    } }).execute(old);
    const oldScale = new SceneOutputTimeline(old, 'song').at(15).media[0]!.transform!.scale;
    expect(updated.schemaVersion).toBe(21);
    expect(new SceneOutputTimeline(updated, 'song').at(30).media[0]!.transform!.scale).toBeCloseTo(1 + (oldScale - 1) / 2);
  });

  it.each(clipTransitionKinds)('转场 %s 的两侧共用参数，移动后保留，停用后两侧都恢复', kind => {
    const added = editClipPicturesCommand('song', ['b'], { transition: kind, durationMs: 600 });
    const placed = added.execute(base);
    const tuning = { strength: 40, curve: 'smooth' } as const;
    const edited = editClipPicturesCommand('song', ['b'], { effectEdit: { id: added.effectId, change: { kind, tuning } } }).execute(placed);
    const timeline = new SceneOutputTimeline(edited, 'song');
    for (const [clipId, frame] of [['v', 57], ['b', 62]] as const) {
      expect(timeline.transitionSides.get(clipId)?.[0]?.tuning).toEqual(tuning);
      const event = timeline.at(frame).media[0]!;
      expect(linkManagedMediaEventSchema.parse(event).transform).toEqual(event.transform);
      expect(event.transform).not.toEqual(new SceneOutputTimeline(placed, 'song').at(frame).media[0]!.transform);
    }
    const off = editClipPicturesCommand('song', ['b'], { effectEdit: { id: added.effectId, change: 'toggle' } }).execute(edited);
    for (const frame of [57, 62]) expect(new SceneOutputTimeline(off, 'song').at(frame).media[0]!.transform).toBeUndefined();
    const moved = editClipPicturesCommand('song', ['c'], { transition: kind, durationMs: 600, moveFrom: { clipId: 'b', effectId: added.effectId } }).execute(edited);
    expect(song(moved).referenceMediaClips[2]!.effects?.[0]?.tuning).toEqual(tuning);
  });
});

it('机位和素材共用特效落点和动画时钟，切到特效末尾恢复原场景', () => {
  const base = project({ visualLayers: [track('main'), track('bottom')], cues: [camera('cam', 30, 120, 'main'), instant('point', 0)],
    referenceMediaClips: [clip('a', 'video', 0, 30, 'main'), clip('b', 'image', 0, 150, 'bottom')] });
  const index = new TimelineStateIndex(base, song(base));
  expect(index.effectTarget(1000)?.clip.id).toBe('cam');
  expect(index.effectTarget(1000, undefined, 'main')?.clip.id).toBe('cam');
  expect(index.effectTarget(1000, 'b')?.clip.id).toBe('b');
  expect(index.effectTarget(5000)).toBeUndefined();
  const add = editClipPicturesCommand('song', ['a'], { effect: 'shake', atMs: 500 });
  const placed = parseLinkProject(add.execute(base));
  expect(placed.schemaVersion).toBe(22);
  expect(() => parseLinkProject({ ...placed, schemaVersion: 21 })).toThrow(/22/);
  expect(song(placed).cues[0]!.effects).toMatchObject([{ offsetMs: 0, durationMs: 2500, motionSource: { offsetMs: 500, durationMs: 3000 } }]);
  const timeline = new SceneOutputTimeline(placed, 'song');
  expect(timeline.motionAt(32, 'cam')).toBe(true);
  expect(timeline.at(32).cues[0]?.cue.actions[0]).toMatchObject({ sceneLayers: ['机位 cam'], cameraLook: { sceneName: '机位 cam', transform: { scaleX: 1 } } });
  expect(timeline.pictureAt(33).target).not.toEqual(timeline.pictureAt(32).target);
  expect(timeline.pictureAt(105).target).toMatchObject({ kind: 'scene', sceneName: '机位 cam' });
  expect(add.undo(base)).toEqual(base);
  expect(song(base).cues[0]?.effects).toBeUndefined();
  const split = splitContentCommand('song', { kind: 'cue', id: 'cam' }, 2000, 'right').execute(placed);
  expect(song(split).cues[1]!.effects?.[0]?.motionSource?.offsetMs).toBe(1500);
  const trimmed = trimContentCommand('song', { kind: 'cue', id: 'right' }, 2500, 5000).execute(split);
  expect(song(trimmed).cues[1]!.effects?.[0]).toMatchObject({ durationMs: 1000, motionSource: { offsetMs: 2000 } });
  expect(() => editClipPicturesCommand('song', ['point'], { effect: 'shake' }).execute(base)).toThrow();
});

it('机位慢门只作用于机位，原有叠加画面不受影响，隐藏和删除立即还原', () => {
  const base = project({ visualLayers: [track('top'), track('cam')], cues: [camera('c', 0, 180, 'cam')],
    referenceMediaClips: [clip('a', 'image', 0, 150, 'top')] });
  const add = editClipPicturesCommand('song', ['c'], { effect: 'slowShutter', atMs: 500 });
  const placed = parseLinkProject(add.execute(base));
  const first = new SceneOutputTimeline(placed, 'song').at(16);
  expect(first.cues[0]?.cue.actions[0]).toMatchObject({ cameraLook: { sceneName: '机位 c', transform: { detail: 'slowShutter' } } });
  expect(first.media[0]?.transform?.detail).toBeUndefined();
  const preview = new SceneOutputTimeline(placed, 'song');
  const original = new SceneOutputTimeline(base, 'song');
  expect(preview.cameraLookScenes).toEqual(['机位 c']);
  const muted = structuredClone(placed);
  song(muted).visualLayers[1]!.visible = false;
  expect(new SceneOutputTimeline(muted, 'song').cameraLookScenes).toEqual([]);
  expect(preview.cameraEditAt(original, 16)).toMatchObject({ cameraLook: { sceneName: '机位 c' } });
  expect(preview.cameraEditAt(original, 0)).toBeUndefined();
  expect(original.cameraEditAt(preview, 16)?.sceneLayers).toContain('机位 c');
  const hidden = editClipPicturesCommand('song', ['c'], { effectEdit: { id: add.effectId, change: 'toggle' } }).execute(placed);
  expect(new SceneOutputTimeline(hidden, 'song').cameraLookScenes).toEqual([]);
  expect(new SceneOutputTimeline(hidden, 'song').at(16).cues[0]?.cue.actions[0]).not.toHaveProperty('cameraLook');
  const removed = editClipPicturesCommand('song', ['c'], { removeEffects: [{ clipId: 'c', effectId: add.effectId }] }).execute(placed);
  expect(song(removed).cues).toEqual(song(base).cues);
});

it('机位上的各类特效都能进 OBS，机位转场只在开头执行', () => {
  const cue = camera('scene', 0, 120, 'main');
  const transition = { name: 'Fade', durationMs: 350 };
  const action = cue.actions[0]!;
  if (action.kind !== 'obs.setProgramScene') throw new Error('缺少机位');
  action.transition = transition;
  const base = project({ visualLayers: [track('main')], cues: [cue] });
  for (const effect of ['close', 'inset', 'mirror', 'flip', 'wide', 'haze', 'turn', 'reset', 'impact', 'shake', 'heartbeat', 'glitch',
    'breathe', 'sway', 'spin', 'bounce', 'flash', 'blackout', 'neon', 'iris', ...addedMotionKinds, ...frameRatioKinds, ...gradeEffectKinds,
    ...detailEffectKinds, ...textureEffectKinds, ...particleEffectKinds, ...splitEffectKinds] as const) {
    const placed = editClipPicturesCommand('song', ['scene'], { effect, durationMs: 1000 }).execute(base);
    const timeline = new SceneOutputTimeline(parseLinkProject(placed), 'song');
    expect(timeline.at(0).cues[0]?.cue.actions[0], effect).toMatchObject({ transition });
    const frame = linkActionSchema.parse(timeline.at(12).cues[0]?.cue.actions[0]);
    expect(frame, effect).toMatchObject({ cameraLook: { sceneName: '机位 scene' } });
    expect(frame).not.toHaveProperty('transition');
    expect(timeline.at(30).cues[0]?.cue.actions[0]).not.toHaveProperty('transition');
  }
});

it('图片和视频共用粒子参数，保存、读回和停用都按时间线边界生效', () => {
  for (const kind of ['image', 'video'] as const) {
    const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('a', kind, 0, 180, 'main')] });
    const add = editClipPicturesCommand('song', ['a'], { effect: 'windSnow', atMs: 500, durationMs: 2000 });
    const placed = add.execute(base);
    expect(requiredSchemaVersion(placed)).toBe(22);
    const tuned = parseLinkProject(editClipPicturesCommand('song', ['a'], { effectEdit: { id: add.effectId,
      change: { kind: 'windSnow', tuning: { strength: 68, particleSpeed: 125 } } } }).execute(placed));
    const timeline = new SceneOutputTimeline(tuned, 'song');
    expect(timeline.at(14).media[0]?.transform?.particles).toBeUndefined();
    const transform = timeline.at(15).media[0]!.transform!;
    expect(transform).toMatchObject({ particles: 'windSnow', particleStrength: 68, particleSpeed: 125 });
    expect(timeline.at(74).media[0]!.transform).toEqual(transform);
    const canvas = { width: 720, height: 1280 };
    const layout = obsMaterialPresentation(transform, canvas, canvas);
    expect(layout.particles).toMatchObject({ shape: 1, strength: 68, speed: 125 });
    expect(stagePlacement(transform, canvas, canvas).particles).toEqual(layout.particles);
    expect(timeline.at(75).media[0]?.transform?.particles).toBeUndefined();
    const muted = editClipPicturesCommand('song', ['a'], { effectEdit: { id: add.effectId, change: 'toggle' } }).execute(tuned);
    expect(new SceneOutputTimeline(muted, 'song').at(15).media[0]?.transform?.particles).toBeUndefined();
  }
});

it('时间线裁幅只在色块内生效，清除误写的整段裁剪可保留位置、缩放和同一文件的其他片段', () => {
  const base = project({ visualLayers: [track('main')], referenceMediaClips: [clip('a', 'video', 0, 180, 'main'), clip('b', 'video', 180, 180, 'main')] });
  const transform = { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, x: 0.52, scale: 1.25 };
  const cropped = editClipPicturesCommand('song', ['a'], { transform: { ...transform,
    crop: { top: 0.23125, bottom: 0.346875, left: 0, right: 0 } } }).execute(base);
  const add = editClipPicturesCommand('song', ['a'], { effect: 'frame4x3', atMs: 2889, durationMs: 2767 });
  const before = add.execute(cropped);
  const restored = editClipPicturesCommand('song', ['a'], { clearCrop: true }).execute(before);
  expect(song(before).referenceMediaClips[0]?.canvasTransform.crop).toBeDefined();
  expect(song(restored).referenceMediaClips[0]?.canvasTransform).toEqual(transform);
  expect(song(restored).referenceMediaClips[1]).toEqual(song(base).referenceMediaClips[1]);
  for (const tuning of [{ dimensions: { width: 7, height: 5 } }, { manualCrop: { top: 0.2, bottom: 0.1, left: 0.1, right: 0 } }]) {
    const tuned = parseLinkProject(editClipPicturesCommand('song', ['a'], { effectEdit: { id: add.effectId,
      change: { kind: 'frame4x3', tuning } } }).execute(restored));
    const index = new TimelineStateIndex(tuned, song(tuned));
    const size = { width: 1080, height: 1920 }, canvas = { width: 2160, height: 3840 };
    for (const frame of [0, 86, 87, 169, 170, 179, 110, 0]) {
      const expected = frame >= 87 && frame < 170;
      const event = linkManagedMediaEventSchema.parse(index.output.at(frame).media[0]);
      const view = index.at(frame * 1000 / 30).currentClips[0]!.clip.canvasTransform;
      expect(view).toEqual(event.transform);
      expect(index.sourceClip('a')?.canvasTransform).toEqual(transform);
      if (!expected) { expect(view).toEqual(transform); continue; }
      const shown = stagePlacement(view, size, canvas);
      if (tuning.dimensions) expect(shown.width * canvas.width / (shown.height * canvas.height)).toBeCloseTo(7 / 5, 2);
      else expect(obsMaterialPresentation(view, canvas, size).sceneItemTransform).toMatchObject({
        cropLeft: 108, cropRight: 0, cropTop: 384, cropBottom: 192
      });
    }
  }
});

it('雪花跨机位和图片切点，手动裁幅只在指定时段生效', () => {
  const base = project({ visualLayers: [track('main')], cues: [camera('cam', 30, 150, 'main')],
    referenceMediaClips: [clip('a', 'image', 180, 30, 'main')] });
  const snow = editClipPicturesCommand('song', ['cam'], { effect: 'snow', atMs: 1000, durationMs: 6000 }).execute(base);
  const add = editClipPicturesCommand('song', ['cam'], { effect: 'frame4x3', atMs: 2000, durationMs: 1000 });
  const dimensions = { width: 9, height: 20 };
  const placed = parseLinkProject(editClipPicturesCommand('song', ['cam'], { effectEdit: { id: add.effectId,
    change: { kind: 'frame4x3', tuning: { dimensions } } } }).execute(add.execute(snow)));
  const output = new SceneOutputTimeline(placed, 'song');
  for (const frame of [30, 59, 60, 89, 90, 179]) {
    const action = linkActionSchema.parse(output.at(frame).cues[0]?.cue.actions[0]);
    expect(action).toMatchObject({ cameraLook: { transform: { particles: 'snow' } } });
    if (frame >= 60 && frame < 90) expect(action).toMatchObject({ cameraLook: { transform: { frameCrop: { dimensions } } } });
    else expect(action).not.toHaveProperty('cameraLook.transform.frameCrop');
  }
  expect(output.at(180).media[0]?.transform?.particles).toBe('snow');
  expect(output.at(210).media).toHaveLength(0);
});

it('同一首的 VJ 和机位互拖时分轨，互不接管输出，重新读取无需再拆轨', () => {
  const origin = camera('cam', 30, 30, 'camera');
  const stage = { ...instant('stage', 0, 'wall'), actions: [{ id: 'fx', kind: 'vj.phosphorColumn' as const, column: 3, label: '开场' }] };
  const source = project({ visualLayers: ['camera', 'wall'].map(id => ({ id, name: id, visible: true, locked: false })), cues: [origin] });
  source.schemaVersion = 15;
  song(source).cues.push(stage);
  const checked = normalizeContentTimeline(parseLinkProject(source));
  expect(checked.schemaVersion).toBe(24);
  expect(song(checked).cues.find(cue => cue.id === stage.id)?.durationMs).toBeGreaterThan(0);
  for (const [id, track] of [['stage', 'camera'], ['cam', 'wall']] as const) {
    const changed = moveContentCommand('song', { kind: 'cue', id }, 2000, { track }).execute(checked);
    const item = song(changed);
    expect(new Set(item.cues.map(cue => cue.layerId)).size).toBe(2);
    expect(item.cues.find(cue => cue.id === id)?.timecode.seconds).toBe(2);
    expect(normalizeContentTimeline(changed)).toBe(changed);
  }
});
