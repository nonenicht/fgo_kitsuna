# 给 AI（和新加入的人）的工作守则

## 先读什么

1. [SPEC.md](SPEC.md)：需求和用户做过的**全部决定**。第 0 节是开发规则，第 4 节是结算规则，第 10 节是用户的回答和补充（按日期），第 11 节是还没实测的规则。
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：程序结构、数据格式、算法、怎么扩展。
3. [README.md 的“更新记录”](README.md#更新记录)：每个正式发布版改了什么。

## 必须遵守

- **有任何不确定的地方先问用户，不要自己拿主意**（SPEC 0.1）。规则、游戏机制、界面行为都算。用户的回答记进 SPEC 第 10 节（写明日期，尽量保留原话）。
- SPEC 里“已确认”的需求不要擅自改。
- 改了 `src/core/`（尤其 `optimizer.js`、`bond.js`、`input.js`）之后：`npm test` 必须通过，改优化器后跑 `SEEDS=3000 npm test`（PowerShell：`$env:SEEDS=3000; npm test`）。新约束要同时加进求值器 `evaluateLayout`、暴力穷举 `tests/brute.js` 和随机用例 `tests/gen.js`。
- 优化器求的是**精确最优**：上界必须真的是上界，剪枝和去重不能丢掉最优解。
- 用户实测数据（结算截图）和程序不一致时，先用实测数据反推（逐骑反算百分比和固定值），找到数据或规则上的原因再改，并把依据写进 SPEC。
- 界面、注释、文档都用简体中文，句子要短、直白。
- 不要提交 `.claude/`、`public/data/`、`.cache/`、`release/`（`.gitignore` 已经排除）。提交、推送、发版要用户同意。

## 常用命令

```
npm install
npm run data -- --cache     生成数据（--cache 用 .cache/ 里下载过的原始文件）
npm run dev                 本地开发（http://localhost:5173）
npm test                    测试
node scripts/bench.mjs      真实数据测速度
npx vite build              构建网页版
node scripts/build-client.mjs   打包桌面版到 release/Kitsuna/（网页数据目录用 KITSUNA_SITE_DATA_DIR，见 ARCHITECTURE 第 20 节）
```

发版：见 docs/ARCHITECTURE.md 第 12 节（改 package.json 版本 → 在 README 的“更新记录”最上面写这一版 → 推送 → 打 `v` 标签）。

## 容易踩的坑

- 在 Git Bash 里用 heredoc 生成 JS 代码时，`\\n`、`\\t` 之类会被吃掉一层反斜杠，生成的文件出现真正的换行导致语法错误。含反斜杠的代码用编辑工具或写进文件再运行。
- `src/ui/results.jsx` 的 `Plan` 里定义的小组件每次渲染都会重建，自己的 state 会丢；需要保留的状态放到 `Plan` 里。
- Preact 不会给后来插入的元素执行 `autoFocus`，要用 ref + `useEffect` 手动 `focus()`。
- Atlas 的特性列表不反映按再临改变的天地人属性（`ascensionAdd.attribute`），也不包含活动期间的特性（`traitAdd` 带 `eventId`）；两者在生成数据时分别处理（见 ARCHITECTURE 4.3）。
- 编成限制简表格式改了，要换 `src/data.js` 里的 `RESTR_KEY`，否则用户本机缓存的旧简表会被当成新的用。
- 引擎（`engine/`，Laplace）：
  - Laplace 每开一个技能、每打一回合都会自己 `pushSnapshot()`（给界面撤销用）。回溯时不能“压一次弹一次”，要弹到保存前的栈深度（见 `verifier.dart` 的 `save()` / `restore()`）。
  - 有些关卡（冠位研鑽戦等，Chaldea 数据 `laplaceUploadAllowAiQuests`）必须开 `simulateAi`，否则场地效果不生效。`startBattle` 已按名单自动开。
  - 冠位战的冠位从者要传职阶技能盘、冠位技能盘、冠位统计值、羁绊礼装格，否则只剩 ATK +1000。没传会有警告。
  - `dart run` 不能同时跑两个（会抢着编译，没有输出就退出）。后台运行引擎时标准输入要接空设备（`< /dev/null`），否则也会无声退出。
  - 改了引擎后跑 `node tool/regress.mjs`（在 `engine/` 目录）。改了网络缓存 `lib/app/api/cache.dart` 还要跑 `dart run tool/cache-regress.dart`：其他回归都用现成的缓存，测不到“第一次下载”。
  - `whenComplete` 的回调不能返回自己所在的 Future（比如 `() => map.remove(key)`，而 map 里存的就是这个 Future），否则自己等自己，永远不结束。
  - `engine/lib/` 下的 `app/`、`models/`、`packages/`、`utils/`、`generated/` 是 Chaldea 原文件。能写在 `lib/kitsuna/` 的规则不要写进去；非改不可时在 `engine/UPSTREAM.md` 记一笔原因，再跑 `node tool/upstream-diff.mjs`（本机 `D:/dev/chaldea` 要停在 `pubspec.yaml` 写的来源版本）。升级 Chaldea 也按这份清单。
- 打法审核（`engine/lib/kitsuna/hands.dart` 的 `auditPolicy`、`src/solver/playbook-verify.js`，见 ARCHITECTURE 第 21 节）：
  - 审核只决定打法栏怎么写，绝不能影响一套配置过不过关。引擎里“打不过也继续”的分支必须以 `audit != null` 为前提；改了以后跑 `node tool/hands-regress.mjs`，里面有“改坏的策略严格重放仍整体报错”的检查。
  - 重放会共用等价出法的结果，审核的逐手检查不能跟着共用：每手牌能凑的补法不同（2026-12-07 踩过）。
  - `summarize` 按对象身份记节点，`summarize` 和 `buildPolicy` 要用同一个策略对象。
  - 审核的状态摘要（`hands.dart` 的 `_digest`）只收后面真的会被读到的字段。收了没人读、但随出法变化的字段（例如 Laplace 选卡时就改的 `remainingCards`、全场递增的状态序号 `addOrder`），会让每种出法都“不同”，打法变回挑卡顺序、审核变慢（2026-12-07 踩过）。改了摘要后用两个真实样例复查，第 1–3 面都应是“随便出”。
  - 状态不同的出法要试算后面的打法（`widen`，`dry` 模式）：试算时不能记失败、不能写 `auditInfo`、不能再调 `auditBranch`，只能往 `ok` 里加出法。`hands-regress.mjs` 检查开了 `equivSeconds` 失败清单和覆盖率不变。
- 精细降配和打法审核都走本机服务，一次只能跑一个任务（第二个会 409）。新加会调用本机服务的按钮，要看 `refine-store.js` 的 `refineRunning()` 和自动降配的状态，忙时先停用。
- 联合搜索（`src/solver/`）：改了 `search.js` 后跑 `npx vitest run tests/joint.test.js`（和暴力穷举对拍，`JOINT_SEEDS=60` 跑更多用例）。上界必须是真的上界：只能在“羁绊上界超不过各档第 N 名”时跳过前排；第二个队列只能影响先后。
- 编队格子多了一种 `ownAny`（己方从者由程序选、礼装指定，ARCHITECTURE 10.8）。新写读 `cells` 的代码，要想到这种格子没有 `id`：优化器、求值器、暴力穷举、`locks.js`（`cellsOptions`、`matches`）、`projectLayouts.js`、`inventory.js`、`rearSwaps.js` 都处理了。改这些地方后跑 `npx vitest run tests/own-any.test.js`。后排分区里最优补全那位的分支不要重算重证（2026-12-07 踩过：同一套队伍证明两次，证明量翻倍）。
- 账号抓取（`tools/capture/`）：
  - mitmproxy 插件的日志只能写英文：在 Windows 上往 mitmproxy 日志里写中文，请求会卡住没有响应。
  - `CaptureJob.cs` 必须和 `capture.ps1` 一起分发。改动后在 Windows 跑 `npm test -- tests/capture-lifecycle.test.js tests/client.test.js`。
  - `capture.ps1` 要保存成带 BOM 的 UTF-8（Windows PowerShell 5.1 才能读对中文）；PowerShell 变量名不分大小写，别用和参数同名的变量（`$check` 就是 `-Check`）。
  - 抓到的账号文件在 `tools/capture/captures/`，是个人数据，已在 .gitignore 里，不要提交。
  - 桌面版的“从模拟器抓取”和单独的抓号小程序用的也是 `capture.ps1`。改了它的参数或结束方式（done 文件），要同步 `scripts/client/capture.mjs` 和测试用的 `tests/fixtures/fake-capture.mjs`。自动测试里不要碰真的模拟器。
- 桌面版（`scripts/client/`，见 ARCHITECTURE 第 20 节）：
  - 按用户 2026-12-22 的要求，应用发版和增加可选字段不改 `DATA_FORMAT`。保留既有字段含义和全部已发布的下载地址。若未来必须引入不兼容结构，先保留旧读取视图、加入转换和跨版本回归，再开放新地址。见 docs/data-updates.md。
  - 打包后源文件不在了。新加“用 `import.meta.url` 读源码文件”的地方，要像 `checkpoint.js` 的 `codeDigest()` 那样，打包时先算好再用 `define` 写进去。
  - `Kitsuna.exe` 被 `fork` 时会重新执行自己的入口，不管传了什么脚本；子进程只能靠环境变量 `KITSUNA_ROLE` 区分角色（`bootstrap.cjs`）。`app/` 里的代码是被 `require` 载入的 ES 模块，不能有顶层 await。
  - 手动测客户端时一定要设 `KITSUNA_HOME` 指向临时目录，别碰用户真实的 `%LOCALAPPDATA%\FGO_Kitsuna`（账号、断点都在里面）。`KITSUNA_NO_WINDOW=1` 不开窗口，`KITSUNA_UPDATE_BASE` 指向假的 Pages 测更新。
  - Git Bash 的 `sed -i` 会把 CRLF 文件整个改成 LF；这个仓库的很多文件是 CRLF，改文件用编辑工具。
