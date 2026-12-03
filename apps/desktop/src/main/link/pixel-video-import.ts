import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, statfs } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pixelVideoSchema, type PixelVideo } from '@tb/schema';
import { MEDIA_EXTENSIONS } from '@tb/core/link';
import { MediaMetadataProbe, resolveFfmpegExecutable } from './media-metadata-probe';
import { watchOutputGrowth } from './ffmpeg-deadline';
import { cachedVideo, publishVideo } from './pixel-video-files';

/** The source is decoded once. Playback reads only a single matrix frame at the song position. */
export async function importPixelVideo(cache: string, path: string, matrixWidth: number, matrixHeight: number, signal?: AbortSignal): Promise<PixelVideo> {
  const extension = extname(path).toLowerCase();
  if (extension !== '.gif' && !MEDIA_EXTENSIONS.video.has(extension)) throw new Error('请选择 MP4、MOV、WebM、MKV、M4V、AVI 视频或 GIF 动图');
  const { durationMs, width: sourceWidth, height: sourceHeight } = await new MediaMetadataProbe().inspect(path, 'video', true);
  if (!sourceWidth || !sourceHeight) throw new Error('无法读取视频画面的宽高');
  const maxSide = Math.min(512, Math.max(96, 2 * Math.max(matrixWidth, matrixHeight)));
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale)), height = Math.max(1, Math.round(sourceHeight * scale));
  if (!durationMs || durationMs > 86400000) throw new Error('灯箱视频时长必须在一天以内');
  await mkdir(cache, { recursive: true });
  const disk = await statfs(cache);
  const stride = width * height * 3;
  if (Math.ceil(durationMs * 30 / 1000) * stride > disk.bavail * disk.bsize) throw new Error('磁盘空间不足，请缩小灯箱尺寸或腾出空间');
  const temp = join(cache, randomUUID() + '.tmp');
  signal?.throwIfAborted();
  const child = spawn(resolveFfmpegExecutable(), ['-nostdin', '-loglevel', 'error', '-threads', '2', '-i', path,
    '-map', '0:v:0', '-an', '-vf', `fps=30,scale=${width}:${height}:flags=area`, '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let detail = '', bytes = 0;
  child.stderr.on('data', (chunk: Buffer) => { detail = (detail + chunk.toString()).slice(-1024); });
  const exit = new Promise<void>((ok, fail) => {
    child.once('error', fail); child.once('close', code => code === 0 ? ok() : fail(new Error('视频转换失败：' + detail)));
  });
  const hash = createHash('sha256');
  const stream = pipeline(child.stdout, new Transform({ transform(chunk: Buffer, _, callback) {
    bytes += chunk.length; hash.update(chunk); callback(null, chunk);
  } }), createWriteStream(temp, { flags: 'wx' }));
  let stalled: Error | undefined;
  const stopWatching = watchOutputGrowth(temp, { intervalMs: 5000, stallMs: 60000 }, error => { stalled = error; child.kill(); });
  try {
    await Promise.all([exit, stream]);
    const video = pixelVideoSchema.parse({ name: basename(path), width, height, frames: bytes / stride, sha256: hash.digest('hex') });
    await publishVideo(temp, cachedVideo(cache, video));
    return video;
  } catch (error) {
    if (signal?.aborted) throw new Error('已取消导入视频');
    throw stalled ?? error;
  } finally {
    stopWatching();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.allSettled([stream, exit]);
    await rm(temp, { force: true });
  }
}
