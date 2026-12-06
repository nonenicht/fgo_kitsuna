# 开发者文档：程序结构与逻辑

这份文档写给接手这个项目的人或 AI：读完应该能知道每个文件做什么、数据从哪来、算法为什么是对的、要改东西从哪里下手。

- 用户怎么用：[README.md](../README.md)
- 需求、规则、用户做过的每个决定（**改规则前必须先看**）：[SPEC.md](../SPEC.md)，尤其第 4 节（结算规则）、第 10 节（用户的回答和补充）、第 11 节（待实测的规则）
- 每个版本改了什么：[CHANGELOG.md](../CHANGELOG.md)
- 给 AI 的工作守则：[AGENTS.md](../AGENTS.md)
- Python 版规划（还没写代码）：[python-plan.md](python-plan.md)

---

## 1. 一句话

日服 FGO 羁绊配队计算器：给定关卡、cost 上限和用户的持有情况，**精确**求出羁绊收益最高的前 N 套编队（谁上场、谁站前排、每骑带什么羁绊礼装、助战带什么礼装）。网页版（GitHub Pages）和 Windows 免安装客户端（Tauri）共用同一套前端代码和同一份每天自动更新的数据。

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
src-tauri/                 Windows 客户端外壳（Tauri v2），只显示前端页面
tests/                     vitest：暴力穷举对拍
.github/workflows/         pages.yml（每天更新数据并发布网页版）、release.yml（打标签构建 exe）
docs/                      本文档、Python 规划
SPEC.md                    需求与全部决定
```

不进仓库的：`node_modules/`、`dist/`、`.cache/`（下载的原始数据）、`public/data/`（生成的数据，CI 每次重新生成）、`src-tauri/target/`、`.claude/`（Claude 本机调试配置）。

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
| 每个关卡阶段的基础羁绊 | Atlas `/basic/JP/quest/phase/search?type=<类型>&limit=100000`，6 种类型各一次，约 21000 个阶段 |
| 编成限制、搜索漏掉的阶段 | Atlas `/nice/JP/quest/{id}/{phase}`，一个阶段一次（约 750 个） |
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

1. 6 次阶段搜索拿到每个阶段的基础羁绊。
2. 需要单独取详细数据的阶段：白纸化地球（war 401，40 AP，可重复）、冠位研鑽戦（war 8396–8412）、**现在开放且可反复打的关卡**的最后一个阶段、阶段搜索漏掉的阶段。详细数据里取编成限制，用 `src/core/quest.js` 的 `summarizeRestrictions` 整理成简表放进 `q.r[阶段]`。
3. 每个关卡只收羁绊大于 0 的阶段（`ph: [[阶段, 羁绊], …]`），一个都没有的关卡不收（约 1400 个）。
4. 白纸化地球、冠位研鑽戦标上 `kind`（`'ordeal'` / `'grand'`），保留原来的分组和 `allow`、`grand` 字段；冠位战里同名、同羁绊、同限制的重复关卡（AP 版和消耗道具版）合并成一项，`alt` 记下其他编号，开放/关闭时间取并集。
5. 章节（war）、地点（spot）的日文名和中文名单独成表。

### 4.5 其他

- `traitNames`：礼装条件、阵营和所有从者身上/编成限制里出现的特性的名字（中文优先，没有用 Atlas 英文名）。
- `charMap`：只收关卡、章节、地点名里出现过的、转换后不一样的汉字，存成“日简日简…”的字符串（约 680 字）。
- `version`：数据内容的 sha1 前 12 位（不含生成时间）。客户端靠它判断要不要更新。

## 5. `data.json` 格式

```js
{
  version, generatedAt, server: 'JP', warnings: [文字],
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

- `src/data.js`：网页版直接读 `./data/data.json`。客户端（Tauri）启动时先用 IndexedDB 里缓存的数据或 exe 自带的数据（取较新的），然后到 `https://<owner>.github.io/<repo>/data/version.json` 比 `version`，不同就下载新数据存进 IndexedDB 并切换；同时查 GitHub Releases 最新版本，比 `package.json` 的版本新就提示下载（不自动更新）。
- `src-tauri/`：Tauri v2 外壳，`tauri.conf.json` 里 `frontendDist: ../dist`、`withGlobalTauri`，版本号读 `../package.json`；`capabilities/default.json` 只开 `core:default` 和 `opener:default`（用默认浏览器打开下载页）。本地不需要 Rust。
- `.github/workflows/pages.yml`：推送到 main、每天北京时间 04:00、手动 → `npm ci` → `npm run data` → `npm test` → `vite build`（注入 `VITE_GITHUB_REPO`）→ 发布 Pages。
- `.github/workflows/release.yml`：推送 `v*` 标签 → Windows 上 `npm run data` → 检查标签和 `package.json` 版本一致 → `tauri build --no-bundle` → exe 上传到 Releases。手动运行时只上传成构建产物。
- **发版步骤**：改 `package.json`（和 `package-lock.json`，用 `npm version x.y.z --no-git-tag-version`）、`src-tauri/Cargo.toml` 的版本号 → 更新 `CHANGELOG.md` → 提交推送 → `git tag vx.y.z` → `git push origin vx.y.z`。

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

## 17. 实战求解引擎：`engine/`（进行中，需求见 `docs/FGO_Kitsuna_Solver_Spec_v7.md`）

- **是什么**：把 Chaldea 的战斗模拟器 Laplace 的源码（AGPL-3.0，提交 a05e5b0）抽成不依赖 Flutter 的纯 Dart 包（包名仍叫 `chaldea`，这样原来的 `package:chaldea/...` 引用不用改）。界面相关的部分换成 `lib/kitsuna/headless.dart` 里的空壳，所有改动都标了 `// Kitsuna 修改` / `// Kitsuna 删除`。
- **数据**：Chaldea 的 `chaldea-data/dist`（`GameDataLoader.loadFromDir`），关卡阶段和 AI 从 Atlas 取，缓存在磁盘（`lib/app/api/cache.dart`）。
- **接口**（`lib/kitsuna/api.dart`）：JSON 描述关卡、队伍、魔术礼装、每回合操作。冠位战要传 `classBoard` / `grandBoard` / `grandStats` / `bondCe` / `equip3`。`startBattle` 按 Chaldea 的名单自动开简单 AI；`inputWarnings` 列出可能缺的输入。
- **命令行**（`bin/kitsuna_engine.dart`）：读一个 JSON 请求，输出 JSON。`mode` 为空时按 `turns` 逐回合执行（`"detail": true` 带上全部状态和每次攻击的伤害参数）；`verify` 验证一套队伍；`verifyBatch` 同一关卡验证多套（数据只载入一次）。可用 `dart compile exe bin/kitsuna_engine.dart -o kitsuna-engine.exe` 编成 exe（后台运行时标准输入要接空设备 `< /dev/null`，否则会无声退出）。
- **单队验证器**（`lib/kitsuna/verifier.dart`）：先找只用宝具、和手牌无关的打法（找到后去掉用不着的技能）；找不到再逐手牌验证（凑满三张卡、50 星暴击规则、最后一面同一出卡顺序只模拟一次、弱的手牌先试）。失败时给出最接近的一次和一个过不去的手牌。回溯用 `save()` / `restore()`（Laplace 自己也会压撤销栈，见 AGENTS.md）。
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
- **第二个队列**（v7 11.2“先找可行队建立下界”）：每骑己方从者单独估伤害（引擎 `probe`），前排按“最高 + 第二高的四分之一”排序（只用伤害最高的 40 骑组合）。还没找到能过的队伍时四次里取三次，之后和羁绊队列一半一半。这个队列的前排试得宽一些（`likelyLimits`）。只影响先后，不影响正确性。
- **羁绊优化放后台线程**（`bondPool.js` / `bondWorker.js`，Node 的 worker_threads）：展开节点时子节点的羁绊就开始在后台算，引擎验证时主线程不被卡住。测试里不开线程（同一套代码在主线程算）。
- **魔术礼装排序**：用“伤害最高的己方从者 + 伤害最高的助战”逐件试（引擎 `probe`），按伤害乘以（1 + 充能量）排序。最初只按增益数值相加排序，决战用迦勒底制服排到第 16，第 1 轮试不到，所以改成实测。
- **一个前排的验证**（`checkFront`）：组合 = 助战（按单独估的伤害排序）× 魔术礼装（`mystic.js`：账号里有的，去掉被完全盖过的，按进攻价值排序）× 冠位羁绊礼装格（原效果 / 开局 NP 50%）。先按最高档验证（一批同时发给各引擎），过了再逐档往下找最低能过的档。第 1 轮每个前排只试前几个助战和魔术礼装；没试完的记为“未验证完”，第 2 轮按羁绊从高到低补试；已经上榜的前排一定试完，保证“最低档”准确。第一版只用“只用宝具”的快速验证（`screen`）。
- **培养档**（`tiers.js`）：只升不降，宝具等级不动；按各档常规值验证。助战练度：普通满级、冠位满配（SPEC 第 27 条）。
- **停止和证明**：各档前 N 名都满、且剩下分支的上界都不超过第 N 名时停止；结果里分别写“羁绊名次是否已证明”、还没展开的分支的上界、只用宝具没找到打法的更高羁绊前排。
- **测试**：`tests/joint.test.js` 用规则已知的假引擎，和暴力穷举（全部前排 × 助战 × 魔术礼装 × 选项 × 档）对拍各档前 N 名的羁绊和最低档。
- **已知限制（第一版）**：后排被动不进战斗；不换人；纹章不重新配；没有逐手牌验证（要补刀的队伍记为未验证）；同一前排礼装放在谁身上由羁绊优化器决定；助战礼装的战斗效果按优化器选的羁绊礼装算；战斗礼装清单（v7 第 6 节）还没接入。
