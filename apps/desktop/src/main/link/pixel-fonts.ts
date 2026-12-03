import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { windowsPowerShellExecutable } from './windows-powershell';

let fontFamilies: string[] | undefined;

export async function listPixelFonts(): Promise<string[]> {
  if (fontFamilies) return fontFamilies;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    'Add-Type -AssemblyName PresentationCore',
    '[Windows.Media.Fonts]::SystemFontFamilies | ForEach-Object { $_.Source }'
  ].join('\n');
  const { stdout } = await promisify(execFile)(await windowsPowerShellExecutable(),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
  const families = [...new Set(stdout.split(/\r?\n/).map(name => name.trim()).filter(name => name && name.length <= 128))];
  if (!families.length) throw new Error('未读到本机字体');
  fontFamilies = families.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return fontFamilies;
}
