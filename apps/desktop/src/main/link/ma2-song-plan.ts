import type { Ma2SongSyncRequest } from '@tb/schema';
import { consoleLabelText, toConsoleLabel } from '@tb/core/link';
import { inspectMa2SequenceXml, ma2SequenceCueFingerprints } from './ma2-timecode-xml';

type Refs = Ma2SongSyncRequest['points'][number]['cues'];
export type Ma2SongPlan = {
  sequence: number; name: string; points: Array<{ id: string; cue: string }>;
  changes: Array<{ cue: string; name: string; refs?: Refs; restore?: boolean }>;
  deletions: string[];
  preservedSourceCues?: string[];
  emptySequenceCue?: string;
  /** Cues the console no longer holds that this sync writes again. */
  restored: string[];
};

/** Cue numbers in thousandths, the finest step grandMA2 keeps. */
const milli = (cue: string): number => Math.round(Number(cue) * 1000);
const cueText = (value: number): string => `${Math.floor(value / 1000)}.${String(value % 1000).padStart(3, '0')}`;
const MAX_CUE = 9999 * 1000 + 999;
export const ma2UsesNativeSongSteps = (version: string): boolean => /^3\.3\.4(?:\.|$)/.test(version);
const byNumber = (fingerprints: Map<string, string>): Map<number, string> => new Map([...fingerprints].map(([number, hash]) => [milli(number), hash]));

/**
 * A number between two Cues so the Sequence reads, and steps with Go, in song order: the next
 * whole number when it still sits before the following Cue, otherwise a fraction; null when the
 * gap has no free number.
 */
function cueBetween(low: number, high: number | undefined, taken: (value: number) => boolean): number | null {
  const ceiling = Math.min(high ?? MAX_CUE + 1, MAX_CUE + 1);
  const whole = (Math.floor(low / 1000) + 1) * 1000;
  if (whole < ceiling && !taken(whole)) return whole;
  // Song Cues start at 1: a point before the first Cue takes a number after the last instead.
  const middle = Math.floor((low + ceiling) / 2);
  if (middle >= 1000 && middle > low && middle < ceiling && !taken(middle)) return middle;
  for (let value = Math.max(low + 1, 1000); value < ceiling; value++) if (!taken(value)) return value;
  return null;
}

/**
 * The song's timeline decides what its own Sequence holds:
 * - a point added, or given other material, writes its Cue; a point deleted deletes its Cue, and a
 *   point added in the same sync may take over that number (it is written fresh, nothing of the
 *   deleted Cue is kept), so deleting and adding the same steps never piles Cues up;
 * - a point pasted back that still refers to a deleted point's Cue keeps that Cue as it is;
 * - a Cue deleted on the console is written again from the last confirmed snapshot, and a
 *   Sequence missing from the console is created again the same way;
 * - a Cue renamed or stored again on the console keeps that, unless the software changed the
 *   same point's name or material since the last sync;
 * - a Cue added on the console stays until a point takes it. A console Cue's time is never guessed.
 * The operator's write mode (2026-11-04) changes two of these: overwrite also deletes Cues no point
 * uses and writes the timeline's names and content over a Cue renamed or stored again on the console;
 * direct deletes nothing, so a deleted point's Cue stays in the Sequence and its number is not reused.
 */
export function planMa2SongSync(request: Ma2SongSyncRequest, remoteXml: string | null, restoredCues: readonly string[] = []): Ma2SongPlan {
  const binding = request.binding;
  const mode = request.writeMode ?? 'merge';
  const remote = remoteXml ? inspectMa2SequenceXml(remoteXml).sequences[0]! : null;
  const base = binding ? inspectMa2SequenceXml(binding.baselineXml).sequences[0]! : null;
  if (binding && (base?.number !== binding.sequence || remote && remote.number !== binding.sequence)) throw new Error(`这首歌的控台序列 ${binding.sequence} 和上次的内容编号对不上，没有写入；请从控台刷新后检查`);
  const target = binding?.sequence ?? request.settings.nextSequence;
  // Names are written as pinyin. A Chinese name an earlier version wrote still counts as equal,
  // so nothing on the console is renamed until the operator asks for rewriteLegacyNames.
  const sameName = (local: string, console: string | null | undefined): boolean => (console ?? '') === consoleLabelText(local) || !request.rewriteLegacyNames && (console ?? '') === local;
  const written = (local: string): string => local ? toConsoleLabel(local) : '';
  const renamedHere = !base || !sameName(request.name, base.name);
  const chosenName = renamedHere || !remote?.name || mode === 'overwrite' ? request.name : remote.name;
  const name = remote?.name && sameName(chosenName, remote.name) ? remote.name : toConsoleLabel(chosenName);
  const onConsole = new Set(remote?.cues.map(cue => milli(cue.number)));
  const preserved = new Set(binding?.preservedSourceCues?.map(milli));
  for (const point of request.points) if (point.cues.some(ref => ref.valueEdits)) {
    for (const ref of point.cues) if (ref.sequence === target) preserved.add(milli(ref.cue));
  }
  const bound = new Set(binding?.points.map(point => milli(point.cue)));
  const selfCue = (point: Ma2SongSyncRequest['points'][number]): number | undefined => point.cues.length === 1 && !point.cues[0]!.valueEdits && !point.cues[0]!.attributes && point.cues[0]!.includeTracking === undefined && point.cues[0]!.sequence === target ? milli(point.cues[0]!.cue) : undefined;
  // The confirmed point each timeline point continues: its own, or a deleted point whose Cue it still names.
  const previous = new Map<string, { id: string; cue: string }>();
  for (const point of request.points) {
    const old = binding?.points.find(value => value.id === point.id);
    if (old && !(preserved.has(milli(old.cue)) && point.cues.some(ref => ref.valueEdits))) previous.set(point.id, old);
  }
  const continued = new Set([...previous.values()].map(old => old.id));
  for (const point of request.points) {
    if (previous.has(point.id)) continue;
    const cue = selfCue(point);
    const old = cue === undefined ? undefined : binding?.points.find(value => milli(value.cue) === cue && !continued.has(value.id) && !request.points.some(other => other.id === value.id));
    if (old) { previous.set(point.id, old); continued.add(old.id); }
  }
  // Numbers whose point left the timeline: deleted on the console, free for a point added now.
  // Writing directly deletes nothing, so those Cues stay where they are and keep their numbers.
  const freed = new Set(mode === 'direct' ? [] : (binding?.points ?? []).filter(old => !continued.has(old.id) && !request.points.some(point => point.id === old.id)).map(old => milli(old.cue)));
  const numbers = new Map<string, number>();
  const changes: Ma2SongPlan['changes'] = []; const restored: string[] = [];
  const adopted = new Set<string>();
  for (const point of request.points) {
    if (point.cues.some(cue => cue.delayMs !== 0)) throw new Error(`“${point.name || '未命名 Cue'}”带有延迟，不能变成控台上的单步；请先拆成时间线上的点`);
    const old = previous.get(point.id);
    if (old) { numbers.set(point.id, milli(old.cue)); continue; }
    // A Cue added on the console and dragged onto the timeline becomes this point's Cue as it is.
    const candidate = selfCue(point);
    if (candidate !== undefined && onConsole.has(candidate) && !bound.has(candidate) && ![...numbers.values()].includes(candidate)) {
      numbers.set(point.id, candidate); adopted.add(point.id);
    }
  }
  const used = (value: number): boolean => preserved.has(value) || (onConsole.has(value) || bound.has(value)) && !freed.has(value) || [...numbers.values()].includes(value);
  for (const [index, point] of request.points.entries()) {
    if (numbers.has(point.id)) continue;
    const low = Math.max(0, ...request.points.slice(0, index).flatMap(value => numbers.has(value.id) ? [numbers.get(value.id)!] : []));
    const following = request.points.slice(index + 1).flatMap(value => numbers.has(value.id) && numbers.get(value.id)! > low ? [numbers.get(value.id)!] : []);
    const value = cueBetween(low, following.length ? Math.min(...following) : undefined, used)
      ?? cueBetween(Math.max(0, ...[...onConsole, ...bound].filter(number => !freed.has(number)), ...numbers.values()), undefined, used);
    if (value === null) throw new Error('歌曲序列 Cue 编号已超过 9999');
    numbers.set(point.id, value);
  }
  const points = request.points.map(point => ({ id: point.id, cue: cueText(numbers.get(point.id)!) }));
  // Overwriting compares each Cue's content with the last confirmed snapshot: one stored again on the console is written again.
  const stored = mode === 'overwrite' && remoteXml && binding ? { remote: byNumber(ma2SequenceCueFingerprints(remoteXml, false)), base: byNumber(ma2SequenceCueFingerprints(binding.baselineXml, false)) } : null;
  for (const point of request.points) {
    if (adopted.has(point.id)) continue;
    const number = cueText(numbers.get(point.id)!);
    const fallback = `Cue ${Number(number)}`;
    const old = previous.get(point.id);
    if (!old) { changes.push({ cue: number, name: written(point.name) || fallback, refs: point.cues }); continue; }
    const baseCue = base?.cues.find(value => Number(value.number) === Number(old.cue));
    const remoteCue = remote?.cues.find(value => Number(value.number) === Number(old.cue));
    const storedAgain = stored !== null && remoteCue !== undefined && stored.remote.get(milli(old.cue)) !== stored.base.get(milli(old.cue));
    // A point that names its own Cue has no other source: its content comes back from the snapshot.
    const restore = restoredCues.includes(old.cue) || storedAgain && selfCue(point) === milli(old.cue);
    const contentChanged = restore || storedAgain || selfCue(point) !== milli(old.cue);
    const renamed = !sameName(point.name, baseCue?.name) || mode === 'overwrite' && point.name !== '' && !sameName(point.name, remoteCue?.name);
    if (!remoteCue) {
      changes.push({ cue: number, name: written(point.name) || baseCue?.name || fallback, refs: point.cues, ...(!contentChanged || restore ? { restore: true } : {}) });
      restored.push(number);
      continue;
    }
    if (contentChanged || renamed) changes.push({ cue: number, name: renamed ? written(point.name) || fallback : remoteCue.name || written(point.name) || fallback, ...(contentChanged ? { refs: point.cues, ...(restore ? { restore: true } : {}) } : {}) });
  }
  // A freed number a new point took is deleted too: the write replaces that Cue instead of editing it.
  // Overwriting also deletes the Cues on the console that no point uses.
  const taken = new Set(numbers.values());
  const deletions = [...onConsole].filter(value => !preserved.has(value) && (freed.has(value) || mode === 'overwrite' && !taken.has(value))).sort((a, b) => a - b).map(cueText);
  let emptySequenceCue: string | undefined;
  const needsNativeSteps = ma2UsesNativeSongSteps(request.expectedSource.version);
  const previousEmpty = binding?.emptySequenceCue;
  if (previousEmpty && remoteXml && onConsole.has(milli(previousEmpty)) && !taken.has(milli(previousEmpty)) && !preserved.has(milli(previousEmpty))) {
    const selected = new Set([Number(previousEmpty)]);
    const original = ma2SequenceCueFingerprints(binding.baselineXml, true, selected).get(previousEmpty);
    const unchanged = original !== undefined && ma2SequenceCueFingerprints(remoteXml, true, selected).get(previousEmpty) === original;
    if (unchanged) {
      const index = deletions.indexOf(previousEmpty);
      const survivingOthers = onConsole.size - deletions.length - (index < 0 ? 1 : 0);
      if (needsNativeSteps && !points.length && survivingOthers === 0) {
        emptySequenceCue = previousEmpty;
        if (index >= 0) deletions.splice(index, 1);
      } else if (index < 0) deletions.push(previousEmpty);
    }
  }
  if (needsNativeSteps && !points.length && onConsole.size === deletions.length) {
    emptySequenceCue = freeMa2GuardCue(deletions);
    changes.push({ cue: emptySequenceCue, name: 'Empty', refs: [] });
  }
  return { sequence: target, name, points, changes, deletions, restored, ...(emptySequenceCue && { emptySequenceCue }), ...(preserved.size && { preservedSourceCues: [...preserved].sort((a,b) => a-b).map(cueText) }) };
}

/** A number outside both the old and final steps, so the native Sequence never loses its last Cue. */
export function freeMa2GuardCue(occupied: readonly string[]): string {
  const taken = new Set(occupied.map(milli));
  let value = MAX_CUE;
  while (taken.has(value)) value--;
  if (value < 1000) throw new Error('歌曲序列没有空闲 Cue 编号，无法保留执行器位置');
  return cueText(value);
}
