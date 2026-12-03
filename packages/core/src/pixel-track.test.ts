import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, pixelTrackSchema, serializeLinkProject, type PixelTrack } from '@tb/schema';
import { contentTimeRange, shiftContent } from './content-timeline';
import { editPixelCue, pixelCueAt, pixelCueSeekPosition, pixelFrameKey, pixelTimelinePosition, pixelVideoFrame, renderPixelFrame, setPixelTrackCommand } from './pixel-track';

const track: PixelTrack = { width: 4, height: 2, cues: [{ id: 'one', name: '追光', startMs: 100, durationMs: 1200,
  color: '#ff0000', secondColor: '#0011ff', periodMs: 400, effect: 'chase' }] };
function frame(ms: number) {
  const pixels = new Uint8ClampedArray(32);
  renderPixelFrame(track, pixelCueAt(track, ms), ms, pixels);
  return [...pixels];
}

describe('节目灯箱', () => {
  it('定位和重放按歌曲位置得到同一帧，边界以外熄灭', () => {
    expect(frame(100)).toEqual(frame(500));
    expect(frame(200)).not.toEqual(frame(100));
    expect(frame(99)).toEqual(frame(1300));
    expect(frame(100).slice(0, 4)).toEqual([255, 0, 0, 255]);
    expect(frame(100).slice(0, 16)).toEqual(frame(100).slice(16));
  });
  it('保存、重开和撤销，普通工程保持原格式', () => {
    const project = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'song', title: '歌' }] });
    const edit = setPixelTrackCommand('song', track);
    const saved = edit.execute(project);
    expect(saved.schemaVersion).toBe(5);
    expect(parseLinkProject(JSON.parse(serializeLinkProject(saved))).rundown[0]!.pixelTrack).toEqual(track);
    expect(() => parseLinkProject({ ...saved, schemaVersion: 4 })).toThrow();
    expect(edit.undo(project)).toBe(project);
    expect(project.schemaVersion).toBe(1);
    expect(() => pixelTrackSchema.parse({ ...track, cues: [...track.cues, ...track.cues] })).toThrow();
  });
});

it('叠加层按顺序混合，淡入淡出使用歌曲位置；预览与节目共享同一帧', () => {
  const cue = { ...track.cues[0]!, effect: 'solid' as const, color: '#ff0000', fadeInMs: 200, fadeOutMs: 200,
    layers: [{ effect: 'solid' as const, color: '#0000ff', secondColor: '#000000', periodMs: 1000, blend: 'normal' as const, opacity: 0.5 }] };
  const pixels = new Uint8ClampedArray(32);
  for (const [ms, expected] of [[100, [0,0,0,255]], [200, [64,0,64,255]], [450, [128,0,128,255]], [1200, [64,0,64,255]]] as const) {
    renderPixelFrame(track, cue, ms, pixels);
    expect([...pixels.subarray(0, 4)]).toEqual(expected);
  }
  expect(pixelFrameKey(cue, 450)).toBe(-1);
  expect(pixelFrameKey(cue, 1200)).toBeGreaterThan(0);
  expect(pixelFrameKey({ ...cue, layers: [{ ...cue.layers[0]!, effect: 'rings' }] }, 450)).toBeGreaterThan(0);
});

it('图片保留透明度、随矩阵缩放并随节目和图层保存', () => {
  const image = { name: '标志.png', width: 2, height: 1, rgba: btoa(String.fromCharCode(0, 255, 0, 255, 255, 255, 255, 0)) };
  const cue = { ...track.cues[0]!, effect: 'solid' as const, image };
  const saved = pixelTrackSchema.parse({ ...track, cues: [cue] });
  const pixels = new Uint8ClampedArray(32);
  renderPixelFrame(saved, saved.cues[0]!, 200, pixels);
  expect([...pixels.slice(0, 16)]).toEqual([0,255,0,255,0,255,0,255,255,0,0,255,255,0,0,255]);
  expect(pixels.slice(16)).toEqual(pixels.slice(0, 16));
  expect(pixelFrameKey(cue, 200)).toBe(-1);
  expect(pixelTrackSchema.safeParse({ ...track, cues: [{ ...cue, image: { ...image, width: 3 } }] }).success).toBe(false);
});

it('在两段内部定位时，分割和左修剪保留原来的图层动画相位与淡入淡出', () => {
  const cue = { ...track.cues[0]!, fadeInMs: 230, fadeOutMs: 180 };
  const source = { ...track, cues: [cue] };
  const split = editPixelCue(source, cue, { kind: 'split', atMs: 650, rightId: 'right' });
  const trimmed = editPixelCue(source, cue, { kind: 'trim', startMs: 650, durationMs: 600 });
  const draw = (value: PixelTrack, ms: number) => {
    const data = new Uint8ClampedArray(value.width * value.height * 4);
    renderPixelFrame(value, pixelCueAt(value, ms), ms, data);
    return data;
  };
  for (const ms of [100, 120, 649, 650, 720, 1200, 1299]) expect(draw(split, ms)).toEqual(draw(source, ms));
  for (const ms of [650, 720, 1200, 1249]) expect(draw(trimmed, ms)).toEqual(draw(source, ms));
  expect(() => editPixelCue(split, split.cues[1]!, { kind: 'move', startMs: 649, durationMs: 650 })).toThrow('空位');
  const moved = editPixelCue(split, split.cues[1]!, { kind: 'move', startMs: 1500, durationMs: 650 });
  expect(draw(moved, 1600)).toEqual(draw(source, 750));
  expect(() => editPixelCue(moved, split.cues[1]!, { kind: 'remove' })).toThrow('已变化');
});

it('只含灯箱的节目也能识别片段边界，加前置空白时灯箱和音乐一起移动', () => {
  const song = parseLinkProject({ ...createEmptyLinkProject('灯箱'), schemaVersion: 5, rundown: [{ id: 's', title: '歌', pixelTrack: track }] }).rundown[0]!;
  expect(contentTimeRange(song, '25')).toEqual({ startMs: 100, endMs: 1300 });
  const shifted = shiftContent(song, 25, '25');
  expect(shifted.pixelTrack?.cues[0]?.startMs).toBe(1100);
  expect(() => shiftContent(song, -25, '25')).toThrow();
});

it('同一个灯效帧内，无论预览和输出先观察到哪一毫秒，颜色都相同', () => {
  const cue = { ...track.cues[0]!, startMs: 107, effect: 'pulse' as const, periodMs: 100 };
  const source = { ...track, cues: [cue] };
  const paint = (raw: number) => {
    const ms = pixelTimelinePosition(raw, '25', 0);
    const data = new Uint8ClampedArray(32);
    renderPixelFrame(source, cue, ms, data); return data;
  };
  expect(paint(120)).toEqual(paint(159));
  expect(paint(160)).not.toEqual(paint(159));
});

it('以联动台发送 MIDI 的帧率和歌曲起点取样，保留任意毫秒起点与丢帧速率', () => {
  // At 25 fps a 79 ms song origin lies 1 ms before absolute frame 2.
  expect([0, 0.9, 1, 40, 41].map(ms => pixelTimelinePosition(ms, '25', 79))).toEqual([0, 0, 1, 1, 41]);
  // A stored 42 ms is the first 24 fps frame. The next boundary is exactly one frame later.
  expect(pixelTimelinePosition(41.6, '24', 42)).toBe(0);
  expect(pixelTimelinePosition(1000 / 24, '24', 42)).toBe(42);
  expect(pixelTimelinePosition(1000, '30', 33)).toBe(1000);
  expect(pixelTimelinePosition(60059, '29.97df', 60060)).toBe(60027);
  expect(pixelTimelinePosition(60060, '29.97df', 60060)).toBe(60060);
});

it('取同一时间码帧上的片段和灯色，暂停后前后定位不积累误差', () => {
  const cue = { ...track.cues[0]!, startMs: 41, durationMs: 80 };
  const song = { ...track, cues: [cue] };
  const pick = (ms: number) => pixelCueAt(song, pixelTimelinePosition(ms, '25', 79))?.id ?? null;
  expect([40, 41, 119, 121, 80, 40].map(pick)).toEqual([null, cue.id, cue.id, null, cue.id, null]);
});

it('视频按源帧定位，倍速、倒放、保持末帧及修剪在预览和节目共用', () => {
  const video = { name: '片头.mp4', sha256: '0'.repeat(64), frames: 4, width: 2, height: 1 };
  const cue = { ...track.cues[0]!, effect: 'solid' as const, video };
  expect([0, 33, 67, 100, 133].map(ms => pixelVideoFrame(cue, ms))).toEqual([0, 1, 2, 3, 0]);
  expect(pixelFrameKey({ ...cue, sourceOffsetMs: 67 }, cue.startMs)).toBe(2);
  expect(pixelVideoFrame({ ...cue, videoSpeed: 2, videoReverse: true }, 33)).toBe(1);
  expect(pixelVideoFrame({ ...cue, videoLoop: false }, 9000)).toBe(3);
  const data = new Uint8ClampedArray(8), rgb = Uint8Array.from([255,0,0, 0,255,0]);
  renderPixelFrame({ width: 2, height: 1, cues: [cue] }, { ...cue, mediaMirrorX: true, brightness: 0.5 }, 100, data, rgb);
  expect([...data]).toEqual([0,128,0,255, 128,0,0,255]);
  expect(() => renderPixelFrame({ width: 2, height: 1, cues: [cue] }, cue, 100, data)).toThrow('缺少当前灯箱视频帧');
  const project = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'song', title: '歌' }] });
  const saved = setPixelTrackCommand('song', { ...track, cues: [cue] }).execute(project);
  expect(saved.schemaVersion).toBe(6);
  expect(parseLinkProject(JSON.parse(serializeLinkProject(saved))).rundown[0]!.pixelTrack!.cues[0]!.video).toEqual(video);
  expect(() => parseLinkProject({ ...saved, schemaVersion: 5 })).toThrow();
});

it('图层位置限定混合范围，一个像素高的图层也不会覆盖相邻行', () => {
  const cue = { ...track.cues[0]!, effect: 'solid' as const, color: '#000000', layers: [
    { ...track.cues[0]!, effect: 'solid' as const, color: '#00ff00', opacity: 1, blend: 'lighten' as const, area: { x: 50, y: 0, width: 50, height: 50 } }
  ] };
  const data = new Uint8ClampedArray(32);
  renderPixelFrame(track, cue, 100, data);
  expect([...data].filter((_, i) => i % 4 === 1)).toEqual([0,0,255,255,0,0,0,0]);
});

it('字幕随节目定位并保留原字形，变向和静止都使用相同的蒙版', () => {
  const caption = { text: '一', color: '#00ff00', width: 2, height: 1, alpha: '/wA=', backwards: false, speed: 1 };
  const cue = { ...track.cues[0]!, startMs: 0, effect: 'solid' as const, color: '#000000', caption };
  const pixels = new Uint8ClampedArray(8), small = { width: 2, height: 1, cues: [cue] };
  renderPixelFrame(small, cue, 0, pixels); expect(pixels[1]).toBe(255);
  renderPixelFrame(small, { ...cue, caption: { ...caption, backwards: true } }, 1000, pixels);
  expect([pixels[1], pixels[5]]).toEqual([0,255]);
  expect(pixelFrameKey({ ...cue, caption: { ...caption, speed: 0 } }, 0)).toBe(-1);
});
it('选中任意毫秒起点时定位到片段实际出现的第一帧', () => {
  const clip = { startMs: 10, durationMs: 100 };
  expect(pixelCueSeekPosition(clip, '25', 79)).toBe(41);
  expect(pixelCueSeekPosition({ startMs: 41, durationMs: 1 }, '25', 79)).toBe(41);
  expect(pixelCueSeekPosition({ startMs: 10, durationMs: 30 }, '25', 79)).toBeNull();
  // At 30 fps the frame sampled as 33 ms is first visible at 34 whole milliseconds.
  expect(pixelCueSeekPosition({ startMs: 33, durationMs: 1 }, '30', 0)).toBe(34);
  for (const rate of ['24', '25', '29.97df', '30'] as const) {
    const position = pixelCueSeekPosition(clip, rate, 60060)!;
    expect(pixelTimelinePosition(position, rate, 60060)).toBeGreaterThanOrEqual(clip.startMs);
    expect(pixelTimelinePosition(position - 1, rate, 60060)).toBeLessThan(clip.startMs);
  }
});
