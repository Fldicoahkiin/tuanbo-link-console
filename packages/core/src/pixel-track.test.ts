import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, pixelMaterialFileSchema, pixelTrackSchema, serializeLinkProject, type PixelCue, type PixelTrack } from '@tb/schema';
import { contentTimeRange, shiftContent } from './content-timeline';
import { pixelMusicFrame, editPixelCue, pixelCaptionRect, pixelCueAt, pixelCueSeekPosition, pixelFrameKey, pixelMediaRect, pixelPaintRect, pixelTimelinePosition, pixelVideoFrame, readPixelMaterialFrames, renderPixelFrame, setPixelTrackCommand } from './pixel-track';

const track: PixelTrack = { width: 4, height: 2, cues: [{ id: 'one', name: '追光', startMs: 100, durationMs: 1200,
  color: '#ff0000', secondColor: '#0011ff', periodMs: 400, effect: 'chase' }] };
function frame(ms: number) {
  const pixels = new Uint8ClampedArray(32);
  renderPixelFrame(track, pixelCueAt(track, ms), ms, pixels);
  return [...pixels];
}

describe('节目灯箱', () => {
  it('先叠放右路自己的图层，再将整路结果按推杆比例混到左路，保持旧工程可读', () => {
    const base: PixelCue = { ...track.cues[0]!, effect: 'solid', color: '#ff0000' };
    const blue = { effect: 'solid', color: '#0000ff', secondColor: '#000000', periodMs: 400, blend: 'normal', opacity: 0.5 } as const;
    const child = { ...blue, color: '#00ff00', blend: 'add', opacity: 1 } as const;
    const cue: PixelCue = { ...base, layers: [{ ...blue, mixLayers: [child] }] };
    const values = new Uint8ClampedArray(32);
    renderPixelFrame(track, cue, 100, values);
    expect([...values.slice(0, 4)]).toEqual([128, 128, 128, 255]);
    expect(pixelFrameKey(cue, 230)).toBe(-1);
    expect(pixelFrameKey({ ...cue, layers: [{ ...blue, mixLayers: [{ ...child, effect: 'radar' }] }] }, 230)).toBe(130);
    const file = parseLinkProject({ ...createEmptyLinkProject('灯箱'), schemaVersion: 16, rundown: [{ id: 'song', title: '测试', pixelTrack: { ...track, cues: [cue] } }] });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(file))).rundown[0]?.pixelTrack?.cues[0]).toEqual(cue);
    expect(() => parseLinkProject({ ...file, schemaVersion: 15 })).toThrow('必须使用 schema 16');
  });
  it('图片和视频在同一矩形里取样，允许越界，保留镜像和露出的背景', () => {
    const image = { name: '红阶', width: 4, height: 1, rgba: btoa(String.fromCharCode(...[32, 64, 96, 128].flatMap(r => [r, 0, 0, 255]))) };
    const rgb = Uint8Array.from([32, 64, 96, 128].flatMap(r => [r, 0, 0]));
    const video = { name: '红阶', width: 4, height: 1, frames: 1, sha256: '0'.repeat(64) };
    const rect = { x: -2, y: 1, width: 4, height: 1 };
    const base = { ...track.cues[0]!, effect: 'solid' as const, color: '#090909', mediaRect: rect };
    function reds(cue: PixelCue) {
      const output = new Uint8ClampedArray(32);
      renderPixelFrame(track, cue, 100, output, rgb);
      return [...output].filter((_, index) => index % 4 === 0);
    }
    expect(pixelMediaRect(track, {})).toEqual({ x: 0, y: 0, width: 4, height: 2 });
    expect(reds({ ...base, image })).toEqual([9,9,9,9,96,128,9,9]);
    expect(reds({ ...base, video })).toEqual(reds({ ...base, image }));
    expect(reds({ ...base, video, mediaMirrorX: true, mediaRect: { ...rect, x: 0.5, width: 2 } })).toEqual([9,9,9,9,128,96,9,9]);
  });

  it('在同一画面混合独立文字、图片与视频层，隐藏与顺序也随工程保存', async () => {
    const paint = { effect: 'solid' as const, color: '#000000', secondColor: '#000000', periodMs: 400 };
    const layer = { ...paint, blend: 'normal' as const, opacity: 1 };
    const caption = { text: '白', color: '#ffffff', width: 1, height: 1, alpha: '/w==', speed: 0, backwards: false };
    const video = { name: '绿色', width: 1, height: 1, frames: 2, sha256: '0'.repeat(64) };
    const cue: PixelCue = { ...track.cues[0]!, ...paint, startMs: 0, layers: [
      { ...layer, content: { kind: 'text', caption }, hidden: true },
      { ...layer, content: { kind: 'video', video, videoReverse: true } },
      { ...layer, content: { kind: 'image', image: { name: '红色', width: 1, height: 1, rgba: '/wAA/w==' } }, opacity: 0.5 },
      { ...layer, content: { kind: 'text', caption: { ...caption, color: '#000080' } }, blend: 'add' }
    ] };
    const matrix: PixelTrack = { width: 1, height: 1, cues: [cue] };
    const output = new Uint8ClampedArray(4);
    const videoFrames = await readPixelMaterialFrames(cue, 0, (asset, index) => {
      expect(asset).toBe(video);
      expect(index).toBe(1);
      return Promise.resolve(Uint8Array.of(0, 200, 0));
    });
    renderPixelFrame(matrix, cue, 0, output, videoFrames);
    expect([...output]).toEqual([128, 100, 128, 255]);
    const project = parseLinkProject({ ...createEmptyLinkProject('灯效'), rundown: [{ id: 'song', title: '节目' }] });
    const changed = setPixelTrackCommand('song', matrix).execute(project);
    expect(changed.schemaVersion).toBe(9);
    const reopened = parseLinkProject(JSON.parse(serializeLinkProject(changed)));
    expect(reopened.rundown[0]?.pixelTrack?.cues[0]?.layers).toEqual(cue.layers);
  });

  it('旧媒体旋转后仍在相同的灯珠边界取色', () => {
    const pixels = new Uint8ClampedArray(12);
    const video = { name: '六格', width: 6, height: 1, frames: 1, sha256: '0'.repeat(64) };
    const cue = { ...track.cues[0]!, video, mediaMirrorY: true, mediaRotation: 90 as const };
    renderPixelFrame({ width: 1, height: 3, cues: [cue] }, cue, cue.startMs, pixels, Uint8Array.from([0,1,2,3,4,5].flatMap(r => [r,0,0])));
    expect([pixels[0], pixels[4], pixels[8]]).toEqual([5,3,1]);
  });

  it('画布裁剪不拉伸几何图案，图层在基底外仍可点亮，反复取帧无残影', () => {
    const cue = { ...track.cues[0]!, effect: 'slideX' as const, color: '#ff0000', secondColor: '#000000',
      paintRect: { x: -2, y: 1, width: 4, height: 1 }, layers: [
        { effect: 'solid' as const, periodMs: 100, color: '#800000', secondColor: '#000000', blend: 'normal' as const,
          opacity: 1, paintRect: { x: 2, y: 0, width: 3, height: 1 } }
      ] };
    const buffer = new Uint8ClampedArray(32).fill(255);
    function reds(ms: number) {
      renderPixelFrame(track, cue, ms, buffer);
      expect([...buffer].filter((_, i) => i % 4 === 3)).toEqual(Array(8).fill(255));
      return [...buffer].filter((_, i) => i % 4 === 0);
    }
    expect(reds(100)).toEqual([0,0,128,128,0,0,0,0]);
    expect(reds(300)).toEqual([0,0,128,128,0,255,0,0]);
    expect(reds(100)).toEqual([0,0,128,128,0,0,0,0]);
    expect(pixelPaintRect(track, { ...cue.layers[0]!, paintRect: undefined, area: { x: 50, y: 0, width: 80, height: 50 } }))
      .toEqual({ x: 2, y: 0, width: 2, height: 1 });
  });

  it('排过的字幕使用保存的字形，在所放的位置缩放、滚动和定位', () => {
    const caption = { text: '一', color: '#ffffff', width: 2, height: 1, alpha: '/wA=', speed: 2, backwards: false,
      rect: { x: 1, y: 1, width: 4, height: 1 }, fontFamily: 'FangSong', fontWeight: 'bold' as const, fontStyle: 'italic' as const };
    const cue = { ...track.cues[0]!, startMs: 0, effect: 'solid' as const, color: '#000000', caption };
    const pixels = new Uint8ClampedArray(32);
    function reds(ms: number) {
      renderPixelFrame(track, cue, ms, pixels);
      return [...pixels].filter((_, i) => i % 4 === 0);
    }
    expect(pixelCaptionRect(track, caption, 500)).toEqual({ x: 0, y: 1, width: 4, height: 1 });
    expect(reds(0)).toEqual([0,0,0,0,0,255,255,0]);
    expect(reds(500)).toEqual([0,0,0,0,255,255,0,0]);
    expect(reds(4000)).toEqual(reds(0));
    expect(pixelMaterialFileSchema.parse({ version: 1, material: { name: cue.name, durationMs: 100, periodMs: 100, effect: 'solid', color: '#000000', secondColor: '#ffffff', caption } }).material.caption).toEqual(caption);
  });

  it('自由布局、文字字体和几何效果逐项触发格式保护，未用新内容的灯效仍用原格式', () => {
    const project = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'song', title: '歌' }] });
    const rect = { x: -3, y: 1, width: 4, height: 2 };
    const original = track.cues[0]!;
    const caption = { text: '字', color: '#ffffff', width: 1, height: 1, alpha: '/w==', speed: 0, backwards: false };
    const additions: Partial<PixelCue>[] = [{ mediaRect: rect }, { paintRect: rect }, { caption: { ...caption, rect } },
      { caption: { ...caption, fontFamily: 'SimSun' } }, { caption: { ...caption, fontStyle: 'italic' } },
      { caption: { ...caption, fontWeight: 'bold' } }, { caption: { ...caption, height: 512, alpha: btoa('x'.repeat(512)) } }, { effect: 'fillUp' },
      { layers: [{ effect: 'splitY', periodMs: 1000, color: '#ffffff', secondColor: '#000000', opacity: 1, blend: 'normal' }] }];
    for (const changed of additions) {
      const cue = { ...original, ...changed };
      const saved = setPixelTrackCommand('song', { ...track, cues: [cue] }).execute(project);
      expect(saved.schemaVersion).toBe(8);
      expect(parseLinkProject(JSON.parse(serializeLinkProject(saved))).rundown[0]!.pixelTrack!.cues[0]).toEqual(cue);
      expect(() => parseLinkProject({ ...saved, schemaVersion: 7 })).toThrow('schema 8');
    }
    expect(setPixelTrackCommand('song', { ...track, cues: [{ ...original, caption }] }).execute(project).schemaVersion).toBe(6);
  });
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

it('频谱保留实际音量和音级，静音的节目保持静音', () => {
  const spectrum = Array<number>(1024).fill(0);
  spectrum[19] = 220;
  const music = pixelMusicFrame({ fftSize:2048, spectrum, peaks:[0.25,0.75] },48000)!;
  expect(music.peak).toBe(0.75);
  expect(music.note).toBe(9);
  expect(Math.max(...music.bars)).toBe(220);
  expect(music.bars.filter(value => value > 0)).toHaveLength(1);
  const pixels = new Uint8ClampedArray(4);
  const cue: PixelCue = { ...track.cues[0]!, startMs:0, effect:'levelColor', color:'#ffffff', secondColor:'#000000' };
  renderPixelFrame({width:1,height:1,cues:[]},cue,200,pixels,undefined,0,0,music);
  expect([...pixels]).toEqual([191,191,191,255]);
  renderPixelFrame({width:1,height:1,cues:[]},cue,200,pixels);
  expect([...pixels]).toEqual([0,0,0,255]);
});

it('灯语按拍长闪灯，停在相同时间得到同一帧，单次播放到末尾归黑', () => {
  const pixels = new Uint8ClampedArray(4);
  const cue: PixelCue = { ...track.cues[0]!,startMs:0,effect:'morse',color:'#ff0000',periodMs:100,
    signal:{text:'ET',fadeIn:0,fadeOut:0,loop:false} };
  const values = [50,150,200,350,200,700].map(t => {
    renderPixelFrame({width:1,height:1,cues:[]},cue,t,pixels);
    return pixels[0];
  });
  expect(values).toEqual([255,0,255,255,255,0]);
});

it('触发从实际录入的时刻起效，跳播与重放沿用同一组记录', () => {
  const cue: PixelCue = {...track.cues[0]!,startMs:0,effect:'triggerFlash',periodMs:100,color:'#ffffff',
    triggers:{lengthMs:400,hits:[{atMs:100,pad:0}]} };
  const pixels = new Uint8ClampedArray(4);
  const values = [20,100,150,260,500,20].map(t => {
    renderPixelFrame({width:1,height:1,cues:[]},cue,t,pixels);
    return pixels[0];
  });
  expect(values).toEqual([0,255,128,0,255,0]);
});
