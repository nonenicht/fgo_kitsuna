// Kitsuna 引擎接口：把 JSON 描述的关卡、队伍、每回合操作交给 Laplace 执行，并把结果整理成 JSON。
// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.
//
// 队伍（team）：长度最多 6 的数组，前 3 个是首发（前排），后 3 个是替补；null 表示空位。每个从者：
//   { "svtId": 100100, "lv": 90, "limitCount": 4, "tdLv": 1, "skillLvs": [10,10,10], "appendLvs": [0,0,0,0,0],
//     "atkFou": 1000, "hpFou": 1000, "ce": { "id": 9400340, "lv": 100, "limitBreak": true },
//     "commandCodes": [id 或 null ×5], "cardStrengthens": [0,0,0,0,0], "support": false, "grand": false,
//     冠位战用："classBoard": "full", "grandBoard": "full", "grandStats": "max",
//              "bondCe": true, "bondCeNp50": false, "equip3": { "id": …, "lv": …, "limitBreak": true } }
//   没写的项用 Laplace 的默认值（日服当前的技能/宝具强化）。技能盘、冠位格子、冠位统计值没写就当作没有。
// 魔术礼装（mysticCode）：{ "id": 20, "level": 10 }
// 每回合（turns[i]）：
//   { "skills": [ { "svt": 0, "skill": 0, "target": 1 }, { "mc": 2, "target": 0 } ],
//     "attack": { "target": 0, "cards": [ { "svt": 0, "np": true }, { "svt": 1, "card": 2, "critical": true } ] } }
//   skills 里 target 是己方目标位置（单体技能用），attack.target 是敌方目标位置。card 是这骑从者的第几张指令卡（0–4）。
import 'package:chaldea/app/api/atlas.dart';
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/battle/utils/battle_logger.dart';
import 'package:chaldea/models/models.dart';

class EngineError implements Exception {
  final String message;
  EngineError(this.message);
  @override
  String toString() => message;
}

/// 按 JSON 建一骑从者的出击设定。
PlayerSvtData? svtFromJson(Map? j) {
  if (j == null) return null;
  final svtId = j['svtId'] as int;
  final svt = db.gameData.servantsById[svtId];
  if (svt == null) throw EngineError('未知从者 $svtId');
  final p = PlayerSvtData.base()
    ..onSelectServant(svt, source: PreferPlayerSvtDataSource.none, region: Region.jp);
  if (j['lv'] != null) p.lv = j['lv'];
  if (j['limitCount'] != null) p.limitCount = j['limitCount'];
  if (j['tdLv'] != null) p.tdLv = j['tdLv'];
  if (j['skillLvs'] != null) p.skillLvs = List<int>.from(j['skillLvs']);
  if (j['appendLvs'] != null) p.appendLvs = List<int>.from(j['appendLvs']);
  if (j['atkFou'] != null) p.atkFou = j['atkFou'];
  if (j['hpFou'] != null) p.hpFou = j['hpFou'];
  if (j['cardStrengthens'] != null) p.cardStrengthens = List<int>.from(j['cardStrengthens']);
  if (j['commandCodes'] != null) {
    p.commandCodes = [for (final id in j['commandCodes'] as List) id == null ? null : db.gameData.commandCodesById[id]];
  }
  final ce = j['ce'] as Map?;
  if (ce != null) {
    final c = db.gameData.craftEssencesById[ce['id']];
    if (c == null) throw EngineError('未知礼装 ${ce['id']}');
    p.equip1 = SvtEquipData(ce: c, lv: ce['lv'] ?? 100, limitBreak: ce['limitBreak'] ?? true);
  }
  if (j['support'] == true) p.supportType = SupportSvtType.friend;
  if (j['grand'] == true) p.grandSvt = true;
  // 职阶技能盘、冠位技能盘：'full'（全部解开，与 Chaldea 的“全部”相同）或格子 id 列表；不写表示没有解开。
  // 冠位技能盘只在冠位战（isUseGrandBoard）里对冠位从者生效，由 Laplace 自己判断。
  List<int> squares(Object? v, ClassBoard? board) {
    if (v == null || board == null) return [];
    if (v == 'full') return ClassBoardPlan.full(board).enhancedSquares.toList();
    return List<int>.from(v as List);
  }

  p.classBoardData.classBoardSquares = squares(j['classBoard'], ClassBoard.getClassBoard(svt.classId));
  p.classBoardData.grandClassBoardSquares = squares(j['grandBoard'], ClassBoard.getGrandClassBoard(svt.classId));
  // 冠位的统计值（Grand Score 里按图鉴数量、等级等累计的数值）：'max' 与 Chaldea 的满值设定相同；
  // 也可以写 { "1": 数值, "2": 数值, … }（类型见 ClassStatisticsType）。
  //   或 { "byClass": { 职阶id: { 类型: 数值 } } }：账号里全部职阶的统计值（游戏登录数据的 userClassStatistics，
  //   冠位技能盘的条件可能按几个职阶合计，所以要全部传入）
  final stats = j['grandStats'];
  if (stats == 'max') {
    p.classBoardData.classStatistics = [
      for (final t in ClassStatisticsType.values) ClassStatisticsInfo(classId: svt.classId, type: t.value, typeVal: 10000),
    ];
  } else if (stats is Map && stats['byClass'] is Map) {
    p.classBoardData.classStatistics = [
      for (final c in (stats['byClass'] as Map).entries)
        for (final e in (c.value as Map).entries)
          ClassStatisticsInfo(classId: int.parse('${c.key}'), type: int.parse('${e.key}'), typeVal: e.value as int),
    ];
  } else if (stats is Map) {
    p.classBoardData.classStatistics = [
      for (final e in stats.entries)
        ClassStatisticsInfo(classId: svt.classId, type: int.parse('${e.key}'), typeVal: e.value as int),
    ];
  }
  // 冠位战里冠位从者多出来的两个礼装格：
  //   bondCe: true → 第二格放这骑的羁绊礼装；bondCeNp50: true → 改用“开局 NP 50%”效果（游戏里的二选一）
  //   equip3 → 第三格（报酬位）的礼装，写法同 ce
  if (j['bondCe'] == true || j['bondCeNp50'] == true) {
    final bond = db.gameData.craftEssencesById[svt.bondEquips.firstOrNull];
    if (bond != null) p.equip2 = SvtEquipData(ce: bond, lv: bond.lvMax, limitBreak: true);
    p.classBoardData.grandBondEquipSkillChange = j['bondCeNp50'] == true;
  }
  final ce3 = j['equip3'] as Map?;
  if (ce3 != null) {
    final c = db.gameData.craftEssencesById[ce3['id']];
    if (c == null) throw EngineError('未知礼装 ${ce3['id']}');
    p.equip3 = SvtEquipData(ce: c, lv: ce3['lv'] ?? c.lvMax, limitBreak: ce3['limitBreak'] ?? true);
  }
  // 再临阶段改了以后，宝具和技能的版本可能跟着变
  p.updateRankUps(region: Region.jp);
  return p;
}

MysticCodeData? mysticCodeFromJson(Map? j) {
  if (j == null) return null;
  final mc = db.gameData.mysticCodes[j['id']];
  if (mc == null) throw EngineError('未知魔术礼装 ${j['id']}');
  return MysticCodeData()
    ..mysticCode = mc
    ..level = j['level'] ?? 10;
}

/// 载入关卡阶段：先查 Chaldea 自带数据，再向 Atlas 取（结果缓存在磁盘）。
Future<QuestPhase> loadQuestPhase(int questId, int phase) async {
  final q = await AtlasApi.questPhase(questId, phase);
  if (q == null) throw EngineError('取不到关卡 $questId 第 $phase 阶段');
  if (q.stages.isEmpty || q.stages.any((s) => s.enemies.isEmpty)) {
    throw EngineError('关卡 $questId 第 $phase 阶段没有敌人数据');
  }
  return q;
}

/// 开局。options 可写：random（伤害乱数，默认 900 即最低）、threshold（概率门槛，默认 1000）、
/// simulateAi（默认按 Chaldea 的必开名单）、pointBuffs、enemyRateUp、disableEvent（见下）。
Future<BattleData> startBattle(QuestPhase quest, List team, Map? mysticCode, {Map? options}) async {
  final battle = BattleData();
  final o = options ?? const {};
  if (o['random'] != null) battle.options.random = o['random'];
  if (o['threshold'] != null) battle.options.threshold = o['threshold'];
  // 简单 AI（关卡的场地 AI、敌人的开场反应）：Chaldea 自己的数据里列出了必须开启的关卡（laplaceUploadAllowAiQuests，
  // 冠位研鑽戦等），不开启时这些关卡的结果 Chaldea 也不承认。这里照它的规定：在名单里就开，否则不开。
  // 例：冠位研鑽戦〔セイバー〕的场地 AI「剣士の試練」给场上全部 Saber 特殊威力 +100%，不开启就漏掉。
  battle.options.simulateAi = o['simulateAi'] ?? quest.isLaplaceNeedAi;
  // 活动点数加成：玩家在活动里攒到的点数带来的强化（例如攻击力提升），每组选一档。属于玩家自己的进度，不能替玩家假设。
  //   "pointBuffs": { "组号": 加成 id }（加成 id 见 Chaldea 数据 events 的 pointBuffs）
  // 敌人出现率提升（活动礼装效果，只影响随机敌人的关卡）："enemyRateUp": [特性 id]
  final pb = o['pointBuffs'] as Map?;
  if (pb != null) {
    for (final e in pb.entries) {
      final buff = db.gameData.others.eventPointBuffs[e.value];
      if (buff == null) throw EngineError('未知活动点数加成 ${e.value}');
      battle.options.pointBuffs[int.parse('${e.key}')] = buff;
    }
  }
  if (o['enemyRateUp'] != null) battle.options.enemyRateUp = {...(o['enemyRateUp'] as List).cast<int>()};
  if (o['disableEvent'] != null) battle.options.disableEvent = o['disableEvent'];
  // 编成规矩不在这里检查：由 Kitsuna 选关卡后先按规矩筛出合规的候选从者（src/core/quest.js、input.js），
  // 引擎只负责计算战斗（2026-12-06 用户要求复用 Kitsuna 已有的规则代码，不重写一份）。
  final players = [for (final j in team) svtFromJson(j as Map?)];
  await battle.init(quest, players, mysticCodeFromJson(mysticCode));
  return battle;
}

/// 执行一回合：先按顺序开技能，再出卡。返回这一回合的结果。
Future<Map<String, dynamic>> playTurn(BattleData battle, Map turn) async {
  final waveBefore = battle.waveCount;
  final turnBefore = battle.turnCount;
  for (final s in (turn['skills'] as List? ?? const [])) {
    final m = s as Map;
    if (m['target'] != null) battle.playerTargetIndex = m['target'];
    if (m['mc'] != null) {
      await battle.activateMysticCodeSkill(m['mc']);
    } else {
      await battle.activateSvtSkill(m['svt'], m['skill']);
    }
  }
  final attack = turn['attack'] as Map?;
  final recordsBefore = battle.recorder.records.length;
  if (attack != null) {
    if (attack['target'] != null) battle.enemyTargetIndex = attack['target'];
    final actions = <CombatAction>[];
    for (final c in attack['cards'] as List) {
      final m = c as Map;
      final svt = battle.onFieldAllyServants[m['svt']];
      if (svt == null) throw EngineError('第 ${m['svt']} 格没有从者');
      if (m['np'] == true) {
        final card = svt.getNPCard();
        if (card == null) throw EngineError('${svt.lBattleName} 没有宝具卡');
        actions.add(CombatAction(svt, card));
      } else {
        final card = svt.getCards()[m['card']];
        card.critical = m['critical'] == true;
        actions.add(CombatAction(svt, card));
      }
    }
    await battle.playerTurn(actions);
  }
  return {
    'turnBefore': turnBefore,
    'waveBefore': waveBefore,
    'waveAfter': battle.waveCount,
    'cleared': battle.waveCount > waveBefore || battle.isBattleWin,
    'battleWin': battle.isBattleWin,
    if (detailState)
      'attacks': [
        for (final r in battle.recorder.records.skip(recordsBefore).whereType<BattleAttackRecord>())
          {
            'attacker': r.attacker.lBattleName,
            'np': r.card?.isTD ?? false,
            'cardType': r.card?.cardType,
            'damage': r.damage,
            'targets': [for (final t in r.targets) '${t.target.lBattleName}: ${t.damageParams}'],
          },
      ],
    ...stateJson(battle),
  };
}

/// 输入可能不完整的地方（结果仍然照算，但要提醒）。
/// 来由：2026-12-06 冠位研鑽戦〔セイバー〕因为没开简单 AI、没传冠位技能盘，算出“打不过”，其实是输入缺了。
List<String> inputWarnings(BattleData battle) {
  final out = <String>[];
  final quest = battle.niceQuest;
  if (quest is QuestPhase && quest.isLaplaceNeedAi && !battle.options.simulateAi) {
    out.add('这个关卡 Chaldea 规定要开简单 AI（场地效果等），现在关着，结果不可信');
  }
  final event = quest?.war?.eventReal;
  if (event != null && event.pointBuffs.isNotEmpty && !battle.options.disableEvent) {
    final groups = {for (final b in event.pointBuffs) b.groupId};
    final missing = groups.where((g) => !battle.options.pointBuffs.containsKey(g)).toList();
    if (missing.isNotEmpty) {
      out.add('这个活动有点数加成（组 ${missing.join('、')}），没有指定就按“没有加成”算，可能偏保守');
    }
  }
  if (battle.isUseGrandBoard) {
    for (final s in battle.onFieldAllyServants) {
      if (s == null || !s.isGrandSvt) continue;
      final board = s.playerSvtData?.classBoardData;
      if (board == null || board.grandClassBoardSquares.isEmpty) {
        out.add('${s.lBattleName} 是冠位从者，但冠位技能盘一格都没解开（没传 grandBoard），冠位战的加成会少很多');
      }
      if (board == null || board.classBoardSquares.isEmpty) {
        out.add('${s.lBattleName} 的职阶技能盘一格都没解开（没传 classBoard）');
      }
      if (s.playerSvtData?.equip2.ce == null) {
        out.add('${s.lBattleName} 是冠位从者，羁绊礼装格是空的（没传 bondCe）');
      }
    }
  }
  return out;
}

/// 粗估伤害能力（联合搜索给助战排序用，不判断能不能过）：每骑的技能全开（单体技能给自己），魔术礼装技能全开（不换人），
/// 然后把每骑 NP 设满，按顺序各放一次宝具。返回 { damage: 造成的伤害合计, enemyHp: 开打前敌方 HP 合计 }。
Future<Map<String, dynamic>> probeDamage(BattleData battle) async {
  int hpOf() => battle.nonnullEnemies.fold<int>(0, (a, e) => a + (e.hp > 0 ? e.hp : 0));
  final hp0 = hpOf();
  for (int i = 0; i < battle.onFieldAllyServants.length; i++) {
    final svt = battle.onFieldAllyServants[i];
    if (svt == null) continue;
    for (int j = 0; j < svt.skillInfoList.length; j++) {
      final info = svt.skillInfoList[j];
      if (info.skill == null || info.chargeTurn > 0 || !battle.canUseSvtSkillIgnoreCoolDown(i, j)) continue;
      if (info.skill!.functions.any((f) => f.funcType == FuncType.replaceMember)) continue;
      battle.playerTargetIndex = i;
      await battle.activateSvtSkill(i, j);
    }
  }
  for (int k = 0; k < battle.masterSkillInfo.length; k++) {
    final info = battle.masterSkillInfo[k];
    if (info.skill == null || info.chargeTurn > 0 || !battle.canUseMysticCodeSkillIgnoreCoolDown(k)) continue;
    if (info.skill!.functions.any((f) => f.funcType == FuncType.replaceMember)) continue;
    await battle.activateMysticCodeSkill(k);
  }
  final actions = <CombatAction>[];
  for (final svt in battle.onFieldAllyServants) {
    if (svt == null || !svt.canAttack()) continue;
    final td = svt.getCurrentNP();
    if (td == null || !td.functions.any((f) => f.funcType.name.startsWith('damageNp'))) continue;
    svt.np = 10000;
    final card = svt.getNPCard();
    if (card != null) actions.add(CombatAction(svt, card));
  }
  if (actions.isNotEmpty) await battle.playerTurn(actions.take(3).toList());
  return {'damage': hp0 - hpOf(), 'enemyHp': hp0};
}

/// 为 true 时状态里带上每个单位身上的全部状态（调试用，请求里写 "detail": true）
bool detailState = false;

List<String> _buffsOf(BattleServantData s) => [
  for (final b in s.battleBuff.getAllBuffs())
    '${b.buff.name}（${b.buff.type.name}）${b.vals.Value ?? ''}'
        '${b.count > 0 ? ' ${b.count}次' : ''}${b.logicTurn > 0 ? ' ${b.logicTurn ~/ 2}回合' : ''}',
];

Map<String, dynamic> stateJson(BattleData battle) => {
  'stars': double.parse(battle.criticalStars.toStringAsFixed(3)),
  'allies': [
    for (final s in battle.onFieldAllyServants)
      s == null
          ? null
          : {
              'id': s.niceSvt?.id,
              'name': s.lBattleName,
              'np': s.np,
              'hp': s.hp,
              if (detailState) 'atk': s.atk,
              if (detailState) 'buffs': _buffsOf(s),
            },
  ],
  'enemies': [
    for (final e in battle.onFieldEnemies)
      e == null ? null : {'name': e.lBattleName, 'hp': e.hp, if (detailState) 'buffs': _buffsOf(e)},
  ],
  if (detailState) 'field': [for (final b in battle.fieldBuffs) '${b.buff.name}（${b.buff.type.name}）${b.vals.Value ?? ''}'],
};
