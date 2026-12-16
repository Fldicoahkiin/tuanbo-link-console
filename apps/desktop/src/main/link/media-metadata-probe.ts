import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { ffmpegDeadline } from './ffmpeg-deadline';
import type { LinkMediaKind } from '@tb/schema';

export type ProbedMediaMetadata = {
  durationMs?: number;
  width?: number;
  height?: number;
};

type ExecuteProbe = (executable: string, arguments_: string[]) => Promise<string>;

export class MediaMetadataProbe {
  constructor(
    private readonly executeProbe: ExecuteProbe = runProbe,
    private readonly resolveExecutable: () => string = resolveFfmpegExecutable
  ) {}

  async inspect(sourcePath: string, kind: LinkMediaKind, displaySize = false): Promise<ProbedMediaMetadata> {
    const output = await this.executeProbe(this.resolveExecutable(), [
      ...localInput(sourcePath),
      // Mapping both streams with a one-frame limit stops on whichever
      // arrives first. Decode the picture alone. With no picture the optional
      // map leaves FFmpeg's automatic selection for an audio-only container.
      '-map', kind === 'image' ? '0:v:0' : kind === 'audio' ? '0:a:0' : '0:V:0?',
      '-frames:v', '1', '-frames:a', '1', '-abort_on', 'empty_output_stream', '-f', 'null', '-'
    ]);
    // Only the input describes the original media. A cover is not a video track.
    const input = output.split('Stream mapping:')[0]!;
    const dimensions = kind === 'audio' ? null : displaySize ? parseVideoDisplaySize(output) : parseVideoDimensions(input);
    const audio = /^\s*Stream #0:\d+.*Audio:/im.test(input);
    if (kind !== 'audio' && !dimensions && !(kind === 'video' && audio && !/Stream #0:\d+.*Video:(?!.*attached pic)/i.test(input))) throw new Error('无法读取画面尺寸，请检查素材是否完整');
    if (kind === 'image') return { ...dimensions };
    let durationMs = parseDurationMs(input);
    if (durationMs === null && /Duration:\s*N\/A/i.test(input) && /Input #0, (matroska|flv|mpegts)/i.test(input)) {
      // Unfinalized recordings may omit Duration. Scan packet timestamps without decoding the full stream.
      const progress = await this.executeProbe(this.resolveExecutable(), [
        ...localInput(sourcePath), '-map', dimensions ? '0:V:0' : '0:a:0', '-c', 'copy', '-progress', 'pipe:2', '-nostats', '-f', 'null', '-'
      ]);
      const us = [...progress.matchAll(/^out_time_us=(\d+)\s*$/gm)].at(-1)?.[1];
      if (us && Number(us) > 0) durationMs = Math.round(Number(us) / 1000);
    }
    if (!durationMs) throw new Error('无法读取媒体时长，请检查文件是否完整');
    if (!dimensions && !audio) throw new Error('文件里没有可用的音轨');
    return { durationMs, ...dimensions };
  }

  async toPng(sourcePath: string, output: string): Promise<void> {
    await this.executeProbe(this.resolveExecutable(), [
      ...localInput(sourcePath), '-map', '0:v:0', '-frames:v', '1', '-abort_on', 'empty_output',
      '-threads', '1', '-pix_fmt', 'rgba', '-update', '1', '-n', output
    ]);
  }
}

// Do not open playlists, indirect inputs or network sources as local assets.
function localInput(sourcePath: string): string[] {
  return ['-hide_banner', '-xerror', '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mpegts,mpeg,flv,avi,mxf,asf,ogg,wav,mp3,aac,flac,aiff,ac3,eac3,ape,caf,wv,amr,au,image2,png_pipe,apng,jpeg_pipe,bmp_pipe,webp_pipe,gif,psd_pipe,tiff_pipe',
    '-i', sourcePath];
}

export function parseDurationMs(output: string): number | null {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/i.exec(output);
  if (!match) return null;
  const milliseconds = Math.round((Number(match[1]) * 3_600 + Number(match[2]) * 60 + Number(match[3])) * 1_000);
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : null;
}

export function parseVideoDimensions(output: string): { width: number; height: number } | null {
  const lines = output.split(/\r?\n/).filter((line) => /Stream #[^:]+:\d+.*Video:/i.test(line) && !line.includes('(attached pic)'));
  for (const line of lines) {
    const match = /(?:^|[, ])([1-9]\d{0,5})x([1-9]\d{0,5})(?:[, \[]|$)/.exec(line);
    if (match) return { width: Number(match[1]), height: Number(match[2]) };
  }
  return null;
}

// FFmpeg's output stream includes autorotation. DAR also accounts for non-square source pixels.
export function parseVideoDisplaySize(output: string): { width: number; height: number } | null {
  const stream = output.slice(output.lastIndexOf('Output #')).split(/\r?\n/).find(line => /Stream #[^:]+:\d+.*Video:/i.test(line));
  const size = stream && parseVideoDimensions(stream);
  if (!size) return null;
  const ratio = /\bDAR (\d+):(\d+)/.exec(stream);
  if (!ratio || Number(ratio[2]) === 0 || Number(ratio[1]) === 0) return size;
  return { width: size.height * Number(ratio[1]) / Number(ratio[2]), height: size.height };
}

export function resolveFfmpegExecutable(): string {
  if (!ffmpegPath) throw new Error('缺少 FFmpeg 组件，请重新安装联动台');
  return ffmpegPath.includes('app.asar') ? ffmpegPath.replace('app.asar', 'app.asar.unpacked') : ffmpegPath;
}

function runProbe(executable: string, arguments_: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, arguments_, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    ffmpegDeadline(child, '读取媒体信息', 60_000, reject);
    let output = '';
    let tail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { if (output.length < 64_000) output += chunk; else tail = (tail + chunk).slice(-8000); });
    child.on('error', (error) => reject(new Error(`FFmpeg 启动失败：${error.message}`, { cause: error })));
    child.on('close', (code) => {
      if (code === 0) resolve(output + tail);
      else reject(new Error(`无法读取素材，请检查文件是否损坏或编码是否受支持。FFmpeg 退出码 ${String(code)}　${(tail || output).trim().split(/\r?\n/).slice(-3).join(' ').slice(-400) || '没有错误输出'}`));
    });
  });
}
