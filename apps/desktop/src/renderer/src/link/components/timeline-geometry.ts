import {
  frameNumberToTimecode,
  IntervalIndex,
  millisecondsToFrameNumber,
  timecodeToMilliseconds
} from '@tb/core/link';
import type { MtcFrameRate } from '@tb/schema';

/** Compile a row once when it first enters view. Pinned parts stay mounted
 * across both scroll axes, in the same DOM order as the document. */
export function trackWindow<T extends { id: string; layerId?: string | undefined }>(
  parts: readonly T[], spanOf: (part: T) => { startMs: number; endMs: number }
): (layerId: string, visible: boolean, left: number, right: number, pins: readonly (string | null | undefined | false)[]) => T[] | undefined {
  const rows = new Map<string, { indices: number[]; spans?: IntervalIndex<number> }>();
  const byId = new Map<string, number>();
  parts.forEach((part, i) => {
    if (!part.layerId) return;
    byId.set(part.id, i);
    const row = rows.get(part.layerId);
    if (row) row.indices.push(i);
    else rows.set(part.layerId, { indices: [i] });
  });
  return (layerId, visible, left, right, pins) => {
    const row = rows.get(layerId);
    if (!row) return undefined;
    const matches = new Set<number>();
    if (visible) {
      const index = row.spans ??= new IntervalIndex(row.indices.map(value => {
        const span = spanOf(parts[value]!);
        return { start: span.startMs, end: span.endMs, value };
      }));
      for (const i of index.between(left, right)) matches.add(i);
    }
    for (const id of pins) {
      if (!id) continue;
      const i = byId.get(id);
      if (i !== undefined && parts[i]!.layerId === layerId) matches.add(i);
    }
    return [...matches].sort((a, b) => a - b).map(i => parts[i]!);
  };
}

export const MIN_TIMELINE_PIXELS_PER_SECOND = 0.001;
export const MAX_TIMELINE_PIXELS_PER_SECOND = 480;
export const DEFAULT_TIMELINE_PIXELS_PER_SECOND = 32;
export const MAX_TIMELINE_TIME_MS = 86_399_000;

const TICK_INTERVALS_MS = [
  100,
  200,
  500,
  1_000,
  2_000,
  5_000,
  10_000,
  15_000,
  30_000,
  60_000,
  120_000,
  300_000,
  600_000,
  900_000,
  1_800_000,
  3_600_000,
  7_200_000,
  10_800_000,
  21_600_000
] as const;

export type TimelineTick = {
  milliseconds: number;
  left: number;
  label: string;
};

export function clampTimelineTime(milliseconds: number, durationMs: number): number {
  return Math.min(Math.max(0, milliseconds), Math.max(0, durationMs));
}

export function snapTimelineTime(milliseconds: number, frameRate: MtcFrameRate): number {
  const frame = millisecondsToFrameNumber(Math.max(0, milliseconds), frameRate);
  return timecodeToMilliseconds(frameNumberToTimecode(frame, frameRate), frameRate);
}

type OrderedPoint = { ms: number; order: number };
const pointIndexes = new WeakMap<readonly number[], OrderedPoint[]>();

/** The press holds immutable edges. Search by time, then restore the original
 * order because ties go to the first point, even for unsorted tracks. */
export function snapPointsNear(points: readonly number[], edges: readonly number[], radius: number): readonly number[] {
  if (points.length < 128) return points;
  let sorted = pointIndexes.get(points);
  if (!sorted) {
    sorted = points.map((ms, order) => ({ ms, order })).sort((a, b) => a.ms - b.ms);
    pointIndexes.set(points, sorted);
  }
  const hits: OrderedPoint[] = [];
  let previousEnd = 0;
  for (const edge of edges) {
    let low = previousEnd, high = sorted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sorted[mid]!.ms < edge - radius) low = mid + 1; else high = mid;
    }
    while (low < sorted.length && sorted[low]!.ms <= edge + radius) hits.push(sorted[low++]!);
    previousEnd = low;
  }
  return hits.sort((a, b) => a.order - b.order).map(hit => hit.ms);
}

export function timelineInteractionTime(
  milliseconds: number,
  durationMs: number,
  frameRate: MtcFrameRate,
  snapEnabled: boolean,
  snapPointsMs: readonly number[] = [],
  snapThresholdMs = 0
): number {
  if (!snapEnabled) return clampTimelineTime(milliseconds, durationMs);
  const frameSnapped = snapTimelineTime(milliseconds, frameRate);
  const closestPoint = snapPointsMs.reduce<{ point: number; distance: number } | null>((closest, point) => {
    const distance = Math.abs(point - milliseconds);
    return closest === null || distance < closest.distance ? { point, distance } : closest;
  }, null);
  const snapped = closestPoint && closestPoint.distance <= snapThresholdMs ? closestPoint.point : frameSnapped;
  return clampTimelineTime(snapped, durationMs);
}

/** Convert both clip edges to candidate start positions without changing its length. */
export function timelineMoveSnapPoints(points: readonly number[], durationMs: number): number[] {
  return [...new Set(points.flatMap((point) => [point, point - durationMs]).filter((point) => point >= 0))];
}

export function editableTimelineDuration(input: {
  referenceAudioDurationMs?: number;
  media: Array<{ startMs: number; durationMs: number; sourceOffsetMs: number; sourceDurationMs?: number }>;
  cues: Array<{ startMs: number; durationMs: number }>;
}): number {
  const mediaEnd = input.media.reduce((end, span) => Math.max(end, span.startMs + span.durationMs), 0);
  const cueEnd = input.cues.reduce((end, span) => Math.max(end, span.startMs + span.durationMs), 0);
  return Math.max(input.referenceAudioDurationMs ?? 0, mediaEnd, cueEnd) || 60_000;
}

export function timelineContentWidth(durationMs: number, pixelsPerSecond: number, viewportWidth: number): number {
  return Math.max(viewportWidth, durationMs / 1_000 * pixelsPerSecond);
}

export function timelineSpanWidth(durationMs: number, pixelsPerSecond: number, minimumWidth = 2): number {
  return Math.max(minimumWidth, durationMs / 1_000 * pixelsPerSecond);
}

export function fitTimelinePixelsPerSecond(durationMs: number, viewportWidth: number): number {
  const fitted = viewportWidth / Math.max(0.001, durationMs / 1_000);
  return Math.min(MAX_TIMELINE_PIXELS_PER_SECOND, Math.max(MIN_TIMELINE_PIXELS_PER_SECOND, fitted));
}

/** Where a time is on the timeline's content, in px: every part of the timeline places by this. */
export function timeToX(milliseconds: number, pixelsPerSecond: number): number {
  return milliseconds / 1_000 * pixelsPerSecond;
}

/** The fewest px between two beat marks drawn: closer ones are left out at this zoom, kept when zoomed in. */
export const BEAT_MARK_GAP_PX = 8;

/**
 * The beat marks to draw (both pages, 0.5.9 E11): the ones in `view` (the scroll block's window, and `margin` px more on
 * each side), at least `BEAT_MARK_GAP_PX` apart, so a song of many hundreds of beats draws at most one mark per 8 px of
 * the window at any zoom. `times` are in time order.
 */
export function beatMarksInView<T>(times: readonly T[], at: (beat: T) => number, pixelsPerSecond: number, view: { left: number; width: number }, margin = 8): T[] {
  const shown: T[] = [];
  let previous = -Infinity;
  for (const beat of times) {
    const x = timeToX(at(beat), pixelsPerSecond);
    if (x < view.left - margin) continue;
    if (x > view.left + view.width + margin) break;
    if (x - previous < BEAT_MARK_GAP_PX) continue;
    shown.push(beat); previous = x;
  }
  return shown;
}

export function timelineTimeFromClientX(input: {
  clientX: number;
  viewportLeft: number;
  scrollLeft: number;
  pixelsPerSecond: number;
  durationMs: number;
}): number {
  const contentX = input.clientX - input.viewportLeft + input.scrollLeft;
  return clampTimelineTime(contentX / input.pixelsPerSecond * 1_000, input.durationMs);
}

/** The time at `clientX` while editing: not held to the song's length, only to a day (a part may be moved past the end). */
export function timelineEditTimeFromClientX(input: { clientX: number; viewportLeft: number; scrollLeft: number; pixelsPerSecond: number }): number {
  return Math.min(MAX_TIMELINE_TIME_MS, Math.max(0, (input.clientX - input.viewportLeft + input.scrollLeft) / input.pixelsPerSecond * 1000));
}

export function chooseTimelineTickInterval(pixelsPerSecond: number): number {
  return TICK_INTERVALS_MS.find((interval) => interval / 1_000 * pixelsPerSecond >= 72)
    ?? TICK_INTERVALS_MS.at(-1)!;
}

export function buildVisibleTimelineTicks(input: {
  durationMs: number;
  pixelsPerSecond: number;
  scrollLeft: number;
  viewportWidth: number;
}): TimelineTick[] {
  const interval = chooseTimelineTickInterval(input.pixelsPerSecond);
  const visibleStartMs = Math.max(0, input.scrollLeft / input.pixelsPerSecond * 1_000 - interval);
  const visibleEndMs = Math.min(
    input.durationMs,
    (input.scrollLeft + input.viewportWidth) / input.pixelsPerSecond * 1_000 + interval
  );
  const first = Math.floor(visibleStartMs / interval) * interval;
  const ticks: TimelineTick[] = [];
  for (let milliseconds = first; milliseconds <= visibleEndMs; milliseconds += interval) {
    ticks.push({
      milliseconds,
      left: milliseconds / 1_000 * input.pixelsPerSecond,
      label: formatTimelineRulerTime(milliseconds, interval)
    });
  }
  return ticks;
}

export function formatTimelineTimecode(milliseconds: number, frameRate: MtcFrameRate, full = false): string {
  const timecode = frameNumberToTimecode(millisecondsToFrameNumber(Math.max(0, milliseconds), frameRate), frameRate);
  const values = [timecode.hours, timecode.minutes, timecode.seconds, timecode.frames]
    .map((value) => String(value).padStart(2, '0'));
  const separator = frameRate === '29.97df' ? ';' : ':';
  const prefix = full || timecode.hours > 0 ? `${values[0]}:${values[1]}:` : timecode.minutes > 0 ? `${values[1]}:` : '';
  return `${prefix}${values[2]}${separator}${values[3]}`;
}

function formatTimelineRulerTime(milliseconds: number, interval: number): string {
  const totalSeconds = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor(totalSeconds % 3_600 / 60);
  const seconds = totalSeconds % 60;
  const prefix = hours > 0 ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:` : minutes > 0 ? `${String(minutes).padStart(2, '0')}:` : '';
  if (interval < 1_000) {
    return `${prefix}${String(seconds).padStart(2, '0')}.${String(Math.floor(milliseconds % 1_000 / 100))}`;
  }
  return `${prefix}${String(seconds).padStart(2, '0')}`;
}
