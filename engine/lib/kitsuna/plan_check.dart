// 实战规划。候选排序不签发覆盖证明。出牌验证见 plan_cards.dart。
 // 每面固定技能、选敌、宝具和卡位。普通卡按可执行规则验证。
import 'dart:math';
import 'dart:convert';
import 'dart:async' show runZoned;

import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/models/models.dart';
import 'package:chaldea/app/battle/utils/battle_logger.dart';
import 'skill_effects.dart';
import 'pair_cover.dart';
import 'verifier.dart' show PlanDeck, activateSelectedSkill;
part 'plan_cards.dart';

class _Card {
  final int svt, index, type, damage;
  const _Card(this.svt, this.index, this.type, this.damage);
  Map<String, dynamic> toJson() => {'svt': svt, 'card': index, 'type': type, 'damage': damage};
}

/// 一个技能：svt 是站位；null 表示御主礼装的技能。
class _Skill {
  final int? svt;
  final int index;
  final int? choice, tdChoice;
  int? skillId;
  bool? targeted, cut;
  _Skill(this.svt, this.index, {this.choice, this.tdChoice});
  bool same(_Skill o) => svt == o.svt && index == o.index;
  Map<String, dynamic> move(int target) => {
    if (svt == null) 'mc': index else ...{'svt': svt, 'skill': index},
    'target': target,
    if (choice != null) 'choice': choice,
    if (tdChoice != null) 'tdChoice': tdChoice,
    if (skillId != null) 'skillId': skillId,
    if (targeted != null) '_targeted': targeted,
    if (cut != null) '_cut': cut,
  };
}

class _Charge {
  final _Skill skill;
  final int gain, cost;
  const _Charge(this.skill, this.gain, this.cost);
}

/// 一个技能开给谁。
class _Item {
  final _Skill skill;
  final int target;
  const _Item(this.skill, this.target);
}

/// 一次出手检查的结果。level：np / any / pick；null 是清不掉。
class _Hit {
  final String? level;
  final List<_Card> cards;
  final bool crit;
  final int left; // 只放宝具后剩下的血量合计
  final int cardCap; // 量过的指令卡里最强的几张的伤害合计（没量是 0）
  final Map<String, dynamic> info;
  final List<_Hit> alternatives;
  const _Hit(this.level, this.cards, this.crit, this.left, this.cardCap, this.info,
      [this.alternatives = const []]);
  _Hit withAlternatives(List<_Hit> rest) =>
      rest.isEmpty ? this : _Hit(level, cards, crit, left, cardCap, info, rest);
}

// 技能数据里带着“敌人使用时才生效”的效果（isEnemyOnlyFunc），我方开技能时不会发生，判断时都不看。
bool _isCharge(NiceFunction f) =>
    !f.isEnemyOnlyFunc &&
    !f.funcTargetType.isEnemy &&
    (f.funcType.name.startsWith('gainNp') || f.funcType == FuncType.gainMultiplyNp);
bool _charges(List<NiceFunction> fs) => fs.any(_isCharge);
bool _partyCharge(List<NiceFunction> fs) => fs.any(
  (f) => _isCharge(f) && (f.funcTargetType == FuncTargetType.ptAll || f.funcTargetType == FuncTargetType.ptFull),
);
bool _stars(List<NiceFunction> fs) => fs.any((f) => f.funcType == FuncType.gainStar && !f.isEnemyOnlyFunc);
bool _cuts(List<NiceFunction> fs) =>
    fs.any((f) => f.funcType == FuncType.shortenSkill && !f.funcTargetType.isEnemy && !f.isEnemyOnlyFunc);

// 对“能不能清掉”没有影响的状态（和 src/solver/mystic.js 的 IRRELEVANT_BUFFS 同一份）：判断技能要不要早开时不看它们。
const _irrelevant = {
  'upDefence', 'avoidance', 'invincible', 'upHate', 'guts', 'gutsRatio', 'upTolerance', 'avoidState', 'regainHp',
  'upGainHp', 'donotAct', 'donotActCommandtype', 'upTolerancesubstate', 'upToleranceSubstate', 'reduceHp', 'upMaxhp',
  'downCriticalRateDamageTaken', 'downCriticalStarDamageTaken', 'upNonresistInstantdeath',
};
// 给自己人的、当面开效果最大的普通加成：早开不会比当面开更有用。不在这里面的按“开得早可能更有用”处理。
const _plainBuffs = {
  'upCommandatk', 'upCommandall', 'upAtk', 'upDamage', 'addDamage', 'upNpdamage', 'upCriticaldamage',
  'upCriticalpoint', 'upCriticalrate', 'upStarweight', 'downStarweight', 'upDropnp', 'upCommandstar', 'upCommandnp',
  'pierceInvincible', 'pierceDefence', 'breakAvoidance', 'upDamageIndividuality', 'upDamageIndividualityActiveonly',
  'upDamageSpecial', 'upNpdamageIndividualitySum', 'addIndividuality', 'regainNp', 'regainStar', 'upFuncgainNp',
  'upGiveNp', 'upDamagedropnp', 'overwriteClassRelation', 'overwriteClassrelatioAtk', 'changeCommandCardType',
};
// 给自己人、对伤害没有影响的减益（技能的代价）：不看。
const _neutralBuffs = {
  'downDefence', 'downDefencecommandall', 'downTolerance', 'downToleranceSubstate', 'downGainHp', 'upSelfdamage',
  'addSelfdamage', 'upCriticalRateDamageTaken', 'upCriticalStarDamageTaken', 'downDropnp', 'reduceNp', 'downMaxhp',
  'subMaxhp', 'downGivegainHp', 'downDamagedropnp',
  // 防御、保命一类：对清场没有影响
  'subSelfdamage', 'specialInvincible', 'addMaxhp', 'gutsFunction', 'upSpecialdefence', 'upDefencecommandall',
  'shiftGuts', 'shiftGutsRatio', 'preventDeathByDamage', 'avoidInstantdeath', 'upResistInstantdeath', 'upGivegainHp',
};
// 给自己人、只有好处、但早开可能比当面开更有用的加成（例：蓄力阶段提升会让前面那发宝具带的持续加成更强）：
// 量上限时前面每一面也开，不用分“早开 / 不早开”两种情况。
const _earlyBuffs = {
  'upChagetd', 'upGrantstate', 'buffRate', 'pierceSpecialInvincible', 'upFuncHpReduce', 'upGrantSubstate',
  'upGrantInstantdeath',
};
// 给自己人、会让伤害变低或放不了宝具的状态：多开可能更差。
const _harmBuffs = {
  'downAtk', 'downDamage', 'subDamage', 'downNpdamage', 'downCommandall', 'downCommandatk', 'downCriticaldamage',
  'downCriticalrate', 'downCriticalpoint', 'donotNoble', 'donotNobleCondMismatch', 'donotSkill',
  'donotActCommandcard', 'donotSelectCommandcard',
};
// 换宝具类型、换职阶：伤害可能变高也可能变低。
const _switchBuffs = {
  'tdTypeChange', 'tdTypeChangeArts', 'tdTypeChangeBuster', 'tdTypeChangeQuick', 'overwriteBattleclass',
  'overwriteSvtCardType',
};
// 除了上状态以外，知道“早开不会更有用、对伤害也没有坏处”的效果。
const _plainFuncs = {
  'none', 'lossStar', 'extendSkill', 'gainHp', 'gainHpPer', 'gainHpFromTargets', 'subState', 'hastenNpturn',
  'delayNpturn', 'cardReset', 'fixCommandcard', 'addFieldChangeToField', 'displayBuffstring', 'absorbNpturn',
  'shortenSkill', 'instantDeath', 'forceInstantDeath',
};

/// 一个技能按效果分的类（不看名字）。
class _Traits {
  bool buffy = false; // 有对伤害有用的状态（给自己人或给敌人）
  bool charge = false, party = false, stars = false, cut = false;
  bool other = false; // 其他可能帮得上清场的效果（解除敌方状态、即死、没见过的效果）
  bool zeroNp = false;
  bool risky = false; // 多开可能更差：变身、换宝具类型、给自己人的减伤害状态、扣自己人的能量
  bool sticky = false; // 开得早可能比当面开更有用（触发类、延迟类、扣血、没见过的效果）
  String? riskyBy; // 为什么算“多开可能更差”（查问题用）
  String? stickyBy; // 为什么算“开得早可能更有用”（查问题用）
  bool early = false; // 只有好处、早开可能更有用：量上限时前面每一面也开
  bool get helps => buffy || stars || other;
  bool get idle => !buffy && !charge && !stars && !cut && !other && !risky;
}

_Traits _traitsOf(List<NiceFunction> fs) {
  final t = _Traits();
  for (final f in fs) {
    if (f.isEnemyOnlyFunc) continue;
    final name = f.funcType.name, enemy = f.funcTargetType.isEnemy;
    if (f.funcType == FuncType.addState || f.funcType == FuncType.addStateShort) {
      for (final b in f.buffs) {
        final type = b.type.name;
        if (_irrelevant.contains(type)) continue;
        if (enemy) {
          t.buffy = true;
          if (type.contains('Function')) {
            t.sticky = true;
            t.stickyBy ??= '敌 $type';
          }
        } else if (b.type == BuffType.bufftype252) {
          t.zeroNp = t.risky = true;
          t.riskyBy = type;
        } else if (_switchBuffs.contains(type) || _harmBuffs.contains(type)) {
          t.risky = true;
          t.riskyBy ??= type;
        } else if (!_neutralBuffs.contains(type)) {
          t.buffy = true;
          if (_earlyBuffs.contains(type)) {
            t.early = true;
          } else if (!_plainBuffs.contains(type)) {
            t.sticky = true;
            t.stickyBy ??= type;
          }
        }
      }
    } else if (_isCharge(f)) {
      t.charge = true;
      if (f.funcTargetType == FuncTargetType.ptAll || f.funcTargetType == FuncTargetType.ptFull) t.party = true;
    } else if (f.funcType == FuncType.gainStar) {
      t.stars = true;
    } else if (f.funcType == FuncType.shortenSkill && !enemy) {
      t.cut = true;
    } else if (f.funcType == FuncType.transformServant || f.funcType == FuncType.changeServant) {
      t.risky = true;
      t.riskyBy ??= name;
    } else if ((f.funcType == FuncType.lossNp || f.funcType == FuncType.lossMultiplyNp || f.funcType == FuncType.setNp) && !enemy) {
      t.risky = true;
      t.riskyBy ??= name;
    } else if (enemy &&
        (f.funcType == FuncType.subState ||
            f.funcType == FuncType.instantDeath ||
            f.funcType == FuncType.forceInstantDeath)) {
      t.other = true;
    } else if (_plainFuncs.contains(name)) {
      continue;
    } else if (name == 'lossHpSafe' || name == 'lossHpPerSafe') {
      // 扣血（不会扣死）：只对“血越少伤害越高”的宝具有用，量上限时前面每一面也开
      t.early = true;
    } else if (name.startsWith('lossHp')) {
      t.sticky = true;
      t.stickyBy ??= name;
    } else {
      t.sticky = true;
      t.stickyBy ??= name;
      t.other = true;
    }
  }
  return t;
}

/// 这个技能上的进攻性状态是不是都能持续到最后一面（还剩 turnsLeft 个回合，含当前）。
/// 上给敌人的状态只对当面的敌人有用，不算持续。防御类的状态不看。有次数的不算持续。
/// 触发类、延迟类的状态（名字里带 Function）不看回合数：它们的回合数是“几回合后发动”，不是加成持续多久
/// （例：乌尔德三技能，全队每回合回能量三回合，另带 1、2、3 回合后发动的效果）。带这类状态的技能早开是不是真没损失，
/// 由 planCheck 开和不开各试一次。
bool _lasting(List<NiceFunction> fs, int lv, int turnsLeft) {
  for (final f in fs) {
    if (f.isEnemyOnlyFunc) continue;
    if (f.funcType != FuncType.addState && f.funcType != FuncType.addStateShort) continue;
    if (f.buffs.isNotEmpty &&
        f.buffs.every(
          (b) =>
              _irrelevant.contains(b.type.name) ||
              b.type.name.contains('Function') ||
              (!f.funcTargetType.isEnemy && _neutralBuffs.contains(b.type.name)),
        )) {
      continue;
    }
    if (f.funcTargetType.isEnemy) return false;
    final v = f.svals.isEmpty ? null : f.svals[(lv - 1).clamp(0, f.svals.length - 1)];
    if ((v?.Count ?? -1) > 0) return false;
    final turn = v?.Turn ?? -1;
    if (turn > 0 && turn < turnsLeft) return false;
  }
  return true;
}

/// 从 n 个里取 size 个的所有取法（下标从小到大）。
List<List<int>> _combos(int n, int size) {
  final out = <List<int>>[];
  void walk(int from, List<int> cur) {
    if (cur.length == size) {
      out.add([...cur]);
      return;
    }
    for (int i = from; i < n; i++) {
      cur.add(i);
      walk(i + 1, cur);
      cur.removeLast();
    }
  }

  walk(0, []);
  return out;
}

// 仅在当前进程复用完全相同的实际输入及已执行前缀。不能跨配置继承证明。
final _fixedPrefix=<String,_Hit>{};

// 同一套实装重排后两面的宝具时，第一面经常按完全相同的顺序施技和选敌。
// 只存未锁卡、实际使用宝具的首面试伤，不能代替清场证明或跨面状态。
// 以引擎输入全文划分最近的几个编成，按编成限制每张表的大小。
typedef _OpeningTrials = Map<String, (_Hit, int)>;
final _openingTrials = <String, _OpeningTrials>{};
const _perOpening = 192;
const _openingRows = 6 * _perOpening;
const _openingUnits = 6 * 65536;
_OpeningTrials? _openingFor(Map plan) {
  final input = plan['_actualInput'];
  if (input is! String || input.length > 65536 || plan['proposalOnly'] != true ||
      plan['fixedTurns'] != null || (plan['interactiveProof'] != true && plan['scanUntilProof'] != true)) {
    return null;
  }
  final key = jsonEncode([input, plan['critAll'], plan['critFocus'],
    (plan['waves'] as List).length, (plan['waves'] as List).first]);
  final table = _openingTrials.remove(key) ?? <String, (_Hit,int)>{};
  // 各种御主礼装在同一队伍上轮流尝试。稀疏的小表只按实际条数计费，
  // 为当前分工预留完整容量。总条数和索引长度仍受原来的上限约束。
  var rows = _perOpening, units = key.length;
  for (final item in _openingTrials.entries) {
    rows += item.value.length;
    units += item.key.length;
  }
  while (_openingTrials.isNotEmpty &&
      (_openingTrials.length >= 32 || rows > _openingRows || units > _openingUnits)) {
    final oldest = _openingTrials.keys.first;
    rows -= _openingTrials.remove(oldest)!.length;
    units -= oldest.length;
  }
  return _openingTrials[key] = table;
}
// 降配来回比较追加、等级和御主礼装时，同一份实际编成经常隔数百次再出现。
// 仅在交互核验进程保留耗时的完整前缀。不影响主搜索的容量和淘汰顺序。
final _checkedPrefixes = <String, _Hit>{};
int _prefixUnits = 0;

// 固定回放在第一次使用御主技能前，战斗仍可通过 addStateByAvailableMasterSkill
// 查询御主技能。只有当前实际装备的技能数量、顺序、等级、初始冷却和逐项特性
// 都相同时，才能复用牌序证明。这里不接收网页给的等价标记。初始化、每次施技、
// 跨面提交和最终验证一律使用本次的实际礼装。搜索和锁卡不走此分支。
String? _unusedCodeScope(BattleData b, Map plan) {
  final raw = plan['_actualInput'];
  if (raw is! String || raw.length > 8192 || plan['interactiveProof'] != true ||
      plan['manualDetails'] == true || plan['proposalOnly'] == true ||
      b.mysticCode == null || b.masterSkillInfo.isEmpty) return null;
  final actual = jsonDecode(raw) as Map;
  final code = actual.remove('mysticCode');
  if (actual['mode'] != 'planCheck' || code is! Map || code['id'] != b.mysticCode!.id ||
      code['level'] != b.mysticCodeLv) return null;
  final profile = <List>[];
  for (final s in b.masterSkillInfo) {
    final skill = s.skill;
    if (skill == null || s.chargeTurn != 0 || s.rankUps != null ||
        skill.functions.any((f) => f.funcType == FuncType.replaceMember)) return null;
    profile.add([s.skillNum, s.skillLv, s.chargeTurn, s.getIndividualiyArray()]);
  }
  return jsonEncode([actual, b.mysticCodeLv, profile]);
}
void _rememberPrefix(String key, _Hit value) {
  if (key.length > 8192 || _checkedPrefixes.containsKey(key)) return;
  while (_checkedPrefixes.length >= 768 || _prefixUnits + key.length > 2048 * 1024) {
    final oldest = _checkedPrefixes.keys.first;
    _checkedPrefixes.remove(oldest);
    _prefixUnits -= oldest.length;
  }
  _checkedPrefixes[key] = value;
  _prefixUnits += key.length;
}
// A separate, bounded negative cache. Keep the ordinary prefix ordered: AB and BA
// can both win but leave different resources, or disagree on a single target.
// Only a completed repairMulti search can disprove BOTH orders.
final _pairMissFirst = <String,int>{};

String? _pairMissScope(BattleData b, Map plan, List<List<int>> waves, List fixed,
    int w, List<Map<String,dynamic>> history) {
  final np = waves[w], input = plan['_actualInput'];
  if (np.length != 2 || np.first == np.last || np.any((i) => i < 0 || i > 2) ||
      input is! String || plan['repairMulti'] != true || plan['manualDetails'] == true ||
      plan['proposalOnly'] == true || plan['force'] == true || plan['bound'] != null ||
      plan['traits'] == true || plan['_hits'] != null || b.nonnullEnemies.length < 2 ||
      b.unsupportedBattleFunction != null || b.unobservedDecision || b.allyDeparted) return null;
  final step = fixed[w] as Map;
  final pattern = step['pattern'];
  // Only the NP identities in two pinned slots may be interchanged. No wildcard
  // aliases for missing patterns, historic card lists, or reordered ordinary cards.
  if (step['cards'] != null || pattern is! List || pattern.length != 3 ||
      !pattern.every((x) => x is int && x <= 0) || !pattern.contains(0)) return null;
  final pinned = pattern.where((x) => x != 0).toList();
  if (pinned.length != 2 || pinned.first != -1-np.first || pinned.last != -1-np.last) return null;
  try {
    // An internal planSearch proof has its own budget and scheduling semantics.
    final source = jsonDecode(input);
    if (source is! Map || source['mode'] != 'planCheck') return null;
    final deck = PlanDeck(b,plan);
    if (deck.forced != null) return null;
    final flags = Map.of(plan)..remove('_actualInput')..remove('waves')..remove('fixedTurns');
    final normalized = Map.of(step)..remove('pattern');
    final key = jsonEncode([
      'fixed-pair-miss-v1',input,flags,waves.length,w,
      waves.take(w).toList(),fixed.take(w).toList(),history,
      normalized,pattern.indexOf(0),[...np]..sort(),
      // continuation intentionally zeros stars and NP. Restore both explicitly.
      b.criticalStars,[for(final a in b.onFieldAllyServants) a?.np],deck.continuation(),
    ]);
    return key.length <= 131072 ? key : null;
  } catch (_) {
    // Unserializable state: perform the normal, independent verification.
    return null;
  }
}

// 搜索记录的一面 → 固定打法的一面（照 JS verifiedBond.fixedPlan 的格式：选敌、开技能时的选敌、宝具位置、技能）
Map<String,dynamic> _fixedTurnOf(Map t){
  final attack=t['attack'] as Map;
  final cards=(attack['cards'] as List).cast<Map>();
  return {
    'target':attack['target'],
    if(t['lockedColors']!=null)'lockedColors':t['lockedColors'],
    'skillTarget':t['skillTarget']??attack['target'],
    'pattern':[for(final c in cards)c['np']==true?-1-(c['svt'] as int):0,for(int i=cards.length;i<3;i++)0],
    'skills':[for(final m in (t['skills'] as List))Map<String,dynamic>.from(m as Map)],
  };
}
// 前 upTo+1 面的打法（不含代表出牌）。完整证明只看这些，所以同一前缀判不过，后面怎么打都判不过。
String _routeKey(List turns,int upTo){
  List keyOf(Map t){final f=_fixedTurnOf(t);return [f['skills'],f['target'],f['skillTarget'],f['pattern'],if(f['lockedColors']!=null) f['lockedColors']];}
  return jsonEncode([for(int i=0;i<=upTo&&i<turns.length;i++)keyOf(turns[i] as Map)]);
}
Future<Map<String, dynamic>> planCheck(BattleData battle, Map plan) async {
  final sw = Stopwatch()..start();
  final waves = [
    for (final w in plan['waves'] as List) [...(((w as Map)['np'] as List?) ?? const []).cast<int>()],
  ];
  final last = waves.length - 1;
  // 账面给的提示：每个人、御主礼装的爆发技能大概开在哪一面。只决定先试什么，不决定结果
  final spend = <int?>[for (final x in (plan['spend'] as List? ?? const [])) x as int?];
  while (spend.length < 3) spend.add(null);
  final mcSpend = plan['mcSpend'] as int?;
  final hints = plan['hints'] == true;

  final force = plan['force'] == true;
  final invest = (plan['invest'] as List?) ?? const [];
  final maxSims = (plan['maxSims'] as int?) ?? 1500;
  final critAll=(plan['critAll'] as num?)??42;
  final proposal = plan['proposalOnly']==true && plan['fixedTurns']==null;
  final boundAt = plan['bound'] as int?;
  final rows = <Map<String, dynamic>>[];
  final turns = <Map<String, dynamic>>[];
  int sims = 0, nodes = 0;
  // 查问题用：每一面评估了几次、其中几次量了指令卡、各用了多少次试算
  final prof = <String, int>{};
  void tally(String k, [int n = 1]) => prof[k] = (prof[k] ?? 0) + n;
  bool spent = false; // 试算次数用完了
  // 走得最远的一次失败。kind：np 能量、damage 伤害或补刀、unsupported 不支持的打法、state 其他；gap：能量差多少（%）；actor：是谁
  int reach = -1, stateFails = 0, npFails = 0, readUntil = -1;
  String? fail, kind, shortNote;
  num? gap, shortGap;
  int? actor, shortActor;
  List<Map<String, dynamic>> failRows = const [];

  BattleServantData? ally(int i) => i >= 0 && i < battle.onFieldAllyServants.length ? battle.onFieldAllyServants[i] : null;
  BattleSkillInfoData? info(_Skill s) {
    if (s.svt == null) return s.index < battle.masterSkillInfo.length ? battle.masterSkillInfo[s.index] : null;
    final a = ally(s.svt!);
    return a == null || s.index >= a.skillInfoList.length ? null : a.skillInfoList[s.index];
  }
  bool usable(_Skill s) {
    final i = info(s);
    if (i == null || i.skill == null || i.chargeTurn > 0) return false;
    if (s.svt == null) {
      if (!battle.canUseMysticCodeSkillIgnoreCoolDown(s.index)) return false;
    } else {
      if (ally(s.svt!)?.canAttack() != true || !battle.canUseSvtSkillIgnoreCoolDown(s.svt!, s.index)) return false;
    }
    return !anySkillFunctions(i.skill!, i.skillLv).any((f) => f.funcType == FuncType.replaceMember);
  }
  List<_Skill> every() => [
    for (int k = 0; k < 3; k++)
      for (int j = 0; j < 3; j++) _Skill(k, j),
    for (int j = 0; j < battle.masterSkillInfo.length; j++) _Skill(null, j),
  ];
  List<_Skill> skills() => every().where(usable).toList();
  List<NiceFunction> effects(_Skill s) => anySkillFunctions(info(s)!.skill!, info(s)!.skillLv);
  final traitCache = <String, _Traits>{};
  _Traits traits(_Skill s) {
    final i = info(s)!;
    return traitCache['${i.skill!.id}/${i.skillLv}'] ??= _traitsOf(anySkillFunctions(i.skill!, i.skillLv));
  }
  bool needsTarget(_Skill s) => needsAllyTarget(info(s)!.skill!, info(s)!.skillLv);

  // 双宝具不能默认把御主的单体魔放给第二人。看施放前的实际宝具颜色，
  // 变身或换色后不沿用开局资料。只改试算顺序，宝威、普通卡等仍可能有用。
  int boostTarget(_Skill s, List<int> nps) {
    if (s.svt != null || nps.length < 2 || !needsTarget(s)) return nps.last;
    final colors = <int>{};
    for (final f in effects(s)) {
      if (f.funcTargetType != FuncTargetType.ptOne) continue;
      for (final buff in f.buffs) {
        if (buff.type.name != 'upCommandall' && buff.type.name != 'upCommandatk') continue;
        colors.addAll(buff.ckSelfIndv);
      }
    }
    if (colors.isNotEmpty) {
      for (final i in nps.reversed) {
        final np = ally(i)?.getNPCard();
        if (np != null && colors.contains(CardType.getBaseTrait(np.cardType)?.value)) return i;
      }
    }
    return nps.last;
  }
  // 缓存仅存在于同一 planSearch 的固定战斗输入内。键为完整、按顺序的实际动作，
  // 不用 NP、HP 等不完整摘要。上界构造会直接改状态，因此完全绕开此缓存。
  final memoHits=plan['_hits'] as Map<String,(_Hit,int)>?;
  final opening=plan['_opening'] as _OpeningTrials?;
  // 已完整证明判不过的前几面（键 → 证明给的原因），见 planSearch 的 attempt。
  // rejectedAt：最近一次因此不推进的是第几面；判一面时据此区分“这一面这样开已证明不过，接着多开技能”和别的失败。
  final rejectedRoutes=plan['_rejected'] as Map<String,String>?;
  int? rejectedAt;
  final memoGain=plan['_gains'] as Map<String,int>?;
  final counts=plan['_counts'] as Map<String,int>?;
  String path='';
  void reused(int n){
    if(counts!=null)counts['shared']=(counts['shared']??0)+n;
  }
  // 变身会改变同一槽位的技能。记录施放当时的技能与目标，不能在整面打完后反查。
  final formTeam = battle.nonnullPlayers.any((a) {
    final td = a.getCurrentNP();
    return (td != null && (changesBattleForm(td.functions) || td.script?.tdChangeByBattlePoint?.isNotEmpty == true)) ||
      a.skillInfoList.any((i) => i.skill != null && hasFormSkill(i.skill!, i.skillLv));
  });
  int gaugeMask = 0;
  for (final a in battle.nonnullPlayers) {
    if (a.skillInfoList.any((i) => i.skill != null && hasZeroNpSkill(i.skill!, i.skillLv))) {
      gaugeMask |= 1 << a.fieldIndex;
    }
  }
  bool conditionalNp = gaugeMask != 0;
  Future<bool> fire(_Skill s, int target) async {
    if(memoHits!=null)path+=';s${s.svt}/${s.index}/$target/${battle.enemyTargetIndex}/${s.choice}/${s.tdChoice}';
    if (formTeam && s.svt != null) {
      s.skillId = info(s)?.skill?.id;
      if (s.skillId != null) {
        s.targeted = needsTarget(s);
        s.cut = traits(s).cut;
      }
    }
    battle.playerTargetIndex = target;
    if (s.choice != null || s.tdChoice != null) {
      return activateSelectedSkill(battle, s.svt, s.index, choice: s.choice, tdChoice: s.tdChoice);
    }
    if (s.svt == null) {
      await battle.activateMysticCodeSkill(s.index);
    } else {
      await battle.activateSvtSkill(s.svt!, s.index);
    }
    return true;
  }
  // 试一下再退回。Laplace 每个动作都会自己压快照，所以要弹回到保存前的深度。
  Future<T> trial<T>(Future<T> Function() f) async {
    final savedPath=path;
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    try {
      return await f();
    } finally {
      path=savedPath;
      while (battle.snapshots.length > depth) battle.popSnapshot();
    }
  }
  // 仅用于选敌、构造牌后直接出手的试算，不得开技能或改动其他战斗字段。
  // playerTurn 调用 recordError(save:true)，在出手前已保存一次完整快照。
  // 出手前的选敌单独还原，校验未通过或动作取消时也要执行。
  Future<T> turnTrial<T>(Future<T> Function() f) async {
    final depth = battle.snapshots.length;
    final target = battle.enemyTargetIndex;
    try {
      return await f();
    } finally {
      while (battle.snapshots.length > depth) battle.popSnapshot();
      battle.enemyTargetIndex = target;
    }
  }
  // 走一条路：走通就留下，走不通就退回到走之前（战斗状态、这一面开过的技能、后面各面的记录）。
  Future<bool> branch(List used, Future<bool> Function() f) async {
    final savedPath=path;
    final depth = battle.snapshots.length, nUsed = used.length, nRows = rows.length, nTurns = turns.length;
    battle.pushSnapshot();
    final ok = await f();
    if (!ok) {
      path=savedPath;
      while (battle.snapshots.length > depth) battle.popSnapshot();
      if (used.length > nUsed) used.removeRange(nUsed, used.length);
      if (rows.length > nRows) rows.removeRange(nRows, rows.length);
      if (turns.length > nTurns) turns.removeRange(nTurns, turns.length);
    }
    return ok;
  }
  bool over() {
    if (sims > maxSims) spent = true;
    return spent;
  }
  // 记下走得最远的一次失败：卡在第几面；同一面里，能量够了、卡在伤害或补刀的更远
  void note(int w, String k, String reason, {num? short, int? who}) {
    if (k == 'state') stateFails++;
    if (k == 'np') npFails++;
    final r = w * 2 + (k == 'damage' ? 1 : 0);
    if (r <= reach) return;
    reach = r;
    fail = reason;
    kind = k;
    gap = short;
    actor = who;
    failRows = [
      for (final x in rows) {...x, if (x['skills'] is List) 'skills': [...(x['skills'] as List)]},
    ];
  }
  List<CombatAction> npActions(List<int> nps) => [for (final f in nps) CombatAction(ally(f)!, ally(f)!.getNPCard()!)];
  bool canFire(List<int> nps) => nps.every((f) => ally(f)?.canSelectNP(battle) == true);

  int cardDamage(int start) {
    int sum = 0;
    for (final r in battle.recorder.records.skip(start).whereType<BattleAttackRecord>()) {
      if (!r.attacker.isPlayer || r.card == null || r.card!.isTD) continue;
      for (final t in r.targets) if (t.result.totalDamage > 0) sum += t.result.totalDamage;
    }
    return sum;
  }
  CombatAction play(_Card c, bool crit) => CombatAction(ally(c.svt)!, ally(c.svt)!.getCards()[c.index]..critical = crit);
  Future<_Hit> scoutCards(int w, List<int> nps, {bool forceCrit = false, int? cap}) async {
    final out = <String, dynamic>{};
    bool cleared() => battle.isBattleWin || battle.waveCount > w + 1;
    if(over() || nps.isEmpty && !PlanDeck(battle,plan).faces)return const _Hit(null,[],false,0,0,{});
    final left = await turnTrial(() async {
      if(nps.isNotEmpty)await battle.playerTurn(npActions(nps));
      return cleared() ? null : [for (final e in battle.nonnullEnemies) {'name': e.lBattleName, 'hp': e.hp, 'at': e.fieldIndex}];
    });
    sims++;
    if (left == null) return _Hit('np', const [], false, 0, 0, out);
    final aimed = battle.enemyTargetIndex;
    int hp = 0;
    for (final e in left) hp += (e['hp'] as int);
    out['left'] = left;
    final r = 3 - nps.length;
    if (r <= 0) return _Hit(null, const [], false, hp, 0, out);
    if (cap != null && hp > cap) return _Hit(null, const [], false, hp, 0, out);
    final crit = forceCrit || battle.criticalStars.floor() >= critAll;
    out['stars'] = double.parse(battle.criticalStars.toStringAsFixed(1));
    out['crit'] = crit;
    // 每位从者每种颜色的卡各试一张
    final all = <_Card>[];
    final played = <String,bool>{}; // 当前快照内，只复用完全相同的实体牌和顺序
    final kinds = <Map<String, dynamic>>[];
    for (int k = 0; k < 3; k++) {
      final s = ally(k);
      if (s == null || !s.canAttack()) continue;
      final types = [for (final c in s.getCards()) c.cardType];
      for (final type in types.toSet()) {
        if(over())return _Hit(null,[],false,hp,0,out);
        final idx = types.indexOf(type);
        final dmg = await turnTrial(() async {
          final start = battle.recorder.records.length;
          await battle.playerTurn([...npActions(nps), play(_Card(k, idx, type, 0), crit)]);
          played['$k/$idx'] = cleared();
          return cardDamage(start);
        });
        sims++;
        kinds.add({'svt': k, 'name': s.lBattleName, 'type': type, 'count': types.where((x) => x == type).length, 'damage': dmg});
        for (int i = 0; i < types.length; i++) {
          if (types[i] == type) all.add(_Card(k, i, type, dmg));
        }
      }
    }
    out['cardKinds'] = kinds;
    if (all.length < r) {
      out['noCards'] = true;
      return _Hit(null, const [], crit, hp, 0, out);
    }
    all.sort((a, b) => a.damage.compareTo(b.damage));
    int capNow = 0;
    for (final c in all.skip(all.length - r)) capNow += c.damage;
    Future<bool> tryCards(List<_Card> cs) async {
      final key=cs.map((c)=>'${c.svt}/${c.index}').join(',');
      if(played.containsKey(key)){
        sims++; // 逻辑次数保留，避免移动旧预算截断位置
        tally('重复出卡复用');
        return played[key]!;
      }
      final ok = await turnTrial(() async {
        await battle.playerTurn([...npActions(nps), for (final c in cs) play(c, crit)]);
        return cleared();
      });
      sims++;
      played[key]=ok;
      return ok;
    }

    // 一个宝具、两张卡，只放宝具后正好剩两只，最差的一手又可能是同一人的五张：“宝卡卡”一定过不了，不再试，
    // 直接按最差的两张试“卡宝卡”（用户 2026-12-11）。宝具本来打的那只还活着（伤害不够）就选它；
    // 死了（三只里剩两只小怪）就选小怪：第一张打死它，宝具自动换到下一只，最后一张再换目标。
    final twoLeft = r == 2 && nps.length == 1 && left.length == 2 && _oneServantHand(battle, PlanDeck(battle, plan));
    final aims = !twoLeft ? const <int>[]
        : left.any((e) => e['at'] == aimed) ? [aimed] : [for (final e in left) e['at'] as int];
    Future<bool> mid(List<_Card> cs, int t) async {
      final ok = await turnTrial(() async {
        battle.enemyTargetIndex = t;
        await battle.playerTurn([play(cs[0], crit), ...npActions(nps), play(cs[1], crit)]);
        return cleared();
      });
      sims++;
      return ok;
    }
    _Hit midHit(String level, List<_Card> cs, int t) {
      final ids = [5 * cs[0].svt + cs[0].index, 5 * cs[1].svt + cs[1].index];
      return _Hit(level, cs, crit, hp, capNow, {...out, 'chain': <int>[ids[0], -nps.single - 1, ids[1]], 'target': t,
        'criticalIds': crit ? ids : <int>[]});
    }
    // 最弱五张只是快速试探。两张单卡的伤害排序不能代表整条出卡，
    // 尤其宝具与同一从者的两张卡能触发 EX。只补这五张中仍不同的出法。
    Iterable<List<_Card>> remainingPairs(List<_Card> hand) sync* {
      final group=<int,int>{};
      for(final g in PlanDeck(battle,plan).groups) {
        for(final i in g)group[i]=g.first;
      }
      int cls(_Card c) => group[5*c.svt+c.index]??(5*c.svt+c.index);
      final seen=<int>{};
      int key(_Card a,_Card b)=>cls(a)*16+cls(b);
      final weak=all.take(2).toList(),best=hand.sublist(hand.length-2);
      seen.add(key(weak.first,weak.last));
      seen.add(key(best.first,best.last));
      seen.add(key(best.last,best.first));
      final pairs=<List<_Card>>[];
      for(final a in hand.reversed)for(final b in hand.reversed){
        if(!identical(a,b)&&seen.add(key(a,b)))pairs.add([a,b]);
      }
      bool extra(List<_Card> cs)=>cs.every((c)=>c.svt==nps.single);
      yield* pairs.where(extra);
      yield* pairs.where((cs)=>!extra(cs));
    }
    if (twoLeft && !forceCrit) {
      final weak = all.take(2).toList();
      for (final t in aims) {
        if (await mid(weak, t) && await mid(weak.reversed.toList(), t)) return midHit('any', weak, t);
      }
      final hand = all.take(5).toList(), best = hand.skip(hand.length - 2).toList();
      for (final t in aims) {
        for (final cs in [best, best.reversed.toList()]) if (await mid(cs, t)) return midHit('pick', cs, t);
      }
      if(hand.length==5)for(final cs in remainingPairs(hand)){
        for(final t in aims) {
          if(over())return _Hit(null,const [],crit,hp,capNow,out);
          if(await mid(cs,t))return midHit('pick',cs,t);
        }
      }
      out['weakest'] = [for (final c in weak) c.toJson()];
      out['pick'] = [for (final c in best) c.toJson()];
      return _Hit(null, const [], crit, hp, capNow, out);
    }
    // any：最弱的几张，两种顺序都要清掉
    final weakest = all.take(r).toList();
    bool any = true;
    if (r > 1) any = await tryCards(weakest);
    if (any) any = await tryCards(weakest.reversed.toList());
    // 同一人两张连打：前一张打死目标后，同一人的下一张不换目标（Laplace shouldRemoveDeadActors）。
    // 还剩两只以上时，每人自己最弱的两张、两种顺序也要清掉，否则不报“任意卡”。最多多试 6 次。
    // 量上界（forceCrit）时不做：上界要往宽里算，这一步只给主搜索筛候选用。
    if (any && r == 2 && left.length >= 2 && !forceCrit) {
      for (int k = 0; k < 3 && any; k++) {
        final own = all.where((c) => c.svt == k).take(2).toList(); // all 已按伤害从小到大排
        if (own.length < 2) continue;
        any = await tryCards(own) && await tryCards(own.reversed.toList());
      }
    }
    if (any) return _Hit('any', weakest.reversed.toList(), crit, hp, capNow, out);
    // pick：最弱的五张里挑最强的几张（强的放后面，位置加成高）
    final hand = all.take(5).toList();
    final best = hand.skip(hand.length - r).toList();
    if (await tryCards(best)) return _Hit('pick', best, crit, hp, capNow, out);
    if (r > 1 && await tryCards(best.reversed.toList())) {
      return _Hit('pick', best.reversed.toList(), crit, hp, capNow, out);
    }
    if (r == 2 && !forceCrit && hand.length == 5) {
      for(final cs in remainingPairs(hand)){
        if(over())return _Hit(null,const [],crit,hp,capNow,out);
        if(await tryCards(cs))return _Hit('pick',cs,crit,hp,capNow,out);
      }
    }
    // 不过：再看最强的几张行不行，区分“指令卡根本补不上”和“看手牌”
    out['bestHand'] = await tryCards(all.skip(all.length - r).toList());
    out['weakest'] = [for (final c in weakest) c.toJson()];
    out['pick'] = [for (final c in best) c.toJson()];
    // 量上界（forceCrit）要往宽里算：正好剩两只时，最强的两张按“卡宝卡”能过也算够
    if (twoLeft && forceCrit) {
      final strong = all.skip(all.length - 2).toList();
      for (final t in aims) {
        for (final cs in [strong, strong.reversed.toList()]) if (await mid(cs, t)) return midHit('pick', cs, t);
      }
    }
    return _Hit(null, const [], crit, hp, capNow, out);
  }

  Future<_Hit> assessRaw(int w,List<int> nps,{bool forceCrit=false,int? cap,void Function()? onCompletePairMiss}) =>
    forceCrit || (proposal && battle.restrictedDeck?.length != 5)
        ? scoutCards(w,nps,forceCrit:forceCrit,cap:cap)
        : _checkCards(battle,w,nps,plan,turnTrial,()=>sims++,over,gaugeMask:gaugeMask,onCompletePairMiss:onCompletePairMiss);

  Future<_Hit> assess(int w, List<int> nps, {bool forceCrit = false, int? cap,void Function()? onCompletePairMiss}) async {
    final key='$path;w$w/${battle.enemyTargetIndex}/$nps/$forceCrit/$cap';
    final old=memoHits?[key];
    if(old!=null){
      sims+=old.$2;reused(old.$2);
      return old.$1;
    }
    final s0 = sims;
    // key 中的 path 包含每次施技者、技能、双方目标、技能选项和宝具切换。
    // 之后只调用依赖当前战场的 scoutCards。若剩余额度不足以照旧完成本次试伤，
    // 仍逐步实算，以便完全复现原来的试算截断位置。
    final reusable = opening != null && w == 0 && !forceCrit && !spent &&
        memoHits != null && proposal && nps.isNotEmpty && battle.restrictedDeck?.length != 5 &&
        key.length <= 1024;
    final prior = reusable ? opening[key] : null;
    final _Hit h;
    if (prior != null && s0 + prior.$2 <= maxSims) {
      sims += prior.$2;
      h = prior.$1;
    } else {
      h = await assessRaw(w, nps, forceCrit: forceCrit, cap: cap,onCompletePairMiss:onCompletePairMiss);
      if (reusable && !spent && sims <= maxSims && sims > s0 && opening.length < _perOpening) {
        opening[key] = (h, sims-s0);
      }
    }
    // 试算次数用完时的结果可能没算完，不存（别的尝试额度还够，会拿到这个半截的“清不掉”）
    if(memoHits!=null&&!spent&&memoHits.length<512)memoHits[key]=(h,sims-s0);
    tally('w${w + 1} 评估');
    if (h.info.containsKey('cardKinds')) tally('w${w + 1} 评估里量了指令卡的');
    tally('w${w + 1} 评估用的试算', sims - s0);
    return h;
  }

  // 用已核对的代表出牌推进，写回所有允许出法共同保证的资源。
  Future<bool> commit(int w, List<int> nps, _Hit hit, List used, Map<String, dynamic> row, int target) async {
    // script 接受多余的友方目标，手牌证明要求无目标技能省略 target。
    // 保留原脚本，另给验证器输出其规范格式。变身后若槽位含义变化，验证器仍会逐步检查。
    final proofSkills=<Map<String,dynamic>>[];
    for(final m in used.cast<Map>()){
      final s=_Skill(m['svt'] as int?,(m['skill']??m['mc']) as int);
      final skill=info(s)?.skill;
      final needs=m['_targeted'] ?? (skill==null || (s.svt!=null && branchesOnSelfTarget(skill)) || needsTarget(s));
      proofSkills.add({
        for(final k in const ['svt','skill','mc','choice','tdChoice']) if(m[k]!=null) k:m[k],
        if(needs&&m['target']!=null)'target':m['target'],
      });
    }
    final skillTarget=target;target=hit.info['target']??target;
    battle.enemyTargetIndex=target;
    final chain=(hit.info['chain'] as List<int>?) ?? [
      for(final f in nps) -1-f,
      for(final c in hit.cards) 5*c.svt+c.index,
    ];
    final criticalIds=(hit.info['criticalIds'] as List<int>?) ??
        (hit.crit ? chain.where((i)=>i>=0).toList() : <int>[]);
    final actions = _actions(battle,chain,criticalIds);
    // 御主技能可能同时提供卡色和宝威。带回出手时的颜色，供已通过的编成判断实际受益者。
    final npInfo = formTeam || used.any((s) => s['mc'] != null) ? {for (final f in nps) f: {
      if (formTeam) 'td':ally(f)?.getCurrentNP()?.id, 'color':ally(f)?.getNPCard()?.cardType,
    }} : null;
    await _strictTurn(battle,actions,gaugeMask:gaugeMask,lockedIncome:hit.info['lockedIncome']==true);
    sims++;
    tally('w${w + 1} 真打');
    if (!_safeClear(battle,w)) return false;
    final floor=hit.info['floor'] as List<int>?;
    if(floor!=null){
      for(final a in battle.nonnullPlayers)a.np=floor[a.fieldIndex];
      battle.criticalStars=floor[3]/1000;
    }
    if(memoHits!=null){
      final cards=hit.cards.map((c)=>'${c.svt}/${c.index}').join(',');
      path+=';w$w/$target/$chain/$cards/${hit.info['floor']}';
    }
    final rec = <String, dynamic>{
      'skillTarget':skillTarget,'proofSkills':proofSkills,
      if (hit.info['lockedColors'] != null) 'lockedColors':hit.info['lockedColors'],
      if(proposal)'cuts':[for(int j=0;j<used.length;j++)
        if(used[j]['_cut'] ?? traits(_Skill(used[j]['svt'] as int?,(used[j]['skill']??used[j]['mc']) as int)).cut) j],
      'skills': [
        for (final s in used) {for (final k in const ['svt', 'skill', 'mc', 'target', 'choice', 'tdChoice', 'skillId']) if (s[k] != null) k: s[k]},
      ],
      'attack': {
        'target': target,
        'cards': [
          for(final id in chain) if(id<0){'svt':-id-1,'np':true,...?npInfo?[-id-1]} else
            {'svt':id~/5,'card':id%5,if(criticalIds.contains(id))'critical':true},
        ],
      },
    };
    // 这几面的打法已经完整证明过判不过（planSearch 的 attempt 记下的），换别的开法
    final why = proposal && rejectedRoutes != null && rejectedRoutes.isNotEmpty
        ? rejectedRoutes[_routeKey([...turns, rec], turns.length)]
        : null;
    if (why != null) {
      tally('w${w + 1} 已证明判不过');
      rejectedAt = w;
      note(w, 'damage', '第 ${w + 1} 面这样开，完整证明判不过：$why');
      return false;
    }
    turns.add(rec);
    for (final k in const ['left', 'stars', 'crit', 'cardKinds', 'bestHand', 'weakest', 'pick', 'noCards', 'lockedColors', 'lockedIncome', 'choices', 'pickRule']) row.remove(k);
    row.addAll(hit.info);
    row['cards'] = [for (final c in hit.cards) c.toJson()];
    row['level'] = hit.level;
    return true;
  }

  // 单体技能给每一位（上限用）：减冷却给三个人，其他给出手者。第二位起把冷却清掉再开一次。
  Future<void> pressAll(_Skill s, List<int> firers) async {
    if (!needsTarget(s)) {
      await fire(s, firers.first);
      return;
    }
    final ts = traits(s).cut ? [for (int k = 0; k < 3; k++) if (ally(k) != null) k] : firers;
    for (int i = 0; i < ts.length; i++) {
      if (i > 0) info(s)?.chargeTurn = 0;
      await fire(s, ts[i]);
    }
  }

  late Future<bool> Function(int w) solve;
  late Future<bool> Function(int w, List used, Map<String, dynamic> row, int target) strike;

  // 最后一面：剩下的全开。
  Future<bool> lastWave(int w, List used, Map<String, dynamic> row, int target) async {
    final nps = waves[w];
    List<_Skill> rest() => skills().where((s) => !traits(s).risky && !traits(s).idle).toList()
      ..sort((a, b) => (traits(b).cut ? 1 : 0) - (traits(a).cut ? 1 : 0));
    final single = rest().where(needsTarget).toList();
    // 单体技能给谁：一位出手者就给他；两位出手者时每种给法都试（单体技能多于 3 个就只试“全给后一位”“全给前一位”）
    final ways = <List<int>>[];
    if (nps.length == 1 || single.isEmpty) {
      ways.add([for (int i = 0; i < single.length; i++) nps.first]);
    } else if (single.length <= 3) {
      for (int mask = 0; mask < (1 << single.length); mask++) {
        ways.add([for (int i = 0; i < single.length; i++) (mask >> i) & 1 == 0 ? nps.last : nps.first]);
      }
    } else {
      ways.add([for (int i = 0; i < single.length; i++) nps.last]);
      ways.add([for (int i = 0; i < single.length; i++) nps.first]);
    }
    if (ways.length > 1 && single.any((s) => s.svt == null)) {
      final order = [for (final s in single) boostTarget(s, nps)];
      final index = ways.indexWhere((v) => v.asMap().entries.every((e) => order[e.key] == e.value));
      if (index > 0) {
        ways.insert(0, ways.removeAt(index));
      } else if (index < 0) {
        ways.insert(0, order);
      }
    }
    for (final way in ways) {
      if (over()) break;
      final ok = await branch(used, () async {
        int targetOf(_Skill s) {
          final i = single.indexWhere((x) => x.same(s));
          return i < 0 ? nps.first : way[i];
        }

        // 先开减冷却，再把因此能再开的技能也开掉
        for (int pass = 0; pass < 2; pass++) {
          for (final s in rest()) {
            if (!usable(s)) continue;
            final t = targetOf(s);
            await fire(s, t);
            used.add(s.move(t));
          }
        }
        if (!canFire(nps)) {
          note(w, 'state', '第 ${w + 1} 面 ${ally(nps.first)?.lBattleName} 放不了宝具');
          return false;
        }
        row['np'] = [
          for (final f in nps) {'svt': f, 'name': ally(f)?.lBattleName, 'gauge': (ally(f)?.np ?? 0) / 100},
        ];
        final hit = await assess(w, nps);
        if (hit.level == null) {
          row.addAll(hit.info);
          note(
            w,
            'damage',
            nps.length >= 3 ? '第 ${w + 1} 面三发宝具打完还有敌人' : '第 ${w + 1} 面把剩下的技能全开了，宝具之后还有敌人，最差的一手牌补不完',
            who: nps.first,
          );
          return false;
        }
        if (!await commit(w, nps, hit, used, row, target)) return false;
        return solve(w + 1);
      });
      if (ok) return true;
    }
    return false;
  }

  // 能量够了以后：提前开的、持续的加成、出手；不够就找“刚好够”的组合。
  Future<bool> afterEnergy(int w, List used, Map<String, dynamic> row, int target) async {
    final nps = waves[w];
    nodes++;
    // 指定在这一面提前开的技能（planSearch 逐个试的“投资”：减冷却、给后面的人充能）
    readUntil=max(readUntil,w); // 整棵搜索树读过的最远安排，不能用最后失败面代替
    for (final m in ((invest.length > w ? invest[w] : const []) as List).cast<Map>()) {
      final s = _Skill(m['svt'] as int?, (m['skill'] ?? m['mc']) as int);
      if (!usable(s)) continue;
      await fire(s, m['target'] as int);
      used.add({...s.move(m['target'] as int), 'for': 'invest'});
    }
    if (w == last) return lastWave(w, used, row, target);
    // 变身会沿用同槽的冷却。先试不把旧技能当成“反正可持续”而提前耗掉。
    // 如果当面确实需要，strike 仍能按伤害缺口补开，并保留原先的整套开法。
    if (formTeam && nps.any((f) => ally(f)?.getCurrentNP()?.functions.any(
        (fx) => fx.funcType == FuncType.transformServant && !fx.isEnemyOnlyFunc) == true)) {
      if (await branch(used, () => strike(w, used, row, target))) return true;
      if (over()) return false;
    }
    // 能一直持续到最后一面的全队或自身加成：第一时间开。带触发类、延迟类效果的，开和不开各试一次（先试开）
    final sure = <_Skill>[], maybe = <_Skill>[];
    for (final s in skills()) {
      final t = traits(s);
      if (t.risky || !t.buffy || t.charge || t.stars || t.cut || needsTarget(s)) continue;
      if (!_lasting(effects(s), info(s)!.skillLv, last - w + 1)) continue;
      (t.sticky ? maybe : sure).add(s);
    }
    for (final s in sure) {
      await fire(s, nps.first);
      used.add(s.move(nps.first));
    }
    if (maybe.isEmpty) return strike(w, used, row, target);
    final before = stateFails;
    final pressed = await branch(used, () async {
      for (final s in maybe) {
        await fire(s, nps.first);
        used.add(s.move(nps.first));
      }
      return strike(w, used, row, target);
    });
    if (pressed) return true;
    // 不开只在一种情况下可能更好：开了以后有人放不了宝具（延迟发动的效果害了他）。伤害、能量不够的话，不开只会更差
    if (stateFails == before || over()) return false;
    return strike(w, used, row, target);
  }

  // 出手：什么都不多开能清就清；清不掉找“刚好够”的组合。
  strike = (int w, List used, Map<String, dynamic> row, int target) async {
    final nps = waves[w];
    if (!canFire(nps)) {
      note(w, 'state', '第 ${w + 1} 面 ${ally(nps.first)?.lBattleName} 放不了宝具');
      return false;
    }
    row['np'] = [
      for (final f in nps) {'svt': f, 'name': ally(f)?.lBattleName, 'gauge': (ally(f)?.np ?? 0) / 100},
    ];
    // plan.hints 为 true 时，先照账面的提示试：提示开在这一面的加成（不含充能、给星、减冷却）都开了打。打不通再按“刚好够”找。
    // 默认不用：它让每一面多一倍的分支，而“持续的第一时间开、其余刚好够”已经覆盖了提示想做的事
    final hinted = skills().where((s) {
      final t = traits(s);
      if (t.risky || !t.buffy || t.charge || t.stars || t.cut) return false;
      return (s.svt == null ? mcSpend : spend[s.svt!]) == w;
    }).toList();
    if (hints && hinted.isNotEmpty && !over()) {
      final ok = await branch(used, () async {
        for (final s in hinted) {
          final recipient = boostTarget(s, nps);
          await fire(s, recipient);
          used.add({...s.move(recipient), 'for': 'hint'});
        }
        if (!canFire(nps)) return false;
        final hit = await assess(w, nps);
        if (hit.level == null) return false;
        if (!await commit(w, nps, hit, used, row, target)) return false;
        return solve(w + 1);
      });
      if (ok) return true;
    }
    // 什么都不多开
    final base = await assess(w, nps);
    if (base.level != null) {
      rejectedAt = null;
      final ok = await branch(used, () async {
        if (!await commit(w, nps, base, used, row, target)) return false;
        return solve(w + 1);
      });
      if (ok) return true;
      // 只有“这一面什么都不多开”已完整证明判不过时，才接着试多开技能；其他失败照旧到此为止
      if (rejectedAt != w) return false;
    }
    final String short = nps.length >= 3 ? '第 ${w + 1} 面三发宝具打完还有敌人' : '第 ${w + 1} 面宝具之后还有敌人，最差的一手牌补不完';
    // 这一面还能多开的技能（纯充能、纯减冷却对这一面的伤害没有影响，不在这里）。单体技能给这一面的出手者，两位就各算一种。
    final items = <_Item>[];
    for (final s in skills()) {
      final t = traits(s);
      if (t.risky || !t.helps) continue;
      if (needsTarget(s)) {
        final first = boostTarget(s, nps);
        items.add(_Item(s, first));
        for (final f in nps.reversed) {
          if (f != first) items.add(_Item(s, f));
        }
      } else {
        items.add(_Item(s, nps.first));
      }
    }
    if (items.isEmpty) {
      row.addAll(base.info);
      note(w, 'damage', short, who: nps.first);
      return false;
    }
    // 这一面的上限：能开的全开（单体技能给每一位出手者）。还清不掉，这条路否决。
    final top = await trial(() async {
      final seen = <_Skill>[];
      for (final it in items) {
        if (seen.any((x) => x.same(it.skill))) continue;
        seen.add(it.skill);
        await pressAll(it.skill, nps);
      }
      if (!canFire(nps)) return const _Hit(null, [], false, 0, 0, {});
      return assess(w, nps);
    });
    if (top.level == null && (proposal || items.isEmpty)) {
      row.addAll(top.info);
      note(w, 'damage', '第 ${w + 1} 面把这时能开的技能全开了，宝具之后还有敌人，最差的一手牌补不完', who: nps.first);
      return false;
    }
    // 只放宝具后剩的血远超过指令卡打得出的量时，不用再量指令卡（指令卡的伤害以全开时为上限，留三倍余量）
    final cap = top.cardCap > 0 ? top.cardCap * 3 : null;
    Future<_Hit> eval(List<int> set) => trial(() async {
      for (final i in set) {
        if (!usable(items[i].skill)) return const _Hit(null, [], false, 0, 0, {});
        await fire(items[i].skill, items[i].target);
      }
      if (!canFire(nps)) return const _Hit(null, [], false, 0, 0, {});
      return assess(w, nps, cap: cap);
    });
    Future<bool> go(List<int> set, _Hit hit) => branch(used, () async {
      for (final i in set) {
        await fire(items[i].skill, items[i].target);
        used.add({...items[i].skill.move(items[i].target), 'for': 'need'});
      }
      if (!canFire(nps)) return false;
      if (!await commit(w, nps, hit, used, row, target)) return false;
      return solve(w + 1);
    });
    final n = items.length;
    final found = <Set<int>>[];
    final lefts = List<int>.filled(n, 1 << 52);
    bool clash(List<int> set) {
      for (int a = 0; a < set.length; a++) {
        for (int b = a + 1; b < set.length; b++) {
          if (items[set[a]].skill.same(items[set[b]].skill)) return true;
        }
      }
      return false;
    }

    bool covered(List<int> set) => found.any((f) => f.every(set.contains));
    // 试一组“刚好够”的。这一面这样开已完整证明判不过的，不算“够了”，它的超集还要试
    Future<bool> tryFound(List<int> set, _Hit hit) async {
      rejectedAt = null;
      found.add(set.toSet());
      if (await go(set, hit)) return true;
      if (rejectedAt == w) found.removeLast();
      return false;
    }
    // 一个一个试
    for (int i = 0; i < n; i++) {
      if (over()) return false;
      final hit = await eval([i]);
      lefts[i] = hit.level != null ? 0 : hit.left;
      if (hit.level == null) continue;
      if (await tryFound([i], hit)) return true;
    }
    // 按单开时的效果从大到小凑，够了再把多余的去掉
    final order = [for (int i = 0; i < n; i++) if (!found.any((f) => f.contains(i))) i]
      ..sort((a, b) => lefts[a].compareTo(lefts[b]));
    var greedy = <int>[];
    _Hit? greedyHit;
    for (final i in order) {
      if (over()) return false;
      if (clash([...greedy, i])) continue;
      greedy.add(i);
      if (greedy.length < 2) continue;
      final hit = await eval(greedy);
      if (hit.level != null) {
        greedyHit = hit;
        break;
      }
    }
    if (greedyHit != null) {
      for (final i in [...greedy]) {
        if (over()) return false;
        if (greedy.length <= 2) break;
        final less = greedy.where((x) => x != i).toList();
        final hit = await eval(less);
        if (hit.level != null) {
          greedy = less;
          greedyHit = hit;
        }
      }
      if (!covered(greedy)) {
        if (await tryFound(greedy, greedyHit!)) return true;
      }
    }
    // 再按从少到多补其他“刚好够”的组合
    int evals = 0;
    for (int size = 2; size <= n && size <= 4; size++) {
      for (final pick in _combos(order.length, size)) {
        if (over()) return false;
        if (evals >= 40) break;
        final set = [for (final p in pick) order[p]];
        if (clash(set) || covered(set)) continue;
        evals++;
        final hit = await eval(set);
        if (hit.level == null) continue;
        if (await tryFound(set, hit)) return true;
      }
    }
    if (found.isEmpty) {
      row.addAll(base.info);
      note(w, 'damage', short, who: nps.first);
    }
    return false;
  };

  // 能量：第 idx 位出手者。充够以后接着 next。
  Future<bool> energy(int w, int idx, List used, Map<String, dynamic> row, Future<bool> Function() next) async {
    final nps = waves[w];
    if (idx >= nps.length) return next();
    final f = nps[idx];
    if (ally(f)?.hasEnoughNp() == true) return energy(w, idx + 1, used, row, next);
    int before = ally(f)?.np ?? 0, need = 10000 - before;
    // 每个能充到他的技能试开一次，量出实际充多少
    Future<List<_Charge>> measure() async {
      final cands = <_Charge>[];
      for (final s in skills()) {
        final fs = effects(s);
        if (!_charges(fs) || traits(s).risky) continue;
        final key='$path;g$w/${battle.enemyTargetIndex}/${s.svt}/${s.index}/$f/$before';
        final old=memoGain?[key];
        final int gain=old??await trial<int>(() async {
          await fire(s,f);
          return (ally(f)?.np??0)-before;
        });
        if(old!=null)reused(1);
        if(memoGain!=null&&memoGain.length<2048)memoGain[key]=gain;
        sims++;
        tally('w${w + 1} 充能试开');
        if (gain <= 0) continue;
        int cost = 0;
        if (s.svt == null) {
          cost = 1;
        } else if (s.svt != f) {
          cost = _partyCharge(fs) ? 0 : 2;
          // 这个技能的主人后面自己还要放宝具：留给他自己更有用（全队充能也一样，他自己那一份最多）
          for (int x = w; x < waves.length; x++) {
            if (waves[x].contains(s.svt) && !(x == w && nps.indexOf(s.svt!) < nps.indexOf(f))) cost = 3;
          }
        }
        if (_stars(fs) && w < last) cost += 3;
        cands.add(_Charge(s, gain, cost));
      }
      return cands;
    }

    // “刚好够”的组合（去掉任何一个就不够），按多出来的最少、代价最小、个数最少排，最多 2 种
    List<int> enough(List<_Charge> cands) {
      final list = <List<int>>[];
      for (int mask = 1; mask < (1 << cands.length); mask++) {
        int sum = 0, cost = 0, count = 0, least = 1 << 30;
        for (int i = 0; i < cands.length; i++) {
          if (mask & (1 << i) == 0) continue;
          sum += cands[i].gain;
          cost += cands[i].cost;
          count++;
          least = min(least, cands[i].gain);
        }
        if (sum < need || sum - least >= need) continue;
        list.add([mask, sum - need, cost, count]);
      }
      list.sort((a, b) => a[1] != b[1] ? a[1] - b[1] : a[2] != b[2] ? a[2] - b[2] : a[3] - b[3]);
      final masks = [for (final x in list.take(plan['extended']==true?8:2)) x[0]];
      // 不扩大或缩小搜索宽度。若入选的两种方式都能补上缺口，先把
      // 能覆盖后面的长效增伤群充开掉，给下一面留出御主技能。
      if (w < last && masks.length > 1) {
        int master = 0, lasting = 0;
        for (int i = 0; i < cands.length; i++) {
          if (cands[i].skill.svt == null) master |= 1 << i;
        }
        if (masks.first & master != 0) {
          for (int i = 0; i < cands.length; i++) {
            final skill = cands[i].skill;
            if (skill.svt == null || !traits(skill).buffy || traits(skill).stars) continue;
            final fs = effects(skill);
            if (_partyCharge(fs) && _lasting(fs, info(skill)!.skillLv, last-w+1)) lasting |= 1 << i;
          }
          final pos = masks.indexWhere((x) => x & master == 0 && x & lasting != 0);
          if (pos > 0) masks.insert(0, masks.removeAt(pos));
        }
      }
      return masks;
    }

    var cands = await measure();
    var ways = enough(cands);
    if (ways.isEmpty) {
      // 还是不够：这时才开减冷却（目标技能已经用过了），看有没有充能技能能再开一次
      bool cut = false;
      for (final s in skills()) {
        if (!traits(s).cut || traits(s).risky) continue;
        // 单体纯减 CD 对当前三个技能全已就绪的目标没有帮助。
        // 保留御主技能给后续回合；复合技能及其他目标类型仍走正常结算。
        if (s.svt == null && ally(f)!.skillInfoList.every((i)=>i.chargeTurn<=0)) {
          final i=info(s)!;
          final fs=anySkillFunctions(i.skill!,i.skillLv);
          if (fs.isNotEmpty && fs.every((x)=>x.funcType==FuncType.shortenSkill && x.funcTargetType==FuncTargetType.ptOne)) continue;
        }
        await fire(s, f);
        used.add({...s.move(f), 'for': 'cd'});
        cut = true;
      }
      if (cut) {
        // 减冷却技能自身也可能充能。补搜用发动后的真实值，避免将这份 NP 重复计给每个技能。
        {
          before=ally(f)?.np??0;
          need=10000-before;
          if(ally(f)?.hasEnoughNp()==true)return energy(w,idx+1,used,row,next);
        }
        cands = await measure();
        ways = enough(cands);
      }
    }
    if (ways.isEmpty) {
      int sum = before;
      for (final c in cands) sum += c.gain;
      final text = '第 ${w + 1} 面 ${ally(f)?.lBattleName} 的宝具能量不够，只有 ${(sum / 100).toStringAsFixed(0)}%';
      if (!force) {
        note(w, 'np', text, short: 100 - sum / 100, who: f);
        return false;
      }
      for (final c in cands) {
        await fire(c.skill, f);
        used.add({...c.skill.move(f), 'for': 'np', 'gain': c.gain});
      }
      shortNote ??= text;
      shortGap ??= 100 - sum / 100;
      shortActor ??= f;
      (row['short'] ??= <Map<String, dynamic>>[]).add({'svt': f, 'gauge': (ally(f)?.np ?? 0) / 100});
      ally(f)!.np = 10000;
      return energy(w, idx + 1, used, row, next);
    }
    // 只管充能的技能：换不换它，后面每一面的伤害都一样
    bool onlyCharge(_Skill s) {
      final t = traits(s);
      return t.charge && !t.buffy && !t.stars && !t.cut && !t.other && !t.risky && !t.sticky;
    }

    final settled = <int>[]; // 试过、而且后面没有出现过“能量不够”的组合
    for (final mask in ways) {
      if (over()) break;
      // 和 settled 里的某一种只差在“只管充能”的技能上：那一种后面卡的都是伤害，换成这种伤害一样，不用试
      bool same = false;
      for (final t in settled) {
        bool pure = true;
        for (int i = 0; i < cands.length; i++) {
          if ((mask ^ t) & (1 << i) != 0 && !onlyCharge(cands[i].skill)) pure = false;
        }
        if (pure) same = true;
      }
      if (same && plan['extended']!=true && !conditionalNp) continue;
      final before = npFails;
      final ok = await branch(used, () async {
        for (int i = 0; i < cands.length; i++) {
          if (mask & (1 << i) == 0) continue;
          await fire(cands[i].skill, f);
          used.add({...cands[i].skill.move(f), 'for': 'np', 'gain': cands[i].gain});
        }
        if (ally(f)?.hasEnoughNp()!=true) return false;
        return energy(w, idx + 1, used, row, next);
      });
      if (ok) return true;
      if (npFails == before) settled.add(mask);
    }
    return false;
  }

  solve = (int w) async {
    if (w >= waves.length) return battle.isBattleWin;
    if (battle.isBattleWin || battle.waveCount != w + 1) {
      note(w, 'state', '到第 ${w + 1} 面时战斗状态不对');
      return false;
    }
    final nps = waves[w];
    // 前面各面的出手记录用不到了。Laplace 每压一次快照都要把全部记录复制一遍，不清的话越往后试算越慢
    battle.recorder.records.clear();
    final row = <String, dynamic>{'wave': w};
    final used = <Map<String, dynamic>>[];
    row['skills'] = used;
    rows.add(row);
    final strongest = battle.nonnullEnemies.reduce((a, b) => a.hp >= b.hp ? a : b);
    final target = strongest.fieldIndex;
    battle.enemyTargetIndex = target;
    row['enemies'] = [for (final e in battle.nonnullEnemies) {'name': e.lBattleName, 'hp': e.hp}];
    // 只出卡的面不在主搜索里试：每面要多试 3×2 种开法，失败路径上会成倍拖慢（用户 2026-12-11：慢一倍都不能接受）。
    if (nps.isEmpty) {
      note(w, 'unsupported', '第 ${w + 1} 面不放宝具：只出卡的打法简化验证还不支持');
      rows.removeLast();
      return false;
    }
    // “多开可能更差”的技能：开和不开都试。最后一面先试全开，前面的面先试不开。
    final risky = <_Skill>[];
    for (final s in skills()) {
      final t = traits(s);
      if (!t.risky) continue;
      if (t.zeroNp) conditionalNp = true;
      if (risky.length < 3 || t.zeroNp || formTeam && changesBattleForm(effects(s))) risky.add(s);
    }
    final full = (1 << risky.length) - 1;
    int first = w == last ? full : 0;
    if (formTeam) {
      // 手上的宝具明显不对口时先试切换，避免用单体宝具的补刀证明耗尽本轮额度。
      // 合适的形态先保留。只是排序，未切换、反向切换和以后再切换的分支仍在。
      final want = battle.nonnullEnemies.length > 1 ? TdEffectFlag.attackEnemyAll : TdEffectFlag.attackEnemyOne;
      for (int i = 0; i < risky.length; i++) {
        final s = risky[i];
        if (s.svt == null || !changesBattleForm(effects(s))) continue;
        if (nps.contains(s.svt) && ally(s.svt!)?.getCurrentNP()?.damageType != want) {
          first |= 1 << i;
        } else {
          first &= ~(1 << i);
        }
      }
    }
    // 可零槽施放时，先开许可保住出手机会。另有出手面时先保留自己的充能。
    // 高于支付线时，优先试普通自充，避免把已经存下的 NP 清空。
    final gates = <int, int>{};
    if (conditionalNp) {
      for (int i = 0; i < risky.length; i++) {
        final s = risky[i], owner = s.svt;
        if (owner == null || !traits(s).zeroNp) continue;
        final cost = zeroNpCost(effects(s), info(s)!.skillLv);
        if (cost == null) continue;
        gates[i] = cost;
        final fires = nps.contains(owner), low = (ally(owner)!.np - cost) < 100;
        final again = waves.skip(w + 1).any((row) => row.contains(owner));
        if (fires && low || !fires && !low && w == last) {
          first |= 1 << i;
        } else {
          first &= ~(1 << i);
        }
        for (int j = 0; j < risky.length; j++) {
          if (risky[j].svt != owner || info(risky[j])?.skillScript?.branchesOnTargetNp != true) continue;
          if (fires && (!low || !again)) first |= 1 << j;
        }
      }
    }
    final masks = <int>[
      first,
      for (int m = 0; m <= full; m++) if (m != first) m,
    ];
    // 只为能改变形态的技能分支。面与面之间没有预设切换时机，按当前技能和宝具重新列按钮。
    Future<bool> press(int mask, int from) async {
      for (int i = from; i < risky.length; i++) {
        final s = risky[i];
        if (mask & (1 << i) == 0 || !usable(s)) continue;
        final t = nps.last;
        if (formTeam && s.svt != null && changesBattleForm(effects(s))) {
          final k = info(s)!;
          final options = changeOptions(k.skill!, k.skillLv, ally(s.svt!)?.getBaseTD()).toSet();
          // 攻击、辅助都可成为模仿对象。枚举目标后由战斗状态给出唯一颜色。
          final targets = k.skillScript?.branchesOnTargetNp == true
              ? <int>{t, s.svt!, ...battle.nonnullPlayers.map((a) => a.fieldIndex)}
              : <int>{t};
          for (final pick in targets) for (final option in options) {
            if (over()) break;
            final selected = _Skill(s.svt,s.index,choice:option.choice,tdChoice:option.tdChoice);
            final ok = await branch(used, () async {
              if (!await fire(selected, pick)) return false;
              used.add({...selected.move(pick), 'for':'risky'});
              return press(mask, i+1);
            });
            if (ok) return true;
          }
          return false;
        }
        await fire(s, t);
        used.add({...s.move(t), 'for': 'risky'});
      }
      return energy(w, 0, used, row, () => afterEnergy(w, used, row, target));
    }
    Future<bool> openGate(int m, int i, {_Skill? prepare}) async {
      final gate = risky[i], owner = gate.svt!;
      return branch(used, () async {
        if (prepare != null) {
          final before = ally(owner)!.np;
          if (!await fire(prepare, owner) || ally(owner)!.np <= before) return false;
          used.add({...prepare.move(owner), 'for':'np'});
        }
        if (!usable(gate) || !await fire(gate, owner)) return false;
        used.add({...gate.move(owner), 'for':'risky'});
        return press(m ^ (1 << i), 0);
      });
    }
    for (final m in masks) {
      if (over()) break;
      // 相同技能集合仍可能产生不同的结果。先扣后充、先充后扣都保留。
      for (final i in gates.keys) {
        if (m & (1 << i) == 0 || m & ((1 << i) - 1) == 0) continue;
        if (await openGate(m, i)) return true;
        if (over()) break;
      }
      if (!over() && await branch(used, () => press(m, 0))) return true;
    }
    // 缺的是给队友充能或付足消耗时才补试普通充能在前。
    // 只在有条件技能的队伍里、常规开法全部失败后进入。保留本轮原有预算。
    if (gates.isNotEmpty && !over()) {
      final chargers = skills().where((s) => !traits(s).risky && traits(s).charge).toList();
      for (final entry in gates.entries) {
        final i = entry.key, owner = risky[i].svt!;
        if (ally(owner)!.np - entry.value >= 100) continue;
        for (final prepare in chargers) {
          if (over()) break;
          for (final m in masks) {
            if (over()) break;
            if (m & (1 << i) != 0 && await openGate(m, i, prepare: prepare)) return true;
          }
        }
      }
    }
    // 不在主搜索里补试“先开出手者的技能再减冷却”：每个后面的出手者都要整面重搜，失败路径上成倍拖慢。
    // 技能先后交给精细降配的御主礼装比较（用户 2026-12-11）。
    if (rows.isNotEmpty && identical(rows.last, row)) rows.removeLast();
    return false;
  };

  // 一面的上限（见文件开头）。true 够，false 不够（让这些人在这一面出手的安排都不用试），null 不判。
  // early：前面的面也开的技能；skip：这一面不开的技能。返回 null 是这种开法量不出来。
  Future<bool?> boundPrefix(int bw, List<_Skill> early) async {
    int capOf(BattleServantData a) => BattleServantData.getNPCap(a.playerSvtData?.tdLv ?? 1);

    for (int x = 0; x < bw; x++) {
      if (battle.isBattleWin || battle.waveCount != x + 1) return null;
      final nps = waves[x];
      if (nps.isEmpty) return null;
      // 提前开的技能：这一面也开，开完把冷却清掉
      for (final s in early) {
        if (!usable(s)) continue;
        await pressAll(s, waves[bw]);
        info(s)?.chargeTurn = 0;
      }
      for (final f in nps) {
        final a = ally(f);
        if (a == null) return null;
        a.np = capOf(a);
      }
      // 提前开的技能让前面的人放不了宝具：这种开法本身不成立
      if (!canFire(nps)) return false;
      battle.enemyTargetIndex = battle.nonnullEnemies.first.fieldIndex;
      // 敌人直接当作打死：血量改成 1，宝具之外随便补几张卡
      for (final e in battle.nonnullEnemies) e.hp = 1;
      final acts = npActions(nps);
      for (int k = 0; k < 3 && acts.length < 3; k++) {
        final a = ally(k);
        if (a == null || !a.canAttack()) continue;
        for (final c in a.getCards()) {
          if (acts.length >= 3) break;
          acts.add(CombatAction(a, c));
        }
      }
      await battle.playerTurn(acts);
      sims++;
      if (battle.isBattleWin || battle.waveCount != x + 2) return null;
    }
    if (battle.isBattleWin || battle.waveCount != bw + 1) return null;
    return true;
  }
  Future<bool?> boundTail(int bw,List<_Skill> skip) async {
    int capOf(BattleServantData a) => BattleServantData.getNPCap(a.playerSvtData?.tdLv ?? 1);
    List<_Skill> ready() => skills().where((s) => !traits(s).idle && !skip.any((x) => x.same(s))).toList()
      ..sort((a, b) => (traits(a).cut ? 1 : 0) - (traits(b).cut ? 1 : 0));
    final nps = waves[bw];
    battle.enemyTargetIndex = battle.nonnullEnemies.reduce((a, b) => a.hp >= b.hp ? a : b).fieldIndex;
    for (final f in nps) {
      final a = ally(f);
      if (a == null) return null;
      a.np = capOf(a);
    }
    for (final s in ready()) {
      if (usable(s)) await pressAll(s, nps);
    }
    // 这些技能当作第一回合就开过：已经转了 bw 个回合。然后减冷却减出来的再开一次，直到没有能开的
    for (final s in every()) {
      final i = info(s);
      if (i != null && i.chargeTurn > 0) i.chargeTurn = max(0, i.chargeTurn - bw);
    }
    for (int round = 0; ; round++) {
      final again = ready();
      if (again.isEmpty) break;
      if (round >= 6) return null;
      for (final s in again) {
        if (usable(s)) await pressAll(s, nps);
      }
    }
    for (final f in nps) {
      final a = ally(f)!;
      a.np = capOf(a);
    }
    // 提前开的技能让这一面的人放不了宝具（例：奥伯龙三技能，回合结束后睡着）：这种开法不成立
    if (!canFire(nps)) return false;
    final hit = await assess(bw, nps, forceCrit: true);
    return hit.level != null;
  }

  String? boundWhy; // 上限没判的原因
  Future<bool?> bound(int bw) async {
    if (waves[bw].isEmpty) return null;
    // 固定宝具版本的估计不能排除切换后清场的打法。
    if (formTeam || conditionalNp) {
      boundWhy = '形态、宝具或条件充能影响伤害，改由实战判定';
      return null;
    }
    final sticky = <_Skill>[], risky = <_Skill>[], always = <_Skill>[];
    for (final s in every()) {
      if (info(s)?.skill == null) continue;
      if (traits(s).risky) {
        risky.add(s);
      } else if (traits(s).sticky) {
        sticky.add(s);
      } else if (traits(s).early) {
        always.add(s);
      }
    }
    // 普通技能只在这一面开。另外两类逐种试（第一面没有“前面”），有一种够就是够，都不够才是不够：
    //   只有好处、早开可能更有用的（蓄力阶段提升等）：前面每一面也开，不分情况；
    //   开得早可能更有用、也可能坏事的（触发类、延迟类）：只在这一面开 / 前面每一面也开；
    //   多开可能更差的：不开 / 只在这一面开 / 只在前面开 / 前面和这一面都开。
    final sWays = bw == 0 ? 1 : 2, rWays = bw == 0 ? 2 : 4;
    int total = 1;
    for (int i = 0; i < sticky.length; i++) total *= sWays;
    for (int i = 0; i < risky.length; i++) total *= rWays;
    if (total > 48) {
      boundWhy = '开法太多（$total 种）';
      return null;
    }
    bool unknown = false;
    final groups=<String,List<({int code,List<_Skill> early,List<_Skill> skip})>>{};
    for (int code = 0; code < total; code++) {
      int c = code;
      final early = <_Skill>[...always], skip = <_Skill>[];
      for (final s in sticky) {
        if (c % sWays == 1) early.add(s);
        c ~/= sWays;
      }
      for (final s in risky) {
        final way = c % rWays;
        c ~/= rWays;
        // 第一面：0 不开，1 开。后面的面：0 不开，1 只在这一面开，2 只在前面开，3 都开
        if (way >= 2) early.add(s);
        if (way == 0 || way == 2) skip.add(s);
      }
      final key=early.map((s)=>'${s.svt}/${s.index}').join(',');
      (groups[key]??=[]).add((code:code,early:early,skip:skip));
    }
    // 仅共享完全相同的前面操作。按原顺序结算逻辑预算，不借用其他礼装的失败结论。
    final start=sims;
    final costs=List<int>.filled(total,0);
    int firstPass=total;
    for(final group in groups.values){
      if(group.first.code>=firstPass)break;
      await trial(() async {
        final before=sims;
        final prefix=await boundPrefix(bw,group.first.early);
        final cost=sims-before;
        for(final choice in group){
          if(choice.code>=firstPass)break;
          final prior=sims;
          final r=prefix==true?await trial(()=>boundTail(bw,choice.skip)):prefix;
          costs[choice.code]=cost+sims-prior;
          if(r==true)firstPass=choice.code;
          if(r==null)unknown=true;
        }
      });
    }
    sims=start+costs.take(firstPass+1).fold<int>(0,(a,b)=>a+b);
    if(firstPass<total)return true;
    if (unknown) boundWhy = '量不出来';
    return unknown ? null : false;
  }

  // 查问题用：每个技能归成了哪一类
  if (plan['traits'] == true) {
    return {
      'plan': {
        'traits': [
          for (final s in every())
            if (info(s)?.skill != null)
              {
                'who': s.svt == null ? 'mc' : s.svt,
                'skill': s.index + 1,
                'name': info(s)!.skill!.lName.l,
                for (final e in {
                  'buffy': traits(s).buffy,
                  'charge': traits(s).charge,
                  'stars': traits(s).stars,
                  'cut': traits(s).cut,
                  'other': traits(s).other,
                  'idle': traits(s).idle,
                }.entries)
                  if (e.value) e.key: true,
                if (traits(s).risky) 'risky': traits(s).riskyBy,
                if (traits(s).sticky) 'sticky': traits(s).stickyBy,
                if (traits(s).early) 'early': true,
                if (!traits(s).idle && _lasting(effects(s), info(s)!.skillLv, 3)) 'lasting': true,
              },
        ],
      },
    };
  }
  if (boundAt != null) {
    final ok = boundAt < 0 || boundAt > last ? null : await bound(boundAt);
    return {
      'plan': {
        'bound': {'wave': boundAt, 'ok': ok, if (boundWhy != null) 'why': boundWhy},
        'sims': sims,
        'ms': sw.elapsedMicroseconds / 1000,
      },
    };
  }

  // 固定打法只锁技能、选敌和宝具位置。无论记录是否带示例牌，都重新验证。
  // 与搜索共用 commit，保留实际跨面状态以及扣除普通卡回收的约定。
  bool fixedCards = false;
  int pairReverseHits=0, pairReverseStored=0;
  Future<bool> checkFixed(List fixed) async {
    if (fixed.length != waves.length || fixed.isEmpty || force) return false;
    // 记录里带了指令卡就是“完全照搬”，不管后面在哪一步判不过，结果里都标出来
    fixedCards = fixed.any((x) => (x as Map)['cards'] != null);
    final unused = _unusedCodeScope(battle, plan);
    // 截止点按固定操作计算，不随回溯移动。
    final firstUse = unused == null ? 0 : fixed.indexWhere((t) =>
        t['lockedColors'] != null || (t['skills'] as List).any((m) => m['svt'] == null || m['mc'] != null));
    Future<bool> advance(int w) async {
      if (w == fixed.length) return battle.isBattleWin;
      if (battle.isBattleWin || battle.waveCount != w+1) return false;
      final step = fixed[w] as Map;
      final target = step['target'] as int;
      battle.recorder.records.clear();
      battle.enemyTargetIndex=step['skillTarget']??target;
      final used=<Map<String,dynamic>>[];
      final row=<String,dynamic>{'wave':w,'skills':used};
      rows.add(row);
      if (!battle.nonnullEnemies.any((e)=>e.fieldIndex==target)) {
        note(w,'state','第 ${w+1} 面没有所选的敌 ${target+1} 号');
        return false;
      }
      for (final raw in step['skills'] as List) {
        final m=Map<String,dynamic>.from(raw as Map);
        final s=_Skill(m['svt'] as int?,(m['skill']??m['mc']) as int,
          choice:m['choice'] as int?,tdChoice:m['tdChoice'] as int?);
        final t=m['target'] as int;
        if (!usable(s) || ally(t)==null) {
          note(w,'state','第 ${w+1} 面 ${s.svt==null?'御主':'第 ${s.svt!+1} 位'} 技能 ${s.index+1} 不可用，剩余 CD ${info(s)?.chargeTurn}');
          return false;
        }
        final current = info(s)!;
        if (m['skillId'] != null && m['skillId'] != current.skill?.id ||
            (current.skillScript?.SelectAddInfo?.isNotEmpty == true && s.choice == null) ||
            (s.tdChoice == null && current.skillScript?.branchesOnTargetNp != true &&
             effects(s).any((f) => f.buffs.any((b) => b.type == BuffType.tdTypeChange))) ||
            !await fire(s,t)) {
          note(w,'state','第 ${w+1} 面技能 ${s.index+1} 的战斗形态或选项不匹配，请确认当前技能和宝具选择');
          return false;
        }
        used.add(s.move(t));
      }
      final nps=waves[w];
      if (nps.length>3 || nps.toSet().length!=nps.length) return false;
      if (!canFire(nps)) {
        final blocked=nps.where((i)=>ally(i)?.canSelectNP(battle)!=true).toList();
        String explain(int i) {
          final a=ally(i);
          if(a==null)return '前排 ${i+1} 无法出手';
          final who='前排 ${i+1}（${a.lBattleName}）';
          final need=ConstData.constants.fullTdPoint-a.np;
          String percent(int n)=>(n/100).toStringAsFixed(n%100==0?0:2);
          if(need>0 && !a.hasEnoughNp())return '$who 当前 NP ${percent(a.np)}%，距满槽还差 ${percent(need)} 个百分点';
          if(a.isNPSealed())return '$who 的宝具被封印';
          if(!a.canAttack())return '$who 当前不能行动';
          return '$who 已满足 NP 条件，但未满足其他宝具发动条件';
        }
        note(w, 'np','第 ${w+1} 面开完技能后，${blocked.map(explain).join('；')}。',who:blocked.first);
        return false;
      }
      final input=plan['_actualInput'];
      String prefixKey(String scope) => jsonEncode([scope,plan['manualDetails']==true,plan['critAll'],plan['critFocus'],plan['flexTarget'],plan['repairMulti'],
        waves.take(w+1).toList(),fixed.take(w+1).toList(),
        // 先前的锁卡选色会改变这里的 NP、星数及状态；当前面按下一面需求排序。
        for (final t in turns) if (t['lockedColors'] != null) t['lockedColors'],
        if (battle.restrictedDeck?.length == 5 && w+1 < waves.length) waves[w+1],
      ]);
      final key=input==null?null:prefixKey(input);
      final interactive = plan['interactiveProof'] == true;
      final share = unused != null && (firstUse < 0 || w < firstUse) &&
          battle.restrictedDeck?.length != 5 && !turns.any((t) => t['lockedColors'] != null) &&
          battle.masterSkillInfo.every((s) => s.chargeTurn == 0);
      final proofKey = share ? prefixKey(unused) : key;
      final cached=key==null?null:_fixedPrefix[key]??(interactive?_checkedPrefixes[proofKey]:null);
      final pairKey=cached==null && nps.length==2 && !spent && sims<maxSims
          ? _pairMissScope(battle,plan,waves,fixed,w,turns) : null;
      if(pairKey!=null && _pairMissFirst[pairKey]==nps.last){
        // All skills and gauge checks above were replayed. Never insert a synthetic
        // hit into _fixedPrefix, and never advance the battle from a failed proof.
        pairReverseHits++;
        note(w,'damage','第 ${w+1} 面未证明全部手牌可清场（目标、伤害或跨面状态）');
        return false;
      }
      final before=sims;
      bool completePairMiss=false;
      final hit=cached??await assess(w,nps,onCompletePairMiss:
          pairKey==null?null:(){completePairMiss=true;});
      if(pairKey!=null && completePairMiss && hit.level==null && !spent &&
          sims>before && sims<maxSims){
        if(_pairMissFirst.length>=32)_pairMissFirst.remove(_pairMissFirst.keys.first);
        _pairMissFirst[pairKey]=nps.first;
        pairReverseStored++;
      }
      if(key!=null&&!spent){
        if(_fixedPrefix.length>=192)_fixedPrefix.remove(_fixedPrefix.keys.first);
        _fixedPrefix[key]=hit;
        if (interactive && sims - before >= 5) _rememberPrefix(proofKey!, hit);
      }
      if(hit.level==null){
        final detail=hit.info['failureDetail'];
        note(w,'damage',detail!=null ? '第 ${w+1} 面：$detail' : '第 ${w+1} 面未证明全部手牌可清场（目标、伤害或跨面状态）');
        return false;
      }
      Future<bool> follow(_Hit option) async {
        if (!await commit(w,nps,option,used,row,step['skillTarget']??target)) {
          note(w, 'damage', '第 ${w + 1} 面照记录打完还有敌人', who: nps.firstOrNull);
          return false;
        }
        return advance(w + 1);
      }
      if (hit.alternatives.isEmpty) return follow(hit);
      for (final option in [hit, ...hit.alternatives]) {
        if (over()) return false;
        if (await branch(used, () => follow(option))) return true;
      }
      return false;
    }
    return advance(0);
  }

  final fixed=plan['fixedTurns'] as List?;
  final solved = fixed==null ? await solve(0) : await checkFixed(fixed);
  final ok = solved && shortNote == null && battle.isBattleWin;
  const order = ['np', 'any', 'pick'];
  int worst = 0;
  if (ok) {
    for (final r in rows) {
      final i = order.indexOf('${r['level']}');
      if (i > worst) worst = i;
    }
  }
  final shown = solved ? rows : failRows;
  if (formTeam) {
    for (final row in shown) {
      for (final skill in (row['skills'] as List?)?.whereType<Map>() ?? const <Map>[]) {
        skill.remove('_targeted');
        skill.remove('_cut');
      }
    }
  }
  final String reason = solved
      ? (shortNote ?? '三面打完战斗没有结束')
      : (fail ?? (spent ? '试算次数用完，没有找到打法' : '三面打完战斗没有结束'));
  return {
    'plan': {
      'ok': ok,
      if (gaugeMask != 0) 'gaugeSlots': [for (int j=0;j<3;j++) if ((gaugeMask & (1<<j)) != 0) j],
      if (fixed!=null) 'fixedWeakHand':true,
      if (fixedCards) 'fixedCards': true,
      if (ok) 'level': order[worst], if(ok&&!force&&!proposal)'proof':'cards-v2', if(ok&&proposal)'candidate':true,
      if (!ok) 'reason': reason,
      if (!ok) 'failAt': shown.isEmpty ? 0 : shown.last['wave'],
      if (!ok) 'kind': solved ? (shortNote != null ? 'np' : 'state') : (kind ?? 'state'),
      if (!ok && (solved ? shortGap : gap) != null) 'gap': solved ? shortGap : gap,
      if (!ok && (solved ? shortActor : actor) != null) 'actor': solved ? shortActor : actor,
      if (shortNote != null) 'forced': true,
      if (spent) 'budget': true,
      'readUntil':readUntil,
      'npFails': npFails,
      'waves': shown,
      if(fixed!=null && fixed.every((t)=>t['anyOnly']==true)) 'anyOnly':true,
      if(pairReverseHits>0)'pairReverseHits':pairReverseHits,
      if(pairReverseStored>0)'pairReverseStored':pairReverseStored,
      if (ok) 'turns': turns,
      'sims': sims,
      'nodes': nodes,
      if (plan['prof'] == true) 'prof': prof,
      'ms': sw.elapsedMicroseconds / 1000,
    },
  };
}

/// 在方案范围内找打法（SPEC 第 10 节 2026-12-10）。
/// planCheck 每一面只开刚好够的，后面打不通再换一种开法。有些打法还要“提前投资”才成立——
/// 提前开减冷却让技能后面能再开，提前给后面要放宝具的人充能（用户给的领主 + 小哈：第一回合小哈二技能给领主，
/// 第二回合领主三技能减冷却，第三回合小哈二技能转好、一技能再开）。这里把这类技能在前面的面“提前开”逐个试：
/// 先不提前开；不行再试提前开一个；再不行试提前开两个。每一种都从开场重新找一遍，打通就停。
/// 不改方案：谁在哪一面放宝具不变。冷却、连锁都由战斗本身结算，不自己算。
/// plan 同 planCheck，另有 maxRuns（最多找几遍，默认 8）、maxInvest（最多提前开几个，默认 2）、
///   maxSims（整个过程最多试算多少次，默认 800）、runSims（每一遍最多多少次，默认 250）、
///   bounds: true（先量每一面的上限，有一面不够就直接否决）、boundKnown: [true|null, …]（已经知道够的面不用再量）。
/// 结果同 planCheck，多了 runs（一共找了几遍）、invest（打通的那一遍提前开了什么）、bounds（每一面的上限：true 够、false 不够、null 没判）。
/// 上限不够时 kind 是 bound，failAt 是那一面。打不通时返回走得最远的一遍。
Future<Map<String, dynamic>> planSearch(BattleData battle, Map plan) async {
  if (plan['scanUntilProof'] != true) return _planSearchBody(battle, plan);
  // 预取只做独立的试伤。第一次走到实装证明时交回原来的有序队列。
  // 不能让不同进程的证明缓存改变后面一个分工可用的试算次数。
  try {
    final result = await _planSearchBody(battle, plan);
    return {...result, 'scanComplete': true};
  } on _NeedsOrderedProof {
    return {'scanComplete': false};
  }
}

class _NeedsOrderedProof implements Exception {
  const _NeedsOrderedProof();
}

Future<Map<String, dynamic>> _planSearchBody(BattleData battle, Map plan) async {
  final sw = Stopwatch()..start();
  final waves = [
    for (final w in plan['waves'] as List) [...(((w as Map)['np'] as List?) ?? const []).cast<int>()],
  ];
  final last = waves.length - 1;
  final maxRuns = (plan['maxRuns'] as int?) ?? 8, maxInvest = (plan['maxInvest'] as int?) ?? 2;
  final budget = (plan['maxSims'] as int?) ?? 800, runSims = (plan['runSims'] as int?) ?? 250;
  int sims = 0;
  // 仅限当前固定战斗请求。未读到的后续安排不影响已经结束的计算。
  // 完整失败可供额度足够的相同前缀复用，截断只在相同额度下复用。
  final memo=<String,Map<String,dynamic>>{};
  int reused=0, saved=0, extra=0;
  final hits=<String,(_Hit,int)>{}, gains=<String,int>{}, counts=<String,int>{};
  final opening=waves.isEmpty ? null : _openingFor(plan);
  String prefix(List xs,int n)=>xs.take(n).map((row)=>(row as List).map((m)=>
      '${m["svt"]}/${m["skill"]}/${m["mc"]}/${m["target"]}').join(',')).join('|');
  // 快速试伤只是筛选。找到清场候选后，先在这套队伍上按全部出法完整证明一次；
  // 不过就记下判不过的那几面（技能、选敌、宝具位置），同一次搜索里接着找别的开法，
  // 不把过不了的候选交给实际编成去逐份核对（用户 2026-12-11 定的方案）。
  final rejected=<String,String>{};
  // cap：这次证明最多试打几次。用这份安排剩下的额度（不再用 planCheck 的默认 1500），
  // 超了记为“没证明完”，交给延后的补搜（深搜额度更大），不当作判不过（用户 2026-12-11）
  Map<String,dynamic> proofPlan(Map r,int cap)=>{
    'waves':plan['waves'],'critAll':plan['critAll'],'critFocus':plan['critFocus'],
    '_actualInput':plan['_actualInput'],'repairMulti':true,'maxSims':max(1,cap),
    'fixedTurns':[for(final t in (r['turns'] as List).cast<Map>())_fixedTurnOf(t)],
  };
  Future<Map<String,dynamic>> attempt(List xs,int limit) async {
    for(int n=0;n<=xs.length;n++){
      final k='$n:${prefix(xs,n)}';
      final r=memo['$k/$limit']??memo[k];
      if(r==null)continue;
      final cost=r['sims'] as int;
      if(r['budget']!=true&&cost>limit)continue;
      reused++;saved+=cost;
      return r;
    }
    final depth=battle.snapshots.length;
    Future<Map<String,dynamic>> run(Map p) async {
      battle.pushSnapshot();
      try{
        return (await planCheck(battle,p))['plan'] as Map<String,dynamic>;
      }finally{
        while(battle.snapshots.length>depth)battle.popSnapshot();
      }
    }
    int used=0;
    late Map<String,dynamic> r;
    // 每次尝试最多证明 6 个候选：一般第一个就过；判不过的多半在前几手就停，不到 1 秒。
    for(int round=0;;round++){
      r=await run({...plan,'_hits':hits,'_gains':gains,'_counts':counts,
        if(opening!=null)'_opening':opening,'invest':xs,'force':false,'bound':null,
        'maxSims':max(1,limit-used),'_rejected':rejected});
      used+=(r['sims'] as int?)??0;
      if(r['ok']!=true||r['candidate']!=true)break;
      if (plan['scanUntilProof'] == true) throw const _NeedsOrderedProof();
      final p=await run(proofPlan(r,budget-sims-used));
      used+=(p['sims'] as int?)??0;
      if(p['ok']==true){
        r={...p,'readUntil':r['readUntil'],'npFails':r['npFails']};
        break;
      }
      final at=(p['failAt'] as int?)??0;
      // 证明是试算次数用完才停的，不算“已证明判不过”（SPEC 2026-12-11：预算不足记为未证明）
      if(p['budget']!=true)rejected[_routeKey(r['turns'] as List,at)]='${p['reason']}';
      final fail={'ok':false,'kind':p['kind']??'damage','failAt':at,'readUntil':r['readUntil'],
        'reason':'清场候选没通过完整证明：${p['reason']}'};
      // 证明了 6 个候选还没过，也按预算不足处理：交给延后的补搜，不当作这套安排打不过
      if(round>=5||used>=limit||p['budget']==true){
        r={...fail,'budget':true};
        break;
      }
    }
    r['sims']=used;
    final n=((r['readUntil'] as int?)??last)+1;
    final k='$n:${prefix(xs,n)}';
    if(memo.length<128)memo[r['budget']==true?'$k/$limit':k]=r;
    return r;
  }
  // 先试原顺序的第一条。失败的试算不挤占旧额度，
  // 老队列走到同一安排时使用缓存。非正式通过由外层继续原顺序。
  if(plan['scout']==true){
    for(final xs in <List>[[for(final _ in waves) const []]]){
      final r=await attempt(xs,runSims);
      extra+=r['sims'] as int;
      if(r['ok']==true)return {'plan':{...r,'sharedSims':counts['shared']??0,'scouted':true,'runs':1,'invest':xs,'sims':extra-saved,'reused':reused}};
    }
  }
  // 再量每一面的上限。
  final bounds = <bool?>[];
  final boundWhy = <String>[];
  if (plan['bounds'] == true) {
    final known = (plan['boundKnown'] as List?) ?? const [];
    for (int w = 0; w <= last; w++) {
      if (w < known.length && known[w] == true) {
        bounds.add(true);
        continue;
      }
      final r = (await planCheck(battle, {...plan, 'bound': w, 'invest': const []}))['plan'] as Map<String, dynamic>;
      sims += (r['sims'] as int?) ?? 0;
      final ok = (r['bound'] as Map)['ok'] as bool?;
      bounds.add(ok);
      if (ok == null) boundWhy.add('${w + 1}:${(r['bound'] as Map)['why'] ?? '?'}');
      if (ok == false && plan['proposalOnly']==true) {
        return {'plan':{'ok':false,'kind':'bound','failAt':w,'bounds':bounds,
          'reason':'快速估算不足，延后该安排','runs':0,'sims':sims}};
      }
      if (ok == false) bounds[w]=null;
    }
  }
  // 可以提前开的技能：能减冷却的，或能给别人充能的单体技能。目标：后面还要放宝具的人；减冷却另外可以给自己。
  final moves = <Map<String, dynamic>>[];
  for (int w = 0; w < last; w++) {
    final later = <int>{for (int x = w + 1; x <= last; x++) ...waves[x]};
    void add(int? svt, int j, BaseSkill skill, int lv) {
      final fs = anySkillFunctions(skill, lv);
      if (fs.any((f) => f.funcType == FuncType.replaceMember) || changesBattleForm(fs) || zeroNpCost(fs, lv) != null) return;
      final cut = _cuts(fs), charge = _charges(fs) && !_partyCharge(fs);
      if (!cut && !charge) return;
      final t = _traitsOf(fs);
      final pure = !cut && !t.buffy && !t.stars && !t.other && !t.sticky && !t.risky;
      final targets = <int>{...later, if (cut && svt != null) svt};
      if (!needsAllyTarget(skill, lv)) {
        targets
          ..clear()
          ..add(svt ?? waves[w].firstOrNull ?? 0);
      }
      for (final t in targets) {
        moves.add({'wave': w, if (svt != null) 'svt': svt, if (svt == null) 'mc': j, if (svt != null) 'skill': j, 'target': t, 'cut': cut, 'pure': pure});
      }
    }
    for (int k = 0; k < battle.onFieldAllyServants.length && k < 3; k++) {
      final s = battle.onFieldAllyServants[k];
      if (s == null) continue;
      for (int j = 0; j < s.skillInfoList.length; j++) {
        final i = s.skillInfoList[j];
        if (i.skill != null) add(k, j, i.skill!, i.skillLv);
      }
    }
    for (int j = 0; j < battle.masterSkillInfo.length; j++) {
      final i = battle.masterSkillInfo[j];
      if (i.skill != null) add(null, j, i.skill!, i.skillLv);
    }
  }
  final hint=plan['chargeHint'] as List?;
  bool matchesHint(Map move, Map x) => x['svt']==move['svt'] && x['skill']==move['skill'] &&
      x['mc']==move['mc'] && x['target']==move['target'];
  bool priorityCut(Map move) {
    if(move['cut']!=true)return false;
    if(move['mc']==null)return true;
    final w=move['wave'] as int;
    return hint!=null && w<hint.length && (hint[w] as List).whereType<Map>()
        .any((x)=>matchesHint(move,x) && x['cutNeeded']==true);
  }
  // 保留所有可尝试的减 CD；御主操作只有赶上后续施技截止面才提前。
  moves.sort((a,b)=>(priorityCut(b)?1:0)-(priorityCut(a)?1:0));
  String keyOf(Map m) => '${m['svt']}/${m['skill'] ?? m['mc']}';
  final combos = <List<Map<String, dynamic>>>[[]];
  if (maxInvest >= 1) for (final m in moves) combos.add([m]);
  if (maxInvest >= 2) {
    for (int i = 0; i < moves.length; i++) {
      for (int j = i + 1; j < moves.length; j++) {
        // 同一个技能在同一面不能开两次；不同的面可以（转好了再开）
        if (keyOf(moves[i]) == keyOf(moves[j]) && moves[i]['wave'] == moves[j]['wave']) continue;
        combos.add([moves[i], moves[j]]);
      }
    }
  }
  Iterable<List<Map<String,dynamic>>> candidates() sync* {
    yield* combos;
    if(maxInvest<3)return;
    for(int i=0;i<moves.length;i++){
      for(int j=i+1;j<moves.length;j++){
        for(int k=j+1;k<moves.length;k++){
          final triple=[moves[i],moves[j],moves[k]];
          if(triple.map((m)=>'${keyOf(m)}/${m["wave"]}').toSet().length==3)yield triple;
        }
      }
    }
  }
  Map<String, dynamic>? best;
  int runs = 0;
  bool spent = false, energyShort = true;
  int reach(Map r) => ((r['failAt'] as int?) ?? 0) * 2 + (r['kind'] == 'damage' ? 1 : 0);
  // 从原有候选中提前试最匹配的减冷却安排。失败后仍按原次序核算预算，
  // 因而不会把原先最后一次有机会成功的尝试挤出去。
  if(hint!=null && maxRuns>1){
    int rank(List<Map<String,dynamic>> combo){
      int score=0;
      for(final m in combo){
        final w=m['wave'] as int;
        final match=w<hint.length&&(hint[w] as List).whereType<Map>().any((x)=>matchesHint(m,x));
        score+=match?(priorityCut(m)?4:m['mc']!=null && m['cut']==true?0:2):-3;
      }
      return score;
    }
    int high=0;
    List<Map<String,dynamic>>? preferred;
    for(final c in combos.take(maxRuns).skip(2)){
      final score=rank(c);
      if(score>high){high=score;preferred=c;}
    }
    if(preferred!=null&&sims<budget){
      final selected=preferred;
      final xs=[for(int w=0;w<=last;w++)[for(final m in selected)if(m['wave']==w)m]];
      final r=await attempt(xs,min(runSims,budget-sims));
      extra+=r['sims'] as int;
      if(r['ok']==true)return {'plan':{...r,'scouted':true,'runs':1,'invest':selected,'bounds':bounds,
        'sims':sims+extra-saved,'sharedSims':counts['shared']??0,'reused':reused}};
    }
  }
  for (final combo in candidates()) {
    if (runs >= maxRuns) break;
    // 不提前开的那一遍从头到尾没有出现过“能量不够”：提前给只管充能的技能帮不上，跳过
    if (plan['extended']!=true && !energyShort && combo.any((m) => m['pure'] == true)) continue;
    if (sims >= budget) {
      spent = true;
      break;
    }
    final invest = [
      for (int w = 0; w <= last; w++) [for (final m in combo) if (m['wave'] == w) m],
    ];
    final r=await attempt(invest,min(runSims,budget-sims));
    runs++;
    sims += (r['sims'] as int?) ?? 0;
    if (r['budget'] == true) spent = true;
    if (r['ok'] == true) {
      return {
        'plan': {...r,'sharedSims':counts['shared']??0,'reused':reused,'savedSims':saved,'scoutSims':extra, 'runs': runs, 'invest': combo, 'bounds': bounds, 'boundWhy': boundWhy, 'sims': sims, 'ms': sw.elapsedMicroseconds / 1000},
      };
    }
    if (best == null || reach(r) > reach(best)) best = r;
    // 不提前开的那一遍如果卡在“打法不支持”，或所有开法都过不了第一面，提前开技能帮不上（第一面之前没有可提前的），不再试
    if (combo.isEmpty) {
      energyShort = ((r['npFails'] as int?) ?? 1) > 0 || r['budget'] == true;
      final k = r['kind'];
      if (k == 'unsupported' || k == 'state' || ((r['failAt'] as int?) ?? 0) == 0) break;
    }
  }
  return {
    'plan': {
      ...?best,
      'ok': false,
      'runs': runs,
      'moves': moves.length,'sharedSims':counts['shared']??0,'reused':reused,'savedSims':saved,'scoutSims':extra,
      'bounds': bounds,
      'boundWhy': boundWhy,
      if (spent) 'budget': true,
      'sims': sims,
      'ms': sw.elapsedMicroseconds / 1000,
    },
  };
}
