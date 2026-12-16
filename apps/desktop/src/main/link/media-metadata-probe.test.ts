import { describe, expect, it, vi } from 'vitest';
import { MediaMetadataProbe, parseDurationMs, parseVideoDimensions, parseVideoDisplaySize } from './media-metadata-probe';

const VIDEO_OUTPUT = `
  Duration: 00:01:02.345, start: 0.000000, bitrate: 8000 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 30 fps
`;

describe('MediaMetadataProbe', () => {
  it('从 FFmpeg 输出读取精确时长与画面尺寸', async () => {
    const execute = vi.fn(() => Promise.resolve(VIDEO_OUTPUT));
    const probe = new MediaMetadataProbe(execute, () => 'ffmpeg.exe');

    await expect(probe.inspect('C:\\media\\clip.mkv', 'video')).resolves.toEqual({
      durationMs: 62_345,
      width: 1_920,
      height: 1_080
    });
    expect(execute).toHaveBeenCalledWith('ffmpeg.exe', expect.arrayContaining(['-i', 'C:\\media\\clip.mkv', '-frames:v', '1', '-frames:a', '1']));
  });

  it('缺少媒体类型所需字段时明确拒绝', async () => {
    const audioProbe = new MediaMetadataProbe(() => Promise.resolve('Duration: N/A\nStream #0:0: Audio: pcm_s16le'), () => 'ffmpeg');
    const imageProbe = new MediaMetadataProbe(() => Promise.resolve('Duration: N/A\nStream #0:0: Video: png'), () => 'ffmpeg');
    await expect(audioProbe.inspect('broken.wav', 'audio')).rejects.toThrow('媒体时长');
    await expect(imageProbe.inspect('broken.png', 'image')).rejects.toThrow('画面尺寸');
  });

  it('灯箱取解码后的方向，并把非方形像素换成显示比例', () => {
    const rotated = VIDEO_OUTPUT + 'Output #0, null, to pipe:\n  Stream #0:0: Video: wrapped_avframe, yuv420p, 1080x1920 [SAR 1:1 DAR 9:16], 30 fps';
    expect(parseVideoDisplaySize(rotated)).toEqual({ width: 1080, height: 1920 });
    expect(parseVideoDisplaySize('Output #0\n  Stream #0:0: Video: wrapped_avframe, 1x8, 30 fps')).toEqual({ width: 1, height: 8 });
    expect(parseVideoDisplaySize('Output #0\n  Stream #0:0: Video: wrapped_avframe, 720x576 [SAR 16:15 DAR 4:3]')).toEqual({ width: 768, height: 576 });
  });

  it('封面不参与画面选取，输入中只有音轨时不把封面当视频', async () => {
    const covered = 'Duration: 00:00:03.000\nStream #0:0: Video: mjpeg, 640x640 (attached pic)\nStream #0:1: Audio: aac\n';
    const probe = new MediaMetadataProbe(() => Promise.resolve(covered), () => 'ffmpeg');
    expect(await probe.inspect('music.mp4', 'video')).toEqual({ durationMs: 3000 });
    expect(parseVideoDimensions(covered + VIDEO_OUTPUT)).toEqual({ width: 1920, height: 1080 });
    expect(parseVideoDimensions('Stream #0:0: Video: png, rgba, 1x8')).toEqual({ width: 1, height: 8 });
  });

  it('录屏缺少头部时长时只扫描时间戳，不解码整段', async () => {
    const run = vi.fn().mockResolvedValueOnce('Input #0, matroska,webm\nDuration: N/A\nStream #0:0: Video: vp9, 3840x2160')
      .mockResolvedValueOnce('out_time_us=25000\nprogress=continue\nout_time_us=3245000\nprogress=end\n');
    const probe = new MediaMetadataProbe(run, () => 'ffmpeg');
    expect(await probe.inspect('record.webm', 'video')).toEqual({ durationMs: 3245, width: 3840, height: 2160 });
    expect(run).toHaveBeenLastCalledWith('ffmpeg', expect.arrayContaining(['-c', 'copy', '-progress', 'pipe:2']));
  });

  it('动图保留图片的伸缩规则，不用动画周期截断片段', async () => {
    const probe = new MediaMetadataProbe(() => Promise.resolve(VIDEO_OUTPUT), () => 'ffmpeg');
    expect(await probe.inspect('a.gif', 'image')).toEqual({ width: 1920, height: 1080 });
  });

  it('解析器忽略十六进制编解码标签并支持长时素材', () => {
    expect(parseDurationMs('Duration: 101:02:03.004')).toBe(363_723_004);
    expect(parseVideoDimensions('Stream #0:0: Video: h264 (avc1 / 0x31637661), yuv420p, 1080x1920, 30 fps')).toEqual({ width: 1080, height: 1920 });
  });
});
