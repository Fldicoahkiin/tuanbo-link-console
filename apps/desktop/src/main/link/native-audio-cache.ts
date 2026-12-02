import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, rename, stat, statfs, unlink, open } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { writeFileAtomically } from './atomic-file';
import { NativeAudioDecode, type DecodeResult } from './native-audio-decode';

const requestSchema = z.object({ sourcePath: z.string().min(1), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sampleRate: z.union([z.literal(44100), z.literal(48000)]), expectedDurationMs: z.number().finite().positive().max(86_400_000),
  positionMs: z.number().finite().nonnegative().default(0), paceForStreaming: z.boolean().default(false) }).strict().refine(value => value.positionMs < value.expectedDurationMs);
const keyPattern = /^[a-f0-9]{64}-(44100|48000)-\d+(-pts1)?$/;
const manifestSchema = z.object({ version: z.literal(2), key: z.string().regex(keyPattern),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), pcmSha256: z.string().regex(/^[a-f0-9]{64}$/), baseFrame: z.number().int().nonnegative(),
  frames: z.number().int().positive(), sampleRate: z.union([z.literal(44100), z.literal(48000)]), bytes: z.number().int().positive(), lastUsed: z.number().finite() }).strict();
type Manifest = z.infer<typeof manifestSchema>;
type Active = { key: string; path: string; cachedPath: string; metadata: string; decoder: NativeAudioDecode; count: number;
  completion: Promise<DecodeResult>; manifest: Manifest | null; published: boolean; releasing: boolean;
  reserve: number; frames: number; baseFrame: number; durationMs: number; sampleRate: 44100 | 48000 };
/** The requested end while PCM grows, then the actual end of the decoded source. */
export type NativeAudioLease = { path: string; sampleRate: 44100 | 48000; baseMs: number; streaming: boolean;
  frames: number; durationMs: number; availableMs: number; completion: Promise<DecodeResult>; release: () => Promise<void> };

/** The decode files a decoder of the app may still write, in every cache: several caches can use one directory at a
 * time (link-main gives each player service a new cache while the last one's decoder may still be exiting, and every
 * listening in the editor makes one). Registered as the decoder starts, let go once it has exited. Only one copy of the
 * app runs (link-main's single-instance lock), so a decode file of these directories that is not here is written by nobody. */
const writing = new Set<string>();
/** Decode files that could not be removed and are already in the run log, so each is logged once, not on every attempt. */
const reported = new Set<string>();
/** Says into the run log that a decode file could not be removed: which file, and the file error code. */
export type NativeAudioCacheWarn = (message: string, details: { path: string; code: string }) => void;
const decodeFile = /^[a-f0-9]{64}-(44100|48000)-\d+(-pts1)?\.[a-f0-9-]+\.partial$/;

/** Original audio is fingerprinted before output. A private growing PCM file
 * starts playback after a two-second prefill, independently of total duration.
 * Only fully decoded, validated files become reusable cache entries. */
export class NativeAudioCache {
  private readonly leases = new Map<string, number>();
  // Exactly the current and next source may decode concurrently. Leases pin
  // their files; preparation must never cancel the currently playing decoder.
  private readonly active = new Map<string, Active>();
  private busy = false;
  constructor(private readonly directory: string, private readonly ffmpeg: string,
    private readonly budgetBytes = 8 * 1024 ** 3, private readonly maxEntries = 256,
    private readonly measured: (phase: string, elapsedMs: number) => void = () => undefined,
    private readonly warn: NativeAudioCacheWarn = () => undefined) {}

  /** `measure` takes this preparation's steps instead of the cache's own (a next song prepared ahead keeps them apart). */
  async prepare(input: z.input<typeof requestSchema>, signal: AbortSignal, measure: (phase: string, elapsedMs: number) => void = this.measured): Promise<NativeAudioLease> {
    const request = requestSchema.parse(input); signal.throwIfAborted();
    if (this.busy) throw new Error('上一个音频还在准备，请稍后再试');
    this.busy = true;
    let measuredAt = performance.now();
    const measured = (phase: string): void => { const now = performance.now(); measure(phase, now - measuredAt); measuredAt = now; };
    try {
      await mkdir(this.directory, { recursive: true });
      // A source that cannot be read is fixed by repairing or replacing the audio; the window words it that way.
      const initial = await stat(request.sourcePath).catch((error: unknown) => {
        throw new Error(`音频解码或读取失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
      });
      if (await digest(request.sourcePath, signal) !== request.sourceSha256) throw new Error('音频原文件和工程记录的不一致，请重新导入');
      measured('音源校验');
      // Retain source coordinates even when decoding begins near a cold seek.
      const baseFrame = Math.floor(request.positionMs / 1000) * request.sampleRate;
      // Decoder semantics belong to cache identity. Earlier PCM omitted AAC
      // lead-in; retain it for normal budget eviction, never reuse it for audio.
      const key = `${request.sourceSha256}-${request.sampleRate}-${baseFrame}-pts1`;
      const path = join(this.directory, `${key}.pcm`), metadata = join(this.directory, `${key}.json`);
      const existing = this.active.get(key);
      if (existing) {
        if (existing.releasing) throw new Error('这个音源正在释放，请等清理完成后重新准备');
        if (existing.durationMs !== request.expectedDurationMs) throw new Error('同一音源的节目时长声明不一致');
        await this.prefill(existing, request.positionMs, signal); signal.throwIfAborted();
        // A release can run while disk prefill awaits. Do not resurrect it.
        if (existing.releasing || this.active.get(key) !== existing) throw new Error('音源预填充期间租约已释放');
        existing.count++; this.leases.set(key, existing.count);
        return this.activeLease(existing);
      }
      let manifest: Manifest | null = null;
      try { manifest = manifestSchema.parse(JSON.parse(await readFile(metadata, 'utf8'))); }
      catch (error) { if (!isMissing(error)) throw new Error('音频缓存信息损坏，原文件没有改动', { cause: error }); }
      if (manifest) {
        if (manifest.key !== key || manifest.sourceSha256 !== request.sourceSha256 || manifest.sampleRate !== request.sampleRate
          || manifest.baseFrame !== baseFrame || manifest.bytes !== manifest.frames * 4 || (await stat(path)).size !== manifest.bytes
          || await digest(path, signal) !== manifest.pcmSha256) throw new Error('音频缓存校验失败，已损坏的缓存不会被使用');
        signal.throwIfAborted(); await writeFileAtomically(metadata, JSON.stringify({ ...manifest, lastUsed: Date.now() }));
        return this.cachedLease(key, path, manifest);
      }
      if (this.active.size >= 2) throw new Error('当前和下一首的音频都在解码，暂时不能再加');
      const frames = Math.ceil(request.expectedDurationMs * request.sampleRate / 1000) - baseFrame;
      const reserve = frames * 4 + request.sampleRate * 4;
      await this.makeRoom(reserve);
      const free = await statfs(this.directory);
      if (free.bavail * free.bsize < reserve + 256 * 1024 ** 2) throw new Error('磁盘空间不够准备音频，请至少留出 256 MB 后再试');
      signal.throwIfAborted();
      const temporary = join(this.directory, `${key}.${randomUUID()}.partial`);
      const decoder = new NativeAudioDecode({ executable: this.ffmpeg, source: request.sourcePath, output: temporary,
        rate: request.sampleRate, baseMs: baseFrame * 1000 / request.sampleRate, maximumBytes: reserve, paceForStreaming: request.paceForStreaming });
      measured('磁盘预算与启动解码');
      const active: Active = { key, path: temporary, cachedPath: path, metadata, decoder, count: 1,
        completion: Promise.resolve({ ok: true }), manifest: null, published: false, releasing: false,
        reserve, frames, baseFrame, durationMs: request.expectedDurationMs, sampleRate: request.sampleRate };
      this.active.set(key, active); this.leases.set(key, 1); writing.add(temporary);
      active.completion = this.validateDecode(active, request, initial, baseFrame, reserve);
      try {
        await this.prefill(active, request.positionMs, signal); signal.throwIfAborted();
        measured('解码预填充');
      } catch (error) { await this.releaseActive(active); throw error; }
      return this.activeLease(active);
    } finally { this.busy = false; }
  }

  private async prefill(active: Active, positionMs: number, signal: AbortSignal): Promise<void> {
    const first = Math.round(positionMs * active.sampleRate / 1000) - active.baseFrame;
    const through = Math.min(active.frames, first + active.sampleRate * 2);
    await active.decoder.readyThrough(through * 4, signal, (first + 1) * 4);
  }

  private async validateDecode(active: Active, request: z.output<typeof requestSchema>, initial: Awaited<ReturnType<typeof stat>>,
    baseFrame: number, reserve: number): Promise<DecodeResult> {
    const decoded = await active.decoder.finished; if (!decoded.ok) return decoded;
    try {
      const source = await stat(request.sourcePath), pcm = await stat(active.path);
      if (initial.size !== source.size || initial.mtimeMs !== source.mtimeMs || initial.ino !== source.ino) throw new Error('解码过程中音频文件变了，这次结果不能用');
      if (!pcm.size || pcm.size % 4) throw new Error('音频解码结果不完整，不能继续播放。请在歌曲属性里点“更换音频”重新导入；仍然失败时请导出诊断包发给售后');
      // A declared end beyond clean EOF is a normal end. Notify the native reader without
      // stopping the device or emitting invented samples while waiting for missing bytes.
      if (pcm.size < active.frames * 4) await writeFile(active.path + '.eof', '', { flag: 'wx' });
      // FFmpeg may exceed -fs by one packet. This prefix covers the requested range but
      // must never be published as a complete cache for another song using the same file.
      if (pcm.size >= reserve) return { ok: true };
      active.manifest = { version: 2, key: active.key, sourceSha256: request.sourceSha256, baseFrame,
        pcmSha256: await digest(active.path, new AbortController().signal), frames: pcm.size / 4, sampleRate: request.sampleRate, bytes: pcm.size, lastUsed: Date.now() };
      const handle = await open(active.path, 'r+'); try { await handle.sync(); } finally { await handle.close(); }
      return { ok: true };
    } catch (error) { return { ok: false, error: error instanceof Error ? error : new Error(String(error)) }; }
  }

  private async releaseActive(active: Active): Promise<void> {
    if (active.count <= 0) return;
    if (active.count > 1) { active.count--; this.leases.set(active.key, active.count); return; }
    active.releasing = true;
    // Keep ownership until the child really exits. A refused cancellation leaves
    // the active job registered and prevents another decoder from starting; it is
    // let go once the child has exited, and what it wrote is removed then. A file that cannot be removed then is
    // left like one a crash leaves: room-making removes it later (removeLeftover).
    try { await active.decoder.cancel(); }
    catch (error) { void active.decoder.finished.then(async () => { await removeLeftover(active.path, this.warn); this.forget(active); }); throw error; }
    // The child has exited and this was the last lease, so nobody else holds the entry: it is let
    // go even when publishing or removing its file fails, and that failure goes to the releaser.
    try {
      const result = await active.completion;
      if (result.ok && active.manifest) {
        await rename(active.path, active.cachedPath);
        await writeFileAtomically(active.metadata, JSON.stringify(active.manifest)); active.published = true;
      } else if (active.decoder.wasCancelled || result.ok) {
        try { await unlink(active.path); } catch (error) { if (!isMissing(error)) throw error; }
      }
    } finally { await removeLeftover(active.path + '.eof', this.warn); this.forget(active); }
  }

  /** Drops a released entry. A file a failed release left behind is never used again: the next
   * preparation of that source finds no cache entry and decodes it anew. */
  private forget(active: Active): void {
    active.count = 0; writing.delete(active.path);
    if (this.active.get(active.key) !== active) return;
    this.leases.delete(active.key); this.active.delete(active.key);
  }

  private activeLease(active: Active): NativeAudioLease {
    return { get path() { return active.published ? active.cachedPath : active.path; }, sampleRate: active.sampleRate,
      streaming: true, baseMs: active.baseFrame * 1000 / active.sampleRate, frames: active.frames, durationMs: active.durationMs,
      get availableMs() { return (active.baseFrame + (active.manifest?.frames ?? active.frames)) * 1000 / active.sampleRate; },
      completion: active.completion, release: this.onceRelease(() => this.releaseActive(active)) };
  }

  private cachedLease(key: string, path: string, manifest: Manifest): NativeAudioLease {
    this.leases.set(key, (this.leases.get(key) ?? 0) + 1);
    return { path, sampleRate: manifest.sampleRate, baseMs: manifest.baseFrame * 1000 / manifest.sampleRate, streaming: false,
      frames: manifest.frames, durationMs: (manifest.baseFrame + manifest.frames) * 1000 / manifest.sampleRate,
      availableMs: (manifest.baseFrame + manifest.frames) * 1000 / manifest.sampleRate,
      completion: Promise.resolve({ ok: true }), release: this.onceRelease(() => {
        const count = (this.leases.get(key) ?? 1) - 1; if (count) this.leases.set(key, count); else this.leases.delete(key); return Promise.resolve();
      }) };
  }

  /** Repeated calls share the release in progress. A failed one is not kept: calling again asks
   * again, which does nothing once the entry has been let go. */
  private onceRelease(release: () => Promise<void>): () => Promise<void> {
    let operation: Promise<void> | null = null;
    return () => {
      operation ??= release().catch((error: unknown) => { operation = null; throw error; });
      return operation;
    };
  }

  private async makeRoom(bytes: number): Promise<void> {
    if (bytes > this.budgetBytes) throw new Error('这段音频超过了音频缓存上限，请调大缓存上限；原素材没有改动');
    const entries: Manifest[] = []; let used = 0, kept: Error | null = null;
    for (const name of await readdir(this.directory)) {
      // A decode file no decoder writes any more (left by a crash, a kill, a failed decode or a failed release) is
      // never used again. One that cannot be removed stays and is counted, and a full cache then says so.
      if (name.endsWith('.eof') && decodeFile.test(name.slice(0, -4))) {
        if (!writing.has(join(this.directory, name.slice(0, -4)))) await removeLeftover(join(this.directory, name), this.warn);
        continue;
      }
      if (decodeFile.test(name) && !writing.has(join(this.directory, name))) {
        const failure = await removeLeftover(join(this.directory, name), this.warn);
        if (!failure) continue;
        kept ??= failure;
      }
      if (/^[a-f0-9]{64}-(44100|48000)-\d+(-pts1)?(\.pcm|\.[a-f0-9-]+\.partial)$/.test(name)) used += await sizeOf(join(this.directory, name));
      if (!/^[a-f0-9]{64}-(44100|48000)-\d+(-pts1)?\.json$/.test(name)) continue;
      if ((await stat(join(this.directory, name))).size > 16384) throw new Error('音频缓存元数据超过容量');
      const entry = manifestSchema.parse(JSON.parse(await readFile(join(this.directory, name), 'utf8')));
      if (`${entry.key}.json` !== name) throw new Error('音频缓存身份不一致'); entries.push(entry);
    }
    // Reserve the whole bounded decode, not only the bytes produced so far.
    // Otherwise two growing files could each pass the same disk/cache budget.
    for (const active of this.active.values()) used += Math.max(0, active.reserve - await sizeOf(active.path));
    let count = entries.length + this.active.size;
    for (const entry of entries.sort((a, b) => a.lastUsed - b.lastUsed)) {
      if (used + bytes <= this.budgetBytes && count < this.maxEntries) break;
      if (this.leases.has(entry.key)) continue;
      await unlink(join(this.directory, `${entry.key}.pcm`)); await unlink(join(this.directory, `${entry.key}.json`)); used -= entry.bytes; count--;
    }
    if (used + bytes > this.budgetBytes || count >= this.maxEntries) throw kept
      ? new Error('正在播放和准备的音频已经占满缓存，其中有用不上的临时音频文件删不掉，可能正被别的程序打开。请过一会儿再试；一直这样的话，重启电脑后再试。', { cause: kept })
      : new Error('正在播放和准备的音频已经占满缓存');
  }
}

async function digest(path: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted(); const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal, highWaterMark: 64 * 1024 })) {
    if (!Buffer.isBuffer(chunk)) throw new Error('音频读取返回了无效数据'); hash.update(chunk);
  }
  return hash.digest('hex');
}
function isMissing(error: unknown): boolean { return error instanceof Error && 'code' in error && error.code === 'ENOENT'; }

/** Removes a decode file nobody writes any more. Returns why it could not, or null once it is gone. A file that stays is
 * reported once through `warn`, with its path and the file error code, however often removing it is tried again. */
async function removeLeftover(path: string, warn: NativeAudioCacheWarn): Promise<Error | null> {
  try { await unlink(path); reported.delete(path); return null; }
  catch (error) {
    if (isMissing(error)) { reported.delete(path); return null; }
    if (!reported.has(path)) {
      reported.add(path);
      warn(`临时音频文件删不掉，留在缓存目录里：${path}`, { path, code: error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN' });
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** What a cache file holds now. A decoder's file can be missing: FFmpeg has not created it yet (or is stuck before it
 * does, after a refused cancel), or a release has just published or removed it. It then holds nothing, and its
 * decoder's whole reserve is counted. Any other error is thrown. */
async function sizeOf(path: string): Promise<number> {
  try { return (await stat(path)).size; } catch (error) { if (isMissing(error)) return 0; throw error; }
}
