import { execFile } from 'node:child_process';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { mediaKindForPath } from '@tb/core/link';
import type { LinkMediaAsset, LinkMediaKind } from '@tb/schema';
import type { LinkProjectService } from './link-project-service';
import { MediaMetadataProbe } from './media-metadata-probe';
import { windowsSystemExecutable } from './windows-system-executable';

type Request = { projectPath: string; sourcePath: string; name: string; kind: LinkMediaKind };
const stillCopy = new Set(['.tga', '.psd', '.jxr', '.tif', '.tiff', '.jfif', '.avif']);

/** Read the actual local streams before copying anything into the project.
 * The file picker and Chromium cannot determine codec support or duration. */
export class EditorMediaImport {
  constructor(private readonly projects: LinkProjectService, private readonly probe = new MediaMetadataProbe()) {}

  async importAsset({ projectPath, sourcePath, name, kind }: Request): Promise<LinkMediaAsset> {
    if (mediaKindForPath(sourcePath) !== kind) throw new Error('文件类型与所选素材不一致，请重新选择');
    const info = await stat(sourcePath);
    if (!info.isFile() || !info.size) throw new Error('请添加有内容的本地文件');
    const suffix = extname(sourcePath).toLowerCase();
    const png = stillCopy.has(suffix) ? join(tmpdir(), crypto.randomUUID() + '.png') : null;
    try {
      if (png) {
        if (suffix === '.jxr') await convertJxr(sourcePath, png);
        else await this.probe.toPng(sourcePath, png);
      }
      const path = png ?? sourcePath;
      const metadata = await this.probe.inspect(path, kind);
      const current = await stat(sourcePath);
      if (current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ino !== info.ino) {
        throw new Error('读取期间素材发生了变化，请等文件写完后再导入');
      }
      const actual = kind === 'video' && !metadata.width ? 'audio' : kind;
      return await this.projects.importMediaAsset(projectPath, path, { name, kind: actual, ...metadata });
    } finally {
      if (png) await rm(png, { force: true });
    }
  }

  async importSong(projectPath: string, sourcePath: string, durationMs?: number) {
    const kind = mediaKindForPath(sourcePath);
    if (kind === 'image') throw new Error('请选择音频或带原声的视频');
    // A container is timed by the existing extraction path, even without a duration header.
    const duration = durationMs ?? (kind === 'audio' ? (await this.probe.inspect(sourcePath, kind)).durationMs : null);
    return this.projects.importReferenceAudio(projectPath, sourcePath, duration ?? null);
  }
}

// JPEG XR uses the Windows imaging codec, as in OBS for Windows. No user
// text is evaluated as script. Keep the original file outside the project.
async function convertJxr(source: string, output: string): Promise<void> {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$stream = [IO.File]::OpenRead($env:TBLINK_JXR_SOURCE)
try {
  $image = [Windows.Media.Imaging.WmpBitmapDecoder]::new($stream, 'PreservePixelFormat', 'OnLoad')
  $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
  $encoder.Frames.Add($image.Frames[0])
  $target = [IO.File]::Open($env:TBLINK_JXR_TARGET, 'CreateNew', 'Write')
  try { $encoder.Save($target) } finally { $target.Dispose() }
} finally { $stream.Dispose() }`;
  try {
    await promisify(execFile)(await windowsSystemExecutable('powershell'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 60000, maxBuffer: 64000, env: { ...process.env, TBLINK_JXR_SOURCE: source, TBLINK_JXR_TARGET: output } });
  } catch (cause) {
    throw new Error('Windows 无法读取这张 JXR 图片，请检查文件或另存为 PNG', { cause });
  }
}
