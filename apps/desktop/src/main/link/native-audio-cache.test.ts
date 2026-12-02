import { expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { NativeAudioCache } from './native-audio-cache';

async function source(directory: string, level: number, seconds = 2): Promise<{ sourcePath: string; sourceSha256: string; expectedDurationMs: number; sampleRate: 48000 }> {
  const wav = Buffer.alloc(44 + 48000 * 4 * seconds);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(48000 * 4, 28);
  wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(i < 44 + 48000 * 4 ? level : -level, i);
  const sourcePath = join(directory, `source-${level}.wav`); await writeFile(sourcePath, wav);
  return { sourcePath, sourceSha256: createHash('sha256').update(wav).digest('hex'), expectedDurationMs: seconds * 1000, sampleRate: 48000 };
}

it('实际 FFmpeg 分块解码保留整个原音源，不重复裁剪；复用缓存校验指纹', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-'));
  const input = await source(directory, 512);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const lease = await cache.prepare(input, new AbortController().signal);
  expect(lease.frames).toBe(96000); expect(lease.durationMs).toBe(2000);
  expect(lease.availableMs).toBe(2000);
  expect(await lease.completion).toEqual({ ok: true });
  const pcm = await readFile(lease.path);
  expect(pcm.readInt16LE(0)).toBe(512); expect(pcm.readInt16LE(1500 * 192)).toBe(-512);
  const initial = await stat(lease.path); await lease.release();
  const restored = await cache.prepare(input, new AbortController().signal);
  expect((await stat(restored.path)).mtimeMs).toBe(initial.mtimeMs); expect(restored.availableMs).toBe(2000); await restored.release();
  await writeFile(restored.path, Buffer.alloc(4));
  await expect(cache.prepare(input, new AbortController().signal)).rejects.toThrow('缓存校验失败');
  expect(createHash('sha256').update(await readFile(input.sourcePath)).digest('hex')).toBe(input.sourceSha256);
}, 20_000);

it.runIf(process.env.TBLINK_NATIVE_ENGINE_TEST === '1')('45 秒节目第一次播放完整校验不被素材时长限速', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-cold-program-'));
  const input = await source(directory, 96, 45);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const start = performance.now();
  const lease = await cache.prepare(input, new AbortController().signal);
  try {
    expect(await lease.completion).toEqual({ ok: true });
    const elapsed = performance.now() - start;
    console.info(`45 秒 WAV 冷启动完整解码与校验 ${elapsed.toFixed(1)} ms`);
    expect(elapsed).toBeLessThan(4000);
    expect(lease.availableMs).toBe(45000);
  } finally { await lease.release(); }
}, 10000);

it('未完成的后台解码显式取消并退出，不发布残缺缓存；下一首可继续准备', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-cancel-'));
  const input = await source(directory, 96, 30);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const lease = await cache.prepare({ ...input, paceForStreaming: true }, new AbortController().signal);
  expect((await stat(lease.path)).size).toBeLessThan(lease.frames * 4);
  await lease.release();
  expect((await lease.completion).ok).toBe(false);
  await expect(stat(lease.path)).rejects.toMatchObject({ code: 'ENOENT' });
  const next = await cache.prepare({ ...input, positionMs: 29000 }, new AbortController().signal);
  expect(await next.completion).toEqual({ ok: true }); await next.release();
  expect((await stat(input.sourcePath)).size).toBe(44 + 30 * 192000);
});

it('旧解码缓存不参与播放，仍纳入容量回收；新缓存按源时间戳重新生成', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-upgrade-'));
  const input = await source(directory, 512), cachePath = join(directory, 'cache');
  await mkdir(cachePath);
  const key = `${input.sourceSha256}-48000-0`, oldPcm = Buffer.alloc(384000);
  await writeFile(join(cachePath, `${key}.pcm`), oldPcm);
  await writeFile(join(cachePath, `${key}.json`), JSON.stringify({ version: 2, key, sourceSha256: input.sourceSha256,
    pcmSha256: createHash('sha256').update(oldPcm).digest('hex'), baseFrame: 0, frames: 96000, sampleRate: 48000, bytes: oldPcm.length, lastUsed: 0 }));
  const cache = new NativeAudioCache(cachePath, ffmpeg, 1024 * 1024, 1);
  const lease = await cache.prepare(input, new AbortController().signal);
  expect(lease.streaming).toBe(true); expect(await lease.completion).toEqual({ ok: true });
  expect((await readFile(lease.path)).readInt16LE(0)).toBe(512);
  await lease.release();
  await expect(stat(join(cachePath, `${key}.pcm`))).rejects.toMatchObject({ code: 'ENOENT' });
  const restored = await cache.prepare(input, new AbortController().signal);
  expect(restored.streaming).toBe(false); await restored.release();
});

it.each([3, 2000])('工程多记 %i ms 时，完整音频正常播到末尾，缓存只保存实际采样', async difference => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-duration-'));
  const input = await source(directory, 144, 1);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const request = { ...input, expectedDurationMs: 1000 + difference };
  const lease = await cache.prepare(request, new AbortController().signal);
  expect(await lease.completion).toEqual({ ok: true });
  expect(lease.availableMs).toBe(1000);
  expect((await stat(lease.path)).size).toBe(48000 * 4);
  await lease.release();
  const cached = await cache.prepare(request, new AbortController().signal);
  expect(cached.availableMs).toBe(1000);
  await cached.release();
});
it.runIf(process.env.TBLINK_NATIVE_ENGINE_TEST === '1')('MP3 实际 128.388 秒、工程 128.391 秒，完整解码正常，复用缓存仍按真实采样数收尾', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'tblink-mp3-eof-'));
  try {
    const sourcePath = join(directory, 'song.mp3');
    // The MP3 starts 1,105 frames into its container timeline. This source plus its lead-in is 6,162,624 frames.
    await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-af', 'atrim=end_sample=6161519', '-ac', '2', '-c:a', 'libmp3lame', sourcePath]);
    const input = { sourcePath, sourceSha256: createHash('sha256').update(await readFile(sourcePath)).digest('hex'),
      expectedDurationMs: 128391, sampleRate: 48000 as const };
    const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
    for (const streaming of [true, false]) {
      const lease = await cache.prepare(input, new AbortController().signal);
      try {
        expect(lease.streaming).toBe(streaming);
        expect(await lease.completion).toEqual({ ok: true });
        expect(lease.availableMs).toBe(128388);
        expect((await stat(lease.path)).size).toBe(6162624 * 4);
      } finally { await lease.release(); }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 40_000);

it('短音频或靠近结尾的定位只需要实际存在的采样', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-rounded-'));
  const original = await source(directory, 144, 1);
  const input = { ...original, expectedDurationMs: 1001 };
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const lease = await cache.prepare(input, new AbortController().signal);
  expect(await lease.completion).toEqual({ ok: true });
  expect(lease.availableMs).toBe(1000);
  const same = await cache.prepare({ ...input, positionMs: 999 }, new AbortController().signal);
  expect(await same.completion).toEqual({ ok: true });
  await same.release(); await lease.release();
});

it.each([44100, 48000] as const)('AAC 非零起始时间保留在 PCM，转为 %i Hz 后完整解码和中途定位使用同一时间零点', async sampleRate => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-aac-'));
  const wav = await source(directory, 700, 3);
  const sourcePath = join(directory, 'offset.m4a');
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-n', '-i', wav.sourcePath, '-af', 'asetpts=PTS+0.05/TB', '-c:a', 'aac', sourcePath], { windowsHide: true });
  const input = { sourcePath, sourceSha256: createHash('sha256').update(await readFile(sourcePath)).digest('hex'), expectedDurationMs: 3050, sampleRate };
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const full = await cache.prepare(input, new AbortController().signal);
  expect(await full.completion).toEqual({ ok: true });
  const pcm = await readFile(full.path);
  const bytesPerMs = sampleRate * 4 / 1000;
  expect(pcm.length / bytesPerMs).toBeGreaterThanOrEqual(3049);
  expect(pcm.subarray(0, 20 * bytesPerMs).every(byte => byte === 0)).toBe(true);
  await full.release();
  const seek = await cache.prepare({ ...input, positionMs: 2000 }, new AbortController().signal);
  expect(await seek.completion).toEqual({ ok: true });
  const tail = await readFile(seek.path);
  expect(tail.length).toBe(pcm.length - 2000 * bytesPerMs);
  // Decoder preroll may differ immediately after a compressed seek; the
  // remainder must align sample-for-sample, with no extra leading offset.
  expect(tail.subarray(100 * bytesPerMs)).toEqual(pcm.subarray(2100 * bytesPerMs));
  await seek.release();
}, 20_000);

it('缓存容量不足不能淘汰播放租约；释放后只回收解码结果，源文件和预取消任务不变', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-budget-'));
  const a = await source(directory, 100), b = await source(directory, 200);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg, 1024 * 1024, 1);
  const first = await cache.prepare(a, new AbortController().signal);
  await expect(cache.prepare(b, new AbortController().signal)).rejects.toThrow('已经占满缓存');
  expect(await first.completion).toEqual({ ok: true });
  expect((await stat(first.path)).size).toBe(384000); await first.release(); await first.release();
  const second = await cache.prepare(b, new AbortController().signal); await second.release();
  await expect(stat(first.path)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await stat(a.sourcePath)).size).toBe(384044);
  await expect(cache.prepare(a, AbortSignal.abort())).rejects.toBeDefined();
  await expect(cache.prepare({ ...a, sourceSha256: '0'.repeat(64) }, new AbortController().signal)).rejects.toThrow('原文件和工程记录的不一致');
});

it('当前音源和下一音源独立预填充；取消下一首不会终止当前音源，同源租约不重复解码', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-next-'));
  const a = await source(directory, 310, 30), b = await source(directory, 410, 30), c = await source(directory, 510, 30);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const current = await cache.prepare(a, new AbortController().signal);
  const next = await cache.prepare({ ...b, paceForStreaming: true }, new AbortController().signal);
  const shared = await cache.prepare(a, new AbortController().signal);
  expect(shared.path).toBe(current.path);
  try {
    await expect(cache.prepare(c, new AbortController().signal)).rejects.toThrow('都在解码');
    await next.release();
    expect((await next.completion).ok).toBe(false);
    const replacement = await cache.prepare(c, new AbortController().signal);
    await replacement.release();
    await shared.release();
    expect(await current.completion).toEqual({ ok: true });
    expect((await stat(current.path)).size).toBe(30 * 192000);
  } finally { await shared.release(); await next.release(); await current.release(); }
}, 20_000);

it('下一音源预热按完整解码预算预留空间，不用增长文件的当前大小绕过容量', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-next-budget-'));
  const a = await source(directory, 610, 30), b = await source(directory, 710, 30);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg, 9 * 1024 * 1024);
  const current = await cache.prepare({ ...a, paceForStreaming: true }, new AbortController().signal);
  try {
    expect((await stat(current.path)).size).toBeLessThan(30 * 192000);
    await expect(cache.prepare(b, new AbortController().signal)).rejects.toThrow('已经占满缓存');
  } finally { await current.release(); }
});

it('非零冷定位按源帧定位，PCM 从基址开始但输出位置不归零', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-seek-'));
  const input = await source(directory, 768);
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg);
  const lease = await cache.prepare({ ...input, positionMs: 1250 }, new AbortController().signal);
  try {
    expect(await lease.completion).toEqual({ ok: true });
    expect(lease).toMatchObject({ baseMs: 1000, durationMs: 2000, frames: 48000 });
    const pcm = await readFile(lease.path);
    expect(pcm.length).toBe(192000); expect(pcm.readInt16LE(0)).toBe(-768);
    expect(pcm.readInt16LE(250 * 192)).toBe(-768);
  } finally { await lease.release(); }
});

it('音频原文件缺失时报告为音频读取失败，界面据此提示修复或更换音频', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-missing-'));
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg ?? 'ffmpeg');
  await expect(cache.prepare({ sourcePath: join(directory, 'missing.wav'), sourceSha256: 'a'.repeat(64), expectedDurationMs: 2000, sampleRate: 48000 },
    new AbortController().signal)).rejects.toThrow(/^音频解码或读取失败：.*missing\.wav/);
});

// 0.5.9 遗留 2：下一首提前准备时，缓存测到的步骤交给那份准备自己，不进正在准备的这首。
it('准备时给了自己的计时：这次的步骤只交给它，不进缓存自带的那一份；没给的照旧进缓存自带的', async () => {
  if (!ffmpeg) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'native-pcm-measure-'));
  const own: string[] = [], ahead: string[] = [];
  const cache = new NativeAudioCache(join(directory, 'cache'), ffmpeg, undefined, undefined, phase => { own.push(phase); });
  const lease = await cache.prepare(await source(directory, 256), new AbortController().signal, phase => { ahead.push(phase); });
  expect(ahead).toEqual(expect.arrayContaining(['音源校验', '磁盘预算与启动解码'])); expect(own).toEqual([]);
  await lease.completion; await lease.release();
  const current = await cache.prepare(await source(directory, 128), new AbortController().signal);
  expect(own).toEqual(expect.arrayContaining(['音源校验', '磁盘预算与启动解码']));
  await current.completion; await current.release();
}, 20_000);
