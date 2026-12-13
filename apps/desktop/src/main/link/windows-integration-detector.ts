import { localMidiWiringSchema } from '@tb/schema';
import { spawn } from 'node:child_process';
import { runningProcessScript, windowsPowerShellExecutable } from './windows-powershell';
import type { LinkDetectedApplication, LinkLocalIntegrationDetection, LinkProcessSnapshot } from '@tb/core/link';
import { onpcFolderVersion } from '@tb/core/link';

type PowerShellRunner = (script: string, timeoutMs: number) => Promise<string>;

const MANAGED_APPLICATION_IDS = ['obs', 'p1'] as const;

export class WindowsIntegrationDetector {
  constructor(private readonly runPowerShell: PowerShellRunner = executePowerShell, private readonly identityHelper = '') {}

  async detect(savedObsPath = ''): Promise<LinkLocalIntegrationDetection> {
    return parseDetection(await this.discover(savedObsPath, false));
  }

  async detectObs(savedObsPath: string): Promise<LinkDetectedApplication> {
    const application = await this.discover(savedObsPath, true);
    if (!isDetectedApplication(application, 'obs')) throw new Error('Windows 本机集成检测缺少有效目标：obs');
    return application;
  }

  private async discover(savedObsPath: string, obsOnly: boolean): Promise<unknown> {
    const pathArgument = Buffer.from(savedObsPath, 'utf8').toString('base64');
    const helperArgument = Buffer.from(this.identityHelper, 'utf8').toString('base64');
    const variables = `$obsOnly = $${obsOnly}\n$savedObs = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pathArgument}'))\n`
      + `$obsIdentityHelper = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${helperArgument}'))\n`;
    const output = await this.runPowerShell(variables + DISCOVERY_SCRIPT, 15_000);
    try {
      return parseJson(output);
    } catch (error) {
      throw new Error('Windows 本机集成检测返回了无效 JSON', { cause: error });
    }
  }
}

function parseJson(value: string): unknown {
  return JSON.parse(value) as unknown;
}

function parseDetection(value: unknown): LinkLocalIntegrationDetection {
  if (!isRecord(value) || typeof value.detectedAt !== 'string' || !Array.isArray(value.applications)) {
    throw new Error('Windows 本机集成检测返回结构无效');
  }
  const applications = {} as Record<LinkProcessSnapshot['id'], LinkDetectedApplication>;
  const detectedApplications = value.applications as unknown[];
  for (const id of MANAGED_APPLICATION_IDS) {
    const candidate: unknown = detectedApplications.find((item) => isRecord(item) && item.id === id);
    if (!isDetectedApplication(candidate, id)) throw new Error(`Windows 本机集成检测缺少有效目标：${id}`);
    applications[id] = candidate;
  }
  for (const id of ['ma2', 'ma3d'] as const) {
    const candidate: unknown = detectedApplications.find((item) => isRecord(item) && item.id === id);
    if (candidate === undefined) continue;
    if (!isDetectedApplication(candidate, id)) throw new Error(`Windows 本机集成检测目标无效：${id}`);
    applications[id] = id === 'ma2' && !candidate.version ? { ...candidate, version: onpcFolderVersion(candidate.executablePath) } : candidate;
  }
  return { detectedAt: value.detectedAt, applications, ...(value.midiWiring === undefined ? {} : { midiWiring: localMidiWiringSchema.parse(value.midiWiring) }) };
}

function isDetectedApplication(value: unknown, id: LinkProcessSnapshot['id']): value is LinkDetectedApplication {
  return isRecord(value)
    && value.id === id
    && isNullableString(value.executablePath)
    && isNullableString(value.workingDirectory)
    && isNullableString(value.processName)
    && isNullableString(value.windowTitle)
    && isNullableString(value.version)
    && typeof value.running === 'boolean';
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function executePowerShell(script: string, timeoutMs: number): Promise<string> {
  const executable = await windowsPowerShellExecutable();
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`检测本机程序超时（${timeoutMs} ms）`));
    }, timeoutMs);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    // On Windows the process can exit before its last pipe data reaches Node.
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const errorOutput = Buffer.concat(stderr).toString('utf8').trim();
      if (code !== 0) {
        reject(new Error(`Windows 本机集成检测失败（${String(code)}）：${errorOutput}`));
        return;
      }
      resolve(Buffer.concat(stdout).toString('utf8'));
    });
  });
}

const DISCOVERY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8
$entries = @(Get-ItemProperty -Path 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue)

function Find-Entry([string]$pattern) {
  return @($entries | Where-Object { $_.DisplayName -match $pattern } | Sort-Object DisplayVersion -Descending | Select-Object -First 1)[0]
}
function Find-Process([string]$name) {
  $items = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq $name } | ForEach-Object {
    $process = Get-Process -Id $_.ProcessId -ErrorAction Stop
    [PSCustomObject]@{ path=$_.ExecutablePath; name=$_.Name; title=$process.MainWindowTitle }
  })
  $withWindow = @($items | Where-Object { $_.title })
  if ($withWindow.Count -gt 0) { return $withWindow[0] }
  if ($items.Count -gt 0) { return $items[0] }
  return $null
}
function Icon-Path($entry) {
  if (-not $entry -or -not $entry.DisplayIcon) { return $null }
  return ([string]$entry.DisplayIcon).Trim('"') -replace ',\d+$',''
}
function Version-For([string]$path, $entry) {
  if ($path -and (Test-Path -LiteralPath $path)) {
    $info = (Get-Item -LiteralPath $path).VersionInfo
    if ($info.FileVersion) { return [string]$info.FileVersion }
    if ($info.ProductVersion) { return [string]$info.ProductVersion }
  }
  if ($entry -and $entry.DisplayVersion) { return [string]$entry.DisplayVersion }
  return $null
}
function App([string]$id, [string]$path, $process, $entry) {
  if ($path) { $path = [IO.Path]::GetFullPath($path) }
  [PSCustomObject]@{
    id = $id
    executablePath = $path
    workingDirectory = $(if ($path) { [IO.Path]::GetDirectoryName($path) } else { $null })
    processName = $(if ($process) { [string]$process.name } elseif ($path) { [IO.Path]::GetFileName($path) } else { $null })
    windowTitle = $(if ($process) { [string]$process.title } else { $null })
    version = Version-For $path $entry
    running = [bool]$process
  }
}

${runningProcessScript}
# Portable copies created by our diagnostics are never operator installations.
function Test-TbObsDiagnostic([string]$path) {
  return $path -and $path -match '[\\/](?:tblink-[^\\/]+|obs-video-load|native-audio-obs)-[a-z0-9]{6}[\\/]obs[\\/]bin[\\/]64bit[\\/]obs64\.exe$'
}
function Confirm-ObsFile([string]$path) {
  if (Test-TbObsDiagnostic $path) { return }
  if ($path -and [IO.Path]::IsPathRooted($path) -and [IO.Path]::GetFileName($path) -ieq 'obs64.exe' -and (Test-Path -LiteralPath $path -PathType Leaf)) { [IO.Path]::GetFullPath($path) }
}
$obsEntries = @($entries | Where-Object { $_.DisplayName -match '^OBS Studio' })
$obsEntry = @($obsEntries | Select-Object -First 1)[0]
$obsProcesses = @(Get-CimInstance Win32_Process -Filter "Name='obs64.exe'")
$hiddenObs = @($obsProcesses | Where-Object { -not $_.ExecutablePath })
$limitedObs = @{}
if ($hiddenObs.Count -and $obsIdentityHelper -and (Test-Path -LiteralPath $obsIdentityHelper -PathType Leaf)) {
  $ids = @($hiddenObs | ForEach-Object { [string][int]$_.ProcessId })
  $raw = & $obsIdentityHelper @ids | Out-String
  if ($LASTEXITCODE -ne 0) { throw 'Windows 未能核对正在运行的 OBS。请检查 OBS 的运行账户并重新检测' }
  foreach ($identity in (ConvertFrom-Json -InputObject $raw)) {
    if ($identity.path) { $limitedObs[[int]$identity.pid] = $identity.path }
  }
}
$savedFile = Confirm-ObsFile $savedObs
$runningObs = @(foreach ($item in $obsProcesses) {
  $id = [int]$item.ProcessId
  $candidate = if ($item.ExecutablePath) { $item.ExecutablePath } else { $limitedObs[$id] }
  if (Test-TbObsDiagnostic $candidate) { continue }
  $file = Confirm-ObsFile $candidate
  $window = Get-TbRunningProcess $id
  if (-not $window) { continue }
  [PSCustomObject]@{ path=$file; name='obs64.exe'; title=$window.MainWindowTitle }
})
$obsProcess = @($runningObs | Where-Object { $_.path -and $_.path -ieq $savedFile } | Select-Object -First 1)[0]
if (-not $savedFile -and $runningObs.Count) {
  $paths = @($runningObs | Where-Object path | Select-Object -ExpandProperty path -Unique)
  $obsProcess = $runningObs[0]
  if ($paths.Count -ne 1 -or @($runningObs | Where-Object { -not $_.path }).Count) {
    $obsProcess = [PSCustomObject]@{ path=$null; name='obs64.exe'; title=$null }
  }
}
$obsPath = if ($obsProcess) { $obsProcess.path } elseif ($savedFile) { $savedFile } else {
  $installed = @(foreach ($entry in $obsEntries) {
    if ($entry.DisplayIcon) { Confirm-ObsFile (([string]$entry.DisplayIcon -replace ',\s*-?\d+\s*$','').Trim().Trim('"')) }
    if ($entry.InstallLocation) { Confirm-ObsFile (Join-Path $entry.InstallLocation 'bin\64bit\obs64.exe') }
  })
  $appPaths = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\obs64.exe','HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\obs64.exe')
  foreach ($key in $appPaths) { if (Test-Path -LiteralPath $key) { $installed += @(Confirm-ObsFile ((Get-Item -LiteralPath $key).GetValue(''))) } }
  $unique = @($installed | Sort-Object -Unique)
  if ($unique.Count -eq 1) { $unique[0] }
  elseif ($unique.Count -eq 0 -and $env:ProgramFiles) { Confirm-ObsFile (Join-Path $env:ProgramFiles 'obs-studio\bin\64bit\obs64.exe') }
}

$obsApplication = App 'obs' $obsPath $obsProcess $obsEntry
if ($obsOnly) {
  $obsApplication | ConvertTo-Json -Depth 5 -Compress
  return
}

$p1Entry = Find-Entry '^Hirender P1'
$p1Process = Find-Process 'HirenderP1.exe'
$p1Path = if ($p1Process) { $p1Process.path } elseif ($p1Entry -and $p1Entry.InstallLocation) { Join-Path $p1Entry.InstallLocation 'HirenderP1.exe' } else { $null }

# Multiple installed versions require an explicit path; never choose a different show version by sort order.
function Find-MaApp([string]$id, [string]$displayPattern, [string]$exePattern) {
  $running = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match $exePattern -and $_.ExecutablePath })
  $paths = @($running | ForEach-Object { $_.ExecutablePath } | Sort-Object -Unique)
  if ($paths.Count -eq 1) {
    $item = $running[0]
    $live = Get-Process -Id $item.ProcessId -ErrorAction Stop
    return App $id $paths[0] ([PSCustomObject]@{name=$item.Name;title=$live.MainWindowTitle}) $null
  }
  if ($paths.Count -gt 1) { return App $id $null $null $null }
  $candidates = @($entries | Where-Object { $_.DisplayName -match $displayPattern } | ForEach-Object {
    $icon = Icon-Path $_
    if ($icon -and (Test-Path -LiteralPath $icon -PathType Leaf) -and [IO.Path]::GetFileName($icon) -match $exePattern) { $icon }
    if ($_.InstallLocation -and (Test-Path -LiteralPath $_.InstallLocation -PathType Container)) {
      Get-ChildItem -LiteralPath $_.InstallLocation -File | Where-Object { $_.Name -match $exePattern } | ForEach-Object { $_.FullName }
    }
  } | Sort-Object -Unique)
  if ($candidates.Count -eq 1) { return App $id $candidates[0] $null $null }
  return App $id $null $null $null
}

$onpcMidiKey = 'HKCU:\Software\MA Lighting Technologies\grandMA2 onPC\Settings\Midi'
$loopPortsKey = 'HKCU:\Software\Tobias Erichsen\loopMIDI\Ports'
# Windows PowerShell 5.1 serializes the empty output of an if expression as {}.
# An absent key or unnamed input means there is no onPC MIDI port selection.
$onpcInput = $null
if (Test-Path -LiteralPath $onpcMidiKey) {
  $portName = (Get-Item -LiteralPath $onpcMidiKey).GetValue('MidiInDeviceName')
  if ($portName -is [string] -and -not [string]::IsNullOrWhiteSpace($portName)) { $onpcInput = $portName }
}
$loopPorts = @(if (Test-Path -LiteralPath $loopPortsKey) { (Get-Item -LiteralPath $loopPortsKey).GetValueNames() | Where-Object { $_ } })

[PSCustomObject]@{
  midiWiring = @{ onpcInput = $onpcInput; loopPorts = $loopPorts }
  detectedAt = [DateTime]::UtcNow.ToString('o')
  applications = @(
    $obsApplication
    (App 'p1' $p1Path $p1Process $p1Entry)
    (Find-MaApp 'ma2' 'grandMA2.*onPC' '^gma2onpc\.exe(?:\.exe)?$')
    (Find-MaApp 'ma3d' '(grandMA|MA)\s*3D' '^MA3D\.exe$')
  )
} | ConvertTo-Json -Depth 5 -Compress
`;
