# FGO 羁绊配队计算器（日服）

## 2026-12-07 · MuMu 抓取后断网，修复版本 v0.2.5

**影响范围**　使用 v0.2.4 或更早版本抓取工具的用户，包括桌面版和配合网页版使用的独立工具。单独使用网页计算不会修改模拟器代理。

**症状与原因**　模拟器显示已联网，但 FGO 无法登录，Google Play 搜索或下载失败，其他使用系统代理的应用也可能断网。现场确认 MuMu 仍指向已停止的 127.0.0.1:8080，代理连接被拒绝，直连正常，清除代理后商店恢复。旧脚本会把已有残留当作原配置写回，且只核对一个 Android 设置项。在模拟设备上复现了两种误报：写回已停止的代理仍显示成功，或旧键已清空但持久化地址仍有残留时显示成功。首次残留的触发原因尚未确定。

**[下载 v0.2.5](https://github.com/nonenicht/fgo_kitsuna/releases/tag/v0.2.5)**　新版记录原代理，识别抓取地址冲突，恢复时重复核对旧代理键和持久化地址。核对失败会报错。强制关闭或设备断开仍可能需要手动恢复。

**已经断网时**　无需卸载游戏、清除账号或重新抓取。仅下载新版不会改变旧设置。

1. 结束抓取并打开原 MuMu 实例。解压新版。
2. 默认实例双击桌面包内的 app\capture\repair-network.cmd，独立工具用户双击解压目录内的 repair-network.cmd。按提示确认。无需安装 FGO。
3. 重新打开 Google Play 和游戏。已有 JSON 可直接导入。

恢复记录按 Windows 用户、设备地址和端口保存。没有记录时，手动修复会清除与抓取地址相同的代理。如果你自行使用这个地址，请勿清除。多开或使用其他端口时见[抓取说明](tools/capture/README.md)。


[文档目录](docs/README.md) · [数学算法](docs/mathematics.md) · [最新下载](https://github.com/nonenicht/fgo_kitsuna/releases/latest) · [旧版本归档](docs/archive/README.md)

## 两个版本

| | 网页版 | Windows 桌面版 |
|---|---|---|
| 怎么用 | 打开 https://nonenicht.github.io/fgo_kitsuna/ | 到 [Releases](https://github.com/nonenicht/fgo_kitsuna/releases/latest) 下载 `Kitsuna-v版本号-windows-x64.zip`，解压后双击 `Kitsuna.exe` |
| 羁绊计算 | 有 | 有 |
| **实战计算**（验证能不能通关，找能通关的最高羁绊配队） | **暂时没有** | 有 |
| 账号（注册、导入、练度） | 有，存在浏览器里 | 有，存在本机目录 |
| 数据更新 | 打开就是最新 | 每次启动自动下载 |

> **网页版暂时不能用实战计算。** 网页版放在 GitHub Pages 上，只能放网页文件，不能运行战斗引擎。要用实战计算，必须下载桌面版。

### 什么时候要联网

- **某个关卡第一次实战计算**（桌面版）：要从 Atlas Academy 下载这一关的敌人数据；有场地效果的关卡还要下载场地 AI。下载后存在本机，以后没网也能算。没下载过又没网时，这一关显示无法加载，按未验证处理。
- **选到数据里没有预先取到编成限制的关卡**（两个版本都是）：从 Atlas 读一次编成限制，之后存在本机。
- **桌面版每次启动**：到 GitHub 检查新数据和新版本。没网就继续用本机已有的数据，不影响使用。
- 网页版打开网页本身要联网。

### 桌面版的数据更新

桌面版有两份数据：网页数据（从者、礼装、关卡）和引擎数据（战斗引擎用的 Chaldea 数据）。两份是 GitHub 同一次生成的一对，**要么一起更新，要么都不换**：只下好一份（比如网络断了、网站正在更新、新数据要求新版程序）时，两份都先不换，继续用原来那一对，下次启动再试。

### 在两个版本之间迁移账号

桌面版的账号存在本机目录，网页版的账号存在浏览器里。两边各存一份，**不会自动同步**。要换着用：

1. 在用过的一边登录，账号页点“安全导出”，得到一个 `.kitsuna` 文件（加密的）。
2. 到另一边的账号页点“选择加密备份”，选这个文件，输入原用户名和密码。没登录时恢复成一个新账号；已登录时先备份，再替换当前账号的内容。
3. 导出以后两边再改的内容不会互相带过去，也不会合并。换边前再导出一次。

导出文件里包括持有、练度、绊、礼装、冠位、各页设置和全图鉴下的改动。

### 从模拟器抓取账号

进入游戏后正常领取奖励、关闭公告，等到主界面，再回到 Kitsuna 的「账号」页。看到预览说明已抓到数据。核对区服、从者数量和待核对项。手动修改默认保留，需要采用新值时再勾选对应项。点击「先备份，再替换快照」，看到「已备份并更新账号」即导入完成。此操作仅更新 Kitsuna 本地资料，不会改动游戏账号。

**准备（只做一次）**：在 MuMu 模拟器里装好日服 FGO 并登录自己的账号，打开模拟器的 root。步骤见 [tools/capture/README.md](tools/capture/README.md)。mitmproxy 已经随程序打包，不用另装。

- **桌面版**：账号页登录 →“从模拟器抓取”→“检查环境”→“开始抓取”→ 在模拟器里点进游戏、登录到主界面。抓到后自动恢复模拟器设置，下面显示导入预览，确认后才改账号。原始文件保留在 `%LOCALAPPDATA%\FGO_Kitsuna\Captures`。
- **网页版**：网页不能直接控制模拟器。到 [Releases](https://github.com/nonenicht/fgo_kitsuna/releases/latest) 下载抓号小程序 `Kitsuna-Capture-windows-x64.zip`，解压后双击 `capture.cmd`，确认后在模拟器里登录。抓到后它会打开文件所在的文件夹；回到网页的账号页，在“导入或刷新日服快照”里选这个文件。
- 抓取期间会临时改动模拟器（临时证书和代理，只拦截 FGO 的服务器），结束、出错或停止时都会恢复。抓到的文件里是完整的登录数据，请妥善保管。

## 说明文档

|想了解的内容|入口|
|---|---|
|算法如何求解，什么时候能证明最优|[数学原理与联合搜索](docs/mathematics.md) · [羁绊公式和剪枝](docs/math-bond.md) · [手牌和伤害证明](docs/math-hands.md)|
|如何使用桌面版实战计算|[操作与结果](docs/solver-hands.md) · [最低培养](docs/training.md) · [活动点数](docs/event-points.md)|
|哪些关卡和机制有数据|[JP 覆盖范围](engine/tool/coverage.md) · [V7 实现对照](docs/V7-implementation.md) · [人工验收清单](docs/V7-acceptance.md)|
|需求与开发|[项目规则](SPEC.md) · [V7 需求](docs/FGO_Kitsuna_Solver_Spec_v7.md) · [程序结构](docs/ARCHITECTURE.md) · [开发守则](AGENTS.md)|
|版本变化|[更新记录](CHANGELOG.md) · [查看旧资料和旧安装包](docs/archive/README.md)|

**抓取已保存却一直等待**　v0.2.4 修复了 Windows 单文件代理子进程残留。桌面版和独立抓取工具都需要换用新版。已有 JSON 可以直接导入，无需重新登录游戏。详见[抓取说明](tools/capture/README.md)。

**从旧版升级**　v0.2.2 修复了同 Cost 绊 15 封顶从者可能被一起排除的问题。若以前的候选中有多名此类从者，请用新版重新计算纯羁绊和实战榜。桌面版需要下载新版程序。

## 使用

只计算羁绊时，在「配队计算」第 3 栏选择全队或指定从者。桌面版点「只算羁绊」，网页版点「计算」。桌面版的纯羁绊结果在实战区域下方。

第一次用先做这几步，设置会长期保存在本机（浏览器 / 客户端各自一份，可在“备份”页导出导入）：

1. **从者 · 绊15**：默认所有从者都持有。去掉没有的；标出绊15从者（“已到上限”不再获得羁绊，只提供夢火 +25%；“仍可获得”的照常计算）。有灵基/灵衣形态差别的从者可以指定形态。
2. **礼装**：默认所有羁绊礼装都持有且满破，按实际情况修改。助战礼装选 B 时，在这里勾选好友能借到的。
3. **冠位从者**：每个冠位职阶指定一次，之后一直沿用，随时可改。
4. **候选从者**（可选）：缩小程序可以选的从者范围。

然后在“配队计算”里选关卡（必选）、按需锁定格子（指定从者、礼装或助战位）、选模式。

**选关卡**：白纸化地球和冠位战在下拉框里；其他有可信羁绊数据的关卡（包括主线、Free、活动、幕间，一次性的和已经关闭的也在）点“🔍 搜索全部关卡”输入关键词（日文、中文都可以，关卡名、章节/活动名、地点名、编号都能搜），或者点“浏览全部关卡”按章节找。多阶段的关卡可以选阶段。

**编成限制**：关卡的规矩（只能编入某些职阶/特性、某骑必须首发、助战必须在前排或只能选 NPC、己方从者最多几骑、必须编入冠位从者等）会先满足，再在剩下的空间里算羁绊；程序替你做的安排显示在结果上方。没见过的规矩会原样显示游戏里的说明，请自己注意。

**模式**：

- **全队模式**：全队羁绊总和最大。
- **特定从者模式**：先让目标从者羁绊最多，再让其余从者的总和最多。

### 结果里的“等价”

- 只换了效果完全相同的礼装，不算另一套方案，列在“可换成”里。鼠标移到礼装名上（手机上点一下）会显示礼装卡面。
- 命中的羁绊礼装完全相同、绊15状态相同的从者，对羁绊来说完全等价（**不看 cost**）。每个格子下面的“等价从者”列出了全部可以换上的从者和 cost，点一下就换上，羁绊不变；换上后整队 cost 超出上限的、已经在队里的不能点。“还原”回到程序给的编队。

## 计算规则

按 SPEC 第 4 节：

```
羁绊 = floor( floor( 基础 × (1 + 位置加成) ) × (1 + 百分比加成) ) + 固定值
位置加成：自己在前排 +20%；助战在前排时己方全体 +4%
百分比加成：羁绊礼装（满破值，助战位的午茶 ×3）+ 每骑绊15从者 +25%
茶壶 ×2 只影响显示
```

两次取整的位置和顺序、肖像 +50 加在百分比之后，已经和实测截图对上（SPEC 第 11 节）。
以下几点还没有用实际截图核对过，如果发现和游戏不一致，请提供结算截图：
多骑绊15的 +25% 是否直接相加、助战前排 +4% 的算法、
午茶助战 ×3、冠位报酬位能否放所有羁绊礼装、大流士肖像是否只对自己生效、仍可获得羁绊的绊15从者是否也给自己 +25%。

### 纯羁绊算法

精确求解，不是近似：先把效果相同的礼装、对羁绊等价的从者合并成类，再用分支定界搜索（拉格朗日松弛估上界、按绊15人数分情况、去掉被严格支配的从者），叶子上精确枚举礼装分配和站位。
`tests/` 里用暴力穷举对拍：随机小规模用例上，最优值必须和穷举一致，每套结果都要能被独立的求值器复算出同样的分数，列出的每骑等价从者换上去分数也必须不变。

## 数据

**旧榜单请重新计算。** 旧版使用的 Atlas 批量阶段结果可能把御主经验当成羁绊。历史活动 94139009 的每骑基础值应为 1,318。按历史对照所用的账号重算，全队纯上限为 16,285。更新数据、刷新页面并重新搜索，才能反映取整和排名变化。两个冠位测试关卡的基础值经核对仍为 4,748。

- 游戏数据：[Atlas Academy](https://atlasacademy.io/)（日服 export + 关卡 API）。羁绊礼装从礼装效果自动识别，并和 SPEC 第 5 节的清单核对。礼装卡面图片也来自 Atlas Academy。
- 每阶段基础羁绊取 Chaldea `questPhaseDetails`，由 Atlas nice 阶段详情交叉核对或补全。数据缺失时暂不列出该关。编成限制优先读取已有详情，其他关卡可在选中时查询。
- 中文名：[Chaldea](https://github.com/chaldea-center/chaldea) 的数据（从者名优先用 Mooncell 的条目名）。
- 关卡搜索的日文汉字 → 简体字对照：[OpenCC](https://github.com/BYVoid/OpenCC)（Apache-2.0）的字表。
- 生成脚本：`scripts/build-data.mjs`，输出 `public/data/data.json` 和 `version.json`（不进仓库，CI 每次重新生成）。

## 本地开发

已有原始缓存及 Chaldea 数据时，可离线重建。请按本机位置调整路径。

```powershell
$env:KITSUNA_DATA = 'D:\dev\chaldea-data\dist'
npm run data -- --offline
```

该命令复用 `.cache` 和现有阶段分片。缺失的阶段会列在 `missingBondPhases`。需要改回在线构建时，在未设置 `KITSUNA_DATA` 的终端执行下方数据命令。

需要 Node.js 20 以上。

```powershell
npm install
```

```powershell
npm run data
```

```powershell
npm run dev
```

- `npm run data -- --cache`：下载的原始数据缓存在 `.cache/`，反复调试时不用重下。
- `npm test`：对拍测试（默认 300 个随机用例，`$env:SEEDS=3000; npm test` 可以跑更多）。
- `node scripts/bench.mjs`：用真实数据测速度。

### 桌面版

桌面版只用现有的语言：后台和启动器是 JavaScript（Node.js 打包成 `Kitsuna.exe`），战斗引擎是编好的 Dart 程序，窗口用 Edge 的应用模式。不需要 Rust 或 C++。结构和原理见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 第 20 节。

本机打包（需要 Node 26、编好的引擎 `D:\dev\kitsuna-engine.exe` 和 Chaldea 数据 `D:\dev\chaldea-data\dist`）。先生成新格式的网页数据，放在单独的目录，不动开发用的 `public/data`：

```powershell
$env:KITSUNA_DATA = 'D:\dev\chaldea-data\dist'; $env:KITSUNA_DATA_OUT = 'D:\fgo_kitsuna\.cache\client\site-data'; node scripts/build-data.mjs --cache
```

再打包，结果在 `release\Kitsuna\`（加 `--zip` 另外压缩成 zip）：

```powershell
$env:KITSUNA_SITE_DATA_DIR = 'D:\fgo_kitsuna\.cache\client\site-data'; node scripts/build-client.mjs
```

测试打包结果时先设 `$env:KITSUNA_HOME` 指向一个临时目录，免得动到自己真实的账号。正式发布的 zip 由 GitHub Actions 构建（`release.yml`）。

Python 版还没有做，规划见 [https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/python-plan.md](https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/python-plan.md)。

## 部署到 GitHub

1. 登录并建仓库（仓库名 `fgo_kitsuna`）：

   ```powershell
   gh auth login
   ```

   ```powershell
   git init -b main; git add -A; git commit -m "初版"; gh repo create fgo_kitsuna --public --source . --push
   ```

2. 打开 GitHub Pages，来源选 GitHub Actions（网页上：Settings → Pages → Source → GitHub Actions），或者：

   ```powershell
   gh api -X POST "repos/{owner}/fgo_kitsuna/pages" -f build_type=workflow
   ```

3. 工作流：
   - `.github/workflows/pages.yml`：推送到 main、每天北京时间 04:00、或手动运行时，下载引擎数据（Chaldea）、用同一份数据生成网页数据、跑测试、发布网页版和引擎数据。网址是 `https://<用户名>.github.io/fgo_kitsuna/`。
   - `.github/workflows/release.yml`：推送 `v` 开头的标签时构建 Windows 桌面版 zip 并发布到 Releases。发版前先把 `package.json` 的 `version` 改成和标签一致（客户端靠它判断有没有新版本）：

     ```powershell
     git tag v0.1.0; git push origin v0.1.0
     ```

注意：
- 仓库 60 天没有任何提交时，GitHub 会自动停用定时任务，需要到 Actions 页面重新启用。
- 桌面版用 Windows 自带的 Edge 开窗口（Windows 10、11 都自带）。没有 Edge 时用默认浏览器打开。
