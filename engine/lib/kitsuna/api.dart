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
import 'quest_source.dart';
import 'rear_catalog.dart' show validateFieldProgress;
import 'package:chaldea/app/battle/utils/battle_utils.dart' show BattleUtils;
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
  // 养成阶段控制技能解锁。Laplace 的 limitCount 表示当前战斗外观，
  // 控制立绘对应的特性、属性、被动、技能/宝具版本及条件判断。
  final int raised = j['limitCount'] ?? 4;
  final int form = j['battleForm'] ?? raised;
  if (raised < 0 || raised > 4) throw EngineError('实际再临应为 0 到 4');
  if (form < 0 || (form <= 4 && form > raised) ||
      (form > 4 && (svt.costume[form]?.shortName.isNotEmpty != true))) {
    throw EngineError('从者 $svtId 的战斗形态 $form 不可用');
  }
  p.limitCount = form;
  if (j['tdLv'] != null) p.tdLv = j['tdLv'];
  if (j['skillLvs'] != null) p.skillLvs = List<int>.from(j['skillLvs']);
  if (j['appendLvs'] != null) p.appendLvs = List<int>.from(j['appendLvs']);
  if (j['atkFou'] != null) p.atkFou = j['atkFou'];
  if (j['hpFou'] != null) p.hpFou = j['hpFou'];
  if (j['cardStrengthens'] != null) p.cardStrengthens = List<int>.from(j['cardStrengthens']);
  if (j['commandCodes'] != null) {
    final ids = j['commandCodes'] as List;
    if (ids.length > 5) throw EngineError('最多五个纹章');
    p.commandCodes = [
      for (final id in ids) id == null ? null : db.gameData.commandCodesById[id] ?? (throw EngineError('未知纹章 $id')),
      for (int i = ids.length; i < 5; i++) null,
    ];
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
    if (v == null) return [];
    if (v == 'full') return board == null ? [] : ClassBoardPlan.full(board).enhancedSquares.toList();
    final ids = List<int>.from(v as List);
    if (j['support'] == true && ids.isNotEmpty) {
      final available = board?.squares.map((s) => s.id).toSet() ?? <int>{};
      if (!ids.every(available.contains)) throw EngineError('助战 $svtId 的技能盘格子编号与职阶不符');
    }
    return ids;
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
  for (int i=0; i<p.skills.length; i++) {
    final allowed = BattleUtils.getShownSkills(svt,form,i+1)
        .where((s)=>s.condLimitCount<=raised);
    p.skills[i] = p.skillLvs[i] > 0 ? allowed.lastOrNull : null;
  }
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

/// 按完整性复用本地阶段，缺失才向 Atlas 请求。
Future<QuestPhase> loadQuestPhase(int questId,int phase,{String? enemyHash})=>loadBattlePhase(questId,phase,enemyHash:enemyHash);

/// 开局。options 可写：random（伤害乱数，默认 900 即最低）、threshold（概率门槛，默认 1000）、
/// simulateAi（默认按 Chaldea 的必开名单）、pointBuffs、enemyRateUp、disableEvent（见下）。
Future<BattleData> startBattle(QuestPhase quest, List team, Map? mysticCode, {Map? options}) async {
  final battle = BattleData();
  final o = options ?? const {};
  final roll = o['random'] ?? 900;
  if (roll is! int || roll < 900 || roll > 1100) throw EngineError('伤害乱数须为 900 至 1100 的整数');
  battle.options.random = roll;
  // 整场使用同一门槛。保留旧接口的千分制，但不能和百分制同时传。
  if (o['probability'] != null) {
    final v=o['probability'];
    if (v is! int || v<0 || v>100 || o['threshold'] != null) {
      throw EngineError('probability 须为 0 到 100 的整数，不能同时指定 threshold');
    }
    battle.options.threshold = v==0 ? 1 : v*10;
  } else if (o['threshold'] != null) {
    final v=o['threshold'];
    if (v is! int || v<0 || v>1000) throw EngineError('threshold 须为 0 到 1000 的整数');
    battle.options.threshold = v==0 ? 1 : v;
  }
  // 简单 AI（关卡的场地 AI、敌人的开场反应）：Chaldea 自己的数据里列出了必须开启的关卡（laplaceUploadAllowAiQuests，
  // 冠位研鑽戦等），不开启时这些关卡的结果 Chaldea 也不承认。这里照它的规定：在名单里就开，否则不开。
  // 例：冠位研鑽戦〔セイバー〕的场地 AI「剣士の試練」给场上全部 Saber 特殊威力 +100%，不开启就漏掉。
  battle.options.simulateAi = o['simulateAi'] ?? quest.isLaplaceNeedAi;
  // 活动点数加成：玩家在活动里攒到的点数带来的强化（例如攻击力提升），每组选一档。属于玩家自己的进度，不能替玩家假设。
  //   "pointBuffs": { "组号": 加成 id }（加成 id 见 Chaldea 数据 events 的 pointBuffs）
  // 敌人出现率提升（活动礼装效果，只影响随机敌人的关卡）："enemyRateUp": [特性 id]
  battle.options.fieldReleases = {
    for(final e in (o['fieldReleases'] as Map? ?? const {}).entries)
      int.parse('${e.key}'): e.value as bool,
  };
  battle.fieldDigest = await validateFieldProgress(quest,battle.options.fieldReleases);
  final pb = o['pointBuffs'] as Map?;
  if (pb != null) {
    for (final e in pb.entries) {
      final buff = db.gameData.others.eventPointBuffs[e.value];
      if (buff == null) throw EngineError('未知活动点数加成 ${e.value}');
      final group=int.parse('${e.key}');
      if (group!=buff.groupId || quest.war?.eventReal?.pointBuffs.any((x)=>x.id==buff.id && x.groupId==group)!=true) {
        throw EngineError('点数加成 ${buff.id} 与当前活动或组号 $group 不匹配');
      }
      battle.options.pointBuffs[group] = buff;
    }
  }
  if (o['enemyRateUp'] != null) battle.options.enemyRateUp = {...(o['enemyRateUp'] as List).cast<int>()};
  if (o['disableEvent'] != null) battle.options.disableEvent = o['disableEvent'];
  // 编成规矩不在这里检查：由 Kitsuna 选关卡后先按规矩筛出合规的候选从者（src/core/quest.js、input.js），
  // 引擎只负责计算战斗（2026-12-06 用户要求复用 Kitsuna 已有的规则代码，不重写一份）。
  PlayerSvtData? prepare(Map? input) {
    if (input == null) return null;
    final grand = quest.isUseGrandBoard && input['grand'] == true;
    final player = svtFromJson(o['fullBoards'] == true ? {
      ...input,
      'classBoard': 'full',
      'grandBoard': grand ? 'full' : null,
      'grandStats': grand ? 'max' : null,
    } : input)!;
    if (o['manualEvent'] == true) {
      // 在本次出击激活活动被动时跳过自动特攻。保留同一技能的其他函数。
      player.kitsunaManualEvent = true;
      final v = (o['eventBonus'] as Map?)?['${input['svtId']}'] ?? 0;
      if (v is! num || !v.isFinite || v < 0 || v > 1000 || v * 10 != (v * 10).round()) {
        throw EngineError('活动特攻须为 0 到 1000 的百分数，最多一位小数');
      }
      player.kitsunaEventPower = (v * 10).round();
    }
    final raw = (o['extraBuffs'] as Map?)?['${input['svtId']}'] as Map?;
    if (raw != null) {
      final values = <String,int>{};
      for (final entry in raw.entries) {
        final v = entry.value;
        if (!const {'atk','card','buster','arts','quick','power','np','crit','npSpecial'}.contains(entry.key)
            || v is! num || !v.isFinite || v < 0 || v > 1000 || v * 10 != (v * 10).round()) {
          throw EngineError('额外加成类型或百分数无效');
        }
        values[entry.key as String] = (v * 10).round();
      }
      player.kitsunaBuffs = Map.unmodifiable(values);
    }
    return player;
  }
  final players = [for (final j in team) prepare(j as Map?)];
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
  if (battle.unsupportedBattleFunction != null) out.add(battle.unsupportedBattleFunction!);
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

// 排序特征以百分数点表示。它们忽略条件、时机与不同乘区之间的差异，
// 只能用于优先尝试，不能用于排除队伍。单体充能若也能给自己，会同时
// 计入 self 和 target，flexible 记录这部分重叠。
Map<String, dynamic> _role(BattleServantData p) {
  final out = <String, dynamic>{
    'aoe': false,
    'initial': p.np / 100,
    'self': 0.0,
    'party': 0.0,
    'target': 0.0,
    'flexible': 0.0,
    'singleBuff': 0.0,
    'amplify': 0.0,
    'buff': 0.0,
    'npParty': 0.0,
    'npBuff': 0.0,
  };
  void add(String k, double value) => out[k] = (out[k] as num) + value;
  void collect(List<NiceFunction> fs, int level, {bool np = false}) {
    for (final f in fs) {
      final target = f.funcTargetType.name;
      if (np &&
          f.funcType.name.startsWith('damageNp') &&
          const {'enemyAll', 'enemyFull', 'enemyRange'}.contains(target))
        out['aoe'] = true;
      if (f.svals.isEmpty) continue;
      final v = f.svals[(level - 1).clamp(0, f.svals.length - 1)].Value ?? 0;
      if (v <= 0) continue;
      final all = const {'ptAll', 'ptFull', 'fieldAll'}.contains(target);
      final party =
          all || const {'ptOther', 'ptOtherFull', 'ptAnother'}.contains(target);
      final one = const {'ptOne', 'ptOneOther'}.contains(target);
      final self = all || target == 'self' || target == 'ptOne';
      if (f.funcType.name == 'gainNp') {
        if (np) {
          if (party) add('npParty', v / 100);
        } else {
          if (self) add('self', v / 100);
          if (party) add('party', v / 100);
          if (one) add('target', v / 100);
          if (self && one) add('flexible', v / 100);
        }
      }
      for (final b in f.buffs) {
        if (!np &&
            (party || one) &&
            b.type == BuffType.buffRate &&
            b.script.UpBuffRateBuffIndiv?.contains(
                  Trait.buffNpDamageUp.value,
                ) ==
                true) {
          add('amplify', v / 10);
        }
        final positive = const {
          'upAtk',
          'upDamage',
          'upNpdamage',
          'upDamageSpecial',
          'upCommandall',
          'upCommandatk',
        }.contains(b.type.name);
        final debuff = const {
          'downDefence',
          'downDefencecommandall',
          'downDefenceCommanddamage',
          'downDefenceNpdamage',
        }.contains(b.type.name);
        if ((positive && (party || one)) ||
            (debuff && target.startsWith('enemy'))) {
          add(np ? 'npBuff' : 'buff', v / 10);
          if (!np && ((positive && one) || (debuff && target == 'enemy')))
            add('singleBuff', v / 10);
        }
      }
    }
  }

  for (final s in p.skillInfoList) {
    if (s.skill != null) collect(s.skill!.functions, s.skillLv);
  }
  final td = p.getCurrentNP();
  if (td != null) collect(td.functions, p.playerSvtData?.tdLv ?? 1, np: true);
  return out;
}

// 每一面都从未开技能的快照出发。跳面只用于取得真实敌方属性和特攻条件。
// 忽略沿途充能与技能冷却，强制充满后测宝具，因此这里的伤害不构成通关见证。

Future<Map<String, dynamic>> probeDamage(BattleData battle) async {
  // 与 activateExtraPassive 共用活动、优先级及羁绊等级筛选。记录技能原文，
  // 不承诺其中每个条件效果在每次攻击时都触发。
  final event = battle.niceQuest?.war?.eventId ?? 0;
  final eventSkills = <Map<String, dynamic>>[];
  if (event != 0) {
    for (final s in battle.onFieldAllyServants) {
      final p = s?.playerSvtData;
      if (p == null || s == null || p.kitsunaManualEvent) continue;
      final skills =
          NiceSkill.getSvtEventSkills(
            eventSkills: p.extraPassives,
            eventId: event,
            svtId: s.svtId,
            includeZero: true,
            bondCheck: p.bondLv,
          ).where(
            (k) =>
                !p.disabledExtraSkills.contains(k.id) &&
                k.extraPassive.any((a) => a.getValidEventIds().contains(event)),
          );
      if (skills.isNotEmpty)
        eventSkills.add({
          'svtId': s.svtId,
          'name': s.lBattleName,
          'skills': [
            for (final k in skills)
              {'id': k.id, 'name': k.name, 'detail': k.unmodifiedDetail ?? ''},
          ],
        });
    }
  }
  final profile = _role(battle.nonnullPlayers.first);
  final waves = <List<int>>[
    for (final stage in battle.niceQuest!.stages)
      [
        for (final e in stage.enemies)
          if (e.deck == DeckType.enemy) e.hp,
      ],
  ];
  final damage = [for (final wave in waves) List<int>.filled(wave.length, 0)];
  final errors = <String>[];
  for (int i = 0; i < waves.length; i++) {
    if (i > 0) {
      try {
        await battle.skipWave();
      } catch (e) {
        errors.add('skip ${i + 1}: $e');
        break;
      }
    }
    if (battle.waveCount != i + 1 || battle.nonnullEnemies.isEmpty) break;
    final enemies = [
      ...battle.nonnullEnemies,
      ...battle.backupEnemies.whereType<BattleServantData>(),
    ];
    waves[i] = [for (final e in enemies) e.hp];
    damage[i] = List<int>.filled(enemies.length, 0);
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      final strongest = battle.nonnullEnemies.reduce(
        (a, b) => a.hp >= b.hp ? a : b,
      );
      battle.enemyTargetIndex = strongest.fieldIndex;
      final start = battle.recorder.records.length;
      await _probeTurn(battle);
      for (final r
          in battle.recorder.records
              .skip(start)
              .whereType<BattleAttackRecord>()) {
        if (!r.attacker.isPlayer) continue;
        for (final t in r.targets) {
          final j = enemies.indexWhere((e) => e.uniqueId == t.target.uniqueId);
          if (j >= 0 && t.result.totalDamage > 0)
            damage[i][j] += t.result.totalDamage;
        }
      }
    } catch (e) {
      // 排序失败不应导致其余面或其他角色丢失。
      errors.add('wave ${i + 1}: $e');
    } finally {
      while (battle.snapshots.length > depth) battle.popSnapshot();
    }
  }
  int sum(List<int> xs) => xs.fold(0, (a, b) => a + b);
  return {
    'damage': sum(damage.first),
    'enemyHp': sum(waves.first),
    'eventSkills': eventSkills,
    'waves': waves,
    'profile': {...profile, 'damage': damage},
    if (errors.isNotEmpty) 'probeErrors': errors,
  };
}

Future<void> _probeTurn(BattleData battle) async {
  for (int i = 0; i < battle.onFieldAllyServants.length; i++) {
    final svt = battle.onFieldAllyServants[i];
    if (svt == null) continue;
    for (int j = 0; j < svt.skillInfoList.length; j++) {
      final info = svt.skillInfoList[j];
      if (info.skill == null ||
          info.chargeTurn > 0 ||
          !battle.canUseSvtSkillIgnoreCoolDown(i, j))
        continue;
      if (info.skill!.functions.any(
        (f) => f.funcType == FuncType.replaceMember,
      ))
        continue;
      battle.playerTargetIndex = i;
      await battle.activateSvtSkill(i, j);
    }
  }
  for (int k = 0; k < battle.masterSkillInfo.length; k++) {
    final info = battle.masterSkillInfo[k];
    if (info.skill == null ||
        info.chargeTurn > 0 ||
        !battle.canUseMysticCodeSkillIgnoreCoolDown(k))
      continue;
    if (info.skill!.functions.any((f) => f.funcType == FuncType.replaceMember))
      continue;
    await battle.activateMysticCodeSkill(k);
  }
  final actions = <CombatAction>[];
  for (final svt in battle.onFieldAllyServants) {
    if (svt == null || !svt.canAttack()) continue;
    final td = svt.getCurrentNP();
    if (td == null ||
        !td.functions.any((f) => f.funcType.name.startsWith('damageNp')))
      continue;
    svt.np = 10000;
    final card = svt.getNPCard();
    if (card != null) actions.add(CombatAction(svt, card));
  }
  if (actions.isNotEmpty) await battle.playerTurn(actions.take(3).toList());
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
              if (detailState) 'battleForm': s.limitCount,
              if (detailState) 'traits': s.getBasicSvtTraits(),
              if (detailState) 'skills': [for(final k in s.skillInfoList) k.skill?.id],
              if (detailState) 'td': s.getCurrentNP()?.id,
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
