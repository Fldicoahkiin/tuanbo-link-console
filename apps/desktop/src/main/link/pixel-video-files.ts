import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, rename, mkdir, open, realpath, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { PixelVideo } from '@tb/schema';
import { pixelVideoRelativePath } from '@tb/core/link';

export const videoBytes = (v: PixelVideo): number => v.width * v.height * 3 * v.frames;
export const cachedVideo = (cache: string, video: PixelVideo): string => join(cache, video.sha256 + '.rgb');
function missing(error: unknown): boolean { return error instanceof Error && 'code' in error && error.code === 'ENOENT'; }
async function present(path: string, video: PixelVideo): Promise<boolean> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size !== videoBytes(video)) throw new Error('灯箱视频文件长度不符：' + video.name);
    return true;
  } catch (error) { if (missing(error)) return false; throw error; }
}

async function projectVideoPath(document: string, video: PixelVideo, create: boolean): Promise<string> {
  const root = await realpath(dirname(resolve(document)));
  const path = join(root, pixelVideoRelativePath(video));
  for (const dir of [dirname(dirname(path)), dirname(path)]) {
    if (create) {
      try { await mkdir(dir); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error; }
    }
    if (await realpath(dir) !== dir) throw new Error('灯箱视频文件夹指向其他位置');
  }
  return path;
}

// Publish only a fully written file, including when two documents share the same media.
export async function publishVideo(temp: string, path: string): Promise<void> {
  // Both names live on the same volume. Concurrent writers for this digest have identical bytes.
  await rename(temp, path);
}
// Windows 可用不同大小写或 8.3 短名访问同一缓存目录。只规范目录的写法，
// 路径中仍不允许符号链接和目录联接，文件本身由 transfer 单独核对。
async function cacheSource(cache: string, video: PixelVideo): Promise<string> {
  const folder = resolve(cache);
  const actual = await realpath(folder);
  if (actual !== folder) {
    for (let dir = folder; dir !== dirname(dir); dir = dirname(dir)) {
      if ((await lstat(dir)).isSymbolicLink()) throw new Error('灯箱视频文件夹指向其他位置');
    }
  }
  return cachedVideo(actual, video);
}
async function transfer(source: string, dest: string, video: PixelVideo, progress?: () => void): Promise<void> {
  if (await present(dest, video)) return;
  if (await realpath(source) !== resolve(source)) throw new Error('灯箱视频文件指向其他位置');
  const temp = join(dirname(dest), randomUUID() + '.tmp');
  const hash = createHash('sha256');
  try {
    await pipeline(createReadStream(source), new Transform({ transform(chunk: Buffer, _, callback) {
      hash.update(chunk); progress?.(); callback(null, chunk);
    } }), createWriteStream(temp, { flags: 'wx' }));
    if (hash.digest('hex') !== video.sha256 || !(await present(temp, video))) throw new Error('灯箱视频内容与素材不符：' + video.name);
    await publishVideo(temp, dest);
  } finally { await unlink(temp).catch(error => { if (!missing(error)) throw error; }); }
}
export async function collectVideo(cache: string, document: string, video: PixelVideo): Promise<void> {
  await mkdir(cache, { recursive: true });
  if (await present(cachedVideo(cache, video), video)) return;
  await transfer(await projectVideoPath(document, video, false), cachedVideo(cache, video), video);
}
export async function saveVideo(cache: string, document: string, video: PixelVideo, origin?: string, progress?: () => void): Promise<void> {
  const dest = await projectVideoPath(document, video, true);
  if (await present(dest, video)) return;
  if (origin && !(await present(cachedVideo(cache, video), video))) {
    await transfer(await projectVideoPath(origin, video, false), dest, video, progress);
  } else await transfer(await cacheSource(cache, video), dest, video, progress);
}
export async function readPixelVideo(cache: string, video: PixelVideo, frame: number, document?: string | null): Promise<Buffer> {
  if (!Number.isInteger(frame) || frame < 0 || frame >= video.frames) throw new Error('灯箱视频帧超出范围');
  const file = await open(cachedVideo(cache, video), 'r').catch(async error => {
    if (!missing(error)) throw error;
    try {
      if (document) {
        const path = await projectVideoPath(document, video, false);
        if (await realpath(path) === path && await present(path, video)) return await open(path, 'r');
      }
    } catch (sourceError) { if (!missing(sourceError)) throw sourceError; }
    throw new Error('找不到灯箱视频 ' + basename(video.name) + '，请恢复工程旁 assets 文件夹里的配套文件');
  });
  try {
    const data = Buffer.allocUnsafe(video.width * video.height * 3);
    let at = 0;
    while (at < data.length) {
      const { bytesRead } = await file.read(data, at, data.length - at, frame * data.length + at);
      if (!bytesRead) throw new Error('灯箱视频不完整：' + video.name);
      at += bytesRead;
    }
    return data;
  } finally { await file.close(); }
}
