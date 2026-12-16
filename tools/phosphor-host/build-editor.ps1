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
    if ($LASTEXITCODE -ne 0) { throw '无法应用联动台的 VJ 编辑器改动。' }
}
$localize = Join-Path $PSScriptRoot 'localize-editor.mjs'
$catalog = Join-Path $PSScriptRoot 'zh-CN-extra.json'
node $localize $sourcePath
if ($LASTEXITCODE -ne 0) { throw '无法核对编辑器中文语言包。' }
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
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'luma.glsl') -Destination (Join-Path $output 'gl-transitions/luma.glsl') -Force
git -C $sourcePath archive --format=zip --prefix=phosphor-v0.5.43/ "--output=$(Join-Path $output 'phosphor-v0.5.43-source.zip')" HEAD
if ($LASTEXITCODE -ne 0) { throw '无法导出原始源码。' }
Copy-Item -LiteralPath $localize,$catalog,$patch,(Join-Path $PSScriptRoot 'luma.glsl'),(Join-Path $sourcePath 'LICENSE'),$PSCommandPath -Destination $output -Force
Write-Output $output
