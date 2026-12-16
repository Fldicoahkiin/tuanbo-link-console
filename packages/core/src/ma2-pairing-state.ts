import { createLightingDocument, parseLinkProject, ma2TimecodePreviewSchema, type LinkProject, type MtcFrameRate, type Ma2Catalog, type Ma2ReadState, type Ma2TimecodePreview } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { ma2ShowStartTicks, matchMa2Programs, sameMtcStart, type Ma2StartMatch, type Ma2TimelineSwitch } from './ma2-program-matching';
import { importMa2TimecodeCommand } from './ma2-import';
import { formatMtcOffset } from './mtc-timecode';
import { MA2_FRAME_MS, programTimeOrigin, withMa2TimeOrigin } from './ma2-time-origin';
import { lightingIdMap, withNewLightingIds } from './lighting-ids';

const noMatch: Ma2StartMatch = { pairs: {}, unresolved: [], duplicateStarts: {}, notes: [], switches: [] };
const matches = new WeakMap<LinkProject, Ma2StartMatch>();

/** Why the switch to a show failed, as the read state keeps it until the console is read again. */
function failedSwitches(state: Ma2ReadState): Map<number, string> {
  return new Map(state.failures.map(failure => [failure.target, failure.message]));
}

/**
 * Which console Timecode show runs with which song: worked out from the last console read the project
 * keeps and the songs' MTC starts, every time it is asked for a new project version (2026-10-26, rule 3).
 * Nothing is confirmed by hand and nothing goes stale: a new console Show name, a reopened project or an
 * earlier version's stored pairing changes nothing, only the starts and the show numbers count.
 */
export function ma2SongPairs(project: LinkProject): Ma2StartMatch {
  const catalog = project.ma2ReadState?.catalog;
  if (!catalog) return noMatch;
  let match = matches.get(project);
  if (!match) { match = matchMa2Programs(project, catalog, failedSwitches(project.ma2ReadState!)); matches.set(project, match); }
  return match;
}

/** Compare the song clock with a native Timecode offset using the same frame tolerance as pairing. */
export function ma2TimecodeStartMismatch(title: string, target: number, startMs: number, ticks: number, frameRate: MtcFrameRate): string | null {
  return sameMtcStart(startMs, ticks) ? null : `控台 Timecode ${target} 从 ${formatMtcOffset(ticks * 1000 / 30, frameRate)} 开始，和「${title}」的 MTC 起始码 ${formatMtcOffset(startMs, frameRate)} 对不上`;
}

/**
 * Why the local edits of a song's console Timecode show stay in the software instead of being written
 * (lighting workflow rule 6): the song's MTC start is not the start its Cues were placed from, or the
 * console show (as last read) starts elsewhere. Writing then would put the Cues at the wrong time on the
 * console. Null when they can be written; the write itself still checks the console first. The song plays
 * and sends its timecode either way.
 */
export function ma2BindingHold(project: LinkProject, itemId: string, target: number, freshOffset?: string): string | null {
  const item = project.rundown.find(value => value.id === itemId);
  const binding = item?.lighting?.ma2Bindings?.find(value => value.timecode === target);
  if (!item || !binding) return null;
  let start: number;
  try { start = programTimeOrigin(item); }
  catch (error) { return `「${item.title}」的 MTC 起始码读不出来：${error instanceof Error ? error.message : String(error)}`; }
  const frameRate = project.timebase.frameRate;
  const placed = binding.timeOriginMs ?? 0;
  if (!sameMtcStart(start, placed * 30 / 1000)) return `「${item.title}」里 Timecode ${target} 的 Cue 是按起点 ${formatMtcOffset(placed, frameRate)} 放的，歌曲现在从 ${formatMtcOffset(start, frameRate)} 开始`;
  const entry = project.ma2ReadState?.catalog.entries.find(value => value.target === target);
  const clock = freshOffset === undefined ? entry : { offset: freshOffset, error: null };
  const ticks = clock && !clock.error ? ma2ShowStartTicks(clock) : null;
  if (freshOffset !== undefined && ticks === null) return `控台 Timecode ${target} 的 MTC 起始码无法确认，请重新核对当前节目`;
  return ticks === null ? null : ma2TimecodeStartMismatch(item.title, target, start, ticks, frameRate);
}

/** The pairs as the project file keeps them for earlier versions: every pair stands on the MTC start, so each is confirmed. */
function storedPairs(match: Ma2StartMatch, catalog: Ma2Catalog): Pick<Ma2ReadState, 'pairs' | 'pairings'> {
  const pairs: Record<string, string> = {}, pairings: NonNullable<Ma2ReadState['pairings']> = {};
  for (const [target, itemId] of Object.entries(match.pairs)) {
    const entry = catalog.entries.find(value => value.target === Number(target));
    pairs[target] = itemId;
    pairings[target] = { itemId, status: 'confirmed', evidence: JSON.stringify({ start: entry ? ma2ShowStartTicks(entry) : null }) };
  }
  return { pairs, pairings };
}

/**
 * The project with its songs on the console shows their MTC starts name and its stored pairs brought up
 * to date; the same object when they already are. A song whose start moved onto another show changes
 * over to it here, inside the edit that moved the start, so undo takes both back (2026-11-04).
 */
function withStoredPairs(project: LinkProject, previous: LinkProject = project): LinkProject {
  if (!project.ma2ReadState) return project;
  let current = project;
  let match = matchMa2Programs(current, current.ma2ReadState!.catalog, failedSwitches(current.ma2ReadState!));
  const read = current.ma2ReadState!;
  const before = previous.ma2ReadState;
  const previousPairs = ma2SongPairs(previous).pairs;
  // A first match needs its Cues too, whether the read or the song's start arrived last. Use the same
  // import as a switch; an explicit detach stays detached and an earlier failure is never retried here.
  const first: Ma2TimelineSwitch[] = read.catalog.incomplete || read.catalog.sourceUnverified ? [] : Object.entries(match.pairs).flatMap(([number, itemId]) => {
    const target = Number(number);
    const entry = read.catalog.entries.find(value => value.target === target);
    const oldEntry = before?.catalog.entries.find(value => value.target === target);
    const newlyMatched = previousPairs[target] !== itemId;
    const newlyRead = !before || before.catalog.incomplete || before.catalog.sourceUnverified
      || oldEntry?.preview?.readAt !== entry?.preview?.readAt || oldEntry?.error || oldEntry?.conversionError;
    // Unrelated edits and an explicit single-show import must not also import other cached shows.
    if (!newlyMatched && !newlyRead) return [];
    if (!entry?.preview || entry.error || entry.conversionError || read.failures.some(failure => failure.target === target)
      || current.rundown.some(item => item.lighting?.ma2Bindings?.some(binding => binding.timecode === target))
      || current.rundown.find(item => item.id === itemId)?.lighting?.detachedTimecode === target
      || read.detachedBindings?.some(value => value.itemId === itemId && value.binding.timecode === target)) return [];
    return [{ itemId, from: [], to: target }];
  });
  if (match.switches.length || first.length) {
    current = switchMa2Timelines(current, [...match.switches, ...first]);
    match = matchMa2Programs(current, current.ma2ReadState!.catalog, failedSwitches(current.ma2ReadState!));
  }
  const state = current.ma2ReadState!;
  const stored = storedPairs(match, state.catalog);
  if (JSON.stringify(stored.pairs) === JSON.stringify(state.pairs) && JSON.stringify(stored.pairings) === JSON.stringify(state.pairings ?? {})) {
    matches.set(current, match);
    return current;
  }
  return parseLinkProject({ ...current, ma2ReadState: { ...state, ...stored } });
}

/**
 * Moves each song onto the console show its MTC start now names. The Cues of the shows it leaves are
 * archived with their local edits, as 解除关联并归档编排 does. The new show's Cues are the archived ones
 * when the song held that show before from the same start (switching back), otherwise the last read.
 * A switch that fails leaves the song as it was and keeps why with that show, where the console
 * timeline view shows it; the edit that moved the start still goes through.
 */
function switchMa2Timelines(project: LinkProject, switches: readonly Ma2TimelineSwitch[]): LinkProject {
  let current = project;
  for (const change of switches) {
    try {
      const next = structuredClone(current);
      for (const target of change.from) archiveBinding(next, change.itemId, target);
      const restored = restoreArchivedBinding(next, change.itemId, change.to);
      const entry = next.ma2ReadState?.catalog.entries.find(value => value.target === change.to);
      if (!restored && !entry?.preview) throw new Error(`控台 Timecode ${change.to} 还没读取完整`);
      const switched = restored ? next : importMa2TimecodeCommand(change.itemId, entry!.preview!).execute(next);
      const state = switched.ma2ReadState!;
      current = parseLinkProject({ ...switched, updatedAt: new Date().toISOString(), ma2ReadState: { ...state, failures: state.failures.filter(failure => failure.target !== change.to) } });
    } catch (error) {
      const state = current.ma2ReadState!;
      const message = error instanceof Error ? error.message : String(error);
      current = parseLinkProject({ ...current, ma2ReadState: { ...state, failures: [...state.failures.filter(failure => failure.target !== change.to), { target: change.to, message }] } });
    }
  }
  return current;
}

/** Moves a song's Cues of one console show out of its timeline into the read state's archive. `next` is a working copy. */
function archiveBinding(next: LinkProject, itemId: string, target: number): void {
  const state = next.ma2ReadState;
  const lighting = next.rundown.find(item => item.id === itemId)?.lighting;
  const binding = lighting?.ma2Bindings?.find(value => value.timecode === target);
  if (!state || !lighting || !binding) throw new Error('关联已不存在');
  const ids = new Set([...binding.baselineTracks.map(track => track.id), ...(binding.pendingTracks ?? []).map(track => track.trackId)]);
  state.detachedBindings = [...state.detachedBindings ?? [], { itemId, detachedAt: new Date().toISOString(), binding, tracks: lighting.tracks.filter(track => ids.has(track.id)) }];
  state.formatVersion = 2;
  lighting.tracks = lighting.tracks.filter(track => !ids.has(track.id));
  lighting.ma2Bindings = lighting.ma2Bindings?.filter(value => value.id !== binding.id);
}

/**
 * Puts the song's latest archived Cues of a show back on its timeline, when they were placed from the
 * song's present MTC start. False when there are none. `next` is a working copy.
 */
function restoreArchivedBinding(next: LinkProject, itemId: string, target: number): boolean {
  const state = next.ma2ReadState;
  const item = next.rundown.find(value => value.id === itemId);
  const archived = state?.detachedBindings?.slice().reverse().find(value => value.itemId === itemId && value.binding.timecode === target);
  if (!state || !item?.lighting || !archived || Math.abs((archived.binding.timeOriginMs ?? 0) - programTimeOrigin(item)) >= MA2_FRAME_MS) return false;
  item.lighting.tracks.push(...archived.tracks);
  item.lighting.ma2Bindings = [...item.lighting.ma2Bindings ?? [], archived.binding];
  state.detachedBindings = state.detachedBindings?.filter(value => value !== archived);
  return true;
}

/** A new console read: the pairs come from the MTC starts; read failures are kept only for the same Show and session. */
export function reconcileMa2ReadState(project: LinkProject, source: string, catalog: Ma2Catalog): Ma2ReadState {
  const previous = project.ma2ReadState;
  const match = matchMa2Programs(project, catalog);
  const sameSource = previous?.source === source && previous.catalog.directory.show === catalog.directory.show && previous.catalog.directory.generation === catalog.directory.generation;
  const read = catalog.entries.filter(entry => !entry.error).length, failed = catalog.entries.length - read;
  return { formatVersion: 2, source, catalog, ...storedPairs(match, catalog), ...(previous?.detachedBindings ? { detachedBindings: previous.detachedBindings } : {}),
    failures: sameSource ? previous.failures : [], selectedTarget: previous?.selectedTarget ?? null,
    query: previous?.query ?? '', filter: previous?.filter ?? 'all',
    message: `${read} 条已读取 · ${Object.keys(match.pairs).length} 条按起始码对上歌曲${failed ? ` · ${failed} 条读取出错` : ''}${catalog.incomplete ? ' · 还没读完' : ''}` };
}

/** Every project edit keeps the stored pairs in step with the starts, inside the same undoable step. */
export function withMa2Pairings(command: LinkCommand): LinkCommand {
  return { ...command, execute(project) { return withStoredPairs(command.execute(project), project); } };
}

/**
 * The operator picks the song a console Timecode show runs with (2026-11-04). Pairing stays by the MTC
 * start alone (lighting workflow rule 3): the song's start becomes the show's start. A song holding
 * Cues of another show then changes over to this one in the pairing step, as any moved start does; a
 * song holding none takes this show's Cues in the same step. A switch to this show that failed before
 * is tried again.
 */
export function pairSongWithMa2ShowCommand(itemId: string, target: number, fresh?: Ma2TimecodePreview): LinkCommand {
  const read = fresh ? ma2TimecodePreviewSchema.parse(fresh) : undefined;
  if (read && read.target !== target) throw new Error('读回的控台时间线编号不一致');
  return { id: crypto.randomUUID(), label: '让歌曲用这条控台时间线', execute(project) {
    const state = project.ma2ReadState;
    const cached = state?.catalog.entries.find(value => value.target === target) ?? (read && state?.catalog.directory.entries.some(value => value.target === target) ? {
      target, name: read.name, frameFormat: read.timing?.frameFormat ?? null, slot: null, offset: read.timing?.offsetNative ?? null,
      events: [], warnings: read.warnings, error: null, eventCount: null
    } : undefined);
    const entry = cached && read ? { ...cached, name: read.name, preview: read, sourceXml: read.sourceXml, error: null, conversionError: undefined,
      offset: read.timing?.offsetNative ?? cached.offset, eventCount: read.document.tracks.reduce((sum, track) => sum + track.clips.reduce((count, clip) => count + clip.events.length, 0), 0) + read.unconverted.length } : cached;
    const item = project.rundown.find(value => value.id === itemId);
    if (!state || !entry) throw new Error(`控台读取结果里没有 Timecode ${target}`);
    if (state.catalog.sourceUnverified) throw new Error('控台读取来源尚未确认，请重新读取后选择时间线');
    if (!item) throw new Error('这首歌已不存在');
    if (!item.referenceAudio) throw new Error(`「${item.title}」没有音频，配不上控台时间线`);
    const ticks = entry.error ? null : ma2ShowStartTicks(entry);
    if (ticks === null) throw new Error(`控台 Timecode ${target} 的起点读不懂，没法对上歌曲`);
    const frameRate = project.timebase.frameRate;
    const owner = project.rundown.find(value => value.id !== itemId && (value.lighting?.ma2Bindings?.some(binding => binding.timecode === target) || value.lighting?.consoleSong?.timecode?.number === target || value.lighting?.timelineDestination?.timecode === target));
    if (owner) throw new Error(`Timecode ${target} 的 Cue 已经放在「${owner.title}」里，请先在那首歌上解除关联`);
    const startMs = Math.ceil(ticks * 1000 / 30);
    const sharing = project.rundown.find(value => {
      if (value.id === itemId || !value.playback && !value.p1Media) return false;
      try { return sameMtcStart(programTimeOrigin(value), ticks); }
      catch { return false; }
    });
    if (sharing) throw new Error(`「${sharing.title}」的起始码也是 ${formatMtcOffset(startMs, frameRate)}，两首歌同一个起点分不清；请先改开它的起始码`);
    if (!entry.preview || entry.conversionError) throw new Error(entry.conversionError ?? `Timecode ${target} 还没读取完整，请刷新控台时间线`);
    const next = structuredClone(project);
    if (read) next.ma2ReadState!.catalog.entries = [...next.ma2ReadState!.catalog.entries.filter(value => value.target !== target), entry];
    const song = next.rundown.find(value => value.id === itemId)!;
    // Explicit selection replaces the active lighting (2026-11-16). The caller archives the entire
    // project first; bound shows additionally keep their editable history for switching back.
    for (const binding of [...song.lighting?.ma2Bindings ?? []]) archiveBinding(next, itemId, binding.timecode);
    if (song.lighting) song.lighting = { ...song.lighting, tracks: [], ma2Bindings: [], consoleSong: undefined, timelineDestination: undefined, detachedTimecode: undefined };
    song.playback = { ...song.playback ?? { volume: song.p1Media?.volume ?? 100, startMs: 0, endMs: 0, shortcut: song.p1Media?.shortcut ?? '' }, mtcOffsetMs: startMs };
    next.ma2ReadState!.failures = state.failures.filter(failure => failure.target !== target);
    if (!song.lighting?.ma2Bindings?.length && (read || !restoreArchivedBinding(next, itemId, target))) {
      return importMa2TimecodeCommand(itemId, entry.preview).execute(parseLinkProject({ ...next, updatedAt: new Date().toISOString() }));
    }
    return parseLinkProject({ ...next, updatedAt: new Date().toISOString() });
  }, undo: before => parseLinkProject(before) };
}

/** Copy Cue positions into the current show; append never selects a second playback timeline. */
export function appendMa2TimelineCuesCommand(itemId: string, target: number): LinkCommand {
  return { id: crypto.randomUUID(), label: '追加控台时间线的 Cue', scope: 'lighting', execute(project) {
    if (project.ma2ReadState?.catalog.sourceUnverified) throw new Error('控台读取来源尚未确认，请重新读取后追加 Cue');
    const entry = project.ma2ReadState?.catalog.entries.find(value => value.target === target);
    if (!entry?.preview || entry.error || entry.conversionError) throw new Error(entry?.conversionError ?? entry?.error ?? '这条控台时间线还没读完整');
    if (entry.preview.unconverted.length) throw new Error('这条时间线含有只能由控台保留的动作，请用“替换当前灯光”完整关联');
    const ticks = ma2ShowStartTicks(entry);
    if (ticks === null) throw new Error('这条控台时间线的起点读不懂');
    const next = structuredClone(project);
    const song = next.rundown.find(value => value.id === itemId);
    if (!song?.referenceAudio) throw new Error('请先为这首歌添加音频');
    const current = song.lighting ?? createLightingDocument();
    if ((current.ma2Bindings?.length ?? 0) > 1) throw new Error('这首歌关联了多条控台时间线，请先替换为要继续使用的一条，再追加 Cue');
    const preview = withMa2TimeOrigin(entry.preview, Math.ceil(ticks * 1000 / 30));
    const ids = lightingIdMap();
    const tracks = withNewLightingIds(preview.document, ids).tracks;
    const binding = current.ma2Bindings?.[0];
    if (binding) {
      const additions = preview.document.tracks.map(track => {
        const executors = [...new Set(preview.mappings.filter(mapping => mapping.trackId === track.id).map(mapping => mapping.executor))];
        const executor = preview.trackMappings?.find(mapping => mapping.trackId === track.id)?.executor ?? (executors.length === 1 ? executors[0] : undefined);
        if (!executor) throw new Error('追加轨道的执行器没有读清楚，请重新读取控台');
        return { trackId: ids(track.id), executor, executorName: track.name };
      });
      binding.pendingTracks = [...binding.pendingTracks ?? [], ...additions];
      binding.cueCatalog = [...new Map([...(binding.cueCatalog ?? []), ...(preview.cueCatalog ?? [])].map(sequence => [sequence.sequence, sequence])).values()];
    } else if (tracks.some(track => track.clips.some(clip => clip.events.some(event => event.kind !== 'ma2' || event.action !== 'goto')))) {
      throw new Error('新歌只能追加指定 Cue；这条时间线含执行器或推杆动作，请用“替换当前灯光”');
    }
    song.lighting = { ...current, tracks: [...current.tracks, ...tracks] };
    return parseLinkProject({ ...next, schemaVersion: Math.max(next.schemaVersion, 2), updatedAt: new Date().toISOString() });
  }, undo: before => parseLinkProject(before) };
}

/** Preserve the complete native baseline and local edits outside the active playback document. */
export function detachMa2BindingCommand(itemId: string, target: number): LinkCommand {
  return { id: crypto.randomUUID(), label: '解除控台关联并归档本地编排', execute(project) {
    const next = structuredClone(project);
    const lighting = next.rundown.find(item => item.id === itemId)?.lighting;
    const owned = lighting?.consoleSong?.timecode?.number ?? lighting?.timelineDestination?.timecode;
    const imported = lighting?.ma2Bindings?.some(binding => binding.timecode === target);
    if (!lighting || !imported && owned !== target) throw new Error('这条时间线已经不再关联当前节目');
    if (imported && next.ma2ReadState) archiveBinding(next, itemId, target);
    else if (imported) {
      lighting.ma2Bindings = lighting.ma2Bindings?.filter(binding => binding.timecode !== target);
      lighting.detachedTimecode = target;
    }
    if (owned === target) {
      delete lighting.consoleSong;
      delete lighting.timelineDestination;
      lighting.detachedTimecode = target;
    }
    return withStoredPairs(parseLinkProject({ ...next, updatedAt: new Date().toISOString() }), project);
  }, undo: before => parseLinkProject(before) };
}

export function restoreMa2BindingCommand(itemId: string, target: number): LinkCommand {
  return { id: crypto.randomUUID(), label: '恢复归档的灯光关联和本地编辑', execute(project) {
    const next = structuredClone(project);
    const state = next.ma2ReadState;
    const item = next.rundown.find(value => value.id === itemId);
    const archived = state?.detachedBindings?.slice().reverse().find(value => value.itemId === itemId && value.binding.timecode === target);
    if (!state || !item?.lighting || !archived) throw new Error('没有可恢复的本地编排');
    if (next.rundown.some(song => song.lighting?.ma2Bindings?.some(value => value.timecode === target))) throw new Error('此时间线已关联歌曲，请先解除当前关联');
    item.lighting.tracks.push(...archived.tracks);
    item.lighting.ma2Bindings = [...item.lighting.ma2Bindings ?? [], archived.binding];
    state.detachedBindings = state.detachedBindings?.filter(value => value !== archived);
    next.ma2ReadState = reconcileMa2ReadState(next, state.source, state.catalog);
    return parseLinkProject({ ...next, updatedAt: new Date().toISOString() });
  }, undo: before => parseLinkProject(before) };
}

/**
 * Takes the console's version of one of a song's Timecode shows as the song's Cues. `fresh` is that show
 * as just read from the console (2026-11-11: 用控台上的, and the console timeline page's refresh while
 * connected); without it, the project's last console read. The song's own Cues of that show, with its
 * unsynced edits, go to the read state's archive first; a song bound by hand, without a console read
 * in the project, has them in the project archive taken before.
 */
export function refreshMa2BindingCommand(itemId: string, target: number, archiveLocalEdits = false, fresh?: Ma2TimecodePreview): LinkCommand {
  const read = fresh ? ma2TimecodePreviewSchema.parse(fresh) : undefined;
  if (read && read.target !== target) throw new Error(`读到的是 Timecode ${read.target}，不是 Timecode ${target}`);
  return { id: crypto.randomUUID(), label: read ? '用控台上的灯光' : '从工程缓存刷新已绑定灯光', execute(project) {
    const state = project.ma2ReadState;
    const entry = state?.catalog.entries.find(value => value.target === target);
    const lighting = project.rundown.find(item => item.id === itemId)?.lighting;
    const binding = lighting?.ma2Bindings?.find(value => value.timecode === target);
    if (!binding || !lighting) throw new Error(`这首歌已经不用 Timecode ${target}`);
    const preview = read ?? (state && entry?.preview && !entry.error ? entry.preview : undefined);
    if (!preview) throw new Error('此时间线没有完整的已读内容');
    if (read) {
      const hold = ma2BindingHold(project, itemId, target, read.timing?.offsetNative);
      if (hold) throw new Error(hold);
    }
    if (!read && state?.catalog.sourceUnverified) throw new Error('读取来源有变化，请重新确认后刷新');
    const ids = new Set(binding.baselineTracks.map(track => track.id));
    const tracks = lighting.tracks.filter(track => ids.has(track.id));
    if (!archiveLocalEdits && (binding.pendingTracks?.length || JSON.stringify(tracks) !== JSON.stringify(binding.baselineTracks))) throw new Error('本地编排已有修改：请选择保留本地，或归档本地后采用控台版本');
    const archived = state ? detachMa2BindingCommand(itemId, target).execute(project) : withoutBinding(project, itemId, target);
    return withStoredPairs(importMa2TimecodeCommand(itemId, preview).execute(archived));
  }, undo: before => parseLinkProject(before) };
}

/** The song without one show's Cues, for a song whose show was bound by hand: there is no read state to archive them in. */
function withoutBinding(project: LinkProject, itemId: string, target: number): LinkProject {
  const next = structuredClone(project);
  const lighting = next.rundown.find(item => item.id === itemId)?.lighting;
  const binding = lighting?.ma2Bindings?.find(value => value.timecode === target);
  if (!lighting || !binding) throw new Error('关联已不存在');
  const ids = new Set([...binding.baselineTracks.map(track => track.id), ...(binding.pendingTracks ?? []).map(track => track.trackId)]);
  lighting.tracks = lighting.tracks.filter(track => !ids.has(track.id));
  lighting.ma2Bindings = lighting.ma2Bindings?.filter(value => value.id !== binding.id);
  return next;
}

export function ma2TimelineUsers(project: LinkProject, target: number) {
  return project.rundown.filter(({ lighting }) => lighting?.consoleSong?.timecode?.number === target
    || lighting?.timelineDestination?.timecode === target || lighting?.ma2Bindings?.some(binding => binding.timecode === target));
}

/** Only run after the console has confirmed the deletion. Undo restores local data only. */
export function forgetMa2TimelineCommand(target: number): LinkCommand {
  return { id: crypto.randomUUID(), label: '移除已删除的控台时间线', undo: before => before, execute(project) {
    let next = structuredClone(project);
    for (const item of ma2TimelineUsers(project, target)) next = detachMa2BindingCommand(item.id, target).execute(next);
    const state = next.ma2ReadState;
    if (state) {
      const keep = (row: { target: number }) => row.target !== target;
      state.catalog.entries = state.catalog.entries.filter(keep);
      state.catalog.directory.entries = state.catalog.directory.entries.filter(keep);
      if (state.catalog.songOffsets) state.catalog.songOffsets = state.catalog.songOffsets.filter(keep);
      state.failures = state.failures.filter(keep);
      delete state.pairs[target];
      if (state.pairings) delete state.pairings[target];
      if (state.selectedTarget === target) state.selectedTarget = null;
      state.message = `已删除 Timecode ${target}`;
    }
    return parseLinkProject(next);
  } };
}
