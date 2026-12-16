import { ma2LabelSchema, parseLinkProject, type LinkProject, type Ma2TimecodePreview, type Ma2TimecodeRanges } from '@tb/schema';
import { ma2TimelineUsers } from './ma2-pairing-state';
import type { LinkCommand } from './link-command';
import { programTimeOrigin } from './ma2-time-origin';
import { sameMtcStart } from './ma2-program-matching';
import { checkMa2MtcStart, ma2MtcRange, ma2MtcSeparation } from './ma2-mtc-selection';
import { MA2_SONG_TIMECODE_SLOT, ma2MtcGapTicks, readSongMtcStart } from './mtc-start';
import { formatMtcStart, parseMtcStart } from './mtc-timecode';
import { songDurationMs } from './audio-edit';

export function ma2TimelineOwner(project: LinkProject, target: number) {
  return ma2TimelineUsers(project, target)[0];
}

function checkSongStart(project: LinkProject, ownerId: string | undefined, startMs: number): void {
  const other = ownerId && project.rundown.find(item => item.id !== ownerId && (item.playback || item.p1Media) && sameMtcStart(programTimeOrigin(item), startMs * 30 / 1000));
  if (other) throw new Error(`起始码与节目「${other.title}」重复，请使用不同的起始码`);
}

export function checkMa2TimelineStart(project: LinkProject, ranges: Ma2TimecodeRanges, target: number, startMs: number): void {
  const owner = ma2TimelineOwner(project, target);
  checkSongStart(project, owner?.id, startMs);
  const planned = owner?.lighting?.timelineDestination?.timecode === target && !owner.lighting.consoleSong?.timecode;
  const duration = owner?.referenceAudio ? songDurationMs(owner.referenceAudio) : 0;
  const interval = checkMa2MtcStart(ranges.entries, target, startMs, duration, planned, ranges.afterRollSeconds);
  const slots = new Map(ranges.entries.map(entry => [entry.target, entry.slot]));
  const slot = slots.get(target) ?? MA2_SONG_TIMECODE_SLOT;
  for (const { song, start, end } of otherSongIntervals(project, slots, slot, owner?.id)) {
    const gap = ma2MtcSeparation(interval, { start, end });
    if (gap >= 0 && slot === MA2_SONG_TIMECODE_SLOT && gap < ma2MtcGapTicks(ranges.afterRollSeconds)) throw new Error(`与节目「${song.title}」至少需要间隔 ${ma2MtcGapTicks(ranges.afterRollSeconds) / 30} 秒`);
    if (gap < 0) throw new Error(`这个时段已分给节目「${song.title}」，请输入其他起始码`);
  }
}

function* otherSongIntervals(project: LinkProject, slots: Map<number, string>, slot: string, owner?: string) {
  for (const song of project.rundown) {
    if (song.id === owner || !song.referenceAudio) continue;
    const target = song.lighting?.consoleSong?.timecode?.number ?? song.lighting?.timelineDestination?.timecode ?? song.lighting?.ma2Bindings?.[0]?.timecode;
    if ((target && slots.get(target) || MA2_SONG_TIMECODE_SLOT) !== slot) continue;
    const reading = readSongMtcStart(song);
    if (reading.state !== 'set') continue;
    const start = Math.round(reading.startMs * 30 / 1000);
    yield { timecode: target ?? 0, song, start, end: start + Math.ceil(songDurationMs(song.referenceAudio) * 30 / 1000) };
  }
}

/** Offer the next gap in this slot. Revalidate the exact text the operator can save. */
export function suggestMa2TimelineStart(project: LinkProject, ranges: Ma2TimecodeRanges, target: number): string | null {
  const current = ranges.entries.find(row => row.target === target && !row.internal);
  if (!current) return null;
  const owner = ma2TimelineOwner(project, target);
  const { start, end } = ma2MtcRange(current);
  const duration = Math.max(1, end - start, owner?.referenceAudio ? Math.ceil(songDurationMs(owner.referenceAudio) * 30 / 1000) : 0);
  const gap = current.slot === MA2_SONG_TIMECODE_SLOT ? ma2MtcGapTicks(ranges.afterRollSeconds) : 0;
  const occupied = ranges.entries.filter(row => !row.internal && row.target !== target && row.slot === current.slot && row.last !== '').map(ma2MtcRange);
  const slots = new Map(ranges.entries.map(row => [row.target, row.slot]));
  for (const other of otherSongIntervals(project, slots, current.slot, owner?.id)) occupied.push(other);
  let at = Math.floor(start / 30) * 30 + 30;
  for (const other of occupied.sort((a, b) => a.start - b.start)) {
    if (at + duration + gap <= other.start) break;
    at = Math.max(at, Math.ceil((other.end + gap) / 30) * 30);
  }
  if (at + duration >= 86400 * 30) return null;
  const rate = project.timebase.frameRate;
  const text = formatMtcStart(at * 1000 / 30, rate);
  checkMa2TimelineStart(project, ranges, target, parseMtcStart(text, rate));
  return text;
}

/** Keep the earliest occupant (lowest number on ties). Search around ALL unmodified
 * timelines, so resolving one pair cannot displace an unrelated later song. */
export function planMa2TimelineMoves(project: LinkProject, ranges: Ma2TimecodeRanges) {
  const working = structuredClone(ranges);
  const ordered = working.entries.filter(row => !row.internal && /^TC Slot [1-8]$/.test(row.slot) && row.last !== '')
    .sort((a, b) => a.slot.localeCompare(b.slot) || Number(a.offset) - Number(b.offset) || a.target - b.target);
  const moves: { target: number; name: string; before: number; startMs: number; song?: string }[] = [];
  const ends = new Map<string, number>();
  for (const row of ordered) {
    const { start, end } = ma2MtcRange(row);
    const owner = ma2TimelineOwner(project, row.target);
    const until = owner?.referenceAudio ? Math.max(end, start + Math.ceil(songDurationMs(owner.referenceAudio) * 30 / 1000)) : end;
    if (start >= (ends.get(row.slot) ?? 0)) {
      ends.set(row.slot, until + (row.slot === MA2_SONG_TIMECODE_SLOT ? ma2MtcGapTicks(ranges.afterRollSeconds) : 0));
      continue;
    }
    const text = suggestMa2TimelineStart(project, working, row.target);
    if (!text) throw new Error(`午夜前没有足够空位，请手动调整 Timecode ${row.target}`);
    const startMs = parseMtcStart(text, project.timebase.frameRate);
    moves.push({ target: row.target, name: row.name, before: start * 1000 / 30, startMs, ...(owner && { song: owner.title }) });
    row.offset = String(Math.round(startMs * 30 / 1000));
    row.length = String(until - start);
  }
  return moves;
}

export function editMa2TimelinePropertiesCommand(target: number, name: string, startMs: number, fresh?: Ma2TimecodePreview, movedBindingXml?: string): LinkCommand {
  const label = ma2LabelSchema.parse(name);
  if (!Number.isSafeInteger(startMs) || startMs < 0 || startMs >= 86400000) throw new Error('MTC 起始码无效');
  return { id: crypto.randomUUID(), label: '修改控台时间线', undo: before => before, execute(project) {
    const owner = ma2TimelineOwner(project, target);
    checkSongStart(project, owner?.id, startMs);
    const next = structuredClone(project);
    const song = next.rundown.find(item => item.id === owner?.id);
    const own = song?.lighting?.consoleSong?.timecode?.number === target || song?.lighting?.timelineDestination?.timecode === target;
    if (song) {
      song.playback = { volume: song.p1Media?.volume ?? 100, startMs: 0, endMs: 0, shortcut: song.p1Media?.shortcut ?? '', ...song.playback, mtcOffsetMs: startMs };
    }
    if (own && song?.lighting) {
      if (song.lighting.consoleSong) song.lighting.consoleSong.name = label;
      if (song.lighting.timelineDestination?.timecode === target) song.lighting.timelineDestination.name = label;
      if (!fresh) return parseLinkProject(next);
    }
    if (!fresh || fresh.target !== target) throw new Error('请先从控台读取并确认修改结果');
    const entry = next.ma2ReadState?.catalog.entries.find(value => value.target === target);
    const binding = song?.lighting?.ma2Bindings?.find(value => value.timecode === target);
    if (!entry && !binding && !own) throw new Error('请先刷新控台时间线');
    if (entry) Object.assign(entry, { name: fresh.name, offset: String(Math.round(startMs * 30 / 1000)), preview: fresh, sourceXml: fresh.sourceXml, error: null });
    if (entry) delete entry.conversionError;
    const listed = next.ma2ReadState?.catalog.directory.entries.find(value => value.target === target);
    if (listed) listed.name = fresh.name;
    if (own && song?.lighting?.consoleSong?.timecode?.number === target) {
      song.lighting.consoleSong.timecode.offset = Math.round(startMs * 30 / 1000);
    }
    if (binding) Object.assign(binding, { name: fresh.name, timeOriginMs: startMs, readAt: fresh.readAt, sourceXml: movedBindingXml ?? fresh.sourceXml });
    if (next.ma2ReadState) next.ma2ReadState.failures = next.ma2ReadState.failures.filter(failure => failure.target !== target);
    return parseLinkProject(next);
  } };
}
