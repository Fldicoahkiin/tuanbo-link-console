import { constants } from 'node:fs';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { constants as osConstants, setPriority } from 'node:os';
import ffmpegPath from 'ffmpeg-static';
import { LinkProjectService } from './link-project-service';
import { inspectObsSeekPixelFormat, obsSeekEncoding, hasAlpha } from './obs-seek-encoding';
import { ffmpegDeadline } from './ffmpeg-deadline';

/** 'background' work (the next song's caches while a song plays) yields the CPU to OBS and audio. */
export type EncodePriority = 'normal' | 'background';
/** What a run produces and how long it may take before it counts as stuck. */
type FfmpegWork = { name: string; timeoutMs: number };

const mayHaveWebmAlpha = (source: string) => /\.(webm|mkv)$/i.test(source);

export class MediaPreviewService {
  private readonly pending = new Map<string, Promise<string>>();
  private thumbnailWorkers = 0;
  private readonly thumbnailQueue: (() => void)[] = [];
  private videoWorkers = 0;
  private readonly videoQueue: (() => void)[] = [];

  constructor(
    private readonly projects: LinkProjectService,
    private readonly executeFfmpeg: (executable: string, arguments_: string[], work: FfmpegWork, priority?: EncodePriority) => Promise<void> = runFfmpeg,
    private readonly resolveExecutable: () => string = resolveFfmpegExecutable,
    private readonly inspectPixelFormat: typeof inspectObsSeekPixelFormat = inspectObsSeekPixelFormat
  ) {}

  ensureThumbnail(projectPath: string, relativePath: string, sha256: string, strip?: { startMs: number; intervalMs: number }): Promise<string> {
    assertSha256(sha256);
    const name = strip ? [sha256, 'strip8', strip.startMs, strip.intervalMs].join('-') : sha256;
    const key = `thumbnail:${resolve(projectPath)}:${name}`;
    const current = this.pending.get(key);
    if (current) return current;
    if (this.thumbnailQueue.length >= 32) return Promise.reject(new Error('缩略图排队太多，请停止滚动后重新打开素材列表'));
    const operation = this.thumbnailSlot(async () => {
      const source = this.projects.resolveMediaAsset(projectPath, relativePath);
      const directory = join(dirname(resolve(projectPath)), 'cache', 'media-thumbnails');
      const destination = join(directory, `${name}.png`);
      if (await pathExists(destination)) return destination;
      if (!await this.projects.verifiedMedia.verify(source, sha256)) throw new Error('原素材校验失败，请重新导入');
      await mkdir(directory, { recursive: true });
      const temporary = join(directory, `.${sha256}.${crypto.randomUUID()}.tmp.png`);
      const input = mayHaveWebmAlpha(source) ? (await this.inspectPixelFormat(this.resolveExecutable(), source)).input : [];
      const range = strip ? ['-ss', String(strip.startMs / 1000), '-t', String(strip.intervalMs * 8 / 1000)] : [];
      const filter = strip
        ? 'fps=1000/' + strip.intervalMs + ':start_time=0:round=up,scale=96:54:force_original_aspect_ratio=increase,crop=96:54,setsar=1,format=rgba,tpad=stop_mode=clone:stop=8,tile=8x1'
        : 'scale=320:320:force_original_aspect_ratio=decrease,format=rgba';
      await generateTemporaryOutput(temporary, destination, () => this.executeFfmpeg(this.resolveExecutable(), [
        '-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-filter_threads', '1', ...input, ...range, '-i', source,
        '-map', '0:V:0', '-an', '-frames:v', '1', '-vf', filter, '-compression_level', '3', '-threads', '1', temporary
      ], { name: '生成素材缩略图', timeoutMs: strip ? 30_000 : 2 * 60_000 }, 'background'));
      return destination;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  private async thumbnailSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.thumbnailWorkers >= 2) await new Promise<void>(resolve => this.thumbnailQueue.push(resolve));
    else this.thumbnailWorkers++;
    try { return await task(); }
    finally { const next = this.thumbnailQueue.shift(); if (next) next(); else this.thumbnailWorkers--; }
  }

  private async videoSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.videoQueue.length >= 32) throw new Error('视频准备排队已满，这次没有开始。请等当前任务完成后再准备');
    if (this.videoWorkers >= 2) await new Promise<void>(resolve => this.videoQueue.push(resolve));
    else this.videoWorkers++;
    try { return await task(); }
    finally { const next = this.videoQueue.shift(); if (next) next(); else this.videoWorkers--; }
  }

  ensureVideoPreview(projectPath: string, relativePath: string, sha256: string): Promise<string> {
    assertSha256(sha256);
    const key = `video:${resolve(projectPath)}:${sha256}`;
    const current = this.pending.get(key);
    if (current) return current;
    const operation = this.createVideoPreview(projectPath, relativePath, sha256).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  /** onGenerate runs only when the cache is missing and FFmpeg is about to build it. */
  async ensureObsSeekVideo(projectPath: string, relativePath: string, sha256: string, decode: 'hardware' | 'software' = 'hardware', onGenerate?: () => void, priority: EncodePriority = 'normal'): Promise<string> {
    assertSha256(sha256);
    // Several assets may share one content-addressed output, but each source
    // path must be verified before joining that work. Otherwise preloading only
    // warms the first path and can also accept a different, corrupted source.
    const source = this.projects.resolveMediaAsset(projectPath, relativePath);
    if (!await this.projects.verifiedMedia.verify(source, sha256)) throw new Error('原素材校验失败，请重新导入');
    const key = `obs-seek:${decode}:${resolve(projectPath)}:${sha256}`;
    const current = this.pending.get(key);
    if (current) return current;
    const operation = this.createObsSeekVideo(projectPath, relativePath, sha256, decode, onGenerate, priority).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  private async createObsSeekVideo(projectPath: string, relativePath: string, sha256: string, decode: 'hardware' | 'software', onGenerate: (() => void) | undefined, priority: EncodePriority): Promise<string> {
    const source = this.projects.resolveMediaAsset(projectPath, relativePath);
    const directory = join(dirname(resolve(projectPath)), 'cache', 'obs-seek-jpeg2000');
    const destination = join(directory, `${sha256}.${mayHaveWebmAlpha(source) ? 'vpx.' : ''}${decode === 'hardware' ? 'seek-intra' : 'seek-ready'}.mkv`);
    const checksumPath = `${destination}.sha256`;
    if (await pathExists(destination) && await pathExists(checksumPath)) {
      const digest = (await readFile(checksumPath, 'utf8')).trim();
      assertSha256(digest);
      if (!await this.projects.verifiedMedia.verify(destination, digest)) throw new Error(`OBS 画面缓存已损坏，请删除这个缓存后重新准备：${destination}`);
      return destination;
    }
    onGenerate?.();
    await mkdir(directory, { recursive: true });
    const temporaryPath = join(directory, `.${sha256}.${crypto.randomUUID()}.tmp.mkv`);
    await this.videoSlot(() => generateTemporaryOutput(temporaryPath, destination, async () => {
      const pixels = await this.inspectPixelFormat(this.resolveExecutable(), source);
      const encoding = obsSeekEncoding(pixels.format, decode);
      await this.executeFfmpeg(this.resolveExecutable(), [
        '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-filter_threads', '1', ...pixels.input, '-i', source,
        '-map', '0:V:0', '-map', '0:a:0?', ...encoding,
        '-c:a', 'copy', '-avoid_negative_ts', 'disabled', temporaryPath
      ], { name: '准备 OBS 画面', timeoutMs: 120 * 60_000 }, priority);
      if (!await this.projects.verifiedMedia.verify(source, sha256)) throw new Error('准备 OBS 画面时原素材发生了变化');
    }));
    // Publish the checksum through the same identity-checked cache used during
    // admission. Otherwise the first use rehashes the file just generated by
    // next-program preloading, moving large disk reads back onto the boundary.
    await writeFile(checksumPath, await this.projects.verifiedMedia.digest(destination), 'utf8');
    return destination;
  }

  ensureAudioPreview(projectPath: string, relativePath: string, sha256: string): Promise<string> {
    assertSha256(sha256);
    const key = `audio:${resolve(projectPath)}:${sha256}`;
    const current = this.pending.get(key);
    if (current) return current;
    const operation = this.createAudioPreview(projectPath, relativePath, sha256).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  private async createVideoPreview(projectPath: string, relativePath: string, sha256: string): Promise<string> {
    const source = this.projects.resolveMediaAsset(projectPath, relativePath);
    const projectDirectory = dirname(resolve(projectPath));
    const proxyDirectory = join(projectDirectory, 'cache', 'media-proxies');
    const opaquePath = join(proxyDirectory, `${sha256}.editor.mp4`);
    const alphaPath = join(proxyDirectory, `${sha256}.editor.webm`);
    if (await pathExists(opaquePath)) return opaquePath;
    if (await pathExists(alphaPath)) return alphaPath;
    await mkdir(proxyDirectory, { recursive: true });
    return this.videoSlot(async () => {
      const executable = this.resolveExecutable();
      const pixels = await this.inspectPixelFormat(executable, source);
      const alpha = hasAlpha(pixels.format);
      const destination = alpha ? alphaPath : opaquePath;
      const temporary = join(proxyDirectory, `.${sha256}.${crypto.randomUUID()}.tmp.${alpha ? 'webm' : 'mp4'}`);
      // The editor's fallback preview is independent of the original and of the OBS seek file.
      const encoding = alpha ? [
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-deadline', 'realtime', '-cpu-used', '5',
        '-row-mt', '1', '-crf', '18', '-b:v', '0', '-g', '15', '-c:a', 'libopus', '-b:a', '160k'
      ] : [
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'
      ];
      await generateTemporaryOutput(temporary, destination, () => this.executeFfmpeg(executable, [
        '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-filter_threads', '1', ...pixels.input, '-i', source,
        '-map', '0:V:0', '-map', '0:a:0?', ...encoding, '-threads', '2', temporary
      ], { name: '生成编辑预览', timeoutMs: 60 * 60_000 }, 'background'));
      return destination;
    });
  }

  private async createAudioPreview(projectPath: string, relativePath: string, sha256: string): Promise<string> {
    const source = this.projects.resolveMediaAsset(projectPath, relativePath);
    const previewDirectory = join(dirname(resolve(projectPath)), 'cache', 'media-audio');
    const destination = join(previewDirectory, `${sha256}.wav`);
    if (await pathExists(destination)) return destination;
    await mkdir(previewDirectory, { recursive: true });
    const temporaryPath = join(previewDirectory, `.${sha256}.${crypto.randomUUID()}.tmp.wav`);
    try {
      await generateTemporaryOutput(temporaryPath, destination, async () => {
        await this.executeFfmpeg(this.resolveExecutable(), [
          '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
          '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le',
          temporaryPath
        ], { name: '生成音频预览', timeoutMs: 15 * 60_000 });
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('matches no streams')) {
        throw new Error('素材不包含音频轨道', { cause: error });
      }
      throw error;
    }
    return destination;
  }
}

async function generateTemporaryOutput(temporaryPath: string, destination: string, generate: () => Promise<void>): Promise<void> {
  try {
    await generate();
    await rename(temporaryPath, destination);
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch (cleanupError) {
      if (!isErrorWithCode(cleanupError, 'ENOENT')) {
        throw new Error(`生成编辑预览失败，临时文件也没清理掉：${toMessage(error)}；清理失败：${toMessage(cleanupError)}`, {
          cause: new AggregateError([error, cleanupError])
        });
      }
    }
    throw error;
  }
}

function resolveFfmpegExecutable(): string {
  if (!ffmpegPath) throw new Error('缺少 FFmpeg 组件，请重新安装联动台');
  return ffmpegPath.includes('app.asar') ? ffmpegPath.replace('app.asar', 'app.asar.unpacked') : ffmpegPath;
}

function runFfmpeg(executable: string, arguments_: string[], work: FfmpegWork, priority: EncodePriority = 'normal'): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const process = spawn(executable, arguments_, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    ffmpegDeadline(process, work.name, work.timeoutMs, reject);
    if (priority === 'background' && process.pid !== undefined) {
      try { setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL); }
      catch (error) { process.kill(); reject(new Error(`无法降低后台转码的优先级，这次没有生成缓存：${error instanceof Error ? error.message : String(error)}`, { cause: error })); return; }
    }
    let errorOutput = '';
    process.stderr.setEncoding('utf8');
    process.stderr.on('data', (chunk: string) => { errorOutput = `${errorOutput}${chunk}`.slice(-8_000); });
    process.on('error', (error) => reject(new Error(`FFmpeg 启动失败：${error.message}`, { cause: error })));
    process.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`FFmpeg 生成编辑预览失败（退出码 ${String(code)}）：${errorOutput.trim() || '没有错误输出'}`));
    });
  });
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

function assertSha256(value: string): void {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('媒体 SHA-256 格式无效');
}

function isErrorWithCode(error: unknown, code: string): error is Error & { code: string } {
  return error instanceof Error && 'code' in error && error.code === code;
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
