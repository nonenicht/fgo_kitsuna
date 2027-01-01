# 开发者文档：程序结构与逻辑

### 2026-12-14　日服同期羁绊

网页数据格式 6。构建和桌面补检都从 Chaldea 的 events 分片提取 `campaigns.target = questFriendship`，不依赖活动名、地图名或从者编号。日服时间使用 Unix 秒，结束秒包括在内。目标为空表示不限定从者。关卡精确阶段优先于整关，整关优先于通配 0。另有限定或排除时不能把通配当成所有关卡都适用。已结束的关卡只用主活动。

乘算值减去 1000 转为千分比，加算值直接使用。按每骑每种再临合并，主活动和同期同一 `OnlyMaxFuncGroupId` 只补正差额 `max(0, 同期组内最大值 − 主活动该组值)`，其余已知独立来源相加。全队项和兑换选择仍单算。归并结果作为 `eventSelf` 进入现有羁绊公式，不能在取整后再加一次。实际编成、上界和排名共用这份输入。

零倍率不得直接用技能说明中的数字填补。若说明明确同开取高，同一主活动有同名、说明正文相同的正常自身技能，且同期全关卡名单与唯一数值相符，才还原主活动值。重叠期代发只算一次。见[小龙活动公告](https://news.fate-go.jp/2025/my_little_dragon/)与[巡灵公告](https://news.fate-go.jp/2025/feasts_newyear_cp/)。另有[临时补发](https://news.fate-go.jp/2025/0108emno/)的无分组记录。两次全关同倍率发放的短期名单若严格包含长期名单，重叠部分暂按一次并提示。此项为保守推断，不能从名单证明所有活动都不叠加。未知脚本提示待确认，不按无条件奖励计算。

客户端按小时复检，规则本身到点生效。开算时将当前区间的起点记为 `bondAsOf`，传给后台线程、断点及手动核验。区间或版本变化提示重算，不把两个时段的排名或上界混用。

2026-12-11 · 旧搜索（`search.js` 的 `jointSearch`）删掉了多面分支（SPEC 第 10 节 2026-12-11）。普通多面本早已走新实战计算（第 22 节），APP 走不到那段代码。旧搜索现在只管冠位战和单面本，行为不变；试伤读出多面就报错“旧搜索只支持单面关卡”。删掉的模块：`waveTeams.js`（各面分工）、`relay.js`（队友轮转）、`checkQueue.js`（多面复核排队）、`engine/tool/adaptive-smoke.mjs`。`search.js` 里一起删掉的：多面实战的封组（`seal`、`replayWinner`）、组内调度（`practicalSchedule.js` 的 `scheduler`）、组内重排和换礼装、纯宝具分支和联合打法、位置变体、“转手动”（`fastCertificateOnly`、`manualDepth`、S1 累计 60 秒）、`practicalTargetRank` / `practicalScope` / `expandPool`。清场记录和手动复核（`routeStore`）照旧给冠位战和单面本用。下面各节提到这些的地方是历史记录。

2026-12-11 · 接着删掉多面分支留下的无用代码。`dispatch.js` 整个删了。`practicalSchedule.js` 只留 `workerCount`、`mergeListeners`；`depth.js` 只留 `margin`、`bondTracker`；`family.js` 只留 `reviewKey`、`challengeBank`（组内重排 `replans` 等删了）；`teamPlans.js` 删了 `combinePlans`。引擎 `simple.dart` 删了“转手动”（`fastCertificateOnly` → `manualDepth`）和多面拼接（请求里的 `teamPlans`）。`certifyHands` 的输入键给 `teamPlans` 留了 null 占位，旧断点照样对得上。

2026-12-09 · [共享配队离线调参与验收](math-ranking-fit.md)。按活动分组交叉验证，最终参数方案为 manual。仅更新本地源码和文档。

2026-12-09 · [宝具补刀、技能再开与搭档轮转](math-mixed-partners.md)。按逐敌缺口比较给星、双宝具、减冷却和允许的御主礼装。保留首批提名，新增独立轮转和离线评估。只更新本地源码，未发版。

2026-12-09 · [榜首剪枝、按最终打法奖励、加密续算和普通卡预筛](math-search-feedback.md)。本次仅更新源码，相关旧规则以此为准。升级后请新开搜索。

2026-12-09 · [单怪普通卡清面、主力分档、搭档候补与零回收模型](math-card-waves.md) · [次数效果表](card-count-table.md)。相关旧规则以本次更新为准。仅更新源码。


2026-12-09 · 本地源码第二轮调度更新。按三人组分位和等待安排短试，按成功路线逐面余量与真实断点进度集中复核。常规深入窗口最多三件御主礼装，保留积压中的新组机会。新增跨页三人组查询、羁绊提升归因和四类引擎时间。详见[数学说明、诊断与边界](adaptive-depth.md)。

2026-12-09 · review.8 后的本地源码更新。多面实战按逐面资源缺口、减冷却后的再次施放和实际引擎耗时安排换衣、重排、分层复核及新组三类工作。积压时保留新方向试跑，超时可转人工。评分只影响顺序，入榜仍要求独立验证。详见[七项调度更新与数学说明](math-review8-update.md)。

## 战斗榜与活动周回联动

`src/planner/useLinked.js` 读取活动输入和本轮战斗快照。选择同步时，首队出现后才启动独立的 `linked-worker.js`，避免在试伤时复制数据和加载求解器。`linked-session.js` 接收新队、保留历史、轮流发出各队核验请求。战斗搜索从不等待这些 Promise。切换活动设置重建活动线程，不复用过期证书。

`linked-plan.js` 先解均值局数下界，再生成同局数排程。`linked-slots.js` 尝试改变空位分布和兑换时机。`linked-check.js` 计算实际出击配置并覆盖各段，候选通过与原战斗共用的 `solver/proofPlan.js` 检查。`linked-audit.js` 复算掉落、库存、兑换、奖励、满破和需求。`linked-run.js` 同时要求模型和实际战斗核验通过。

桌面本机服务 `POST /__client/linked` 只接受同源的核验、重找与停止指令。`scripts/client/linked-engine.mjs` 管理独立低优先级引擎，按需启动、空闲释放。主搜索开始或内存不足时退让。停止或内存不足不记为战斗失败，原请求在继续时重发。战斗暂停保留已排入的活动任务，活动暂停则中止在途核验并保留已核验记录。重新启动 App 不恢复本轮联动线程。

### 搜索目标和共用计算（2026-12-19）

- `linkActivity` 关闭时沿用普通搜索。旧设置开着时仍为两榜联动。仅在同时开启 `activityFirst` 的可联动关卡使用活动优先。先合并锁定并证明平均掉落下的局数下界 N。活动设置与搜索使用同一份开算快照。局数未证明时暂停，不拿临时局数排名。
- 没有从者掉落效果、库存不会变化且六格都能不用掉落礼装时，在相同 N 上尝试零加成排程并复算。若成立且普通搜索范围相同，直接沿用普通队列。单张礼装有时足以减少局数，不能凭库存张数跳过。按原前排重排后排时需要复核允许范围、持有、Cost、锁定和总羁绊，前排实际礼装、等级或突破变化时重新验证。缓存只属于一支队伍和一次计算。
- 活动优先的独立路径复用读本、试伤、三人提名和试跑。通过基准的路线由 `verifiedBond.activityCandidates` 还原允许的助战身份和外观。跳过普通榜的羁绊上界、参考线、入榜核验和名次限制。基准路线本身没有证书，不能作通关记录。普通搜索不启动这个分支。
- `priority.js` 只用预估的累计羁绊决定先核验哪种助战身份，尽早轮到另一排。一部分阶段通过后，若其余阶段的掉落礼装有机会放进后排，就借用这次刚核过的前排重算后排。逐格核对库存、Cost、形态和实际礼装，不增加战斗请求。多个身份可选时通常在卡住后轮换。库存不变时，若原定下次重试的前排更适合输出，且固定局数重排能让它全程覆盖、累计羁绊仍高于其他身份预估值，就提前使用这次重试。两次仍无进展则保留待核验。能推进的阶段继续核验。继续核验可重试剩余路线。首个全程可行的身份会返回，未穷举每个身份的最优值。排名只用已核验的计划。同一三人多种形态只占一个名次，其他已通过的方案仍可展开。
- 活动规划给同一前排的多个礼装方案定价时，按空格、锁定、助战礼装与突破等重用后排求解结果。战斗引擎的 `BuffTypeIndex` 只索引数据表中每种效果属于哪些动作。每次运行仍检查当前数值、触发条件、次数、顺序、特性和血量，数据表更换后重建索引。详见 `engine/UPSTREAM.md`。

两榜联动中的活动核验仍给普通搜索让路。独立的活动优先没有普通榜要保护，核验进程按正常优先级运行。内存不足时借主引擎，不再受普通联动的五分之一限额。活动优先刚遇到内存压力时，若空闲内存仅略高于独立核验启动线，跨一个内存检查周期再次达标后才切回独立核验。其间照常借用主引擎，多富余一台引擎的空间或主搜索结束就直接按原启动线判断。单引擎下，当另有核验排队、当前队还有多段未核验，或刚完成的固定打法核验未通过时，最多连续处理六份，其间给下一份请求预留 120 毫秒。末段未过也能接着换卡或调技能。末段成功且无其他排队、到期或本批完成就让回试跑。已有进展的核验可以提前。若覆盖局数不变且连续两次实际核验未过，按普通顺序排队，恢复进展后重新优先。每四次仍按到达顺序取一次，不丢弃重试。保留内存下限、单次在途请求限制和取消逻辑。

### 三人组的粗筛与细算

御主礼装的自动名单与恢复默认共用 `refineSelection.defaultCodeIds`。自选不受默认名单变动影响。一次读本中，`teamAssessor` 按宝具颜色预计算礼装倍率。对同一三人组，在同一面、相同出手顺序和技能重开条件下，单宝具按非负倍率分出足够的那一段，多宝具逐件按各自颜色相加。充能粗筛先按每个人的缺口抵扣群充，再检查剩余单充。细算只在同一分工内复用目标、数值、次序均相同且不减冷却的充能结果。选中时保留真实礼装与技能编号。实战核验继续区分礼装，不跨礼装复用失败结论。

`questTeams.teamStream` 默认仍能列出所有计分行。实战队列启用 `viableOnly`，把原先在排完技能后才检查的 `ok` 条件提到排技能之前。检查用到的只有试伤、分工、队友和各件御主礼装的资源。按相同减冷却量复用技能次数，沿用各从者原有的充能累加顺序。每种分工的宝具回收、队友宝具充能及每件御主礼装的充能与增伤仍分开计算。任一礼装成立就完整评分，包含那些仍可能在细账里胜出的其他礼装。原始分工条数单独累计。没有增加新的伤害门槛。

三人组仍按固定次序生成，按批提交，和战斗验证同时进行。忙闲时机改变时，实际试到队伍的顺序仍可能不同。比较两版时应同时看相同输入下的候选及评分、固定引擎请求的结果和限时榜单，不能只比第一个出解者。

### 三种模式之间的试伤复用

桌面版的本机服务在内存中保留最近一轮已完成试伤的结果，最多 8 MiB。只接受正在运行的主搜索子进程给出的记录。换账号、换关或版本更改就不再传入，退出 App 即释放。不会写进账号备份、断点或网页响应。

`scripts/probe-reuse.mjs` 用本轮引擎、数据、关卡和场地摘要确认来源，再逐条比较发给引擎的请求。只记成功且无部分错误的 `probe` 和 `probePair`。换形态、配置、队员顺序、阈值或效果时，变化的请求仍由引擎执行。缺少摘要就走原流程。搭档选择、分工、剪枝、实战核验和活动目标每轮重新决定。不会从试伤复用中取通关结论。

## review.7 之后的多面调度

（旧搜索里的多面调度已在 2026-12-11 删除，见文首。下面的读本、经验候选和礼装规则仍给新实战计算和单面本用。）

读本（SPEC 第 10 节 2026-12-09；现在是新实战计算的第一步，见第 22 节）：`src/solver/questRead.js` 的 `readQuest({waves, roster})` 只用每面血量和单人试伤，给出每一面的形状、难易、合格出手者、可选打法，以及关键面和“谁打哪一面”的骨架；`describeReading` 写成中文。`tools/learning/read-quests.mjs` 把全部三面 90++ 本读一遍，报告在 `.cache/learning/quest-reading.md`。

离线调参（第四阶段，SPEC 第 10 节 2026-12-09）：`tools/learning/fetch-shared.mjs` 抓 90++ 关卡的 Laplace 共享配队，`build-dataset.mjs` 按用户规则筛选、记特征、按活动分训练 / 验证 / 测试，`probe-roster.mjs` 按调参基准给账号五星试伤，`evaluate.mjs <代码根目录> driver|grid|partner|cycle|share <split>` 评估搜索次序。数据都在不提交的 `.cache/learning/`。排序参数集中在 `experience.js` 的 `TUNE` 和 `CARD_QUOTA`，评估时用 `o.tuning` 覆盖。

主力和搭档的先后见 `src/solver/experience.js`（SPEC 第 10 节 2026-12-09）：`driverTier`（能力档）、`driverClass`（克制、宝具特攻、技能特攻的组合）、`driverQueue`（分层、按时间放开、4:2:1:1 交错）、`partnerOrder`（各方向代表在前，其余按星级）。`experiencePages` 用 `o.driverYield`（`search.js` 记的每位主力最好成绩）决定开新主力还是往深处扫，用 `o.elapsed` 决定放开哪一层。技能特攻来自引擎试伤的 `matchup[面][敌人].skillSpecial`（千分比，威力括号里只对这个敌人生效的部分）。

魔术礼装按缺口挑选见 `src/solver/gearRules.js`（SPEC 第 10 节 2026-12-09）：`gearPlan` 判断这一套分工的缺口能不能靠换礼装补上并排先后，`gearGate` / `gearAllowed` 按“三人组 + 分工”记录结论。原来 `search.js` 的多面分支在逐面试跑没找到、复核反例、组内重排没找到这三处更新它，`dispatch.js` 和 `depth.js` 挑选组内任务时跳过补不上的换礼装尝试；这些调用随多面分支在 2026-12-11 删除。

（历史，2026-12-11 前）阅读顺序为 practicalSchedule.js（额度与调度）、search.js（派发和复核）、family.js 与 temporal.js（技能时序）、requestTiming.js 与 engine.js（实际开工计时）、scripts/local-solver-worker.mjs（进程与堆保护）。见 [数学说明和故障分析](math-review7-update.md)。

## 三人组、实测反馈与复核（review.4）

- （历史：seal、replayWinner 随多面分支在 2026-12-11 删除。）search.js 将分组、验证、排名分开。rosterKey 是有重数的三人集合。seal 在独立验证通过并记录结果后冻结该组，清理待处理队列和时序规划。replayWinner 只移植已验证策略。精确战斗输入相同才能直接共用通过结论。否则只在新输入重放成功后计分。组内停止不外推给其他组合。
- family.js 的 reviewKey 保留技能及卡牌数组顺序，归一对象字段顺序、默认敌方位置和默认三卡位置。简单验证以 hintPlan 为准。正在审核的任务共享回调。未决移交手动，不产生负证明。challengeBank 在本轮保留有限反例，同站位可以共享提示。simple.dart 重新生成真实可达发牌，按新状态选择合法动作。扩大牌库失败要在真实路径重现才允许提前否决。
- wave_search.dart 与 simple.dart 输出资源快照。resourceOrder.js、temporal.js 和 experience.js 分别用于礼装分配、时序和换人（family.js 的组内重排 2026-12-11 删了）。设缺口为 g、预计新增有效资源为 d。对正缺口，边际贡献以 min(1,max(0,d)/g) 为基础，跨过阈值再加 1。换队友允许负贡献。对伤害按敌人分别计算，结合卡色和两名队友乘区。对减冷却考虑受益人的技能是否能再次释放。充能、星数和冷却按已安排的御主技能更新。不同路径的反馈只决定先试谁，不会拼接为通过见证。
- 快照是某次失败的观测，无法分离所有旧增益、敌方行动或随机因素。若没有可用快照，沿用估计。独立重放和覆盖门槛不受排序影响。实用搜索不承诺枚举所有模板或达到全局最优。
- 回归入口为 tests/joint.test.js、tests/family.test.js、tests/resource-order.test.js 和 engine/tool/deficit-regress.mjs。

## 本机技能分支（review.3）

引擎把选择条件与效果目标分开传出。ptOne 是选中者，ptOneOther 是除选中者外的成员。margins.js 的支援和试伤粗排各取一个代表分支，保留完整 variants。temporal.js 按技能槽建模，每次从合法目标和候选按钮生成动作，只施加该分支与公共效果。若同槽有多个分支，去重键保留选择历史，禁止直接交换顺序。估算无法判定的条件交给真实引擎。

wave_search.dart 对明确提供的 choice 和 tdChoice 做精确匹配。省略时在当前预算内尝试备选。建议路线仍需独立复核。相关回归见 tests/branch-skills.test.js、engine/tool/branch-regress.mjs 和 choices-regress.mjs。

## 本机实战与当前适用范围

`src/account` 将导入快照、手动覆盖和培养限制投影到两页。Windows 通过本地服务保存加密档案。静态网页使用浏览器存储。实战依赖本地 worker，发布版静态页面不运行 Dart。

`scripts/local-solver-worker.mjs` 固定本次输入。搜索过程见 [实战说明](solver-hands.md)。`inventory.js` 为己方礼装实体分配内部编号，助战独立。编队里锁定的己方礼装按填的突破和等级另编一张虚拟副本，账号里有同名的就占用一张。`projectLayouts.js` 逐步固定成员、装备和羁绊形态，对剩余分支重求放宽上界。`appearances.js` 按战斗外观继续展开。`training.js` 与 `refineTraining.js` 分别处理培养候选和单条降配。完整六槽传至引擎。后排影响不能仅靠扫描技能名排除。

`checkpoint.js` 用本机密钥和 AES-GCM 保存见证及战斗游标，恢复时校验范围、重建外层队列。`requestTiming.js` 仅按实际派发记录并行请求耗时。关卡数据来源及未知处理见 [覆盖说明](../engine/tool/coverage.md)。旧版算法和测速文档仅描述对应版本。

这份文档写给接手这个项目的人或 AI：读完应该能知道每个文件做什么、数据从哪来、算法为什么是对的、要改东西从哪里下手。

- 用户怎么用：[README.md](../README.md)
- 需求、规则、用户做过的每个决定（**改规则前必须先看**）：[SPEC.md](../SPEC.md)，尤其第 4 节（结算规则）、第 10 节（用户的回答和补充）、第 11 节（待实测的规则）
- 每个正式发布版改了什么：[README.md 的“更新记录”](../README.md#更新记录)
- 给 AI 的工作守则：[AGENTS.md](../AGENTS.md)
- Python 版规划（还没写代码）：[https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/python-plan.md](https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/python-plan.md)

---

## 1. 一句话

日服 FGO 羁绊配队计算器：给定关卡、cost 上限和用户的持有情况，**精确**求出羁绊收益最高的前 N 套编队（谁上场、谁站前排、每骑带什么羁绊礼装、助战带什么礼装）。网页版（GitHub Pages）和 Windows 桌面版（第 20 节）共用同一套前端代码和同一份每天自动更新的数据。网页版只做羁绊计算；桌面版另有实战计算。

## 2. 目录

```
scripts/build-data.mjs     生成数据：Atlas Academy + Chaldea + OpenCC → public/data/data.json、version.json
scripts/bench.mjs          用真实数据测速度
src/core/                  纯计算，不依赖界面，Node 和浏览器（Web Worker）里都能跑
  bond.js                  结算公式、礼装效果、独立求值器 evaluateLayout
  input.js                 用户设置 + 数据 → 优化器输入（含关卡编成限制的处理）
  optimizer.js             分支定界优化器
  quest.js                 关卡编成限制简表、关卡阶段
  search.js                关卡关键词搜索（日文/中文归一）
  worker.js                Web Worker 入口：收输入、跑 optimize、回结果
src/data.js                数据加载、客户端缓存（IndexedDB）、检查数据/程序更新、现场取编成限制
src/store.js               用户设置（localStorage）
src/app.jsx                外壳、各页面切换、“配队计算”页
src/ui/                    界面组件
  common.jsx               名字、礼装卡面预览 CEName、从者列表、选择弹窗
  team.jsx                 关卡选择（常用下拉框 + 搜索/浏览）、6 格编队
  quests.jsx               全部关卡的浏览/搜索窗口
  results.jsx              结果：每套方案、等价从者自由替换、礼装替代
  settings.jsx             从者·绊15、礼装、冠位从者、候选从者、备份
scripts/client/            Windows 桌面版：启动器、本机服务、数据自动更新（第 20 节）
scripts/build-client.mjs   生成桌面版文件夹 release/Kitsuna/
scripts/fetch-engine-data.mjs  下载完整 Chaldea 数据（引擎数据）
src/dataFormat.js          data.json 的格式版本 DATA_FORMAT
tests/                     vitest：暴力穷举对拍
.github/workflows/         pages.yml（每小时检查上游，有更新才重新生成数据并发布网页版和引擎数据）、release.yml（打标签构建桌面版 zip）
docs/                      本文档、Python 规划
SPEC.md                    需求与全部决定
```

不进仓库的：`node_modules/`、`dist/`、`release/`（打包出的桌面版）、`.cache/`（下载的原始数据）、`public/data/`（生成的数据，CI 每次重新生成）、`.claude/`（Claude 本机调试配置）。

## 3. 数据流总览

```
Atlas Academy（游戏数据、关卡、图片） ┐
Chaldea（中文名）                      ├─ scripts/build-data.mjs ─→ public/data/data.json + version.json
OpenCC（日文汉字→简体字表）            ┘            （GitHub Actions 每小时多次检查，上游有更新才重新生成，发布到 GitHub Pages）

网页版：打开就读同站点的 data/data.json
客户端：先用本机缓存（IndexedDB）或 exe 里自带的数据启动，再去 Pages 比 version.json，有新的就下载替换

用户设置（localStorage） + data.json + 当前关卡的编成限制
   └─ input.js buildInput ─→ inp（优化器输入）
        └─ worker.js → optimizer.js optimize ─→ 前 N 套方案（具体编队 + 等价替换信息）
             └─ results.jsx 显示；用户可以换等价从者，bond.js evaluateLayout 现场复算
```

## 4. 数据生成：`scripts/build-data.mjs`

运行：`npm run data`（全部重新下载）或 `npm run data -- --cache`（优先用 `.cache/` 里下载过的原始文件，开发时用）。约 1–2 分钟。

### 4.1 来源

| 内容 | 来源 |
| --- | --- |
| 从者、礼装、战争（章节/活动）和关卡列表 | Atlas `export/JP/nice_servant.json`、`basic_servant.json`、`nice_equip.json`、`nice_war.json` |
| 每个关卡阶段的基础羁绊 | Chaldea `questPhaseDetails.*.json`，按 `questId` 和 `phase` 匹配 |
| 编成限制、补缺及核对羁绊 | Atlas `/nice/JP/quest/{id}/{phase}` 的阶段详情 |
| 特性的英文名（中文名缺的时候用） | Atlas `export/JP/nice_trait.json` |
| 中文名 | Chaldea `data.chaldea.center` 的 `mappingData.*.json`（从者、礼装、关卡、章节、地点、活动、特性）和 `wiki.servants.*.json`（Mooncell 条目名） |
| 日文汉字→简体字 | OpenCC `JPShinjitaiCharacters.txt`（新字体→繁体）+ `TSCharacters.txt`（繁体→简体） |
| 礼装卡面 | 不下载，界面直接用 Atlas 图片地址 `static.atlasacademy.io/JP/CharaGraph/{id}/{id}a.png`（脚本会校验所有礼装都符合这个规律，例外的写进 `ce.img`） |

### 4.2 羁绊礼装（`buildCEs`）

从礼装技能里找 `funcType = servantFriendshipUp` 的效果：

- `RateCount` → 百分比（千分之一），`AddCount` → 固定值；
- `funcTargetType`：`ptFull` → 全队，`self` → 只给装备者；
- 条件：`overWriteTvalsList` 是若干“与”组、组间“或”；没有的话 `functvals` 是“或”；
- 带 `EventId` 的是活动限定，排除；
- `condLimitCount >= 4` 的是满破效果；
- 午茶（图鉴号 910）在助战位 ×3，数据里没有，写死（SPEC 3.3）。

识别结果和 SPEC 第 5 节的清单核对，缺了会写进 `warnings`。所有出现在礼装条件里的特性叫“相关特性”（`relevantTraits`）。

### 4.3 从者与形态（`buildServants`）

- **形态**：再临 0–4 和带名字的灵衣，各自的特性 = Atlas `ascensionAdd.individuality`（没有就用基础特性）+ 永久追加特性（`traitAdd` 里无 `eventId`、`condType = none` 的；`limitCount = -1` 对所有再临，否则只对那一阶段）。
- **天地人属性随再临改变**：`ascensionAdd.attribute`（例如 Ｕ－オルガマリー 第 3 阶段起是“人”）。Atlas 的特性列表不跟着改，脚本自己把形态里的属性特性（200 天/201 地/202 人/203 星/204 兽）换掉。这是用户实测确认过的（SPEC 10.z 第 14 条）。
- 按“相关特性”的投影把形态合并（例如再临 0–2 和某灵衣对羁绊礼装完全一样，就合成一个形态，标签“再临0–2 / 灵衣：…”）。
- `traits`：从者全部特性（基础 + 永久追加 + 所有形态的并集），用来判断编成限制、冠位职阶等。
- `evTraits`：活动期间追加的特性（`traitAdd` 带 `eventId`），**只**用来判断活动关卡的编成限制（如“西洋限定”），不参与羁绊礼装条件。

### 4.4 关卡（`buildQuests`）

1. `scripts/phase-bonds.mjs` 读取阶段详情。Chaldea 已有记录省略 `bond` 表示零。整条记录缺失时用 Atlas nice 详情补全。两份数值冲突或编号错位时停止构建。Atlas basic 批量结果曾把 `exp` 复制到 `bond`，禁止用它补缺。
2. 需要单独取详细数据的阶段：白纸化地球（war 401，40 AP，可重复）、冠位研鑽戦（war 8396–8412）、活动 90+ 与 90++ 周回的各阶段、**现在开放且可反复打的关卡**的最后一个阶段、Chaldea 缺失的阶段。脚本可直接复用 `KITSUNA_CACHE` 引擎目录和 `KITSUNA_QUEST_CACHE` 阶段目录。使用缓存时也核对已缓存的其他详情。详细数据里取编成限制，用 `src/core/quest.js` 的 `summarizeRestrictions` 整理成简表放进 `q.r[阶段]`。
3. 每个关卡只收羁绊大于 0 的阶段（`ph: [[阶段, 羁绊], …]`），一个都没有的关卡不收（约 1400 个）。
4. 白纸化地球、冠位研鑽戦标上 `kind`（`'ordeal'` / `'grand'`），保留原来的分组和 `allow`、`grand` 字段；同名关卡也按原始 ID 单独收录，保留各自的开放时间、道具要求和阶段。
5. 章节（war）、地点（spot）的日文名和中文名单独成表。

离线构建使用 `node scripts/build-data.mjs --offline`。可设置 `KITSUNA_DATA` 指向已有 dist。分片按精简 JSON 对照版本清单的 `minHash`。`KITSUNA_DATA_OUT` 可指定独立输出目录。整条阶段记录缺失且没有可信补充时，把编号写入 `missingBondPhases` 并跳过该关，避免错误地把早期阶段当作最终阶段。

本地版本 `1c5b680d52df` 收录 13,919 关，比历史版本 `283e098f4c25` 多出 91 个此前合并的独立编号。21,586 个阶段中有 20,713 条 Chaldea 记录，910 份构建用 Atlas nice 详情均与其一致。缺少的 873 个阶段属于 779 个已关闭的旧日常关卡。此计数只适用于该离线快照。

### 4.5 其他

- `traitNames`：礼装条件、阵营和所有从者身上/编成限制里出现的特性的名字（中文优先，没有用 Atlas 英文名）。
- `charMap`：只收关卡、章节、地点名里出现过的、转换后不一样的汉字，存成“日简日简…”的字符串（约 680 字）。
- `version`：数据内容的 sha1 前 12 位（不含生成时间）。客户端靠它判断要不要更新。

## 5. `data.json` 格式

```js
{
  version, generatedAt, server: 'JP', warnings: [文字], missingBondPhases: ['关卡ID/阶段'],
  servants: [{
    id, no /*图鉴号*/, jp, cn?, mc? /*Mooncell 条目名，显示名优先用*/,
    cls /*职阶 id*/, clsName, r /*稀有度*/, cost, attr, align: [阵营特性], gender: 'm'|'f'|'o',
    traits: [特性], evTraits?: [活动期间特性],
    forms: [{ label: '再临0–2 / 灵衣：…', t: [相关特性] }],
    face /*头像地址*/,
  }],
  ces: [{ id, no, jp, cn?, cost, r, img?, bond?: { base: 效果, mlb: 效果, supportMul?: 3 } }],
    // 效果 = { kind: 'pct'|'flat', v /*千分之一或固定值*/, to: 'pt'|'self', cond?: [[特性…]…] /*组内与、组间或*/ }
  quests: [{
    id, w /*war id*/, s /*spot id*/, t /*main|free|event|friendship|warBoard|autoExecute*/,
    jp, cn?, ap, lv, ac /*afterClear：close 一次性 | repeatLast 可反复 | resetInterval 定期重置*/,
    o, c /*开放、关闭时间（秒）*/, ph: [[阶段, 基础羁绊], …], bond /*最后一个阶段的羁绊*/,
    r?: { [阶段]: 编成限制简表 },               // 只有预先取到的才有，见第 8 节
    kind?: 'ordeal'|'grand', group?, groupJp?, alt?: [编号], allow?: [职阶特性], grand?: { key, label },
  }],
  wars: { [id]: { jp, cn?, cat: 'main'|'event'|'other' } },
  spots: { [id]: { jp, cn? } },
  classNames, traitNames: { [特性]: 名字 }, relevantTraits: [特性], charMap: '日简日简…',
}
```

## 6. 结算公式：`src/core/bond.js`

```
羁绊 = ⌊ ⌊ 基础 × (1000 + 位置) / 1000 ⌋ × (1000 + 百分比) / 1000 ⌋ + 固定值        （全部整数，千分之一）
位置   = 自己在前排 +200；助战在前排时己方全体 +40
百分比 = 命中的羁绊礼装（满破与否、助战位午茶 ×3）+ 队里每骑绊15从者（包括自己）+250
茶壶 ×2 只在界面显示时乘
```

两次取整的顺序、肖像 +50 加在百分比之后，已经用用户的结算截图核对过（SPEC 第 11 节）。

- `bondOf(base, pos, pct, flat)`：上面的公式。
- `condMatches(cond, traitSet)`：礼装条件判断。
- `ceEffect(ce, mlb, asSupport)`：取满破/未满破效果，助战位午茶 ×3。
- `evaluateLayout(inp, layout)`：**独立求值器**。给一个具体编队（6 格），按规则逐骑算羁绊，并检查合法性（cost、助战数量、礼装重复、报酬位、己方从者上限、助战站位、目标从者在不在队里）。优化器不调用它；测试和结果界面用它复算，保证“优化器说的分数”和“规则本身算出来的分数”一致。
- `scoreOf(mode, total, target, others)`：特定从者模式下按（目标羁绊，其余合计）的字典序比较，压成一个数 `目标 × 10⁷ + 其余`。

## 7. 用户设置：`src/store.js`、`DEFAULT_SETTINGS`（`src/core/input.js`）

整份设置存在 localStorage 的 `fgo-kitsuna:settings`，读取时和 `DEFAULT_SETTINGS` 合并（所以**加新字段只要在 `DEFAULT_SETTINGS` 里加默认值**，旧设置会自动补上）。“备份”页可以导出/导入 JSON。

| 字段 | 含义 |
| --- | --- |
| `questId`、`questPhase` | 选的关卡和阶段（阶段为空 = 最后一个有羁绊的阶段） |
| `costLimit`、`topN`、`teapot`、`mode`、`targetId` | 计算选项 |
| `ownedSvt`、`ownedCE`、`ceMlb` | `{ id: false }` 表示没有/未满破，缺省为有/满破 |
| `bond15` | `{ id: 1 已到上限 | 2 仍可获得羁绊 }` |
| `allowB15` | 程序能不能往队里加绊15从者 |
| `candidates` | 候选从者，按关卡分类分别保存：`'ordeal'`、`'grand:<职阶键>'`、`'general'`（其他关卡） |
| `forms` | 指定形态 `{ 从者 id: 形态下标 }` |
| `grands`、`grands2`、`grandUse` | 冠位从者；EX Ⅰ/Ⅱ 可以有第二骑（不同职阶），`grandUse` 是这次用哪骑 |
| `supportMode`、`friendCEs` | 助战礼装来源：A 所有羁绊礼装 / B 只用勾选的 |
| `grandSupport2` | 冠位战里助战是冠位从者（两张礼装） |
| `cells` | 6 格编队的锁定：`null` 留空 / `{kind:'own', id, form, ces}` / `{kind:'ownAny', ces:[礼装, null]}`（己方从者由程序选、这一格的礼装指定，见 10.8）/ `{kind:'support', ces}`；礼装 `'auto'` 程序选、`null` 不带、数字指定。指定的礼装另有 `ceStats:[{limitCount 0～4, lv}|null, …]`，和 `ces` 一一对应，是用户填的突破和等级（SPEC 第 10 节 2026-12-11，规则和工具函数在 `src/solver/ceStats.js`）：锁定的礼装可以是账号里没有的，填多少按多少算；哪几张算锁定看 `lockedCESlots`，没填好不能开算（`cellsCEProblems`）。旧设置的 `copyIndex`（选账号里的第几张副本）在 `src/account/profile.js` 读的时候换成那张的值（`migrateCopyIndex`） |

关卡编成限制现场取到的简表另存在 `fgo-kitsuna:restr3`（格式改了就换键：2026-12-11 简表加了面数 `waves`，键从 restr2 换成 restr3；简表里的 `v` 仍是 2，本机服务按它判断简表能不能用）。

## 8. 关卡编成限制：`src/core/quest.js`

`summarizeRestrictions(阶段详细数据)` 把 Atlas 的限制整理成简表（字段含义见文件开头注释）。各类型的含义是对照游戏里的提示文字确认的（SPEC 10.y）：

| Atlas 类型 | 简表 | 怎么满足 |
| --- | --- | --- |
| `individuality` equal / notEqual | `allow` 组 / `deny` | 候选池和锁定格都过滤（`restrAllows`；活动关卡也看 `evTraits`） |
| `svtNum`、`mySvtNum` equal N / below N | `maxOwn` = N / N−1 | 优化器 `inp.maxOwn`（同时限制搜索和求值器） |
| `fixedMySvtIndividualityPositionMain` | `front[{t, npcOk:0}]` | `buildInput` 把持有的那骑锁进第一个空的前排格；没有持有就报错 |
| `mySvtOrNpc` | `front[{t, npcOk:1}]` | 同上；没有持有时放一个 `{kind:'npc'}` 占前排格 |
| `fixedSupportPosition` | `supportRow` | 优化器只尝试那一排的助战位 |
| `isNpcOnly` | `npcSupport` | 助战只能选 NPC：助战礼装清空（NPC 不带羁绊礼装） |
| `supportOnly` | `supportOnly` | 没法配队，直接报错说明 |
| `myGrandSvt`（非冠位戴冠战） | `grand` | 把用户设置里相应职阶的冠位从者加进必须上场（没有报酬位） |
| `myGrandSvtOrSupportGrandSvt` | `supportRow:'front'` + 说明 | 按助战是冠位从者、放前排处理 |
| `uniqueIndividuality`、`uniqueSvtOnly`、`activeGrandBoard` | 忽略 | 对羁绊计算没有影响 |
| 其他 | `notes` | 原样显示游戏的说明，提醒用户自己注意 |

白纸化地球和冠位战（有 `kind` 的关卡）仍用原来的处理（`q.allow` 职阶限制、冠位从者和报酬位）。

没有预先取到限制的关卡，在界面选中时由 `src/data.js` 的 `fetchQuestRestr` 现场向 Atlas 取（Atlas 允许跨域），取到前或取不到时按没有限制计算，并提示。

## 9. 输入组装：`buildInput(data, settings, restr)`（`src/core/input.js`）

顺序很重要：**先满足关卡规矩，再把剩下的自由度交给优化器**。

1. 找关卡和阶段，基础羁绊 = 该阶段的羁绊。
2. 冠位战：确定冠位从者（EX 有两骑时必须选这次用哪骑），检查职阶。
3. 用户锁定的格子：检查编成限制。
4. 关卡规矩（第 8 节）：首发从者锁进前排、NPC 占格、助战站位、NPC 助战、己方上限、冠位从者；每个替用户做的安排写进 `notes`，结果上方会显示。
5. 必须上场的从者 `forced`：冠位从者、目标从者、规矩要求的冠位从者。
6. 候选池 `pool`：持有、符合限制、在候选名单里、（不允许绊15时）不是绊15 的从者。
7. 礼装：己方可用的（持有的羁绊礼装，扣掉锁定的）、助战可用的（A：全部羁绊礼装；B：勾选的；NPC 助战时为空）。助战礼装是好友的，可以和己方的一样，冠位助战的两张也可以是同一张。

输出 `{ inp, quest, bond, phase, notes }` 或 `{ error }`。`inp` 的字段见 `optimizer.js` 开头的注释。

## 10. 优化器：`src/core/optimizer.js`

### 10.1 问题

在 cost 上限内，选出己方从者（最多 5 骑，或关卡规定的更少）和 1 个助战，决定每骑的形态、礼装（普通位；冠位战里冠位从者多一个不算 cost 的报酬位）、谁站前排、助战带什么礼装，使全队羁绊总和最大（或者目标从者羁绊最大、其次其余合计最大）。求的是**精确最优**，并给出前 N 套。

### 10.2 关键观察

1. **全队型礼装装在谁身上效果都一样**（只看命中条件，不看装备者），所以先决定“用哪些礼装”（多重集），再决定“谁上场”。只有“只给自己”的礼装（大流士肖像）和报酬位要在最后单独分配。
2. 礼装按 `(cost, 效果)` 合成**类**（9 张英灵肖像、21 张極点……），按类枚举“每类用几张”，而不是枚举具体哪张。
3. 礼装组合定下来后，每骑从者的百分比就确定了，只取决于它的形态命中了哪些条件（**命中掩码**，条件数 ≤ 30，用位运算）。于是从者可以按 `(绊15状态, 命中掩码)` 合成**组**，组内只差 cost，按 cost 从低到高取。
4. 羁绊对百分比单调不减，所以用乐观的百分比可以算出可靠的上界，用来剪枝。

### 10.3 流程

```
prepare
  ├ 条件编号、每骑每个形态的命中掩码
  ├ 格子：锁定成员、助战格、NPC 格、前/后排空位 → 助战站位选项（受 supportRow 限制）
  ├ 礼装类（己方、助战），按“可能有用的程度”排序，尽早得到好的下界
  └ 候选从者合成“原子”（cost、绊15、形态掩码集合都相同），再去掉被至少 5 骑严格支配的（reduceAtoms）。封顶组之间要求替代者 Cost 严格更低，见[反例](math-bond.md#真实关卡反例)
for 每个助战站位：
  for 每种助战礼装类别组合（enumerateSupport；同一类可以重复取）：
    searchOwnCEs：逐类决定己方用几张（DFS），每一步用 upperBound 剪枝
      └ 每个完整的礼装组合 → searchTeam：
          按（绊15, 命中掩码）分组，组内按 cost 排序，DFS 决定每组取几骑（teamPartialUB 剪枝）
            └ leaf：精确计算
                 · 报酬位放什么（空 / 已选的某一类）逐一试，按真实 cost 检查上限
                 · “只给自己”的礼装放在能获得羁绊的人身上（目标模式先给目标）
                 · 前排放谁：在空的前排格数里穷举组合
                 · 极大性过滤：再加一骑或再加一张有用的礼装一定更好且放得下的，跳过（更好的那个会被单独枚举到）
                 · 交给 TopN（按“方案身份”去重）
materialize：每个保留的方案展开成具体编队（具体从者 id、礼装 id、格子、形态），并算出“等价从者”“可换礼装”
```

### 10.4 上界（剪枝的核心，必须是真的上界）

- `boundScore`：已确定的成员按真实站位算；站位由程序定的成员先按后排算，再加上“前排格数”个最大的“前排增量”；还能选的候选取价值最大的若干骑。按“再加几骑绊15”分情况（每种情况 +25% 的数量确定），取最大。
- cost 约束用**拉格朗日松弛**：对任意 λ ≥ 0，Σ价值 ≤ λ·预算 + Σ(前 k 个) max(0, 价值 − λ·cost)。对一组固定的 λ（`LAMBDAS`）各算一次取最小。
- 礼装枚举阶段的上界 `upperBound` 有两个：ub1 假设剩下的礼装都按对每骑最有利的类别算、不计 cost；ub2 把剩下礼装的 cost 也放进拉格朗日松弛。取两者较小的。

改上界时一定要保证它**不会小于**真实最优值，否则会漏解。测试（第 13 节）会抓到这类错误。

### 10.5 前 N 名与“方案身份”（`TopN`）

两个方案如果只差“效果完全相同的礼装换了一张”或“等价从者换了一骑”，算同一套（SPEC 10.x 第 9、10 条）。身份 = 所有礼装的效果多重集（助战和己方合在一起）+ 每个成员（固定成员用 id，可选成员用 `(绊15, 命中掩码)` 组）。同一身份只保留分数最高的。

### 10.6 展开与等价（`materialize`）

- 组里的从者按 cost 从低到高取前几骑放进编队。
- **等价从者**：候选池里绊15状态相同、在本方案用到的条件上命中完全相同的从者（**不看 cost**，SPEC 10.x 第 10 条），按 cost 排序，连同需要的形态一起给界面。界面上可以点选替换，cost 放不下或已在队里的不能点。
- **可换礼装**：同一类里没用上的其他礼装。
- 礼装放到格子里：报酬位、“只给自己”的按叶子里的决定放，其余全队型的随便放（效果一样）。
- NPC 占的格子原样保留。

### 10.7 速度

真实数据（全部从者都持有）：一般 0.1–1.3 秒；最难的情况（cost 低、多骑绊15）几秒。用 `node scripts/bench.mjs [关键词]` 测。

### 10.8 程序选从者、礼装指定的格子（`ownAny`，SPEC 第 10 节 2026-12-07）

格子写成 `{kind:'ownAny', ces:[礼装, null]}`：这一格必须站一位己方从者，带这张礼装（`null` 表示不带），是谁由优化器定。礼装选 `'auto'` 时等于留空（`buildInput` 直接把它变回 `null`）。

- `prepare`：这类格子记在 `P.any`（格子、前后排、礼装），`P.anyFront` 是前排有几个。礼装按锁定礼装处理：占 cost、全队效果照算、从可选礼装里去掉，只是 `wearer` 为空（`lockedOwnCE` 里带 `any`）。己方锁定数上限按 `locked + any` 算。
- `searchOwnCEs` / `searchTeam`：每个这类格子要从“必须上场的人或选进来的人”里出一位，所以可选人数上限多算 W 个（W = 这类格子数），但普通礼装位要少算 W 个（这几位的普通礼装位已经被指定礼装占了）；选进来的人不够 W 位的组合直接跳过。
- 上界 `boundScore`：前排可放人的格数多算 `anyFront`（这几格的人一定站前排）。其余照旧，所以上界只会更松，不会漏解。
- `leaf`：在能自由安排的成员里，按顺序逐一试“谁站这一格”（W 个格子就试 W 位不同的人的有序组合）。站的人：这张礼装的“只给自己”效果给他；前排格子就算前排，后排格子就算后排；其他人照旧决定谁站前排、“只给自己”的礼装给谁。取最好的那种，记在 `best.wear`。
- `materialize`：这位从者放到那一格，`ces` 写成 `[礼装, 冠位报酬位 ? 'auto' : null]`。
- 求值器 `evaluateLayout` 检查：这一格必须是己方从者，第一个礼装是指定的那张。`tests/brute.js` 把每个这类格子当成“只能放己方从者、礼装固定”的空格穷举；`tests/gen.js` 有 40% 的用例随机放 1–2 个这类格子（礼装可能是不带、非羁绊礼装或羁绊礼装）。

联合搜索里（`src/solver/`）：

- `locks.js`：`anyCells`（格子 → 礼装）。这些格子不放助战，也不放 P 里的其他人；`locks.active` 为真，关掉“对称共用羁绊上界”的捷径（`bondSymmetry`）。`cellsOptions(P, front)` 列出一套前排的几种摆法：前排的这类格子由 P 里的哪一位站，每位一种（P 只是分支前缀时，也可以先空着交给优化器）；没有这类格子时只有一种，和原来完全一样。`matches` 检查这一格是己方从者、带指定礼装。
- `search.js` 的 `solveBond`：每种摆法各算一次纯羁绊，取最高的。
- `projectLayouts.js`：前排的每种摆法各是一个起点；后排的这类格子先按“站这一格的是谁”分区，每位一个分支。最优补全里站这一格的那位，它的分支最优就是手上的最优补全（已经交出证明过），不再重算重证，直接接着往下分区（否则同一套队伍会被证明两次）。
- `inventory.js`：这类格子的礼装和指定从者的礼装一样，按格子里填的突破和等级算（`cells[i].ceStats`），编成一张虚拟副本；账号里有同名礼装时占用其中一张（有几张按几张算），没有就只按填的值。
- `rearSwaps.js`：后排“可换成”里，这一格的人可以换，第一个礼装位不能换。
- 对拍：`tests/own-any.test.js`（前排第 2 格；后排第 2 格按六人出击，只有某几位站这一格才能过关）和独立的暴力穷举比前 N 名羁绊。

## 11. 界面

- `src/app.jsx`：顶部标签页；“配队计算”页（`CalcPage`）= 关卡（`QuestPicker` + 编成限制说明 `RestrInfo` + 冠位从者选择）→ 6 格编队（`TeamGrid`）→ 选项 → 计算（新开 Web Worker，可以停止）→ 结果（`Results`）。
- 6 格编队里锁定的礼装下面有“突破 / 等级”框（`src/ui/team.jsx` 的 `CEStatsField`，定义在 `TeamGrid` 外面，输入到一半的数字不会丢）：突破必选，等级不超过这个突破次数的上限，“满级”按上限填；账号里有这种礼装时可以“照账号里的某张填”（只抄数，不记是哪一张）。换礼装时这一张填的值清掉。没填好时“只算羁绊”和实战计算的开始按钮都停用，显示 `cellsCEProblems` 的第一条。“只算羁绊”按填的突破定锁定己方礼装满不满破，每种礼装最多锁一张。
- 关卡选择：常用的（白纸化地球、冠位战）在下拉框；其余点搜索框打开 `QuestBrowser`（`src/ui/quests.jsx`）。搜索：关卡名（日/中）、章节、地点、编号拼成一段文字，用 `src/core/search.js` 归一（NFKC、全角半角、平假名→片假名、日文汉字→简体字、去掉标点空格）后做子串匹配，多个关键词都要出现。搜索框点一下才打开窗口，这样中文/日文输入法的拼写过程不会被打断。
- 结果（`src/ui/results.jsx`）：每套方案显示 6 格、每骑的羁绊和加成明细；“等价从者”可以点选替换（`evaluateLayout` 现场复算 cost 和羁绊）；礼装名鼠标移上去（手机上点一下）显示卡面（`CEName`）。
- 注意：`Plan` 里的小组件（`ResultCell`、`AltSvts` 等）是在 `Plan` 函数里定义的，每次渲染都是新函数，**自己的 state 会被重置**；需要保留的状态（展开、替换）放在 `Plan` 里。

### 活动从者的羁绊与战斗效果（v1.3.0）

`scripts/event-bond.mjs` 以关卡所属活动为索引，关联 Chaldea 的从者被动、技能、函数、适用特性、商店条件与可选被动表。网页数据格式 5 保存 `eventBond` 与 `eventBondShopNames`。限定再临按实际外观拆分，保留原分组的首个索引。未知倍率、无法判断的额外条件不计为常驻收益。若上游新增效果类型，仍需检查解析器和引擎支持。

`eventChoicesFor` 校验当前活动名额、所属从者和重复兑换。羁绊计算、战斗设置和重放采用同一份选择。Dart 的 `prepareEventPassives` 按技能位处理优先级，区分助战与赠礼，额外技能在每次出击单独生成。活动伤害由战斗引擎按技能结算，不能从羁绊百分比推算。手填活动点数等进度条件仍由玩家提供。

## 12. 客户端与发布

- GitHub Pages 是主更新源。定时调度可能延迟，客户端启动还会比较公开的上游版本。若发现上游领先，`scripts/client/direct-update.mjs` 使用内置工作线程重建数据，复用未变化的引擎文件和关卡摘要。基础羁绊、关卡摘要或阶段有变化时重新取详情。该过程不读取账号，也不需要 GitHub 凭据。版本或摘要不匹配时保留上一对数据。显式指定自定义更新源时尊重原设置。

- `src/data.js`：网页版直接读 `./data/data.json`。桌面版也读 `./data/data.json`，但这个文件由本机服务给出，是自带的和自动更新下载的两份里较新的那份。页面打开后问 `/__client/update` 有没有换新，有就重新读并切换（第 20 节）。旧的 Tauri 外壳和它的缓存逻辑已删除。
- 程序新版本：桌面版查 GitHub Releases 的最新标签，比 `package.json` 的版本新就提示下载，不自动更新。仓库名构建时由 `VITE_GITHUB_REPO` 注入。
- `.github/workflows/pages.yml` 在 main 推送或手动发布时重新生成。第 13、33、53 分的定时任务和约 50 分钟的补检先比较 Atlas、Chaldea 及各发布地址。具体权限、等待、兼容协议与验证见[数据更新](data-updates.md)。
- `.github/workflows/release.yml`：推送 `v*` 标签 → Windows 上装 Node 26（生成 exe 要用 `node --build-sea`）和 Dart 3.14 → `dart pub get` → 检查标签和 `package.json` 版本一致 → 下载引擎数据、生成网页数据 → `node scripts/build-client.mjs --zip`（引擎用 dart 现编）→ zip 上传到 Releases。手动运行时只上传成构建产物。
- **发版步骤**：改 `package.json`（和 `package-lock.json`，用 `npm version x.y.z --no-git-tag-version`）的版本号 → 在 `README.md` 的“更新记录”最上面写这一版（只写正式发布的版本，分“新功能”“修正”）→ 提交推送 → `git tag vx.y.z` → `git push origin vx.y.z`。不再需要改 `src-tauri/Cargo.toml`。

## 13. 测试

`npm test`（vitest）：

- `tests/gen.js`：用固定种子的伪随机数生成小规模随机用例（几骑从者、几种礼装、随机锁定格、冠位战、目标模式、NPC 占格、己方上限、助战站位限制……）。
- `tests/brute.js`：暴力穷举所有合法编队，用独立求值器 `evaluateLayout` 算分。
- `tests/optimizer.test.js`：对每个用例检查 ① 优化器第一名 = 穷举最优；② 每套结果都能被求值器复算出同样的分数、且没有违规；③ 列出的每骑等价从者换上去分数不变。另有公式的固定数值测试。
- 默认 300 个用例；`SEEDS=3000 npm test`（PowerShell：`$env:SEEDS=3000; npm test`）跑更多。v0.1.1 发布前 3000 个全部通过。
- `tests/own-any.test.js`：“己方从者由程序选、礼装指定”的格子在联合搜索里的对拍（假引擎，逐手证明模式），`ANY_SEEDS=n` 跑更多。

改优化器后至少跑 3000 个。真实关卡的编成限制另外用脚本逐个检查过（约 80 个带限制的阶段，结果全部遵守规矩），做法：对每个阶段 `summarizeRestrictions` → `buildInput` → `optimize`，再逐条核对。

## 14. 常见改动怎么做

- **新的羁绊礼装**：一般不用改代码，`buildCEs` 会自动识别；如果效果写法是新的（新的条件字段、新的作用对象），改 `parseBondEffect`，并更新 SPEC 第 5 节的清单（`EXPECTED_BOND_CES`）。
- **新的编成限制类型**：在 `summarizeRestrictions` 里归到简表的某个字段；如果要新的约束，① 在 `buildInput` 或优化器里实现，② 在 `evaluateLayout` 里加对应的检查，③ 在 `tests/gen.js` 里随机生成这种约束，④ 跑 3000 个用例。简表格式变了要把 `src/data.js` 的 `RESTR_KEY` 换一个。
- **结算规则变了**（例如实测发现某条不对）：改 `bond.js`（`bondOf`/常量），同时检查优化器里所有用到这些常量的上界（`boundScore`、`upperBound`），然后跑测试；把实测依据记进 SPEC 第 11 节。
- **加设置项**：在 `DEFAULT_SETTINGS` 加默认值，界面里读写；旧用户的设置会自动补上默认值。
- **加关卡分类/特殊关卡**：数据在 `buildQuests`，界面分类在 `quests.jsx` 的 `questCat`，候选从者分类在 `questCategory`。
- **任何规则上的新决定**：先问用户（SPEC 0.1），回答记进 SPEC 第 10 节。

## 15. 还没做 / 已知限制

- **账户系统**（注册登录、设置存到账户、网页版和客户端同步）：等用户回答 4 个问题（SPEC 10.z 第 21 条）。
- **Python 版**：只有规划（`https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/python-plan.md`）。
- 编成限制里程序没处理的（等级、稀有度、总 cost、多场战斗不能重复用同一从者等，抽查里很少或没出现）只显示说明。
- `svtNum` 是否把助战算在内、`isNpcOnly` 的确切含义是按提示文字推断的；冠位名代戦按普通关卡处理（没有报酬位）。
- SPEC 第 11 节还没实测的规则：多骑绊15的 +25% 是否直接相加、助战前排 +4%、午茶助战 ×3、冠位报酬位能放的礼装、大流士肖像、仍可获得羁绊的绊15从者是否也给自己 +25%。
- 助战固定为“恰好 1 个”（SPEC 10.x 第 4 条）。

## 16. 开发环境备忘（Windows）

- Node 在 `C:\Program Files\nodejs`；第一次运行先 `npm install`、`npm run data`（数据不进仓库）。
- 本地开发服务器：`npm run dev`（Vite，端口 5173）。
- Git 的 `core.autocrlf` 是 true，提交时会转成 LF，提示 “LF will be replaced by CRLF” 可以忽略。
- GitHub CLI 装在 `C:\Program Files\GitHub CLI\gh.exe`。

## 本机实战入口

桌面版由 Kitsuna.exe 启动本机服务。开发模式用 Vite。二者都通过 Node worker 调用常驻 Dart 引擎。操作见[手牌求解说明](solver-hands.md)。切换引擎后重启服务并新建计算。

- `src/solver/search.js`（只管冠位战和单面本，2026-12-11 起）维护各榜可行下界、未展开上界与受限模型证明。历史字段 npUpper 等在 proveHands 模式表示手牌上界。projectLayouts.js 拆分前排礼装，adaptive.js 调度，bondObjective.js 区分展示羁绊与字典序排序。
- `engine/lib/kitsuna/hands.dart` 负责发牌、精确概率、操作、时间片和重放。math_bound.dart 只提供必要条件。api.dart 构建满盘和额外参数。战斗 damage.dart 按实际卡色写入伤害、回收与出星公式。
- `src/solver/ceFloors.js`（本机服务用）：精细降配的“前排礼装攻击力”。羁绊礼装对战斗的影响只有攻击力和 HP。按结果的打法逐位二分找礼装攻击力下限（每次用 `replayHands` 重放，`checkReplay` 判定；后面的人在已降好的前排上继续试，所以最后一次通过的重放就是三人同时在下限的组合）。再锁定前排三人分配礼装：羁绊优化器算一次，取它按羁绊排好的前 400 个编成。优化器为了快，礼装在效果相同的人之间互换只列一种，所以每个编成要“重新摆”：先按攻击力从高到低，最高的几张放前排（前排、后排各自全排列，前排最多 6 种），再试其余摆法（没锁礼装的格子最多 5 个，最多 120 种；“只给本人加”的礼装戴在绊 15 的人身上羁绊会变，靠它们换人）。每种摆法先对下限，再用 `evaluateLayout` 复算，羁绊和优化器给的一样才算。列表按羁绊从高到低，第一个摆得成的就是这套打法下羁绊最高的编成（测试用暴力穷举对拍）。羁绊核心不改。最终编成再重放一次。礼装攻击力 = 基础 + (满级 − 基础) × 曲线 ÷ 1000（引擎数据 `craftEssences.*.json` 和 `constData.svtExp`，同 Laplace `SvtExpData.from`）。锁定判断在 `ceLocks.js`（界面也用，不依赖 Node）。
- `engine/lib/kitsuna/skill_effects.dart`：技能实际会执行哪些效果。分支技能（`condBranchSkillInfo`，按选自己 / 选别人或特性执行子技能）、选项技能（`SelectAddInfo`，带 `ActSelectIndex` 的效果只在选中对应按钮时执行）、追加技能（`additionalSkillId`）都按拉普拉斯开技能的规则列出。验证器选目标、逐面搜索给技能打分、手牌证明判断锁卡和换牌、试伤都用它，不直接读 `skill.functions`。试伤结果里这类技能的每条效果带 `branch`（`self` / `other` / `trait:…` / `option:N`），JS 的 `margins.js` `settleBranches` 在入口处每个技能只留一种（有“选别人”用它，否则取效果最多的一种），全部分支放在 `variants`。
- `engine/tool/boards-regress.mjs` 核对两树及活动加成，参数为引擎路径、数据目录、关卡缓存目录。hands-regress.mjs 和 hands-rules.dart 检查手牌。scripts/audit-grand.mjs 重新核对保存的榜单。

### 上界与调度

`initialUpper` 是同榜第 1 名纯羁绊上限，固定作提示分母。`rankBounds[k].upper` 是一般上界，`npUpper` 在手牌模式计入额外排除证据。两者都须覆盖仍可能出现的新前排。未展开节点可能贡献多个名次，因此保守地给各名次保留其上界。已展开前排只按同一排名身份计一次，取已知可行分和未决分的较高值。

`projectLayouts.js` 按分数非增顺序拆分首发礼装，后排每次重新最优补全。当前档位仍可能改善的分数由未生成部分的上限、队列、正在运行的输入和不能判定的输入共同决定。进入后一档时仍须考虑前档未决输入。只为请求的榜、培养档和名次应用这部分收紧。指定从者模式按本人分和其余成员之和作字典序比较。显示分差为零时检查 `npProven`，同分次目标可能仍待证明。

`adaptive.js` 先按进程占用时间调节份额。有限等待后，`proof.priority` 在本次搜索内保持开启。优先给完整任务分配进程，同时给已排队的候选验证续算机会。快搜仍可借用空闲容量。分配比例、快搜候选数量和时间片长度都不构成排除证据。

试伤探测只用来排尝试顺序。助战上不了前排（被锁到后排或前排已满）时不探测助战；己方前排没有空位时只探测锁定的前排，`stats.proof.probes` 记探测了多少、跳过多少。

同前排复用打法：手牌模式每有一个组合通过，就按“前排三格（从者、是否助战）+ 魔术礼装”记下它的策略（每个前排最多 3 套）。之后同一前排的组合（后排、只影响羁绊的礼装、培养不同）在完整证明前先用 `replayHands` 把这套策略放到新输入上独立重放：每条发牌路径都按原操作重新模拟，覆盖率达到门槛才算通过，结论和完整证明一样严格。重放失败（牌库不符、覆盖不足、出错）就照常 `proveHands`，所以不会多删组合。跟锁无关，锁几个前排都生效。`stats.proof.replays` / `replayPasses` 是重放次数和通过次数。

（多面部分已删除，见文首 2026-12-11。）原来由 `waveTeams.js` 依据逐敌试伤和充能预算提出各面分工；现在旧搜索只在经验候选指定了出卡面时调用 `suggestWaves`。`engine/lib/kitsuna/wave_search.dart` 用有限宽度试跑，产出待验证的技能与宝具顺序。`certifyHands` 补齐出牌并核对覆盖率，`proveHands` 在模型内搜索更一般的应对。`damage_subsets.dart` 对首面敌人子集计算必要伤害上界，单体攻击不能把一次伤害同时计给每个目标。只有能证明达不到整场覆盖门槛时才能排除对应输入。通过必要条件检查后仍需验证。详见[保证条件](solver-hands.md)和[本轮实测](https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/archive/v0.2.0/wave-results.md)。

## 第 17 至 19 节的旧实现

[旧版架构记录](https://github.com/nonenicht/fgo_kitsuna/blob/v0.2.4/docs/archive/v0.2.0/architecture-history.md)保留原编号。现行算法见[数学说明](mathematics.md)。

## 20. 桌面版客户端：`scripts/client/`

用户决定（SPEC 第 10 节 2026-12-07）：用现有语言做，不装 Rust / C++。后台和启动器用 JavaScript（Node.js 打包成 exe），战斗引擎用编好的 Dart exe，窗口用 Windows 自带 Edge 的应用模式。网页版继续只做羁绊计算；桌面版每次启动自动检查新数据。

### 20.1 客户端文件夹

`node scripts/build-client.mjs` 生成 `release/Kitsuna/`：

```
Kitsuna.exe                 Node.js 单文件程序（SEA），只装了 scripts/client/bootstrap.cjs
app/main.js                 启动器 + 本机服务（scripts/client/main.mjs 打包后）
app/solver-worker.js        实战计算子进程（scripts/local-solver-worker.mjs 打包后）
app/bondWorker.js           羁绊优化线程（src/solver/bondWorker.js 打包后）
app/package.json            {"type":"module"}，app/ 里的 .js 按 ES 模块载入
app/client.json             版本号、仓库名、更新地址、引擎对应的 Chaldea 版本、DATA_FORMAT
app/web/                    网页产物（dist/），web/data/ 换成打包用的网页数据
engine/kitsuna-engine.exe   战斗引擎，engine/LICENSE.txt 是 AGPL 许可证
data/engine/                自带的引擎数据：Chaldea dist + 我们自己的 manifest.json
使用说明.txt
```

- `bootstrap.cjs` 按环境变量 `KITSUNA_ROLE` 分角色：平时载入 `app/main.js`；`KITSUNA_ROLE=solver` 时载入 `app/solver-worker.js`。原因：SEA 程序被 `fork` 时会重新执行自己的入口，不管传了什么脚本路径，所以子进程只能靠环境变量区分。代码放在 exe 外面，改代码不用重新生成 exe。
- 载入用 `createRequire(...)(文件)`，即 `require` 一个 ES 模块（Node 22.12 以后支持）。所以 `app/` 里的代码**不能有顶层 await**。
- exe 的 PE 头 Subsystem 改成 2（窗口程序），双击时不弹黑色控制台。没有控制台，所以一切输出写日志 `%LOCALAPPDATA%\FGO_Kitsuna\logs\client.log`（带 BOM；超过 2 MB 改名成 `.old`）。计算子进程的标准错误也接到这个文件。
- 战斗引擎是控制台程序，`EnginePool` 启动时带 `windowsHide: true`，否则会弹黑窗口。

### 20.2 启动器：`scripts/client/main.mjs`

1. **只开一个实例**：命名管道 `\\.\pipe\kitsuna-client-<默认本机目录的哈希>`（设了 `KITSUNA_HOME` 时用它）。按默认位置算，换了数据目录也是同一把锁。管道已被占用，说明已经有一个在运行：发 `show` 过去让它再开一个窗口，自己退出。
1.5 **定数据目录**：拿到锁之后才定（`home.mjs` 的 `resolveHome`），见下面“数据目录”。日志在这之后才打开，之前的记录先存着。
2. **选数据**：`data-store.mjs` 的 `current()` 在自带的一对和下载的一对（网页数据 + 引擎数据）里取较新、而且配套的那一对（20.4），顺手删掉不用的旧目录。
3. **起本机服务**：只监听 127.0.0.1。端口固定，依次试 47615–47619。端口固定是因为页面的本地设置按网址（含端口）保存。
4. **开窗口**：找 `msedge.exe`，以 `--app=<地址> --user-data-dir=%LOCALAPPDATA%\FGO_Kitsuna\EdgeProfile` 启动。Edge 进程退出（窗口关了）就退出整个程序。Edge 进程 8 秒内就退出，说明窗口交给了已经开着的 Edge 进程，这时改看页面心跳。没有 Edge 时用默认浏览器打开。
5. **后台检查数据更新**（20.4），页面打开后来取结果。
6. **心跳**：页面每 20 秒 POST `/__client/alive`。5 分钟没有心跳、也没有实战计算在跑，就退出。
7. **实战计算子进程**：`fork(app/solver-worker.js)`，环境变量带上 `KITSUNA_ROLE=solver`、`KITSUNA_ENGINE`、`KITSUNA_DATA`（当前引擎数据目录）、`KITSUNA_CACHE`（`%LOCALAPPDATA%\FGO_Kitsuna\EngineCache`）、`KITSUNA_SITE_DATA`（当前网页数据的 data.json）。每次计算启动时调用一次 `current()`，两份数据目录一次取齐，不能分两次取（中间可能刚好切换）。

本机目录（数据目录）默认 `%LOCALAPPDATA%\FGO_Kitsuna`。账号（`Accounts/`）、断点（`Search/`）、引擎缓存、下载的数据、Edge 配置、日志都在这里。`profile-store.mjs` 和 `checkpoint.js` 认 `KITSUNA_HOME`，启动器定好目录后写进这个环境变量，子进程跟着用。

**数据目录**（`scripts/client/home.mjs`，SPEC 第 10 节 2026-12-09）：
- 优先级：环境变量 `KITSUNA_HOME`（测试和开发用，这时页面里不能改）→ 默认目录里的 `data-location.json` 记着的位置 → 默认目录。
- 账号页“更改数据目录…”：本机服务弹出 Windows 选文件夹窗口（放在最前面），`planHome` 检查后给页面一个方案编号；页面确认后 `applyHome` 只写记录，重启生效。页面不能直接传路径。
- 选到的文件夹：已有 Kitsuna 数据（有 `Accounts`、`Search`、`EdgeProfile`、`EngineCache`、`logs` 或 `Captures`）就直接用；空的（或不存在）就在下次启动时把现在的数据复制过去；有别的文件就改用里面的 `FGO_Kitsuna` 子目录。不能是现在的目录、程序文件夹里面（换版本会被删），不能和现在的目录互相包含。
- 复制在下次启动、拿到锁之后、开窗口之前做（文件没被占用）。顶层逐项复制，不覆盖；跳过 Edge 的缓存和锁文件；旧目录保留。复制前写标记 `.kitsuna-copying`，完成后删掉；中途出错就退回原目录并提示，带标记的目录以后不能选，也不会被当成数据目录。
- 设定的目录启动时用不了（移动硬盘没接、被删、没复制完）：这次暂用默认目录，弹窗并在账号页提示，记录保留，接上后重新打开就恢复。不会悄悄换成一个空目录。
- 抓号脚本 `capture.ps1` 的代理恢复记录仍写在 `%LOCALAPPDATA%\FGO_Kitsuna`（几百字节，和数据目录无关）。

### 20.3 本机服务：`scripts/client/service.mjs`

- 开发服务器的两个插件 `scripts/local-solver.mjs`（`/__kitsuna`）和 `scripts/profile-store.mjs`（`/__profile`）原样复用：服务给它们一个和 Vite 一样的小适配器（`config.root`、`httpServer`、`middlewares.use`，交给插件时去掉路径前缀）。所以桌面版和 `npm run dev` 的行为一致。`localSolver({ spawnWorker, onActive })` 的两个参数是给桌面版的：换子进程的启动方式、通知“计算中不要自动退出”。
- `/__client/alive`（心跳）、`/__client/update`（启动时数据更新的结果，只回状态，不回本机路径）。都要求同源 POST（`Origin` 等于 `http://` + `Host`）。
- 所有请求先查：来源地址是本机，`Host` 是 `127.0.0.1:端口` 或 `localhost:端口`。别的 `Host` 一律 403，挡住借别的域名指过来的请求（DNS 重绑定）。
- 网页文件只认 GET / HEAD，解码后的路径不能跳出网页目录。`/data/data.json` 和 `/data/version.json` 换成当前在用的网页数据。`index.html` 里插入 `window.__KITSUNA_CLIENT__ = { version }`，前端靠它认出桌面版（`src/data.js` 的 `IS_CLIENT`；`LOCAL_SERVICE`、`FULL` 打开账号目录和实战计算）。带哈希的 `assets/` 长期缓存，其它 `no-cache`。

### 20.4 数据更新：`data-sync.mjs`、`data-store.mjs`

更新入口来自 `app/client.json` 的 `updateBase`。v2.0.0 使用 `data/compat/7/`，测试时可以用 `KITSUNA_UPDATE_BASE` 指向模拟站点。旧版仍读各自兼容的目录。详见[各代下载地址与补检](data-updates.md)。

- **配套检查**。同一份 `version.json` 和引擎 `manifest.json` 的 Chaldea 时间戳必须相同。网页和引擎数据先下载到临时目录，核验后一次替换 `Data/current.json`。运行中的计算继续用开算时那一对。启动时才清理废弃目录。
- **网页数据**。核对格式号、版本、生成时间、Chaldea 时间戳和 SHA-256。比较 Atlas 与 Chaldea 两个来源，任一倒退都不采用。两份清单都有两个时间戳时，真实来源变新优先于本机生成时间。
- **引擎数据**（`data/engine/manifest.json` + 各文件）：只在新网页数据要求的 Chaldea 时间戳（`want`）和现在用的不同时才去取。网站上的引擎数据不是这一版（比如网站正在更新）就返回 `mismatch`，两份都不换。`manifest.json` 是我们自己生成的（`buildManifest`）：`{ timestamp, utc, minimalApp, files: { 文件名: { size, sha256 } } }`。不用 Chaldea 自带的 hash，因为它是按 Chaldea 自己的 JSON 写法算的，JavaScript 里复现不了。`minimalApp` 高于引擎对应的 Chaldea 版本（`engine/lib/packages/app_info.dart`，现在 2.6.2）就返回 `needApp`，两份都不换，提示下载新版客户端。sha256 和当前目录相同的文件直接复制，变了的才下载，下载后核对大小和 sha256。文件名必须是简单的 `xxx.json`，不能带路径。存到 `Data/engine/<timestamp>/`。
- **结果状态**：`site.status` 为 `updated` 表示两份一起换好了；`held` 表示网页数据下好了但配套的引擎数据没拿到（`reason` 是引擎数据那边的状态：`needApp`、`mismatch`、`none` 或 `error`），两份都先不换；`latest`、`none`、`format`、`error`、`off` 都不换。
- **检查时机**。本机服务负责启动、重开和持续运行的检查。成功缓存一小时，失败五分钟后重试。页面轮询取得已提交的结果。手动请求发送 `{force:true}`，经过同源检查后绕过缓存，并发检查仍合并。
- **备用来源**。若 Pages 尚未更新、下载失败或格式不一致，客户端可用自己的生成器从公开数据重新生成。原文件、引擎和关卡数据仍要通过校验。程序版本由 GitHub Releases 单独检查。

- **引擎程序本身**（Laplace 代码，编进 `kitsuna-engine.exe`）不会自动更新。新数据要求的程序版本高于本引擎时，上面的 `needApp` 让两份数据都先不换。GitHub 生成数据时 `scripts/check-engine-version.mjs` 会检查这件事，需要升级就开一个提醒。升级做法和本地改过的 Chaldea 文件清单见 `engine/UPSTREAM.md`，`engine/tool/upstream-diff.mjs` 核对清单是否完整。

### 20.5 打包：`scripts/build-client.mjs`

`node scripts/build-client.mjs [--zip]`，按顺序：

1. 检查网页数据的 `format` 等于 `DATA_FORMAT`；网页数据用的 Chaldea 版本和要打包的引擎数据不同时报错停止（自带的两份也必须是一对）；Chaldea 数据要求的程序版本高于引擎时停止。
2. 引擎源码（`engine/lib`、`engine/bin`、`pubspec.lock`）比 exe 新时，用 dart 重新编译到 `.cache/client/kitsuna-engine.exe`。
3. `vite build`（仓库名注入 `VITE_GITHUB_REPO`，不设就读 git 的 origin）。
4. esbuild 把 `main`、`solver-worker`、`bondWorker` 打包成 ES 模块。打包后源文件不在了，断点续算用的代码指纹由 `codeDigest()` 先算好，用 `define` 写成 `__KITSUNA_CODE__`。打包结果里出现 CommonJS 的 `__require(` 就报错。
5. 复制网页产物、网页数据、引擎、引擎数据（另写 `manifest.json`），写 `client.json`。
6. `node --build-sea` 生成 `Kitsuna.exe`，再把 PE 子系统改成窗口程序。
7. 写使用说明；`--zip` 时用 PowerShell 压缩成 `release/Kitsuna-v版本-windows-x64.zip`。

环境变量：`KITSUNA_SITE_DATA_DIR`（网页数据目录，默认 `public/data`）、`KITSUNA_ENGINE`（编好的引擎，默认 `D:/dev/kitsuna-engine.exe`）、`KITSUNA_DATA`（Chaldea dist，默认 `D:/dev/chaldea-data/dist`）、`DART`、`VITE_GITHUB_REPO`、`KITSUNA_CLIENT_OUT`（输出文件夹，默认 `release/Kitsuna`，只能是 `release/` 下的一层；旧版还开着时用它打到别处，因为打包会先删掉输出文件夹）。

本机打包示例（不动开发用的 `public/data`，新格式数据另放一处）：

```powershell
$env:KITSUNA_DATA = 'D:\dev\chaldea-data\dist'; $env:KITSUNA_DATA_OUT = 'D:\fgo_kitsuna\.cache\client\site-data'; node scripts/build-data.mjs --cache
```

```powershell
$env:KITSUNA_SITE_DATA_DIR = 'D:\fgo_kitsuna\.cache\client\site-data'; node scripts/build-client.mjs
```

### 20.6 测试

- `tests/client.test.js`：数据更新（格式不同、已是最新、校验不通过、只下载变了的文件、需要新版程序、文件名带路径、网页数据和引擎数据配对切换、只下好一份时两份都不换、选较新而且配套的一对、清理旧目录）、本机服务（插入客户端标记、Host 检查、不能跳出网页目录、同源 POST、复用两个插件）和账号抓取（用 `tests/fixtures/fake-capture.mjs` 代替 powershell 和模拟器：检查环境、抓到后返回文件、没抓到、done 文件指向输出目录外、中途停止并恢复、同时只能抓一次、服务的抓取接口）。不开引擎，不连网。
- 手动测打包结果时**一定要设 `KITSUNA_HOME`**，指向临时目录，别碰用户真实的 `%LOCALAPPDATA%\FGO_Kitsuna`。`KITSUNA_NO_WINDOW=1` 不开 Edge 窗口，只起服务，可以用浏览器打开 `http://127.0.0.1:47615/` 检查。`KITSUNA_UPDATE_BASE` 指向本机假的 Pages，可以测下载和切换。
- 2026-12-07 实测：打包后的 exe 能注册本地档案、跑实战计算（子进程、羁绊线程、两个引擎都正常，榜单能显示），关窗口后自动退出，第二次打开只会让第一个实例再开窗口；假 Pages 上的新网页数据和引擎数据能下载并切换，页面先打开、更新后完成时当场切换并提示。

### 20.7 账号抓取：`scripts/client/capture.mjs`、`tools/capture/`

从 v0.2.4 开始，两个包都携带 `CaptureJob.cs`，由 Windows PowerShell 在开始抓取时加载。单文件 mitmdump 会启动子进程。旧逻辑只结束启动器，子进程可能继续持有端口和管道。即使 JSON 和完成标记已落盘，Node 等待的 close 事件也可能迟迟不到。

首次生成证书和正式抓取分别使用匿名 Windows Job Object。先暂停启动器，加入 Job 后才恢复执行。日志直接写入文件。清理时终止本次 Job 并检查活动进程数。宿主异常退出时最后一个 Job 句柄关闭，系统回收其中的进程。手动停止用每次独立的文件通知原脚本退出，正常退出仍由原脚本恢复设备。强制关闭不能保证设备恢复，见[恢复说明](../tools/capture/README.md)。

[隔离测试](../tests/capture-lifecycle.test.js)使用模拟设备和双进程监听器。另用发布包中的实际单文件程序、模拟设备和虚构完成文件复现旧版挂起，并确认修复后可自动返回。此项不涉及真实游戏登录。

用户决定（SPEC 第 10 节 2026-12-07）：桌面版里做成账号页的按钮，mitmproxy 打包进去；网页版另给单独的抓号小程序；抓到的原始文件保留在本机。前提不变：用户先打开 MuMu 模拟器，root 和日服 FGO 登录按 `tools/capture/README.md` 准备好（只做一次）。

- **同一个脚本**：桌面版、抓号小程序和仓库里的 `tools/capture` 都用 `capture.ps1` + `kitsuna_capture.py`（见[抓取说明](../tools/capture/README.md)）。脚本先找旁边的 `mitmproxy\mitmdump.exe`（打包带的），再找本机安装的 mitmproxy。`-Open` 让抓到后打开文件所在文件夹（抓号小程序用）。
- **桌面版**：`app/capture/` 放脚本和 mitmproxy。本机服务的 `POST /__client/capture`（同源检查和其他 `/__client` 接口一样）：
  - `{ op: 'check' }`：运行 `capture.ps1 -Check`，只检查，不改模拟器，返回 `{ ok, lines }`。
  - `{ op: 'start' }`：运行 `capture.ps1 -Yes -Out <本机目录>\Captures`，逐行返回 `{ type: 'log', text }`，最后返回 `{ type: 'done', name, text }`（抓到的文件内容）或 `{ type: 'error', message }`。同一时间只能抓一次。done 文件指向输出目录外面的不认。
  - `{ op: 'stop' }`：`taskkill /T` 结束脚本（连同 mitmproxy），再运行 `-Restore` 恢复模拟器的代理和证书。页面关掉、刷新（连接断开）或关窗口退出时也会这样做。
  - 页面（`src/ui/account.jsx` 的 `CaptureBox`）：开始前用确认框列出对模拟器的临时改动。抓到后把文件交给原来的导入流程（`candidates` → 预览 → “先备份，再替换快照”），确认后才改账号。`window.__KITSUNA_CLIENT__.capture` 为真时才显示（客户端里有 `app/capture/capture.ps1`）。
- **网页版**：`CaptureHelp` 给出抓号小程序的下载地址 `https://github.com/<仓库>/releases/latest/download/Kitsuna-Capture-windows-x64.zip`（文件名不带版本号，地址才固定）和步骤；抓到后用原来的“选择文件”导入。
- **打包**（`build-client.mjs` 第 6b 步）：mitmproxy 取 `MITMPROXY_DIR`（默认本机 `C:\Program Files\mitmproxy\bin`）里的 `mitmdump.exe`：官方 zip 里是单文件版（只有 exe，约 21 MB）；本机安装版旁边还有 `_internal\`，有就一起复制。连同 `tools/capture/mitmproxy-LICENSE.txt`（MIT）放进 `app/capture/mitmproxy/` 和 `release/Kitsuna-Capture/mitmproxy/`。抓号小程序另有 `capture.cmd`（带 `-Open`）和 `使用说明.txt`。`--zip` 时多压一个 `Kitsuna-Capture-windows-x64.zip`。
- **GitHub Actions**（`release.yml`）：下载官方 `mitmproxy-<版本>-windows-x86_64.zip`（现在 10.2.2，和本机测试用的版本相同），核对 SHA-256（`MITMPROXY_SHA256`，2026-12-07 下载核对后填入，换版本时要重新算），解压后运行一次 `mitmdump --version` 确认能用、版本对得上，再把它所在文件夹设为 `MITMPROXY_DIR`。两个 zip 都发布到 Releases。注意：本机实测抓取用的是安装版（exe + `_internal`），发版用的是官方单文件版。
- mitmproxy 生成的证书在 `%USERPROFILE%\.mitmproxy`（和单独安装时一样）。
## 21. 实战结果、打法和精细降配的显示（SPEC 第 10 节 2026-12-07）

- **数据**（`build-data.mjs`）：
  - 从者 `si`：三个主动技能的图标编号，每个技能位取最新强化版本（`priority` 最大）。地址是 `static.atlasacademy.io/JP/SkillIcons/skill_<5 位编号>.png`。
  - 从者 `np`：宝具色卡，1 蓝（Arts）2 红（Buster）3 绿（Quick）。
  - 礼装 `ev`：技能里写的活动编号（活动加成礼装）；章节 `wars[].ev`：所属活动。选礼装时本活动的加成礼装排在最前（`common.jsx` 的 `questEvent`、`eventBonus`）。
  - 顶层 `mysticCodes`：`{ 编号: { name, cn, skills: [三个技能的图标编号], figure: [男主角立绘, 女主角立绘] } }`，来自 Chaldea 的 mysticCodes、baseSkills 和 mappingData 的 `mc_names`。加 `cn`、`figure` 时 `DATA_FORMAT` 改成 3。
- **图标**（`src/ui/icons.jsx`，参照拉普拉斯的战斗记录）：技能 = 使用者头像 + 技能图标 → 目标头像；魔术礼装技能 = “礼装”标 + 技能图标；
  指令卡 = 从者头像 + 彩色大写字母（红 B、绿 Q、蓝 A，用户指定），指令卡 ATK 强化（例如 +500）和纹章另标，右下角是第几张；宝具 = 头像 + 字母 + “宝具”标；助战从者另标“助”。
  前排三格整场不变（手牌搜索不处理换人），所以动作里的位置直接对应出击时的前排第几格（`fieldTeam`）。
- **结果卡片**（`joint.jsx` 的 `Plan`）：头部一行是名次、羁绊和状态标签（名次已证明、无需/需要培养、发牌覆盖、精细降配进度）；
  下面依次是“队伍”（六格 `BattleTeam`，礼装名悬停看卡面；魔术礼装 `MCName` 悬停看男女主角立绘）、“打法”、“培养”（含精细降配），
  羁绊明细、助战实际配置、战斗记录收在最后。不写“借谁首发”：助战格已经有头像。榜单上方只留一行进度，计算条件和搜索细节各收进一个折叠。
- **按手牌查表**：`hand-view.jsx`，选卡和打法都用图标，收在“打法”下面。
- **打法**（两层）。界面只显示第二层的结果，完整查表（逐面点选手牌）收在下面。
  - 输入是验证过的手牌策略树（完整打法）。分支的概率 = `ways / totalWays`。
  - 目标（用户口述的例子，`tests/fixtures/oral-example.js`）：每面写成“如果手里……就……否则……”；结论是确定的操作（技能、选敌、宝具位置）
    加上对普通卡的要求（“必须有主手红卡，其余任意”），以及“接下来按第几面的哪种情况打”。“随便出”只是要求为空的特例。
  - **出法的等价**：两种出法打完后，后面能用同一套打法打完，就算等价（和节点的等价是同一个关系）。引擎在审核里判断：
    最后一面同样通关；其他面打完的状态摘要（`_digest`）完全相同；或者状态不同，但把后面的打法从那个状态重放一遍，通关比例不低于原出法（`widen`）。
  - **第一层 归纳**（`src/solver/playbook.js` 的 `summarize`，不调用引擎）：
    - 分段：第几面、这一面里第几次换牌后。
    - 划分“情况”：从最后一段往前，把同一段里打法相同、去向的情况也相同的节点归并，每段最多 `MAX_CASES` = 6 种。
    - 每手牌的“要求”：引擎报出的效果相同的出法集合（`opts.allowed`），用特征（某骑某色的卡、某张卡、第几张是什么）概括成约束，
      并核对“满足约束的出法都在集合里”（`soundCons`、`assignCons`，最多 `MAX_CONS` = 4 个特征）。概括不了的退回挑卡顺序。
    - 每种情况各自贪心找最多 6 条完全准确的规则，条件只用当时的手牌，优先用“手里有……”这种正面条件；剩下的写“否则”。
    - `outline(root)` 只编号节点（不归纳），给原样审核用。按对象身份记节点：`summarize` 和 `buildPolicy` 必须用同一个策略对象。
  - **第二层 引擎审核**（`src/solver/playbook-verify.js` 的 `verifyPlaybook`）：
    1. `literalPolicy` 把完整打法原样交给引擎的 `auditPolicy`，每手牌拿到效果相同的出法（`branchInfo[tag].ok`）。
    2. 归纳规则，`buildPolicy` 转成策略（沿用完整打法的发牌结构；每个节点按玩家以为自己所在的情况出牌；约束放过的出法里优先用完整打法自己的那种），再审核。
    3. 打不过的发牌，和“其余任意”对某手牌不成立的（`looseBranches`），加大分量重新归纳，最多 4 轮。
  - **状态摘要**（`_digest`）：字段以 Laplace 撤销用的存档为准，2026-12-07 逐项对照，取舍见 SPEC 第 10 节（收战斗点数、状态生效标记、状态先后（只记排第几）、牌库里 Kitsuna 会读的三样；不收伤害记录和 Laplace 的 currentCards / remainingCards）。只收后面真的会被读到的东西：收了没人读、但随出法变化的字段，会把每种出法都分开，打法变回挑卡顺序。Laplace 改了存档的字段，这里要跟着改。
  - **引擎**（`engine/lib/kitsuna/hands.dart`）：`auditBranch` 把一手牌里“宝具位置不变、普通卡任意选任意排”的出法各模拟一回合（按“打之前的状态 + 出法”记忆，`simMemo`）。
    打完状态不同的出法按状态分组，`widen` 在原出法的结论算出来以后，从每个状态把这条分支后面的打法重放一遍（`dry` 模式：不记失败、不再逐手检查），
    比例不低于原出法就加进 `ok`。按状态记忆（`equivMemo`），每条分支最多试 8 个新状态，总时间由请求的 `equivSeconds` 限定；没试的出法不算相同（只会写得更严）。
    `verifyPlaybook` 给原样审核最多 120 秒、之后每轮最多 60 秒，合计不超过 `EQUIV_TOTAL_SECONDS` = 240 秒。
  - 审核模式的所有容错分支都以 `audit != null` 为前提，只有 `auditPolicy` 请求会打开；搜索、证明、精细降配都不发这种请求。原来的验证和重放照旧遇到第一个打不过的发牌就整体报错。
  - **什么时候审核**：只有用户点开某条结果的“打法”时（`battle-details.jsx` 的 `ReplayHands` → 本机服务的 `playbookRequest`），并且这条结果已经验证过关（`canAuditPlaybook`，界面和 `scripts/local-solver-worker.mjs` 各查一次）。结果（`waves` 等）存进 `verification.playbook`，只影响打法栏的显示。
  - 显示（`src/ui/playbook-view.jsx`）：每种情况一段，分“什么时候 / 选敌人 / 开技能（带顺序号）/ 出卡 / 要求 / 接下来”几行，情况按上游规则提到的先后排字母。
  - 实测：口述例子的完整表（2751 + 3003 × 4 手）推回了口述的规则，5 秒，零失败；三面本（关卡 94139009）和单面的剑冠美杜莎每面都是“随便出”，没有挑卡顺序。
  - 测试：`tests/playbook.test.js`、`tests/playbook-verify.test.js`（假引擎、口述例子、真实样例的审核结果）、`engine/tool/hands-regress.mjs`（真引擎的 `auditPolicy`，含 `equivSeconds` 只会增加 `ok`、不改失败清单和覆盖率）。
- **精细降配**（`training.jsx` 的 `TrainingRefine`、`RefineTable`；状态存在 `src/ui/refine-store.js`，按结果条目保存）：
  算法不变（`src/solver/refineTraining.js`，逐项比较的极小元）。纹章不算培养：`trainingCost` 不计纹章，`onlyCodes` 判断“只需调整纹章”。显示改成对比表：每列一套练法，每行一项培养（`trainingItems`），
  另列“改动项数”和“省在哪里”（这一项是几套里最少的）。排列先后只为方便看。
  “算完后自动做精细降配”（`AutoRefineOptions`，设置存在 `autoRefine: { on, count, minutes }`）：主搜索自己结束后，`Boards` 按名次一名一名调用 `startRefine`，
  无需培养的跳过；主搜索是中途停止的不自动开始，给一个按钮。本机服务一次只跑一个任务，所以自动降配进行时，别的降配、打法审核先停用。
- **后排可换成**（`src/solver/rearSwaps.js`、`src/ui/rear-swaps.jsx`）：本机服务的 `rearRequest` 只算羁绊（不开引擎），`rearCheck` 用同一套打法重放一种换法（`replayRequest` 的 `fresh`：换过的格按账号现有练度重新组队，不和保存的出击配置比对）。羁绊用 `searchSettings`（从 `jointSearch` 抽出来的，保证和搜索一样）+ `prepareSupport` + `buildInput` + `evaluateLayout`，先核对能算回原结果的 `scoreDetails.value`。运行时保存了搜索用的 `searchSettings` 和 `restr`；旧结果没有就提示重新计算。本机服务一次只跑一个任务：精细降配、打法审核、路径重放和后排核对都经 `refine-store.js` 的 `localJob` 排队。测试 `tests/rear-swaps.test.js` 用纯羁绊优化器（另一套代码）把每一种列出的换法锁定重算。
- **名次之间的已验证方案**：`src/ui/archive-place.js` 的 `placeArchive` 把 `verifiedArchive`（结束或停止后才有）按羁绊分进各名次之间；`joint.jsx` 的 `ExtraPlans` 显示成可展开的框。测试 `tests/archive-place.test.js`。
- **本机服务同时两个任务**：`scripts/local-solver.mjs` 按输入字段分“主搜索”和“附带任务”（`isSideJob`），各一个槽，停止按各自的 `runToken`。桌面版的“计算中不自动退出”等两个都结束才放开。测试 `tests/local-solver.test.js`。
- **设置区**（第 4 节）：分“算什么 / 助战 / 培养”三组，填写说明收进“?”（`help.jsx` 的 `Help`、`Field`），加成、发牌与概率、敌方版本与场地、外观、参战礼装、断点续算折叠。
- **开发预览**：`npm run dev` 后打开 `http://localhost:5173/#preview-playbook`（打法：真实样例、口述例子、手搭样例）或 `#preview-result`（结果卡片和精细降配对比表，数值是造的）。正式构建不包含。


### 实战榜与已验证方案（2026-12-07）

search.js 的 record 在主榜截断之前登记已验证方案。按布局、实际队伍、助战、魔术礼装、培养档和策略内容去重。每条记录标明适用榜单，较高培养档沿用较低档可行解。断点按同一摘要保存。每次进度只带累计数和正常榜单，首个有效名次即时推送。正常停止或完成才输出 verifiedArchive。手牌策略沿用增量传输，导出时恢复完整内容。界面排除当前榜内和组内已可见的记录，每页十条。

归档不参与证明。额外开销来自记录、断点、排序和传输，随已发现方案及策略大小增加。异常断线时最后一个进度包可能没有完整列表。可用同版本同输入断点恢复。

## 22. 新实战计算（普通多面本，SPEC 第 10 节 2026-12-09 至 12-10）

普通多面本的实战计算换成这条线；冠位战照旧用原来的联合搜索，试伤发现是单面本时也退回原来的搜索。
只换了“找哪套队伍、怎么打”的算法，结果仍用原来的结果区显示（第 21 节），打法栏、精细降配、后排可换成、收藏照旧可用。

### 22.1 流程：`src/solver/practicalRun.js` 的 `runPractical`

**外观与切换**（2026-12-15）。`combatForms.js` 按本机引擎数据计算外观签名，目录分片、时间戳或数据对象变化后重新建立。`formRoster.js` 给同一从者的不同开战选项分配本轮内部编号。试伤和组队使用内部编号，判断难度按实际从者计数，同人不能占多个名额。实际羁绊计算前还原编号和己方、助战的可选外观。重放、手动核验和前排礼装重配沿用上场外观。已锁定的羁绊分组被压缩后，需要把结果下标映射回图鉴。

引擎 `probe` 可返回 `profile.npForms`。读本按面合并单体、全体等分工，充能和增伤只用于估计。若变身由宝具触发，`openingScripts` 尝试在更早的面腾出一个宝具位。实战搜索由当时技能、冷却和按钮决定后续形态，以引擎实际选到的宝具为准。已执行的按钮、颜色与宝具编号随打法返回。当前依然受候选、算量和时间限制，达不到试伤预期时不得直接入榜。

1. 参与的从者：这个关卡的候选从者（`practicalSettings.js` 的 `questCandidates`，按分层 `servantTiers.js` 或自己选的名单），可以有账号里没有的（用加入时填的配置）。只决定前排参与作战的三人。
   后排（只拿羁绊）另按“后排范围”（`rearRange`，普通本共用一份：账号已有角色 / 全角色，再加减；或只用我选的）。计算页开算时用 `withRearRange` 把候选换成后排范围，
   范围里账号没有的记进 `rearOwned`（`searchSettings` 当作有，礼装照旧只用账号的），交给本机服务（`practical.bondSettings`），也存进结果的 `searchSettings` 给“后排可换成”“前排礼装攻击力”用。
   “只算羁绊”（`app.jsx`）六格也按后排范围。冠位战和单面本（原来的搜索）照旧六格都按候选从者（`withQuestCandidates`）。
   候选从者没设过时的默认（`defaultCandidates`）：冠位战、单面本三层全选，多面本和不知道几面的第一层。面数（`questWaves`）先看开算时发现的
   `s.questWaves`（键 `waveKey`：关卡/阶段/敌方版本），再看编成限制简表的 `waves`（`summarizeRestrictions`，数据里的 `quest.r` 或页面现场读的；
   选了别的敌方版本就不看）。页面把面数传给本机服务（`practical.waves`），`runPractical` 用它定参与名单；试伤发现是单面本、这关又没设过时，
   本机服务按单面本的默认重算候选再退回原来的搜索，并发 `questWaves` 消息让页面记下。
   人够不够（`enough`）等助战名单出来再数，规则和 `allowTrio` 一致：己方 3 位，或己方 2 位加 1 位单独编号的助战；助战限前排时三人里要有能借的。
   助战位置以编队里锁的助战格为准（和页面一样），其次才是“可借助战”里存的位置。面数不知道、人又不够时，不试伤，只用引擎的 `rearCatalog` 读面数，单面本就退回原来的搜索。
2. 计算基准（`benchBuild`）：培养上限和账号现有取高的；单卡强化默认不加；HP 芙芙不动；ATK 芙芙最低 1000；宝具等级和礼装攻击力按“培养 / 计算基准”，冠位从者按账号（多 1000 ATK）。
3. 单人试伤、“出手者 + 辅助”实测、读本（`questRead.js`）、打法方案（用户勾掉的不试）。
4. 组队找打法（`practicalRace.js`）：三人组按读本列出（`questTeams.js` 的 `teamStream`），引擎 `planSearch` 按最弱牌规则找打法；羁绊上限在后台线程算（`practicalBondWorker.js`）。本机普通搜索和两榜联动的三面战斗榜使用以下规则。
   - `rankNominees.js` 和 `frontBands.js` 给高分前排排优先级。适用时对固定礼装按羁绊效果分组，按具体前排查分，保留不同从者的战斗身份。其他情况用限时的候选计算和后台上界。无法及时得到分数时沿用原顺序。
   - `boardSchedule.js` 交替安排高分前排和原有队伍。追赶榜首期间可暂缓较低分的队伍，随后重新派发。达到预估高分、榜单填满或原队列耗尽时恢复补位，停滞期间也会尝试补位。榜首排名和预估分数只影响调度。
   - 多名榜未满时不单凭低于榜首就永久跳过一队。满榜后用已核验的末位分数比较，只有确定上界更低才按该阈值剪枝。仍遵守显式下限和同组去重。活动优先的累计羁绊目标、单面本和原来的核验规则不变。
5. 找到打法就换实际礼装照搬核对（`verifiedBond.js`：技能、目标、宝具、指令卡都照抄，引擎 `planCheck`），过了按羁绊进榜（前 N 名），其余进备选榜。
6. 可借助战：参与的从者里能借的，找到打法后再试“借来放前排”；不在参与名单里的（多是账号没有的）单独编号（`SUPPORT_BASE + 编号`），每队最多一位，只有“借来放前排”一种坐法，羁绊剪枝固定同组三名参战者，对允许的前后排助战站位分别用羁绊优化器求最高分。判断能否剪枝时，一种合法配装能追平本轮剪枝线即可放行，剪枝线升高后从剩余站位继续。只有全部允许站位的最高分都低于剪枝线才按羁绊剪掉这组。入榜另按实际战斗配置核验。

实验脚本 `tools/learning/from-scratch.mjs` 和 APP 的本机服务（`scripts/local-solver-worker.mjs` 的 `runPracticalJob`）调用同一份 `runPractical`。

### 22.2 引擎个数：按“给电脑留的空闲内存”

`practicalSettings.js` 的 `engineLimits`、`practicalRun.js` 的 `startEngines`、`watchMemory`。设置只有一个“给电脑留的空闲内存”（`keepFreeGB`，默认 2 GB）。
开算时个数 =（空闲 − 留的 − 后台线程每个 130 MB）÷ 每个引擎 700 MB，不超过上限（自动：CPU 线程数 − 2 − 后台线程数，最多 16；填了数字就是这个数）。
算的过程中每 5 秒看一次：少于留的关掉一个（`EnginePool.retire`，等它手上那一步做完），多出一个引擎再开一个（接进 `practicalRace.js` 的 `hooks.add`），两次之间至少隔 30 秒。
一个引擎在新流程里实测 646–714 MB（原来多面搜索的引擎 270–310 MB）。

### 22.3 结果交给原来的结果区：`src/solver/practicalEntries.js`

羁绊榜每一条转成原来结果区的一条：六格和实际礼装、魔术礼装、羁绊明细、培养改动（账号现有 = 出击配置里只把培养项换回账号的）。
简明打法（`weakHandProgram`）逐面保留技能、选敌和宝具位置。宝具清场或随便出都能过的普通卡位标为“任意卡”。需要看牌的面显示选卡条件，暴击沿用核验时的保证值。

自然发牌有两个普通卡位时，`plan_cards.dart` 用已有的有序试打结果检查两个方向。若某从者某颜色的一张实体配另一张牌失败，或跨面状态不一致，该位置就排除这个标记的所有实体。被排除的实体少于五张，每手就至少有一张可以放在这个位置，另一张可以任选。计数保留同色牌的份数，不能重复用同一张。末面可以附送另行核过的顺序。这个判断不需要逐手模拟。输出 `pickRule.at/except/also`，由 `proofPlan.js` 按实际站位还原。严格任意卡和强制锁卡另行处理。

`practicalRun.js` 在试伤前合并可确定的前排锁装信息。`supportOpenings.js` 给辅助宝具增加开局出手的机会，最多提前调度一组有希望的连发分工。提前调度仍检查原有候选限制、方案开关和御主礼装名单，原搜索继续保留。相同实装只复用已有完整证明，单次试打候选不能直接入榜。
存下照搬核对用的出击配置（`verification.request`）和固定打法（`fixedPlan`）；要再打一遍的地方（`substitutes.js` 的 `replayRequest`）直接用它，不按账号重建。新算法只模拟前排三人，“后排可换成”按只模拟前排的方式显示。

<a id="manual-check"></a>

### 22.3.1 备选榜手动核验

2026-12-13 新增 [跨面增伤与卡位](manual-effects.md)。`manualTables.js` 按需读取本次三人的技能和宝具提示。`manualEffects.js` 组合长增益、当面降防、出星和已勾选的御主礼装。此前已经使用的充能或减冷却能在新礼装里找到替代时，按新技能槽位放回原来的位置。没有找到时降低优先级。新增请求只从 `manualSprint.js` 发出。

1. `local-solver-worker.mjs` 同时启动引擎和准备编成。首个请求会等待引擎的能力检查。主搜索和精细降配不调用本轮的优先修补。
2. `verifiedBond.recheck` 检查备选来源、助战分区和实际配置，沿用已有确定结论。保留原打法及原装直接换手的机会。旧记录没有可信的失败提示时，回到实际编成复查。避免从换手后的其他失败推断原打法的缺口。
3. `manualCandidates.js` 根据失败面、当前出手者、充能缺口、冷却与礼装效果提名。切换御主礼装时先清掉旧礼装操作。评分仅用于排序。预估不够也不会取消原来的搜索。
4. `manualSprint.js` 只在本次核验插入一轮优先尝试。从最高分编成开始，在同分、助战和前排相同的编成间尝试重新分配攻击力。前六个建议优先分散到不同的礼装与调整方式。每次出现新的阻塞时，最多追加两项，沿一条修补链最多四层，本轮最多九次有返回的后续修补。然后用少量试算调整出手者和技能。每次按原技能提示试算最多 80 次，按礼装重排试算最多 40 次。最后这一步优先尝试最多七件礼装。数量限制均只作用于这轮额外尝试。
5. 快速清场建议用同一实际编成、同一件御主礼装和新技能顺序做固定打法核验。只有完整证明通过才结束。短试和原搜索的失败缓存分离。若没有通过，按原试算额度继续深搜，包括没有优先尝试的礼装。进度中的“请求”按实际引擎请求数显示。

6. [分批核验](manual-effects.md#分批核验)改变了照搬和深搜的先后顺序。在所有请求都未通过的对照中，比较完整请求的 SHA-256 和各自出现次数。该检查只覆盖所用输入和失败轨迹。它不能推断其他输入在相同时限内一定能走到同一步。若提前找到另一条符合要求的打法，仍按首次通过结束。

### 22.4 精细降配：`src/solver/practicalRefine.js`、`src/ui/practical-refine.jsx`

只降 ATK（等级 + ATK 芙芙）和追加技能；普通技能 10、单卡强化、HP 芙芙不动，ATK 芙芙最低 1000。
判断能不能过：技能、目标、宝具照原打法，普通卡按最弱牌规则当场判断（`planCheck` 不带记录里的卡和每面级别；只放宝具 / 宝具 + 最弱几张 / 最差一手里挑最强几张都算过），不重新找打法。
等级和芙芙在战斗里只加 ATK，所以每位只算“从者本身 ATK（等级给的 + 芙芙）最少要多少”（S）；每级的 ATK 按从者数据算（`atkCurves`，和引擎的 `SvtExpData` 一样），页面上等级 ↔ 芙芙直接换算。
开始时：找影响这关的追加技能、两个起点（先降 ATK / 先降追加技能）、谁和谁联动（一位拉满，另一位少 40 还能不能过）。之后改追加技能、“按这个定下来”时，本机服务按页面上的选择重算还没定的几位（`mode: 'need'`），最后核对整套（`mode: 'check'`）。
提速：S 找到 20 ATK 以内就停；按空闲内存最多开 4 个引擎，二分时同时试几个值。普通卡当场判断一套约 0.5–3 秒（宝具清不掉的面要逐张量卡，Laplace 出手后还要跑敌人回合），照抄卡约 0.2 秒。

## 23. 锁卡和活动榜的精细降配

`refineCards.js` 在原打法失败后才尝试重选自动锁卡。固定颜色需要核对引擎返回的实际手牌、颜色和出牌位置。中途锁卡可能改变回收，`practicalRefine.js` 保留已知可行点并补测较低档位。降配过程中使用实际可培养值，呈现的打法来自成功核验。

`refineStages.js` 从活动榜完整记录提取不重叠的覆盖区间。战斗输入和打法完全相同才合并。`activityRefine.js` 先试上次失败的阶段，给每个不同的前排配置套用同一份己方培养数据，保留阶段各自的礼装和助战。每个候选都要通过全部阶段。各段分别试出的练度仅用于生成候选，不直接作为推荐。短试和深算都有范围限制。

启用联动时，`linked-engine.mjs` 可在内存不足时通过 `linked-borrow.mjs` 将同关卡核验交给主搜索的进程池。每次只借一份，按引擎实际忙时节流，普通请求顺序不变。独立核验和共用核验均可单独停止。

## 24. 交互核验与精细降配

`practicalRun.js` 只在参考前排的局部环境补充未参加自动试伤的己方从者。运行中更新参考分数的消息只携带三个前排格，服务端使用本轮持有数据和编队限制重新计算。没有验证战斗，也不直接算一次通关。

`manual-battle.jsx` 将导入的实际站位和已保存的技能、宝具下标对齐。空位、未指定和具体礼装分别表示。图鉴输入和实装分开处理。指定打法走 `manualBattle.js` 的固定回放。指定前排三格礼装（含明确不带）且库存唯一时，先锁实装求最优后排。只有全部身份、形态和礼装匹配且后排已证优才可止步。该分数不写入自由配装上界。自动配装、实装有歧义或未确定时沿用原流程。只有合法实装的回放能进入排行榜。纯模拟结果不作为主搜索的下界。

`scripts/interactive-slot.mjs` 在同一版站点和战斗数据下暂存一份空闲进程。打开编辑器或展开可核验条目时可提前准备引擎。主搜索启动时释放空闲进程，内存不足、过期、数据切换或连接异常也会淘汰。进程内的实际编成按账号、关卡、搜索设置、前排和礼装等完整条件匹配。固定回放按完整战斗请求匹配，只保存已完成的结果。停止或达到证明上限不等于不可行。

`manual-ahead.mjs` 只在有余量时提前试没有固定手牌证明的分工。主引擎等待另一台引擎时，也可以接下一份独立试伤，等待结束后不再给它派发额外任务。每台同时最多试一份，额外任务沿用用户的引擎数量和内存限制。遇到需要证明的候选、取消、错误或不能确认预取已完成，交回原请求。手动重搜和比较御主礼装按原顺序使用结果，先返回的任务不能跳过排在前面的候选。

交互重搜改动后两面的分工时，引擎可复用同一实装、同一首面、完全相同施技与选敌顺序的第一面试伤。只用于未锁卡且出宝具的提名，扣除与原试伤相同的试算次数。最近的首面试伤按实存条数共享总容量，切换御主礼装不会因一个小表占用整份容量。剩余额度不足时按原流程逐步试算。锁卡、后续回合的状态和最终通关判定仍由引擎实际核验。回归入口为 `engine/tool/interactive-regress.mjs`。

降配按原序分批验证 ATK 和追加技能。锁定追加的档位先显示，解除锁定后补齐允许的其他档位。本轮比较御主礼装时先找推荐点，打开联动面板时从原起点恢复档位。验证仍使用可实际达到的等级和芙芙，并保留活动周回每一段的核验。

深算多件御主礼装时，在已有引擎里同时推进至多两件。各件保持独立的降配顺序和停止条件，最终按原顺序处理同分。固定回放的牌序证明在首次施放御主技能前可以复用。引擎核对实际装备、技能数、顺序、等级、冷却和特性。即使没主动施放御主技能，也可能有技能读取御主可用技能的特性。首次使用御主技能后、锁卡、手动详细诊断及提名试伤均不跨御主礼装复用。本次实际配置仍逐面施技、重放并提交跨面状态。

在固定打法和御主礼装深算的推荐起点上，用可实际培养的概念礼装等级、从者等级和芙芙再试相邻较低档。连续 ATK 试算可以停在 20 以内，但取整后可能跨档，上一位取整的余量也可能降低下一位的要求。只有整队验证通过，才继续在这个人的更低档中试探。保留原联动表的中心和所有原档位，把补查得到的档位加到原表里。补查不对伤害或 NP 回收作单调性保证。出现异常、预算不足或结果未验证时保留原结果。这一步只在用户请求的降配中执行。

## 25. 锁定前排、活动候选及培养预设

普通多面本中，`lockedFront.js` 识别三格都指定己方的情况。先用 `supportSettings` 把助战编辑格转成独立条件。在不固定位置、后排能接收让位者时，N 名可借助战至多生成 1 + 3N 种来源组合，然后分别展开参战形态。助战身份用独立编号，允许同名的关卡也不会混用宝具、礼装或回收。让位者整格移动，其他已锁格不变。禁重复关卡把已选助战从己方合法池剔除。

`frontArrangements` 按相同关系落位。`fixedUpper` 按实际六格和羁绊形态组缓存分数，不复用不同助战的战斗结果。无合法座次才直接排除，异常或未证完的上界保留为无穷大。羁绊按实际前排、礼装和可选后排求值。参考下限、后排替换、礼装重新分配和活动周回按相同关系还原锁定。

`questRead.js` 里，克制和特攻影响优先级。锁定三人的小池可直接按分工核算。大池保留原优先项和实测已清场者，按需补入估计足够的组合。已生成的组合延后补齐其他分工，沿用同一队的去重和核验记录。该顺序不构成穷尽性证明。

`bonusCandidates` 和结算共用活动羁绊数据。单关候选按已选层与活动名单取并集，排除项只作用于活动名单。全局分层的批量操作则把选中的从者写入目标层。`CandidateBatch` 只在确认时写入名单和逐人配置。未持有者的模拟练度与持有者的逐人目标分开保存。没有逐人值时按当前培养设置生成。自然等级优先取可选字段 `lvMax`，旧数据仍可按星级计算，无需更换数据格式。

## 26. 手填核验和纯羁绊名次

`manualSkills.js` 按引擎分片和外观隐藏表提取技能的再临要求。`manualBuild.js` 供界面和本机服务共用。`manualScope.js` 复制本条记录要用的编成，只覆盖手选项。先占用未变的己方礼装，再匹配新选的副本。合法替位后，己方保留对应的形态和装备。`manualBattle.js` 按当前配置调用固定打法核验。无法组成合法六人队时，指定完整的三人配置可单独试打，不能据此上榜。

手填超出范围时，本机服务保管核验过的结果。界面只提交一次性凭据和是否入榜的选择，不提交分数。确认前不传入排名或主搜索。确认时检查轮次、数据及当前参考下限。确认后沿用普通的榜单去重和名次比较。自动搜索的候选及剪枝规则不变。

`bond-ranks.jsx` 按本次计算标识管理一个独立的 Worker，使用 `pureBondInput`。最多运行 10 秒。只在主搜索开算时启动，在没有主搜索时则由独立手填的首次入榜触发。所有后续结果查同一个分数表。上一次任务的消息不可更改新一轮结果。

`rankBondScores` 与 `optimize` 共用预处理、上界和按羁绊分组的求解过程。按上界从大到小展开待查的礼装分支。分支展开后，子分支上界不超过父分支。已经算出的分数不低于所有待查上界时，其前面的高分项已全部确定。剩余分支至多增加同分项，因此同分的最前名次可安全发布。先报告确定的最高分，再按进度补充已确定的名次，最后仍按未展开上界过滤。对照不生成替换名单，不参与战斗排名或剪枝。

## 27. 普通多面本的礼装和五张发牌（v2.1.3 起）

### 御主礼装和降配（v2.1.5）

普通搜索的 `questTeams.dress` 用每位出手者的伤害占比和宝具颜色排序。单体增伤按技能分组后只能分给一个目标，群体效果分别计算。`possibleCodes` 和羁绊上界不使用这份估计淘汰方案。`plan_check.dart` 优先让御主魔放匹配当前形态的宝具，充能同样可达时优先能覆盖后续的队内群充。实际编成通过后，`alignedCode` 只在错色且有兼顾原充能与增伤的已选替代时，建议一次额外回放。回放未证实时保留原解。用户指定的重放不自动换装。

普通榜点击比较时，`refineRoster` 补回己方的账号宝具等级，保留原解的技能、助战和培养上限。短试和深算共用 `accountRoutes`。它先试有限的跨面换人、群充前移、保留短效增益和允许的概念礼装换位，再按实测缺口给御主技能选面和目标。每个推荐都检查实际编队和出牌限制。原计划和新计划同时可用时，先比额外宝具等级，再按所选的 ATK 或追加偏好比较。并列方案各自保留验证过的打法、等级和礼装，调整面板沿用所选方案。全程活动降配仍按逐段验证的约束计算。

### 纯羁绊名次和战斗榜（v2.1.4）

`optimizer.js` 的 `leaf` 以实际助战排位、礼装效果和成员分组共同标识一套方案。`optimize` 和 `rankBondScores` 共用这一标识。助战位置固定时只保留指定排。两排都允许时只在同排内合并等价方案。

普通多面本的 `bondRace` 对借用身份和实际配装分别验证。羁绊上界用于判断能否追上已验证成绩。纯羁绊名次不代表战斗已通过。锁定礼装的搜索和自由配装的实装核验分别由 `balanced-race.test.js` 覆盖前排助战失败、后排助战通过的情形。

### 实际前排

`supportMoves` 从助战的编辑格和可移动的己方名额生成合法的前后排。只有“程序选人＋指定礼装”整体移到空格。指定的己方和明确限制的助战位置照旧处理。活动规划、纯羁绊、参考线和实战要遵守相同条件。

`practicalSetup` 区分全自动和已指定礼装两条路径。“不带”也是明确的指定。读本的单人和双人试伤使用符合锁定的样本，只用于生成分工和排序。正式搜索在 `searchTeams` 确定可组成的实际六人，按出战者、助战身份、战斗形态和实际礼装去重。相同穿法只试一次。换穿后按 `matchOrder` 映射技能、宝具和目标编号，保留原选敌。后排不送进战斗引擎。直接在实装上得到完整证明后，`acceptReal` 复用该证明。删减技能属于不同打法，必须再核验。

勾选额外参战礼装时，先尝试常规实装。只对开放的己方前排按需分配额外候选，每次只取一份。锁定占用的副本不再可用。候选只用于本次配装，降配中不会变成手动硬锁。

全自动且没有额外参战礼装时，仍允许按基准攻击力找打法。实装核验只为有合法编成的路线建立备选。停止时记录未决数量，失败与未完成分开显示。候选排序只影响先后，普通战斗榜仍由已验证的结果确定分数线。

### 允许看五张手牌

单宝具加两张普通卡时，`plan_cards.dart` 先按指令卡实体、从者和颜色求有序组合。相同标记的刻印、强化和可能的暴击分支都要通过，同组规则的后续状态要一致。后续资源按保守值传递。强制发牌、指定锁卡颜色和禁止挑牌走各自的逻辑。

`PairCover` 用位集合表示实体卡。已验证的一种出牌方向可在两张不同的牌之间连一条边。若还存在五张两两不相连的牌，就优先补算这手牌中的组合。没有这样的五张牌时，每一手都有至少一种已验证的选法。输出仍保留出牌方向。不能提前确定时，回到完整的组合检查。只有找到确实没有可用组合的一手才据此报失败。测试用 `cd engine` 后运行 `dart test/pair_cover.dart`，以独立的五张牌穷举核对。

## 28. 从者羁绊等级和降配回写（v2.1.6）

### 羁绊等级

`src/account/bondRanks.js` 统一处理等级、上限、筛选和批量选人。账号快照、日服登录数据和 Chaldea 导入都保留 0 和未记录的区别。沿用 `bond.<svtId>` 的手动覆盖和原有的绊 15 状态，不改账号版本、公共数据格式和羁绊公式。

`src/ui/bond-filter.jsx` 从当前资料读取等级。每个选择窗口保留自己的筛选条件，默认不限。等级筛选与已有名单、关卡、职阶和关键字条件取交集。多选在同一组等级内取并集。单击羁绊按钮只编辑等级和上限，不触发所在行的选人操作。借用位标明本人记录。区间和多选可以进一步限制为未达到个人上限。批量操作保留已有名单的追加和排除规则，指定仅用本次结果时才换成自选名单。

### 精细降配

`src/solver/refineAtk.js` 在固定概念礼装的情况下，以最初的总 ATK 为门槛换算等级和芙芙。`src/ui/linked-panel.jsx` 分开保存已验证搭配和拖动中的数值。只复用同一组追加技能下三人总 ATK 全部相同的结果。取整溢出不抬高门槛，停手后仅对新数值自动核验。上限不足时显示缺口，旧请求不能覆盖后续调整。

`src/solver/refineBoard.js` 核对本轮账号、前排、礼装和验证的打法。若仅普通技能、宝具等仍不同，按实际练度重放。成功后 `src/ui/refine-store.js` 按本轮和原编成记录通过的结果，更新所选御主礼装、队伍、打法、培养状态及收藏入口。单面等手牌证明只接受原队整套已通过的结果。原方案保留给后续试算。未完成的核验或活动周回中的单一分段不能据此覆盖战斗榜。

### 条件宝具与编辑器预览（v3.0.0）

- `openingNp.js` 只在开场可见的主宝具中比较优先级。`manualSkills.js` 从本机引擎数据读取形态、变身、选色按钮、复制目标与单体／全体范围。`manual-scene.js` 按施技顺序预览明确的选择。复制读取该步的目标宝具，不受后续换色影响。敌人按实际场地编号选取，界面展示开场 HP。增援、触发条件、命中和伤害以引擎结算为准。
- `temporal.js` 估算充能、空槽许可和卡色。`conditionalRoutes.js` 只为有空槽许可机制的队伍提名先试的时间线。提名失败后继续原有搜索，不使用估算代替完整发牌核验。手动打法和精细降配保留施技目标、按钮与宝具选色。
- 部分技能使较多的 NP 反而失去释放许可。核验中对有关从者保留会影响分支的槽值，按真实战斗处理普通卡与回合末的消耗。可调整追加时，精细降配也检查穿过条件门槛的等级。数据格式仍为 7。专项测试见 `engine/tool/np-state-regress.dart` 与 `tests/conditional-np.test.js`。
