import { activeVjCues, phosphorPictureAt, phosphorScope, nextVjCueIndex, vjPictureAt, vjGroupMedia, vjSongTempo, vjTimelineCues, vjTimelineMedia, type P1FollowOutputs, type ProgramClock, type VjTimelineAction, type VjTimelineCue } from '@tb/core/link';
import type { VjLocate, LinkProject, VjDeckState, VjGroupLaunch, VjLaunch } from '@tb/schema';

export type LaunchVjMedia = (media: VjLaunch | VjGroupLaunch, current: () => boolean, editCanvas?: boolean) => Promise<unknown>;
export type TriggerPhosphorColumn = (column: number, current: () => boolean, layer?: string, projectId?: string) => Promise<void>;
type RestoreRoute = 'both' | 'native' | 'obs';
type Pass = Pick<ProgramClock, 'sessionId' | 'generation' | 'itemId'>;

/** One owner for both playback sources and all operator launches. */
export class VjStageControl {
  private host: VjTimelineOutput | null = null;
  private manual = false;
  private obsRevision = 0;

  // Taking the OBS mixer never takes the native stage display away from the song.
  obsPosition(current: () => boolean): () => boolean {
    const revision = this.obsRevision;
    return () => !this.manual && revision === this.obsRevision && current();
  }
  private lastPass: Pass | null = null;
  // The stage outlives a song's clock, including handoff to a new player instance.
  private timedNative: string | null = null;
  private timedObs: string | null = null;

  hasTimedPicture(projectId: string): boolean {
    return this.timedNative === projectId || this.timedObs === projectId;
  }

  hasTimedObs(projectId: string): boolean { return this.timedObs === projectId; }

  rememberObs(projectId: string, timed: boolean): void { this.timedObs = timed ? projectId : null; }
  private returnAtNextClock = false;
  private revision = 0;

  constructor(private readonly changed: (manual: boolean) => void, private readonly song?: (value: VjDeckState['song']) => void,
    private readonly locateNative?: (targets: VjLocate['targets'], current: () => boolean, projectId: string, scope: VjLocate['scope'], positionMs: number, paused: boolean) => Promise<void>) {}

  async locate(projectId: string, targets: VjLocate['targets'], current: () => boolean, scope: VjLocate['scope'], positionMs: number, paused: boolean): Promise<void> {
    if (!this.locateNative || !current() || (!targets.length && !scope.length && this.timedNative !== projectId)) return;
    await this.locateNative(targets, current, projectId, scope, positionMs, paused);
    if (current()) this.timedNative = targets.some(target => target.offsetMs !== undefined) ? projectId : null;
  }

  async scrub(projectId: string, itemId: string, positionMs: number): Promise<void> {
    await this.host?.scrub(projectId, itemId, positionMs);
  }

  finishDrag(projectId: string, itemId: string): Promise<void> | undefined {
    return this.host?.finishDrag(projectId, itemId);
  }

  editorPosition(): () => boolean {
    const revision = ++this.revision;
    return () => revision === this.revision;
  }

  observePass(pass: Pass): void {
    const previous = this.lastPass;
    if (previous && (previous.sessionId !== pass.sessionId || previous.itemId !== pass.itemId || previous.generation !== pass.generation)) this.revision++;
    this.lastPass = pass;
  }

  get automatic(): boolean { return !this.manual; }

  observed(host: VjTimelineOutput, value: NonNullable<VjDeckState['song']>): void {
    if (this.host === host) this.song?.(value);
  }

  follow(host: VjTimelineOutput): () => boolean {
    if (this.host !== host) this.revision++;
    this.host = host;
    const revision = this.revision;
    return () => this.host === host && revision === this.revision;
  }

  consumeReturn(): boolean {
    const pending = this.returnAtNextClock;
    this.returnAtNextClock = false;
    return pending;
  }

  release(host: VjTimelineOutput): void {
    if (this.host === host) { this.host = null; this.song?.(undefined); }
  }

  take(): () => boolean {
    const revision = ++this.obsRevision;
    this.returnAtNextClock = false;
    this.timedObs = null;
    this.manual = true;
    this.changed(true);
    return () => this.manual && revision === this.obsRevision;
  }

  async resume(): Promise<void> {
    const revision = ++this.obsRevision;
    this.manual = false;
    this.returnAtNextClock = this.host === null;
    this.changed(false);
    try { await this.host?.restore(undefined, undefined, 'obs'); }
    catch (error) {
      if (revision === this.obsRevision) this.take();
      throw error;
    }
  }
}

export class VjTimelineOutput implements P1FollowOutputs {
  private pass: ProgramClock | null = null;
  private plan: { project: LinkProject; itemId: string; cues: VjTimelineCue[]; ends: { at: number; action: VjTimelineAction }[]; scope: VjLocate['scope'] } | null = null;
  private waiting = false;
  private paused = false;
  private warmed: VjTimelineAction | undefined;
  private lastSecond = -1;
  private position = -Infinity;
  private restoreAtNextClock = false;
  private running = false;
  private suspended = false;
  private dragging = false;
  private nativeRequest = 0;
  private obsRequest = 0;
  private revision = 0;

  constructor(private readonly project: (clock: ProgramClock) => LinkProject | null, private readonly path: string, private readonly launch: LaunchVjMedia,
    private readonly failed: (error: unknown, itemId: string) => void, private readonly control?: VjStageControl, private readonly warm?: LaunchVjMedia,
    private readonly phosphor?: TriggerPhosphorColumn) {}

  observe(clock: ProgramClock): void {
    const project = this.project(clock);
    // An obsolete native generation cannot release the current song's stage.
    if (!project) return;
    const samePass = this.pass?.sessionId === clock.sessionId && this.pass.generation === clock.generation && this.pass.itemId === clock.itemId;
    if (!samePass) {
      this.cancel();
      this.pass = clock;
      this.restoreAtNextClock = clock.positionMs > 0;
      this.position = clock.positionMs - 1;
    }
    const changed = this.plan?.project !== project || this.plan.itemId !== clock.itemId;
    if (!this.plan || changed) {
      this.cancel();
      this.plan = { project, itemId: clock.itemId, cues: [], ends: [], scope: [] };
      try {
        const cues = vjTimelineCues(project, clock.itemId);
        this.plan.cues = cues;
        this.plan.scope = phosphorScope(cues);
        this.plan.ends = cues.flatMap(cue => cue.until === undefined ? [] : [{ at: cue.until, action: cue.action }]).sort((a, b) => a.at - b.at);
      }
      catch (error) { this.failed(error, clock.itemId); }
    }
    const needsPicture = this.plan.ends.length > 0 || !!this.control?.hasTimedPicture(project.projectId);
    if ((!samePass || changed) && needsPicture) this.restoreAtNextClock = true;
    if (clock.state === 'ready') {
      if (!this.waiting) this.cancel();
      this.waiting = true;
      this.restoreAtNextClock = clock.positionMs > 0 || needsPicture;
      this.position = clock.positionMs - 1;
      const revision = this.revision;
      this.prepare(this.plan.cues[nextVjCueIndex(this.plan.cues, this.position)], project, clock.itemId,
        () => this.revision === revision && (this.control?.automatic ?? true));
      return;
    }
    this.waiting = false;
    if (clock.state === 'held' && clock.source === 'internal' && this.control) {
      if (this.paused && samePass && this.position === clock.positionMs) return;
      this.reconcileAt(clock, false);
      this.paused = true;
      this.restoreAtNextClock = true;
      void this.restore().catch(error => this.failed(error, clock.itemId));
      return;
    }
    if (clock.state !== 'running') {
      this.reconcileAt(clock, false);
      return;
    }
    if (this.suspended) return;
    if (this.dragging) {
      // Keep reading the real clock, but its clip boundaries cannot replace a
      // picture the operator is holding on the ruler. A seek starts a new pass.
      this.position = clock.positionMs;
      return;
    }
    if (this.running && clock.positionMs < this.position) {
      this.reconcileAt(clock, true);
      return;
    }
    this.paused = false;
    this.running = true;
    const from = this.position;
    this.position = clock.positionMs;
    const revision = this.revision;
    this.control?.observePass(clock);
    const follows = this.control?.follow(this);
    const second = Math.floor(Math.max(0, this.position) / 1000);
    const start = nextVjCueIndex(this.plan.cues, from);
    const end = nextVjCueIndex(this.plan.cues, this.position);
    const oldEnd = nextVjCueIndex(this.plan.ends, from);
    const newEnd = nextVjCueIndex(this.plan.ends, this.position);
    const crossedEnd = oldEnd !== newEnd;
    if (this.control && (second !== this.lastSecond || start !== end || crossedEnd)) {
      this.lastSecond = second;
      const next = this.plan.cues[end];
      const previous = this.plan.ends.length ? activeVjCues(this.plan.cues, this.position).at(-1) : this.plan.cues[end - 1];
      this.control.observed(this, { itemId: clock.itemId, title: project.rundown.find(item => item.id === clock.itemId)?.title ?? '',
        second, current: previous?.action.label ?? null, next: next ? { at: next.at, label: next.action.label } : null });
    }
    const current = () => this.running && revision === this.revision && (follows?.() ?? true);
    const requested = this.control?.consumeReturn();
    if ((requested || this.restoreAtNextClock || crossedEnd || this.plan.ends.length && start !== end) && current()) {
      // A clip edge on one output must not seek the other output's running video.
      let native = this.restoreAtNextClock;
      let obs = this.restoreAtNextClock || !!requested;
      const include = ({ action }: { action: VjTimelineAction }) => {
        if (action.kind === 'vj.phosphorColumn') native = true;
        else obs = true;
      };
      for (let i = start; i < end; i++) include(this.plan.cues[i]!);
      for (let i = oldEnd; i < newEnd; i++) include(this.plan.ends[i]!);
      this.restoreAtNextClock = false;
      void this.restore(this.position, false, native && obs ? 'both' : native ? 'native' : 'obs')
        .catch(error => this.failed(error, clock.itemId));
      return;
    }
    this.restoreAtNextClock = false;
    const obsCurrent = this.control?.obsPosition(current) ?? current;
    this.prepare(this.plan.cues[end], project, clock.itemId, obsCurrent);
    for (let index = start; index < end; index++) {
      const { at, action } = this.plan.cues[index]!;
      const trigger = async (): Promise<void> => {
        const valid = action.kind === 'vj.phosphorColumn' ? current : obsCurrent;
        if (!valid()) return;
        try {
          if (action.kind === 'vj.phosphorColumn') {
            if (!this.phosphor) throw new Error('Phosphor 触发接口未就绪');
            await this.phosphor(action.column, current, action.layer, project.projectId);
          } else await this.launch(this.media(project, clock.itemId, action, at), valid);
        }
        catch (error) { if (valid()) this.failed(error, clock.itemId); }
      };
      void trigger();
    }
  }

  private prepare(upcoming: VjTimelineCue | undefined, project: LinkProject, itemId: string, current: () => boolean): void {
    if (!upcoming || upcoming.action.kind === 'vj.phosphorColumn' || !this.warm || !current() || upcoming.action === this.warmed) return;
    this.warmed = upcoming.action;
    const warm = this.warm;
    const action = upcoming.action;
    const valid = () => current() && this.warmed === upcoming.action && this.position < upcoming.at;
    void Promise.resolve().then(async () => {
      if (valid()) await warm(this.media(project, itemId, action, upcoming.at), valid);
    }).catch((error: unknown) => { if (valid()) this.failed(error, itemId); });
  }

  private media(project: LinkProject, itemId: string, action: Exclude<VjTimelineAction, { kind: 'vj.phosphorColumn' }>, at: number): VjLaunch | VjGroupLaunch {
    const item = project.rundown.find(entry => entry.id === itemId);
    const tempo = item ? vjSongTempo(item, at) : undefined;
    return action.kind === 'vj.launch' ? vjTimelineMedia(project, this.path, action, tempo) : vjGroupMedia(project, this.path, action.groupId, tempo);
  }

  async scrub(projectId: string, itemId: string, positionMs: number): Promise<void> {
    if (this.pass?.source !== 'internal' || this.plan?.project.projectId !== projectId || this.plan.itemId !== itemId) return;
    this.dragging = true;
    await this.restore(positionMs, true);
  }

  releaseDrag(): void { this.dragging = false; }

  finishDrag(projectId: string, itemId: string): Promise<void> | undefined {
    if (!this.dragging || this.plan?.project.projectId !== projectId || this.plan.itemId !== itemId) return;
    this.releaseDrag();
    return this.restore();
  }

  async restore(position = this.position, paused = this.paused, route: RestoreRoute = 'both'): Promise<void> {
    const plan = this.plan;
    if (!plan || !(this.running || this.paused) || this.suspended) return;
    const revision = route === 'both' ? ++this.revision : this.revision;
    const follows = this.control?.follow(this);
    const current = () => (this.running || this.paused) && revision === this.revision && (follows?.() ?? true);
    const restoreNative = async () => {
      if (route === 'obs' || !this.control) return;
      const id = ++this.nativeRequest;
      const valid = () => id === this.nativeRequest && current();
      const targets = phosphorPictureAt(plan.cues, position);
      try { await this.control.locate(plan.project.projectId, targets, valid, plan.scope, position, paused); }
      catch (error) { if (valid()) throw error; }
    };
    const restoreObs = async () => {
      if (route === 'native') return;
      const id = ++this.obsRequest;
      const valid = () => id === this.obsRequest && current();
      const obsCurrent = this.control?.obsPosition(valid) ?? valid;
      if (!obsCurrent()) return;
      const { projectId } = plan.project;
      const picture = vjPictureAt(plan.project, this.path, plan.itemId, plan.cues, position, this.control?.hasTimedObs(projectId));
      if (!picture) return;
      try { await this.launch(picture, obsCurrent, paused); }
      catch (error) { if (obsCurrent()) throw error; return; }
      if (obsCurrent()) this.control?.rememberObs(projectId, activeVjCues(plan.cues, position)
        .some(cue => cue.until !== undefined && cue.action.kind !== 'vj.phosphorColumn'));
    };
    await Promise.all([restoreNative(), restoreObs()]);
  }

  hold(): void {
    this.cancel();
    this.suspended = true;
  }

  private cancel(): void {
    this.releaseDrag();
    this.waiting = false;
    this.paused = false;
    this.warmed = undefined;
    this.lastSecond = -1;
    this.control?.release(this);
    this.running = false;
    this.suspended = false;
    this.revision++;
  }

  reconcileAt(clock: ProgramClock, playsOn: boolean): void {
    this.cancel();
    this.pass = clock;
    this.position = clock.positionMs;
    this.running = playsOn;
    this.restoreAtNextClock = playsOn || clock.source === 'p1' && clock.state === 'running';
  }
}
