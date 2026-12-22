# 从源代码构建，不依赖额外下载。命令行模式只在隔离的发布包测试中使用。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$src = Join-Path $root 'tools/data-patch'
$release = Join-Path $root 'release'
$out = Join-Path $release 'KitsunaDataPatch'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe = Join-Path $out 'KitsunaDataPatch.exe'
& $csc /nologo /optimize+ /platform:x64 /target:winexe /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Runtime.Serialization.dll "/out:$exe" (Join-Path $src 'KitsunaDataPatch.cs')
if ($LASTEXITCODE -ne 0) { throw 'KitsunaDataPatch build failed' }
$guide = Join-Path $out 'README.txt'
Get-Content -LiteralPath (Join-Path $src 'README.md') -Raw -Encoding UTF8 | Set-Content -LiteralPath $guide -Encoding utf8BOM
Compress-Archive -LiteralPath $exe,$guide -DestinationPath (Join-Path $release 'Kitsuna-Data-Patch-windows-x64.zip') -Force
