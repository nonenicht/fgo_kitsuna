# 开发者文档：程序结构与逻辑

## 本机实战与当前适用范围

`src/account` 将导入快照、手动覆盖和培养限制投影到两页。Windows 通过本地服务保存加密档案。静态网页使用浏览器存储。实战依赖本地 worker，发布版静态页面不运行 Dart。

`scripts/local-solver-worker.mjs` 固定本次输入。搜索过程见 [实战说明](solver-hands.md)。`inventory.js` 为己方礼装实体分配内部编号，助战独立。`projectLayouts.js` 逐步固定成员、装备和羁绊形态，对剩余分支重求放宽上界。`appearances.js` 按战斗外观继续展开。`training.js` 与 `refineTraining.js` 分别处理培养候选和单条降配。完整六槽传至引擎。后排影响不能仅靠扫描技能名排除。

`checkpoint.js` 用本机密钥和 AES-GCM 保存见证及战斗游标，恢复时校验范围、重建外层队列。`requestTiming.js` 仅按实际派发记录并行请求耗时。关卡数据来源及未知处理见 [覆盖说明](../engine/tool/coverage.md)。旧版算法和测速文档仅描述对应版本。

这份文档写给接手这个项目的人或 AI：读完应该能知道每个文件做什么、数据从哪来、算法为什么是对的、要改东西从哪里下手。

- 用户怎么用：[README.md](../README.md)
- 需求、规则、用户做过的每个决定（**改规则前必须先看**）：[SPEC.md](../SPEC.md)，尤其第 4 节（结算规则）、第 10 节（用户的回答和补充）、第 11 节（待实测的规则）
- 每个版本改了什么：[CHANGELOG.md](../CHANGELOG.md)
- 给 AI 的工作守则：[AGENTS.md](../AGENTS.md)
- Python 版规划（还没写代码）：[python-plan.md](python-plan.md)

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
.github/workflows/         pages.yml（每天更新数据并发布网页版和引擎数据）、release.yml（打标签构建桌面版 zip）
docs/                      本文档、Python 规划
SPEC.md                    需求与全部决定
```

不进仓库的：`node_modules/`、`dist/`、`release/`（打包出的桌面版）、`.cache/`（下载的原始数据）、`public/data/`（生成的数据，CI 每次重新生成）、`.claude/`（Claude 本机调试配置）。

## 3. 数据流总览

```
Atlas Academy（游戏数据、关卡、图片） ┐
Chaldea（中文名）                      ├─ scripts/build-data.mjs ─→ public/data/data.json + version.json
OpenCC（日文汉字→简体字表）            ┘            （GitHub Actions 每天跑一次，发布到 GitHub Pages）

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
| `cells` | 6 格编队的锁定：`null` 留空 / `{kind:'own', id, form, ces}` / `{kind:'support', ces}`；礼装 `'auto'` 程序选、`null` 不带、数字指定 |

关卡编成限制现场取到的简表另存在 `fgo-kitsuna:restr2`（键里的数字是简表格式版本，格式改了就换键）。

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
  └ 候选从者合成“原子”（cost、绊15、形态掩码集合都相同），再去掉被至少 5 骑严格支配的（reduceAtoms）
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

## 11. 界面

- `src/app.jsx`：顶部标签页；“配队计算”页（`CalcPage`）= 关卡（`QuestPicker` + 编成限制说明 `RestrInfo` + 冠位从者选择）→ 6 格编队（`TeamGrid`）→ 选项 → 计算（新开 Web Worker，可以停止）→ 结果（`Results`）。
- 关卡选择：常用的（白纸化地球、冠位战）在下拉框；其余点搜索框打开 `QuestBrowser`（`src/ui/quests.jsx`）。搜索：关卡名（日/中）、章节、地点、编号拼成一段文字，用 `src/core/search.js` 归一（NFKC、全角半角、平假名→片假名、日文汉字→简体字、去掉标点空格）后做子串匹配，多个关键词都要出现。搜索框点一下才打开窗口，这样中文/日文输入法的拼写过程不会被打断。
- 结果（`src/ui/results.jsx`）：每套方案显示 6 格、每骑的羁绊和加成明细；“等价从者”可以点选替换（`evaluateLayout` 现场复算 cost 和羁绊）；礼装名鼠标移上去（手机上点一下）显示卡面（`CEName`）。
- 注意：`Plan` 里的小组件（`ResultCell`、`AltSvts` 等）是在 `Plan` 函数里定义的，每次渲染都是新函数，**自己的 state 会被重置**；需要保留的状态（展开、替换）放在 `Plan` 里。

## 12. 客户端与发布

- `src/data.js`：网页版直接读 `./data/data.json`。桌面版也读 `./data/data.json`，但这个文件由本机服务给出，是自带的和自动更新下载的两份里较新的那份。页面打开后问 `/__client/update` 有没有换新，有就重新读并切换（第 20 节）。旧的 Tauri 外壳和它的缓存逻辑已删除。
- 程序新版本：桌面版查 GitHub Releases 的最新标签，比 `package.json` 的版本新就提示下载，不自动更新。仓库名构建时由 `VITE_GITHUB_REPO` 注入。
- `.github/workflows/pages.yml`：推送到 main、每天北京时间 04:00、手动 → `npm ci` → `node scripts/fetch-engine-data.mjs .cache/engine-data`（下载完整 Chaldea 数据，生成 `manifest.json`）→ 带 `KITSUNA_DATA=.cache/engine-data` 跑 `npm run data`（网页数据和引擎数据用同一份 Chaldea 快照）→ `npm test` → `vite build` → 把 `.cache/engine-data` 复制到 `dist/data/engine` → 发布 Pages。
- `.github/workflows/release.yml`：推送 `v*` 标签 → Windows 上装 Node 26（生成 exe 要用 `node --build-sea`）和 Dart 3.14 → `dart pub get` → 检查标签和 `package.json` 版本一致 → 下载引擎数据、生成网页数据 → `node scripts/build-client.mjs --zip`（引擎用 dart 现编）→ zip 上传到 Releases。手动运行时只上传成构建产物。
- **发版步骤**：改 `package.json`（和 `package-lock.json`，用 `npm version x.y.z --no-git-tag-version`）的版本号 → 更新 `CHANGELOG.md` → 提交推送 → `git tag vx.y.z` → `git push origin vx.y.z`。不再需要改 `src-tauri/Cargo.toml`。

## 13. 测试

`npm test`（vitest）：

- `tests/gen.js`：用固定种子的伪随机数生成小规模随机用例（几骑从者、几种礼装、随机锁定格、冠位战、目标模式、NPC 占格、己方上限、助战站位限制……）。
- `tests/brute.js`：暴力穷举所有合法编队，用独立求值器 `evaluateLayout` 算分。
- `tests/optimizer.test.js`：对每个用例检查 ① 优化器第一名 = 穷举最优；② 每套结果都能被求值器复算出同样的分数、且没有违规；③ 列出的每骑等价从者换上去分数不变。另有公式的固定数值测试。
- 默认 300 个用例；`SEEDS=3000 npm test`（PowerShell：`$env:SEEDS=3000; npm test`）跑更多。v0.1.1 发布前 3000 个全部通过。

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
- **Python 版**：只有规划（`docs/python-plan.md`）。
- 编成限制里程序没处理的（等级、稀有度、总 cost、多场战斗不能重复用同一从者等，抽查里很少或没出现）只显示说明。
- `svtNum` 是否把助战算在内、`isNpcOnly` 的确切含义是按提示文字推断的；冠位名代戦按普通关卡处理（没有报酬位）。
- SPEC 第 11 节还没实测的规则：多骑绊15的 +25% 是否直接相加、助战前排 +4%、午茶助战 ×3、冠位报酬位能放的礼装、大流士肖像、仍可获得羁绊的绊15从者是否也给自己 +25%。
- 助战固定为“恰好 1 个”（SPEC 10.x 第 4 条）。

## 16. 开发环境备忘（Windows）

- Node 在 `C:\Program Files\nodejs`；第一次运行先 `npm install`、`npm run data`（数据不进仓库）。
- 本地开发服务器：`npm run dev`（Vite，端口 5173）。
- Git 的 `core.autocrlf` 是 true，提交时会转成 LF，提示 “LF will be replaced by CRLF” 可以忽略。
- GitHub CLI 装在 `C:\Program Files\GitHub CLI\gh.exe`。

## 当前本机实战入口（2026-12-06）

以下早期记录保留开发沿革。当前规则以 [手牌求解说明](solver-hands.md) 为准。页面由 Vite 本机服务连接 Node worker，再调用常驻 Dart 引擎。切换引擎后重启服务并新建计算。

- `src/solver/search.js` 维护各榜可行下界、未展开上界与受限模型证明。历史字段 npUpper 等在 proveHands 模式表示手牌上界。projectLayouts.js 拆分前排礼装，adaptive.js 调度，bondObjective.js 区分展示羁绊与字典序排序。
- `engine/lib/kitsuna/hands.dart` 负责发牌、精确概率、操作、时间片和重放。math_bound.dart 只提供必要条件。api.dart 构建满盘和额外参数。战斗 damage.dart 按实际卡色写入伤害、回收与出星公式。
- `engine/tool/boards-regress.mjs` 核对两树及活动加成，参数为引擎路径、数据目录、关卡缓存目录。hands-regress.mjs 和 hands-rules.dart 检查手牌。scripts/audit-grand.mjs 重新核对保存的榜单。

### 上界与调度

`initialUpper` 是同榜第 1 名纯羁绊上限，固定作提示分母。`rankBounds[k].upper` 是一般上界，`npUpper` 在手牌模式计入额外排除证据。两者都须覆盖仍可能出现的新前排。未展开节点可能贡献多个名次，因此保守地给各名次保留其上界。已展开前排只按同一排名身份计一次，取已知可行分和未决分的较高值。

`projectLayouts.js` 按分数非增顺序拆分首发礼装，后排每次重新最优补全。当前档位仍可能改善的分数由未生成部分的上限、队列、正在运行的输入和不能判定的输入共同决定。进入后一档时仍须考虑前档未决输入。只为请求的榜、培养档和名次应用这部分收紧。指定从者模式按本人分和其余成员之和作字典序比较。显示分差为零时检查 `npProven`，同分次目标可能仍待证明。

`adaptive.js` 先按进程占用时间调节份额。有限等待后，`proof.priority` 在本次搜索内保持开启。优先给完整任务分配进程，同时给已排队的候选验证续算机会。快搜仍可借用空闲容量。分配比例、快搜候选数量和时间片长度都不构成排除证据。

`waveTeams.js` 依据逐敌试伤和充能预算提出各面分工。`engine/lib/kitsuna/wave_search.dart` 用有限宽度试跑，产出待验证的技能与宝具顺序。`certifyHands` 补齐出牌并核对覆盖率，`proveHands` 在模型内搜索更一般的应对。`damage_subsets.dart` 对首面敌人子集计算必要伤害上界，单体攻击不能把一次伤害同时计给每个目标。只有能证明达不到整场覆盖门槛时才能排除对应输入。通过必要条件检查后仍需验证。详见[保证条件](solver-hands.md)和[本轮实测](wave-results.md)。

## 早期实现记录

下列第 17 至 19 节描述初版。站位、手牌、上界和停止条件以本节和现行实现为准。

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

1. **只开一个实例**：命名管道 `\\.\pipe\kitsuna-client-<本机目录的哈希>`。管道已被占用，说明已经有一个在运行：发 `show` 过去让它再开一个窗口，自己退出。
2. **选数据**：`data-store.mjs` 的 `current()` 在自带的一对和下载的一对（网页数据 + 引擎数据）里取较新、而且配套的那一对（20.4），顺手删掉不用的旧目录。
3. **起本机服务**：只监听 127.0.0.1。端口固定，依次试 47615–47619。端口固定是因为页面的本地设置按网址（含端口）保存。
4. **开窗口**：找 `msedge.exe`，以 `--app=<地址> --user-data-dir=%LOCALAPPDATA%\FGO_Kitsuna\EdgeProfile` 启动。Edge 进程退出（窗口关了）就退出整个程序。Edge 进程 8 秒内就退出，说明窗口交给了已经开着的 Edge 进程，这时改看页面心跳。没有 Edge 时用默认浏览器打开。
5. **后台检查数据更新**（20.4），页面打开后来取结果。
6. **心跳**：页面每 20 秒 POST `/__client/alive`。5 分钟没有心跳、也没有实战计算在跑，就退出。
7. **实战计算子进程**：`fork(app/solver-worker.js)`，环境变量带上 `KITSUNA_ROLE=solver`、`KITSUNA_ENGINE`、`KITSUNA_DATA`（当前引擎数据目录）、`KITSUNA_CACHE`（`%LOCALAPPDATA%\FGO_Kitsuna\EngineCache`）、`KITSUNA_SITE_DATA`（当前网页数据的 data.json）。每次计算启动时调用一次 `current()`，两份数据目录一次取齐，不能分两次取（中间可能刚好切换）。

本机目录默认 `%LOCALAPPDATA%\FGO_Kitsuna`，可用 `KITSUNA_HOME` 改。账号（`Accounts/`）、断点（`Search/`）、引擎缓存、下载的数据、Edge 配置、日志都在这里。`profile-store.mjs` 和 `checkpoint.js` 也认 `KITSUNA_HOME`。

### 20.3 本机服务：`scripts/client/service.mjs`

- 开发服务器的两个插件 `scripts/local-solver.mjs`（`/__kitsuna`）和 `scripts/profile-store.mjs`（`/__profile`）原样复用：服务给它们一个和 Vite 一样的小适配器（`config.root`、`httpServer`、`middlewares.use`，交给插件时去掉路径前缀）。所以桌面版和 `npm run dev` 的行为一致。`localSolver({ spawnWorker, onActive })` 的两个参数是给桌面版的：换子进程的启动方式、通知“计算中不要自动退出”。
- `/__client/alive`（心跳）、`/__client/update`（启动时数据更新的结果，只回状态，不回本机路径）。都要求同源 POST（`Origin` 等于 `http://` + `Host`）。
- 所有请求先查：来源地址是本机，`Host` 是 `127.0.0.1:端口` 或 `localhost:端口`。别的 `Host` 一律 403，挡住借别的域名指过来的请求（DNS 重绑定）。
- 网页文件只认 GET / HEAD，解码后的路径不能跳出网页目录。`/data/data.json` 和 `/data/version.json` 换成当前在用的网页数据。`index.html` 里插入 `window.__KITSUNA_CLIENT__ = { version }`，前端靠它认出桌面版（`src/data.js` 的 `IS_CLIENT`；`LOCAL_SERVICE`、`FULL` 打开账号目录和实战计算）。带哈希的 `assets/` 长期缓存，其它 `no-cache`。

### 20.4 数据更新：`data-sync.mjs`、`data-store.mjs`

两份数据都从 GitHub Pages 的 `data/` 取（`client.json` 的 `updateBase`，测试时可用 `KITSUNA_UPDATE_BASE` 改）。**网页数据和引擎数据是一对，要么一起切换，要么都不换**（SPEC 第 10 节 2026-12-07）：配对的标准是网页数据 `version.json` 里的 `chaldea.timestamp` 等于引擎数据 `manifest.json` 的 `timestamp`（GitHub Actions 同一次生成的）。`data-sync.mjs` 只负责下载和核对，不切换；`data-store.mjs` 两份都齐了才一次写入 `<本机目录>/Data/current.json`（`{ site, engine }`，`engine` 为 null 表示沿用自带的引擎数据；先写临时文件再改名）。都是先下载到 `.part-随机名` 临时目录，逐个核对，全部通过才改名成正式目录。任何一步失败都继续用原来那一对，下次启动再试。同一进程只检查一次。

- **网页数据**（`data/version.json` + `data/data.json`）：`version.json` 的 `format` 必须等于客户端的 `DATA_FORMAT`（`src/dataFormat.js`），否则不切换。内容版本 `version` 和配套的 `chaldea.timestamp` 都没变就算最新（只有 Chaldea 变了也要更新，引擎数据才会跟着换）；`generatedAt` 更新才下载。下载后核对 `sha256`，再核对 `data.json` 里的 `version`、`generatedAt`、`format`、`chaldea.timestamp`。存到 `Data/site/<version>-<Chaldea 时间戳>/`。
- **引擎数据**（`data/engine/manifest.json` + 各文件）：只在新网页数据要求的 Chaldea 时间戳（`want`）和现在用的不同时才去取。网站上的引擎数据不是这一版（比如网站正在更新）就返回 `mismatch`，两份都不换。`manifest.json` 是我们自己生成的（`buildManifest`）：`{ timestamp, utc, minimalApp, files: { 文件名: { size, sha256 } } }`。不用 Chaldea 自带的 hash，因为它是按 Chaldea 自己的 JSON 写法算的，JavaScript 里复现不了。`minimalApp` 高于引擎对应的 Chaldea 版本（`engine/lib/packages/app_info.dart`，现在 2.6.2）就返回 `needApp`，两份都不换，提示下载新版客户端。sha256 和当前目录相同的文件直接复制，变了的才下载，下载后核对大小和 sha256。文件名必须是简单的 `xxx.json`，不能带路径。存到 `Data/engine/<timestamp>/`。
- **结果状态**：`site.status` 为 `updated` 表示两份一起换好了；`held` 表示网页数据下好了但配套的引擎数据没拿到（`reason` 是引擎数据那边的状态：`needApp`、`mismatch`、`none` 或 `error`），两份都先不换；`latest`、`none`、`format`、`error`、`off` 都不换。
- **选哪对**（`current()`）：自带的一对和下载的一对里，取网页数据 `generatedAt` 较新、而且确实配套的那一对。下载的那一对缺文件、格式不对（换了新版客户端）、引擎数据要求的程序版本太高、或者不配套，都当作没有，用自带的。
- **页面**：`checkClientUpdate` 拿到 `site: updated` 后重新读 `data/data.json`，比当前新就切换，并提示“数据已自动更新”“引擎数据已一起更新”。`held` 时按原因提示“需要新版客户端”“引擎数据没下载成功”或“网站上的数据正在更新”，都说明这次先不换。GitHub Pages 上数据格式比本程序旧时不提示。
- **GitHub Pages 上的数据**：由 `pages.yml` 每天生成（第 12 节）。`data.json` 和 `version.json` 带 `format`、`chaldea`（用到的 Chaldea 版本）；`version.json` 另有 `sha256`。

### 20.5 打包：`scripts/build-client.mjs`

`node scripts/build-client.mjs [--zip]`，按顺序：

1. 检查网页数据的 `format` 等于 `DATA_FORMAT`；网页数据用的 Chaldea 版本和要打包的引擎数据不同时报错停止（自带的两份也必须是一对）；Chaldea 数据要求的程序版本高于引擎时停止。
2. 引擎源码（`engine/lib`、`engine/bin`、`pubspec.lock`）比 exe 新时，用 dart 重新编译到 `.cache/client/kitsuna-engine.exe`。
3. `vite build`（仓库名注入 `VITE_GITHUB_REPO`，不设就读 git 的 origin）。
4. esbuild 把 `main`、`solver-worker`、`bondWorker` 打包成 ES 模块。打包后源文件不在了，断点续算用的代码指纹由 `codeDigest()` 先算好，用 `define` 写成 `__KITSUNA_CODE__`。打包结果里出现 CommonJS 的 `__require(` 就报错。
5. 复制网页产物、网页数据、引擎、引擎数据（另写 `manifest.json`），写 `client.json`。
6. `node --build-sea` 生成 `Kitsuna.exe`，再把 PE 子系统改成窗口程序。
7. 写使用说明；`--zip` 时用 PowerShell 压缩成 `release/Kitsuna-v版本-windows-x64.zip`。

环境变量：`KITSUNA_SITE_DATA_DIR`（网页数据目录，默认 `public/data`）、`KITSUNA_ENGINE`（编好的引擎，默认 `D:/dev/kitsuna-engine.exe`）、`KITSUNA_DATA`（Chaldea dist，默认 `D:/dev/chaldea-data/dist`）、`DART`、`VITE_GITHUB_REPO`。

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

用户决定（SPEC 第 10 节 2026-12-07）：桌面版里做成账号页的按钮，mitmproxy 打包进去；网页版另给单独的抓号小程序；抓到的原始文件保留在本机。前提不变：用户先打开 MuMu 模拟器，root 和日服 FGO 登录按 `tools/capture/README.md` 准备好（只做一次）。

- **同一个脚本**：桌面版、抓号小程序和仓库里的 `tools/capture` 都用 `capture.ps1` + `kitsuna_capture.py`（第 18 节）。脚本先找旁边的 `mitmproxy\mitmdump.exe`（打包带的），再找本机安装的 mitmproxy。`-Open` 让抓到后打开文件所在文件夹（抓号小程序用）。
- **桌面版**：`app/capture/` 放脚本和 mitmproxy。本机服务的 `POST /__client/capture`（同源检查和其他 `/__client` 接口一样）：
  - `{ op: 'check' }`：运行 `capture.ps1 -Check`，只检查，不改模拟器，返回 `{ ok, lines }`。
  - `{ op: 'start' }`：运行 `capture.ps1 -Yes -Out <本机目录>\Captures`，逐行返回 `{ type: 'log', text }`，最后返回 `{ type: 'done', name, text }`（抓到的文件内容）或 `{ type: 'error', message }`。同一时间只能抓一次。done 文件指向输出目录外面的不认。
  - `{ op: 'stop' }`：`taskkill /T` 结束脚本（连同 mitmproxy），再运行 `-Restore` 恢复模拟器的代理和证书。页面关掉、刷新（连接断开）或关窗口退出时也会这样做。
  - 页面（`src/ui/account.jsx` 的 `CaptureBox`）：开始前用确认框列出对模拟器的临时改动。抓到后把文件交给原来的导入流程（`candidates` → 预览 → “先备份，再替换快照”），确认后才改账号。`window.__KITSUNA_CLIENT__.capture` 为真时才显示（客户端里有 `app/capture/capture.ps1`）。
- **网页版**：`CaptureHelp` 给出抓号小程序的下载地址 `https://github.com/<仓库>/releases/latest/download/Kitsuna-Capture-windows-x64.zip`（文件名不带版本号，地址才固定）和步骤；抓到后用原来的“选择文件”导入。
- **打包**（`build-client.mjs` 第 6b 步）：mitmproxy 取 `MITMPROXY_DIR`（默认本机 `C:\Program Files\mitmproxy\bin`）里的 `mitmdump.exe`：官方 zip 里是单文件版（只有 exe，约 21 MB）；本机安装版旁边还有 `_internal\`，有就一起复制。连同 `tools/capture/mitmproxy-LICENSE.txt`（MIT）放进 `app/capture/mitmproxy/` 和 `release/Kitsuna-Capture/mitmproxy/`。抓号小程序另有 `capture.cmd`（带 `-Open`）和 `使用说明.txt`。`--zip` 时多压一个 `Kitsuna-Capture-windows-x64.zip`。
- **GitHub Actions**（`release.yml`）：下载官方 `mitmproxy-<版本>-windows-x86_64.zip`（现在 10.2.2，和本机测试用的版本相同），核对 SHA-256（`MITMPROXY_SHA256`，2026-12-07 下载核对后填入，换版本时要重新算），解压后运行一次 `mitmdump --version` 确认能用、版本对得上，再把它所在文件夹设为 `MITMPROXY_DIR`。两个 zip 都发布到 Releases。注意：本机实测抓取用的是安装版（exe + `_internal`），发版用的是官方单文件版。
- mitmproxy 生成的证书在 `%USERPROFILE%\.mitmproxy`（和单独安装时一样）。
