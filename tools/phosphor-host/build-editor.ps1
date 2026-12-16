# Build the Windows editor against the SDKs used by upstream's windows.yml.
# Run in an x64 MSVC developer shell with Cargo, CMake, FFMPEG_DIR and LIBCLANG_PATH.
param([Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$Portable)
$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$portablePath = (Resolve-Path -LiteralPath $Portable).Path
$patch = Join-Path $PSScriptRoot 'timeline-v0.5.43.patch'
$commit = (git -C $sourcePath rev-parse HEAD)
if ($LASTEXITCODE -ne 0 -or $commit -ne 'f1681ed15bd02b693fe493dcb3ae7ac3c7293a0a') {
    throw '请使用官方 Phosphor v0.5.43 源码。'
}
if (!(Test-Path -LiteralPath (Join-Path $portablePath 'Phosphor.exe'))) { throw '请选择 v0.5.43 便携版程序所在的目录。' }
git -C $sourcePath apply --reverse --check --quiet $patch
if ($LASTEXITCODE -ne 0) {
    git -C $sourcePath apply $patch
    if ($LASTEXITCODE -ne 0) { throw '无法应用拖放源码改动。' }
}
Push-Location -LiteralPath $sourcePath
try {
    $env:_CL_ = '/MT ' + $env:_CL_
    cargo build --release --locked -p phosphor
    if ($LASTEXITCODE -ne 0) { throw 'Phosphor 编译失败。' }
} finally { Pop-Location }
$output = Join-Path $PSScriptRoot 'bin/Phosphor'
New-Item -ItemType Directory -Force -Path $output | Out-Null
Get-ChildItem -LiteralPath $portablePath | Where-Object Name -ne 'Phosphor.exe' |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $output -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $sourcePath 'target/release/phosphor.exe') -Destination (Join-Path $output 'Phosphor.exe') -Force
Copy-Item -LiteralPath $patch,(Join-Path $sourcePath 'LICENSE'),$PSCommandPath -Destination $output -Force
Write-Output $output
