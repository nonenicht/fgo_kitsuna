# 只使用临时构造的仿客户端目录，不执行任何旧程序，不接触账号或联网。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = (Resolve-Path -LiteralPath (Join-Path $root 'release/KitsunaDataPatch/KitsunaDataPatch.exe')).Path
$testRoot = Join-Path $root ('.cache/patch-test-' + [guid]::NewGuid().ToString('N'))
$site = 'https://nonenicht.github.io/fgo_kitsuna/data/'
function Invoke-KitsunaPatchTest {
  param([string]$Folder, [string]$Action, [int]$Expected = 0)
  $job = Start-Process -FilePath $exe -ArgumentList @($Action, ('"' + $Folder + '"')) -WindowStyle Hidden -Wait -PassThru
  if ($job.ExitCode -ne $Expected) { throw "Unexpected result for $Action $Folder = $($job.ExitCode)" }
}
foreach ($format in 2..7) {
  $folder = Join-Path $testRoot "测试目录 $format"
  $data = Join-Path $folder 'app/web/data'
  New-Item -ItemType Directory -Path $data -Force | Out-Null
  New-Item -ItemType File -Path (Join-Path $folder 'Kitsuna.exe') | Out-Null
  $config = Join-Path $folder 'app/client.json'
  $manifest = Join-Path $data 'version.json'
  $info = [ordered]@{version='1.2.3'; repo='nonenicht/fgo_kitsuna'; dataFormat=$format; updateBase=$site; extra='保留'}
  $info | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8NoBOM
  @{format=$format} | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
  $hash = (Get-FileHash -LiteralPath $config).Hash
  Invoke-KitsunaPatchTest $folder '--apply'
  Invoke-KitsunaPatchTest $folder '--apply'
  $url = if ($format -eq 6) { $site } else { $site + "compat/$format/" }
  $after = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
  if ($after.updateBase -ne $url -or $after.dataFormat -ne $format -or $after.extra -ne '保留') { throw "Bad config $format" }
  Invoke-KitsunaPatchTest $folder '--restore'
  if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) { throw "Restore failed $format" }
  $info.updateBase = 'https://example.org/custom/'
  $info | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8NoBOM
  $customHash = (Get-FileHash -LiteralPath $config).Hash
  Invoke-KitsunaPatchTest $folder '--apply' 1
  if ((Get-FileHash -LiteralPath $config).Hash -ne $customHash) { throw "Custom address overwritten $format" }
  $info.updateBase = $site
  $info | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8NoBOM
  @{format=9} | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
  Invoke-KitsunaPatchTest $folder '--apply' 1
  if ((Get-FileHash -LiteralPath $config).Hash -ne $hash) { throw "Wrong format accepted $format" }
}
Write-Output 'Kitsuna data patch tests passed (formats 2-7).'
