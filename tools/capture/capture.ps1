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
  4. 结束时（包括出错、按 Ctrl+C）会尝试恢复原代理、拿掉证书、停掉 mitmproxy。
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
# Android 的旧键和持久化 host/port 可能异步变化。只读取代理字段。
$endpoint = "127.0.0.1:$Port"
$journal = Join-Path $env:LOCALAPPDATA ("FGO_Kitsuna\proxy-" + ($Device -replace '[^a-zA-Z0-9.-]', '_') + "-$Port.txt")
function Normalize-Proxy([string]$value) {
  if (!$value -or $value -eq 'null' -or $value -eq ':0') { return ':0' }
  if ($value -notmatch '^[a-zA-Z0-9._-]+:[0-9]{1,5}$') { throw '无法安全恢复此代理格式，已停止。' }
  return $value
}
function Read-Proxy {
  $raw = Invoke-Adb @('shell','settings list global')
  if ($script:AdbExitCode -ne 0 -or !$raw) { throw '无法读取 Android 代理，请检查 ADB 连接。' }
  $v = @{}
  foreach ($line in ($raw -split "\r?\n")) {
    if ($line -match '^(http_proxy|global_http_proxy_host|global_http_proxy_port|global_http_proxy_exclusion_list|global_proxy_pac_url)=(.*)$') { $v[$Matches[1]]=$Matches[2] }
  }
  if ($v.global_proxy_pac_url -or $v.global_http_proxy_exclusion_list) { throw '检测到 PAC 或代理例外列表。请先保存并关闭自定义代理后再抓取。' }
  $persist = if ($v.global_http_proxy_host) { Normalize-Proxy "$($v.global_http_proxy_host):$($v.global_http_proxy_port)" } else { ':0' }
  return @{legacy=(Normalize-Proxy $v.http_proxy);persist=$persist}
}
function Set-VerifiedProxy([string]$target) {
  $target = Normalize-Proxy $target
  for ($i=0;$i -lt 3;$i++) {
    try {
      Invoke-Adb @('shell',"settings put global http_proxy $target") | Out-Null
      if ($script:AdbExitCode -ne 0) { throw '写入失败' }
      foreach ($delay in 350,700) {
        Start-Sleep -Milliseconds $delay
        $state=Read-Proxy
        if ($state.legacy -ne $target -or $state.persist -ne $target) { throw '代理配置尚未同步' }
      }
      return
    } catch { Note "代理核对未通过：$_"; Start-Sleep -Milliseconds 450 }
  }
  throw '代理未能恢复或生效。请保持模拟器开启，运行 capture.ps1 -Restore。已抓取的 JSON 可单独导入。'
}
function Original-Proxy([switch]$Repair) {
  $state=Read-Proxy
  $values=@(@($state.legacy,$state.persist) | Where-Object { $_ -ne ':0' -and $_ -ne $endpoint } | Select-Object -Unique)
  if ($values.Count -gt 1) { throw 'Android 两处代理设置不一致，请先核对。' }
  if ($values.Count) { return $values[0] }
  if ($state.legacy -eq $endpoint -or $state.persist -eq $endpoint) {
    if (Test-Path -LiteralPath $journal) { return Normalize-Proxy ([IO.File]::ReadAllText($journal).Trim()) }
    if (!$Repair) { throw "发现抓取地址 $endpoint 已被设为系统代理。若为上次残留，请先双击 repair-network.cmd 或运行 capture.ps1 -Restore。若是自定义代理，请换抓取端口。" }
  }
  return ':0'
}
function Restore-Device([string]$oldProxy) {
  Say '恢复模拟器设置…' 'Cyan'
  $failure=$null
  try { Set-VerifiedProxy $oldProxy } catch { $failure=$_ }
  Invoke-Adb @('reverse', '--remove', "tcp:$Port") | Out-Null
  $mounted = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($mounted -match 'tmpfs \/system\/etc\/security\/cacerts') { Invoke-Root "umount $CertDir" | Out-Null }
  Invoke-Root "rm -rf $TmpDir" | Out-Null
  $p = Invoke-Adb @('shell', 'settings get global http_proxy')
  $m2 = Invoke-Adb @('shell', 'cat /proc/mounts')
  if ($script:AdbExitCode -ne 0 -or $m2 -match 'tmpfs \/system\/etc\/security\/cacerts') {
    throw '无法确认临时证书已移除。请检查模拟器连接，必要时重启模拟器并手动恢复。'
  }
  if ($failure) { throw $failure }
  $state=Read-Proxy
  if ($state.legacy -ne $oldProxy -or $state.persist -ne $oldProxy) { throw '代理再次变化，请运行 capture.ps1 -Restore。' }
  if (Test-Path -LiteralPath $journal) { Remove-Item -LiteralPath $journal }
  Ok '临时证书已拿掉'
  Ok "代理已恢复（现在是：$p）"
}

# 防止桌面版和独立工具同时覆盖同一设备的恢复记录。
$guard=[Threading.Mutex]::new($false,('Local\KitsunaCapture-'+($Device -replace '[^a-zA-Z0-9.-]','_')))
$held=$false
try {
try { $held=$guard.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
if (!$held) { throw '此设备正在抓取或恢复，请等它结束。' }
# ---------- 主流程 ----------
if ($Restore) {
  if (!$script:AdbExe -or !(Connect-Device)) { throw '请先启动模拟器并检查 ADB。' }
  Restore-Device (Original-Proxy -Repair)
  exit 0
}
if (-not (Test-Env)) {
  Say '环境还没准备好，按上面的提示处理后再运行。' 'Red'
  exit 1
}
$oldProxy = Original-Proxy
if ($Check) { Say '环境都准备好了，可以抓取。' 'Green'; exit 0 }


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
New-Item -ItemType Directory -Force -Path (Split-Path $journal) | Out-Null
[IO.File]::WriteAllText($journal,$oldProxy)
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
  Set-VerifiedProxy $endpoint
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
    Restore-Device $oldProxy
  } finally {
    if ($mitm) { $mitm.Dispose() }
  }
}
if ($exitCode -eq 3) { Say '已停止抓取，模拟器设置已恢复。' }
exit $exitCode
} finally {
  if ($held) { $guard.ReleaseMutex() }
  $guard.Dispose()
}
