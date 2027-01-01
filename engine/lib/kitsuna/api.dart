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
import 'event_passives.dart';
import 'rear_catalog.dart' show validateFieldProgress;
import 'package:chaldea/app/battle/utils/battle_utils.dart' show BattleUtils;
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/battle/functions/battle_point_calc.dart' show BattlePointCalc;
import 'package:chaldea/app/battle/utils/battle_logger.dart';
import 'package:chaldea/models/models.dart';
import 'package:chaldea/models/gamedata/individuality.dart';
import 'skill_effects.dart';
import 'verifier.dart' show activateSelectedSkill;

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
  final battle = BattleData()..ignoreHandLock = true; // 探测、搜索和重放统一忽略随机换牌与普通锁手牌。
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
    prepareEventPassives(player, quest.war?.eventReal, o['eventBondChoices']);
    return player;
  }
  // Kitsuna 的战斗模型固定前三格。构造角色之前投影，确保开场、手牌、证明、
  // 降配与独立重放均不读取后排从者或装备。六格合法性和羁绊由编队层计算。
  final players = [for (final j in team.take(3)) prepare(j as Map?)];
  await battle.init(quest, players, mysticCodeFromJson(mysticCode));
  return battle;
}

/// 执行一回合：先选敌人（attack.target），再按顺序开技能，再出卡。返回这一回合的结果。
Future<Map<String, dynamic>> playTurn(BattleData battle, Map turn) async {
  final waveBefore = battle.waveCount;
  final turnBefore = battle.turnCount;
  // 先选敌人再开技能：和找打法（planCheck）、固定打法核对的先后一样，真实游戏里也是先点敌人。
  // 以前是开完技能、出手前才选，对“给选中的敌人上状态”的技能会重放错（2026-12-10，莉莉丝一技能）。
  // targetFirst: false 可以退回旧的先后；dropCardNp: true 把普通指令卡回的能量扣掉（查问题用）。
  final skillTarget = turn['skillTarget'] ?? (turn['attack'] as Map?)?['target'];
  if (turn['targetFirst'] != false && skillTarget != null) battle.enemyTargetIndex = skillTarget;
  for (final s in (turn['skills'] as List? ?? const [])) {
    final m = s as Map;
    if (m['target'] != null) battle.playerTargetIndex = m['target'];
    if (m['choice'] != null || m['tdChoice'] != null) {
      if (!await activateSelectedSkill(battle, m['svt'], m['skill'] ?? m['mc'], choice: m['choice'], tdChoice: m['tdChoice'])) {
        throw EngineError('技能选项不可用，请检查当前形态与宝具选择');
      }
    } else if (m['mc'] != null) {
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
    if (turn['dropCardNp'] == true) {
      for (final r in battle.recorder.records.skip(recordsBefore).whereType<BattleAttackRecord>()) {
        if (!r.attacker.isPlayer || r.card == null || r.card!.isTD || r.attackNp <= 0) continue;
        for (final x in battle.onFieldAllyServants) {
          if (x != null && x.uniqueId == r.attacker.uniqueId) x.np = (x.np - r.attackNp).clamp(0, x.np);
        }
      }
    }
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

// 敌人是否满足加成的特性条件。和 BuffData.shouldActivateBuffNoProbabilityCheck 对敌方特性的判断一致。
bool _foeMatch(List<int> traits, List<int> need, int type) {
  if (type == 1 || type == 3) return Individuality.checkSignedIndivAllMatch(self: traits, signedTarget: need);
  if (type == 4) {
    return Individuality.checkSignedIndividualitiesPartialMatch(
      selfs: traits, signedTargets: need,
      matchedFunc: Individuality.isPartialMatchArray, mismatchFunc: Individuality.isPartialMatchArray);
  }
  return Individuality.checkSignedIndivPartialMatch(self: traits, signedTarget: need);
}

// 排序特征以百分数点表示。它们忽略条件、时机与不同乘区之间的差异，
// 只能用于优先尝试，不能用于排除队伍。单体充能若也能给自己，会同时
// 计入 self 和 target，flexible 记录这部分重叠。
Map<String, dynamic> _role(BattleServantData p) {
  final out = <String, dynamic>{
    // 试伤数据版本。2：技能效果带敌人特性条件（foe / foes）。
    'probe': 2,
    'aoe': false,
    'initial': p.np / 100,
    'self': 0.0,
    'party': 0.0,
    'target': 0.0,
    'flexible': 0.0,
    'singleBuff': 0.0,
    'amplify': 0.0,
    'buff': 0.0,
    'npParty': 0.0,'cd':0.0,
    'npBuff': 0.0,
  };
  void add(String k, double value) => out[k] = (out[k] as num) + value;
  final effects=<Map<String,dynamic>>[];
  out['effects']=effects;
  out['cap']=BattleServantData.getNPCap(p.playerSvtData?.tdLv??1)/100;
  out['timing']=[for(final k in p.skillInfoList)<String,dynamic>{
    'cd':k.skill?.coolDown.elementAtOrNull(k.skillLv-1)??99,
    'ready':k.chargeTurn,
  }];
  out['reload']=[for(final b in p.battleBuff.getAllBuffs())
    if(b.buff.type==BuffType.shortenSkillAfterUseSkill && b.count!=0)
      {'value':b.param,'left':b.count,'slots':b.shortenMaxCountEachSkill?.toList()}];
  // 将条件扣费连同触发时点给上层估计。实际扣费、最低一击和增伤次数只认战斗结算。
  for (final b in p.battleBuff.validBuffs) {
    final type = b.buff.type;
    if (type != BuffType.selfturnendFunction && type != BuffType.commandattackAfterFunction) continue;
    final fs = db.gameData.baseSkills[b.param]?.functions;
    if (fs == null || !fs.any((f) => f.svals.firstOrNull?.TriggeredTargetNpRange == '<=99')) continue;
    final cost = fs.where((f) => f.funcType == FuncType.lossNp && f.funcTargetType == FuncTargetType.self)
        .firstOrNull?.svals.firstOrNull?.Value;
    if (cost != null) out[type == BuffType.selfturnendFunction ? 'turnDebit' : 'cardDebit'] = cost / 100;
  }
  int slot=0;
  String? branch; // 分支或选项（skill_effects.dart 的 key），普通技能为空
  void collect(List<NiceFunction> fs, int level, {bool np = false}) {
    for (final f in fs) {
      // 按选谁分支时，单体效果的实际对象是确定的：“选别人”分支不会给自己，“选自己”分支只给自己。
      // 分支限制选谁，不改变原始作用范围。ptOneOther 表示排除选中者。
      final target = f.funcTargetType.name;
      if (np &&
          f.funcType.name.startsWith('damageNp') &&
          const {'enemyAll', 'enemyFull', 'enemyRange'}.contains(target))
        out['aoe'] = true;
      if (f.svals.isEmpty) continue;
      final v = f.svals[(level - 1).clamp(0, f.svals.length - 1)].Value ?? f.svals.first.Value ?? 0;
      final row=f.svals[(level-1).clamp(0,f.svals.length-1)];
      // 有的技能同时声明己方 NP 和敌方蓄力两套触发条件。己方试伤只取己方分支。
      final trigger = row.TriggeredFuncPosition ?? 0;
      if (row.TriggeredTargetNpTurnRange != null ||
          trigger > 0 && fs.elementAtOrNull(trigger - 1)?.svals.firstOrNull?.TriggeredTargetNpTurnRange != null) continue;
      final turns=row.Turn??f.svals.first.Turn??1;
      // foe：加成要求敌人具备的特性（例如只对〔人之力〕的敌人特攻）。逐面逐敌是否生效在试伤时填进 foes。
      // 以前只留卡色条件，带敌人条件的特攻被当成无条件加成（2026-12-09 用户指出光之高扬斯卡娅的特攻被高估）。
      void feature(String type,{int value=0,int delay=0,List<int> traits=const [],String? aim,List<int> foe=const [],int foeType=0}){
        effects.add({'skill':slot,'type':type,'v':value,'turn':turns,'delay':delay,'count':row.Count??f.svals.first.Count??-1,
          'only':row.Value2??f.svals.first.Value2??0,
          if (np && type == 'gainNp' && f.svals2 != null)
            'ocValues': [for (final values in f.svalsList)
              values?.elementAtOrNull(level - 1)?.Value ?? values?.firstOrNull?.Value ?? v],
          // colors：1 蓝 2 红 3 绿 4 EX 5 弱 6 强。只对 EX 生效的加成记成 [4]，不会再被当成对所有卡色生效
          // （2026-12-09：U-奥尔加玛丽的 Extra Attack +100% 被算进宝具和普通卡）。on：只对宝具（np）或只对普通卡（face）生效。
          'target':aim??target,'np':np,'colors':[for(final t in traits)if(t>=4001&&t<=4006)t-4000],if(branch!=null)'branch':branch,
          if(traits.contains(4007))'on':'np' else if(traits.contains(4008))'on':'face',
          if(foe.isNotEmpty)...{'foe':foe,'foeType':foeType}});
      }
      if(const {'gainNp','loseNp','gainStar','lossStar','shortenSkill','shortenUserEquipSkill','extendSkill','extendUserEquipSkill'}.contains(f.funcType.name))feature(f.funcType.name,value:v);
      for(final b in f.buffs){
        if(b.type==BuffType.delayFunction){
          final sub=db.gameData.baseSkills[v];
          if(sub!=null && sub.functions.any((x)=>x.funcTargetType.name=='ptOther'&&x.buffs.any((y)=>y.type==BuffType.donotSelectCommandcard))){
            feature('forceSelf',delay:turns);
          }
        }
        if(b.type==BuffType.donotSelectCommandcard){
          if(target=='ptOther')feature('forceSelf');
          if(target=='ptOneOther')feature('forceTarget');
        }else if(b.type==BuffType.buffRate){
          if(b.script.UpBuffRateBuffIndiv?.contains(Trait.buffNpDamageUp.value)==true)feature('npScale',value:v);
        }else{
          feature(b.type.name,value:v,traits:[...b.ckSelfIndv,...b.ckOpIndv],foe:b.ckOpIndv,foeType:b.script.checkIndvType??0);
        }
      }
      if(f.funcType.name=='shortenSkill') add('cd',v.toDouble());
      if (v <= 0) continue;
      final all = const {'ptAll', 'ptFull', 'fieldAll'}.contains(target);
      final party =
          all || const {'ptOther', 'ptOtherFull', 'ptAnother'}.contains(target);
      final one = target == 'ptOne' && branch != 'self';
      final self = all || target == 'self' || (target == 'ptOne' && branch != 'other');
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
    slot++;
    if (s.skill == null) continue;
    final variants = skillVariants(s.skill!, s.skillLv);
    final timing = (out['timing'] as List)[slot-1] as Map;
    if (s.skillScript?.branchesOnTargetNp == true) {
      timing['copiesNp'] = true;
    } else if (variants.any((v) => v.functions.any((f) => f.buffs.any((b) => b.type.isTdTypeChange)))) {
      // 按钮的编号与宝具颜色分开。两个按钮也可能对应不同范围的同色宝具。
      final tdScript = p.getBaseTD()?.script;
      final options = tdScript?.tdTypeChangeIDs;
      final catalog = p.playerSvtData?.svt?.noblePhantasms;
      if (options != null && catalog != null) {
        timing['tdColors'] = [
          for (var i = 0; i < options.length; i++)
            if (tdScript?.excludeTdChangeTypes?.contains(i + 1) == true)
              null
            else
              catalog.where((t) => t.id == options[i]).lastOrNull?.svt.card,
        ];
      }
    }
    final zeroCost = zeroNpCost(variants.expand((v) => v.functions), s.skillLv);
    if (zeroCost != null) {
      timing['zeroCost'] = zeroCost / 100;
      out['conditionalNp'] = true;
    }
    if (variants.any((v)=>v.key.isNotEmpty)) {
      timing['branches']=[for(final v in variants)v.key];
      timing['targeted']=needsAllyTarget(s.skill!,s.skillLv);
      final buttons=s.skillScript?.SelectAddInfo?.elementAtOrNull(s.skillLv-1)?.btn;
      if(buttons!=null)timing['conditions']=[for(final b in buttons)
        [for(final c in b.conds){'kind':c.cond.name,'value':c.value}]];
    }
    if (variants.length == 1 && variants.first.key.isEmpty) {
      collect(variants.first.functions, s.skillLv);
      continue;
    }
    // 分支或选项只会执行其中一种：效果分别记下并标上分支，汇总数值每项取最好的一种，不相加。
    final before = {for (final e in out.entries) if (e.value is num) e.key: e.value as num};
    final best = <String, num>{};
    for (final v in variants) {
      branch = v.key;
      collect(v.functions, s.skillLv);
      for (final k in before.keys) {
        final d = (out[k] as num) - before[k]!;
        if (d > (best[k] ?? 0)) best[k] = d;
        out[k] = before[k]!;
      }
    }
    branch = null;
    for (final e in best.entries) out[e.key] = before[e.key]! + e.value;
  }
  final td = p.getCurrentNP();
  out['td'] = td?.id;
  out['color'] = td?.svt.card;
  out['attackNp'] = td != null && (td.effectFlags.contains(TdEffectFlag.attackEnemyOne) ||
      td.effectFlags.contains(TdEffectFlag.attackEnemyAll));
  out['battleForm'] = p.limitCount;
  out['skillIds'] = [for (final k in p.skillInfoList) k.skill?.id];
  slot++;if (td != null) collect(td.functions, p.playerSvtData?.tdLv ?? 1, np: true);
  return out;
}

// 每一面都从未开技能的快照出发。跳面只用于取得真实敌方属性和特攻条件。
// 忽略沿途充能与技能冷却，强制充满后测宝具，因此这里的伤害不构成通关见证。

typedef _Change = ({int? index, int? choice, int? tdChoice, TdChangeByBattlePoint? threshold});

Future<void> _probeChange(BattleData battle, _Change button) async {
  final svt = battle.nonnullPlayers.first;
  // 辅助宝具变身、战斗点数变宝具只做虚拟试伤。正式复核从原始队伍开始，
  // 必须在较早的面付出一次宝具，或在实战中达到所需点数。
  if (button.index == null) {
    final before = svt.getCurrentNP()?.id;
    final threshold = button.threshold;
    if (threshold == null) {
      final card = svt.getNPCard();
      if (card == null) throw EngineError('没有用于切换形态的宝具');
      await battle.withAction(() async {
        svt.np = 10000;
        card.np = svt.np;
        battle.recorder.startPlayerCard(svt, card);
        await svt.activateNP(battle, card, 0);
        battle.recorder.endPlayerCard(svt, card);
        svt.usedNpThisTurn = false;
      });
    } else {
      final id = threshold.battlePointId;
      final def = BattlePointCalc.getBattlePointDefinition(svt, id);
      if (def == null || !BattlePointCalc.canReceiveBattlePoint(svt, id)) throw EngineError('该从者无法获得指定战斗点数');
      final point = BattlePointCalc.getOrCreateBattlePoint(svt, id);
      final values = def.phases.where((p) => p.phase >= threshold.phase).map((p) => p.value);
      if (values.isEmpty) throw EngineError('没有这个战斗点数阶段');
      final v = values.reduce((a, b) => a < b ? a : b);
      point.value = def.flags.contains(BattlePointFlag.battlePointCheckAsPercentage)
          ? (v * (point.maxValue ?? 0) + 999) ~/ 1000 : v;
    }
    if (svt.getCurrentNP()?.id == before) throw EngineError('未切换到其他宝具');
    return;
  }
  final i = button.index!;
  battle.playerTargetIndex = svt.fieldIndex;
  if (!battle.canUseSvtSkillIgnoreCoolDown(svt.fieldIndex, i) || svt.skillInfoList[i].chargeTurn > 0 ||
      !await activateSelectedSkill(battle, svt.fieldIndex, i, choice: button.choice, tdChoice: button.tdChoice)) {
    throw EngineError('当前无法选择这个技能版本');
  }
}

Future<Map<String, dynamic>> probeDamage(BattleData battle, {bool facesOnly = false}) async {
  // 第二份试伤只取初始形态的普通卡。变身取样仍全部归第一份。
  if (facesOnly) return _probeCurrent(battle, facesOnly: true);
  final actor = battle.nonnullPlayers.first;
  final alternatives = <Map<String, dynamic>>[];
  final errors = <String>[];
  final buttons = <_Change>[];
  for (int i = 0; i < actor.skillInfoList.length; i++) {
    final info = actor.skillInfoList[i];
    if (info.skill == null || !changesBattleForm(anySkillFunctions(info.skill!, info.skillLv))) continue;
    for (final option in changeOptions(info.skill!, info.skillLv, actor.getBaseTD()).toSet()) {
      buttons.add((index: i, choice: option.choice, tdChoice: option.tdChoice, threshold: null));
    }
  }
  final td = actor.getCurrentNP();
  if (td != null && changesBattleForm(td.functions)) {
    buttons.add((index: null, choice: null, tdChoice: null, threshold: null));
  }
  final threshold = td?.script?.tdChangeByBattlePoint?.firstOrNull;
  if (threshold != null && BattlePointCalc.canReceiveBattlePoint(actor, threshold.battlePointId)) {
    buttons.add((index: null, choice: null, tdChoice: null, threshold: threshold));
  }
  // 每个版本独立取样。绝不能把开技能前的“单体”标签混上变身后的全体伤害。
  // 取样仅用于提名；能否施放、技能顺序、持续时间在正式战斗中逐步判断。
  for (final button in buttons) {
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      final measured = await _probeCurrent(battle, change: button);
      final alternative = measured['profile'] as Map<String, dynamic>;
      alternatives.add({...alternative, 'change': {
        if (button.index != null) 'skill': button.index
        else if (button.threshold != null) ...{'battlePointId':button.threshold!.battlePointId,'phase':button.threshold!.phase}
        else 'np':true,
        if (button.choice != null) 'choice': button.choice,
        if (button.tdChoice != null) 'tdChoice': button.tdChoice,
      }});
      errors.addAll((measured['probeErrors'] as List<String>?) ?? const []);
    } catch (error) {
      // 一个版本取样失败不能阻塞未切换的版本。
      errors.add('切换形态：$error');
    } finally {
      while (battle.snapshots.length > depth) battle.popSnapshot();
    }
  }
  final result = await _probeCurrent(battle);
  if (alternatives.isNotEmpty) result['profile']['npForms'] = alternatives;
  if (errors.isNotEmpty) (result['probeErrors'] ??= <String>[]).addAll(errors);
  return result;
}

Future<Map<String, dynamic>> _probeCurrent(BattleData battle,
    {_Change? change, bool facesOnly = false}) async {
  // 与 activateExtraPassive 共用活动、优先级及羁绊等级筛选。记录技能原文，
  // 不承诺其中每个条件效果在每次攻击时都触发。
  final event = battle.niceQuest?.war?.eventId ?? 0;
  final eventSkills = <Map<String, dynamic>>[];
  if (event != 0) {
    for (final s in battle.onFieldAllyServants) {
      final p = s?.playerSvtData;
      if (p == null || s == null || p.kitsunaManualEvent) continue;
      final skills = <BaseSkill>[
          ...NiceSkill.getSvtEventSkills(
            eventSkills: p.extraPassives,
            eventId: event,
            svtId: s.svtId,
            includeZero: true,
            bondCheck: p.bondLv,
          ).where(
            (k) =>
                !p.disabledExtraSkills.contains(k.id) &&
                k.extraPassive.any((a) => a.getValidEventIds().contains(event)),
          ),
          for (final id in p.allowedExtraSkills) ?db.gameData.baseSkills[id],
      ];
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
  late final Map<String, dynamic> profile;
  if (change == null) {
    profile = _role(battle.nonnullPlayers.first);
  } else {
    final initial = battle.nonnullPlayers.first.np / 100;
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      await _probeChange(battle, change);
      profile = _role(battle.nonnullPlayers.first)..['initial'] = initial;
    } finally {
      while (battle.snapshots.length > depth) battle.popSnapshot();
    }
  }
  final waves = <List<int>>[
    for (final stage in battle.niceQuest!.stages)
      [
        for (final e in stage.enemies)
          if (e.deck == DeckType.enemy) e.hp,
      ],
  ];
  final damage = [for (final wave in waves) List<int>.filled(wave.length, 0)];
  // Read the actual NP multipliers from this probe, including conditional effects.
  // Missing observations stay unknown and can never exclude a team.
  final refund=List<double>.filled(waves.length,0);
  profile['refund']=refund;
  final faces=[for(final _ in waves)<Map<String,dynamic>>[]];
  profile['faces']=faces;
  final targetFields=List<int?>.filled(waves.length,null);
  profile['targetFields']=targetFields;
  // 全是多敌面时，只补一份首卡样本。记录实际目标，跨敌人折算仅用于提名。
  final faceTarget=List<int>.filled(waves.length,0);
  final needReference=!waves.any((wave)=>wave.length==1);
  profile['faceTarget']=faceTarget;
  final matchup = [for (final _ in waves) <Map<String, int>>[]];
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
    // 每一面都先按原顺序 skipWave，保留进场效果。仅跳过无需采样的独立快照。
    final sample = enemies.length == 1 || (needReference && i == 0);
    if (facesOnly && !sample) continue;
    // 带敌人特性条件的加成：这一面每个敌人是否满足。判断方式和战斗里的增益生效检查相同。
    for (final e in (profile['effects'] as List).cast<Map<String,dynamic>>()) {
      final need = (e['foe'] as List?)?.cast<int>();
      if (need == null) continue;
      final type = e['foeType'] as int? ?? 0;
      ((e['foes'] ??= List<List<bool>?>.filled(waves.length, null)) as List)[i] = [
        for (final enemy in enemies) _foeMatch(enemy.getTraits(), need, type),
      ];
    }
    damage[i] = List<int>.filled(enemies.length, 0);
    matchup[i] = [for (final _ in enemies) <String, int>{}];
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      final strongest = battle.nonnullEnemies.reduce(
        (a, b) => a.hp >= b.hp ? a : b,
      );
      battle.enemyTargetIndex = strongest.fieldIndex;
      targetFields[i]=strongest.fieldIndex;
      final start = battle.recorder.records.length;
      if(sample)faceTarget[i]=enemies.indexOf(strongest);
      // 一回合有效的切换也从本面才开，避免跳到下一面后已经恢复原宝具。
      if (change != null) await _probeChange(battle, change);
      final skillSpecial = await _probeTurn(battle, sample ? faces[i] : null, facesOnly);
      if (facesOnly) continue;
      for (final r
          in battle.recorder.records
              .skip(start)
              .whereType<BattleAttackRecord>()) {
        if (!r.attacker.isPlayer) continue;
        if(r.targets.any((t)=>t.damageParams.isNp))refund[i]+=r.attackNp/100;
        for (final t in r.targets) {
          final j = enemies.indexWhere((e) => e.uniqueId == t.target.uniqueId);
          final d = t.damageParams;
          if (j >= 0 && d.isNp) {
            final m = matchup[i][j];
            if (d.classAdvantage > (m['relation'] ?? 0)) m['relation'] = d.classAdvantage;
            if (d.npSpecificAttackRate > (m['special'] ?? 0)) m['special'] = d.npSpecificAttackRate;
            m['color'] = d.currentCardType;
            // 使用已结算的乘区作基准，避免重复计入自身增益、职阶和特攻。
            m['atk']=1000+d.attackBuff-d.defenseBuff;
            m['card']=1000+d.cardBuff-d.cardResist;
            m['power']=1000+d.damageBuff-d.damageDefBuff+d.npDamageBuff-d.npDamageDefBuff;
            m['npUp']=d.npDamageBuff;
            m['specialPower']=1000+d.specialDamageBuff;
            // 技能特攻：威力加成里只对这个敌人的特性（含先上的状态）生效的那部分，千分比。
            final s = skillSpecial['${r.attacker.uniqueId}/${t.target.uniqueId}'] ?? 0;
            if (s > (m['skillSpecial'] ?? 0)) m['skillSpecial'] = s;
            m['flat']=d.damageAdditionBuff+d.damageReceiveAdditionBuff;
          }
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
    'profile': {...profile, 'damage': damage, 'matchup': matchup},
    if (errors.isNotEmpty) 'probeErrors': errors,
  };
}

/// 实测“出手者 + 一位辅助”（SPEC 第 10 节 2026-12-09）：队伍第 1 位是出手者，第 2 位是辅助。
/// 两人把技能都开掉，单体技能一律指向出手者；只有出手者放宝具。队友的加成由战斗结算，
/// 生效条件（敌人特性、卡色、只对宝具或普通卡等）都由它判断，程序不再自己重算。
/// 每一面各自从满技能开始量，相当于把加成全压在这一面。单怪面顺带取出手者的普通卡样本。
Future<Map<String, dynamic>> probePair(BattleData battle, {bool npOnly = false}) async {
  final waves = <List<int>>[
    for (final stage in battle.niceQuest!.stages)
      [for (final e in stage.enemies) if (e.deck == DeckType.enemy) e.hp],
  ];
  final damage = [for (final wave in waves) List<int>.filled(wave.length, 0)];
  final faces = [for (final _ in waves) <Map<String, dynamic>>[]];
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
    final enemies = [...battle.nonnullEnemies, ...battle.backupEnemies.whereType<BattleServantData>()];
    waves[i] = [for (final e in enemies) e.hp];
    damage[i] = List<int>.filled(enemies.length, 0);
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      final strongest = battle.nonnullEnemies.reduce((a, b) => a.hp >= b.hp ? a : b);
      battle.enemyTargetIndex = strongest.fieldIndex;
      for (int s = 0; s < battle.onFieldAllyServants.length && s < 2; s++) {
        final svt = battle.onFieldAllyServants[s];
        if (svt == null) continue;
        for (int j = 0; j < svt.skillInfoList.length; j++) {
          final info = svt.skillInfoList[j];
          if (info.skill == null || info.chargeTurn > 0 || !battle.canUseSvtSkillIgnoreCoolDown(s, j)) continue;
          if (anySkillFunctions(info.skill!, info.skillLv).any((f) => f.funcType == FuncType.replaceMember)) continue;
          battle.playerTargetIndex = 0;
          await battle.activateSvtSkill(s, j);
        }
      }
      if (!npOnly && enemies.length == 1) await _probeFaces(battle, faces[i]);
      final attacker = battle.onFieldAllyServants[0];
      final card = attacker?.getNPCard();
      final start = battle.recorder.records.length;
      if (attacker != null && card != null && attacker.canAttack()) {
        attacker.np = 10000;
        await battle.playerTurn([CombatAction(attacker, card)]);
      }
      for (final r in battle.recorder.records.skip(start).whereType<BattleAttackRecord>()) {
        if (!r.attacker.isPlayer) continue;
        for (final t in r.targets) {
          final j = enemies.indexWhere((e) => e.uniqueId == t.target.uniqueId);
          if (j >= 0 && t.result.totalDamage > 0) damage[i][j] += t.result.totalDamage;
        }
      }
    } catch (e) {
      errors.add('wave ${i + 1}: $e');
    } finally {
      while (battle.snapshots.length > depth) battle.popSnapshot();
    }
  }
  return {
    'waves': waves,
    'pair': {'damage': damage, 'faces': faces},
    if (errors.isNotEmpty) 'probeErrors': errors,
  };
}

// Ranking samples only. Replay each representative color first, plus a
// same-owner chain to observe Extra when the enemy survives long enough.
Future<void> _probeFaces(BattleData b,List<Map<String,dynamic>> out) async {
  final colors=b.nonnullPlayers.first.getCards().map((c)=>c.cardType).toList();
  for(final color in colors.toSet()){
    final first=colors.indexOf(color);
    for(final critical in [false,true]){
      final depth=b.snapshots.length;
      // 这里只新建出牌，未改动战斗状态，直接退回 playerTurn 的快照。
      try{
        final actor=b.nonnullPlayers.first;
        final cards=actor.getCards();
        final at=b.recorder.records.length;
        final order=[first,for(int i=0;i<colors.length;i++)if(i!=first)i];
        await b.playerTurn([for(final i in order.take(3))CombatAction(actor,cards[i]..critical=critical)]);
        final hits=b.recorder.records.skip(at).whereType<BattleAttackRecord>()
            .where((x)=>x.attacker.isPlayer&&x.targets.isNotEmpty).toList();
        if(hits.isEmpty)continue;
        final t=hits.first.targets.first,d=t.damageParams;
        out.add({'color':color,'count':colors.where((x)=>x==color).length,
          'critical':critical,'damage':t.result.totalDamage,'refund':hits.first.attackNp/100,
          'extra':hits.length>=4?hits[3].targets.first.result.totalDamage:0,
          'atk':1000+d.attackBuff-d.defenseBuff,'card':1000+d.cardBuff-d.cardResist,
          'power':1000+d.damageBuff-d.damageDefBuff+(critical?d.criticalDamageBuff-d.criticalDamageDefBuff:0),
          'flat':d.damageAdditionBuff+d.damageReceiveAdditionBuff});
      }catch(_){/* unavailable samples stay absent */}
      finally{while(b.snapshots.length>depth)b.popSnapshot();}
    }
  }
}

Future<Map<String, int>> _probeTurn(BattleData battle,
    [List<Map<String,dynamic>>? faces, bool facesOnly = false]) async {
  for (int i = 0; i < battle.onFieldAllyServants.length; i++) {
    final svt = battle.onFieldAllyServants[i];
    if (svt == null) continue;
    for (int j = 0; j < svt.skillInfoList.length; j++) {
      final info = svt.skillInfoList[j];
      if (info.skill == null ||
          info.chargeTurn > 0 ||
          !battle.canUseSvtSkillIgnoreCoolDown(i, j))
        continue;
      final fs = anySkillFunctions(info.skill!, info.skillLv);
      if (changesBattleForm(fs) || fs.any((f) => f.funcType == FuncType.replaceMember)) continue;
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
    if (anySkillFunctions(info.skill!, info.skillLv).any((f) => f.funcType == FuncType.replaceMember))
      continue;
    await battle.activateMysticCodeSkill(k);
  }
  if(faces!=null)await _probeFaces(battle,faces);
  if (facesOnly) return const {};
  // 技能特攻（SPEC 第 10 节 2026-12-09）：放完技能、宝具前，对每个敌人算两次威力加成，
  // 一次按敌人实际的特性和状态，一次当作敌人没有任何特性（只算普通威力加成）。差值就是技能特攻。
  // 状态没上去（成功率低于概率门槛）就没有。读取增益会把计次增益标成已用，所以在快照里算完再退回。
  final skillSpecial = <String, int>{};
  final depth = battle.snapshots.length;
  battle.pushSnapshot();
  try {
    for (final svt in battle.onFieldAllyServants) {
      final card = svt?.getNPCard();
      if (svt == null || card == null) continue;
      for (final e in battle.nonnullEnemies) {
        int all = 0;
        for (final a in [BuffAction.damage, BuffAction.damageIndividuality, BuffAction.damageIndividualityActiveonly]) {
          all += await svt.getBuffValue(battle, a, opponent: e, card: card);
        }
        final blind = await svt.getBuffValue(battle, BuffAction.damage, opponent: e, card: card, opponentTraitsOverride: const []);
        if (all > blind) skillSpecial['${svt.uniqueId}/${e.uniqueId}'] = all - blind;
      }
    }
  } finally {
    while (battle.snapshots.length > depth) battle.popSnapshot();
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
  return skillSpecial;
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
