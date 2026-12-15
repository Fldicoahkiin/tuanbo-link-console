import { outputLayers } from './editor-track-layout';
import { needsSourceSize } from './media-obs-transform';
import { compileClipLooks } from './clip-effects';
import { firstAfter, IntervalIndex } from './interval-index';
export { IntervalIndex } from './interval-index';
import { compileManagedMediaTimeline, type ManagedMediaEvent } from './managed-media-timeline';
import { resolveTimelineCueSpan } from './timeline-state';
import { clipTransitionPlan, impliedSceneEnds, isCameraCue } from './content-timeline';
import { playbackFramesPerSecond, timecodeToFrameNumber } from './mtc-timecode';
import type { RuntimeUpdate } from './cue-runtime';
import type { CompositionLayer, OnAirPicture, PictureClip, PictureShow, PictureTarget } from './on-air-picture';
import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, type LinkCue, type LinkProject } from '@tb/schema';

/** A single immutable song revision shared by its preloader and playback session.
 * Runtime decoder reservations, reports and playheads never live on this object. */
export class CompiledPicturePlan {
  readonly events: readonly ManagedMediaEvent[];
  readonly timeline: SceneOutputTimeline;
  constructor(readonly project: LinkProject, readonly itemId: string) {
    const events = compileManagedMediaTimeline(project, itemId).events;
    this.events = events;
    this.timeline = new SceneOutputTimeline(project, itemId, events);
  }
}

type SceneWork = { media: ManagedMediaEvent[]; cues: RuntimeUpdate['dueCues'] };
/** The camera scene and clips the output shows at `frame`, top first, for a
 * preview drawn without OBS. Read from `pictureAt`. */
export type ScenePicture = { camera: LinkCue | null; clipIds: string[] };
export type FrameRange = { start: number; end: number };
type Scene = { cue: LinkCue; start: number; end: number };
type Media = { event: ManagedMediaEvent; end: number };
type Show = { show: PictureShow; order: number };
type SceneIndex = {
  projectId: string; itemId: string; layers: ReadonlyMap<string, number>;
  scenes: Scene[];
  media: Media[];
  cues: ReadonlyMap<string, LinkCue>;
  events: ReadonlyMap<string, ManagedMediaEvent>;
  /** The clip each clip carries on from: same decoder, ending on its first frame, at the source position it starts from. */
  continues: ReadonlyMap<string, string>;
  /** Scenes by end, for the one kept on program when no track has a picture. */
  byEnd: Scene[];
  ends: number[];
  cuts: number[];
  activeScenes: IntervalIndex<Scene>;
  activeMedia: IntervalIndex<ManagedMediaEvent>;
  activeShows: IntervalIndex<Show>;
  showCues: ReadonlySet<string>;
};

/**
 * What the output shows at each frame of one song: the only place that works it
 * out (design 01 §4.1). `pictureAt` is the rule; the output work (`at`), the
 * preview without OBS (`picture`), the dimmed covered stretches (`airtime`), the
 * preload plan and the editor's timeline state (`TimelineStateIndex`) all read it.
 *
 * The rule: the top track first; a camera is a whole frame, so nothing below the
 * first camera is in the picture (those clips are `covered`); sound has no
 * picture, so no camera covers it; with no picture on any track the last camera
 * that ended stays on program. "Show source" cues are open for their length.
 *
 * Owned by a playback session or an editor revision. Ordinary frames do not
 * compile the project, and document history cannot retain a global cache of
 * every old revision.
 */
export class SceneOutputTimeline {
  private readonly index: SceneIndex;
  private readonly fps: number;
  private readonly frameRate: LinkProject['timebase']['frameRate'];
  private readonly looks = new Map<string, ReturnType<typeof compileClipLooks>>();
  private readonly motions?: IntervalIndex<string>;
  readonly cameraLookScenes: readonly string[];
  readonly transitionSides: ReturnType<typeof clipTransitionPlan> = new Map();
  constructor(project: LinkProject, itemId: string, events = compileManagedMediaTimeline(project, itemId).events) {
    const frameRate = project.timebase.frameRate;
    this.frameRate = frameRate;
    this.fps = playbackFramesPerSecond(frameRate);
    const item = project.rundown.find(entry => entry.id === itemId);
    if (!item) throw new Error('定位节目不存在');
    const layers = new Map(item.visualLayers.map((layer, order) => [layer.id, order]));
    const visible = new Set(outputLayers(item.visualLayers).filter(layer => layer.visible).map(layer => layer.id));
    // A camera saved without a length (older projects) plays the frames it did before.
    const implied = impliedSceneEnds(project, item);
    const scenes = item.cues.filter(cue => cue.enabled && (!cue.layerId || visible.has(cue.layerId)) && isCameraCue(cue))
      .map(cue => ({ cue, start: timecodeToFrameNumber(cue.timecode, frameRate),
        end: implied.get(cue.id) ?? resolveTimelineCueSpan(cue, frameRate).endFrame }))
      .sort((a, b) => a.start - b.start);
    const stops = new Map(events.filter(event => event.phase === 'stop').map(event => [event.clipId, event.frameNumber]));
    const starts = events.filter(event => event.phase === 'start');
    const effectCuts: number[] = [];
    const motions: (FrameRange & { value: string })[] = [];
    const cameras = new Set<string>();
    for (const { cue, start, end } of scenes) {
      if (!cue.effects?.length) continue;
      const looks = compileClipLooks({ effects: cue.effects, canvasTransform: DEFAULT_REFERENCE_CANVAS_TRANSFORM },
        { kind: 'video', ...project.outputCanvas }, start, frameRate);
      if (!looks.frames.length || looks.frames[0]! >= end) continue;
      for (const action of cue.actions) if (action.kind === 'obs.setProgramScene') cameras.add(action.sceneName);
      this.looks.set(cue.id, looks);
      for (const range of looks.motionRanges) motions.push({ ...range, value: cue.id });
      for (const frame of looks.frames) if (frame < end) effectCuts.push(frame);
    }
    this.cameraLookScenes = [...cameras];
    if (item.referenceMediaClips.some(clip => clip.effects?.length)) {
      const clips = new Map(item.referenceMediaClips.map(clip => [clip.id, clip]));
      const assets = new Map(project.mediaAssets.map(asset => [asset.id, asset]));
      this.transitionSides = clipTransitionPlan(item.referenceMediaClips.filter(clip => assets.get(clip.assetId)?.kind !== 'audio'), frameRate);
      for (const event of starts) {
        const clip = clips.get(event.clipId), asset = assets.get(event.assetId);
        const sides = this.transitionSides.get(event.clipId);
        if (!clip || (!clip.effects?.length && !sides) || !asset || asset.kind === 'audio') continue;
        const looks = compileClipLooks(clip, asset, event.frameNumber, frameRate, sides);
        this.looks.set(clip.id, looks);
        for (const range of looks.motionRanges) motions.push({ ...range, value: clip.id });
        for (const frame of looks.frames) if (frame < (stops.get(clip.id) ?? 0)) effectCuts.push(frame);
      }
    }
    if (motions.length) this.motions = new IntervalIndex(motions);
    const media = starts.map(event => ({ event, end: stops.get(event.clipId) ?? -1 }));
    // A show cue is a span on a track; one that is off, or on a hidden track, never opens.
    // One without a length has no span (opening a project refuses it; the playback session still plays its point).
    const shows = item.cues.flatMap((cue, order) => {
      if (!cue.enabled || !cue.layerId || !visible.has(cue.layerId) || cue.durationMs === undefined) return [];
      const actions = cue.actions.flatMap(action => action.kind === 'obs.setSceneItemEnabled' && action.enabled ? [action] : []);
      if (!actions.length) return [];
      const span = resolveTimelineCueSpan(cue, frameRate);
      const layerId = cue.layerId;
      return actions.map(action => ({ start: span.startFrame, end: span.endFrame, value: { order,
        show: { cueId: cue.id, actionId: action.id, sceneName: action.sceneName, sourceName: action.sourceName, layerId } } }));
    });
    const order = (cue: LinkCue): number => cue.layerId ? layers.get(cue.layerId) ?? -1 : -1;
    this.index = { projectId: project.projectId, itemId, layers, scenes, media,
      cues: new Map(item.cues.map(cue => [cue.id, cue])),
      events: new Map(starts.map(event => [event.clipId, event])),
      continues: continuations(media, this.fps),
      byEnd: [...scenes].sort((a, b) => a.end - b.end || order(b.cue) - order(a.cue) || a.start - b.start),
      ends: scenes.map(scene => scene.end).sort((a, b) => a - b),
      cuts: [...new Set([...effectCuts, ...media.flatMap(entry => [entry.event.frameNumber, entry.end]),
        ...scenes.flatMap(entry => [entry.start, entry.end]), ...shows.flatMap(entry => [entry.start, entry.end])])]
        .filter(frame => frame >= 0).sort((a, b) => a - b),
      activeScenes: new IntervalIndex(scenes.map(scene => ({ start: scene.start, end: scene.end, value: scene }))),
      activeMedia: new IntervalIndex(media.map(entry => ({ start: entry.event.frameNumber, end: entry.end, value: entry.event }))),
      activeShows: new IntervalIndex(shows), showCues: new Set(shows.map(entry => entry.value.show.cueId)) };
  }

  /** A look can start or end inside a camera. The transition belongs to the camera cut only. */
  cameraCue(id: string | null, frame: number) {
    const cue = id === null ? undefined : this.index.cues.get(id);
    if (!cue) return;
    const inside = cue.effects?.length && timecodeToFrameNumber(cue.timecode, this.frameRate) !== frame;
    const actions = cue.actions.filter(action => action.kind === 'obs.setProgramScene').map(action => {
      if (!inside || !action.transition) return action;
      const redraw = { ...action };
      delete redraw.transition;
      return redraw;
    });
    return { ...cue, actions };
  }

  /** Stopped preview and playback must carry the same timed look to OBS. */
  compositionCue(target: Extract<PictureTarget, { kind: 'composition' }>, picture: OnAirPicture, updateOnly = false): LinkCue {
    const id = `timeline-composition:${this.index.itemId}`;
    const camera = target.layers.find(layer => layer.transform);
    const transition = camera && picture.camera && !updateOnly
      ? this.cameraCue(picture.camera.cueId, picture.frame)?.actions.find(action => action.sceneName === camera.sceneName)?.transition
      : undefined;
    return { id, name: '更新时间线叠加', enabled: true, notes: '', timecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
      actions: [{ id: id + ':scene', label: '按轨道顺序叠加', kind: 'obs.setProgramScene', sceneName: target.sceneName,
        sceneLayers: target.layers.map(layer => layer.sceneName), ...(transition && { transition }),
        ...(updateOnly && { updateLayersOnly: true as const }),
        ...(camera?.transform && { cameraLook: { sceneName: camera.sceneName, transform: camera.transform, ...(updateOnly && { updateOnly }) } }) }] };
  }

  /** The picture OBS should show at `frame`. Interval lookups only, so it can be asked every frame. */
  pictureAt(frame: number): OnAirPicture {
    const { stack, covered, camera, held } = stackAt(this.index, frame);
    const look = camera && this.looks.get(camera.cue.id);
    const transform = look?.at(frame);
    const cameraEffect = camera && look && transform ? { cueId: camera.cue.id, from: look.frames[firstAfter(look.frames, frame) - 1]! } : undefined;
    // A preload or editor pass visits every cut. Build the three outputs in
    // stack order without allocating per-entry flatMap arrays for each one.
    const layers: CompositionLayer[] = [], clips: PictureClip[] = [], sounds: PictureClip[] = [];
    for (const entry of stack) {
      if ('media' in entry) {
        layers.push({ sceneName: entry.media.sceneName });
        (isSound(entry) ? sounds : clips).push(this.clipAt(entry.media, frame));
      } else {
        for (const action of entry.cue.actions) if (action.kind === 'obs.setProgramScene')
          layers.push(transform && entry === camera ? { sceneName: action.sceneName, transform } : { sceneName: action.sceneName });
      }
    }
    const top = stack[0];
    const target: PictureTarget = layers.length > 1 || transform ? { kind: 'composition', sceneName: compositionScene(this.index.projectId), layers, ...(cameraEffect && { cameraEffect }) }
      : top && 'media' in top ? { kind: 'clip', sceneName: top.media.sceneName, clipId: top.media.clipId }
        : camera ? { kind: 'scene', sceneName: layers[0]!.sceneName, cueId: camera.cue.id }
          : { kind: 'hold', cueId: held?.cue.id ?? null, sceneName: held ? layers[0]!.sceneName : null };
    const shows = this.index.activeShows.at(frame);
    return { frame, target, clips, sounds,
      camera: camera ? { cueId: camera.cue.id, held: false } : held ? { cueId: held.cue.id, held: true } : null,
      covered: covered.map(event => this.clipAt(event, frame)),
      shows: shows.length ? shows.sort((a, b) => a.order - b.order).map(entry => entry.show) : [] };
  }

  cue(id: string): LinkCue | undefined { return this.index.cues.get(id); }

  /** Structural boundaries only. Animated frames never expand the preload or airtime scans. */
  cutPoints(): readonly number[] { return this.index.cuts; }
  motionAt(frame: number, clipId?: string): boolean {
    if (!this.motions) return false;
    const active = this.motions.at(frame);
    return clipId === undefined ? active.length > 0 : active.includes(clipId);
  }
  /** The "show source" Cues that are spans of the picture: their shows and hides are picture state, not point actions. */
  showCueIds(): ReadonlySet<string> { return this.index.showCues; }

  get hasEffects(): boolean { return this.looks.size > 0; }

  /** Original event outside an effect restores the project's (or OBS's) existing look. */
  mediaAt(clipId: string, frame: number): ManagedMediaEvent {
    const event = this.event(clipId), looks = this.looks.get(clipId);
    const transform = looks?.at(frame);
    return transform ? { ...event, transform, sourceSize: needsSourceSize(transform) ? looks?.size : undefined } : event;
  }

  /** The output work that puts the picture at `frame` on program, from `pictureAt`. */
  at(frame: number): SceneWork {
    const picture = this.pictureAt(frame);
    const { target, clips, sounds } = picture;
    switch (target.kind) {
      case 'composition': return {
        media: this.inStackOrder([...clips, ...sounds]).map(event => ({ ...this.mediaAt(event.clipId, frame), deferSceneSwitch: true })),
        cues: [{ scheduledFrame: frame, executionId: crypto.randomUUID(), cue: this.compositionCue(target, picture) }] };
      case 'clip': return { media: [this.mediaAt(target.clipId, frame)], cues: [] };
      case 'scene':
      case 'hold': {
        // With no underlying clip, retain the last scene, without replaying its nonvisual actions.
        const cue = this.cameraCue(target.cueId, frame);
        return { media: [], cues: cue ? [{ cue, scheduledFrame: frame, executionId: crypto.randomUUID() }] : [] };
      }
    }
  }

  /** When editing a stopped song, repaint the camera only if its effect at the cursor changed. */
  cameraEditAt(previous: SceneOutputTimeline, frame: number) {
    if (!this.hasEffects && !previous.hasEffects) return;
    const camera = this.pictureAt(frame).camera;
    if (!camera || camera.held || previous.pictureAt(frame).camera?.cueId !== camera.cueId) return;
    const id = camera.cueId;
    if (JSON.stringify(previous.looks.get(id)?.at(frame)) === JSON.stringify(this.looks.get(id)?.at(frame))) return;
    const action = this.at(frame).cues[0]?.cue.actions.find(entry => entry.kind === 'obs.setProgramScene');
    if (!action) return;
    const redraw = { ...action };
    delete redraw.transition;
    return redraw;
  }

  /** The preview drawn without OBS: the camera in the picture (or the one held), and every clip in it, top first. */
  picture(frame: number): ScenePicture {
    const { camera, clips, sounds } = this.pictureAt(frame);
    return { camera: camera ? this.index.cues.get(camera.cueId) ?? null : null,
      clipIds: this.inStackOrder([...clips, ...sounds]).map(event => event.clipId) };
  }

  /** The frames each clip and camera is on air, from `pictureAt`: keyed
   * `media:<clip id>` / `cue:<cue id>`, ranges in order and merged. Every
   * part the output plays has an entry; an empty one is covered all along. A
   * part with no entry is not in the picture (hidden track, disabled cue, a
   * clip the song audio already plays). The camera held on program after its
   * end is not counted: that is not its span. */
  airtime(): Map<string, FrameRange[]> {
    const { media, scenes, cuts } = this.index;
    const result = new Map<string, FrameRange[]>();
    for (const entry of media) result.set('media:' + entry.event.clipId, []);
    for (const entry of scenes) result.set('cue:' + entry.cue.id, []);
    const extend = (key: string, start: number, end: number) => {
      const ranges = result.get(key)!;
      const last = ranges.at(-1);
      if (last?.end === start) last.end = end;
      else ranges.push({ start, end });
    };
    for (let i = 1; i < cuts.length; i++) {
      const start = cuts[i - 1]!, end = cuts[i]!;
      const { camera, clips, sounds } = this.pictureAt(start);
      for (const clip of clips) extend('media:' + clip.clipId, start, end);
      for (const sound of sounds) extend('media:' + sound.clipId, start, end);
      if (camera && !camera.held) extend('cue:' + camera.cueId, start, end);
    }
    return result;
  }

  /** A preload starts at the requested frame, with that frame's look and file position. */
  preloadEvent(event: ManagedMediaEvent, frame: number): ManagedMediaEvent {
    return frame === event.frameNumber ? event : { ...event, frameNumber: frame, sourceOffsetMs: this.offsetAt(event, frame) };
  }

  /** Visible entries, including a camera's end revealing a clip midway. Built
   * once per playback snapshot; no hidden clip starts merely to be preloaded. */
  preloadEntries(): ManagedMediaEvent[] {
    if (!this.index.media.some(entry => entry.event.assetKind !== 'image')) return [];
    const cuts = this.index.cuts;
    const entries: ManagedMediaEvent[] = [];
    let previous = new Set<string>(), current = new Set<string>();
    // Reuse pictureAt without building scene commands or resolving the same look at every cut.
    for (const frame of cuts[0] === 0 ? cuts : [0, ...cuts]) {
      const { target, clips, sounds } = this.pictureAt(frame);
      const entering: PictureClip[] = [];
      for (const clip of sounds.length ? [...clips, ...sounds] : clips) {
        current.add(clip.clipId);
        if (!previous.has(clip.clipId)) entering.push(clip);
      }
      for (const start of this.inStackOrder(entering)) {
        if (start.assetKind === 'image') continue;
        const event = this.mediaAt(start.clipId, frame);
        const ready = this.preloadEvent(event, frame);
        entries.push(target.kind === 'composition' ? { ...ready, deferSceneSwitch: true } : ready);
      }
      const reusable = previous;
      previous = current;
      current = reusable;
      current.clear();
    }
    return entries;
  }

  private event(clipId: string): ManagedMediaEvent {
    const event = this.index.events.get(clipId);
    if (!event) throw new Error(`画面里的素材片段不存在：${clipId}`);
    return event;
  }
  /** The clips' start events, top track first, as the picture stacks them. */
  private inStackOrder(clips: readonly PictureClip[]): ManagedMediaEvent[] {
    if (clips.length <= 1) return clips.length ? [this.event(clips[0]!.clipId)] : [];
    return clips.map(clip => mediaEntry(this.index, this.event(clip.clipId))).sort(stackOrder).map(entry => entry.media);
  }
  private offsetAt(event: ManagedMediaEvent, frame: number): number {
    return event.sourceOffsetMs + Math.round((frame - event.frameNumber) * 1000 / this.fps);
  }
  private clipAt(event: ManagedMediaEvent, frame: number): PictureClip {
    return { clipId: event.clipId, sourceName: event.sourceName, assetId: event.assetId, layerId: event.layerId, sceneName: event.sceneName,
      offsetMs: this.offsetAt(event, frame),
      continuesFrom: this.index.continues.get(event.clipId) };
  }
}

type StackEntry = { key: string; layer: number; start: number } & ({ cue: LinkCue } | { media: ManagedMediaEvent });
type SceneEntry = StackEntry & { cue: LinkCue };
const isSound = (entry: StackEntry): boolean => 'media' in entry && entry.media.assetKind === 'audio';
const isScene = (entry: StackEntry): entry is SceneEntry => 'cue' in entry;
/** Top track first; on one track the later start; then by key, so ties never depend on input order. */
const stackOrder = (a: StackEntry, b: StackEntry): number => a.layer - b.layer || b.start - a.start || a.key.localeCompare(b.key);
const compositionScene = (projectId: string): string => `团播联动台·叠加·${projectId}`;
const layerOrder = (index: SceneIndex, id?: string): number => id ? index.layers.get(id) ?? -1 : -1;
type MediaEntry = StackEntry & { media: ManagedMediaEvent };
const mediaEntry = (index: SceneIndex, media: ManagedMediaEvent): MediaEntry =>
  ({ key: `media:${media.clipId}`, layer: layerOrder(index, media.layerId), start: media.frameNumber, media });
const sceneEntry = (index: SceneIndex, { cue, start }: Scene): SceneEntry =>
  ({ key: `cue:${cue.id}`, layer: layerOrder(index, cue.layerId), start, cue });

/** On air at `frame`, top track first: picture layers down to the first camera
 * (a camera is a complete frame), plus every playing sound clip on any track,
 * since sound has no picture to cover or be covered. `covered`: the clips below
 * that camera. `held` is the scene kept on program when no track has a
 * picture: the last one that ended. */
function stackAt(index: SceneIndex, frame: number) {
  const stack: StackEntry[] = [], covered: ManagedMediaEvent[] = [];
  for (const scene of index.activeScenes.at(frame)) stack.push(sceneEntry(index, scene));
  let hasPicture = stack.length > 0;
  for (const media of index.activeMedia.at(frame)) {
    stack.push(mediaEntry(index, media));
    if (media.assetKind !== 'audio') hasPicture = true;
  }
  let held: SceneEntry | undefined;
  if (!hasPicture) {
    const last = index.byEnd[firstAfter(index.ends, frame) - 1];
    if (last) { held = sceneEntry(index, last); stack.push(held); }
  }
  if (stack.length > 1) stack.sort(stackOrder);
  const camera = hasPicture ? stack.find(isScene) : undefined;
  if (camera && stack.length > 1) {
    // Keep sounds below the first camera, partition the covered clips and
    // discard lower cameras in one pass over this lookup's private stack.
    let visible = 0, below = false;
    for (const entry of stack) {
      if (!below || isSound(entry)) stack[visible++] = entry;
      else if ('media' in entry) covered.push(entry.media);
      if (entry === camera) below = true;
    }
    stack.length = visible;
  }
  return { stack, covered, camera, held };
}

/** A clip carries on from the one before it when both play on the same decoder,
 * the earlier one ends on the later one's first frame, and the source runs on
 * from where it was (within half a frame): a clip split in two. */
function continuations(media: readonly Media[], fps: number): Map<string, string> {
  const result = new Map<string, string>();
  const decoderAt = (event: ManagedMediaEvent, frame: number): string => `${event.sourceName}\n${event.layerId}\n${frame}`;
  const byEnd = new Map<string, Media[]>();
  for (const entry of media) {
    const key = decoderAt(entry.event, entry.end);
    byEnd.set(key, [...byEnd.get(key) ?? [], entry]);
  }
  for (const { event } of media) {
    const before = byEnd.get(decoderAt(event, event.frameNumber))?.find(entry => entry.event.assetId === event.assetId
      && Math.abs(entry.event.sourceOffsetMs + (entry.end - entry.event.frameNumber) * 1000 / fps - event.sourceOffsetMs) <= 500 / fps);
    if (before) result.set(event.clipId, before.event.clipId);
  }
  return result;
}
