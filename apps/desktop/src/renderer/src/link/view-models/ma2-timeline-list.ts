import type { LinkProject } from '@tb/schema';
import { ma2ShowStartTicks, readSongMtcStart } from '@tb/core/link';
export type Ma2TimelineRow = { target: number; name: string; startMs: number | null; count: number; owner: string | null; pending: boolean; error: string | null; loaded: boolean };

/** Read only this Timecode's references. A Timecode number is independent of a Sequence number. */
export function timelineSequenceReferences(project: LinkProject, row: Ma2TimelineRow, executorSequences: ReadonlyMap<string, number>) {
  const lighting = project.rundown.find(item => item.id === row.owner)?.lighting;
  const owned = lighting?.consoleSong?.timecode?.number === row.target ? lighting.consoleSong : undefined;
  const planned = lighting?.timelineDestination?.timecode === row.target ? lighting.timelineDestination : undefined;
  const binding = lighting?.ma2Bindings?.find(value => value.timecode === row.target);
  const entry = project.ma2ReadState?.catalog.entries.find(value => value.target === row.target);
  const preview = entry?.preview;
  const references = new Map<number, { sequence: number; executors: Set<string>; cues: Set<number> }>();
  const routes = new Set<string>();
  const add = (sequence: number, executor?: string | null, cue?: string | number) => {
    const ref = references.get(sequence) ?? { sequence, executors: new Set<string>(), cues: new Set<number>() };
    if (executor) ref.executors.add(executor);
    if (cue !== undefined) ref.cues.add(Number(cue));
    references.set(sequence, ref);
  };
  const destination = owned ?? planned;
  if (destination) add(destination.sequence, destination.executor);
  const source = binding ?? preview;
  const cueNumbers = new Map(source?.cueCatalog?.map(sequence => [
    sequence.sequence, new Map(sequence.cues.map(cue => [cue.index, cue.number]))
  ]));
  for (const mapping of source?.mappings ?? []) {
    routes.add(mapping.executor);
    if (mapping.sequence === null) continue;
    const cue = mapping.cueIndex === null ? undefined : cueNumbers.get(mapping.sequence)?.get(mapping.cueIndex);
    add(mapping.sequence, mapping.executor, cue);
  }
  for (const track of source?.trackMappings ?? []) routes.add(track.executor);
  for (const track of binding?.pendingTracks ?? []) {
    routes.add(track.executor);
    if (track.sequence) add(track.sequence, track.executor);
  }
  for (const track of preview?.document.tracks ?? binding?.baselineTracks ?? []) {
    for (const clip of track.clips) for (const event of clip.events) {
      if (event.kind === 'ma2' && event.sequence) add(event.sequence, event.executor, event.cue);
    }
  }
  for (const event of entry?.events ?? []) {
    if (event.executor) routes.add(event.executor);
    // The catalog records resolved native references as "Sequence / Cue", even for tracks that could not be converted.
    const reference = event.cue?.match(/^(\d+)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (reference) add(Number(reference[1]), event.executor, reference[2]);
  }
  const knownRoutes = new Set([...references.values()].flatMap(ref => [...ref.executors]));
  const unresolved: string[] = [];
  for (const executor of routes) {
    if (knownRoutes.has(executor)) continue;
    const sequence = executorSequences.get(executor);
    if (sequence) add(sequence, executor);
    else unresolved.push(executor);
  }
  return { sequences: [...references.values()].sort((a, b) => a.sequence - b.sequence), unresolved };
}
export function ma2TimelineRows(project: LinkProject): Ma2TimelineRow[] {
  const catalog = project.ma2ReadState?.catalog;
  const offsets = new Map(catalog?.songOffsets?.map(entry => [entry.target, ma2ShowStartTicks(entry)]));
  const rows = new Map<number, Ma2TimelineRow>();
  for (const directory of catalog?.directory.entries ?? []) {
    const ticks = offsets.get(directory.target);
    rows.set(directory.target, { target: directory.target, name: directory.name ?? '', startMs: ticks == null ? null : Math.ceil(ticks * 1000 / 30), count: 0, owner: null, pending: false, error: null, loaded: false });
  }
  for (const entry of catalog?.entries ?? []) {
    const ticks = ma2ShowStartTicks(entry) ?? offsets.get(entry.target) ?? null;
    rows.set(entry.target, { target: entry.target, name: entry.name, startMs: ticks === null ? null : Math.ceil(ticks * 1000 / 30), count: entry.eventCount ?? 0, owner: null, pending: false, error: entry.error ?? entry.conversionError ?? null, loaded: Boolean(entry.preview) });
  }
  for (const item of project.rundown) {
    for (const binding of item.lighting?.ma2Bindings ?? []) {
      const row = rows.get(binding.timecode);
      rows.set(binding.timecode, { target: binding.timecode, name: row?.name ?? binding.name, startMs: row?.startMs ?? binding.timeOriginMs ?? null, count: row?.count ?? binding.mappings.length, owner: item.id, pending: false, error: row?.error ?? null, loaded: true });
    }
    const lighting = item.lighting; const own = lighting?.consoleSong; const planned = lighting?.timelineDestination;
    const target = own?.timecode?.number ?? planned?.timecode;
    if (!lighting || !target) continue;
    const consoleRow = rows.get(target);
    const reading = readSongMtcStart(item);
    const startMs = consoleRow?.startMs ?? (own?.timecode ? Math.ceil(own.timecode.offset * 1000 / 30) : reading.state === 'set' ? reading.startMs : null);
    rows.set(target, { target, name: consoleRow?.name || own?.name || planned?.name || '', startMs, count: lighting.tracks.reduce((n, track) => n + track.clips.reduce((sum, clip) => sum + clip.events.length, 0), 0), owner: item.id, pending: !own?.timecode, error: null, loaded: true });
  }
  for (const failure of project.ma2ReadState?.failures ?? []) { const row = rows.get(failure.target); if (row) row.error = failure.message; }
  return [...rows.values()].sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity) || a.target - b.target);
}
