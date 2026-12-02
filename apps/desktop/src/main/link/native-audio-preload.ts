import { stat } from 'node:fs/promises';
import type { PlaybackSnapshot } from '@tb/schema';
import { nextAudioIdentity } from '@tb/core/link';
import type { NativeAudioCache, NativeAudioLease } from './native-audio-cache';
import type { MeasureAhead } from './preparation-log';

type Identity = { size: number; mtimeMs: number; ctimeMs: number; ino: number };
type Prepared = { lease: NativeAudioLease; identity: Identity };
type Task = { selected: boolean; projectPath: string; sourcePath: string; snapshot: PlaybackSnapshot; abort: AbortController;
  result: Prepared | null; promise: Promise<Prepared | null>; consumed: boolean; cleanup: Promise<void> | null };
type Options = { cache: Pick<NativeAudioCache, 'prepare'>; resolveAudio: (projectPath: string, relativePath: string) => string;
  /** Whatever goes wrong with the next song in the background: its preparation or its decode failing on its own, or an
   * error while it is let go for another song, a seek, stop or close. None of it is the failure of the song being
   * prepared or of that seek, stop or close (take() throws what is), so it is reported here and never to them. */
  error: (message: string) => void;
  /** Steps of the song being prepared (taking what was prepared ahead is one of them). */
  measured?: ((phase: string, elapsedMs: number) => void) | undefined;
  /** Steps of each preparation ahead, kept apart from the song being prepared and from one another (preparation-log.ts). */
  measuredAhead?: MeasureAhead | undefined };

/** One pinned next-source lease. This never controls an audio/MIDI device or
 * starts output. The current player owns its separate lease throughout. */
export class NativeAudioPreload {
  private task: Task | null = null;
  constructor(private readonly options: Options) {}
  /** A next song is being prepared or is prepared, and not taken or let go yet. */
  get started(): boolean { return this.task !== null; }

  select(projectPath: string, snapshot: PlaybackSnapshot | null): Promise<void> {
    if (!snapshot) return this.discard();
    if (this.task?.projectPath === projectPath && !this.task.abort.signal.aborted &&
      nextAudioIdentity(this.task.snapshot) === nextAudioIdentity(snapshot)) return Promise.resolve();
    return this.replace(projectPath, snapshot, true);
  }

  /** A borrowed, fully decoded selection. The task still owns the file until take() or discard(). */
  async decodedSelection(): Promise<NativeAudioLease | null> {
    const task = this.task;
    if (!task?.selected) return null;
    const result = await task.promise;
    if (!result || this.task !== task || task.abort.signal.aborted) return null;
    const decoded = await result.lease.completion;
    return decoded.ok && this.task === task && !task.abort.signal.aborted ? result.lease : null;
  }

  start(projectPath: string, snapshot: PlaybackSnapshot): void {
    if (this.task) return; // A pause/resume cannot duplicate the one pending job.
    this.begin(projectPath, snapshot, null);
  }

  /** The next song changed while this one plays (0.5.9 S8b): what was prepared ahead is let go and `snapshot` is prepared
   * instead, one decode at a time: the new one begins once the old one is let go. It is the pending job at once, so a
   * play meanwhile does not start another, and a stop, seek or another song lets it go like any other. Resolves once the
   * old one is let go; a failed cleanup of it is reported, as for discard. */
  replace(projectPath: string, snapshot: PlaybackSnapshot, selected = false): Promise<void> {
    const previous = this.task;
    const letGo = previous ? this.release(previous).catch((error: unknown) => this.options.error(letGoFailure(error))) : null;
    this.task = null;
    this.begin(projectPath, snapshot, letGo, selected);
    return letGo ?? Promise.resolve();
  }

  /** `after`: what it waits for before it reads the source (replace); with nothing to wait for it begins at once. */
  private begin(projectPath: string, snapshot: PlaybackSnapshot, after: Promise<void> | null, selected = false): void {
    const task: Task = { selected, projectPath, sourcePath: '', snapshot, abort: new AbortController(), result: null,
      promise: Promise.resolve(null), consumed: false, cleanup: null };
    this.task = task;
    task.promise = (after ? after.then(() => this.prepare(task)) : this.prepare(task)).catch((error: unknown) => {
      // Only the cancellation itself is quiet. Any other failure is reported even after a cancel: a decoder that
      // would not stop, or a failure of the job's own that came just then. Either one came while letting it go.
      if (!task.abort.signal.aborted) this.options.error(`${task.selected ? '当前节目' : '下一首'}的音频没能提前准备好，播到这首时照常准备。原因：${reason(error)}`);
      else if (!isCancellation(error, task.abort.signal)) this.options.error(letGoFailure(error));
      return null;
    });
  }

  async take(projectPath: string, snapshot: PlaybackSnapshot, signal?: AbortSignal): Promise<NativeAudioLease | null> {
    const started = performance.now();
    const task = this.task;
    if (!task) return null;
    const matches = task.projectPath === projectPath && nextAudioIdentity(task.snapshot) === nextAudioIdentity(snapshot);
    // Held apart from the job: its background decode can fail, and clear the job's result, while the source is read below.
    if (!matches) { await this.discard(); return null; }
    // Keep the same decoder when play arrives during file verification or prefill.
    const cancel = () => task.abort.abort();
    if (!task.result) {
      if (signal?.aborted) cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      try { await task.promise; } finally { signal?.removeEventListener('abort', cancel); }
    }
    if (this.task !== task) return null;
    const result = task.result;
    if (!result || task.abort.signal.aborted || signal?.aborted) { await this.discard(); signal?.throwIfAborted(); return null; }
    const actual = await stat(task.sourcePath).catch(async (error: unknown) => {
      if (this.task === task) await this.discard();
      throw error;
    });
    if (this.task !== task || task.abort.signal.aborted) return null;
    // Its decode failed meanwhile (already reported): this song is prepared as usual, as when it was not ready.
    if (task.result !== result) { await this.discard(); return null; }
    if (!sameIdentity(actual, result.identity)) {
      await this.discard(); throw new Error('预先准备好的音频原文件变了，请重新导入；旧音频不会被使用');
    }
    task.consumed = true; this.task = null;
    this.options.measured?.(task.selected ? '使用预先准备的当前节目音频' : '使用预先准备的下一首音频', performance.now() - started);
    return result.lease;
  }

  /** The pending job is let go whether or not its cleanup succeeds, so the next song can be prepared
   * ahead again; a failed cleanup is thrown to the caller. */
  async cancel(): Promise<void> {
    const task = this.task;
    if (!task) return;
    try { await this.release(task); } finally { if (this.task === task) this.task = null; }
  }
  /** Cancels the job and releases what it prepared, once. */
  private release(task: Task): Promise<void> {
    task.abort.abort();
    task.cleanup ??= task.promise.then(async result => { if (result && !task.consumed) await result.lease.release(); });
    return task.cleanup;
  }

  /** Cancels for a caller that goes on either way: another song, a seek, stop or close. A failed
   * cleanup is reported here and never becomes that caller's failure. */
  async discard(): Promise<void> {
    try { await this.cancel(); }
    catch (error) { this.options.error(letGoFailure(error)); }
  }

  private async prepare(task: Task): Promise<Prepared> {
    // Let go before it began (replace): it never reads the file.
    task.abort.signal.throwIfAborted();
    task.sourcePath = this.options.resolveAudio(task.projectPath, task.snapshot.audio.relativePath);
    const started = performance.now(), before = await stat(task.sourcePath), snapshot = task.snapshot;
    const steps = this.options.measuredAhead?.(snapshot.itemId, task.selected) ?? { add: () => undefined, done: () => undefined };
    const lease = await this.options.cache.prepare({ sourcePath: task.sourcePath, sourceSha256: snapshot.audio.sha256,
      expectedDurationMs: snapshot.audio.durationMs, sampleRate: snapshot.sampleRate, positionMs: snapshot.positionMs }, task.abort.signal, steps.add);
    try {
      const after = await stat(task.sourcePath);
      if (!sameIdentity(before, after)) throw new Error('预先准备音频时文件发生了变化');
      const result = { lease, identity: after };
      task.result = result;
      steps.done(performance.now() - started);
      void lease.completion.then(outcome => {
        if (!outcome.ok && this.task === task && !task.abort.signal.aborted && !task.consumed) {
          task.result = null; this.options.error(`${task.selected ? '当前节目' : '下一首'}提前准备的音频解码失败，播到这首时照常准备。原因：${outcome.error.message}`);
        }
      });
      return result;
    } catch (error) { await lease.release(); throw error; }
  }
}

function sameIdentity(a: Identity, b: Identity): boolean {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.ino === b.ino;
}

/** The job's own cancellation as the cache ends with it: the signal's reason, or Node's AbortError from a timer or a file read. */
function isCancellation(error: unknown, signal: AbortSignal): boolean {
  return error === signal.reason || (error instanceof Error && error.name === 'AbortError');
}

function reason(error: unknown): string { return error instanceof Error ? error.message : String(error); }

/** An error while the next song is let go: its cleanup failed, or the job failed on its own just then. Either way that
 * audio is not used. It claims nothing about what plays: a decoder that would not stop has kept the caller waiting
 * about 5 s, and its source cannot be prepared again until it exits (the cache says so when that is tried). */
function letGoFailure(error: unknown): string {
  return `下一首提前准备的音频已放下，放下时出了错，这份音频不会再用。如果反复出现，请导出诊断包发给售后。原因：${reason(error)}`;
}
