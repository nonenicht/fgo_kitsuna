// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.
// 首面必要条件。允许所有正向效果同时成立、所有普通卡暴击、每个敌人都吃满伤害。
// 只有放宽后仍不够时才排除。未知函数、脚本、动态倍率等不产生否定结论。
import 'dart:math';

import 'damage_subsets.dart';

import 'package:chaldea/app/api/atlas.dart';
import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/battle/utils/battle_utils.dart';
import 'package:chaldea/models/models.dart';

const _ignoredBuffs = {
  'upTolerance',
  'upGrantstate',
  'downTolerance',
  'upToleranceSubstate',
  'upDefence',
  'avoidance',
  'invincible',
  'specialInvincible',
  'guts',
  'gutsRatio',
  'upGainHp',
  'addMaxhp',
  'upCriticalpoint',
  'upCriticalrate',
  'upStarweight',
  'regainStar',
  'regainNp',
  'upDropnp',
  'upChagetd',
  'shortenSkillAfterUseSkill',
  'shortenUserEquipSkill',
  'downCriticalRateDamageTaken',
  'downCriticalrate',
  'downCriticalpoint',
  'downAtk',
  'donotAct',
  'donotActCommandtype',
  'donotSkill',
  'donotNoble',
  'pierceInvincible',
  'breakAvoidance',
  'avoidState',
  'upNonresistInstantdeath',
  'classboardCommandSpellAfterFunction',
  'upCommandnp',
  'upCommandstar',
  'upStarRegain',
  // Multiattack only subdivides total damage in Damage._calc. Refund does
  // not enable a new NP after command selection in this one-wave bound.
  'multiattack',
  'subSelfdamage',
  'upDefencecommandall',
  'upDefenceDamage',
  'upDefenceNpdamage',
  'upDefenceCriticaldamage',
  'upSpecialdefence',
  'upMaxhp',
  'regainHp',
  'upHp',
  'downStarweight',
  'downDropnp',
};
const _positive = {
  'upAtk',
  'upDamage',
  'upNpdamage',
  'upDamageSpecial',
  'upCommandall',
  'upCommandatk',
  'upCriticaldamage',
  'addDamage',
  'downDefence',
  'downDefenceCriticaldamage',
  'reduceHp',
};
const _ignoreFunctions = {
  'gainStar',
  'gainHp',
  'gainHpPer',
  'hastenNpturn',
  'delayNpturn',
  'lossNp',
  'shortenSkill',
  'extendSkill',
  'subState',
  'releaseState',
  'extendBuffturn',
};
const _damaging = {
  'damageNp',
  'damageNpPierce',
  'damageNpIndividual',
  'damageNpStateIndividualFix',
  'damageNpSafe',
};
Never _unknown(String why) => throw UnsupportedError(why);
int _max(Iterable<int> values) => values.fold(0, max);

class _Effect {
  final String kind;
  final BattleServantData? owner;
  final int value;
  final Buff buff;
  final BattleServantData? after, npSource;
  _Effect(
    this.kind,
    this.owner,
    this.value,
    this.buff,
    this.after,
    this.npSource,
  );
}

class _Model {
  final BattleData b;
  final bool hands;
  _Model(this.b, this.hands);
  final effects = <_Effect>[];
  final charges = <BattleServantData, int>{};
  final damage = <BattleServantData, List<NiceFunction>>{};
  final relations = <Buff>[];
  final addedTraits = <int>{};
  bool redraw = false;
  int master = 1000;
  int cooldownReduction = 0;
  final afterUseReduction = <BattleServantData, int>{};
  BattleServantData? after, npSource;
  bool ready(BattleServantData p) =>
      charges[p]! >=
      min(ConstData.constants.fullTdPoint, BattleServantData.npPityThreshold);

  // 已初始化的盘数值已由引擎结算。技能按所有等级和 OC 的最大值放宽。
  int magnitude(DataVals v, {bool initial = false}) {
    if (v.ParamAddValue != null ||
        v.SnapShotParamAddValue != null ||
        ((!initial || b.nonnullBackupPlayers.isNotEmpty) &&
            (v.CondParamRangeType != null || v.CondParamAddType != null)))
      _unknown('动态倍率');
    return max(0, v.Value ?? 0) + _max([v.RatioHPHigh ?? 0, v.RatioHPLow ?? 0]);
  }

  Future<void> buff(
    Buff x,
    List<DataVals> vs,
    BattleServantData? owner, {
    int scale = 1000,
    int times = 1,
    int depth = 0,
    bool initial = false,
    bool enemy = false,
  }) async {
    final k = x.type.name;
    addedTraits.addAll(x.vals);
    for (final v in vs) addedTraits.addAll(v.getAddIndividuality());
    if (k == 'shortenSkillAfterUseSkill') {
      if (!initial || owner == null) {
        // 后排初始追加技能仅缩短自身，因不参战可忽略。
        if (!initial) _unknown('新增技能冷却缩短状态');
      } else {
        afterUseReduction[owner] =
            (afterUseReduction[owner] ?? 0) +
            _max(vs.map((v) => magnitude(v, initial: true)));
      }
    }
    if (_ignoredBuffs.contains(k)) return;
    if (k == 'overwriteClassRelation') {
      relations.add(x);
      return;
    }
    if (k == 'addIndividuality') {
      for (final v in vs) {
        addedTraits.addAll(v.getAddIndividuality());
        if (v.Value != null) addedTraits.add(v.Value!);
      }
      return;
    }
    if (k == 'masterSkillValueUp' && initial) return;
    if (_positive.contains(k)) {
      if (vs.any((v) => (v.Value ?? 0) < 0)) _unknown('负向倍率');
      if (k == 'reduceHp' && depth > 0) _unknown('触发持续伤害');
      final value =
          (_max(vs.map((v) => magnitude(v, initial: initial))) * scale / 1000)
              .ceil() *
          times;
      effects.add(_Effect(k, owner, value, x, after, npSource));
      return;
    }
    // 敌方主动攻击在首面清场判定之后，玩家令咒不属于策略。
    if (enemy &&
        (k == 'commandattackAfterFunction' ||
            k == 'attackAfterFunction' ||
            k == 'treasureDeviceAfterFunction' ||
            k == 'treasureDeviceAfterFunctionMainOnly'))
      return;
    if (k == 'treasureDeviceAfterFunction' ||
        k == 'treasureDeviceAfterFunctionMainOnly' ||
        k == 'treasureDeviceBeforeFunction' ||
        k == 'confirmCommandFunction' ||
        k == 'attackBeforeFunction' ||
        k == 'attackAfterFunction' ||
        k == 'commandattackAfterFunction' ||
        k == 'gutsFunction') {
      // 新赋予的非自身触发器可能在后排额外触发，不能按原人数限次。
      if (b.nonnullBackupPlayers.isNotEmpty && !initial && owner == null)
        _unknown('可能跨槽的触发器');
      if (depth >= 3 || scale != 1000) _unknown('不支持的嵌套触发');
      if (!hands && k == 'commandattackAfterFunction') return;
      for (final id in vs.map((v) => v.Value).toSet()) {
        if (id == null) _unknown('触发技能缺少编号');
        final sk =
            db.gameData.baseSkills[id] ??
            await AtlasApi.skill(id, expireAfter: kExpireCacheOnly);
        if (sk == null) _unknown('触发技能资料缺失');
        final oldAfter = after;
        final track =
            initial && !enemy && k == 'attackAfterFunction' && owner != null;
        if (track) after = owner;
        // playerTurn wraps command confirmation in one recordError action. The
        // per-actor triggeredSkillIds set survives all three selected cards.
        final once =
            k == 'confirmCommandFunction' &&
            initial &&
            vs.every((v) => v.ExecOnce == 1);
        final count = once
            ? 1
            : track
            ? b.nonnullEnemies.length
            : 4 * b.nonnullEnemies.length;
        await skill(sk, owner, times: times * count, depth: depth + 1);
        after = oldAfter;
      }
      return;
    }
    _unknown('未建模状态 $k');
  }

  void checkScript(SkillScript? script) {
    if (script?.condBranchSkillInfo?.isNotEmpty == true ||
        script?.SelectAddInfo?.isNotEmpty == true ||
        script?.additionalSkillId?.any((id) => id != 0) == true) {
      _unknown('技能分支或追加技能');
    }
  }

  Future<void> skill(
    BaseSkill sk,
    BattleServantData? source, {
    int scale = 1000,
    int times = 1,
    int depth = 0,
  }) async {
    checkScript(sk.script);
    for (final f in sk.functions)
      await function(f, source, scale: scale, times: times, depth: depth);
  }

  Future<void> function(
    NiceFunction f,
    BattleServantData? source, {
    int scale = 1000,
    int times = 1,
    int depth = 0,
    bool np = false,
  }) async {
    if (f.funcTargetType.name.toLowerCase().contains('random'))
      _unknown('随机目标');
    final type = f.funcType.name;
    if (type == 'shortenSkill') {
      final amounts = [...f.allDataVals, ...?f.followerVals];
      if (amounts.isEmpty) _unknown('冷却缩短量未知');
      cooldownReduction +=
          (_max(amounts.map((v) => magnitude(v))) * scale / 1000).ceil() *
          times;
    }
    if (type == 'extendSkill' &&
        [...f.allDataVals, ...?f.followerVals].any((v) => (v.Value ?? 0) < 0))
      _unknown('反向冷却变化');
    if (_ignoreFunctions.contains(type)) return;
    if (type == 'cardReset') {
      redraw = true;
      return;
    }
    final vs = [...f.allDataVals, ...?f.followerVals];
    if (vs.isEmpty) _unknown('无数值');
    final owner = f.funcTargetType.name == 'self' ? source : null;
    if (type == 'gainNp') {
      // 必须在选卡前充满。给每位可能的目标全部单体充能。
      final n =
          (_max(vs.map((v) => magnitude(v))) * scale / 1000).ceil() * times;
      for (final p in b.nonnullPlayers)
        if (owner == null || owner == p) charges[p] = charges[p]! + n;
      return;
    }
    if (type == 'addState' || type == 'addStateShort') {
      for (final x in f.buffs)
        await buff(x, vs, owner, scale: scale, times: times, depth: depth);
      return;
    }
    if (np && _damaging.contains(type)) {
      damage[source!]!.add(f);
      return;
    }
    _unknown('未建模函数 $type');
  }

  Future<void> extract() async {
    if (b.waveCount != 1 ||
        b.totalTurnCount != 1 ||
        b.nonnullPlayers.length != 3 ||
        b.nonnullEnemies.isEmpty ||
        b.unobservedDecision ||
        b.unsupportedBattleFunction != null ||
        b.allyDeparted ||
        b.backupEnemies.isNotEmpty ||
        b.fieldBuffs.isNotEmpty ||
        ConstGameData.finalChapterNo2RaidQuestIds.contains(b.niceQuest?.id))
      _unknown('首面或场地条件');
    // 后排不出手。初始化已经把全队充能和跨槽效果施加到实际目标。
    // 只接纳静态数值和特性，拒绝后排所有触发器及未建模状态。
    // 包括正向值在内再放宽一次，算作任何前排都可能得到。
    for (final s in b.nonnullBackupPlayers) {
      for (final x in s.battleBuff.getAllBuffs()) {
        final k = x.buff.type.name;
        if (!_ignoredBuffs.contains(k) &&
            !_positive.contains(k) &&
            !{
              'overwriteClassRelation',
              'addIndividuality',
              'masterSkillValueUp',
            }.contains(k))
          _unknown('后排状态 $k');
        if (x.param > (x.vals.Value ?? 0)) _unknown('后排动态倍率');
        if (k == 'masterSkillValueUp')
          master += magnitude(x.vals, initial: true);
        await buff(x.buff, [x.vals], null, initial: true);
      }
    }
    for (final p in b.nonnullPlayers) {
      charges[p] = p.np;
      damage[p] = [];
    }
    for (final p in [...b.nonnullPlayers, ...b.nonnullEnemies]) {
      if (p.isEnemy &&
          p.svtAi.aiCollection?.mainAis.any(
                (ai) => ai.actNum.name == 'reactionPlayeractionstart',
              ) ==
              true)
        _unknown('敌人响应');
      for (final x in p.battleBuff.getAllBuffs()) {
        if (x.param > (x.vals.Value ?? 0)) _unknown('初始化状态倍率变化');
        if (x.buff.type.name == 'masterSkillValueUp')
          master += magnitude(x.vals, initial: true);
        await buff(x.buff, [x.vals], p, initial: true, enemy: p.isEnemy);
      }
    }
    for (final p in b.nonnullPlayers) {
      for (final s in p.skillInfoList)
        if (s.skill != null) {
          checkScript(s.skillScript);
          await skill(s.skill!, p);
        }
      final td = p.getCurrentNP();
      if (td == null) _unknown('缺少宝具');
      checkScript(td.script);
      npSource = p;
      for (final f in td.functions) await function(f, p, np: true);
      if (damage[p]!.length > 1) _unknown('多段宝具函数');
      npSource = null;
      if (hands) {
        final cards = p.getCards();
        if (cards.length != 5) _unknown('牌库');
        for (final c in cards)
          for (final sk in c.commandCode?.skills ?? <BaseSkill>[])
            await skill(sk, p, times: 4);
      }
    }
    for (final s in b.masterSkillInfo) {
      final sk = s.skill;
      if (sk == null ||
          sk.functions.any((f) => f.funcType == FuncType.replaceMember))
        continue;
      checkScript(s.skillScript);
      await skill(sk, null, scale: master);
      if (sk.coolDown[s.skillLv - 1] <= 0) _unknown('御主技能可能重复');
    }
    // 假设存在首次重复。在这之前每个槽至多使用一次，故可将全部
    // 缩短量都乐观地给同一个槽。若仍不能归零，原先单次效果总和安全。
    for (final p in b.nonnullPlayers) {
      for (final s in p.skillInfoList) {
        final sk = s.skill;
        if (sk != null &&
            sk.coolDown[s.skillLv - 1] <=
                cooldownReduction + (afterUseReduction[p] ?? 0))
          _unknown('技能可能在同回合再次可用');
      }
    }
  }

  int relation(BattleServantData p, BattleServantData e) {
    int r = ConstData.getClassIdRelation(p.logicalClassId, e.logicalClassId);
    for (final x in relations) {
      final over = x.script.relationId;
      if (over == null) _unknown('职阶克制');
      for (final a in [p.logicalClassId, p.originalClassId])
        for (final d in [e.logicalClassId, e.originalClassId]) {
          r = max(r, over.atkSide[a]?[d]?.damageRate ?? 0);
          r = max(r, over.defSide[a]?[d]?.damageRate ?? 0);
        }
    }
    return r;
  }

  // 不模拟手牌优先顺序。每张普通卡都允许红首、最优位置、暴击及最有利连锁。
  int hit(
    BattleServantData p,
    BattleServantData e,
    CommandCardData c,
    int mask, {
    NiceFunction? np,
  }) {
    if (c.cardDetail.overwriteRates?.isNotEmpty == true ||
        c.cardDetail.positionDamageRates?.isNotEmpty == true)
      _unknown('位置倍率');
    final base = CardType.getBaseTrait(c.cardType)?.value;
    if (base == null) _unknown('卡色');
    final colors = {
      Trait.cardArts.value,
      Trait.cardBuster.value,
      Trait.cardQuick.value,
      Trait.cardExtra.value,
    };
    int total(String k, {bool all = false}) {
      int sum = 0;
      for (final x in effects) {
        if (x.kind != k || (!all && x.owner != null && x.owner != p)) continue;
        final traits = x.buff.ckSelfIndv;
        if (!all &&
            traits.length == 1 &&
            colors.contains(traits.first) &&
            traits.first != base &&
            !addedTraits.contains(traits.first) &&
            !c.traits.contains(traits.first) &&
            !p.getTraits().contains(traits.first))
          continue;
        if (x.npSource != null && !ready(x.npSource!)) continue;
        final target = x.buff.ckOpIndv;
        if (k == 'upDamage' &&
            target.length == 1 &&
            target.first > 0 &&
            !e.getTraits().contains(target.first) &&
            !e.getBuffTraits(activeOnly: false).contains(target.first) &&
            !addedTraits.contains(target.first))
          continue;
        // 同一人的宝具只能打一次。手上没有其普通卡时，攻击后效果至多触发一次，
        // 而且不会提高他自己这发宝具的伤害。
        int n = 1;
        if (x.after != null) {
          final available =
              (mask & (1 << b.nonnullPlayers.indexOf(x.after!))) != 0;
          n = available
              ? 3
              : ready(x.after!) && x.after != p
              ? 1
              : 0;
        }
        sum += x.value * n;
      }
      return sum;
    }

    final extra = CardType.isExtra(c.cardType);
    final params = DamageParameters()
      ..attack = p.atk + c.cardStrengthen
      ..totalHits = c.cardDetail.hitsDistribution.fold(0, (a, x) => a + x)
      ..attackerClass = p.logicalClassId
      ..defenderClass = e.logicalClassId
      ..attackerAttribute = p.attribute
      ..defenderAttribute = e.attribute
      ..classAdvantage = relation(p, e)
      ..random = b.options.random
      ..isNp = np != null
      ..currentCardType = c.cardType
      ..cardBuff = 1000 + total('upCommandall') + total('upCommandatk')
      ..attackBuff = 1000 + total('upAtk') + total('downDefence', all: true)
      ..damageBuff =
          total('upDamage') + max(0, p.playerSvtData?.kitsunaEventPower ?? 0)
      ..npDamageBuff = total('upNpdamage')
      ..criticalDamageBuff =
          total('upCriticaldamage') +
          total('downDefenceCriticaldamage', all: true)
      ..specialDamageBuff = total('upDamageSpecial')
      ..damageAdditionBuff = total('addDamage');
    if (np != null) {
      final vs = [...np.allDataVals, ...?np.followerVals];
      params.damageRate = _max(vs.map((v) => magnitude(v)));
      final targetTraits = {...e.getTraits(), ...addedTraits};
      final canMatch =
          np.funcType.name != 'damageNpIndividual' ||
          vs.any(
            (v) =>
                v.Target == null ||
                v.Target! <= 0 ||
                targetTraits.contains(v.Target),
          );
      if (canMatch)
        params.npSpecificAttackRate = max(
          1000,
          _max(vs.map((v) => v.Correction ?? 0)),
        );
      return calculateDamage(params) + 1;
    }
    params.damageRate = c.cardDetail.damageRate ?? 1000;
    params.critical = !extra;
    params.firstCardType = CardType.buster.value;
    params.chainType = BattleChainType.braveAndBuster;
    return _max([
          for (final pos in (extra ? [4] : [1, 2, 3]))
            calculateDamage(params..chainPos = pos),
        ]) +
        1;
  }
}

Future<Map<String, dynamic>> boundNp(
  BattleData battle,
  Map<String, dynamic> req,
) async {
  final options = req['options'] as Map? ?? const {};
  final hands = options['hands'] == true;
  final coverage = options['coverage'] ?? 100;
  final model = hands ? 'hands-bound-v1' : 'np-bound-v1';
  Map<String, dynamic> answer(
    bool impossible,
    String reason, [
    Map<String, dynamic> data = const {},
  ]) => {
    'ok': true,
    'proofModel': model,
    'status': impossible ? 'impossible' : 'unknown',
    'reason': reason,
    ...data,
  };
  try {
    if (battle.options.pointBuffs.isNotEmpty)
      return answer(false, '活动点数效果交给完整战斗验证');
    final extras = options['extraBuffs'];
    if (extras != null &&
        !(extras is Map && extras.isEmpty) &&
        !(extras is List && extras.isEmpty)) {
      return answer(false, '自定义额外效果交给完整战斗验证');
    }
    if (hands &&
        battle.nonnullPlayers.any(
          (p) => p.hasBuffNoProbabilityCheck(BuffAction.donotSelectCommandcard),
        )) {
      return answer(false, '初始发牌受限');
    }
    if (coverage != 95 && coverage != 100) return answer(false, '覆盖率');
    final m = _Model(battle, hands);
    await m.extract();
    final players = battle.nonnullPlayers;
    final dot = m.effects
        .where((x) => x.kind == 'reduceHp')
        .fold<int>(0, (v, x) => v + x.value);
    final cache = <int, List<WaveDamageBound>>{};
    List<WaveDamageBound> boundsFor(int mask) => cache.putIfAbsent(mask, () {
      final bounds = <WaveDamageBound>[];
      for (final e in battle.nonnullEnemies) {
        final normal = <int>[], np = <int>[], extra = <int>[];
        for (final p in players) {
          final ready =
              m.charges[p]! >=
              min(
                ConstData.constants.fullTdPoint,
                BattleServantData.npPityThreshold,
              );
          final n = ready
              ? m.damage[p]!.fold<int>(
                  0,
                  (s, f) => s + m.hit(p, e, p.getNPCard()!, mask, np: f),
                )
              : 0;
          // 无伤害的宝具也能凑同人三连。用 1 保留其名额。
          np.add(ready ? max(1, n) : 0);
          if (hands) {
            for (final c in p.getCards()) normal.add(m.hit(p, e, c, mask));
            final x = p.getExtraCard();
            if (x == null) _unknown('缺少追加卡');
            extra.add(m.hit(p, e, x, mask));
          } else {
            extra.add(0);
          }
        }
        bounds.add(WaveDamageBound(e.hp, dot, normal, np, extra));
      }
      // 只在引擎明确限制为单体时取最大值。其他目标类型一律允许全体命中。
      bool area(CommandCardData card) =>
          card.cardDetail.attackType == CommandCardAttackType.all;
      return damageConstraints(
        bounds,
        normalAll: [
          if (hands)
            for (final p in players)
              for (final c in p.getCards()) area(c),
        ],
        npAll: [
          for (final p in players)
            m.damage[p]!.any((f) => f.funcTargetType != FuncTargetType.enemy),
        ],
        extraAll: [for (final p in players) hands && area(p.getExtraCard()!)],
      );
    });
    final bounds = boundsFor(hands ? 7 : 0);
    final info = <String, dynamic>{
      'chargeUpper': m.charges.values.toList(),
      'enemyHp': [
        for (final x in bounds.take(battle.nonnullEnemies.length)) x.hp,
      ],
      'enemySubsets': bounds.length,
      'npDamageUpper': [
        for (final x in bounds.take(battle.nonnullEnemies.length)) x.np,
      ],
      'redraw': m.redraw,
    };
    if (!hands) {
      return answer(bounds.any((x) => x.upper([]) < x.hp), '首面宝具伤害上界', info);
    }
    // 仅用首手的必要条件，后续牌序都按可能通过算。可刷新时，允许任意选择最佳新手牌。
    int failed = 0, total = 0;
    final cards = List.filled(5, 0);
    void visit(int depth, int start) {
      if (depth == 5) {
        total++;
        final mask = cards.fold<int>(0, (m, j) => m | (1 << (j ~/ 5)));
        if (boundsFor(mask).any((x) => x.upper(cards) < x.hp)) failed++;
        return;
      }
      for (int i = start; i <= 15 - (5 - depth); i++) {
        cards[depth] = i;
        visit(depth + 1, i + 1);
      }
    }

    visit(0, 0);
    final excluded = m.redraw && failed < total ? 0 : failed;
    return answer((total - excluded) * 100 < coverage * total, '首面手牌伤害上界', {
      ...info,
      'deals': total,
      'failedBeforeRedraw': failed,
      'excluded': excluded,
    });
  } catch (e) {
    return answer(false, e.toString());
  }
}
