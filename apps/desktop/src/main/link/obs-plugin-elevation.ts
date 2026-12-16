import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { windowsPowerShellExecutable } from './windows-powershell';
import { obsPluginModule, type ObsPluginInstall } from './obs-plugin-files';

const run = promisify(execFile);
const quote = (value: string): string => `'${value.replaceAll("'", "''")}'`;
const encoded = (value: string): string => Buffer.from(value, 'utf16le').toString('base64');

/** Fixed-purpose UAC operation. No destination or script comes from the renderer. */
export function obsPluginInstallScript(files: readonly ObsPluginInstall[]): string {
  const items = files.map(file => {
    if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('OBS 插件校验值无效');
    return `@{source=${quote(resolve(file.source))};hash=${quote(file.sha256)};module=${quote(obsPluginModule(file.name))};name=${quote(file.name)}}`;
  });
  return `
$ErrorActionPreference='Stop'
$root=[Environment]::GetFolderPath('CommonApplicationData')
if(-not $root) { exit 1 }
foreach($file in @(${items.join(',')})) {
$temporary=$null
try {
  $binary=[IO.File]::ReadAllBytes($file.source)
  $sha=[Security.Cryptography.SHA256]::Create()
  try { $actual=([BitConverter]::ToString($sha.ComputeHash($binary))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
  if($actual -ne $file.hash) { throw 'Plugin integrity check failed' }
  $plugin=Join-Path (Join-Path $root 'obs-studio\\plugins') $file.module
  $directory=Join-Path $plugin 'bin\\64bit'
  $target=Join-Path $directory $file.name
  $data=Join-Path $plugin 'data'
  foreach($leaf in @($target,$data)) {
    $candidate=$leaf
    while($candidate) {
      if(Test-Path -LiteralPath $candidate) {
        if(([IO.File]::GetAttributes($candidate) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Plugin directory contains a reparse point' }
      }
      $candidate=[IO.Path]::GetDirectoryName($candidate)
    }
  }
  [IO.Directory]::CreateDirectory($directory) | Out-Null
  [IO.Directory]::CreateDirectory($data) | Out-Null
  $temporary=Join-Path $directory ('.'+[Guid]::NewGuid().ToString()+'.tmp')
  $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $stream.Write($binary,0,$binary.Length) } finally { $stream.Dispose() }
  # Windows PowerShell converts $null to an empty path for a .NET string parameter.
  if([IO.File]::Exists($target)) { [IO.File]::Replace($temporary,$target,[System.Management.Automation.Language.NullString]::Value) }
  else { [IO.File]::Move($temporary,$target) }
} catch { exit 1 }
finally { if($temporary -and [IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) } }
}
exit 0
`;
}

export async function elevateObsPluginInstall(files: readonly ObsPluginInstall[]): Promise<void> {
  const executable = await windowsPowerShellExecutable();
  const script = obsPluginInstallScript(files);
  const launcher = `$ErrorActionPreference='Stop'; try { $p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand','${encoded(script)}') -Wait -PassThru; if($p.ExitCode -ne 0){throw '插件部署失败：文件可能仍被 OBS 占用，或目标目录不可写。原插件不会被截断。'} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  try {
    await run(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(launcher)], { windowsHide: true });
  } catch (error) {
    throw new Error('OBS 组件没有装好：可能是取消了 Windows 的管理员确认，或组件还被占用。处理后请再点一次“检查并修复组件”。', { cause: error });
  }
}
