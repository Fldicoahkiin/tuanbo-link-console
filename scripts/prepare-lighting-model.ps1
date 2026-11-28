#requires -Version 5.1
[CmdletBinding()]
param([string]$CacheDirectory, [switch]$Offline)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'lighting-model-assets.json') | ConvertFrom-Json
$destination = Join-Path $env:LOCALAPPDATA 'TuanboLink/lighting-inference'
[void](New-Item -ItemType Directory -Force -Path $destination)
if (-not $CacheDirectory) { $CacheDirectory = $destination }
$curl = Join-Path $env:SystemRoot 'System32/curl.exe'

function Get-Asset($asset) {
  $installed = Join-Path $destination $asset.name
  $cache = Join-Path $CacheDirectory $asset.name
  if (Test-Path -LiteralPath $installed) {
    if ((Get-FileHash -LiteralPath $installed).Hash -ne $asset.sha) { throw "本机文件校验失败，请移走 $installed 后重新准备。" }
    return $installed
  }
  $partial = "$installed.partial"
  if (Test-Path -LiteralPath $cache) {
    Copy-Item -LiteralPath $cache -Destination $partial
  } else {
    if ($Offline) { throw "离线目录缺少 $($asset.name)" }
    # A second explicit run resumes a transfer interrupted by the network.
    if (-not (Test-Path -LiteralPath $partial) -or (Get-Item -LiteralPath $partial).Length -lt $asset.size) {
      & $curl --silent --show-error --fail --location --continue-at - --connect-timeout 30 --max-time 7200 --output $partial $asset.url
      if ($LASTEXITCODE -ne 0) { throw "下载中断，再次准备可从已下载的位置继续。" }
    }
  }
  if ((Get-FileHash -LiteralPath $partial).Hash -ne $asset.sha) { throw "校验失败，请移走 $partial 后重新准备。" }
  Move-Item -LiteralPath $partial -Destination $installed
  return $installed
}

$lockPath = Join-Path $destination 'prepare.lock'
try { $lock = [IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None') }
catch [IO.IOException] { throw '另一份联动台正在准备本机模型。' }
try {
  $archive = Get-Asset $config.runtime
  $runtime = Join-Path $destination $config.runtime.tag
  if (-not (Test-Path -LiteralPath $runtime)) {
    $staged = Join-Path $destination ('runtime-' + [guid]::NewGuid().ToString('N'))
    Expand-Archive -LiteralPath $archive -DestinationPath $staged
    if (-not (Test-Path -LiteralPath (Join-Path $staged 'llama-completion.exe'))) { throw '本机推理组件不完整。' }
    Move-Item -LiteralPath $staged -Destination $runtime
  }
  if (-not (Test-Path -LiteralPath (Join-Path $runtime 'llama-completion.exe'))) { throw '请移走不完整的本机推理组件目录后重新准备。' }
  foreach ($asset in $config.weights) { [void](Get-Asset $asset) }
  Write-Output '本机编灯模型已就绪。'
} finally { $lock.Dispose() }

