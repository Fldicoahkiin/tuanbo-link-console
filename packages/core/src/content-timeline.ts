import { cropEffects, editEffect, type ClipEffect, type EffectEdit, type TransitionSide } from './clip-effects';
import { recommendedBeats } from './picture-choreography';
import { isChoreography, pictureTuningSchema, type PictureTuning, isClipTransition, isShutterEffect, type ClipTransition } from '@tb/schema';
export type { ClipEffect, EffectEdit } from './clip-effects';
import { outputLayers } from './editor-track-layout';
import { IntervalIndex } from './interval-index';
import { linkCueSchema, referenceMediaClipSchema, validateItemRelations, type LinkCue, type LinkProject, type MtcFrameRate, type ReferenceMediaClip, type RundownItem, type VisualLayer } from '@tb/schema';
import { frameNumberToTimecode, millisecondsToFrameNumber, playbackFramesPerSecond, timecodeToFrameNumber, timecodeToMilliseconds } from './mtc-timecode';
import { commitItemContent, createItemContentCommand, draftItemContent, type LinkCommand } from './link-command';

import { withSchemaVersion } from './project-schema-version';
import { hasSharedVjTracks, isVjTrackCue, separateVjTracks, vjTrackIds } from './vj-track-layout';

/*
 * The content timeline's rules, in one place:
 * - Clips and camera cues have a length and sit on one track; on a track they
 *   never overlap. Other cues are instants and never collide.
 * - Putting something where its track is taken puts it on a new track
 *   directly above that track (as in 剪映).
 * - Trimming stops at the neighbours on the track and at the source's ends.
 * - Tracks with nothing on them are removed.
 * - visualLayers[0] is the top track; upper tracks cover lower ones.
 * - Moving the whole song (blank time before the music, shiftContent): every
 *   clip and cue moves by the same frames, on its own track, so nothing changes
 *   relative to anything else; taking blank time away stops at the earliest
 *   part (contentTimeRange).
 * Older projects are brought under these rules when opened, keeping what they
 * played: see normalizeContentTimeline.
 */

export type ContentRef = { kind: 'clip' | 'cue'; id: string };
/** `track`: that track, or a new track directly above it where it is taken.
 * `top`: the same for the top track. `newTrack`: a new track at that end. */
export type ContentTrackTarget = { track: string } | 'top' | { newTrack: 'top' | 'bottom' };

const DEFAULT_LENGTH_MS = 5_000;

/** Only pictures have edges. MIDI notes on a VJ device remain one-shot actions. */
export function cueTakesTime(cue: LinkCue): boolean {
  return isVjPicture(cue) || cue.actions.some(action => action.kind === 'obs.setProgramScene' || action.kind === 'obs.setSceneItemEnabled' && action.enabled);
}

function isVjPicture(cue: LinkCue): boolean {
  return isVjTrackCue(cue) && cue.actions.every(action => action.kind !== 'midi.noteOn');
}

export function isCameraCue(cue: LinkCue): boolean {
  return cue.actions.some(action => action.kind === 'obs.setProgramScene');
}

// A camera owns its effects on the Cue. Only its timing and effect slices participate in clip layout.
export type PictureClipOwner = ReferenceMediaClip | (Pick<ReferenceMediaClip, 'id' | 'label' | 'layerId' | 'startTimecode' | 'durationMs' | 'effects'> & { camera: LinkCue });

export function cameraPictures(item: RundownItem) {
  return item.cues.flatMap(camera => {
    if (!camera.durationMs || !isCameraCue(camera)) return [];
    return [{ camera, id: camera.id, label: camera.name, layerId: camera.layerId, startTimecode: camera.timecode,
      durationMs: camera.durationMs, effects: camera.effects }];
  });
}

type Span = { ref: ContentRef; layerId: string | undefined; start: number; end: number; key: string };

const durationFrames = (durationMs: number, frameRate: MtcFrameRate): number => Math.max(1, millisecondsToFrameNumber(durationMs, frameRate));
const framesToMs = (frames: number, frameRate: MtcFrameRate): number => Math.max(1, Math.round(frames / playbackFramesPerSecond(frameRate) * 1_000));

function clipSpan(clip: PictureClipOwner, frameRate: MtcFrameRate): Span {
  const start = timecodeToFrameNumber(clip.startTimecode, frameRate);
  return { ref: { kind: 'clip', id: clip.id }, layerId: clip.layerId, start, end: start + durationFrames(clip.durationMs, frameRate), key: `media:${clip.id}` };
}

function cueSpan(cue: LinkCue, frameRate: MtcFrameRate, end?: number): Span | null {
  if (!cueTakesTime(cue)) return null;
  const start = timecodeToFrameNumber(cue.timecode, frameRate);
  const resolved = cue.durationMs === undefined ? end : start + durationFrames(cue.durationMs, frameRate);
  return resolved === undefined ? null : { ref: { kind: 'cue', id: cue.id }, layerId: cue.layerId, start, end: resolved, key: `cue:${cue.id}` };
}

function spansOf(item: RundownItem, frameRate: MtcFrameRate): Span[] {
  return [...item.referenceMediaClips.map(clip => clipSpan(clip, frameRate)), ...item.cues.flatMap(cue => cueSpan(cue, frameRate) ?? [])];
}

/** Where camera cues saved without a length stopped playing: at the next camera
 * or picture start on any shown track, else at the end of the song. These are
 * the frames their old point switch was on air for. */
export function impliedSceneEnds(project: Pick<LinkProject, 'mediaAssets' | 'timebase'>, item: RundownItem): Map<string, number> {
  const frameRate = project.timebase.frameRate;
  const open = item.cues.filter(cue => cue.durationMs === undefined && cueTakesTime(cue));
  if (!open.length) return new Map();
  const shown = new Set(outputLayers(item.visualLayers).filter(layer => layer.visible).map(layer => layer.id));
  const onShownTrack = (layerId: string | undefined): boolean => !layerId || !item.visualLayers.length || shown.has(layerId);
  const kinds = new Map(project.mediaAssets.map(asset => [asset.id, asset.kind]));
  const pictures = item.referenceMediaClips.filter(clip => kinds.get(clip.assetId) !== 'audio' && onShownTrack(clip.layerId))
    .map(clip => clipSpan(clip, frameRate));
  // A legacy VJ switch held its destination until the next switch or the end of the music.
  const vjStarts = new Map<string, number[]>();
  const destination = (cue: LinkCue) => cue.actions.map(action => action.kind === 'vj.phosphorColumn' ? 'native:' + (action.layer ?? '*')
    : action.kind === 'vj.launch' ? 'deck:' + action.deck : action.kind).join(',');
  for (const cue of item.cues) if (isVjPicture(cue) && cue.enabled && onShownTrack(cue.layerId)) {
    const key = destination(cue);
    const times = vjStarts.get(key) ?? [];
    times.push(timecodeToFrameNumber(cue.timecode, frameRate));
    vjStarts.set(key, times);
  }
  for (const times of vjStarts.values()) times.sort((a, b) => a - b);
  const cameraStarts = [
    ...pictures.map(span => span.start),
    ...item.cues.filter(cue => cue.enabled && isCameraCue(cue) && onShownTrack(cue.layerId)).map(cue => timecodeToFrameNumber(cue.timecode, frameRate))
  ].sort((a, b) => a - b);
  // With nothing after it, a switch held to the end of the programme.
  const audioEnd = item.referenceAudio ? millisecondsToFrameNumber(item.referenceAudio.durationMs, frameRate) : 0;
  const programmeEnd = spansOf(item, frameRate).reduce((end, span) => Math.max(end, span.end), audioEnd);
  return new Map(open.map((cue) => {
    const start = timecodeToFrameNumber(cue.timecode, frameRate);
    const starts = isVjPicture(cue) ? vjStarts.get(destination(cue)) ?? [] : cameraStarts;
    let low = 0, high = starts.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (starts[middle]! <= start) low = middle + 1;
      else high = middle;
    }
    const end = starts[low] ?? programmeEnd;
    return [cue.id, end > start ? end : start + durationFrames(DEFAULT_LENGTH_MS, frameRate)];
  }));
}

function overlaps(a: Pick<Span, 'start' | 'end'>, b: Pick<Span, 'start' | 'end'>): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Fresh track ids derived from what goes on them, so redoing a command
 * rebuilds the same tracks. */
function trackIdFor(item: RundownItem, ref: ContentRef): string {
  const taken = new Set(item.visualLayers.map(layer => layer.id));
  const base = `track-${ref.id}`;
  let id = base;
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}-${suffix}`;
  return id;
}

function insertTrack(item: RundownItem, ref: ContentRef, index: number, from?: VisualLayer, stage = false): string {
  const id = trackIdFor(item, ref);
  item.visualLayers.splice(index, 0, { id, name: stage ? `VJ ${vjTrackIds(item.cues).size + 1}` : `轨道 ${item.visualLayers.length + 1}`, visible: from?.visible ?? true, locked: from?.locked ?? false });
  return id;
}

function requireTrack(item: RundownItem, layerId: string): VisualLayer {
  const layer = item.visualLayers.find(candidate => candidate.id === layerId);
  if (!layer) throw new Error('这条轨道已经不在了，请重新拖放');
  return layer;
}

function assertEditable(item: RundownItem, layerId: string | undefined): void {
  if (!layerId) return;
  const layer = requireTrack(item, layerId);
  if (layer.locked) throw new Error(`轨道“${layer.name}”已锁定，先解锁再改`);
}

/** Check the drop before starting any media work, then again when committing. */
export function placementTrack(item: RundownItem, target: ContentTrackTarget): VisualLayer | undefined {
  if (target !== 'top' && 'newTrack' in target) return undefined;
  const layer = target === 'top' ? item.visualLayers[0] : requireTrack(item, target.track);
  if (layer?.locked) throw new Error(`轨道“${layer.name}”已锁定，先解锁再放`);
  return layer;
}

/** The track `span` goes on, creating it when needed (see ContentTrackTarget). */
function claimTrack(item: RundownItem, frameRate: MtcFrameRate, span: Omit<Span, 'layerId' | 'key'>, target: ContentTrackTarget, instant: boolean, stage = false): string {
  if (target !== 'top' && 'newTrack' in target) return insertTrack(item, span.ref, target.newTrack === 'top' ? 0 : item.visualLayers.length, undefined, stage);
  const stageLayers = vjTrackIds(item.cues);
  const layer = target === 'top' ? item.visualLayers.find(candidate => stageLayers.has(candidate.id) === stage) : requireTrack(item, target.track);
  if (!layer) return insertTrack(item, span.ref, 0, undefined, stage);
  if (layer.locked) throw new Error(`轨道“${layer.name}”已锁定，先解锁再放`);
  // A drag between the stage and live picture must never merge their routing or visibility.
  if (stageLayers.has(layer.id) !== stage && (stageLayers.has(layer.id) || item.referenceMediaClips.some(clip => clip.layerId === layer.id)
    || item.cues.some(cue => cue.layerId === layer.id))) return insertTrack(item, span.ref, item.visualLayers.indexOf(layer), undefined, stage);
  return !instant && takenOn(item, frameRate, layer.id, span) ? insertTrack(item, span.ref, item.visualLayers.indexOf(layer), layer, stage) : layer.id;
}

/** Whether another part on `layerId` overlaps `span`. */
function takenOn(item: RundownItem, frameRate: MtcFrameRate, layerId: string, span: Pick<Span, 'ref' | 'start' | 'end'>, candidates?: Span[]): boolean {
  const key = `${span.ref.kind === 'clip' ? 'media' : 'cue'}:${span.ref.id}`;
  return (candidates ?? spansOf(item, frameRate)).some(other => other.layerId === layerId && other.key !== key && overlaps(other, span));
}

function pruneEmptyTracks(item: RundownItem): void {
  const used = new Set([...item.referenceMediaClips.map(clip => clip.layerId), ...item.cues.map(cue => cue.layerId)]);
  item.visualLayers = item.visualLayers.filter(layer => used.has(layer.id));
}

function requireClip(item: RundownItem, id: string): ReferenceMediaClip {
  const clip = item.referenceMediaClips.find(candidate => candidate.id === id);
  if (!clip) throw new Error('这个素材片段已经不在时间线上了');
  return clip;
}

function requireCue(item: RundownItem, id: string): LinkCue {
  const cue = item.cues.find(candidate => candidate.id === id);
  if (!cue) throw new Error('这个 Cue 已经不在时间线上了');
  return cue;
}

/** Add a new clip or cue at its own time, on `target` (see ContentTrackTarget). */
export function placeContentCommand(itemId: string, entry: { clip: ReferenceMediaClip } | { clips: ReferenceMediaClip[] } | { cue: LinkCue }, target: ContentTrackTarget, label = '添加到时间线', now?: () => string): LinkCommand {
  const clips = ('clips' in entry ? entry.clips : 'clip' in entry ? [entry.clip] : []).map(clip => referenceMediaClipSchema.parse(clip));
  if (!clips.length && !('cue' in entry)) throw new Error('请先选择素材');
  const cue = 'cue' in entry ? linkCueSchema.parse(entry.cue) : null;
  return createItemContentCommand(label, itemId, (item, project) => {
    const frameRate = project.timebase.frameRate;
    if (clips.length) {
      // Consecutive files occupy one continuous range. Allocate a single
      // track for the whole drop, keeping lower layers and existing cuts intact.
      const assets = new Set(project.mediaAssets.map(asset => asset.id));
      const ids = new Set(item.referenceMediaClips.map(clip => clip.id));
      const span = clipSpan(clips[0]!, frameRate);
      for (const [index, clip] of clips.entries()) {
        if (!assets.has(clip.assetId)) throw new Error('素材已经不在资源库里了');
        if (ids.has(clip.id)) throw new Error('这个素材片段已经在时间线上了');
        ids.add(clip.id);
        const next = clipSpan(clip, frameRate);
        if (index && next.start !== span.end) throw new Error('素材之间的时间不连续，请重新拖入');
        span.end = next.end;
      }
      const layerId = claimTrack(item, frameRate, span, target, false);
      for (const clip of clips) item.referenceMediaClips.push({ ...structuredClone(clip), layerId });
    }
    if (cue) {
      if (item.cues.some(candidate => candidate.id === cue.id)) throw new Error('这个 Cue 已经在时间线上了');
      const placed = structuredClone(cue);
      if (cueTakesTime(placed) && placed.durationMs === undefined) {
        const action = placed.actions[0];
        const media = action?.kind === 'vj.launch' ? project.mediaAssets.find(asset => asset.id === action.assetId) : undefined;
        placed.durationMs = media?.durationMs || DEFAULT_LENGTH_MS;
      }
      const start = timecodeToFrameNumber(placed.timecode, frameRate);
      const span = cueSpan(placed, frameRate);
      placed.layerId = claimTrack(item, frameRate, span ?? { ref: { kind: 'cue', id: placed.id }, start, end: start + 1 }, target, !span, isVjTrackCue(placed));
      item.cues.push(placed);
    }
    pruneEmptyTracks(item);
  }, now);
}

/** Lay out one run of repeats on one track, with every copy starting at the same source position. */
export function placeRepeatedVideoCommand(itemId: string, clip: ReferenceMediaClip, count: number, target: ContentTrackTarget): LinkCommand {
  if (!Number.isInteger(count) || count < 2 || count > 64) throw new Error('循环次数请填 2 到 64 的整数');
  const first = referenceMediaClipSchema.parse(clip);
  const ids = [first.id, ...Array.from({ length: count - 1 }, () => crypto.randomUUID())];
  return createItemContentCommand('添加循环视频', itemId, (item, project) => {
    if (!project.mediaAssets.some(asset => asset.id === first.assetId && asset.kind === 'video')) throw new Error('请选择资源库中的视频');
    const rate = project.timebase.frameRate;
    const span = clipSpan(first, rate);
    const length = span.end - span.start;
    const end = span.start + length * count;
    if (timecodeToFrameNumber(frameNumberToTimecode(end, rate), rate) !== end) throw new Error('循环结束时间超出时间线范围');
    const layerId = claimTrack(item, rate, { ...span, end }, target, false);
    const existing = new Set(item.referenceMediaClips.map(candidate => candidate.id));
    if (ids.some(id => existing.has(id))) throw new Error('这个素材片段已经在时间线上了');
    item.referenceMediaClips.push(...ids.map((id, index) => ({
      ...structuredClone(first), id, layerId, startTimecode: frameNumberToTimecode(span.start + index * length, rate)
    })));
  });
}

/** Move a clip or cue to start at `startMs`, keeping its length, onto `target`. */
export function moveContentCommand(itemId: string, ref: ContentRef, startMs: number, target: ContentTrackTarget, now?: () => string): LinkCommand {
  return createItemContentCommand(ref.kind === 'clip' ? '移动素材片段' : '移动 Cue', itemId, (item, project) => {
    const frameRate = project.timebase.frameRate;
    const timecode = frameNumberToTimecode(millisecondsToFrameNumber(Math.max(0, startMs), frameRate), frameRate);
    if (ref.kind === 'clip') {
      const clip = requireClip(item, ref.id);
      assertEditable(item, clip.layerId);
      clip.startTimecode = timecode;
      clip.layerId = claimTrack(item, frameRate, clipSpan(clip, frameRate), target, false);
    } else {
      const cue = requireCue(item, ref.id);
      assertEditable(item, cue.layerId);
      cue.timecode = timecode;
      const span = cueSpan(cue, frameRate);
      const start = timecodeToFrameNumber(timecode, frameRate);
      cue.layerId = claimTrack(item, frameRate, span ?? { ref, start, end: start + 1 }, target, !span, isVjTrackCue(cue));
    }
    pruneEmptyTracks(item);
  }, now);
}

/** Whether moving `ref` to start at `startMs` on track `layerId` lands on another
 * part there, so the move puts it on a new track directly above (claimTrack).
 * An instant cue never does. The editor shows this while a part is dragged. */
export function contentPlaceTaken(project: LinkProject, itemId: string, ref: ContentRef, startMs: number, layerId: string): boolean {
  const item = project.rundown.find(candidate => candidate.id === itemId);
  if (!item) throw new Error('节目已经不在了');
  const frameRate = project.timebase.frameRate;
  return placementProbe(item, frameRate)(ref, startMs, layerId);
}

/** Kept by the editor only for the current immutable song. Mutating commands
 * still check their own draft in takenOn, with the same overlap rule. */
export function placementProbe(item: RundownItem, frameRate: MtcFrameRate) {
  const clips = new Map(item.referenceMediaClips.map(clip => [clip.id, clip]));
  const cues = new Map(item.cues.map(cue => [cue.id, cue]));
  const groups = new Map<string, Span[]>();
  for (const span of spansOf(item, frameRate)) {
    if (span.layerId === undefined) continue;
    const group = groups.get(span.layerId);
    if (group) group.push(span);
    else groups.set(span.layerId, [span]);
  }
  const layers = new Map([...groups].map(([id, group]) => [id, new IntervalIndex(group.map(value => ({ start: value.start, end: value.end, value })))]));
  return (ref: ContentRef, startMs: number, layerId: string): boolean => {
    const timecode = frameNumberToTimecode(millisecondsToFrameNumber(Math.max(0, startMs), frameRate), frameRate);
    const span = ref.kind === 'clip' ? clipSpan({ ...(clips.get(ref.id) ?? requireClip(item, ref.id)), startTimecode: timecode }, frameRate)
      : cueSpan({ ...(cues.get(ref.id) ?? requireCue(item, ref.id)), timecode }, frameRate);
    return span !== null && takenOn(item, frameRate, layerId, span, layers.get(layerId)?.between(span.start, span.end) ?? []);
  };
}

/** The range a clip or camera cue can be trimmed to: up to its neighbours on
 * the track, and for video and sound up to the ends of the source file. */
export function contentTrimBounds(project: LinkProject, itemId: string, ref: ContentRef): { minStartMs: number; maxEndMs: number } {
  const item = project.rundown.find(candidate => candidate.id === itemId);
  if (!item) throw new Error('节目已经不在了');
  const frameRate = project.timebase.frameRate;
  const own = ref.kind === 'clip' ? clipSpan(requireClip(item, ref.id), frameRate) : cueSpan(requireCue(item, ref.id), frameRate);
  if (!own) throw new Error('这个 Cue 是一个时间点，没有长度可以修剪');
  const neighbours = spansOf(item, frameRate).filter(span => span.layerId === own.layerId && span.key !== own.key);
  let min = 0, max = Number.MAX_SAFE_INTEGER;
  for (const span of neighbours) {
    if (span.end <= own.start) min = Math.max(min, span.end);
    if (span.start >= own.end) max = Math.min(max, span.start);
  }
  if (ref.kind === 'clip') {
    const clip = requireClip(item, ref.id);
    const sourceMs = project.mediaAssets.find(asset => asset.id === clip.assetId)?.durationMs;
    if (sourceMs !== undefined) {
      const startMs = own.start / playbackFramesPerSecond(frameRate) * 1_000;
      min = Math.max(min, Math.ceil(Math.max(0, startMs - (clip.sourceOffsetMs ?? 0)) / 1_000 * playbackFramesPerSecond(frameRate) - 1e-9));
      max = Math.min(max, Math.floor((startMs - (clip.sourceOffsetMs ?? 0) + sourceMs) / 1_000 * playbackFramesPerSecond(frameRate) + 1e-9));
    }
  }
  const toMs = (frame: number): number => frame / playbackFramesPerSecond(frameRate) * 1_000;
  return { minStartMs: toMs(min), maxEndMs: max === Number.MAX_SAFE_INTEGER ? Number.POSITIVE_INFINITY : toMs(max) };
}

/** Set a clip's or camera cue's range, held to contentTrimBounds and at least a frame. */
export function trimContentCommand(itemId: string, ref: ContentRef, startMs: number, endMs: number, now?: () => string): LinkCommand {
  return createItemContentCommand(ref.kind === 'clip' ? '修剪素材片段' : '修剪 Cue', itemId, (item, project) => {
    const frameRate = project.timebase.frameRate;
    const bounds = contentTrimBounds(project, itemId, ref);
    const minStart = millisecondsToFrameNumber(bounds.minStartMs, frameRate);
    const maxEnd = Number.isFinite(bounds.maxEndMs) ? millisecondsToFrameNumber(bounds.maxEndMs, frameRate) : Number.MAX_SAFE_INTEGER;
    let start = Math.max(minStart, millisecondsToFrameNumber(Math.max(0, startMs), frameRate));
    let end = Math.min(maxEnd, millisecondsToFrameNumber(Math.max(0, endMs), frameRate));
    if (end - start < 1) {
      if (start >= maxEnd) start = maxEnd - 1; else end = start + 1;
    }
    const timecode = frameNumberToTimecode(start, frameRate);
    const durationMs = framesToMs(end - start, frameRate);
    if (ref.kind === 'clip') {
      const clip = requireClip(item, ref.id);
      assertEditable(item, clip.layerId);
      const before = timecodeToFrameNumber(clip.startTimecode, frameRate);
      const offset = Math.max(0, Math.round((clip.sourceOffsetMs ?? 0) + (start - before) / playbackFramesPerSecond(frameRate) * 1_000));
      const sourceMs = project.mediaAssets.find(asset => asset.id === clip.assetId)?.durationMs;
      const length = sourceMs === undefined ? durationMs : Math.min(durationMs, sourceMs - offset);
      cropEffects(clip, Math.round((start - before) * 1000 / playbackFramesPerSecond(frameRate)), length);
      Object.assign(clip, { startTimecode: timecode, sourceOffsetMs: offset, durationMs: length });
    } else {
      const cue = requireCue(item, ref.id);
      assertEditable(item, cue.layerId);
      const before = timecodeToFrameNumber(cue.timecode, frameRate);
      cropEffects(cue, Math.round((start - before) * 1000 / playbackFramesPerSecond(frameRate)), durationMs);
      Object.assign(cue, { timecode, durationMs });
    }
  }, now);
}

/** Cut a clip or camera cue in two at `atMs`; the right part gets `rightId`. */
export function splitContentCommand(itemId: string, ref: ContentRef, atMs: number, rightId: string, createId: () => string = () => crypto.randomUUID(), now?: () => string): LinkCommand {
  const actionIds: string[] = [];
  return createItemContentCommand(ref.kind === 'clip' ? '切割素材片段' : '切割 Cue', itemId, (item, project) => {
    const frameRate = project.timebase.frameRate;
    const at = millisecondsToFrameNumber(Math.max(0, atMs), frameRate);
    const own = ref.kind === 'clip' ? clipSpan(requireClip(item, ref.id), frameRate) : cueSpan(requireCue(item, ref.id), frameRate);
    if (!own) throw new Error('这个 Cue 是一个时间点，不能切割');
    if (at <= own.start || at >= own.end) throw new Error('把播放头放到片段中间再切割');
    assertEditable(item, own.layerId);
    const leftMs = framesToMs(at - own.start, frameRate);
    const timecode = frameNumberToTimecode(at, frameRate);
    if (ref.kind === 'clip') {
      const clip = requireClip(item, ref.id);
      const right = divideClip(clip, leftMs, timecode, rightId);
      item.referenceMediaClips.splice(item.referenceMediaClips.indexOf(clip) + 1, 0, right);
    } else {
      const cue = requireCue(item, ref.id);
      const right: LinkCue = { ...structuredClone(cue), id: rightId, timecode, durationMs: (cue.durationMs ?? 0) - leftMs,
        actions: cue.actions.map((action, index) => ({ ...structuredClone(action), id: actionIds[index] ??= createId() })) };
      cropEffects(right, leftMs, right.durationMs!, true);
      cropEffects(cue, 0, leftMs);
      cue.durationMs = leftMs;
      item.cues.splice(item.cues.indexOf(cue) + 1, 0, right);
    }
  }, now);
}

/** Callers pass visual media only. A junction belongs to the clip on its right. */
export function clipJunctions(clips: readonly PictureClipOwner[], rate: MtcFrameRate) {
  const ends = new Map<string, Map<number, PictureClipOwner>>();
  const junctions = new Map<string, { left: PictureClipOwner; right: PictureClipOwner; atMs: number; limit: number }>();
  for (const clip of clips) {
    if (!clip.layerId) continue;
    let track = ends.get(clip.layerId);
    if (!track) {
      track = new Map<number, PictureClipOwner>();
      ends.set(clip.layerId, track);
    }
    track.set(timecodeToFrameNumber(clip.startTimecode, rate) + durationFrames(clip.durationMs, rate), clip);
  }
  for (const right of clips) {
    if (!right.layerId) continue;
    const start = timecodeToFrameNumber(right.startTimecode, rate);
    const left = ends.get(right.layerId)?.get(start);
    if (left) junctions.set(right.id, { left, right, atMs: timecodeToMilliseconds(right.startTimecode, rate),
      limit: Math.min(20000, left.durationMs, right.durationMs) });
  }
  return junctions;
}

export function clipTransitionPlan(clips: readonly ReferenceMediaClip[], rate: MtcFrameRate) {
  const sides = new Map<string, TransitionSide[]>();
  if (!clips.some(clip => clip.effects?.some(effect => isClipTransition(effect.kind)))) return sides;
  const add = (id: string, side: TransitionSide) => {
    const list = sides.get(id) ?? [];
    list.push(side);
    sides.set(id, list);
  };
  for (const { left: previous, right: clip, limit } of clipJunctions(clips, rate).values()) {
    const cut = clip.effects?.find(effect => isClipTransition(effect.kind));
    if (!cut || !isClipTransition(cut.kind)) continue;
    const duration = Math.min(cut.durationMs, limit);
    const before = Math.floor(duration / 2);
    const shared = { kind: cut.kind, ...(cut.tuning && { tuning: cut.tuning }), disabled: Boolean(cut.disabled || cut.trackHidden) };
    if (before) add(previous.id, { ...shared, outgoing: true, offsetMs: previous.durationMs - before, durationMs: before });
    add(clip.id, { ...shared, outgoing: false, offsetMs: 0, durationMs: duration - before });
  }
  return sides;
}

/** Effect offsets are integer milliseconds relative to the edited clip, never to its file in-point. */
export function clipEffectOffset(clip: PictureClipOwner, rate: MtcFrameRate, atMs: number) {
  const origin = Math.round(timecodeToMilliseconds(clip.startTimecode, rate));
  const span = clipSpan(clip, rate);
  const start = Math.round(atMs);
  if (!Number.isFinite(start) || start < origin || start >= framesToMs(span.end, rate)) return undefined;
  // A drop within the last frame must still be visible before the next clip starts.
  const last = Math.round((span.end - span.start - 1) * 1000 / playbackFramesPerSecond(rate));
  return Math.min(start - origin, last, clip.durationMs - 1);
}

type EffectPart = NonNullable<PictureClipOwner['effects']>[number];
type EffectRun = { clips: PictureClipOwner[]; duration: number; first: EffectPart };

/** A split effect has one id and one animation clock. Never join independent copies or unrelated layers. */
export function effectLayout(clips: readonly PictureClipOwner[], junctions: ReturnType<typeof clipJunctions>) {
  const next = new Map<string, PictureClipOwner>();
  for (const { left, right } of junctions.values()) next.set(left.id, right);
  const runs = new Map<EffectPart, EffectRun>();
  const room = new Map<string, number>();
  // Walk each contiguous track once, even when the file stores clips out of order.
  for (const head of clips) {
    if (junctions.has(head.id)) continue;
    const chain: PictureClipOwner[] = [];
    let tails = new Map<string, EffectRun>();
    for (let clip: PictureClipOwner | undefined = head; clip; clip = next.get(clip.id)) {
      chain.push(clip);
      const pending = new Map<string, EffectRun>();
      for (const part of clip.effects ?? []) {
        if (isClipTransition(part.kind)) continue;
        const previous = tails.get(part.id);
        const first = previous?.first;
        const join = previous && first?.motionSource && part.motionSource && part.offsetMs === 0 &&
          first.kind === part.kind && JSON.stringify(first.tuning) === JSON.stringify(part.tuning) && !!first.disabled === !!part.disabled && !!first.trackHidden === !!part.trackHidden &&
          first.motionSource.durationMs === part.motionSource.durationMs &&
          first.motionSource.offsetMs + previous.duration === part.motionSource.offsetMs;
        const run = join ? previous : { clips: [], duration: 0, first: part };
        run.duration += part.durationMs;
        run.clips.push(clip);
        runs.set(part, run);
        if (part.motionSource && part.offsetMs + part.durationMs === clip.durationMs) pending.set(part.id, run);
      }
      tails = pending;
    }
    let remaining = 0;
    for (const clip of chain.reverse()) {
      remaining += clip.durationMs;
      room.set(clip.id, remaining);
    }
  }
  return { next, runs, room, owners: new Map(clips.map(clip => [clip.id, clip])) };
}

type AddEffect = { tuning?: PictureTuning; effect: Exclude<ClipEffect, ClipTransition>; atMs?: number; durationMs?: number;
  moveFrom?: { clipId: string; effectId: string } };

function placeEffect(item: RundownItem, target: PictureClipOwner, edit: AddEffect, id: string, rate: MtcFrameRate,
  layout: ReturnType<typeof effectLayout> | undefined) {
  const origin = timecodeToMilliseconds(target.startTimecode, rate);
  const at = clipEffectOffset(target, rate, edit.atMs ?? origin);
  if (layout && at === undefined) throw new Error('这里没有选中的画面，请把特效放在机位、图片或视频片段上');
  const offset = at ?? 0;
  const from = edit.moveFrom && layout?.owners.get(edit.moveFrom.clipId);
  if (edit.moveFrom && !from) throw new Error('特效已更改，请重新拖动');
  const previous = from?.effects?.find(entry => entry.id === edit.moveFrom?.effectId);
  const run = previous && layout?.runs.get(previous);
  if (from) {
    assertEditable(item, from.layerId);
    if (!run || previous !== run.first || previous.kind !== edit.effect) throw new Error('特效已更改，请重新拖动');
  }
  const available = (layout?.room.get(target.id) ?? target.durationMs) - offset;
  const duration = edit.durationMs ?? run?.duration ?? Math.min(isChoreography(edit.effect) ? recommendedBeats(edit.effect)*500 : 3000, available);
  if (!Number.isInteger(duration) || duration <= 0 || duration > available) {
    throw new Error('这里的连续画面不够长，请往前移动特效或先缩短时长');
  }
  const slots = new Map<string, number>();
  const oldKeys = new Set<string>(), newKeys: string[] = [];
  if (run) for (const clip of run.clips) {
    oldKeys.add(JSON.stringify([clip.id, run.first.id]));
    slots.set(clip.id, clip.effects!.findIndex(effect => effect.id === run.first.id));
    editEffect(clip, { id: run.first.id, change: 'remove' });
  }
  // Each clip owns only its slice. Reuse the same progress representation as a split clip.
  const clock = run && run.duration === duration ? run.first.motionSource : undefined;
  let clip = target, elapsed = 0;
  while (elapsed < duration) {
    const offsetMs = elapsed ? 0 : offset;
    const durationMs = Math.min(duration - elapsed, clip.durationMs - offsetMs);
    const part = { ...previous, id, kind: edit.effect, offsetMs, durationMs };
    if (edit.tuning) part.tuning = pictureTuningSchema.parse(edit.tuning);
    else if (run && run.duration !== duration && part.tuning?.rhythm) {
      part.tuning = { ...part.tuning };
      delete part.tuning.rhythm;
    }
    if (clock || durationMs !== duration) part.motionSource = {
      offsetMs: (clock?.offsetMs ?? 0) + elapsed, durationMs: clock?.durationMs ?? duration
    };
    else delete part.motionSource;
    const effects = clip.effects ??= [];
    effects.splice(slots.get(clip.id) ?? effects.length, 0, part);
    newKeys.push(JSON.stringify([clip.id, id]));
    elapsed += durationMs;
    if (elapsed < duration) clip = layout!.next.get(clip.id)!;
  }
  if (run) for (const group of item.editorTracks?.groups ?? []) {
    const owns = group.blocks.includes(JSON.stringify([from!.id, run.first.id]));
    group.blocks = group.blocks.filter(key => !oldKeys.has(key));
    if (owns) group.blocks.push(...newKeys);
  }
}

export type ClipPictureEdit = { clearCrop: true } | { adjustment: NonNullable<ReferenceMediaClip['canvasTransform']['adjustment']> } | { transform: ReferenceMediaClip['canvasTransform'] } | { assetId: string }
  | AddEffect | { effectEdit: EffectEdit } | { removeEffects: readonly { clipId: string; effectId: string }[] }
  | { transition: ClipTransition | null; durationMs: number; moveFrom?: { clipId: string; effectId: string } };

/** Picture edits never change the clip's identity, timing, independent sound, or cues. */
export function editClipPicturesCommand(itemId: string, ids: readonly string[],
  edit: ClipPictureEdit): LinkCommand & { effectId: string } {
  const selected = new Set(ids);
  const effectId = 'effect' in edit || 'transition' in edit ? crypto.randomUUID() : '';
  const title = 'clearCrop' in edit ? '清除片段裁剪' : 'removeEffects' in edit ? '删除画面特效' : 'transition' in edit ? '修改素材转场' : 'adjustment' in edit ? '应用调色' : 'assetId' in edit ? '替换片段画面' : 'effect' in edit ? '添加画面特效' : 'effectEdit' in edit ? '编辑特效片段' : '粘贴画面属性';
  const command = createItemContentCommand('effect' in edit && edit.moveFrom ? '移动画面特效' : title, itemId, (item, project) => {
    const media = new Map(project.mediaAssets.map(asset => [asset.id, asset]));
    const source = 'assetId' in edit ? media.get(edit.assetId) : undefined;
    const locked = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
    // Identify each slice by its owner as well as its effect ID. Split clips share an ID.
    const removals = new Map<string, Set<string>>();
    if ('removeEffects' in edit) {
      for (const { clipId, effectId } of edit.removeEffects) {
        if (!selected.has(clipId)) throw new Error('选中的特效已变化，请重新选择');
        const ids = removals.get(clipId) ?? new Set<string>();
        ids.add(effectId);
        removals.set(clipId, ids);
      }
    }
    const effectsOnly = 'effect' in edit || 'effectEdit' in edit || 'removeEffects' in edit;
    const cameras = effectsOnly ? cameraPictures(item) : [];
    const owners: PictureClipOwner[] = cameras.length ? [...item.referenceMediaClips, ...cameras] : item.referenceMediaClips;
    const movingOnly = 'effect' in edit && isShutterEffect(edit.effect);
    const continuous = 'effect' in edit && selected.size === 1;
    const visual = (('transition' in edit && edit.transition) || continuous)
      ? owners.filter(clip => {
        if ('camera' in clip) return true;
        const kind = media.get(clip.assetId)?.kind;
        return kind === 'video' || (!movingOnly && kind === 'image');
      }) : [];
    const junctions = clipJunctions(visual, project.timebase.frameRate);
    const layout = continuous ? effectLayout(visual, junctions) : undefined;
    let movedTransition: EffectPart | undefined;
    if ('transition' in edit && edit.moveFrom) {
      const from = requireClip(item, edit.moveFrom.clipId);
      assertEditable(item, from.layerId);
      const cut = from.effects?.find(effect => effect.id === edit.moveFrom?.effectId);
      if (!edit.transition || selected.size !== 1 || selected.has(from.id) || cut?.kind !== edit.transition || cut.trackHidden || cut.disabled) {
        throw new Error('转场已更改，请重新拖动');
      }
      movedTransition = cut;
      editEffect(from, { id: cut.id, change: 'remove' });
    }
    let count = 0;
    for (const clip of owners) {
      if (!selected.has(clip.id)) continue;
      count++;
      if (clip.layerId && locked.has(clip.layerId)) assertEditable(item, clip.layerId);
      const kind = 'camera' in clip ? 'camera' : media.get(clip.assetId)?.kind;
      if (!kind || kind === 'audio') throw new Error('请只选择机位、图片或视频片段');
      if ('removeEffects' in edit) {
        const ids = removals.get(clip.id);
        if (!ids || !clip.effects) throw new Error('选中的特效已变化，请重新选择');
        const keep = clip.effects.filter(effect => !ids.has(effect.id) || isClipTransition(effect.kind));
        if (clip.effects.length - keep.length !== ids.size) throw new Error('选中的特效已变化，请重新选择');
        if (keep.length) clip.effects = keep;
        else delete clip.effects;
        continue;
      }
      if (movingOnly && kind === 'image') throw new Error('慢门需要连续画面，请把特效放到机位或视频片段上');
      if ('effectEdit' in edit) {
        const { change } = edit.effectEdit;
        if (typeof change === 'object' && 'kind' in change && isShutterEffect(change.kind) && kind === 'image') {
          throw new Error('慢门需要连续画面，请把特效放到机位或视频片段上');
        }
        editEffect(clip, edit.effectEdit);
        continue;
      }
      if ('effect' in edit) {
        placeEffect(item, clip, edit, effectId, project.timebase.frameRate, layout);
        continue;
      }
      if ('camera' in clip) throw new Error('请先选择图片或视频片段');
      if ('clearCrop' in edit) {
        clip.canvasTransform = { ...clip.canvasTransform };
        delete clip.canvasTransform.crop;
        clip.obsTransform = 'project';
        continue;
      }
      if ('transition' in edit) {
        const existing = clip.effects?.find(effect => isClipTransition(effect.kind));
        if (!edit.transition) {
          if (existing) editEffect(clip, { id: existing.id, change: 'remove' });
          continue;
        }
        if (!Number.isInteger(edit.durationMs) || edit.durationMs < 1 || edit.durationMs > 20000) throw new Error('请检查素材转场时长');
        const junction = junctions?.get(clip.id);
        if (!junction) throw new Error('请将转场拖到同一轨道上两段相接的素材之间');
        const durationMs = Math.min(edit.durationMs, junction.limit);
        if (existing) {
          if (movedTransition) {
            if (movedTransition.tuning) existing.tuning = movedTransition.tuning;
            else delete existing.tuning;
          }
          Object.assign(existing, { kind: edit.transition, durationMs });
        } else (clip.effects ??= []).push({ kind: edit.transition, id: effectId, durationMs, offsetMs: 0,
          ...(movedTransition?.tuning && { tuning: movedTransition.tuning }) });
        continue;
      }
      if ('adjustment' in edit) {
        clip.canvasTransform = { ...clip.canvasTransform, adjustment: { ...edit.adjustment } };
        clip.obsTransform = 'project';
        continue;
      }
      if ('transform' in edit) {
        clip.canvasTransform = edit.transform;
        clip.obsTransform = 'project';
        continue;
      }
      if (!source || source.kind === 'audio') throw new Error('请选择图片或视频来替换画面');
      if (source.kind === 'video' && (source.durationMs === undefined || source.durationMs < clip.durationMs)) {
        throw new Error('新视频不够长，请先缩短“' + clip.label + '”或换一段更长的视频');
      }
      clip.assetId = source.id;
      clip.label = source.name;
      clip.sourceOffsetMs = 0;
      // Never switch on the replacement video's sound or replace an independent soundtrack.
      clip.embeddedAudioEnabled = false;
    }
    for (const owner of cameras) {
      if (owner.effects) owner.camera.effects = owner.effects;
      else delete owner.camera.effects;
    }
    if (!count || count !== selected.size) throw new Error('选中的片段已经变了，请重新选择');
  });
  return Object.assign(command, { effectId });
}

/** One pass through a song and one history entry, even when many tracks cross the playhead.
 * A trim to the playhead simply keeps the corresponding half of the same frame-accurate cut. */
export type ClipCut = 'split' | 'start' | 'end';

function divideClip(clip: ReferenceMediaClip, leftMs: number, timecode: ReferenceMediaClip['startTimecode'], id: string): ReferenceMediaClip {
  const right = { ...clip, id, startTimecode: timecode, durationMs: clip.durationMs - leftMs, sourceOffsetMs: (clip.sourceOffsetMs ?? 0) + leftMs };
  cropEffects(right, leftMs, right.durationMs, true);
  cropEffects(clip, 0, leftMs);
  clip.durationMs = leftMs;
  return right;
}

export function cutClipsAtCommand(itemId: string, ids: readonly string[], atMs: number, mode: ClipCut): LinkCommand {
  const selected = new Set(ids);
  // Even Select All only needs an id for each clip actually split. Reuse it on redo.
  const rightIds = new Map<string, string>();
  return createItemContentCommand(mode === 'split' ? '批量分割素材片段' : '批量修剪素材片段', itemId, (item, project) => {
    const rate = project.timebase.frameRate;
    const at = millisecondsToFrameNumber(atMs, rate);
    const locked = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
    const timecode = frameNumberToTimecode(at, rate);
    const clips: ReferenceMediaClip[] = [];
    let changes = 0;
    for (const clip of item.referenceMediaClips) {
      if (!selected.has(clip.id) || (clip.layerId && locked.has(clip.layerId))) { clips.push(clip); continue; }
      const span = clipSpan(clip, rate);
      if (at <= span.start || at >= span.end) { clips.push(clip); continue; }
      changes++;
      if (mode === 'split' && !rightIds.has(clip.id)) rightIds.set(clip.id, crypto.randomUUID());
      const right = divideClip(clip, framesToMs(at - span.start, rate), timecode, rightIds.get(clip.id) ?? clip.id);
      if (mode !== 'start') clips.push(clip);
      if (mode !== 'end') clips.push(right);
    }
    item.referenceMediaClips = clips;
    if (!changes) throw new Error('请把播放头放到未锁定的素材片段中间');
  });
}

/** The layers are captured top first. A cut can remove entire layers, so keep their neighbours too. */
export type ClipBundle = { clips: readonly ReferenceMediaClip[]; cues?: readonly LinkCue[]; layers: readonly string[] };

function bundleSpan(entry: ReferenceMediaClip | LinkCue, rate: MtcFrameRate): Span {
  if ('startTimecode' in entry) return clipSpan(entry, rate);
  const start = timecodeToFrameNumber(entry.timecode, rate);
  return cueSpan(entry, rate) ?? { ref: { kind: 'cue', id: entry.id }, layerId: entry.layerId, start, end: start, key: 'cue:' + entry.id };
}

/** Shift every start by the same frame count. If a destination is busy, lift that whole row
 * together. Gaps in a selection stay gaps and never overwrite the content beneath them. */
export function placeClipBundleCommand(itemId: string, bundle: ClipBundle, at: number | 'after', operation: 'copy' | 'move' = 'copy') {
  // Cue actions have project-wide IDs too. Allocate once so redo reproduces the same group.
  const snapshot = [...bundle.clips, ...(bundle.cues ?? []).map(cue => operation === 'move' ? cue :
    { ...cue, actions: cue.actions.map(action => ({ ...action, id: crypto.randomUUID() })) })];
  const ids = snapshot.map(entry => operation === 'move' ? entry.id : crypto.randomUUID());
  const command = createItemContentCommand(operation === 'move' ? '移动选中片段' : '复制选中片段', itemId, (item, project) => {
    const frameRate = project.timebase.frameRate;
    // Moving always reads the current song. An old selection cannot overwrite an edit or bypass a lock.
    const existing = operation === 'move' ? new Map([...item.referenceMediaClips, ...item.cues].map(entry => [entry.id, entry])) : null;
    const parts = existing ? ids.map(id => {
      const part = existing.get(id);
      if (!part) throw new Error('片段已更改，请重新选择');
      return part;
    }) : snapshot;
    if (!parts.length || new Set(parts.map(part => part.id)).size !== parts.length) throw new Error('请重新选择片段');
    const assets = new Set(project.mediaAssets.map(asset => asset.id));
    const vjLayers = vjTrackIds(item.cues);
    const spans = parts.map(part => bundleSpan(part, frameRate));
    const first = spans.reduce((min, span) => Math.min(min, span.start), Infinity);
    const shift = (at === 'after' ? spans.reduce((max, span) => Math.max(max, span.end), 0) : millisecondsToFrameNumber(at, frameRate)) - first;
    if (operation === 'move') {
      const moving = new Set(ids);
      const before = item.referenceMediaClips.length + item.cues.length;
      item.referenceMediaClips = item.referenceMediaClips.filter(clip => !moving.has(clip.id));
      item.cues = item.cues.filter(cue => !moving.has(cue.id));
      if (before - item.referenceMediaClips.length - item.cues.length !== ids.length) throw new Error('片段已更改，请重新选择');
    }
    const rows = new Map<string, (ReferenceMediaClip | LinkCue)[]>();
    for (const [index, part] of parts.entries()) {
      if ('assetId' in part && !assets.has(part.assetId)) throw new Error('素材已经不在资源库里了');
      if (!part.layerId) throw new Error('片段没有轨道，请重新选择');
      const row = rows.get(part.layerId) ?? [];
      const time = frameNumberToTimecode(spans[index]!.start + shift, frameRate);
      row.push('startTimecode' in part ? { ...part, id: ids[index]!, startTimecode: time } : { ...part, id: ids[index]!, timecode: time });
      rows.set(part.layerId, row);
    }
    const occupied = new Map<string, Span[]>();
    for (const span of spansOf(item, frameRate)) {
      if (!span.layerId || !rows.has(span.layerId)) continue;
      const group = occupied.get(span.layerId) ?? [];
      group.push(span);
      occupied.set(span.layerId, group);
    }
    // Rebuild missing rows from bottom to top, directly above the closest surviving lower layer.
    const layers = new Map(item.visualLayers.map(layer => [layer.id, layer]));
    let below: string | undefined;
    for (const id of [...bundle.layers].reverse()) {
      const row = rows.get(id);
      const layer = layers.get(id);
      if (!row) { if (layer) below = id; continue; }
      if (layer?.locked) throw new Error(`轨道“${layer.name}”已锁定，先解锁再改`);
      const index = new IntervalIndex((occupied.get(id) ?? []).map(value => ({ start: value.start, end: value.end, value })));
      const stage = row.some(part => 'actions' in part && isVjTrackCue(part));
      if (stage && !row.every(part => 'actions' in part && isVjTrackCue(part))) throw new Error('请将 VJ 和其他画面分轨放置');
      const ranges = row.map(part => bundleSpan(part, frameRate)).filter(span => span.end > span.start).sort((a, b) => a.start - b.start);
      if (ranges.some((span, i) => i > 0 && overlaps(ranges[i - 1]!, span))) throw new Error('选中的片段有重叠，请重新选择');
      const taken = ranges.some(span => index.between(span.start, span.end).some(other => overlaps(other, span)));
      const anchor = layer?.id ?? below;
      const target = layer && !taken && vjLayers.has(id) === stage ? id : insertTrack(item, bundleSpan(row[0]!, frameRate).ref,
        anchor ? item.visualLayers.findIndex(entry => entry.id === anchor) : item.visualLayers.length, layer, stage);
      for (const copy of row) {
        if ('startTimecode' in copy) item.referenceMediaClips.push({ ...copy, layerId: target });
        else item.cues.push({ ...copy, layerId: target });
      }
      rows.delete(id);
      below = target;
    }
    if (rows.size) throw new Error('轨道已更改，请重新选择片段');
    pruneEmptyTracks(item);
  });
  return { command, ids };
}

export function removeContentCommand(itemId: string, refs: readonly ContentRef[], now?: () => string): LinkCommand {
  return createItemContentCommand(refs.length > 1 ? `删除 ${refs.length} 个片段` : refs[0]?.kind === 'cue' ? '删除 Cue' : '删除素材片段', itemId, (item) => {
    const clips = new Set(refs.filter(ref => ref.kind === 'clip').map(ref => ref.id));
    const cues = new Set(refs.filter(ref => ref.kind === 'cue').map(ref => ref.id));
    const tracks = new Set<string>();
    for (const clip of item.referenceMediaClips) if (clips.has(clip.id) && clip.layerId) tracks.add(clip.layerId);
    for (const cue of item.cues) if (cues.has(cue.id) && cue.layerId) tracks.add(cue.layerId);
    for (const layer of item.visualLayers) if (tracks.has(layer.id) && layer.locked) assertEditable(item, layer.id);
    const before = item.referenceMediaClips.length + item.cues.length;
    item.referenceMediaClips = item.referenceMediaClips.filter(clip => !clips.has(clip.id));
    item.cues = item.cues.filter(cue => !cues.has(cue.id));
    if (before - item.referenceMediaClips.length - item.cues.length !== clips.size + cues.size) throw new Error('片段已经不在时间线上了，请重新选择');
    pruneEmptyTracks(item);
  }, now);
}

/** The song's clips and cues, every one `deltaFrames` later (earlier when negative), on the same tracks and with the
 * same lengths, so their order and overlaps stay as they are. Of a song's timed fields only these two are the content
 * timeline's: clip `startTimecode` and cue `timecode`. Clip `sourceOffsetMs`/`durationMs`, cue `durationMs` and action
 * durations are lengths; tracks have no time. A part that would start before the song's start refuses the move. */
export function shiftContent(item: RundownItem, deltaFrames: number, frameRate: MtcFrameRate): Pick<RundownItem, 'referenceMediaClips' | 'cues' | 'pixelTrack'> {
  if (!Number.isSafeInteger(deltaFrames)) throw new Error('挪动的帧数无效');
  const moved = (timecode: LinkCue['timecode']): LinkCue['timecode'] => {
    const frame = timecodeToFrameNumber(timecode, frameRate) + deltaFrames;
    if (frame < 0) throw new Error('前面的空白里还有机位、素材或 Cue，请先挪开');
    return frameNumberToTimecode(frame, frameRate);
  };
  return {
    ...(item.pixelTrack ? { pixelTrack: { ...item.pixelTrack, cues: item.pixelTrack.cues.map(cue => {
      const startMs = cue.startMs + Math.round(deltaFrames * 1000 / playbackFramesPerSecond(frameRate));
      if (startMs < 0 || startMs + cue.durationMs > 86_400_000) throw new Error('挪动后灯箱片段超出时间线');
      return { ...cue, startMs };
    }) } } : {}),
    referenceMediaClips: item.referenceMediaClips.map(clip => ({ ...clip, startTimecode: moved(clip.startTimecode) })),
    cues: item.cues.map(cue => ({ ...cue, timecode: moved(cue.timecode) }))
  };
}

/** Where the song's earliest part starts and its latest part ends, in ms; null without parts. Instant cues count
 * where they are; a camera cue saved without a length counts where it starts. */
export function contentTimeRange(item: RundownItem, frameRate: MtcFrameRate): { startMs: number; endMs: number } | null {
  const pixels = item.pixelTrack?.cues;
  if (!item.referenceMediaClips.length && !item.cues.length && !pixels?.length) return null;
  let first = Infinity, last = -Infinity;
  for (const clip of item.referenceMediaClips) {
    const span = clipSpan(clip, frameRate);
    first = Math.min(first, span.start);
    last = Math.max(last, span.end);
  }
  for (const cue of item.cues) {
    const span = cueSpan(cue, frameRate);
    const start = span?.start ?? timecodeToFrameNumber(cue.timecode, frameRate);
    first = Math.min(first, start);
    last = Math.max(last, span?.end ?? start);
  }
  const toMs = (frame: number): number => frame / playbackFramesPerSecond(frameRate) * 1_000;
  const lastPixel = pixels?.at(-1);
  return { startMs: Math.min(toMs(first), pixels?.[0]?.startMs ?? Infinity),
    endMs: Math.max(toMs(last), lastPixel ? lastPixel.startMs + lastPixel.durationMs : -Infinity) };
}

/** Whether each song object is under the rules, per frame rate. Songs are never changed in place (every change is a
 * LinkCommand), so this is worked out once per song object: after an edit only the changed song is looked at again. */
const tidiness = new WeakMap<RundownItem, Map<MtcFrameRate, boolean>>();
function needsNormalizing(project: LinkProject, item: RundownItem): boolean {
  const frameRate = project.timebase.frameRate;
  const known = tidiness.get(item) ?? new Map<MtcFrameRate, boolean>();
  let untidy = known.get(frameRate);
  if (untidy === undefined) {
    untidy = breaksTimelineRules(item, frameRate);
    known.set(frameRate, untidy);
    tidiness.set(item, known);
  }
  return untidy;
}

function breaksTimelineRules(item: RundownItem, frameRate: MtcFrameRate): boolean {
  if (hasSharedVjTracks(item)) return true;
  if (item.referenceMediaClips.some(clip => !clip.layerId) || item.cues.some(cue => !cue.layerId)) return true;
  if (item.cues.some(cue => cue.durationMs === undefined && cueTakesTime(cue))) return true;
  const used = new Set([...item.referenceMediaClips.map(clip => clip.layerId), ...item.cues.map(cue => cue.layerId)]);
  if (item.visualLayers.some(layer => !used.has(layer.id))) return true;
  const byTrack = new Map<string, Span[]>();
  for (const span of spansOf(item, frameRate)) {
    const group = byTrack.get(span.layerId!);
    if (group) group.push(span);
    else byTrack.set(span.layerId!, [span]);
  }
  for (const spans of byTrack.values()) {
    spans.sort((a, b) => a.start - b.start);
    for (let index = 1; index < spans.length; index++) if (spans[index]!.start < spans[index - 1]!.end) return true;
  }
  return false;
}

/** Bring one programme under the timeline rules, keeping what it played:
 * 1. camera cues without a length get the frames they were on air for;
 * 2. clips and cues without a track go onto the top track, or a new top track
 *    where it is taken (clips first, so cameras stay above them as before);
 * 3. where a track holds overlapping parts, each later part moves to a new
 *    track directly above everything it overlaps, so it still covers them;
 * 4. empty tracks are removed. */
function normalizeItem(project: LinkProject, source: RundownItem): RundownItem {
  const frameRate = project.timebase.frameRate;
  const item = draftItemContent(source);
  separateVjTracks(item);
  const ends = impliedSceneEnds(project, item);
  for (const cue of item.cues) {
    const end = ends.get(cue.id);
    if (end !== undefined) cue.durationMs = framesToMs(end - timecodeToFrameNumber(cue.timecode, frameRate), frameRate);
  }
  const byStart = <T extends { id: string }>(entries: T[], start: (entry: T) => number): T[] => [...entries].sort((a, b) => start(a) - start(b) || a.id.localeCompare(b.id));
  for (const clip of byStart(item.referenceMediaClips.filter(entry => !entry.layerId), clip => timecodeToFrameNumber(clip.startTimecode, frameRate))) {
    clip.layerId = claimTrack(item, frameRate, clipSpan(clip, frameRate), 'top', false);
  }
  for (const cue of byStart(item.cues.filter(entry => !entry.layerId), cue => timecodeToFrameNumber(cue.timecode, frameRate))) {
    const span = cueSpan(cue, frameRate);
    const start = timecodeToFrameNumber(cue.timecode, frameRate);
    cue.layerId = claimTrack(item, frameRate, span ?? { ref: { kind: 'cue', id: cue.id }, start, end: start + 1 }, 'top', !span, isVjTrackCue(cue));
  }
  const spansByLayer = new Map<string | undefined, Span[]>();
  for (const span of spansOf(item, frameRate)) {
    const group = spansByLayer.get(span.layerId);
    if (group) group.push(span);
    else spansByLayer.set(span.layerId, [span]);
  }
  for (const layer of [...item.visualLayers]) {
    // Same start: the smaller key was on top before, so it is lifted last.
    const spans = spansByLayer.get(layer.id);
    if (!spans) continue;
    spans.sort((a, b) => a.start - b.start || b.key.localeCompare(a.key));
    const lanes: string[] = [layer.id];
    // Starts never move backwards. A new part goes above the highest lane still occupied.
    const laneEnds: number[] = [];
    for (const span of spans) {
      while (laneEnds.length && laneEnds[laneEnds.length - 1]! <= span.start) laneEnds.pop();
      const lane = laneEnds.length;
      if (lane === lanes.length) lanes.push(insertTrack(item, span.ref, item.visualLayers.indexOf(requireTrack(item, lanes[lane - 1]!)), layer));
      laneEnds.push(span.end);
      if (lane === 0) continue;
      const entry = span.ref.kind === 'clip' ? requireClip(item, span.ref.id) : requireCue(item, span.ref.id);
      entry.layerId = lanes[lane];
    }
  }
  pruneEmptyTracks(item);
  return commitItemContent(source, item);
}

/** The project with every programme under the content timeline rules; the same
 * object when nothing had to change. Applied on opening and after each edit.
 * Only the songs it changes are checked again (validateItemRelations). */
export function normalizeContentTimeline(project: LinkProject): LinkProject {
  if (!project.rundown.some(item => needsNormalizing(project, item))) return project;
  const normalized = new Set<RundownItem>();
  const next = { ...project, rundown: project.rundown.map((item) => {
    if (!needsNormalizing(project, item)) return item;
    const tidy = normalizeItem(project, item);
    normalized.add(tidy);
    return tidy;
  }) };
  const versioned = withSchemaVersion(next);
  for (const item of normalized) validateItemRelations(versioned, item);
  return versioned;
}

/** Every edit leaves the content timeline under its rules, in the same undo step. */
export function withContentTimeline(command: LinkCommand): LinkCommand {
  if (command.scope === 'lighting') return command;
  return { ...command, execute: project => normalizeContentTimeline(command.execute(project)) };
}
