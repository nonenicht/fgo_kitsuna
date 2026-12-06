# 账号导入：操作说明

把你的日服账号（从者、练度、礼装、魔术礼装、技能盘、冠位从者、羁绊）导入 Kitsuna。
全程只在你的电脑和模拟器里进行，不需要、也不会保存密码或引继码。

## 文件已保存但仍在等待

请更新到 v0.2.4 或更高版本。桌面版的文件在 `%LOCALAPPDATA%\FGO_Kitsuna\Captures`。已有 `kitsuna-account-*.json` 时，可以在账号页选择文件，核对预览后确认导入。独立工具的文件保存在它自己的 captures 目录。升级时保留旧的 captures 目录。

新版管理本次代理的全部子进程。请完整解压，保留脚本旁的 `CaptureJob.cs`。Windows PowerShell 会在本机加载它，无需安装开发工具。若系统策略阻止加载，抓取会在修改设备前停止。

## 原理（一句话）

FGO 登录时，服务器会把整个账号的数据一次发回来。抓取工具在模拟器登录游戏的那一刻把这份数据存成一个小文件，
Kitsuna 再从文件里读出配队要用的部分。和 Chaldea 的“HTTPS 抓包导入”是同一份数据。

## 第一次使用：准备（只做一次）

需要这几样（这台电脑上目前都已经装好了）：

| 东西 | 说明 |
|---|---|
| MuMu 模拟器 | 装好 FGO 日服，并且已经登录你自己的账号。手机上的账号要先用游戏里的“引き継ぎ”（数据转移）转到模拟器 |
| mitmproxy | 抓取用的代理程序。到 https://mitmproxy.org 下载 Windows 安装包，装在默认位置即可 |
| 模拟器的 root | 只在抓取时用。MuMu 5 / MuMu 12 打开方法见下 |

**打开 MuMu 的 root：** 在 PowerShell 里运行（MuMu 5 的设置界面里可能找不到这一项，用命令最省事）：

```
& 'C:\Program Files\Netease\MuMuPlayer-12.0\nx_main\MuMuManager.exe' setting -v 0 -k root_permission -val true
& 'C:\Program Files\Netease\MuMuPlayer-12.0\nx_main\MuMuManager.exe' control -v 0 restart
```

不需要打开“系统盘可写”。第一次抓取时模拟器里如果弹出“是否允许 root”，点允许。

**检查准备好没有：** 双击 `tools\capture\capture.cmd` 之前，可以先在 Kitsuna 目录运行

```
powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1 -Check
```

全部显示 `[好]` 就可以了。这一步什么都不改。

## 每次导入（约 2 分钟）

1. 打开 MuMu 模拟器。
2. 双击 `tools\capture\capture.cmd`（或运行 `powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1`）。
3. 程序会列出要临时改动的地方，输入 `y` 回车确认。
4. FGO 会自动重新启动。在模拟器里点进游戏，登录到主界面（看到公告或主菜单即可）。
5. 窗口里出现“抓到了：……json”就完成了，程序会自动把模拟器恢复原样。
6. 打开 Kitsuna → **账号** 页 → **选择账号数据文件…** → 选第 5 步的文件（在 `tools\capture\captures` 里）
   → 看预览 → 点 **保存账号并更新设置**。

之后练度有变化，重复第 1–6 步即可。

## 抓取时对模拟器做了什么

| 改动 | 什么时候恢复 |
|---|---|
| 把 mitmproxy 的证书临时“盖”在系统证书目录上（内存里，不改系统盘） | 抓取结束时拿掉；就算没拿掉，重启模拟器也会消失 |
| 把模拟器的网络代理设成电脑上的 mitmproxy，只拦截游戏服务器 `fate-go.jp`，其他连接原样放行 | 抓取结束时恢复成原来的设置 |
| 重启 FGO | — |

正常结束或手动停止时，等到脚本完成清理。若强制关闭、设备断开或出现恢复错误，请先核对设备代理和临时证书。重新连接后可执行下方命令。新版尽量恢复原普通代理。无记录时仅清除匹配的抓取地址。自定义设备和端口请在下方命令末尾追加对应的 -Device 和 -Port 参数。PAC 和例外列表需先手动保存并关闭。桌面包内的脚本位于 `app\capture\capture.ps1`，独立工具的脚本在解压目录。

```
powershell -ExecutionPolicy Bypass -File tools\capture\capture.ps1 -Restore
```

不用了想关掉 root：把上面打开 root 的命令里的 `true` 改成 `false` 运行，再重启模拟器。

## 要知道的风险

- 抓取期间，模拟器会信任 mitmproxy 签发的证书。不要在这段时间里用模拟器登录别的重要账号。不要在你的主力手机上这样做。
- Chaldea 的说明里提到，游戏的用户协议不允许模拟器等用法。是否使用由你自己判断。
- 抓到的文件只含配队要用的表（从者、礼装、羁绊、魔术礼装、技能盘、冠位、冠位统计值）和你的游戏昵称、好友码，
  不含会话、认证信息、道具、关卡记录。文件在 `tools\capture\captures`，不会进 Git 仓库。

## 用别的抓包工具也可以

Kitsuna 也能直接读“登录响应的原始正文”（JSON）。例如用模拟器里的 Reqable（Chaldea 文档里介绍的方法）抓到
`/login/top` 那条响应后，把响应正文保存成文件，在 Kitsuna 的账号页选它即可。

## 出问题时

| 现象 | 处理 |
|---|---|
| `-Check` 显示连不上模拟器 | 先打开 MuMu；多开时地址不是 `127.0.0.1:16384`，用 `-Device 127.0.0.1:16416` 这样指定 |
| 显示没有 root 权限 | 按上面的命令打开 root 并重启模拟器 |
| “没有看到游戏的连接经过代理” | 游戏没走系统代理。把窗口里的结果和 `tools\capture\captures\mitmproxy.log` 发给开发者 |
| 看到了连接但没等到登录数据 | 确认登录到了主界面。游戏提示网络错误时，同样把日志发给开发者 |

## 给开发者

- `kitsuna_capture.py`：mitmproxy 插件，认出登录响应，只保存要用的表。**插件的日志只能写英文**：在 Windows 上往 mitmproxy 日志写中文会让请求卡住。
- `capture.ps1`：自动化脚本（检查、证书、代理、重启游戏、等待、恢复）。要用带 BOM 的 UTF-8 保存，否则 Windows PowerShell 5.1 读中文会乱。变量名不分大小写，不要用和参数同名的变量。
- `selftest.mjs`：不需要模拟器的插件自检（`node tools/capture/selftest.mjs`）。
- 解析和整理：`src/account/toplogin.js`（测试 `tests/account.test.js`），命令行：`node scripts/import-account.mjs 文件 [--out 快照.json]`。
