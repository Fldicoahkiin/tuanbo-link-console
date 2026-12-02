import { createHash } from 'node:crypto';
import { ma2ObjectDirectorySchema } from '@tb/schema';
import { MA2_SONG_TIMECODE_SLOT, MA2_SONG_COLLISION } from '@tb/core/link';
import { appendMa2Tracks } from './ma2-track-write';
import { createMa2TimecodeXml } from './ma2-create';
import { ma2TimecodeChangedBeforeWrite, type Ma2OnpcBridge } from './ma2-onpc-bridge';
import { ma2MtcPlaybackSettings, extendMa2TimecodeLength, inspectMa2ExecutorXml, inspectMa2TimecodeXml, prepareMa2TimecodeEvents, resetMa2TimecodeShow, sameMa2XmlObjects } from './ma2-timecode-xml';

/** 30 FPS frames, the resolution of a grandMA2 Timecode show. */
const frames = (ms: number): number => Math.round(ms * 30 / 1000);

/**
 * The complete Timecode show that plays one song from its console Sequence: one track on the song's
 * executor and one Goto per point. The show starts at the song's MTC start, so points keep their
 * song-relative time; both are rounded to whole frames. Cue step indices must come from the
 * Sequence as the console holds it after the write, since Import and Copy renumber them.
 */
export function ma2SongTimecodeXml(currentXml: string, target: number, song: {
  name: string; startMs: number; executor: string; executorName: string; sequence: number; lengthMs?: number; automatic?: boolean;
  cues: ReadonlyArray<{ atMs: number; cueIndex: number; number: string; name: string | null }>;
}): string {
  const empty = resetMa2TimecodeShow(currentXml, target, { name: song.name, offset: frames(song.startMs), slot: MA2_SONG_TIMECODE_SLOT });
  const track = appendMa2Tracks(empty, target, [{ executor: song.executor, executorName: song.executorName, muted: false }]);
  const subtrackPath = `${track.paths[0]!}/SubTrack:0`;
  const events = prepareMa2TimecodeEvents(track.xml, inspectMa2TimecodeXml(track.xml).sha256, target, song.cues.map(cue => ({
    // The console stores a Cue reference as "<label> <number>" (onPC 3.7 probe), as Timecode event writes do.
    kind: 'add' as const, subtrackPath, rawTime: String(frames(cue.atMs)), cue: { sequence: song.sequence, cueIndex: cue.cueIndex, name: cue.name === null ? `Cue ${Number(cue.number)}` : `${cue.name} ${Number(cue.number)}` }
  })));
  return ma2MtcPlaybackSettings(extendMa2TimecodeLength(events.xml, target, song.lengthMs === undefined ? 0 : Math.ceil(song.lengthMs * 30 / 1000)), song.automatic ?? false);
}

export type Ma2SongTimecode = { number: number; offset: number; slot: string; revision: string };
const revision = (xml: string): string => createHash('sha256').update(xml.replace(/<Info\b[^>]*\/>/g, '').replace(/>\s+</g, '><').trim()).digest('hex');

/**
 * Writes the song's own Timecode show after its Sequence was verified. The show belongs to the
 * song and the timeline decides its times: a show edited on the console, or left half imported, is
 * rebuilt from the timeline, and APPLY keeps the console's version as a backup before it imports;
 * a missing one is created again, a new one takes the first free number from the song's Sequence
 * number up. `created` records a new show before it is filled, so a failed fill is retried on that
 * number instead of leaving it behind and creating another.
 */
export async function writeMa2SongTimecode(bridge: Pick<Ma2OnpcBridge, 'request' | 'exchange'>, song: {
  previous: Ma2SongTimecode | undefined; requestedNumber?: number | undefined; sequence: number; executor: string; startMs: number; lengthMs: number | undefined; name: string; version: string;
  /** This sync's read used for the three-way merge; APPLY still compares it on the console before writing. */
  currentTimecode?: { number: number; xml: string } | undefined;
  reindexedTimecode?: string | undefined;
  cues: ReadonlyArray<{ atMs: number; cueIndex: number; number: string; name: string | null }>;
  created: (timecode: Ma2SongTimecode) => Promise<void>;
}): Promise<{ timecode: Ma2SongTimecode; backup: string | null; xml: string }> {
  const confirmed = song.currentTimecode?.number === song.previous?.number ? song.currentTimecode : undefined;
  const directory = confirmed ? null : ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LIST', 1)));
  const taken = (target: number): boolean => confirmed?.number === target || Boolean(directory?.entries.some(entry => entry.target === target));
  let number = song.previous?.number ?? song.requestedNumber;
  if (!song.previous && number !== undefined) {
    while (taken(number) && number < 99999) number++;
    if (taken(number)) throw new Error('指定编号之后没有空闲的 Timecode 编号');
  }
  let current: string;
  const timecode = (target: number, xml: string): Ma2SongTimecode => ({ number: target, offset: frames(song.startMs), slot: MA2_SONG_TIMECODE_SLOT, revision: revision(xml) });
  if (confirmed) {
    number = confirmed.number;
    current = confirmed.xml;
    if (song.reindexedTimecode) {
      const fresh = await bridge.request('READ', number);
      if (!sameMa2XmlObjects(fresh, current) && !sameMa2XmlObjects(fresh, song.reindexedTimecode)) {
        throw new Error(`${MA2_SONG_COLLISION}：控台上的时间线刚被编辑，正在重新读取当前节目`);
      }
      current = fresh;
    }
  }
  else if (number !== undefined && taken(number)) current = await bridge.request('READ', number);
  else {
    if (number === undefined) { number = song.sequence; while (taken(number) && number < 99999) number += 1; }
    if (taken(number)) throw new Error('从本曲序列号往后没有空的 Timecode 编号');
    current = await bridge.request('CREATE', number, '', createMa2TimecodeXml(number, song.name, song.version));
    await song.created(timecode(number, current));
  }
  const [page, slot] = song.executor.split('.');
  const assignment = inspectMa2ExecutorXml(await bridge.request('EXECUTOR', Number(page), slot));
  if (assignment.sequence !== song.sequence) throw new Error(`执行器 ${song.executor} 现在分配给序列 ${assignment.sequence}，请核对本曲序列 ${song.sequence}`);
  const executorName = assignment.executorName;
  if (!executorName) throw new Error(`读不到执行器 ${song.executor} 的名称，没有写入时间码节目`);
  const desired = ma2SongTimecodeXml(current, number, { name: song.name, startMs: song.startMs, executor: song.executor, executorName, sequence: song.sequence, cues: song.cues, ...song.lengthMs === undefined ? {} : { lengthMs: song.lengthMs } });
  if (sameMa2XmlObjects(desired, current)) return { timecode: timecode(number, current), backup: null, xml: current };
  const written = await bridge.exchange('APPLY', number, current, desired).catch((cause: unknown) => {
    if (ma2TimecodeChangedBeforeWrite(cause)) {
      throw new Error(`${MA2_SONG_COLLISION}：控台上的时间线刚被编辑，正在重新读取当前节目`, { cause });
    }
    throw cause;
  });
  return { timecode: timecode(number, written.response), backup: `tblink_backup_${written.requestId}`, xml: written.response };
}
