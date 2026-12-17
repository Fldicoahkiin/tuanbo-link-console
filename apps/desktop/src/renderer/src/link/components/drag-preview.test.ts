import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, type LinkCue, type LinkProject } from '@tb/schema';
import { contentPlaceTaken, contentTrimBounds, playbackFramesPerSecond, resolveTimelineState, type ContentRef } from '@tb/core/link';
import { DragPreview, EDGE_SCROLL_MAX_PX, EdgeScroll, dragTarget, edgeScrollLeft, edgeScrollStep, showsNewTrackAbove, trackLayout, trimFrame, trimPreview, trimTarget, type DragPointer, type DragViewport, type FrameScheduler, type ItemDragSnapshot, type TrackLayout, type TrimSnapshot } from './drag-preview';
import { DragSession, type DragHandle } from './drag-session';
import { snapTimelineTime, timelineInteractionTime, timelineMoveSnapPoints } from './timeline-geometry';
import { timelineLayout } from './timeline-layout';
import { heldSnapPoints, timelineItemDuration, timelineSnapPoints } from './timeline-snap-points';
import { timelineCueSpan } from './TimelineItems';

// The scene of ContentTracks.test.ts: camera a at 2 s and b at 8 s on 轨道 2, the caption from 8 s on 轨道 1, and a
// lighting row between the two tracks; the editor below a 28 px ruler and one sound row.
const at = (seconds: number) => ({ hours: 0, minutes: 0, seconds, frames: 0 });
const camera = (id: string, seconds: number): LinkCue => ({
  id, name: `机位 ${id}`, enabled: true, notes: '', timecode: at(seconds), durationMs: 2_000, layerId: 'cameras',
  actions: [{ id: `${id}-scene`, label: `切到 ${id}`, kind: 'obs.setProgramScene', sceneName: `机位 ${id}` }]
});
const caption: LinkCue = { id: 'caption', name: '字幕', enabled: true, notes: '', timecode: at(8), durationMs: 2_000, layerId: 'sources',
  actions: [{ id: 'caption-show', label: '显示字幕', kind: 'obs.setSceneItemEnabled', sceneName: '机位 a', sourceName: '字幕', enabled: true }] };
function song(): LinkProject {
  return parseLinkProject({ ...createEmptyLinkProject('现场'), playbackSource: 'internal', obsOutputMode: 'scenes', rundown: [{ id: 'song', title: '第三首', enabled: true, notes: '',
    visualLayers: [{ id: 'sources', name: '轨道 1', visible: true, locked: false }, { id: 'cameras', name: '轨道 2', visible: true, locked: false }],
    cues: [camera('a', 2), camera('b', 8), caption] }] });
}

const DURATION_MS = 20_000;
const SNAP = { enabled: true, thresholdMs: 280, beats: [] as readonly number[] };
const VIEWPORT: DragViewport = { left: 200, top: 300, width: 1_000, height: 260, scrollLeft: 150, scrollTop: 40, pixelsPerSecond: 50 };
const LIGHTING_INDEX = 1;

/** The grid as the browser lays it out (timeline-layout.ts), and what lies at a point on screen, as `elementFromPoint`
 * and `closest('[data-visual-layer-id], [data-new-visual-layer]')` found it before E3: the sticky ruler over the
 * top, each row by its CSS order (ReferenceTimeline, ContentTracks, LightingTimeline), the dragged part left out. */
function elementTrack(project: LinkProject, clientX: number, clientY: number): string | null | undefined {
  const item = project.rundown[0]!;
  // The grid's rows: the ruler (28 px), the sound row (76), then the children by CSS `order`: tracks (50 px) at
  // 100 + 100·i, lighting (50) at 50 + 100·laneIndex, the new-track drop (the rest) last. undefined: no track there.
  const children: { order: number; height: number; track: string | null | undefined }[] = [{ order: 0, height: 28, track: undefined }, { order: 0, height: 76, track: undefined },
    ...item.visualLayers.map((layer, index) => ({ order: 100 + index * 100, height: 50, track: layer.id })),
    { order: 50 + LIGHTING_INDEX * 100, height: 50, track: undefined }, { order: 1_000_000, height: Number.POSITIVE_INFINITY, track: null }];
  const rows = children.map((child, index) => ({ ...child, index })).sort((a, b) => a.order - b.order || a.index - b.index);
  if (clientX < VIEWPORT.left || clientX >= VIEWPORT.left + VIEWPORT.width || clientY < VIEWPORT.top || clientY >= VIEWPORT.top + VIEWPORT.height) return undefined;
  const local = clientY - VIEWPORT.top;
  // The ruler is sticky: it covers the viewport's top whatever the scroll.
  if (local < 28) return undefined;
  let top = 0;
  const y = local + VIEWPORT.scrollTop;
  for (const row of rows) {
    if (y >= top && y < top + row.height) return row.track;
    top += row.height;
  }
  return undefined;
}

/** The drag as useTimelineItemDrag worked it out on every move before E3, with `elementFromPoint` for the track. */
function previousDrag(project: LinkProject, ref: ContentRef, originMs: number, grab: { x: number; y: number }, pointer: { x: number; y: number }, playheadMs: number) {
  const item = project.rundown[0]!;
  const timeAt = (x: number): number => Math.min(86_399_000, Math.max(0, (x - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000));
  const grabOffsetMs = timeAt(grab.x) - originMs;
  const moved = Math.hypot(pointer.x - grab.x, pointer.y - grab.y) >= 4;
  const ms = timeAt(pointer.x) - grabOffsetMs;
  const state = resolveTimelineState(project, item, 0);
  const previewMs = moved ? timelineInteractionTime(ms, Math.max(DURATION_MS, ms), project.timebase.frameRate, SNAP.enabled,
    timelineMoveSnapPoints([0, DURATION_MS, ...timelineSnapPoints(state, item.cues, project.timebase.frameRate, playheadMs, ref)], timelineItemDuration({ clips: item.referenceMediaClips, cues: item.cues }, ref)), SNAP.thresholdMs) : originMs;
  const origin = item.cues.find(cue => cue.id === ref.id)?.layerId;
  const element = moved ? elementTrack(project, pointer.x, pointer.y) : undefined;
  const targetLayerId = element === undefined ? origin : element;
  const dropAbove = moved && typeof targetLayerId === 'string' && contentPlaceTaken(project, 'song', ref, previewMs, targetLayerId);
  return { previewMs, targetLayerId, dropAbove };
}

function snapshotFor(project: LinkProject, ref: ContentRef, originMs: number, grab: { x: number; y: number }): ItemDragSnapshot {
  const item = project.rundown[0]!;
  const layout = timelineLayout({ layers: item.visualLayers, referenceAudio: null, lighting: { document: { markers: [], tracks: [], laneIndex: LIGHTING_INDEX } } }, 2_000, 50, 50);
  const state = resolveTimelineState(project, item, 0);
  const cue = item.cues.find(entry => entry.id === ref.id)!;
  return {
    viewport: VIEWPORT, layout: trackLayout(item.visualLayers, layout.visualTracks), frameRate: project.timebase.frameRate, durationMs: DURATION_MS,
    snap: { ...SNAP, before: [0, DURATION_MS, 0], after: timelineSnapPoints(state, item.cues, project.timebase.frameRate, undefined, ref).slice(1) },
    placeTaken: (part, startMs, layerId) => contentPlaceTaken(project, 'song', part, startMs, layerId), ref, originMs, itemDurationMs: cue.durationMs ?? 0,
    grabOffsetMs: (grab.x - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000 - originMs,
    startClientX: grab.x, startClientY: grab.y, originLayerId: cue.layerId, layerMovable: true
  };
}

describe('拖动的落点：按帧算的和以前每次移动都算的一样', () => {
  const project = song();
  const ref = { kind: 'cue', id: 'b' } as const;
  const originMs = timelineCueSpan(project.rundown[0]!.cues[1]!, project.timebase.frameRate)!.startMs;
  // Camera b drawn at 8 s: x = 200 + 8·50 − 150 = 450; its track 轨道 2 below the ruler (28), the sound row (76), 轨道 1 (50) and lighting (50).
  const grab = { x: 460, y: 300 - 40 + 28 + 76 + 50 + 50 + 20 };

  it('密集且乱序的片段边缘和节拍，首尾吸附与全量搜索相同', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const after = Array.from({ length: 5000 }, (_, i) => (i * 3911 % 5000) * 7);
    const beats = after.map(ms => ms + 2.5);
    snapshot.snap = { ...snapshot.snap, after, beats };
    const all = timelineMoveSnapPoints([...snapshot.snap.before, 7123, ...after, ...beats], snapshot.itemDurationMs);
    for (let x = 207; x < 1200; x += 11) {
      const ms = (x - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000 - snapshot.grabOffsetMs;
      const full = timelineInteractionTime(ms, Math.max(snapshot.durationMs, ms), snapshot.frameRate, true, all, snapshot.snap.thresholdMs);
      expect(dragTarget(snapshot, { clientX: x, clientY: grab.y, moved: true, playheadMs: 7123 }).startMs).toBe(full);
    }
  });

  it('整片指针位置上：目标轨道、时间、“放到上方新轨道”都和以前一样', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    let compared = 0;
    for (let y = 280; y <= 580; y += 7) for (let x = 180; x <= 1_220; x += 37) for (const playheadMs of [0, 6_120]) {
      const before = previousDrag(project, ref, originMs, grab, { x, y }, playheadMs);
      const moved = Math.hypot(x - grab.x, y - grab.y) >= 4;
      const now = dragTarget(snapshot, { clientX: x, clientY: y, moved, playheadMs });
      expect({ at: [x, y, playheadMs], startMs: now.startMs, layerId: now.layerId, taken: now.taken })
        .toEqual({ at: [x, y, playheadMs], startMs: before.previewMs, layerId: before.targetLayerId, taken: before.dropAbove });
      compared += 1;
    }
    expect(compared).toBeGreaterThan(1_000);
  });

  it('具体几处：拖到轨道 1 的字幕上要新建轨道，拖到下面的空白新建时间线，拖到灯光行和标尺上留在原轨道', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const sourcesY = 300 - 40 + 28 + 76 + 20, lightingY = sourcesY + 50, newY = 300 - 40 + 28 + 76 + 50 + 50 + 50 + 4;
    const onCaption = dragTarget(snapshot, { clientX: grab.x, clientY: sourcesY, moved: true, playheadMs: 0 });
    expect(onCaption).toMatchObject({ layerId: 'sources', taken: true, startMs: 8_000 });
    expect(dragTarget(snapshot, { clientX: grab.x + 300, clientY: newY, moved: true, playheadMs: 0 }).layerId).toBeNull();
    expect(dragTarget(snapshot, { clientX: grab.x, clientY: lightingY, moved: true, playheadMs: 0 }).layerId).toBe('cameras');
    expect(dragTarget(snapshot, { clientX: grab.x, clientY: 310, moved: true, playheadMs: 0 }).layerId).toBe('cameras');
    // Over the track headings left of the viewport: no track, as before.
    expect(dragTarget(snapshot, { clientX: 150, clientY: sourcesY, moved: true, playheadMs: 0 }).layerId).toBe('cameras');
  });

  it('吸到 A 的尾巴时有吸附线，没动够 4 像素就留在原处', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    // b moved so its start meets a's end at 4 s: 4 s earlier is 200 px left.
    const snapped = dragTarget(snapshot, { clientX: grab.x - 205, clientY: grab.y, moved: true, playheadMs: 0 });
    expect(snapped.startMs).toBe(4_000);
    expect(snapped.snapMs).toBe(4_000);
    expect(dragTarget(snapshot, { clientX: grab.x + 2, clientY: grab.y, moved: false, playheadMs: 0 })).toMatchObject({ moved: false, startMs: originMs, layerId: 'cameras', snapMs: undefined });
  });

  it('修剪：按帧算的边和以前一样，3 像素以内不动', () => {
    const item = project.rundown[0]!;
    const state = resolveTimelineState(project, item, 0);
    const trim = { viewport: VIEWPORT, frameRate: project.timebase.frameRate, snap: { ...SNAP, ...heldSnapPoints(state, item.cues, project.timebase.frameRate, ref) },
      edge: 'end' as const, startClientX: 550, originPointerMs: (550 - 200 + 150) / 50 * 1000, originStartMs: 8_000, originDurationMs: 2_000,
      bounds: contentTrimBounds(project, 'song', ref) };
    const span = { startMs: 8_000, durationMs: 2_000 };
    expect(trimTarget(trim, 552, 0, span)).toBe(span);
    expect(trimTarget(trim, 650, 0, span)).toEqual({ startMs: 8_000, durationMs: 4_000 });
  });

  it('修剪的吸附：别的片段的边和播放头都吸，和以前每次移动都问一遍的一样', () => {
    const item = project.rundown[0]!;
    const state = resolveTimelineState(project, item, 0);
    const frameRate = project.timebase.frameRate;
    // Camera a (2 s to 4 s) trimmed at its end; camera b starts at 8 s on the same track, the caption at 8 s on the other.
    const held = { kind: 'cue', id: 'a' } as const;
    const timeAt = (x: number): number => Math.min(86_399_000, Math.max(0, (x - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000));
    const startClientX = 250; // a's end at 4 s: 200 + 4·50 − 150
    // The snap points as ContentTracks takes them at the press (heldSnapPoints), the playhead put back in each frame.
    const trim = { viewport: VIEWPORT, frameRate, snap: { ...SNAP, ...heldSnapPoints(state, item.cues, frameRate, held) }, edge: 'end' as const, startClientX,
      originPointerMs: timeAt(startClientX), originStartMs: 2_000, originDurationMs: 2_000, bounds: contentTrimBounds(project, 'song', held) };
    const span = { startMs: 2_000, durationMs: 2_000 };
    let compared = 0;
    for (let x = 200; x <= 520; x += 3) for (const playheadMs of [0, 6_120]) {
      if (Math.abs(x - startClientX) < 3) continue;
      // Before E3 every move asked for the whole list, the playhead in it (useContentTrim `resolve`).
      const edgeMs = timelineInteractionTime(4_000 + timeAt(x) - timeAt(startClientX), 86_399_000, frameRate, SNAP.enabled,
        timelineSnapPoints(state, item.cues, frameRate, playheadMs, held), SNAP.thresholdMs);
      expect({ at: [x, playheadMs], ...trimTarget(trim, x, playheadMs, span) }).toEqual({ at: [x, playheadMs], ...trimPreview(trim, edgeMs, 1_000 / playbackFramesPerSecond(frameRate)) });
      compared += 1;
    }
    expect(compared).toBeGreaterThan(150);
    // 7.9 s is within the snap distance of camera b's start (8 s) and of nothing else: the edge lands on b's start.
    expect(trimTarget(trim, 200 + 7.9 * 50 - 150, 0, span)).toEqual({ startMs: 2_000, durationMs: 6_000 });
    // 6.05 s with the playhead at 6.12 s: the edge lands on the playhead.
    expect(trimTarget(trim, 200 + 6.05 * 50 - 150, 6_120, span)).toEqual({ startMs: 2_000, durationMs: 4_120 });
  });

  it('吸附到歌的节拍（E12）：拖动和修剪都吸快照里的节拍；关掉吸附或这首歌没有节拍就不吸', () => {
    // b dragged so it starts at 13.45 s, near nothing of the timeline's own; a beat at 13.5 s.
    const x = 200 + (13.45 + 0.2) * 50 - 150; // the grab is 0.2 s into b
    const plain = snapshotFor(project, ref, originMs, grab);
    const withBeats: ItemDragSnapshot = { ...plain, snap: { ...plain.snap, beats: [13_500] } };
    const pointer = { clientX: x, clientY: grab.y, moved: true, playheadMs: 0 };
    expect(dragTarget(withBeats, pointer).startMs).toBe(13_500);
    expect(dragTarget(plain, pointer).startMs).not.toBe(13_500);
    expect(dragTarget({ ...withBeats, snap: { ...withBeats.snap, enabled: false } }, pointer).startMs).not.toBe(13_500);
    // b's end meeting a beat at 17 s snaps too: b starts at 15 s.
    expect(dragTarget({ ...plain, snap: { ...plain.snap, beats: [17_000] } }, { ...pointer, clientX: 200 + (14.95 + 0.2) * 50 - 150 }).startMs).toBe(15_000);

    // Camera a (2 s to 4 s) trimmed at its end to 6.45 s; a beat at 6.5 s.
    const item = project.rundown[0]!, frameRate = project.timebase.frameRate, held = { kind: 'cue', id: 'a' } as const;
    const state = resolveTimelineState(project, item, 0);
    const startClientX = 250, timeAt = (clientX: number): number => (clientX - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000;
    const trim = { viewport: VIEWPORT, frameRate, snap: { ...SNAP, ...heldSnapPoints(state, item.cues, frameRate, held), beats: [6_500] }, edge: 'end' as const, startClientX,
      originPointerMs: timeAt(startClientX), originStartMs: 2_000, originDurationMs: 2_000, bounds: contentTrimBounds(project, 'song', held) };
    const span = { startMs: 2_000, durationMs: 2_000 }, edgeX = 200 + 6.45 * 50 - 150;
    expect(trimTarget(trim, edgeX, 0, span)).toEqual({ startMs: 2_000, durationMs: 4_500 });
    expect(trimTarget({ ...trim, snap: { ...trim.snap, beats: [] } }, edgeX, 0, span).durationMs).not.toBe(4_500);
    // The timeline's own points still win a tie with a beat: camera b's start at 8 s.
    expect(trimTarget({ ...trim, snap: { ...trim.snap, beats: [7_840] } }, 200 + 7.92 * 50 - 150, 0, span)).toEqual({ startMs: 2_000, durationMs: 6_000 });
  });
});

/** Frames a test runs by hand. */
function testFrames(): FrameScheduler & { run: () => void; waiting: () => number } {
  let queue = new Map<number, () => void>(), next = 1;
  return {
    request: (draw) => { queue.set(next, draw); return next++; },
    cancel: (frame) => { queue.delete(frame); },
    run: () => { const due = queue; queue = new Map(); for (const draw of due.values()) draw(); },
    waiting: () => queue.size
  };
}

function preview(frames: FrameScheduler, alive = { value: true }) {
  const worked: number[] = [], painted: number[] = [], told: number[] = [];
  let restored = 0;
  const drag = new DragPreview<number, number>({
    target: (x) => { worked.push(x); return Math.floor(x / 10); },
    alive: () => alive.value,
    paint: (result) => { painted.push(result); },
    restore: () => { restored += 1; },
    drawn: (result) => String(result),
    changed: (result) => { told.push(result); }
  }, 0, frames);
  return { drag, worked, painted, told, restored: () => restored };
}

describe('按帧合并', () => {
  it('一帧里移动几次只算一次，用最后一次的位置；结果没变不通知 React', () => {
    const frames = testFrames();
    const { drag, worked, painted, told } = preview(frames);
    drag.move(3); drag.move(5); drag.move(8);
    expect(frames.waiting()).toBe(1);
    expect(worked).toEqual([]);
    frames.run();
    expect(worked).toEqual([8]);
    expect(painted).toEqual([0]);
    expect(told).toEqual([]);
    drag.move(14); drag.move(27); frames.run();
    expect(worked).toEqual([8, 27]);
    expect(told).toEqual([2]);
  });

  it('松手时不等这一帧，用松手的位置马上算，之后不再写', () => {
    const frames = testFrames();
    const { drag, worked, painted, restored } = preview(frames);
    drag.move(12); drag.move(31);
    expect(drag.release(33)).toBe(3);
    expect(worked).toEqual([33]);
    expect(frames.waiting()).toBe(0);
    expect(restored()).toBe(1);
    drag.move(50); frames.run();
    expect(painted).toEqual([]);
  });

  it('被拖的东西没了：这一帧不再写，松手也不发命令', () => {
    const frames = testFrames();
    const alive = { value: true };
    const { drag, painted, restored } = preview(frames, alive);
    drag.move(12); frames.run();
    alive.value = false;
    drag.move(40); frames.run();
    expect(painted).toEqual([1]);
    expect(restored()).toBe(1);
    expect(drag.release(40)).toBeNull();
  });

  it('按 Esc 取消拖动以后不再写样式（DragSession 经按键路由取消，通知结束）', () => {
    const frames = testFrames();
    const { drag, painted, restored } = preview(frames);
    const router: { escape: (() => void) | null } = { escape: null };
    const view = { addEventListener: (): void => undefined, removeEventListener: (): void => undefined };
    const session = new DragSession<number>(view, (value) => { if (value === null) drag.stop(); }, { beginDrag: (entry) => { router.escape = entry.escape; return () => undefined; } });
    const handle: DragHandle = { setPointerCapture: () => undefined, hasPointerCapture: () => true, contains: () => true };
    session.begin(handle, 1, 0);
    drag.move(25);
    router.escape?.();
    frames.run();
    drag.move(40); frames.run();
    expect(painted).toEqual([]);
    expect(restored()).toBe(1);
    expect(drag.release(40)).toBeNull();
  });
});

it('轨道的位置从布局算：灯光行插在中间，标尺盖住视口顶部', () => {
  const layout: TrackLayout = trackLayout([{ id: 'a', locked: false }, { id: 'b', locked: true }], { start: 104, lightingIndex: 1, lightingHeight: 72, coveredTop: 28 });
  expect(layout.bands).toEqual([{ layerId: 'a', top: 104, bottom: 154, locked: false }, { layerId: 'b', top: 226, bottom: 276, locked: true }]);
  expect(layout.newTrackTop).toBe(276);
});

describe('剪映式吸附和拖动提示（E12）', () => {
  const project = song();
  const ref = { kind: 'cue', id: 'b' } as const;
  const originMs = timelineCueSpan(project.rundown[0]!.cues[1]!, project.timebase.frameRate)!.startMs;
  const grab = { x: 460, y: 300 - 40 + 28 + 76 + 50 + 50 + 20 };
  const frameRate = project.timebase.frameRate;
  /** The pointer x that puts b's start at `seconds` (the grab is 0.2 s into b). */
  const startAt = (seconds: number): number => 200 + (seconds + 0.2) * 50 - 150;
  const at = (snapshot: ItemDragSnapshot, x: number, extra: Partial<DragPointer> = {}) => dragTarget(snapshot, { clientX: x, clientY: grab.y, moved: true, playheadMs: 0, ...extra });
  /** Camera `held` (2 s to 4 s) trimmed at its end, pressed there. */
  const trimSnapshot = (held: ContentRef, beats: readonly number[] = []): TrimSnapshot => {
    const item = project.rundown[0]!, state = resolveTimelineState(project, item, 0);
    const timeAt = (x: number): number => (x - VIEWPORT.left + VIEWPORT.scrollLeft) / VIEWPORT.pixelsPerSecond * 1000;
    return { viewport: VIEWPORT, frameRate, snap: { ...SNAP, ...heldSnapPoints(state, item.cues, frameRate, held), beats }, edge: 'end', startClientX: 250,
      originPointerMs: timeAt(250), originStartMs: 2_000, originDurationMs: 2_000, bounds: contentTrimBounds(project, 'song', held) };
  };
  const a = { kind: 'cue', id: 'a' } as const;

  it('吸附关掉时只按帧取整，不吸片段边', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const x = startAt(4.114); // near a's end (4 s), off a frame
    expect(at(snapshot, x).startMs).toBe(4_000);
    const off = at({ ...snapshot, snap: { ...snapshot.snap, enabled: false } }, x);
    expect(off.startMs).toBe(snapTimelineTime(4_114, frameRate));
    expect(off.startMs).not.toBe(4_114);
    expect(off.guide).toBeUndefined();
    const trim = trimSnapshot(a);
    const edgeX = 200 + 7.914 * 50 - 150;
    expect(trimFrame({ ...trim, snap: { ...trim.snap, enabled: false } }, { clientX: edgeX }, 0)?.durationMs).toBe(snapTimelineTime(7_914, frameRate) - 2_000);
  });

  it('按住 Alt 这一下不吸，只按帧取整；松开 Alt 下一下又吸', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const x = startAt(4.114);
    const free = at(snapshot, x, { free: true });
    expect(free.startMs).toBe(snapTimelineTime(4_114, frameRate));
    expect(free.guide).toBeUndefined();
    expect(at(snapshot, x, { free: false }).startMs).toBe(4_000);
    // The trim the same: a's end dragged to 7.9 s, near b's start (8 s).
    const trim = trimSnapshot(a);
    const edgeX = 200 + 7.914 * 50 - 150;
    expect(trimFrame(trim, { clientX: edgeX, free: true }, 0)).toMatchObject({ durationMs: snapTimelineTime(7_914, frameRate) - 2_000, guide: undefined });
    expect(trimFrame(trim, { clientX: edgeX, free: false }, 0)).toMatchObject({ durationMs: 6_000, guide: { atMs: 8_000, kind: 'edge' } });
  });

  it('播放中不吸播放头，停着吸', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const x = startAt(11.9); // b would end at 13.9 s: nothing of the timeline's own near; the playhead at 12 s
    expect(at(snapshot, x, { playheadMs: 12_000 })).toMatchObject({ startMs: 12_000, guide: { atMs: 12_000, kind: 'edge' } });
    const playing = at(snapshot, x, { playheadMs: null });
    expect(playing.startMs).toBe(snapTimelineTime(11_900, frameRate));
    expect(playing.guide).toBeUndefined();
    const trim = trimSnapshot(a);
    const edgeX = 200 + 6.05 * 50 - 150;
    expect(trimFrame(trim, { clientX: edgeX }, 6_120)?.durationMs).toBe(4_120);
    expect(trimFrame(trim, { clientX: edgeX }, null)?.durationMs).not.toBe(4_120);
  });

  it('吸到节拍和吸到片段边，线的种类不同；修剪碰到旁边的片段停住', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    expect(at(snapshot, startAt(4.1)).guide).toEqual({ atMs: 4_000, kind: 'edge' });
    const beats = { ...snapshot, snap: { ...snapshot.snap, beats: [13_500] } };
    expect(at(beats, startAt(13.45))).toMatchObject({ startMs: 13_500, snapMs: undefined, guide: { atMs: 13_500, kind: 'beat' } });
    const trim = trimSnapshot(a, [6_500]);
    expect(trimFrame(trim, { clientX: 200 + 6.45 * 50 - 150 }, 0)).toEqual({ startMs: 2_000, durationMs: 4_500, guide: { atMs: 6_500, kind: 'beat' }, stopped: false });
    // Dragged past b's start (8 s): the edge stops there and says so; no guide.
    expect(trimFrame(trim, { clientX: 200 + 9.5 * 50 - 150 }, 0)).toEqual({ startMs: 2_000, durationMs: 6_000, guide: undefined, stopped: true });
    expect(trimFrame(trim, { clientX: 251 }, 0)).toBeNull();
  });

  it('「放到新轨道」只在 dragTarget 给出被占、要放到上方新轨道的那条轨道上出现', () => {
    const snapshot = snapshotFor(project, ref, originMs, grab);
    const sourcesY = 300 - 40 + 28 + 76 + 20;
    const onCaption = dragTarget(snapshot, { clientX: grab.x, clientY: sourcesY, moved: true, playheadMs: 0 });
    expect(onCaption.taken).toBe(true);
    expect(showsNewTrackAbove(onCaption, 'sources')).toBe(true);
    expect(showsNewTrackAbove(onCaption, 'cameras')).toBe(false);
    const clear = dragTarget(snapshot, { clientX: grab.x + 300, clientY: sourcesY, moved: true, playheadMs: 0 });
    expect(clear.taken).toBe(false);
    expect(showsNewTrackAbove(clear, 'sources')).toBe(false);
    expect(showsNewTrackAbove({ ...onCaption, moved: false }, 'sources')).toBe(false);
    expect(showsNewTrackAbove(undefined, 'sources')).toBe(false);
  });

  it('拖到边缘 48 像素以内自动滚动：越近越快，不超过时间线两端，滚的时候报告在动', () => {
    const viewport = { left: 200, width: 1_000 };
    expect(edgeScrollStep(viewport, 700)).toBe(0);
    expect(edgeScrollStep(viewport, 200 + 48)).toBe(0);
    expect(edgeScrollStep(viewport, 200 + 47)).toBe(-1);
    expect(edgeScrollStep(viewport, 200 + 24)).toBe(-12);
    expect(edgeScrollStep(viewport, 200)).toBe(-EDGE_SCROLL_MAX_PX);
    expect(edgeScrollStep(viewport, 100)).toBe(-EDGE_SCROLL_MAX_PX); // past the edge, over the track headings
    expect(edgeScrollStep(viewport, 1_200 - 10)).toBe(19);
    expect(edgeScrollStep(viewport, 1_300)).toBe(EDGE_SCROLL_MAX_PX);
    expect(edgeScrollLeft(10, -24, 500)).toBe(0);
    expect(edgeScrollLeft(490, 24, 500)).toBe(500);

    const frames = testFrames();
    let left = 450, reports = 0;
    const scroller = new EdgeScroll({ read: () => left, max: () => 500, to: next => { left = next; } }, frames, { moved: () => { reports += 1; } });
    scroller.follow(1_200, viewport);
    frames.run(); expect(left).toBe(474);
    frames.run(); expect(left).toBe(498);
    frames.run(); expect(left).toBe(500); // held at the end
    frames.run(); expect(frames.waiting()).toBe(0);
    expect(reports).toBe(3);
    scroller.follow(700, viewport);
    expect(frames.waiting()).toBe(0);
    scroller.follow(200, viewport); frames.run();
    expect(left).toBe(476);
    scroller.stop();
    expect(frames.waiting()).toBe(0);
  });
});


it('VJ 和编辑器共用节目的时间尺与音轨，画面落点从两条音轨下方开始', () => {
  const layout = timelineLayout({ workspaceMode: 'stage', audioEditor: { tracks: [{ id: "a" }, { id: "b" }] },
    layers: [{ id: "v" }], referenceAudio: { durationMs: 40_000 } }, 1000, 50, 50);
  expect(layout.order).toEqual(['a:a', 'a:b', 'v:v']);
  expect(layout.visualTracks.start).toBe(layout.audioTop + 2 * 76);
  expect(layout.contentStyle.gridTemplateRows).toBe('28px 76px 76px 50px minmax(90px, 1fr)');
  expect(layout.headingStyle.gridTemplateRows).toBe(layout.contentStyle.gridTemplateRows);
});
