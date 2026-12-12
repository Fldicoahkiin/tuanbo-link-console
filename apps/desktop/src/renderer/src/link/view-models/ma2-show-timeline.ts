import type { Ma2Catalog, Ma2NativeTimeline, MtcFrameRate } from '@tb/schema';
import { ma2MtcRange, ma2ShowStartTicks } from '@tb/core/link';
import { nativeTimeline, type NativeEntry } from './ma2-native-timeline';

// An existing project can be opened offline. Its event list contains paths and resolved Cue numbers,
// but no empty tracks, button edges or fader levels. Never infer those missing values.
function recordedTracks(entry: NativeEntry): Ma2NativeTimeline {
  type Track = Ma2NativeTimeline['tracks'][number];
  const tracks = new Map<number, Track>();
  for (const event of entry.events) {
    const match = event.path.match(/\/Track:(\d+)\/SubTrack:(\d+)\//);
    const index = Number(match?.[1] ?? 0), subIndex = Number(match?.[2] ?? 0);
    let track = tracks.get(index);
    if (!track) {
      track = { index, executorName: null, executorAddress: [event.executor], attributes: {}, subtracks: [] };
      tracks.set(index, track);
    }
    let sub = track.subtracks.find(value => value.index === subIndex);
    if (!sub) { sub = { index: subIndex, attributes: {}, events: [] }; track.subtracks.push(sub); }
    sub.events.push({ path: event.path, attributes: { time: event.time, command: event.action }, cueAddress: [], cueName: event.name });
  }
  return { index: entry.target - 1, attributes: { offset: entry.offset ?? '', lenght: entry.length ?? '' }, tracks: [...tracks.values()] };
}

export function showTimeline(catalog: Ma2Catalog, rate: MtcFrameRate) {
  const entries = new Map(catalog.entries.map(entry => [entry.target, entry]));
  const offsets = new Map(catalog.songOffsets?.map(item => [item.target, item.offset]));
  const rows = catalog.directory.entries.map(item => {
    const entry = entries.get(item.target);
    const offset = entry?.offset ?? offsets.get(item.target);
    const ticks = offset == null ? null : ma2ShowStartTicks({ offset });
    const start = ticks !== null && Number.isSafeInteger(ticks) ? ticks : null;
    const view = entry && start !== null ? nativeTimeline({ ...entry, nativeTimeline: entry.nativeTimeline ?? recordedTracks(entry) }, rate) : null;
    const times = view?.events ?? [];
    const last = times.reduce((max, point) => Math.max(max, point.at ?? -1), -1);
    const issue = entry?.error || (!view || entry?.eventCount == null || times.length !== entry.eventCount ? '内容没读全' :
      times.some(point => point.at === null || !Number.isSafeInteger(point.at)) ? '有事件的时间无法确认' : '');
    const length = view?.length;
    const known = length != null && Number.isSafeInteger(length);
    const end = start === null || !Number.isSafeInteger(last) ? null : ma2MtcRange({
      target: item.target, offset: String(start), length: known ? String(length) : '0', last: last < 0 ? '' : String(last)
    }).end;
    return { ...item, name: entry?.name || item.name, slot: entry?.slot, start, end, known, issue, view, count: entry?.eventCount,
      events: times, overlap: false };
  }).sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || a.target - b.target);

  // Point out simultaneous time ranges, including nested intervals. This says nothing about which one runs.
  let furthest: (typeof rows)[number] | undefined;
  let span = 1;
  for (const row of rows) {
    if (row.start === null) continue;
    span = Math.max(span, row.start + 1, row.end ?? 0);
    if (row.internal || row.issue || !row.end || row.end <= row.start) continue;
    if (furthest?.end && row.start < furthest.end) { row.overlap = true; furthest.overlap = true; }
    if (!furthest?.end || row.end > furthest.end) furthest = row;
  }
  const events = rows.flatMap(row => row.events.map(point => ({
    row, point, tick: point.at === null || row.start === null ? null : row.start + point.at
  }))).sort((a, b) => (a.tick ?? Infinity) - (b.tick ?? Infinity) || a.row.target - b.row.target);
  return { rows, events, span };
}
export type ShowTimeline = ReturnType<typeof showTimeline>;
