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
      '-hide_banner', '-i', sourcePath, '-map', '0', '-t', '0', '-f', 'null', '-'
    ]);
    const durationMs = parseDurationMs(output);
    const dimensions = displaySize ? parseVideoDisplaySize(output) : parseVideoDimensions(output);
    if (kind !== 'image' && durationMs === null) throw new Error('FFmpeg 无法读取媒体时长');
    if (kind !== 'audio' && !dimensions) throw new Error('FFmpeg 无法读取画面尺寸');
    return {
      ...(durationMs !== null ? { durationMs } : {}),
      ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {})
    };
  }
}

export function parseDurationMs(output: string): number | null {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/i.exec(output);
  if (!match) return null;
  const milliseconds = Math.round((Number(match[1]) * 3_600 + Number(match[2]) * 60 + Number(match[3])) * 1_000);
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : null;
}

export function parseVideoDimensions(output: string): { width: number; height: number } | null {
  const lines = output.split(/\r?\n/).filter((line) => /Stream #[^:]+:\d+.*Video:/i.test(line));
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
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { output = `${output}${chunk}`.slice(-32_000); });
    child.on('error', (error) => reject(new Error(`FFmpeg 启动失败：${error.message}`, { cause: error })));
    child.on('exit', (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`FFmpeg 媒体探测失败（退出码 ${String(code)}）：${output.trim() || '没有错误输出'}`));
    });
  });
}
