# 引擎里改过的 Chaldea 原文件

`engine/lib/` 下的 `app/`、`models/`、`packages/`、`utils/`、`generated/` 是从 Chaldea 抄来的 Laplace 战斗代码和数据模型。
`engine/lib/kitsuna/`、`engine/bin/`、`engine/tool/` 是 Kitsuna 自己的代码，不在这份清单里。

- **基准版本**：chaldea-center/chaldea `a05e5b04534b02ca57f7c117a90f82981ffac424`（2026-12-03，程序版本 2.6.2+992），和 `pubspec.yaml` 第 3 行一致。
- **核对**：`node tool/upstream-diff.mjs [Chaldea 目录]`（在 `engine/` 目录运行，默认 `D:/dev/chaldea`，那个目录要停在基准版本）。它列出所有和基准不同的文件（忽略空白和换行符差异），清单里没记的会报错。
- **规矩**：改了上面这些目录里的任何文件，都要在下面记一笔（为什么改），再跑一次核对。能写在 `lib/kitsuna/` 里的规则不要写进 Chaldea 的文件。

## 什么时候要升级、怎么升级

游戏数据每天自动更新，和这份清单无关。只有 Chaldea 出了新机制、新数据要求的程序版本高于本引擎（`packages/app_info.dart`）时，桌面版会暂停切换数据、提示要新版客户端；GitHub 每天生成数据时也会自动开一个提醒（`scripts/check-engine-version.mjs`）。这时要升级引擎：

1. 把 Chaldea 新版本的 `lib/app`、`lib/models`、`lib/packages`、`lib/utils`、`lib/generated` 换进来（不是重写，Kitsuna 自己的搜索、证明和界面都不动）。
2. 按下面两张表逐个重新加上本地改动。先加“战斗规则”那张，每一处都要对照新版代码确认还成立。
3. 改 `pubspec.yaml` 的来源版本，把本地 Chaldea 目录切到新版本，跑 `node tool/upstream-diff.mjs`，清单和实际一致才行。
4. 跑全部引擎回归（`node tool/regress.mjs`、`hands-regress.mjs`、`simple-regress.mjs`、`simple-force-regress.mjs`、`temporal-regress.mjs`、`waves-regress.mjs`，改了网络缓存再加 `dart run tool/cache-regress.dart`）和 `npm test`。

## 一、战斗规则、修复和引擎优化（12 个文件，升级时最要小心）

- `lib/app/battle/functions/function_executor.dart`：
  - 随机重发（cardReset）在手牌模型里忽略，手牌不变；技能其他效果照算。只剩一位从者的卡能选（“固定一人五张”）时照常重发（SPEC 第 10 节 2026-12-08）。
  - Laplace 不支持的战斗函数记进 `unsupportedBattleFunction`；场地效果的历史解锁条件按用户选择（`fieldReleases`）；无界面时遇到需要玩家选择的地方记 `unobservedDecision`。
- `lib/app/battle/models/battle.dart`：Kitsuna 用的状态字段（`deckRevision`、`restrictedDeck`、`clearedBeforeEnemyTurn`、`reachedNormalCard`、`allyDeparted`、`buttonSource`、`fieldDigest`、`applyingFieldAi`、`unsupportedBattleFunction`、`unobservedDecision`、`ignoreHandLock`）和它们的复制；普通锁卡（固定当前手牌）在手牌模型里忽略（SPEC 第 386 行）；场地脚本不跟着“敌方简单行动”开关走。活动状态检验一轮内只重用同一对象未变化的特性，一旦有效状态改变就重新取值。
- `lib/app/battle/models/ai.dart`：场地 AI 读取和核对（按 Atlas 一起给的 relatedAis 检查后续脚本，未知跳转不当作结束）。
- `lib/app/battle/functions/damage.dart`：手动活动特攻和额外常驻加成（`kitsunaEventPower`、`kitsunaBuffs`）进对应乘区，按变色后的卡算。
- `lib/app/battle/models/skill.dart`：手动活动加成时跳过从者活动被动里的直接威力加成（`skipEventPower`）；记录技能来源（`buttonSource`）；无界面选择记 `unobservedDecision`。
- `lib/app/battle/models/svt_entity.dart`：给活动额外被动和本次选中的赠礼技能传 `skipEventPower`。我方开场时记录实际活动编号，使限灵基的活动追加特性能在被动激活前生效。读取战斗职阶时，使用 `lastBattleClass`，无覆盖时回到原职阶。单项动作按类型顺序筛选，只有存在 HP 上限效果时才记录失血量。特性与技能等级仍按原顺序刷新。基础特性按数据对象、形态、活动和身份缓存并返回副本。增益追加的特性仍按当下的顺序读取。
- `lib/app/battle/models/buff.dart`：无界面移植。每次按原顺序生成有效增益快照，按指令纹章、被动、主动的逆序查找最后一个有效非零职阶覆盖。技能和出牌可能改变状态，不跨调用保存结果。跳过无条件脚本的标记扫描，仍判断间隔和是否在场。仅复用同一脚本的静态判断条件，命中情况仍每次计算。多种效果合并遍历时保持顺序。
- `lib/app/battle/utils/buff_utils.dart`：单项查询直接按当次动作的正负增益类型筛选，减少临时集合分配。保留增益的先后顺序。共用 `lib/kitsuna/buff_index.dart` 按本次加载的常量表建立的类型索引，换表即重建。
- `lib/app/battle/models/user.dart`：出击实例上的 `kitsunaBuffs`、`kitsunaManualEvent`、`kitsunaEventPower`、`fieldReleases` 字段和复制。
- `lib/app/battle/functions/add_state.dart`：宝具变色没有选择回调时记 `unobservedDecision`。
- `lib/app/battle/functions/move_to_last_sub_member.dart`：我方从者离场时记 `allyDeparted`（固定前排证明不能依赖换人）。
- `lib/app/api/cache.dart`：无界面版网络缓存；v0.2.6 修过“`whenComplete` 回调返回自己导致永远不结束”（见 AGENTS.md）。

## 二、无界面移植（49 个文件，只去掉界面相关的代码）

去掉 Flutter、界面跳转（`route`）、对话框、界面设置和本地化等，换成 `lib/kitsuna/headless.dart` 里的替代。不改变战斗结算。

- `lib/app/api/atlas.dart`
- `lib/app/app.dart`
- `lib/app/battle/interactions/_dialog.dart`
- `lib/app/battle/interactions/act_set_select.dart`
- `lib/app/battle/interactions/choose_targets.dart`
- `lib/app/battle/interactions/damage_adjustor.dart`
- `lib/app/battle/interactions/damage_value_adjustor.dart`
- `lib/app/battle/interactions/replace_member.dart`
- `lib/app/battle/interactions/skill_act_select.dart`
- `lib/app/battle/interactions/tailored_execution_confirm.dart`
- `lib/app/battle/interactions/td_type_change_selector.dart`
- `lib/app/battle/utils/battle_logger.dart`
- `lib/app/tools/gamedata_loader.dart`：本地文件的 UTF-8 和 JSON 连续解码，仍按版本清单依次合并全部字段。
- `lib/models/db.dart`
- `lib/models/gamedata/buff.dart`
- `lib/models/gamedata/class_board.dart`
- `lib/models/gamedata/command_code.dart`
- `lib/models/gamedata/common.dart`
- `lib/models/gamedata/enemy_master.dart`
- `lib/models/gamedata/event.dart`
- `lib/models/gamedata/func.dart`
- `lib/models/gamedata/gacha.dart`
- `lib/models/gamedata/game_card.dart`
- `lib/models/gamedata/gamedata.dart`
- `lib/models/gamedata/item.dart`
- `lib/models/gamedata/mappings.dart`
- `lib/models/gamedata/mst_data.dart`
- `lib/models/gamedata/mystic_code.dart`
- `lib/models/gamedata/quest.dart`
- `lib/models/gamedata/script.dart`
- `lib/models/gamedata/servant.dart`
- `lib/models/gamedata/skill.dart`
- `lib/models/gamedata/war.dart`
- `lib/models/gamedata/wiki_data.dart`
- `lib/models/models.dart`
- `lib/models/userdata/filter_data.dart`
- `lib/models/userdata/local_settings.dart`
- `lib/models/userdata/userdata.dart`
- `lib/packages/app_info.dart`
- `lib/packages/language.dart`
- `lib/packages/logger.dart`
- `lib/utils/atlas.dart`
- `lib/utils/basic.dart`
- `lib/utils/constants.dart`
- `lib/utils/extension.dart`
- `lib/utils/url.dart`
- `lib/utils/utils.dart`
- `lib/generated/intl/messages_all.dart`
- `lib/generated/l10n.dart`

2027-01-01 · 条件 NP 与宝具分支。主来源仍是上面注明的版本，选取 Chaldea v2.6.4 中有关战斗和数据解析的改动，并在无界面引擎内补齐选目标、充能限制与重放。只影响本机计算，网页数据格式仍为 7。

- `lib/models/gamedata/buff.dart`、`lib/models/gamedata/const_data.dart`、`lib/models/gamedata/func.dart`、`lib/models/gamedata/skill.dart`、`lib/models/gamedata/vals.dart` 与对应序列化文件 `lib/generated/models/gamedata/buff.g.dart`、`lib/generated/models/gamedata/const_data.g.dart`、`lib/generated/models/gamedata/func.g.dart`、`lib/generated/models/gamedata/skill.g.dart`。读取 NP 区间、直接设置槽值、按目标宝具分支、零槽使用许可和敌方回合末触发。
- `lib/app/battle/functions/function_executor.dart`、`lib/app/battle/functions/gain_np.dart`、`lib/app/battle/functions/hasten_npturn.dart` 与 `lib/app/battle/functions/add_state.dart`。按依赖的函数是否实际生效选择后续动作。跟随目标色时按实际宝具编号查找按钮。
- `lib/app/battle/models/skill.dart`、`lib/app/battle/models/command_card.dart`、`lib/app/battle/models/svt_entity.dart` 与 `lib/app/battle/models/battle.dart`。选宝具时保留槽值，零槽起步仍按正常初始 OC 结算。所有充能入口服从上下限和解除时机。补上敌回合末触发。
- 在上述 battle.dart 和 `lib/app/battle/functions/damage.dart` 中，仅为条件 NP 相关槽位保留普通卡和蓝链的真实回收。覆盖验证保留影响后续扣费与分支的状态。其他队伍沿用原规则。

2026-12-11 · 仅在实战覆盖验证的异步作用域内，普通卡的命中回收、掉星及普通卡参与的蓝链充能、绿链掉星在产生时置零。涉及上述 battle.dart、damage.dart。普通 Laplace 重放和其他模式不读取这一配置。
