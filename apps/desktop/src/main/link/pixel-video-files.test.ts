import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { resolveFfmpegExecutable } from './media-metadata-probe';
import { importPixelVideo } from './pixel-video-import';
import { cachedVideo, collectVideo, readPixelVideo, saveVideo } from './pixel-video-files';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
it('视频随工程和素材副本跨目录，首次打开按帧读取；收藏可以脱离原工程播放', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tblamp-')); folders.push(root);
  const cache = join(root, '本机'), other = join(root, '另一台电脑'), folder = join(root, '演出');
  await Promise.all([cache, other, folder].map(path => mkdir(path)));
  const rgb = Buffer.from([255,0,0, 0,0,255]);
  const video = { width: 1, height: 1, sha256: createHash('sha256').update(rgb).digest('hex'), frames: 2, name: '红蓝.mp4' };
  const project = join(folder, '演出.tblink');
  await writeFile(cachedVideo(cache, video), rgb);
  await saveVideo(cache, project, video);
  expect(await readPixelVideo(other, video, 1, project)).toEqual(rgb.subarray(3));
  await collectVideo(other, project, video);
  expect(await readFile(cachedVideo(other, video))).toEqual(rgb);
  await rm(folder, { recursive: true });
  expect(await readPixelVideo(other, video, 0)).toEqual(rgb.subarray(0, 3));
  await expect(readPixelVideo(other, video, 2)).rejects.toThrow('超出范围');
});

it.runIf(process.platform === 'win32')('缓存上级目录大小写不同也能保存，仍拒绝通过目录联接读取', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tblamp-')); folders.push(root);
  const local = join(root, 'LocalData'), cache = join(local, 'cache');
  await mkdir(cache, { recursive: true });
  const rgb = Buffer.from([3, 4, 5]);
  const video = { width: 1, height: 1, sha256: createHash('sha256').update(rgb).digest('hex'), frames: 1, name: '单帧.mp4' };
  await writeFile(cachedVideo(cache, video), rgb);
  const project = join(root, '演出.tblink');
  await saveVideo(join(root, 'LOCALDATA', 'cache'), project, video);
  expect(await readPixelVideo(join(root, 'other'), video, 0, project)).toEqual(rgb);
  const link = join(root, 'link'), copy = join(root, 'copy');
  await symlink(local, link, 'junction');
  await mkdir(copy);
  await expect(saveVideo(join(link, 'cache'), join(copy, '副本.tblink'), video)).rejects.toThrow('指向其他位置');
});

it('2:1 视频导入 4:1 灯箱保留原比例，按时间读取不同画面', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tblamp-')); folders.push(root);
  const path = join(root, '双色.mkv');
  await promisify(execFile)(resolveFfmpegExecutable(), ['-nostdin', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=red:size=160x80:rate=30:duration=0.1',
    '-f', 'lavfi', '-i', 'color=blue:size=160x80:rate=30:duration=0.1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'ffv1', path], { windowsHide: true });
  const video = await importPixelVideo(root, path, 32, 8);
  expect(video.width / video.height).toBe(2);
  expect(video.width).toBeGreaterThan(32);
  const first = await readPixelVideo(root, video, 0), last = await readPixelVideo(root, video, video.frames - 1);
  expect(first[0]).toBeGreaterThan(220);
  expect(last[2]).toBeGreaterThan(220);
});
