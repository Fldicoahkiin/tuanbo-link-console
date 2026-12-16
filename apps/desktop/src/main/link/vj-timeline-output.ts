import { nextVjCueIndex, vjPictureAt, vjGroupMedia, vjSongTempo, vjTimelineCues, vjTimelineMedia, type P1FollowOutputs, type ProgramClock, type VjTimelineAction, type VjTimelineCue } from '@tb/core/link';
import type { LinkProject, VjDeckState, VjGroupLaunch, VjLaunch } from '@tb/schema';

export type LaunchVjMedia = (media: VjLaunch | VjGroupLaunch, current: () => boolean, editCanvas?: boolean) => Promise<unknown>;
export type TriggerPhosphorColumn = (column: number, current: () => boolean, layer?: string) => Promise<void>;
type Pass = Pick<ProgramClock, 'sessionId' | 'generation' | 'itemId'>;

/** One owner for both playback sources and all operator launches. */
export class VjStageControl {
  private host: VjTimelineOutput | null = null;
  private manual = false;
  private lastPass: Pass | null = null;
  private returnAtNextClock = false;
  private revision = 0;

  constructor(private readonly changed: (manual: boolean) => void, private readonly song?: (value: VjDeckState['song']) => void) {}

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
    if (this.host !== host && !this.manual) this.revision++;
    this.host = host;
    const revision = this.revision;
    return () => !this.manual && this.host === host && revision === this.revision;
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
    const revision = ++this.revision;
    this.returnAtNextClock = false;
    this.manual = true;
    this.changed(true);
    return () => this.manual && revision === this.revision;
  }

  async resume(): Promise<void> {
    const revision = ++this.revision;
    this.manual = false;
    this.returnAtNextClock = this.host === null;
    this.changed(false);
    try { await this.host?.restore(); }
    catch (error) {
      if (revision === this.revision) this.take();
      throw error;
    }
  }
}

export class VjTimelineOutput implements P1FollowOutputs {
  private pass: Pass | null = null;
  private plan: { project: LinkProject; itemId: string; cues: VjTimelineCue[] } | null = null;
  private waiting = false;
  private warmed: VjTimelineAction | undefined;
  private lastSecond = -1;
  private position = -Infinity;
  private restoreAtNextClock = false;
  private running = false;
  private suspended = false;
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
    if (!this.plan || this.plan.project !== project || this.plan.itemId !== clock.itemId) {
      this.cancel();
      this.plan = { project, itemId: clock.itemId, cues: [] };
      try { this.plan.cues = vjTimelineCues(project, clock.itemId); }
      catch (error) { this.failed(error, clock.itemId); }
    }
    if (clock.state === 'ready') {
      if (!this.waiting) this.cancel();
      this.waiting = true;
      this.restoreAtNextClock = clock.positionMs > 0;
      this.position = clock.positionMs - 1;
      const revision = this.revision;
      this.prepare(this.plan.cues[nextVjCueIndex(this.plan.cues, this.position)], project, clock.itemId,
        () => this.revision === revision && (this.control?.automatic ?? true));
      return;
    }
    this.waiting = false;
    if (clock.state !== 'running') {
      this.reconcileAt(clock, false);
      return;
    }
    if (this.suspended) return;
    if (this.running && clock.positionMs < this.position) {
      this.reconcileAt(clock, true);
      return;
    }
    this.running = true;
    const from = this.position;
    this.position = clock.positionMs;
    const revision = this.revision;
    this.control?.observePass(clock);
    const follows = this.control?.follow(this);
    const second = Math.floor(Math.max(0, this.position) / 1000);
    const start = nextVjCueIndex(this.plan.cues, from);
    const end = nextVjCueIndex(this.plan.cues, this.position);
    if (this.control && (second !== this.lastSecond || start !== end)) {
      this.lastSecond = second;
      const next = this.plan.cues[end];
      const previous = this.plan.cues[end - 1];
      this.control.observed(this, { itemId: clock.itemId, title: project.rundown.find(item => item.id === clock.itemId)?.title ?? '',
        second, current: previous?.action.label ?? null, next: next ? { at: next.at, label: next.action.label } : null });
    }
    const current = () => this.running && revision === this.revision && (follows?.() ?? true);
    const requested = this.control?.consumeReturn();
    if ((requested || this.restoreAtNextClock) && current()) {
      this.restoreAtNextClock = false;
      // Restore once at the confirmed position. Old one-shot events are never replayed.
      void this.restore().catch(error => this.failed(error, clock.itemId));
      return;
    }
    this.restoreAtNextClock = false;
    this.prepare(this.plan.cues[end], project, clock.itemId, current);
    for (let index = start; index < end; index++) {
      const { at, action } = this.plan.cues[index]!;
      const trigger = async (): Promise<void> => {
        if (!current()) return;
        try {
          if (action.kind === 'vj.phosphorColumn') {
            if (!this.phosphor) throw new Error('Phosphor 触发接口未就绪');
            await this.phosphor(action.column, current, action.layer);
          } else await this.launch(this.media(project, clock.itemId, action, at), current);
        }
        catch (error) { if (current()) this.failed(error, clock.itemId); }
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

  async restore(): Promise<void> {
    const plan = this.plan;
    if (!plan || !this.running || this.suspended) return;
    const revision = ++this.revision;
    const follows = this.control?.follow(this);
    const current = () => this.running && revision === this.revision && (follows?.() ?? true);
    const picture = vjPictureAt(plan.project, this.path, plan.itemId, plan.cues, this.position);
    if (picture && current()) {
      try { await this.launch(picture, current); }
      catch (error) { if (current()) throw error; }
    }
  }

  hold(): void {
    this.cancel();
    this.suspended = true;
  }

  private cancel(): void {
    this.waiting = false;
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
