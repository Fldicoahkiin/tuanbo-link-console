import { ObsPictureLeftover, ObsProgramSession, OUTPUT_RECOVERY_RULES, OutputRecovery, pictureCleanupReason, pictureErrorDetail, projectFromObsSnapshot,
  unusablePictureVersionText, type CompiledPicturePlan, type ObsProgramSessionDependencies, type ProgramClock } from '@tb/core/link';
import { nativeObsNextSchema, nativeObsPrepareSchema, nativeObsRetargetSchema, type NativeObsRetarget, type LinkProject, nativeObsStopSchema, type NativeObsNext, nativeObsStatusSchema, type NativeObsPrepare, type NativeObsStop, type NativeObsStatus, type NativePlayerStatus, type NativePlayerControl, type ObsPictureItem } from '@tb/schema';
import { ObsPreparationCancelled } from './native-obs-outputs';

type Outputs = Omit<ObsProgramSessionDependencies, 'state' | 'cueReport' | 'mediaReport' | 'fault' | 'clearFault' | 'pictureItems' | 'pictureFollow'> & {
  /** Provided only by the exact snapshot/position handoff in NativeObsPreloadPool. */
  preparedPicture?: () => CompiledPicturePlan;
  /** Prepares this song's owned scenes again after OBS reconnects; starts no decoder. */
  restoreScenes?: (assertCurrent: () => void) => Promise<void>;
  /** After the song stopped: the decoders holding its last frame, by clip (R14). */
  heldDecoders?: () => ReadonlyMap<string, string>;
  /** A later song takes that decoder over; `reuse` when it shows it on as it is. */
  handOver?: (sourceName: string, reuse: boolean) => Promise<void>;
};
/** `cleanup`: this song's picture cleanup, run once. `leftover`: why it failed, until the program has heard it once
 * (a program that closed before it could show it hands it back, for the next song). */
/** `connection`: OBS is away, which the picture waits for (design 01 §4.5, R7), listed with the session's own parts
 * (`parts`) and recovery counts (`counts`). `restores`: this song's picture restored after OBS came back (obs.restore).
 * `lost`: the preparation failed while OBS was away; it is prepared again, at the position then, once OBS is back.
 * `rejoin`: prepared (again) while the music was not where it was prepared: at the first clock of the music the picture
 * is rebuilt at the current position, after this (the owned scenes prepared again, or nothing).
 * `started`: the music clocked this picture once. `released`: what the stop left on its last frame is being taken off (R14).
 * `next`: the next song's files as last asked for (the request's, or a later prepareNext); `nextTurn` counts those asks,
 * and `nextTask` is the one preparation of them in flight. `repreparing`: the song is being prepared again (`prepareAgain`),
 * whose outputs and session are of one snapshot; `wanted`: the newest version that arrived meanwhile, handed to the new
 * session once it is up (0.5.9 R9). */
type Entry = { request: NativeObsPrepare; project: LinkProject; session: ObsProgramSession; state: NativeObsStatus; awaitingPause: boolean; ended: boolean; filesStarted: boolean;
  movingSeek?: { seekGeneration: number; playGeneration: number | null };
  now: () => number; restoreScenes: Outputs['restoreScenes']; cleanup: Promise<void> | null; leftover: ObsPictureLeftover | null;
  connection: ObsPictureItem | null; parts: ObsPictureItem[]; counts: NonNullable<NativeObsStatus['recoveries']>; restores: OutputRecovery;
  lost: boolean; rejoin: Rejoin | null; outputs: Outputs; started: boolean; released: Promise<void> | null;
  next: NativeObsPrepare['nextFiles'] | null; nextTurn: number; nextTask: Promise<void> | null;
  reprepareTask?: Promise<void>; repreparing: boolean; wanted: { request: NativeObsRetarget; project: LinkProject } | null;
  /** Where this song is: null for the audio player's song (the program), else the source it was prepared with (P1). */
  source: PictureClockSource | null };
/** `restore`: what comes before the rebuild (the owned scenes prepared again, or nothing). `late`: OBS never went away;
 * the music started before the picture was ready. */
type Rejoin = { restore: () => Promise<void>; late: boolean };
const NOTHING = (): Promise<void> => Promise.resolve();
const LATE = '这首歌的画面准备好时音乐已经在放了';
const P1_LATE = '画面准备好时 P1 已经放到这里了';

/** Where the song is, as the host reads it of the audio player (`NativePlayerStatus`) or of a source. */
type SongNow = Pick<NativePlayerStatus, 'sessionId' | 'generation' | 'itemId' | 'status' | 'positionMs' | 'audioError'>;
/** Where a song is whose music the audio player does not play: a P1 follow's song, as P1's timecode has it (0.5.9). */
export type PictureSongNow = Pick<NativePlayerStatus, 'sessionId' | 'generation' | 'itemId' | 'positionMs'> & { status: 'ready' | 'playing' | 'paused' };
/**
 * The other clock the one picture host follows besides the audio player (0.5.9, the picture under P1 follow), as
 * `MidiClockSource` is for the action MIDI: the same host, the same session, holds, reconnects and read-back; only where
 * the song is comes from here. Its songs are clocked with `source: 'p1'` clocks; the player's clocks never reach them, and
 * the player's controls (`interrupt`) do not either. Its music never goes through OBS's music item (P1 plays it).
 * - `owner`: who holds the picture while one of its songs is on, as another owner's refusal names it.
 * - `now`: this source's song now; null when it has none.
 * - `changed`: the status of its own songs' pictures (the program's go to `changed` of the host).
 */
export type PictureClockSource = { owner: string; kind?: 'preview'; now(): PictureSongNow | null; changed(status: NativeObsStatus): void };
/** A recovery of the song's picture for the run log, as the session logs its own (R5): the channel, the item, the count and the limit. */
export type PictureRecoveryLog = { level: 'warning' | 'error'; message: string; result: 'succeeded' | 'failed'; projectId: string; itemId: string;
  details: { channel: 'obs'; item: string; recoveries: { row: string; key: string; count: number; max: number }[] } };
type Dependencies = {
  audio: () => NativePlayerStatus | null;
  /** `source`: the song's clock source, null for the audio player's song; with one, OBS gets no music item of ours. */
  outputs: (request: NativeObsPrepare, positionMs: number, assertCurrent: () => void, source: PictureClockSource | null) => Outputs | Promise<Outputs>;
  changed: (status: NativeObsStatus) => void;
  error: (message: string) => void;
  /** `source`: the song's clock source, as for `outputs`: a source's next song is made ready without our music item. */
  prepareNextFiles?: (request: NativeObsPrepare, assertCurrent: () => void, source: PictureClockSource | null) => Promise<void>;
  /** Lets go of the next song's picture prepared ahead for this session (NativeObsPreloadPool.cancelNext). */
  cancelNextFiles?: (sessionId: string) => Promise<void>;
  /** Each restore of the picture after OBS came back, and its limit (obs.restore). */
  recovered?: (entry: PictureRecoveryLog) => void;
};
const RESTORE = OUTPUT_RECOVERY_RULES['obs.restore'];
/** A picture failure nobody else reports, in two wordings (2026-11-09): `log` keeps OBS's own words with the request
 * and source names, for the run log; `shown` is what the operator reads. Named, so the two cannot be swapped. */
export type PictureFailure = { log: string; shown: string };

/** Main-process ownership boundary. Admission binds to the exact audio session
 * and generation, never to a song name or a renderer timer. */
export class NativeObsHost {
  private entry: Entry | null = null;
  private requested: NativeObsPrepare | null = null;
  /** The source of the preparation last admitted (null: the audio player's). */
  private requestedSource: PictureClockSource | null = null;
  private epoch = 0;
  /** Reported while a song's picture was being prepared: shown on that song once its picture exists. */
  private unshown: string[] = [];
  private displayed: NativeObsStatus | null = null;
  private displayedAt = -Infinity;
  /** The newest admitted request owns playback controls even before its outputs arrive. */
  private preparing: Pick<Entry, 'request' | 'source' | 'awaitingPause'> | null = null;
  private audioStart: { sessionId: string; itemId: string; prepared: number; transport: number; positionMs: number } | null = null;
  private lastAudioClock: ProgramClock | null = null;
  private audioSeek: { sessionId: string; itemId: string; generation: number } | null = null;
  /** Counts OBS going away: a preparation that saw it was lost to it, not failed. */
  private outages = 0;
  private disconnected: string | null = null;
  /** Stopped songs whose picture stays on its last frame (R14), until the next song's picture is on, the program
   * closes, or OBS comes back after going away. */
  private readonly holds: Entry[] = [];
  constructor(private readonly dependencies: Dependencies) {}
  get status(): NativeObsStatus | null { return this.entry?.state ?? null; }

  /** The program's own stop of its picture hears a failed cleanup, once (2026-11-09); every other stop resolves. */
  async stopOwned(input: NativeObsStop): Promise<void> {
    const request = nativeObsStopSchema.parse(input);
    // The picture is another owner's now (a P1 follow): nothing of the program's is on to stop.
    if (this.requestedSource) return;
    if (!this.requested || this.requested.sessionId !== request.sessionId || this.requested.generation !== request.generation) {
      throw new Error('这是上一次准备的停止请求，已忽略，当前节目不受影响');
    }
    const entry = this.entry;
    await this.stop();
    const leftover = this.claim(entry);
    if (leftover) throw leftover;
  }

  /** A late write can belong to the previous song or to a discarded preload in the same player. */
  refreshNotice(outputs: Outputs): void {
    const entry = this.entry;
    if (!entry || entry.outputs !== outputs || ['stopped', 'failed'].includes(entry.state.state)) return;
    this.patch({ notice: outputs.outputNotice?.() ?? null });
  }

  /** OBS went away: the picture waits for it (design 01 §3.2 row 10, R7). Nothing is sent or repaired meanwhile; a song
   * still being prepared is not cancelled: once its preparation ends it plays without its picture, which is prepared
   * again when OBS is back. Shown on the song once per outage, which is waiting, not a failure of the picture. */
  disconnect(reason: string): void {
    this.outages++;
    this.disconnected = reason;
    if (this.entry) this.markDisconnected(this.entry, reason);
  }

  private markDisconnected(entry: Entry, reason: string): void {
    if (['stopped', 'failed'].includes(entry.state.state) || entry.connection) return;
    const message = `OBS 断开了：${reason}。音乐和时间码照常，画面先停在这里，OBS 重新连上后按当前位置接上`;
    entry.connection = { id: 'obs.connection', scope: 'waiting', state: 'waiting', detail: message }; this.listItems(entry);
    entry.session.logInterruption(message);
  }

  /** OBS reports a new scene on program (`CurrentProgramSceneChanged`): the playing or paused song's picture decides
   * whether someone switched it by hand (R8, 2026-11-10 decision 5). Not while OBS is away or the song is prepared again. */
  programSceneChanged(sceneName: string): void {
    const entry = this.entry;
    if (!entry || entry.connection || entry.lost || entry.state.state !== 'running' && entry.state.state !== 'paused') return;
    entry.session.programSceneChanged(sceneName);
  }

  /** Recovery rule B once OBS is back (R7, design 01 §4.7): OBS may have forgotten the owned scenes, so they are
   * prepared again and the picture is rebuilt at the current position, while the music plays or is paused (paused, the
   * clips are located there and kept paused). A song whose preparation OBS going away cut short is prepared again
   * there and joins. Each counts against obs.restore for the song; past it the picture is left as it is, in red.
   * Scenes that could not be prepared again do not stop the cameras
   * coming back. A rebuilt part that did not come back stays named in that text (2026-11-09). */
  async reconnected(): Promise<void> {
    this.disconnected = null;
    // Nothing plays a stopped song's last frame: it is not restored, only taken off (R14).
    void this.releaseAfterOutage();
    const entry = this.entry;
    if (!entry) return;
    const away = entry.connection !== null;
    if (away) { entry.connection = null; this.listItems(entry); }
    // A preparation still running hears OBS back where it ends (`prepareSession`); a prepared song OBS never left needs nothing.
    if (['stopped', 'failed', 'preparing'].includes(entry.state.state) || entry.state.state === 'ready' && !away && !entry.lost) return;
    if (!this.restoreAllowed(entry)) {
      entry.rejoin = null;
      entry.session.cancelRecovery();
      return;
    }
    // A stop or newer song meanwhile cancels the restore; that is not a material that failed to prepare.
    const outages = this.outages, epoch = this.epoch;
    const current = (): void => {
      if (this.entry !== entry || this.epoch !== epoch || this.outages !== outages || ['stopped', 'failed'].includes(entry.state.state)) {
        throw new ObsPreparationCancelled('画面状态已变，没有恢复');
      }
    };
    const restore = (): Promise<void> => entry.restoreScenes?.(current) ?? Promise.resolve();
    if (entry.lost) {
      // A replacement must not take over decoders still being released by the previous connection.
      const previous = entry.reprepareTask;
      const task = (async () => {
        if (previous) await previous;
        if (this.entry === entry && this.epoch === epoch && this.outages === outages) await this.prepareAgain(entry);
      })();
      entry.reprepareTask = task;
      try { await task; } finally { if (entry.reprepareTask === task) delete entry.reprepareTask; }
      return;
    }
    // Prepared and not started: rebuilt as it starts, the owned scenes first.
    if (entry.state.state === 'ready' || entry.rejoin) { entry.rejoin = { restore, late: false }; return; }
    await this.rebuild(entry, restore);
  }

  /** Joining a song and reconnecting use the same recovery result as a rebuild deferred by pause. */
  private async rebuild(entry: Entry, restore: () => Promise<void>, late = false): Promise<void> {
    const session = entry.session;
    const cause = !late ? 'OBS 已重新连接' : entry.source && entry.source.kind !== 'preview' ? P1_LATE : LATE;
    try {
      const rebuilt = await session.recover(restore);
      if (rebuilt && this.entry === entry && entry.session === session) session.reportRecovery(rebuilt, cause);
    } catch (error) {
      if (this.entry === entry && entry.session === session) session.recoveryFailed(`${cause}，但画面恢复失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** One more restore of this song's picture (obs.restore), counted, logged and, at the limit, shown in red. */
  private restoreAllowed(entry: Entry): boolean {
    const result = entry.restores.record('obs.restore', 'song', entry.now()), max = RESTORE.limit.max, limit = result.outcome === 'limit';
    const message = limit ? RESTORE.limitText : `OBS 重新连上了，按当前位置恢复这首歌的画面（第 ${result.count} 次，最多 ${max} 次）`;
    this.dependencies.recovered?.({ level: limit ? 'error' : 'warning', message, result: limit ? 'failed' : 'succeeded', projectId: entry.request.snapshot.projectId,
      itemId: entry.request.snapshot.item.id, details: { channel: 'obs', item: 'obs.restore', recoveries: [{ row: 'obs.restore', key: 'song', count: Math.min(result.count, max), max }] } });
    if (limit) {
      entry.parts = [...entry.parts.filter(part => part.id !== 'obs.restore'), { id: 'obs.restore', scope: 'item', state: 'limit', detail: message }];
      this.listItems(entry); this.fault(message);
    } else this.listItems(entry);
    return !limit;
  }

  /** The song whose preparation OBS going away cut short, prepared again at the position the music is at now; it joins
   * at the first clock of the music. Its earlier session is cleaned up first, like a song before the next. */
  private async prepareAgain(entry: Entry): Promise<void> {
    const outages = this.outages, epoch = this.epoch;
    const current = (): void => { if (this.entry !== entry || epoch !== this.epoch || this.outages !== outages || ['stopped', 'failed'].includes(entry.state.state)) throw new ObsPreparationCancelled('画面准备已取消'); };
    const earlier = entry.session;
    entry.repreparing = true;
    await earlier.stop().then(() => earlier.release()).catch((error: unknown) => this.dependencies.error(`画面没有清理干净：${pictureErrorDetail(error)}`));
    try {
      current();
      const audio = this.playingSong(entry.request, entry.source);
      const outputs = await this.dependencies.outputs(entry.request, audio.positionMs, current, entry.source);
      try { current(); }
      catch (error) { await this.discardOutputs(outputs); throw error; }
      const session = this.createSession(entry.request, entry.project, outputs);
      Object.assign(entry, { session, outputs, now: outputs.now, restoreScenes: outputs.restoreScenes, parts: entry.parts.filter(part => part.id === 'obs.restore'), counts: [] });
      await session.prepare(() => {
        current();
        const now = this.playingSong(entry.request, entry.source);
        return now.status === 'playing' ? 0 : now.positionMs;
      });
      current();
      if (session.error) throw session.error;
      entry.lost = false;
      entry.rejoin = { restore: NOTHING, late: false };
      // This session was prepared with the newest version known before the handover.
      const revision = entry.request.snapshot.revision;
      this.patch({ nextCueId: session.nextCueId, notice: outputs.outputNotice?.() ?? null, ...revision > entry.state.revision ? { appliedRevision: revision } : {} });
      // A version that arrived meanwhile goes to the new session now, as to any session running.
      entry.repreparing = false;
      const wanted = entry.wanted; entry.wanted = null;
      if (wanted) this.take(entry, wanted.request, wanted.project);
      if (this.applyAudioClock(entry, this.playingSong(entry.request, entry.source))) await session.settled();
    } catch (error) {
      if (error instanceof ObsPreparationCancelled || this.entry !== entry || epoch !== this.epoch) return;
      // OBS went away again: prepared again once it is back, within the same limit.
      if (this.outages !== outages || entry.connection) { this.waitForObs(entry); return; }
      this.fail(`OBS 已重新连接，但这首歌的画面没有重新准备好：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      // Lost again or failed: a version kept meanwhile is what the next preparation prepares.
      if (entry.repreparing) {
        entry.repreparing = false;
        const wanted = entry.wanted; entry.wanted = null;
        if (wanted) { entry.request.snapshot = wanted.request.snapshot; entry.project = wanted.project; }
      }
    }
  }
  /** The preparation was lost to OBS going away: the song plays without its picture until OBS is back. */
  private waitForObs(entry: Entry): void {
    entry.lost = true; entry.session.abort('OBS 断开，画面等 OBS 重新连上后再准备');
    if (entry.connection) {
      entry.connection.detail = 'OBS 断开了，这首歌的画面还没准备好。音乐和时间码照常，OBS 重新连上后按当前位置准备好画面接上';
      this.listItems(entry);
    }
  }

  /** A newer version of the held song's picture plan (0.5.9 R9, ProgramPictureOutput.retarget): the song's picture
   * session takes it at the current position, also while paused or not yet started. The song's request and project
   * become this version's, so that a preparation again (OBS back after it cut one short) prepares it. While such a
   * preparation waits for OBS only that happens, and the version counts as applied once it is prepared; one that arrives
   * while it runs is kept, newest only, and handed to the new session once it is up. A version the session cannot take
   * fails the picture, with why, and the music plays on (2026-10-30). Every version is answered: taken (its status says
   * when it is applied), or thrown with why it is not used. */
  retarget(input: NativeObsRetarget, source: PictureClockSource | null = null): void {
    const request = nativeObsRetargetSchema.parse(input), entry = this.entry;
    if (!entry || entry.source !== source || entry.request.sessionId !== request.sessionId || entry.request.snapshot.item.id !== request.snapshot.item.id
      || request.snapshot.projectId !== entry.request.snapshot.projectId) throw new Error('这一版画面不是正在放的这首歌的，没有用上');
    if (entry.state.state === 'stopped' || entry.state.state === 'failed') throw new Error('这首歌的画面已经停了，这一版没有用上');
    if (entry.state.state === 'preparing') throw new Error('这首歌的画面还在准备，这一版没有送到');
    if (request.revision <= Math.max(entry.request.snapshot.revision, entry.wanted?.request.revision ?? 0)) throw new Error('画面已经有更新的一版，这一版用不着');
    let project: LinkProject;
    try { project = projectFromObsSnapshot(request.snapshot); }
    catch (error) { this.fail(unusablePictureVersionText(error instanceof Error ? error.message : String(error))); return; }
    if (entry.repreparing) { entry.wanted = { request, project }; return; }
    this.take(entry, request, project);
  }
  /** The song's picture session takes `request` (`retarget`); while OBS is away only the song's request and project. */
  private take(entry: Entry, request: NativeObsRetarget, project: LinkProject): void {
    try { if (!entry.lost) entry.session.retarget(project, request.revision); }
    catch (error) { this.fail(unusablePictureVersionText(error instanceof Error ? error.message : String(error))); return; }
    // Mutated in place: the session's callbacks know the song by this object (`owner`).
    entry.request.snapshot = request.snapshot; entry.project = project;
  }

  /** The in-process program controller asks before sending a seek to its sound card.
   * Keep only a running picture of this exact preparation and transport. */
  retainPlayingPicture(picture: NativeObsStop, itemId: string, seekGeneration: number): boolean {
    const entry = this.entry, audio = this.dependencies.audio();
    if (!entry || entry.source || entry.state.state !== 'running' || entry.ended || entry.cleanup || entry.awaitingPause) return false;
    if (entry.lost || entry.connection || entry.rejoin || entry.repreparing) return false;
    if (this.requested !== entry.request || entry.request.sessionId !== picture.sessionId ||
      entry.request.generation !== picture.generation || entry.state.itemId !== itemId) return false;
    if (!audio || audio.sessionId !== picture.sessionId || audio.itemId !== itemId || audio.audioError || audio.generation + 1 !== seekGeneration) return false;
    const placing = audio.status === 'paused' && entry.movingSeek?.seekGeneration === audio.generation;
    if (audio.status !== 'playing' && !placing) return false;
    entry.movingSeek = { seekGeneration, playGeneration: null };
    return true;
  }

  /** Called after audio request validation, before it waits behind in-flight
   * native work. Queue cancellation cannot wait for the eventual acknowledgement. */
  interrupt(request: NativePlayerControl): 'retained' | void {
    if (request.kind === 'play' || request.kind === 'pause') {
      const audio = this.dependencies.audio();
      if (audio?.sessionId === request.sessionId && this.audioStart?.sessionId === audio.sessionId
        && this.audioStart.itemId === audio.itemId && this.audioStart.transport === audio.generation) {
        this.audioStart.transport = request.generation;
      } else if (request.kind === 'play' && audio?.sessionId === request.sessionId && (audio.status === 'ready'
        || audio.status === 'paused' && this.audioSeek?.sessionId === audio.sessionId && this.audioSeek.itemId === audio.itemId && this.audioSeek.generation === audio.generation)) {
        this.audioStart = { sessionId: audio.sessionId, itemId: audio.itemId, prepared: audio.generation, transport: request.generation, positionMs: audio.positionMs };
      } else this.audioStart = null;
      this.audioSeek = null;
    } else if (request.kind === 'stop' || request.kind === 'seek') {
      const audio = this.dependencies.audio();
      this.audioStart = null;
      this.audioSeek = request.kind === 'seek' && audio?.sessionId === request.sessionId
        ? { sessionId: audio.sessionId, itemId: audio.itemId, generation: request.generation } : null;
    }
    const entry = this.entry, owner = this.preparing ?? entry;
    // A stop/seek also owns the interval between releasing the last song and taking the next outputs.
    if (!owner || owner.source || request.sessionId !== owner.request.sessionId || request.generation < owner.request.generation) return;
    const installed = entry?.request === owner.request ? entry : null;
    if (installed && (request.generation < installed.state.generation || ['failed', 'stopped'].includes(installed.state.state))) return;
    const moving = installed?.movingSeek;
    if (moving && request.kind === 'seek' && moving.seekGeneration === request.generation) return 'retained';
    if (moving && request.kind === 'play' && this.audioStart?.prepared === moving.seekGeneration
      && this.audioStart.transport === request.generation) moving.playGeneration = request.generation;
    else if (installed && (request.kind === 'stop' || request.kind === 'seek' || request.kind === 'pause' || request.kind === 'play')) delete installed.movingSeek;
    if (request.kind === 'stop' || request.kind === 'seek') {
      void this.stop().catch(error => this.dependencies.error(String(error))); return;
    }
    if (request.kind === 'pause' || request.kind === 'play') {
      (installed ?? owner).awaitingPause = request.kind === 'pause';
      if (installed && request.kind === 'pause') this.pausePicture(installed);
    }
  }

  private pausePicture(entry: Entry): void {
    // Before its first clock a joining picture is already held at the preparation
    // position. Keep it armed so resume can join the actual audio position.
    if (entry.rejoin || entry.lost) return;
    const session = entry.session;
    void session.pause().catch(error => { if (this.entry === entry && entry.session === session) this.fail(String(error)); });
  }

  /** `source`: where the song is, when the audio player does not play it (a P1 follow); its song may already play. The
   * picture is one owner's at a time: while another owner's song is on or being prepared, this one is refused with why,
   * and its music goes on (2026-10-30); the picture in use is never taken away. */
  async prepare(input: NativeObsPrepare, source: PictureClockSource | null = null): Promise<NativeObsStatus> {
    const request = nativeObsPrepareSchema.parse(input);
    // The next song plays the newest version: never one older than this song's (0.5.9 S8a).
    if (request.nextFiles && (request.nextFiles.snapshot.projectId !== request.snapshot.projectId || request.nextFiles.snapshot.revision < request.snapshot.revision)) {
      throw new Error('下一个节目的文件准备和当前工程版本对不上');
    }
    this.assertOwner(source);
    this.assertAdmission(request, source);
    this.requested = request; this.requestedSource = source;
    this.preparing = { request, source, awaitingPause: false };
    try { return await this.prepareSession(request, source); }
    // A song that never got its picture leaves nothing to show them on; they are in the log.
    finally { if (this.preparing?.request === request) { this.preparing = null; this.unshown = []; } }
  }

  /** A failure nobody else reports (a picture prepared in advance and cleaned up in the background): `log`, with
   * OBS's own words, is logged once; `shown` is shown in red on the song playing or about to. */
  report({ log, shown }: PictureFailure): void {
    this.dependencies.error(log);
    const entry = this.entry;
    if (this.preparing && entry?.request !== this.preparing.request) this.unshown.push(shown);
    else if (entry && !['stopped', 'failed'].includes(entry.state.state)) this.patch({ fault: shown });
  }

  /** A program picture is being prepared or is on air; a preselection must not stop it. */
  get busy(): boolean { return this.preparing !== null || Boolean(this.entry && !['stopped', 'failed'].includes(this.entry.state.state)); }

  private async discardOutputs(outputs: Outputs): Promise<void> {
    await outputs.releaseOutputs().catch((error: unknown) => this.report({ log: `取消的画面准备没有清理干净，不影响播放。原因：${pictureErrorDetail(error)}`,
      shown: `取消的画面准备没有清理干净，不影响播放。原因：${pictureCleanupReason(error)}` }));
  }

  private async prepareSession(request: NativeObsPrepare, source: PictureClockSource | null): Promise<NativeObsStatus> {
    const epoch = ++this.epoch, outages = this.outages;
    const previous = this.entry;
    // A failed cleanup was logged where it ran. It must not keep this song, or any
    // after it, from its picture (2026-11-09). The previous song's own status is no longer shown.
    if (previous) await this.cleanUp(previous);
    if (epoch !== this.epoch) throw new Error('画面准备已被新的操作取消');
    const audio = this.assertAdmission(request, source);
    const outputs = await this.dependencies.outputs(request, audio.positionMs, () => { if (epoch !== this.epoch) throw new Error('画面资源交接已取消'); }, source);
    if (epoch !== this.epoch) {
      await this.discardOutputs(outputs);
      throw new Error('画面资源交接已取消');
    }
    let prepared: CompiledPicturePlan | undefined, project: LinkProject;
    try {
      prepared = outputs.preparedPicture?.();
      if (prepared && (prepared.itemId !== request.snapshot.item.id || prepared.project.projectId !== request.snapshot.projectId))
        throw new Error('准备好的画面不属于当前节目，请重新准备');
      project = prepared?.project ?? projectFromObsSnapshot(request.snapshot);
    } catch (error) {
      await this.discardOutputs(outputs);
      throw error;
    }
    const faults = this.unshown.splice(0);
    // Shown in red on this song, whose picture goes on, unless the program's own stop of that picture heard it already.
    const leftover = this.claim(previous);
    if (leftover) faults.unshift(leftover.next(request.snapshot.item.id));
    const state: NativeObsStatus = { version: 1, sessionId: request.sessionId, generation: request.generation,
      itemId: request.snapshot.item.id, revision: request.snapshot.revision, state: 'preparing', reason: null,
      nextCueId: null, currentCueId: null, pendingCount: 0, positionMs: audio.positionMs, items: [], recoveries: [], ...(faults.length ? { fault: faults.join('；') } : {}) };
    const session = this.createSession(request, project, outputs, prepared);
    const entry: Entry = { request, project, session, state, awaitingPause: this.preparing?.awaitingPause ?? false, ended: false, filesStarted: false, now: outputs.now, restoreScenes: outputs.restoreScenes,
      cleanup: null, leftover: null, connection: null, parts: [], counts: [], restores: new OutputRecovery(), lost: false, rejoin: null, outputs, started: false, released: null,
      next: request.nextFiles ?? null, nextTurn: 0, nextTask: null, repreparing: false, wanted: null, source };
    this.entry = entry; this.publish();
    if (this.disconnected !== null) {
      this.markDisconnected(entry, this.disconnected);
      this.patch({ state: 'ready' }); this.waitForObs(entry);
      return entry.state;
    }
    try {
      const atPreparedStart = (now: SongNow): boolean => !source && this.audioStart?.sessionId === request.sessionId
        && this.audioStart.itemId === request.snapshot.item.id && this.audioStart.prepared === request.generation && now.positionMs === audio.positionMs;
      let joiningSeek = false;
      await session.prepare(() => {
        const now = this.playingSong(request, source);
        // A nonzero seek already running at placement can use its confirmed clock.
        // If playback begins during a stationary seek, wait for the next observation.
        if (now.status === 'playing' && !atPreparedStart(now)) {
          joiningSeek = !source && audio.positionMs > 0;
          return 0;
        }
        return now.positionMs;
      });
      if (epoch !== this.epoch || this.entry !== entry) throw new Error('画面准备已取消');
      // The music may have started meanwhile (design 01 §3.2 row 13): the picture joins at the current position.
      const now = this.playingSong(request, source);
      const atStart = atPreparedStart(now);
      if (atStart && entry.rejoin?.late) entry.rejoin = null;
      if (!atStart && (now.status === 'playing' || now.generation !== request.generation)) entry.rejoin ??= { restore: NOTHING, late: true };
      if (session.error) throw session.error;
      this.patch({ state: 'ready', nextCueId: session.nextCueId, notice: outputs.outputNotice?.() ?? null });
      // Prepared at a position, its frame is on now (a seek while paused): the last frame before it goes (R14).
      if (session.showsPicture()) void this.releaseHolds(entry);
      if (atStart || joiningSeek) this.applyAudioClock(entry, now);
      return entry.state;
    } catch (error) {
      // OBS went away while this was prepared (row 10): the song plays without its picture, prepared again once OBS is back.
      if (this.entry === entry && epoch === this.epoch && (this.outages !== outages || entry.connection) && !(error instanceof ObsPreparationCancelled)) {
        this.patch({ state: 'ready', notice: outputs.outputNotice?.() ?? null }); this.waitForObs(entry);
        // Already back: prepared again now.
        if (!entry.connection) void this.reconnected();
        return entry.state;
      }
      if (this.entry === entry && epoch === this.epoch) this.fail(error instanceof Error ? error.message : String(error));
      // A picture that never played keeps nothing on its last frame.
      await this.release(entry);
      throw error;
    }
  }

  /** The picture session of one preparation of `request`. Only the session the song holds now reaches the song's status:
   * one cut short by OBS going away, and still settling, does not. */
  private createSession(request: NativeObsPrepare, project: LinkProject, outputs: Outputs, prepared?: CompiledPicturePlan): ObsProgramSession {
    let session: ObsProgramSession | null = null;
    const outages = this.outages;
    const owner = (): Entry | null => this.entry?.request === request && session !== null && this.entry.session === session ? this.entry : null;
    session = new ObsProgramSession(project, request.projectPath, request.snapshot.item.id, {
      ...outputs,
      // A stop or a newer song cancels the preparation; that is not a material that failed to prepare.
      prepareOutputs: async current => {
        const check = (): void => {
          try { current(); } catch (error) { throw new ObsPreparationCancelled(error instanceof Error ? error.message : String(error)); }
          if (this.outages !== outages) throw new Error('OBS 连接已变化，画面需要重新准备');
        };
        await outputs.prepareOutputs(check);
        check();
      },
      state: update => {
        const entry = owner();
        // A failed cleanup is reported once, by cleanUp; it does not fail the song again. A preparation OBS going
        // away cut short is not failed either (row 10): `prepareSession` hears it as it ends. A lost timecode still
        // fails it: on the internal clock nothing brings it back (see the session's `requireUpdate`).
        if (!entry || entry.cleanup || entry.lost || update.state !== 'error' && update.state !== 'timecodeLost') return;
        if (entry.state.state === 'preparing' && (entry.connection || this.outages !== outages)) return;
        this.fail(update.reason ?? '画面准备已失效');
      },
      // Failed actions are already in the action log; show them without ending the channel.
      cueReport: (report, tracked) => {
        const entry = owner();
        if (!entry) return;
        // While disconnected the ledger lists each affected part until rebuilt.
        // One-shot actions have no such entry and still need their own fault.
        const failed = report.results.find(result => result.status === 'failed');
        if (failed && (!tracked || !entry.connection)) this.patch({ fault: `画面动作失败：${failed.action.label} · ${failed.error ?? '未知错误'}` });
        if (report.results.some(result => result.status === 'succeeded')) this.patch({ currentCueId: report.cueId });
      },
      mediaReport: (report, verdict) => {
        const entry = owner();
        if (!entry) return;
        if (report.status === 'failed' && !entry.connection && !(verdict?.kind === 'ok' && !verdict.aligned)) this.patch({ fault: `素材播放失败：${report.event.assetName} · ${report.error ?? '未知错误'}` });
      },
      fault: message => { if (owner()) this.fault(message); },
      // A zero-position preparation leaves the previous frame up. An edit can be the
      // first thing to show its replacement, with no running clock to retire the hold.
      picturePlaced: () => {
        const entry = owner();
        if (entry && !entry.cleanup && !entry.connection && !entry.lost && this.holds.length) void this.releaseHolds(entry);
      },
      // The pass of a newer plan went out (0.5.9 R9): the program's picture follows that version from here.
      pictureApplied: revision => { if (owner()) this.patch({ appliedRevision: revision, notice: outputs.outputNotice?.() ?? null }); },
      // While OBS is away nothing is repaired (R5): once it is back the picture is restored as a whole.
      connected: () => { const entry = owner(); return entry !== null && !entry.connection && (outputs.connected?.() ?? true); },
      // A part that is right again takes its red text with it, if that is still the one shown.
      clearFault: message => { if (owner()?.state.fault === message) this.patch({ fault: null }); },
      // Each part on its own (design 01 §4.5): one failing never fails the song's picture.
      pictureItems: (items, recoveries) => {
        const entry = owner();
        if (!entry) return;
        entry.parts = [...items, ...entry.parts.filter(part => part.id === 'obs.restore')]; entry.counts = recoveries; this.listItems(entry);
      },
      // The picture read back (R8): shown as the session says it, never taken from what was sent.
      pictureFollow: (follow, takeover) => {
        const entry = owner();
        if (entry && !['stopped', 'failed'].includes(entry.state.state)) this.patch({ follow: { state: follow.state, detail: follow.detail }, takeover });
      }
    }, prepared);
    return session;
  }

  private applyAudioClock(entry: Entry, now: SongNow): boolean {
    const clock = this.lastAudioClock;
    if (entry.source || this.entry !== entry || now.status !== 'playing' || clock?.sessionId !== now.sessionId
      || clock.itemId !== now.itemId || clock.generation !== now.generation || clock.positionMs !== now.positionMs) return false;
    this.observe(clock);
    return true;
  }

  /** The admitted audio, P1 or editor clock advances only its own picture. */
  observe(clock: Omit<ProgramClock, 'source'> & { source: ProgramClock['source'] | 'preview' }, previewSeek = false): void {
    if (clock.source === 'internal' && (clock.state !== 'running' || clock.observedAtMs !== null)) {
      this.lastAudioClock = clock.state === 'running' ? { ...clock, source: 'internal' } : null;
    }
    const entry = this.entry, pending = this.preparing;
    if (pending && entry?.request !== pending.request) {
      if (clock.source === (pending.source ? pending.source.kind ?? 'p1' : 'internal')
        && clock.sessionId === pending.request.sessionId && clock.generation >= pending.request.generation) {
        if (clock.state === 'stopped') void this.stop().catch(error => this.dependencies.error(String(error)));
        if (clock.state === 'held') pending.awaitingPause = false;
      }
      return;
    }
    if (!entry) return;
    if (entry.state.state === 'failed' || entry.state.state === 'stopped') {
      // Music plays without a picture of its own (given up before it was ready, or failed): the last frame of a song
      // stopped before it goes (R14). A late clock of the stopped song itself leaves that song's own frame alone.
      // A source's songs share one session: a later pass of the same song is not that song's late clock.
      const own = clock.sessionId === entry.request.sessionId && clock.itemId === entry.request.snapshot.item.id
        && (entry.source === null || clock.generation <= entry.state.generation);
      if (clock.state === 'running' && !pending) void this.releaseHolds(own ? entry : null);
      return;
    }
    // A song of one clock hears only that clock: the player's clocks never reach a P1 song's picture, nor P1's the player's.
    if (clock.source !== (entry.source ? entry.source.kind ?? 'p1' : 'internal')) return;
    if (clock.sessionId !== entry.request.sessionId || clock.itemId !== entry.request.snapshot.item.id) {
      // A stale message from an old player must never stop or advance a new one.
      const current = this.songNow(entry.source);
      if (current?.sessionId === entry.request.sessionId && current.itemId === entry.request.snapshot.item.id) return;
      void this.stop().catch(error => this.dependencies.error(String(error))); return;
    }
    const moving = entry.movingSeek;
    if (clock.generation < entry.state.generation || moving && clock.generation < moving.seekGeneration) return;
    if (clock.state === 'stopped') {
      // NativePlayerService stops the old PCM buffer before opening the one at
      // the requested position. An operator stop has already revoked this seek in interrupt().
      if (moving?.seekGeneration === clock.generation && moving.playGeneration === null && !clock.reason
        && this.dependencies.audio()?.status === 'stopped') return;
      void this.stop().catch(error => this.dependencies.error(String(error))); return;
    }
    if (moving && clock.source === 'internal' &&
      (clock.generation !== moving.playGeneration || clock.state !== 'running' && clock.state !== 'ended' || clock.observedAtMs === null)) return;
    if (entry.awaitingPause) {
      if (clock.state !== 'held') return;
      entry.awaitingPause = false;
    }
    if (entry.state.state === 'preparing') {
      // The music started before the picture was ready (design 01 §3.2 row 13): it joins at the current position once
      // it is prepared. A seek or stop meanwhile stops it (`interrupt`), and the program prepares it again there.
      if (clock.state === 'running') entry.rejoin ??= { restore: NOTHING, late: true };
      return;
    }
    if (entry.lost) {
      // No picture until OBS is back; the song goes on and the status follows it.
      if (clock.state === 'running' || clock.state === 'ended') this.patch({ state: 'running', generation: clock.generation, positionMs: clock.positionMs, pendingCount: 0 });
      else if (clock.state === 'held') this.patch({ state: 'paused', generation: clock.generation, positionMs: clock.positionMs });
      return;
    }
    if (clock.state === 'running' || clock.state === 'ended') {
      // Status-only changes (volume/MIDI/transport admission) are not device
      // observations. A final position is delivered once, not replayed forever.
      if (clock.observedAtMs === null || entry.ended) return;
      // Windows libuv hrtime and IAudioClock's QPC use the same machine counter.
      // Preserve its age through pipe batching instead of restarting the deadline
      // at receive time. No wall clock or renderer clock participates here.
      const ageMs = Number(process.hrtime.bigint()) / 1e6 - clock.observedAtMs;
      // Prepared where the music no longer was: it starts where the music is now, and the picture is rebuilt there.
      const rejoin = clock.state === 'running' ? entry.rejoin : null;
      if (rejoin) { entry.rejoin = null; entry.session.joinNextClock(); }
      const first = !entry.started; entry.started = true;
      if (moving) delete entry.movingSeek;
      entry.session.clock(clock.positionMs, entry.now() - ageMs, !rejoin && (Boolean(moving) || previewSeek && clock.source === 'preview'));
      entry.ended = clock.state === 'ended';
      if (entry.session.error) { this.fail(entry.session.error.message); return; }
      this.patch({ state: 'running', generation: clock.generation, positionMs: clock.positionMs, pendingCount: entry.session.pendingCount, nextCueId: entry.session.nextCueId });
      const rebuilt = rejoin ? this.rebuild(entry, rejoin.restore, rejoin.late) : null;
      // The last frame of the song before goes once this song's picture is on: nothing black in between (R14).
      if (first && this.holds.some(hold => hold !== entry)) void (rebuilt ?? entry.session.settled()).then(() => this.releaseHolds(entry));
      if (!entry.filesStarted && clock.state === 'running') this.startNextFiles(entry);
    } else if (clock.state === 'held' && entry.state.state !== 'paused') {
      this.patch({ state: 'paused', generation: clock.generation, positionMs: clock.positionMs });
      this.pausePicture(entry);
    }
  }

  /** The next song's files and picture as the newest version has them, while this song's picture runs (0.5.9 S8b):
   * what was prepared ahead is let go and these are prepared instead, the way the first clock of the music prepares
   * them. One preparation at a time: the new one begins once the old one has ended. The song's own picture session is
   * not touched. Resolves once the new one has begun (or, before the music first plays, once it is kept for that clock);
   * its failure is logged, as for the first. A picture that has stopped or failed prepares nothing ahead. */
  async prepareNext(input: NativeObsNext): Promise<void> {
    const request = nativeObsNextSchema.parse(input), entry = this.entry;
    if (!entry || entry.request.sessionId !== request.sessionId || entry.request.generation !== request.generation) throw new Error('下一首的画面准备请求已过期');
    if (['stopped', 'failed'].includes(entry.state.state)) return;
    const next = request.nextFiles;
    if (next && (next.snapshot.projectId !== entry.request.snapshot.projectId || next.snapshot.revision < entry.request.snapshot.revision)) {
      throw new Error('下一个节目的文件准备和当前工程版本对不上');
    }
    entry.next = next; const turn = ++entry.nextTurn;
    const previous = entry.nextTask;
    if (!previous) return;
    // The old one's checks fail from here on (`nextTurn`); what it prepared in OBS is let go.
    await this.dependencies.cancelNextFiles?.(request.sessionId).catch((error: unknown) => this.dependencies.error(`清理下一个节目的准备失败：${pictureErrorDetail(error)}`));
    await previous;
    if (this.entry !== entry || entry.nextTurn !== turn || ['stopped', 'failed'].includes(entry.state.state)) return;
    entry.nextTask = null; entry.filesStarted = false;
    // Playing: begun now. Paused or not started: at the next clock of the music.
    if (this.songNow(entry.source)?.status === 'playing') this.startNextFiles(entry);
  }

  /** The next song's files and picture, prepared ahead while this song plays, as `entry.next` has them now. */
  private startNextFiles(entry: Entry): void {
    const nextFiles = entry.next, prepare = this.dependencies.prepareNextFiles;
    if (!nextFiles || !prepare) return;
    entry.filesStarted = true;
    const turn = entry.nextTurn;
    // This song stopping or ending, or a newer ask (prepareNext), cancels it, which is not a failure. Any other failure
    // is logged once, also one that ends after this song stopped and before the next song took it over (2026-11-09).
    entry.nextTask = prepare({ ...entry.request, nextFiles }, () => {
      if (this.entry !== entry || entry.nextTurn !== turn || ['failed', 'stopped'].includes(entry.state.state)) throw new ObsPreparationCancelled('下一个节目的文件准备已取消');
    }, entry.source).catch((error: unknown) => {
      if (!(error instanceof ObsPreparationCancelled)) this.dependencies.error(`准备下一个节目的文件失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** Resolves once the picture is cleaned up, even if that failed: the failure is logged once where it ran and
   * reaches the program once (stopOwned, or the next song, also when a closing program handed it back), never on
   * each later stop or selection. */
  async stop(): Promise<void> {
    ++this.epoch;
    const entry = this.entry;
    if (!entry) return;
    // A stopped song is not read back (R14): it neither follows nor is taken over.
    if (entry.state.state !== 'stopped') this.patch({ state: 'stopped', pendingCount: 0, ...entry.state.follow || entry.state.takeover ? { follow: null, takeover: null } : {} });
    await this.cleanUp(entry);
  }

  /** Runs once per song; a stop or a new song arriving meanwhile waits for the same cleanup. Never retried. */
  private cleanUp(entry: Entry): Promise<void> {
    if (!entry.released && !this.holds.includes(entry)) this.holds.push(entry);
    entry.cleanup ??= entry.session.stop().catch((error: unknown) => {
      this.dependencies.error(`画面没有清理干净：${pictureErrorDetail(error)}`);
      const leftover: ObsPictureLeftover = new ObsPictureLeftover(entry.request.snapshot.item.id, error, () => this.giveBack(entry, leftover));
      entry.leftover = leftover;
    });
    return entry.cleanup;
  }
  /** The program closes (`sessionId`), or the engine (none): its song stops and everything its stopped songs left on
   * their last frame is taken off, as before R14. Only the audio player's songs: a P1 follow's picture is not the
   * engine's, and goes with that follow (`closeSource`), also when the window's page goes (2026-11-12). */
  async close(sessionId?: string): Promise<void> {
    await this.closeWhere(entry => entry.source === null && (sessionId === undefined || entry.request.sessionId === sessionId));
  }
  /** That pass of a source's song stops, as the program's song stops (its last frame stays, R14); nothing else is
   * touched. A source keeps one picture session for all its songs, so a pass is told by the `generation` it was prepared
   * with. Also while its preparation is still on its way to an entry (the song before it being cleaned up, its outputs
   * being made): that preparation is cancelled, nothing of the song goes out. While the source prepares another pass, a
   * pass before it is already being stopped by that preparation: a late stop of it must not cancel the one being prepared. */
  async stopSource(source: PictureClockSource, generation: number): Promise<void> {
    const owner = this.preparing ?? this.entry;
    if (owner?.source === source && owner.request.generation === generation) await this.stop();
  }
  /** The follow of `source` closes (or the app quits): its song stops, also one still being prepared, and what its songs
   * left on their last frame is taken off, as when a program closes. */
  async closeSource(source: PictureClockSource): Promise<void> {
    await this.closeWhere(entry => entry.source === source);
  }
  private async closeWhere(mine: (entry: Pick<Entry, 'request' | 'source'>) => boolean): Promise<void> {
    const owner = this.preparing ?? this.entry;
    if (owner && mine(owner)) await this.stop();
    await Promise.all(this.holds.filter(mine).map(entry => this.release(entry)));
  }
  /** The decoders stopped songs hold their last frame on, with the clip each holds (`HeldPictures`). */
  heldDecoders(): ReadonlyMap<string, string> {
    // Also while one is being taken off: a later song asking for it waits for that (`takeOver`).
    return new Map(this.holds.flatMap(entry => [...entry.outputs.heldDecoders?.() ?? []]));
  }
  /** A later song takes `sourceName` over: a stopped song taking its last frame off finishes that first; otherwise the
   * one holding it hands it over (it gives way unless `reuse`). */
  async takeOver(sourceName: string, reuse: boolean): Promise<void> {
    for (const entry of [...this.holds]) {
      if (!entry.outputs.heldDecoders?.().has(sourceName)) continue;
      if (entry.released) await entry.released;
      else await entry.outputs.handOver?.(sourceName, reuse);
    }
  }
  /** Takes off what the stopped song left on its last frame; once, never retried. A failure is logged and shown on the
   * song playing or the next one; `afterOutage`, only logged: OBS may have lost those sources with the connection, and
   * nothing of them is on air for any song (R14). */
  private release(entry: Entry, afterOutage = false): Promise<void> {
    entry.released ??= (async () => {
      try {
        await this.cleanUp(entry);
        // A camera the song now playing shows on the owned output scene is that song's: it stays shown.
        await entry.session.release(() => this.entry && this.entry !== entry ? this.entry.session.ownedSceneSources() : new Set<string>());
      } catch (error) {
        if (afterOutage) { this.dependencies.error(`OBS 重新连上后，停下的歌留在 OBS 里的最后一帧没有清理干净：${pictureErrorDetail(error)}`); return; }
        this.dependencies.error(`画面没有清理干净：${pictureErrorDetail(error)}`);
        const leftover: ObsPictureLeftover = new ObsPictureLeftover(entry.request.snapshot.item.id, error, () => this.giveBack(entry, leftover));
        this.giveBack(entry, leftover);
      } finally {
        const index = this.holds.indexOf(entry);
        if (index >= 0) this.holds.splice(index, 1);
      }
    })();
    return entry.released;
  }
  /** All but `keep`; while OBS is away they wait for it (`releaseAfterOutage`), which is not a failed cleanup. */
  private releaseHolds(keep: Entry | null): Promise<void> {
    return Promise.all(this.holds.filter(entry => entry !== keep && entry.outputs.connected?.() !== false).map(entry => this.release(entry))).then(() => undefined);
  }
  /** OBS came back while songs were stopped on their last frame: that frame is not restored (nothing plays it), only
   * taken off, so that no decoder counts as on air after the outage. */
  private releaseAfterOutage(): Promise<void> {
    return Promise.all(this.holds.map(entry => this.release(entry, true))).then(() => undefined);
  }
  /** A program that closed before it could show a failed cleanup hands it back (2026-11-09). A song that already took
   * the picture over, for example the next program's first song, which waited for this cleanup, will not ask for it
   * again: it shows it now, next to its own fault. Otherwise the song that starts next shows it. */
  private giveBack(entry: Entry, leftover: ObsPictureLeftover): void {
    const current = this.entry;
    if (current && current !== entry && !['stopped', 'failed'].includes(current.state.state)) {
      this.patch({ fault: [leftover.next(current.request.snapshot.item.id), current.state.fault].filter(Boolean).join('；') });
      return;
    }
    (current ?? entry).leftover ??= leftover;
  }
  /** That song's failed cleanup, for whoever shows it; afterwards nobody else gets it. */
  private claim(entry: Entry | null): ObsPictureLeftover | null {
    const leftover = entry?.leftover ?? null;
    if (entry) entry.leftover = null;
    return leftover;
  }

  /** The song of the audio player, or of `source`. */
  private songNow(source: PictureClockSource | null): SongNow | null {
    if (!source) return this.dependencies.audio();
    const song = source.now();
    return song ? { ...song, audioError: null } : null;
  }
  /** The picture is one owner's at a time (0.5.9): the one whose preparation runs, else the one whose song is on.
   * Another owner is refused with why; a stopped or failed song holds nothing (its last frame goes when the next is on). */
  private assertOwner(source: PictureClockSource | null): void {
    const entry = this.entry;
    const holder = this.preparing ?? (entry && !['stopped', 'failed'].includes(entry.state.state) ? entry : null);
    if (!holder || holder.source === source) return;
    if (holder.source?.kind === 'preview' || source?.kind === 'preview') throw new Error('OBS 画面正在给另一个节目使用，请先停止那个节目');
    throw new Error(holder.source
      ? `OBS 的画面正在跟随 P1（${holder.source.owner}），这首歌不联动画面，音乐和时间码照常。停止跟随 P1 以后再放就有画面`
      : 'OBS 的画面正在给联动台播放的节目用，跟随 P1 的这首歌不联动画面，动作 MIDI 和灯光照常。节目停下以后，P1 下一首歌就有画面');
  }
  /** Admit the exact placement or its verified transition to playing while OBS authorization was in flight. */
  private assertAdmission(request: NativeObsPrepare, source: PictureClockSource | null): SongNow {
    const audio = this.songNow(source);
    const start = !source && this.audioStart;
    const starting = start && audio && start.sessionId === request.sessionId && start.itemId === request.snapshot.item.id
      && start.prepared === request.generation && audio.generation === start.transport && ['playing', 'ready', 'paused'].includes(audio.status);
    const exact = audio?.generation === request.generation && (source ? ['ready', 'paused', 'playing'] : ['ready', 'paused']).includes(audio.status);
    if (!audio || audio.sessionId !== request.sessionId || audio.itemId !== request.snapshot.item.id || (!exact && !starting) || audio.audioError) throw new Error('画面准备的不是当前这首歌，这一首不联动画面，也不会中途加入');
    return starting ? { ...audio, positionMs: start.positionMs } : audio;
  }
  /** This song's audio, also once it plays: a preparation joining the music (R7). */
  private playingSong(request: NativeObsPrepare, source: PictureClockSource | null): SongNow {
    const audio = this.songNow(source);
    if (!audio || audio.sessionId !== request.sessionId || audio.generation < request.generation || audio.itemId !== request.snapshot.item.id
      || !['ready', 'paused', 'playing'].includes(audio.status) || audio.audioError) throw new Error('画面准备的不是当前这首歌，这一首不联动画面，也不会中途加入');
    return audio;
  }
  /** The connection, then the session's parts, as the status lists them, with the song's recovery counts. */
  private listItems(entry: Entry): void {
    if (this.entry !== entry || ['stopped', 'failed'].includes(entry.state.state)) return;
    const restores = entry.restores.counts().map(count => ({ row: count.row, key: count.key, count: Math.min(count.count, RESTORE.limit.max), exhausted: count.exhausted, max: RESTORE.limit.max }));
    this.patch({ items: [...entry.connection ? [entry.connection] : [], ...entry.parts].slice(0, 256), recoveries: [...restores, ...entry.counts].slice(0, 256) });
  }
  private patch(patch: Partial<NativeObsStatus>): void {
    if (!this.entry) return;
    this.entry.state = nativeObsStatusSchema.parse({ ...this.entry.state, ...patch }); this.publish(patch.items !== undefined);
  }
  private publish(itemsChanged = false): void {
    if (!this.entry) return;
    const status = this.entry.state, previous = this.displayed, now = this.entry.now();
    const urgent = itemsChanged || !previous || status.sessionId !== previous.sessionId || status.itemId !== previous.itemId
      || status.generation !== previous.generation || status.state !== previous.state || status.reason !== previous.reason
      || status.fault !== previous.fault || status.notice !== previous.notice;
    if (!urgent && now - this.displayedAt < 50) return;
    this.displayed = status; this.displayedAt = now;
    // Each owner hears its own picture: a P1 follow's goes to its source, the program's to the host's `changed`.
    if (this.entry.source) this.entry.source.changed(status); else this.dependencies.changed(status);
  }
  private fault(message: string): void {
    if (!this.entry || ['stopped', 'failed'].includes(this.entry.state.state)) return;
    this.patch({ fault: message }); this.dependencies.error(message);
  }
  private fail(reason: string): void {
    if (!this.entry || this.entry.state.state === 'failed') return;
    this.patch({ state: 'failed', reason }); this.entry.session.abort(reason); this.dependencies.error(reason);
    // A song whose picture failed shows nothing of its own; the last frame of the one before goes now.
    void this.releaseHolds(this.entry);
  }
}
