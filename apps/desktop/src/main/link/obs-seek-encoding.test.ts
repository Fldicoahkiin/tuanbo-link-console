import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { obsSeekEncoding } from './obs-seek-encoding';
import { LinkProjectService } from './link-project-service';
import { MediaPreviewService } from './media-preview-service';

describe('无损定位缓存编码选择', () => {
  it.each([
    ['overlay.mov', ['-c:v', 'qtrle', '-pix_fmt', 'argb']],
    ['prores.mov', ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le']],
    ['overlay.webm', ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0']],
    ['overlay.mkv', ['-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0']]
  ] as const)('半透明 %s 的缩略图、预览与定位缓存都保留半透明像素', async (name, codec) => {
    const ffmpeg = ffmpegPath;
    if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
    const root = await mkdtemp(join(tmpdir(), 'tblink-alpha-'));
    try {
      const media = join(root, 'assets', 'reference-media'); await mkdir(media, { recursive: true });
      const source = join(media, name);
      await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
        'color=red@0.5:s=64x48:r=25:d=0.4,format=yuva444p10le', ...codec, source]);
      const sha = createHash('sha256').update(await readFile(source)).digest('hex');
      const service = new MediaPreviewService(new LinkProjectService());
      const args = [join(root, 'show.tblink'), 'assets/reference-media/' + name, sha] as const;
      const thumbnail = await service.ensureThumbnail(...args);
      const strip = await service.ensureThumbnail(...args, { startMs: 0, intervalMs: 500 });
      const sheet = await readFile(strip);
      expect([sheet.readUInt32BE(16), sheet.readUInt32BE(20)]).toEqual([768, 54]);
      const preview = await service.ensureVideoPreview(...args);
      const seek = await service.ensureObsSeekVideo(...args);
      expect(thumbnail).toMatch(/\.png$/);
      expect(preview).toMatch(/\.webm$/);
      for (const file of [thumbnail, strip, preview, seek]) {
        const pixels = await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error',
          ...(file === preview ? ['-c:v', 'libvpx-vp9'] : []), '-i', file, '-vf', 'alphaextract,scale=1:1,format=gray',
          '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
        expect(pixels.stdout[0], file).toBeGreaterThanOrEqual(123);
        expect(pixels.stdout[0], file).toBeLessThanOrEqual(132);
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 15000);
  it('软件解码预算不再生成需要大量 CPU 的 HEVC，保留同样原始像素', () => {
    expect(obsSeekEncoding('yuv420p', 'software')).toEqual(['-c:v', 'utvideo', '-pix_fmt', '+', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
  });
  it('常见 4:2:0 使用可硬解的全帧内无损 HEVC，编码不依赖显卡', () => {
    expect(obsSeekEncoding('yuv420p')).toEqual(['-c:v', 'libx265', '-preset', 'ultrafast',
      '-x265-params', 'lossless=1:keyint=1:bframes=0:pools=2:frame-threads=1',
      '-pix_fmt', '+', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
  });
  it.each(['yuv422p', 'yuv444p', 'gbrp', 'gbrap'])('为 %s 选择无损帧内编码和片尾解码余量，不降像素格式', format => {
    expect(obsSeekEncoding(format)).toEqual(['-c:v', 'utvideo', '-pix_fmt', '+', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
  });
  it.each(['yuv420p10le', 'yuv444p16le', 'bgra', 'yuva444p10le'])('为 %s 保留原位深与透明度编码', format => {
    expect(obsSeekEncoding(format)).toEqual(['-c:v', 'ffv1', '-level', '3', '-g', '1', '-pix_fmt', '+', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
  });
  it.each(['argb', 'rgba', 'abgr'])('%s 透明素材重排为 bgra 后用 FFV1 编码', format => {
    for (const decode of ['hardware', 'software'] as const) {
      expect(obsSeekEncoding(format, decode)).toEqual(['-c:v', 'ffv1', '-level', '3', '-g', '1', '-pix_fmt', 'bgra', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
    }
  });
  it.each(['rgb24', 'bgr24', '0rgb', 'rgb0', '0bgr'])('%s 不透明素材重排为平面 gbrp 后用 Ut Video 编码', format => {
    for (const decode of ['hardware', 'software'] as const) {
      expect(obsSeekEncoding(format, decode)).toEqual(['-c:v', 'utvideo', '-pix_fmt', 'gbrp', '-vf', 'tpad=stop_mode=clone:stop=32', '-fps_mode', 'passthrough', '-threads', '2']);
    }
  });
  it.each([['argb', 'ffv1', 'bgra'], ['rgb24', 'utvideo', 'gbrp']])('真实 FFmpeg：QuickTime Animation 的 %s 素材生成定位缓存，原帧像素逐帧一致', async (format, codec, pixelFormat) => {
    // 2026-10-16 现场：扑克牌特效.mov（qtrle/argb）让 FFV1 拒绝编码，整条 OBS 画面链路未启动。
    if (!ffmpegPath) throw new Error('测试缺少 FFmpeg');
    const root = await mkdtemp(join(tmpdir(), 'tblink-argb-seek-'));
    try {
      const media = join(root, 'assets', 'reference-media'); await mkdir(media, { recursive: true });
      const source = join(media, 'overlay.mov');
      await promisify(execFile)(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x48:r=30:d=0.4',
        '-vf', `format=${format}${format === 'argb' ? ',colorchannelmixer=aa=0.5' : ''}`, '-c:v', 'qtrle', '-pix_fmt', format, source]);
      const sha256 = createHash('sha256').update(await readFile(source)).digest('hex');
      const service = new MediaPreviewService(new LinkProjectService());
      const frames = async (file: string): Promise<string[]> => (await promisify(execFile)(ffmpegPath!, ['-hide_banner', '-loglevel', 'error', '-i', file,
        '-map', '0:v:0', '-pix_fmt', 'argb', '-f', 'framemd5', '-'], { maxBuffer: 16 * 1024 * 1024 })).stdout.split('\n')
        .filter(line => line && !line.startsWith('#')).map(line => line.split(',').at(-1)!.trim());
      const original = await frames(source);
      expect(original).toHaveLength(12);
      for (const decode of ['hardware', 'software'] as const) {
        let generated = 0;
        const cache = await service.ensureObsSeekVideo(join(root, 'show.tblink'), 'assets/reference-media/overlay.mov', sha256, decode, () => { generated++; });
        expect(generated).toBe(1);
        await service.ensureObsSeekVideo(join(root, 'show.tblink'), 'assets/reference-media/overlay.mov', sha256, decode, () => { generated++; });
        expect(generated).toBe(1);
        const probe = (await promisify(execFile)(ffmpegPath, ['-hide_banner', '-i', cache]).catch((error: { stderr: string }) => error)).stderr;
        // FFmpeg may omit the optional FourCC between the codec name and the comma.
        const video = /Video: (\w+)(?: \([^\r\n)]*\))?, (\w+)\b/.exec(probe);
        expect(video?.slice(1)).toEqual([codec, pixelFormat]);
        // tpad appends clone frames after the original duration; the original frames must match exactly.
        expect((await frames(cache)).slice(0, original.length)).toEqual(original);
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
  it.each(['', 'unknown format', 'yuv420p\n'])('拒绝不完整的格式报告 %j', format => {
    expect(() => obsSeekEncoding(format)).toThrow('像素格式');
  });
});
