# 早期架构记录

> [!WARNING]
> 旧版资料，首次随 v0.2.0 收录。下文的“当前”和测速均指当时版本。请优先阅读[现行算法](../../mathematics.md)、[V7 需求](../../FGO_Kitsuna_Solver_Spec_v7.md)和[版本索引](../README.md)。

## 早期实现记录

下列第 17 至 19 节描述初版。现行站位、手牌、上界和停止条件见[数学说明](../../mathematics.md)。

## 17. 实战求解引擎：`engine/`（进行中，需求见 `docs/FGO_Kitsuna_Solver_Spec_v7.md`）

- **是什么**：把 Chaldea 的战斗模拟器 Laplace 的源码（AGPL-3.0，提交 a05e5b0）抽成不依赖 Flutter 的纯 Dart 包（包名仍叫 `chaldea`，这样原来的 `package:chaldea/...` 引用不用改）。界面相关的部分换成 `lib/kitsuna/headless.dart` 里的空壳，所有改动都标了 `// Kitsuna 修改` / `// Kitsuna 删除`。
- **数据**：Chaldea 的 `chaldea-data/dist`（`GameDataLoader.loadFromDir`），关卡阶段和 AI 从 Atlas 取，缓存在磁盘（`lib/app/api/cache.dart`）。
- **接口**（`lib/kitsuna/api.dart`）：JSON 描述关卡、队伍、魔术礼装、每回合操作。冠位战要传 `classBoard` / `grandBoard` / `grandStats` / `bondCe` / `equip3`。`startBattle` 按 Chaldea 的名单自动开简单 AI；`inputWarnings` 列出可能缺的输入。
- **命令行**（`bin/kitsuna_engine.dart`）：读一个 JSON 请求，输出 JSON。`mode` 为空时按 `turns` 逐回合执行（`"detail": true` 带上全部状态和每次攻击的伤害参数）；`verify` 验证一套队伍；`verifyBatch` 同一关卡验证多套（数据只载入一次）。可用 `dart compile exe bin/kitsuna_engine.dart -o kitsuna-engine.exe` 编成 exe（后台运行时标准输入要接空设备 `< /dev/null`，否则会无声退出）。
- **单队验证器**（`lib/kitsuna/verifier.dart`）：先找只用宝具、和手牌无关的打法（联合快筛保留完整打法，单队默认尝试精简，均独立开局重放）；找不到再逐手牌验证（凑满三张卡、50 星暴击规则、最后一面同一出卡顺序只模拟一次、弱的手牌先试）。失败时给出最接近的一次和一个过不去的手牌。回溯用 `save()` / `restore()`（Laplace 自己也会压撤销栈，见 AGENTS.md）。
- **测试**：`bin/probe.dart`（Chaldea 原有的 4 个战斗测试，确认抽出来的引擎和原版一致）；`node tool/regress.mjs`（`test/cases/` 里的固定用例）。
- **还没做**：联合组队搜索（按羁绊上界从高到低取候选、用验证器判断能不能过、找到后只看更好的）、账户、界面接入、打包进客户端。

## 18. 账号导入：`src/account/`、`tools/capture/`

- **数据从哪来**：FGO 登录时服务器返回整个账号的数据（日服 `login/top` 响应，Chaldea 的“HTTPS 抓包导入”用的就是它）。表名和字段参照 Chaldea 的 `mst_data.dart` / `mst_tables.dart` / `import_https_page.dart`。
- **抓取**（`tools/capture/`，操作说明在那里的 README）：`capture.ps1` 用 adb + root 把 mitmproxy 的证书用 tmpfs 临时盖在 `/system/etc/security/cacerts` 上（不改系统盘），把模拟器全局代理指向电脑上的 mitmproxy（`adb reverse`，只拦截 `fate-go.jp`），重启 FGO；插件 `kitsuna_capture.py` 认出登录响应后只保存要用的表（`KEEP_TABLES`），结束时一定恢复代理和证书。`selftest.mjs` 不需要模拟器就能测插件。
- **整理**（`src/account/toplogin.js`，浏览器和 Node 通用）：`readLoginFile`（抓取文件或原始响应正文）→ `buildAccount`（账号快照，格式见文件开头）→ `applyAccount`（写入 Kitsuna 设置：持有、满破、绊15、冠位）/ `engineServant`（转成引擎的出击设定）。要点：
  - 从者和礼装都在 `userSvt`/`userSvtStorage` 里，用 data.json 区分；同一骑有多份时取冠位指定的那份，否则按 Chaldea 的顺序（等级、技能和、先拿到的）。
  - 羁绊上限 = 10 + 用过的夢火（玛修 5 +）；绊15 且到上限 → bond15=1，绊15 没到上限 → 2；不到 15 就到上限的只给警告（Kitsuna 还表示不了）。
  - 冠位：`userSvtGrand` 的冠位图 10001–10007 是七个基本职阶，10008–10011 是 EX 的四个位子（哪个位子都能放任何 EX 职阶）。Kitsuna 的冠位键和冠位技能盘都按从者职阶定（技能盘与 Laplace 的 `getGrandClassBoard` 一致），同组按冠位图先后分第 1、2 骑。`script.equipTarget2SkillChange` 是羁绊礼装格的“开局 NP 50%”。
  - 冠位统计值：用 `userClassStatistics`（每行 classId、type、value）；旧文件没有这张表时按账号估算（与游戏值对照过，基本一致）。传给引擎时传全部职阶（`grandStats: { byClass }`），因为技能盘条件可能按多个职阶合计。
- **保存**：`src/account/store.js`，IndexedDB（和数据缓存同一个库），键 `fgo-kitsuna:account`。命令行：`node scripts/import-account.mjs 文件 [--out 快照.json]`。
- **测试**：`tests/account.test.js`（自带小数据，不依赖 public/data）。

## 19. 联合搜索：`src/solver/`（第一版，进行中）

目标（v7 第 9 节）：在能通关的配队里找羁绊最高的，按培养档（当前配置 / T1 基础 / T1 额外 / 高投入）分别出前 N 名。命令行：`node scripts/solve.mjs --quest 关卡id --account 账号文件 [--budget 分钟] [--workers n] [--out 结果.json]`。

- **分工**：只有前排三骑（含助战）、他们的礼装和魔术礼装参与战斗；后排只影响羁绊，交给原来的羁绊优化器（`src/core/optimizer.js`）补全。战斗验证交给引擎的常驻进程（`engine.js` 的 `EnginePool`，`kitsuna-engine --serve`）。
- **羁绊上界**（`search.js` 的 `bondOf`）：把前排的一部分固定（`cells` 里锁定，礼装 `auto`），其余交给优化器，得到的最高羁绊就是所有补全方式的上界；前排全部固定时是精确值。按上界做最大堆的分支定界，子节点先借父节点的上界，轮到它时才算（懒计算）。冠位战前排至少一骑冠位：助战在前排就满足（冠位战的助战按冠位从者算），否则前排三骑里必须有己方冠位。
- **当前实现和实测**见 [联合搜索更新](solver-joint-v2.md)。前排按羁绊上界、伤害估计和已通过队的邻近组合交错取出。羁绊计算放后台线程，战斗进程按空闲情况领取任务。
- **培养档**累积开放。实际输入完全相同的档位可共用验证。更高预设失败不会排除低档。榜单保留原样通过的配置和培养差额。
- **证明**按档按名次合并已知分数、未展开上界和已展开但未验证完的前排。宝具快筛失败、超时和截止时仍在运行的任务保留为未决。相同分数不保证列全。
- **分段证明**由引擎握手声明支持。第二阶段的 `proveNp` 调用 `engine/lib/kitsuna/np_proof.dart`，按路径恢复固定队伍的深度优先遍历。只有覆盖相关配置的穷尽结果才会降低 `npUpper`。一般上界不使用这种排除。进度提示由 `milestones.js` 按榜、档、目标名次去重。默认不限时，达到目标、无更多任务或用户停止时返回榜单。
- **复核**用 `scripts/audit-grand.mjs` 重新组装冠位战输入并检查输出动作和羁绊。修改引擎后重新编译，运行 `engine/tool/regress.mjs` 和 `engine/tool/replay-regress.mjs`。修改联合搜索后运行 `tests/joint.test.js`。
- **输入**由 `locks.js` 合并六格，`supportConfig.js` 解析助战练度，`supportLayouts.js` 按突破状态和指定候选拆分礼装分支。每个分支都可参与两个站位的竞争。实际技能与宝具按编队顺序重放。
- **本机入口**由 Vite 开发服务器的 `scripts/local-solver.mjs` 接收同源回环请求。一次计算使用独立进程，结束或断开连接时清理。命令行与页面共用 `jointSearch`。切勿把该开发服务器暴露到公网。
- **已知限制**包括后排被动、换人、逐手牌验证和自动枚举己方战斗礼装。可手动指定战斗礼装。参见联合搜索更新。
