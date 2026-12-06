<#
Kitsuna 账号抓取（日服，Windows + MuMu 模拟器）

做什么：在模拟器里登录 FGO 时，把服务器发回的账号数据（从者、礼装、魔术礼装、技能盘、冠位等）存成一个小文件，
        再在 Kitsuna 里导入。不需要也不会保存密码、引继码。

用法（在 Kitsuna 目录里）：
  powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1 -Check     只检查环境，什么都不改
  powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1            抓取（会先列出要改的地方并让你确认）
  powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1 -Restore   万一中途被强行关掉，用它把代理和证书恢复原样
  也可以直接双击 tools\capture\capture.cmd

原理（详见 tools\capture\README.md）：
  1. 用 mitmproxy 当代理，只拦截游戏服务器（fate-go.jp）的连接，其他连接原样放行。
  2. 用 root 把 mitmproxy 的证书临时“盖”在系统证书目录上（内存里的 tmpfs，不改系统盘，重启模拟器就没了）。
  3. 把模拟器的代理指向电脑上的 mitmproxy，重启 FGO。你登录到主界面，插件就把登录数据存下来。
  4. 结束时（包括出错、按 Ctrl+C）一定会：关掉代理、拿掉证书、停掉 mitmproxy。
#>
param(
  [switch]$Check,
  [switch]$Restore,
  [switch]$Yes,                         # 不再询问确认
  [string]$Device = '127.0.0.1:16384',  # MuMu 12 / MuMu 5 第一个模拟器的 adb 地址
  [int]$Port = 8080,
  [string]$Out = '',                    # 保存目录，默认 tools\capture\captures
  [int]$TimeoutMinutes = 15,
  [string]$Adb = '',
  [string]$Mitmdump = '',
  [switch]$Open                         # 抓到后打开文件所在的文件夹（单独的抓号小程序用）
)

$ErrorActionPreference = 'Stop'
# 注意：PowerShell 的变量名不分大小写，别用和参数同名的变量（例如 $check 就是 -Check）
[Console]::OutputEncoding = [Text.Encoding]::UTF8  # 输出重定向到文件时也是 UTF-8
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Out) { $Out = Join-Path $Here 'captures' }
$Pkg = 'com.aniplex.fategrandorder'
$CertDir = '/system/etc/security/cacerts'
$TmpDir = '/data/local/tmp/kitsuna'

function Say([string]$msg, [string]$color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Ok([string]$msg) { Say "  [好] $msg" 'Green' }
function Bad([string]$msg) { Say "  [不行] $msg" 'Red' }
function Note([string]$msg) { Say "  $msg" 'Yellow' }

# ---------- 找工具 ----------
function Find-Adb {
  if ($Adb) { return $Adb }
  $cands = @(
    'C:\Program Files\Netease\MuMuPlayer-12.0\shell\adb.exe',
    'C:\Program Files\Netease\MuMuPlayer-12.0\nx_main\adb.exe',
    'C:\Program Files\Netease\MuMu Player 12\shell\adb.exe'
  )
  foreach ($c in $cands) { if (Test-Path $c) { return $c } }
  $cmd = Get-Command adb -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}
function Find-Mitmdump {
  if ($Mitmdump) { return $Mitmdump }
  # 桌面版和单独的抓号小程序把 mitmproxy 放在脚本旁边的 mitmproxy 文件夹里
  $b = Join-Path $Here 'mitmproxy\mitmdump.exe'
  if (Test-Path $b) { return $b }
  $c = 'C:\Program Files\mitmproxy\bin\mitmdump.exe'
  if (Test-Path $c) { return $c }
  $cmd = Get-Command mitmdump -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

$script:AdbExe = Find-Adb
$script:MitmExe = Find-Mitmdump

# 运行 adb，返回输出文字（不因为 adb 写 stderr 而中断）
function Invoke-Adb([string[]]$a) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $text = & $script:AdbExe -s $Device @a 2>&1 | ForEach-Object { "$_" }
    $script:AdbExitCode = $LASTEXITCODE
    return ($text -join "`n").Trim()
  } finally { $ErrorActionPreference = $old }
}
function Invoke-Root([string]$cmd) { return Invoke-Adb @('shell', "su -c '$cmd'") }

function Connect-Device {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & $script:AdbExe connect $Device 2>&1 | Out-Null
  $ErrorActionPreference = $old
  $state = Invoke-Adb @('get-state')
  return ($state -eq 'device')
}

# OpenSSL 的 subject_hash_old：证书主体（DER）的 MD5，取前 4 字节按小端读
function Get-CertHash([string]$pemPath) {
  $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $pemPath
  $md5 = [System.Security.Cryptography.MD5]::Create().ComputeHash($cert.SubjectName.RawData)
  $v = [BitConverter]::ToUInt32($md5, 0)
  return ('{0:x8}' -f $v)
}

# 桌面版请求停止时，让原脚本走 finally，保留它读到的旧代理值。
function Test-Cancel {
  if ($env:KITSUNA_CAPTURE_STOP -and (Test-Path -LiteralPath $env:KITSUNA_CAPTURE_STOP)) {
    throw [OperationCanceledException]::new('用户已停止抓取')
  }
}

function Get-MitmCa {
  $dir = Join-Path $env:USERPROFILE '.mitmproxy'
  $pem = Join-Path $dir 'mitmproxy-ca-cert.pem'
  if (-not (Test-Path $pem)) {
    Say '  第一次使用：让 mitmproxy 生成自己的证书…'
    $p = [KitsunaCaptureJob]::new($script:MitmExe, @('--listen-host', '127.0.0.1', '--listen-port', "$Port"), "$logFile.init")
    try {
      for ($i = 0; $i -lt 60; $i++) {
        Test-Cancel
        if (Test-Path -LiteralPath $pem) {
          try { Get-CertHash $pem | Out-Null; break } catch { } # 文件可能还在写入
        }
        if ($p.HasExited) { break }
        Start-Sleep -Milliseconds 500
      }
    } finally { $p.Dispose() }
  }
  if (-not (Test-Path $pem)) { throw "没有生成 mitmproxy 证书（$pem）" }
  return $pem
}

# ---------- 检查 ----------
function Test-Env {
  Say '检查环境：' 'Cyan'
  $good = $true
  if ($script:MitmExe) { Ok "mitmproxy：$($script:MitmExe)" } else { Bad '没找到 mitmproxy（mitmdump.exe）。请从 https://mitmproxy.org 下载 Windows 安装包装好'; $good = $false }
  if ($script:AdbExe) { Ok "adb：$($script:AdbExe)" } else { Bad '没找到 adb（MuMu 自带，在安装目录的 shell 文件夹里）'; $good = $false }
  if (-not $good) { return $false }
  if (Connect-Device) { Ok "已连上模拟器 $Device" } else { Bad "连不上模拟器 $Device：请先打开 MuMu；多开的话地址可能不同（16384、16416…），用 -Device 指定"; return $false }
  $ver = Invoke-Adb @('shell', 'getprop ro.build.version.release')
  Ok "Android $ver"
  if ([int]($ver -replace '\D.*$', '') -ge 14) { Note 'Android 14 以上证书目录的位置变了，这个脚本没有测试过' }
  $fgo = Invoke-Adb @('shell', "pm list packages $Pkg")
  if ($fgo -match [regex]::Escape($Pkg)) { Ok '装了 FGO 日服' } else { Bad '模拟器里没有装 FGO 日服'; $good = $false }
  $id = Invoke-Root 'id'
  if ($id -match 'uid=0') { Ok '有 root 权限' } else {
    Bad '没有 root 权限。请打开 MuMu 的 root（MuMu 5：在 PowerShell 运行下面一行，再重启模拟器）：'
    Say "      & 'C:\Program Files\Netease\MuMuPlayer-12.0\nx_main\MuMuManager.exe' setting -v 0 -k root_permission -val true"
    Say "      & 'C:\Program Files\Netease\MuMuPlayer-12.0\nx_main\MuMuManager.exe' control -v 0 restart"
    Note '如果模拟器里弹出“是否允许 root”，请点允许'
    $good = $false
  }
  $proxy = Invoke-Adb @('shell', 'settings get global http_proxy')
  if ($proxy -and $proxy -ne 'null' -and $proxy -ne ':0') { Note "模拟器现在设了代理：$proxy（抓取结束时会恢复成这个值）" } else { Ok '模拟器现在没有设代理' }
  $mounted = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($mounted -match 'tmpfs \/system\/etc\/security\/cacerts') { Note '证书目录上还盖着上次的临时证书（运行 -Restore 可以拿掉）' }
  return $good
}

# ---------- 恢复 ----------
function Restore-Device([string]$oldProxy) {
  Say '恢复模拟器设置…' 'Cyan'
  if ($oldProxy -and $oldProxy -ne 'null' -and $oldProxy -ne ':0') {
    Invoke-Adb @('shell', "settings put global http_proxy $oldProxy") | Out-Null
  } else {
    Invoke-Adb @('shell', 'settings put global http_proxy :0') | Out-Null
  }
  Invoke-Adb @('reverse', '--remove', "tcp:$Port") | Out-Null
  $mounted = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($mounted -match 'tmpfs \/system\/etc\/security\/cacerts') { Invoke-Root "umount $CertDir" | Out-Null }
  Invoke-Root "rm -rf $TmpDir" | Out-Null
  $p = Invoke-Adb @('shell', 'settings get global http_proxy')
  $m2 = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($script:AdbExitCode -ne 0 -or $m2 -match 'tmpfs \/system\/etc\/security\/cacerts') {
    throw '无法确认临时证书已移除。请检查模拟器连接，必要时重启模拟器并手动恢复。'
  }
  $want = if ($oldProxy -and $oldProxy -ne 'null') { $oldProxy } else { ':0' }
  if ($p -ne $want -and -not ($want -eq ':0' -and $p -eq 'null')) {
    throw '无法确认模拟器代理已恢复，请检查网络设置。'
  }
  Ok '临时证书已拿掉'
  Ok "代理已恢复（现在是：$p）"
}

# ---------- 主流程 ----------
if (-not (Test-Env)) {
  if ($Check -or $Restore) { if ($Restore -and $script:AdbExe -and (Connect-Device)) { Restore-Device '' } }
  Say '环境还没准备好，按上面的提示处理后再运行。' 'Red'
  exit 1
}
if ($Check) { Say '环境都准备好了，可以抓取。' 'Green'; exit 0 }
if ($Restore) { Restore-Device ''; exit 0 }

Say ''
Say '接下来会对模拟器做这些临时改动（结束时自动恢复）：' 'Cyan'
Say "  1. 把 mitmproxy 的证书临时盖到系统证书目录（只在内存里，重启模拟器就没了）"
Say "  2. 把模拟器的代理设为电脑上的 mitmproxy（只拦截 fate-go.jp，其他连接原样放行）"
Say "  3. 重启 FGO。你在模拟器里点进游戏、登录到主界面即可"
Say '  影响：这段时间里，装了这张证书的模拟器会信任 mitmproxy 签发的证书。不要在这段时间里用模拟器登录别的重要账号。'
if (-not $Yes) {
  $ans = Read-Host '确认开始？(y/n)'
  if ($ans -notmatch '^(y|yes|是)$') { Say '已取消，什么都没改。'; exit 0 }
}

# 只在开始抓取时加载。若系统不允许创建受管理的进程，不能退回只结束父进程的旧做法。
Add-Type -Path (Join-Path $Here 'CaptureJob.cs')
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Get-Item -LiteralPath $Out).FullName
$doneFile = Join-Path $Out 'kitsuna-capture-done.txt'
if (Test-Path -LiteralPath $doneFile) { Remove-Item -LiteralPath $doneFile }
$logFile = Join-Path $Out 'mitmproxy.log'
$oldProxy = Invoke-Adb @('shell', 'settings get global http_proxy')
$mitm = $null
$exitCode = 0
try {
  # 证书
  Test-Cancel
  $pem = Get-MitmCa
  $hash = Get-CertHash $pem
  Say "证书：$pem（$hash.0）" 'Cyan'
  Invoke-Adb @('shell', "mkdir -p $TmpDir") | Out-Null
  Invoke-Adb @('push', $pem, "$TmpDir/$hash.0") | Out-Null
  $mounted = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($mounted -notmatch 'tmpfs \/system\/etc\/security\/cacerts') {
    $mountCmd = "cp $CertDir/* $TmpDir/ && mount -t tmpfs tmpfs $CertDir && cp $TmpDir/*.0 $CertDir/ && chown root:root $CertDir/* && chmod 644 $CertDir/* && chcon u:object_r:system_file:s0 $CertDir $CertDir/*"
    $r = Invoke-Root $mountCmd
    if ($r) { Note $r }
  }
  $certCheck = Invoke-Adb @('shell', "ls $CertDir/$hash.0")
  if ($certCheck -notmatch "$hash\.0") { throw "证书没有放进去：$certCheck" }
  Ok '证书已临时放好'

  Test-Cancel
  # mitmproxy
  $mitmArgs = @('-s', (Join-Path $Here 'kitsuna_capture.py'), '--set', "kitsuna_out=$Out", '--listen-host', '127.0.0.1', '--listen-port', "$Port",
    '--allow-hosts', '(^|\.)fate-go\.jp(:\d+)?$', '--set', 'termlog_verbosity=info')
  $env:PYTHONUNBUFFERED = '1'  # 日志马上写出来，脚本才能及时看到游戏的连接
  $mitm = [KitsunaCaptureJob]::new($script:MitmExe, $mitmArgs, $logFile)
  Start-Sleep -Seconds 2
  if ($mitm.HasExited) { throw "mitmproxy 没能启动，看 $logFile.err" }
  Ok "mitmproxy 已启动（端口 $Port，日志 $logFile）"

  # 代理：adb reverse 把模拟器里的 127.0.0.1:端口 接到电脑上
  $rev = Invoke-Adb @('reverse', "tcp:$Port", "tcp:$Port")
  if ($rev -match 'error') { throw "adb reverse 失败：$rev" }
  Invoke-Adb @('shell', "settings put global http_proxy 127.0.0.1:$Port") | Out-Null
  Ok '模拟器代理已指向 mitmproxy'

  Test-Cancel
  # 重启 FGO
  Invoke-Adb @('shell', "am force-stop $Pkg") | Out-Null
  Invoke-Adb @('shell', "monkey -p $Pkg -c android.intent.category.LAUNCHER 1") | Out-Null
  Say ''
  Say '现在请到模拟器里：点进游戏，登录到主界面（看到公告或主菜单即可）。' 'Green'
  Say "抓到后会自动结束；最多等 $TimeoutMinutes 分钟。按 Ctrl+C 可以提前结束（也会自动恢复）。" 'Green'

  $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
  $sawGame = $false
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    if (Test-Path -LiteralPath $doneFile) { break }
    Test-Cancel
    if ($mitm.HasExited) { throw "mitmproxy 意外退出，看 $logFile" }
    if (-not $sawGame -and (Test-Path $logFile) -and (Select-String -Path $logFile -Pattern 'fate-go\.jp' -Quiet)) {
      $sawGame = $true
      Ok '已经看到游戏的连接经过代理，等登录…'
    }
  }
  if (Test-Path -LiteralPath $doneFile) {
    $saved = (Get-Content -LiteralPath $doneFile -Encoding UTF8 -Raw).Trim()
    Say ''
    Say "抓到了：$saved" 'Green'
    Say '下一步：打开 Kitsuna（网页版或桌面版）→ 账号页登录 →“导入或刷新日服快照”→ 选这个文件。' 'Green'
    if ($Open) { Start-Process -FilePath 'explorer.exe' -ArgumentList "/select,`"$saved`"" }
  } else {
    Say ''
    if ($sawGame) {
      Bad '看到了游戏的连接，但没等到登录数据。请确认登录到了主界面；如果游戏提示网络错误，把日志发给开发者看。'
    } else {
      Bad '没有看到游戏的连接经过代理：FGO 可能不走系统代理。请把这个结果告诉开发者（需要换成 VPN 方式）。'
    }
    Say "日志：$logFile"
    $exitCode = 2
  }
} catch [OperationCanceledException] {
  $exitCode = 3
} finally {
  try {
    if ($mitm) { $mitm.Dispose() }
  } finally {
    Restore-Device $oldProxy
  }
}
if ($exitCode -eq 3) { Say '已停止抓取，模拟器设置已恢复。' }
exit $exitCode
