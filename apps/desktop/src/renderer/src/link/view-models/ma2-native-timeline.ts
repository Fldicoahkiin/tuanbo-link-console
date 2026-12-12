import { formatMtcOffset, MA2_FRAME_MS } from '@tb/core/link';
import type { Ma2Catalog, Ma2NativeTimeline, MtcFrameRate } from '@tb/schema';

export type NativeEntry = Ma2Catalog['entries'][number];
type SubTrack = Ma2NativeTimeline['tracks'][number]['subtracks'][number];
function ticks(value: string | undefined): number | null {
  return value && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : null;
}
export function nativeClock(value: number | null, rate: MtcFrameRate) {
  if (value === null) return '—';
  return value >= 24 * 3600 * 30 ? (value / 30).toFixed(3) + ' 秒' : formatMtcOffset(value * MA2_FRAME_MS, rate);
}

export function nativeTimeline(entry: NativeEntry, rate: MtcFrameRate) {
  const native = entry.nativeTimeline;
  const start = ticks(native?.attributes.offset ?? '0');
  const length = ticks(native?.attributes.lenght ?? native?.attributes.length);
  const resolved = new Map(entry.events.map(event => [event.path, event]));
  let end = length ?? 0;
  const lanes = (native?.tracks ?? []).flatMap(track => {
    const address = track.executorAddress;
    const executor = address.length === 4 ? address.slice(2).join('.') : address.join('/');
    const subs: (SubTrack | null)[] = track.subtracks.length ? track.subtracks : [null];
    return subs.map(sub => {
      const id = String(track.index + 1) + (sub ? '.' + (sub.index + 1) : '');
      const points = (sub?.events ?? []).map(event => {
        const read = resolved.get(event.path);
        const at = ticks(event.attributes.time ?? '0');
        if (at !== null) end = Math.max(end, at);
        const pressed = event.attributes.pressed;
        const key = pressed === 'true' || pressed === '1' ? '按下' : pressed === 'false' || pressed === '0' ? '松开' : '';
        const level = event.attributes.fader_level;
        const command = event.attributes.command || sub?.attributes.fader_command || '未知动作';
        const action = [command, key, level === undefined ? '' : '推杆 ' + level].filter(Boolean).join(' · ');
        const cue = read?.cue ? '序列 ' + read.cue.replace(' / ', ' · Cue ') :
          event.cueAddress.length === 3 && event.cueAddress[0] === '1' ? '序列 ' + event.cueAddress[1] + ' · 步索引 ' + event.cueAddress[2] :
          event.cueAddress.length ? '控台引用 ' + event.cueAddress.join('/') : '';
        const name = [cue, read?.name, event.cueName !== read?.name ? event.cueName : ''].filter(Boolean).join(' · ');
        return { id, event, at, action, name, executor, level, relative: nativeClock(at, rate),
          absolute: nativeClock(start === null || at === null ? null : start + at, rate),
          beyond: at !== null && length !== null && at > length };
      }).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
      const muted = [track.attributes.muted, sub?.attributes.muted].some(value => value === 'true' || value === '1');
      return { id, track, sub, executor, points, muted };
    });
  });
  const events = lanes.flatMap(lane => lane.points).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return { start, length, end, lanes, events, rate };
}
export type NativeView = ReturnType<typeof nativeTimeline>;
