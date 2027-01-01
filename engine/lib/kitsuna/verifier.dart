// Kitsuna 单队验证器（第三版）。
// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.
//
// 问题：给定关卡和一套出击配置（已经按编成规矩筛过），能不能每回合清一面、打完全程（需求 v7）。
// 计算全部交给 Laplace：验证器只负责提出操作、交给 Laplace 执行、根据结果判断过没过。
//
// 分两步：
// 第一步（只用宝具）：每面只靠宝具清掉，宝具卡放在最前面，清面后后面的卡不会打出，所以和手牌无关。
//   实际游戏要凑满三张卡，第三张卡只会带来连锁效果（Arts 连锁加 NP 等），不会让结果变差，所以这里不放第三张卡，是保守的。
//   找到后再逐个去掉用不着的技能，给出最省事的打法。
// 第二步（依赖手牌）：第一步找不到时，按 v7 的规则逐手牌验证。
//   - 牌库 15 张（每骑 5 张），每回合发 5 张，发出的 5 张不管用没用都移走，三回合一轮。
//   - 同一骑、同颜色、同强化、同纹章的卡算同一种，手牌按“每种几张”枚举（首回合约 567 种）。
//   - 每种手牌都要找到一套操作：技能、宝具、凑满三张卡的指令卡、顺序、敌方目标。看到手牌后才决定，不能预知以后的牌。
//   - 选卡时星数（模拟值）达到 50，普通卡按暴击算，否则都不暴击（v7 第 5 节）。
//   - 最后一面：同一种出卡顺序的结果和手牌里其他的卡无关，只模拟一次，所有手牌共用。
// 两步共用的搜索规则：
//   - 不用换人技能（v7 首版不换人），不用让己方从者死亡的技能和宝具（v7 排除主动退场）。
//   - 最后一面只试“能用的技能全开”；前面的面先做上界检查（全开都清不掉就不试更少的），再按技能数从少到多试。
//     这里假设“多开一个技能不会让本回合打得更差”，个别技能（例如扣自己 NP 的）不满足，结果里会注明。
//   - 单体技能只对“宝具能造成伤害”的己方从者试（没有这样的从者时才对所有人试）。
//   - 同一面里技能组合得到完全相同的状态，只试一次；已证明打不过的状态记下来，再遇到直接跳过。
// 结果：pass / notFound（搜索范围内没有，不等于证明无解，见 assumption）/ timeout / error。
// 失败时给出最接近的一次（打到第几面、敌人还剩多少 HP）和一个过不去的手牌，方便判断是不是输入或程序有问题。
import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart' show sha256;

import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/battle/interactions/_delegate.dart' show BattleDelegate;
import 'package:chaldea/app/battle/utils/buff_utils.dart' show collectBuffsPerAction;
import 'package:chaldea/app/battle/utils/battle_logger.dart' show BattleAttackRecord, BattleErrorMessageRecord, BattleLogType;
import 'package:chaldea/models/models.dart';
import 'skill_effects.dart';

part 'np_proof.dart';
part 'hands.dart';
part 'simple.dart';
part 'trace.dart';
part 'wave_search.dart';

/// 主搜索、手动验证和重放共用与手牌证明相同的选择校验。
/// 只有引擎真的询问过并且当时可选，按钮才算生效。调用者负责丢弃失败分支的快照。
Future<bool> activateSelectedSkill(BattleData b, int? owner, int index, {int? choice, int? tdChoice}) async {
  final previous = b.delegate;
  final selected = _Decisions(b, _Move(_Slot(owner, index, const []), b.playerTargetIndex, null, choice, tdChoice));
  try {
    if (owner == null) {
      await b.activateMysticCodeSkill(index);
    } else {
      await b.activateSvtSkill(owner, index);
    }
    selected.check();
    return true;
  } on _IllegalChoice {
    return false;
  } on UnsupportedError {
    return false;
  } finally {
    b.delegate = previous;
  }
}

const _kAssumption = '剪枝假设：多开一个技能不会让本回合打得更差';

class _Slot {
  final int? svt; // 己方第几格；为空表示魔术礼装技能
  final int skill;
  final List<int?> targets;
  _Slot(this.svt, this.skill, this.targets);
}

class _Move {
  final _Slot slot;
  final int? target;
  final int? enemyTarget;
  final int? choice, tdChoice;
  _Move(this.slot,this.target,[this.enemyTarget,this.choice,this.tdChoice]);
  Map<String, dynamic> toJson() => {
    if (slot.svt != null) 'svt': slot.svt else 'mc': slot.skill,
    if (slot.svt != null) 'skill': slot.skill,
    if(choice!=null)'choice':choice,
    if(tdChoice!=null)'tdChoice':tdChoice,
    if (target != null) 'target': target,
    if (enemyTarget != null) 'enemyTarget': enemyTarget,
  };
}

/// 一张牌库里的卡
class _Card {
  final int id; // Laplace 的牌库编号：格子 × 5 + 第几张
  final int svt; // 己方第几格
  final int index; // 这骑的第几张卡
  final String cls; // 同种卡的标识
  final String name; // 显示用，例如“メドゥーサ Q”
  final double weight; // 只用来给手牌排序（先试弱的），不影响结果
  _Card(this.id, this.svt, this.index, this.cls, this.name, this.weight);
}

/// 出卡顺序里的一项：宝具（np）或一种指令卡（cls）
class _Pick {
  final int? np;
  final String? cls;
  const _Pick.np(int this.np) : cls = null;
  const _Pick.card(String this.cls) : np = null;
  String get key => np != null ? 'N$np' : 'C$cls';
}

/// 会让己方从者死亡（主动退场、献祭）的效果
bool _killsOwnSide(Iterable<BaseFunction> funcs) => funcs.any(
  (f) =>
      (f.funcType == FuncType.instantDeath || f.funcType == FuncType.forceInstantDeath) &&
      (f.funcTargetType == FuncTargetType.self || f.funcTargetType.isAlly),
);

/// 宝具是否造成伤害
bool _dealsDamage(BaseTd? td) => td != null && td.functions.any((f) => f.funcType.name.startsWith('damageNp'));

int _choose(int n, int k) {
  if (k < 0 || k > n) return 0;
  int r = 1;
  for (int i = 0; i < k; i++) {
    r = r * (n - i) ~/ (i + 1);
  }
  return r;
}

/// 验证入口：先试只用宝具，不行再逐手牌验证。
class TeamVerifier {
  final BattleData battle;
  final Duration budget;

  /// 第二步在首回合有手牌过不去时，是否继续算完全部手牌（给出能过的比例）。自动组队时关掉，省时间。
  final bool coverage;

  /// 只做第一步（只用宝具），找不到就停：用来快速筛选大量队伍。筛掉的不等于证明打不过（kind 为 screenOnly）。
  final bool screen;
  final Stopwatch _clock = Stopwatch();
  bool _timedOut = false;

  int simulations = 0;
  int skillActivations = 0;
  int prunedByBound = 0;
  int prunedByMemo = 0;
  bool _usedBound = false;

  // 诊断：打到的最远一面，以及那一面敌人剩余 HP 合计的最小值
  int _deepestWave = 0;
  int? _leastHpLeft;
  // 最后一面未清场时，保存最接近清场的合法操作前缀。
  // 仅供手牌求解器尝试。即使剩余 HP 为零也不能直接认定通关。
  int? _finishHp;
  List<Map<String, dynamic>>? _finishHint;

  final Future<BattleData> Function() freshBattle;
  TeamVerifier(
    this.battle, {
    required this.freshBattle,
    this.budget = const Duration(minutes: 2),
    this.coverage = true,
    this.screen = false,
  });

  late final int _waves = battle.niceQuest?.stages.map((e) => e.wave).fold<int>(0, (a, b) => a > b ? a : b) ?? 0;

  bool get _outOfTime {
    if (_clock.elapsed > budget) _timedOut = true;
    return _timedOut;
  }

  Future<Map<String, dynamic>> run({Object? hintPlan, bool hintOnly = false, bool quick = false, bool fastTrial = false}) async {
    _clock.start();
    final out = <String, dynamic>{'hintHit': false, 'replayVerified': false};
    String status;
    try {
      // 第一步：只用宝具
      final np = _NpOnly(this);
      // 提示只提供操作。始终从本次输入重新开局，忽略旧的伤害及通关结果。
      if (fastTrial && _waves != 1) {
        return {
          'status': 'notFound',
          'kind': 'fastTrial',
          'note': '快速尝试仅用于一面战，尚未验证',
          ...out,
          'waves': _waves,
          'simulations': 0,
          'skillActivations': 0,
          'ms': _clock.elapsedMilliseconds,
        };
      }
      var plan = _WavePlan.parse(hintPlan);
      List<Map<String, dynamic>>? verified;
      if (plan != null && !_outOfTime) {
        try {
          verified = await np.verifyFresh(plan);
        } catch (_) {
          // 换队、换礼装或换技能版本后，旧打法可能已不适用。
          // 提示在独立战斗中执行，失败不会污染正常搜索。
        }
        if (verified == null) plan = null;
      } else {
        plan = null;
      }
      final hintHit = verified != null;
      if (!hintOnly) plan ??= fastTrial ? await np.fastTrial() : await np.solve();
      if (plan != null) {
        if (!hintOnly && !quick && !fastTrial) {
          final shorter = await np.minimize(plan);
          verified = await np.verifyFresh(shorter) ?? verified;
        }
        verified ??= await np.verifyFresh(plan);
        if (verified == null) {
          throw StateError('宝具打法未通过完整重放：${np.lastReplayFailure}');
        }
        status = 'pass';
        out['kind'] = 'npOnly';
        out['handIndependent'] = true;
        out['plan'] = verified;
        out['replayVerified'] = true;
        out['hintHit'] = hintHit;
        out['note'] = '每面都在指令卡打出前用宝具清掉，和手牌无关；第三张卡任选（连锁加成没有算进去，只会更好）';
      } else if (_timedOut) {
        status = 'timeout';
      } else if (hintOnly) {
        status = 'notFound';
        out['kind'] = 'replayOnly';
        out['note'] = '只复核指定操作，未验证其他打法';
      } else if (fastTrial) {
        status = 'notFound';
        out['kind'] = 'fastTrial';
        out['note'] = '少量候选打法未命中，仍需正常验证';
      } else if (screen) {
        status = 'notFound';
        out['kind'] = 'screenOnly';
        out['note'] = '只试了只用宝具的打法，没有逐手牌验证';
      } else {
        // 第二步：逐手牌
        final hv = _ByHand(this);
        final ok = await hv.solve();
        status = ok ? 'pass' : (_timedOut ? 'timeout' : 'notFound');
        out['kind'] = 'byHand';
        out['handIndependent'] = false;
        out.addAll(hv.report());
      }
    } catch (e) {
      status = 'error';
      out['error'] = e.toString();
    }
    return {
      'status': status,
      ...out,
      if (status == 'notFound' && _usedBound) 'assumption': _kAssumption,
      if (status != 'pass')
        'closest': {
          'wave': _deepestWave,
          if (_finishHint != null) 'finishHint': _finishHint,
          if (_leastHpLeft != null) 'enemyHpLeft': _leastHpLeft,
          if (fastTrial && _deepestWave == 0) ...{
            'wave': 1,
            'noAttack': true,
            'enemyHpLeft': battle.nonnullEnemies.fold<int>(0, (n, e) => n + max(0, e.hp)),
          },
        },
      'waves': _waves,
      'simulations': simulations,
      'skillActivations': skillActivations,
      'prunedByBound': prunedByBound,
      'prunedByMemo': prunedByMemo,
      'ms': _clock.elapsedMilliseconds,
    };
  }

  // ---------- 两步共用 ----------

  /// 状态指纹：双方每个单位的 HP、NP、技能冷却、全部状态（含次数、回合、数值），场地状态，魔术礼装冷却，暴击星，面数和回合数。
  String signature() {
    final sb = StringBuffer('w${battle.waveCount}t${battle.turnCount}s${battle.criticalStars.toStringAsFixed(3)}|');
    void unit(BattleServantData? s) {
      if (s == null) {
        sb.write('_|');
        return;
      }
      sb.write('${s.niceSvt?.id ?? s.niceEnemy?.svt.id}:${s.hp}:${s.np}:');
      for (final si in s.skillInfoList) {
        sb.write('${si.chargeTurn},');
      }
      for (final b in s.battleBuff.getAllBuffs()) {
        sb.write('${b.buff.id}/${b.count}/${b.logicTurn}/${b.param}/${b.vals.Value}/${b.vals.Value2};');
      }
      sb.write('|');
    }

    battle.onFieldAllyServants.forEach(unit);
    battle.backupAllyServants.forEach(unit);
    battle.onFieldEnemies.forEach(unit);
    battle.backupEnemies.forEach(unit);
    for (final m in battle.masterSkillInfo) {
      sb.write('${m.chargeTurn},');
    }
    for (final b in battle.fieldBuffs) {
      sb.write('${b.buff.id}/${b.count}/${b.logicTurn};');
    }
    return sb.toString();
  }

  List<_Slot> availableSlots({bool allTargets = false, bool actualDeparture = false}) {
    final alive = [
      for (int i = 0; i < battle.onFieldAllyServants.length; i++)
        if (battle.onFieldAllyServants[i]?.canAttack() == true) i,
    ];
    final damagers = [
      for (final i in alive)
        if (_dealsDamage(battle.onFieldAllyServants[i]!.getCurrentNP())) i,
    ];
    final targets = allTargets
        ? [for (int i = 0; i < battle.onFieldAllyServants.length; i++) if (battle.onFieldAllyServants[i] != null) i]
        : damagers.isNotEmpty ? damagers : alive;
    // 选目标看所有分支和选项的效果（skill_effects.dart）。按“选自己 / 选别人”分支的技能，自己和队友都要试。
    List<int?> targetsFor(BattleSkillInfoData info, int? owner) {
      final skill = info.skill!;
      if (skill.script?.branchesOnTargetNp == true) return allTargets ? targets : alive;
      if (owner != null && branchesOnSelfTarget(skill)) return ({owner, ...targets}.toList()..sort());
      return needsAllyTarget(skill, info.skillLv) ? targets : [null];
    }

    final slots = <_Slot>[];
    for (int i = 0; i < battle.onFieldAllyServants.length; i++) {
      final svt = battle.onFieldAllyServants[i];
      if (svt == null || !svt.canAttack()) continue;
      for (int j = 0; j < svt.skillInfoList.length; j++) {
        final info = svt.skillInfoList[j];
        final skill = info.skill;
        if (skill == null || info.chargeTurn > 0) continue;
        // 原版选技能界面另检查单槽禁用，技能编号从 1 开始。
        if (!battle.canUseSvtSkillIgnoreCoolDown(i, j) || svt.isDonotSkillSelect(j + 1)) continue;
        final fs = anySkillFunctions(skill, info.skillLv);
        if (!actualDeparture && _killsOwnSide(fs)) continue;
        if (fs.any((f) => f.funcType == FuncType.replaceMember)) continue;
        slots.add(_Slot(i, j, targetsFor(info, i)));
      }
    }
    for (int k = 0; k < battle.masterSkillInfo.length; k++) {
      final info = battle.masterSkillInfo[k];
      final skill = info.skill;
      if (skill == null || info.chargeTurn > 0) continue;
      if (!battle.canUseMysticCodeSkillIgnoreCoolDown(k)) continue;
      final fs = anySkillFunctions(skill, info.skillLv);
      if (fs.any((f) => f.funcType == FuncType.replaceMember)) continue;
      if (!actualDeparture && _killsOwnSide(fs)) continue;
      slots.add(_Slot(null, k, targetsFor(info, null)));
    }
    return slots;
  }

  /// 保存当前状态，返回保存前撤销栈的深度。
  /// 注意：Laplace 每开一个技能、每打一回合都会自己往撤销栈里压一份（给界面的“撤销”用），
  /// 所以不能“压一次、弹一次”，要一直弹到栈回到保存前的深度，最后弹出的才是这里保存的状态。
  /// （2026-12-06 发现：只弹一次会恢复到错误的状态，回溯后技能没有真正撤销。）
  int save() {
    final depth = battle.snapshots.length;
    battle.pushSnapshot();
    return depth;
  }

  void restore(int depth) {
    while (battle.snapshots.length > depth) {
      battle.popSnapshot();
    }
  }

  // 逐步按当前战斗重新判断技能、冷却、目标及禁用动作，不能信任旧队伍的槽位。
  bool canUse(_Move m,{bool actualDeparture=false}) =>
      (m.enemyTarget == null || aliveEnemies().contains(m.enemyTarget)) && availableSlots(allTargets: true,actualDeparture:actualDeparture).any(
    (slot) => slot.svt == m.slot.svt && slot.skill == m.slot.skill && slot.targets.contains(m.target),
  );

  Future<void> apply(_Move m) async {
    skillActivations++;
    if (m.enemyTarget != null) battle.enemyTargetIndex = m.enemyTarget!;
    if (m.target != null) battle.playerTargetIndex = m.target!;
    if (m.slot.svt != null) {
      await battle.activateSvtSkill(m.slot.svt!, m.slot.skill);
    } else {
      await battle.activateMysticCodeSkill(m.slot.skill);
    }
  }

  /// 能放的宝具（满 NP、没被封、不会让己方死亡）
  List<int> readyNps({bool actualDeparture=false}) => [
    for (int i = 0; i < battle.onFieldAllyServants.length; i++)
      if (battle.onFieldAllyServants[i] case final svt?
          when svt.canSelectNP(battle) && (actualDeparture || !_killsOwnSide(svt.getCurrentNP()?.functions ?? const [])))
        i,
  ];

  List<int> aliveEnemies() => [
    for (int i = 0; i < battle.onFieldEnemies.length; i++)
      if (battle.onFieldEnemies[i] != null) i,
  ];

  /// 出卡后记录诊断信息，返回是否清面
  bool afterAttack(int wave) {
    simulations++;
    final cleared = battle.clearedBeforeEnemyTurn && !battle.allyDeparted && (battle.waveCount > wave || battle.isBattleWin);
    if (!cleared) {
      final left = battle.onFieldEnemies.fold<int>(0, (a, e) => a + (e == null ? 0 : max(e.hp, 0)));
      if (wave > _deepestWave || (wave == _deepestWave && (_leastHpLeft == null || left < _leastHpLeft!))) {
        _deepestWave = wave;
        _leastHpLeft = left;
      }
    } else if (wave > _deepestWave) {
      _deepestWave = wave;
      _leastHpLeft = null;
    }
    return cleared;
  }

  /// 选技能：从 slots[from..] 里再选 left 个（每个技能试允许的目标），选好后调用 leaf。
  /// 同一面里得到相同状态的组合只交给 leaf 一次。
  Future<bool> chooseSkills(
    List<_Slot> slots,
    int from,
    int left,
    List<_Move> chosen,
    Set<String> seen,
    Future<bool> Function(List<_Move> skills, String sig) leaf,
  ) async {
    if (_outOfTime) return false;
    if (left == 0) {
      final sig = signature();
      if (!seen.add(sig)) return false;
      return leaf(chosen, sig);
    }
    for (int i = from; i <= slots.length - left; i++) {
      for (final t in slots[i].targets) {
        final m = _Move(slots[i], t);
        final saved0 = save();
        await apply(m);
        chosen.add(m);
        final ok = await chooseSkills(slots, i + 1, left - 1, chosen, seen, leaf);
        chosen.removeLast();
        restore(saved0);
        if (ok) return true;
        if (_outOfTime) return false;
      }
    }
    return false;
  }

  static List<List<T>> permutations<T>(List<T> xs) {
    if (xs.length <= 1) return [List.of(xs)];
    final out = <List<T>>[];
    for (int i = 0; i < xs.length; i++) {
      final rest = [...xs.sublist(0, i), ...xs.sublist(i + 1)];
      for (final p in permutations(rest)) {
        out.add([xs[i], ...p]);
      }
    }
    return out;
  }
}

// ---------- 第一步：只用宝具 ----------

class _NpOnly {
  final TeamVerifier v;
  _NpOnly(this.v);
  BattleData get battle => v.battle;

  final Set<String> _dead = {};
  final List<_WavePlan> _plan = [];
  List<_WavePlan>? _found;

  Future<List<_WavePlan>?> solve() async {
    await _solveWave();
    return _found;
  }

  // 只构造一面战的少量候选。失败没有排除力，成功仍须从输入重新开局验证。
  // 共同的无目标技能只执行一次，分支仅改变单体技能目标和宝具顺序。
  Future<List<_WavePlan>?> fastTrial() async {
    final prefix = <_Move>[];
    final used = <(int?, int)>{};
    final root = v.save();
    try {
      // 每次重新查询当前可用技能。技能可能解除封印或改变后续目标。
      while (!v._outOfTime) {
        final next = v
            .availableSlots()
            .where((s) => s.targets.contains(null) && !used.contains((s.svt, s.skill)))
            .firstOrNull;
        if (next == null) break;
        used.add((next.svt, next.skill));
        final move = _Move(next, null);
        final depth = battle.snapshots.length;
        await v.apply(move);
        if (battle.snapshots.length > depth) prefix.add(move);
      }
      bool damage(int i) => _dealsDamage(battle.onFieldAllyServants[i]?.getCurrentNP());
      int charge(int i) => battle.onFieldAllyServants[i]!.np;
      final leads =
          [
            for (int i = 0; i < battle.onFieldAllyServants.length; i++)
              if (damage(i)) i,
          ]..sort((a, b) {
            final ready = (charge(b) >= 10000 ? 1 : 0) - (charge(a) >= 10000 ? 1 : 0);
            return ready != 0
                ? ready
                : battle.onFieldAllyServants[b]!.atk.compareTo(battle.onFieldAllyServants[a]!.atk);
          });
      final attempted = <String>{};
      for (final lead in leads) {
        if (v._outOfTime) break;
        final saved = v.save();
        try {
          final moves = List.of(prefix);
          final tried = {...used};
          while (!v._outOfTime) {
            final slot = v.availableSlots().where((s) => !tried.contains((s.svt, s.skill))).firstOrNull;
            if (slot == null) break;
            tried.add((slot.svt, slot.skill));
            int? target;
            if (!slot.targets.contains(null)) {
              target = slot.targets.contains(lead) ? lead : slot.targets.first;
              final info = slot.svt == null
                  ? battle.masterSkillInfo[slot.skill]
                  : battle.onFieldAllyServants[slot.svt!]!.skillInfoList[slot.skill];
              final charges = anySkillFunctions(info.skill!, info.skillLv).any(
                (f) => f.funcTargetType.needNormalOneTarget && f.funcType.name.startsWith('gainNp'),
              );
              // 主输出已蓄满时，把单体充能交给离满槽最近的另一名输出。
              if (charges && charge(target!) >= 10000) {
                final others = slot.targets.whereType<int>().where((i) => damage(i) && charge(i) < 10000).toList()
                  ..sort((a, b) => charge(b).compareTo(charge(a)));
                if (others.isNotEmpty) target = others.first;
              }
            }
            final move = _Move(slot, target);
            final depth = battle.snapshots.length;
            await v.apply(move);
            if (battle.snapshots.length > depth) moves.add(move);
          }
          final ready = v.readyNps();
          final hits = ready.where(damage).toList();
          if (hits.isEmpty) continue;
          if (hits.remove(lead)) hits.add(lead);
          final support = ready.where((i) => !damage(i)).toList();
          final orders = [
            [...support, ...hits],
            [...support, ...hits.reversed],
            hits,
          ];
          for (final order in orders) {
            if (!attempted.add('${moves.map((m) => m.toJson()).toList()}|$order')) continue;
            if (await _tryOrder(moves, order, recurse: true)) return _found;
            if (v._outOfTime) return null;
          }
        } finally {
          v.restore(saved);
        }
      }
      return null;
    } finally {
      v.restore(root);
    }
  }

  Future<bool> _solveWave() async {
    if (v._outOfTime) return false;
    final sig = v.signature();
    if (_dead.contains(sig)) {
      v.prunedByMemo++;
      return false;
    }
    final last = battle.waveCount >= v._waves;
    final slots = v.availableSlots();
    final seen = <String>{};
    v._usedBound = true;
    final boundOk = await v.chooseSkills(slots, 0, slots.length, [], seen, (s, _) => _tryNps(s, recurse: last));
    if (last) {
      if (!boundOk && !v._timedOut) _dead.add(sig);
      return boundOk;
    }
    if (!boundOk) {
      if (!v._timedOut) {
        v.prunedByBound++;
        _dead.add(sig);
      }
      return false;
    }
    seen.clear();
    for (int k = 0; k <= slots.length; k++) {
      if (await v.chooseSkills(slots, 0, k, [], seen, (s, _) => _tryNps(s, recurse: true))) return true;
      if (v._outOfTime) return false;
    }
    if (!v._timedOut) _dead.add(sig);
    return false;
  }

  Future<bool> _tryNps(List<_Move> skills, {required bool recurse}) async {
    final ready = v.readyNps();
    if (!ready.any((i) => _dealsDamage(battle.onFieldAllyServants[i]!.getCurrentNP()))) return false;
    final orders = <List<int>>[];
    for (int mask = (1 << ready.length) - 1; mask > 0; mask--) {
      final subset = [
        for (int b = 0; b < ready.length; b++)
          if (mask & (1 << b) != 0) ready[b],
      ];
      if (!subset.any((i) => _dealsDamage(battle.onFieldAllyServants[i]!.getCurrentNP()))) continue;
      orders.addAll(TeamVerifier.permutations(subset));
    }
    orders.sort((a, b) => b.length - a.length); // 先试放得多的
    for (final order in orders) {
      if (await _tryOrder(skills, order, recurse: recurse)) return true;
      if (v._timedOut) return false;
    }
    return false;
  }

  Future<bool> _tryOrder(List<_Move> skills, List<int> order, {required bool recurse}) async {
    final singleTarget = order.any(
      (i) => battle.onFieldAllyServants[i]!.getCurrentNP()!.functions.any(
        (f) => f.funcTargetType == FuncTargetType.enemy && f.funcType.name.startsWith('damageNp'),
      ),
    );
    for (final target in singleTarget ? v.aliveEnemies() : [battle.enemyTargetIndex]) {
      if (v._outOfTime) return false;
      final wave = battle.waveCount;
      final saved1 = v.save();
      battle.enemyTargetIndex = target;
      await battle.playerTurn([
        for (final i in order)
          CombatAction(battle.onFieldAllyServants[i]!, battle.onFieldAllyServants[i]!.getNPCard()!),
      ]);
      final cleared = v.afterAttack(wave);
      if (!cleared && wave == v._waves && _plan.length == wave - 1 &&
          order.isNotEmpty && (order.length < 3 || v._waves == 1) && !battle.allyDeparted) {
        final hp = battle.onFieldEnemies.fold<int>(0, (a, e) => a + (e == null ? 0 : max(e.hp, 0)));
        if (v._finishHp == null || hp < v._finishHp!) {
          v._finishHp = hp;
          v._finishHint = [
            for (final prev in _plan) prev.toJson(),
            _WavePlan(wave, skills, order, singleTarget ? target : null).toJson(),
          ];
        }
      }
      bool ok = false;
      if (cleared) {
        if (!recurse) {
          ok = true;
        } else {
          _plan.add(_WavePlan(wave, List.of(skills), order, singleTarget ? target : null));
          ok = battle.isBattleWin || await _solveWave();
          if (ok) _found ??= List.of(_plan);
          _plan.removeLast();
        }
      }
      v.restore(saved1);
      if (ok) return true;
    }
    return false;
  }

  /// 逐个去掉用不着的技能（从后往前），每去掉一个都从开局重放整套打法，仍然每面都清得掉才保留。
  Future<List<_WavePlan>> minimize(List<_WavePlan> plan) async {
    var cur = [for (final w in plan) w.copy()];
    for (int wi = cur.length - 1; wi >= 0; wi--) {
      for (int si = cur[wi].skills.length - 1; si >= 0; si--) {
        if (v._outOfTime) break;
        final trial = [for (final w in cur) w.copy()];
        trial[wi].skills.removeAt(si);
        if (await _replay(trial, null)) cur = trial;
      }
    }
    return cur;
  }

  // 搜索和精简会反复撤销。最终证据必须来自独立开局，失败时丢弃整个前缀。
  Future<List<Map<String, dynamic>>?> verifyFresh(List<_WavePlan> plan) async {
    final clean = TeamVerifier(await v.freshBattle(), freshBattle: v.freshBattle);
    final replay = _NpOnly(clean);
    final out = <Map<String, dynamic>>[];
    try {
      if (await replay._replay(plan, out) && out.length == v._waves) return out;
      lastReplayFailure = replay.lastReplayFailure;
      return null;
    } finally {
      v.simulations += clean.simulations;
      v.skillActivations += clean.skillActivations;
    }
  }

  String? lastReplayFailure;
  bool _fail(String why) {
    lastReplayFailure = why;
    return false;
  }

  /// 从当前状态（开局）重放；out 不为空时记下每面打完的 NP 和星
  Future<bool> _replay(List<_WavePlan> plan, List<Map<String, dynamic>>? out) async {
    if (plan.isEmpty || plan.length != v._waves) return _fail('面数不符');
    final saved2 = v.save();
    try {
      for (final w in plan) {
        if (battle.isBattleFinished || battle.totalTurnCount != w.wave) return _fail('未按每回合一面执行');
        if (battle.waveCount != w.wave) return _fail("wave ${battle.waveCount} != ${w.wave}");
        for (final m in w.skills) {
          if (!v.canUse(m)) return _fail("canUse ${m.toJson()}");
          final depth = battle.snapshots.length;
          await v.apply(m);
          if (battle.snapshots.length <= depth) return _fail('技能取消或未执行');
        }
        // 这个入口只执行宝具，不能把空列表当作一回合。普通卡必须交给手牌验证。
        if (w.nps.isEmpty) return _fail('无宝具面请使用 certifyHands 或 replayHands 复核三张普通卡');
        if (w.nps.length > 3 || w.nps.toSet().length != w.nps.length) {
          return _fail('宝具数量或顺序无效');
        }
        final ready = v.readyNps();
        if (!w.nps.every(ready.contains)) return _fail("nps ${w.nps} ready $ready");
        if (w.enemyTarget != null) {
          if (!v.aliveEnemies().contains(w.enemyTarget)) return _fail('敌方目标无效');
          battle.enemyTargetIndex = w.enemyTarget!;
        }
        final actions = [
          for (final i in w.nps)
            CombatAction(battle.onFieldAllyServants[i]!, battle.onFieldAllyServants[i]!.getNPCard()!),
        ];
        if (!actions.every((a) => a.isValid(battle))) return _fail('宝具不可用');
        await battle.playerTurn(actions);
        final error = battle.recorder.records.whereType<BattleErrorMessageRecord>().firstOrNull;
        if (error != null) return _fail('战斗错误：${error.message}');
        if (!v.afterAttack(w.wave)) return _fail("not cleared");
        out?.add({
          ...w.toJson(),
          'after': {
            'np': [for (final s in battle.onFieldAllyServants) s?.np],
            'stars': double.parse(battle.criticalStars.toStringAsFixed(3)),
          },
        });
      }
      return battle.isBattleWin || _fail("not win");
    } finally {
      v.restore(saved2);
    }
  }
}

class _WavePlan {
  final int wave;
  final List<_Move> skills;
  final List<int> nps;
  final int? enemyTarget;
  _WavePlan(this.wave, this.skills, this.nps, this.enemyTarget);
  // 只接受引擎输出的操作格式。after 等观测值一律重新计算。
  static List<_WavePlan>? parse(Object? raw) {
    if (raw is! List || raw.isEmpty) return null;
    final plan = <_WavePlan>[];
    for (final w in raw) {
      if (w is! Map ||
          w['wave'] is! int ||
          w['wave'] != plan.length + 1 ||
          w['skills'] is! List ||
          w['nps'] is! List ||
          (w['enemyTarget'] != null && w['enemyTarget'] is! int))
        return null;
      final moves = <_Move>[];
      for (final m in w['skills']) {
        if (m is! Map || (m['target'] != null && m['target'] is! int)) return null;
        if (m['enemyTarget'] != null && m['enemyTarget'] is! int) return null;
        final mc = m.containsKey('mc');
        if (mc
            ? (m['mc'] is! int || m.containsKey('svt') || m.containsKey('skill'))
            : (m['svt'] is! int || m['skill'] is! int))
          return null;
        moves.add(_Move(_Slot(m['svt'], mc ? m['mc'] : m['skill'], const []), m['target'], m['enemyTarget'],m['choice'],m['tdChoice']));
      }
      final nps = w['nps'] as List;
      if (nps.any((i) => i is! int)) return null;
      plan.add(_WavePlan(w['wave'], moves, nps.cast<int>(), w['enemyTarget']));
    }
    return plan;
  }

  _WavePlan copy() => _WavePlan(wave, List.of(skills), nps, enemyTarget);
  Map<String, dynamic> toJson() => {
    'wave': wave,
    'skills': [for (final m in skills) m.toJson()],
    'nps': nps,
    if (enemyTarget != null) 'enemyTarget': enemyTarget,
  };
}

// ---------- 第二步：逐手牌 ----------

class _ByHand {
  final TeamVerifier v;
  _ByHand(this.v);
  BattleData get battle => v.battle;

  late final List<_Card> _deckCards = _buildDeck();
  late final Map<int, _Card> _byId = {for (final c in _deckCards) c.id: c};
  late final List<int> _fullDeck = [for (final c in _deckCards) c.id];

  final Map<String, bool> _turnMemo = {};
  final Map<String, bool> _lastCache = {}; // 最后一面：技能后状态 | 出卡顺序 | 目标 → 是否清面

  // 首回合的统计和打法（报告用）
  int handsTotal = 0;
  int handsPassed = 0;
  double passWeight = 0; // 能过的手牌占的概率
  List<String>? failHand;
  final Map<String, Map<String, dynamic>> _strategies = {};

  List<_Card> _buildDeck() {
    final cards = <_Card>[];
    for (int i = 0; i < battle.onFieldAllyServants.length; i++) {
      final svt = battle.onFieldAllyServants[i];
      if (svt == null) continue;
      for (final c in svt.getCards()) {
        final type = CardType.isArts(c.cardType)
            ? 'A'
            : CardType.isBuster(c.cardType)
            ? 'B'
            : CardType.isQuick(c.cardType)
            ? 'Q'
            : '${c.cardType}';
        cards.add(
          _Card(
            battle.cardDeckIndex(svt, c),
            i,
            c.cardIndex,
            '$i$type${c.cardStrengthen}/${c.commandCode?.id ?? 0}',
            '${svt.lBattleName} $type',
            svt.atk * (type == 'B' ? 1.5 : (type == 'A' ? 1.0 : 0.8)),
          ),
        );
      }
    }
    return cards;
  }

  Future<bool> solve() => _solveTurn(_fullDeck, top: true);

  Map<String, dynamic> report() => {
    'hands': {'total': handsTotal, 'passed': handsPassed, 'passRate': double.parse(passWeight.toStringAsFixed(4))},
    if (failHand != null) 'failHandExample': failHand,
    if (_strategies.isNotEmpty) 'strategies': _strategies.values.toList(),
  };

  /// 牌库里按种类分组
  List<MapEntry<String, List<int>>> _classes(List<int> deck) {
    final m = <String, List<int>>{};
    for (final id in deck) {
      m.putIfAbsent(_byId[id]!.cls, () => []).add(id);
    }
    return m.entries.toList();
  }

  String _deckKey(List<int> deck) {
    final cls = _classes(deck)..sort((a, b) => a.key.compareTo(b.key));
    return cls.map((e) => '${e.key}x${e.value.length}').join(',');
  }

  /// 枚举手牌：每种卡取几张，合计 5 张（牌库不足 5 张就全拿）。返回 (手牌里的卡, 概率)。
  List<(List<int>, double)> _hands(List<int> deck) {
    final cls = _classes(deck);
    final size = min(5, deck.length);
    final total = _choose(deck.length, size);
    final out = <(List<int>, double)>[];
    void rec(int i, int left, List<int> hand, int ways) {
      if (left == 0) {
        out.add((List.of(hand), ways / total));
        return;
      }
      if (i >= cls.length) return;
      final ids = cls[i].value;
      for (int k = min(left, ids.length); k >= 0; k--) {
        hand.addAll(ids.take(k));
        rec(i + 1, left - k, hand, ways * _choose(ids.length, k));
        hand.length -= k;
      }
    }

    rec(0, size, [], 1);
    // 弱的手牌排在前面（粗略估计：ATK × 颜色系数之和），失败的队伍能更早被判定
    double strength((List<int>, double) h) => h.$1.fold(0.0, (a, id) => a + _byId[id]!.weight);
    out.sort((a, b) => strength(a).compareTo(strength(b)));
    return out;
  }

  /// 当前这一回合（这一面的开始）。deck 是还没发出的牌。所有可能的手牌都要过。
  Future<bool> _solveTurn(List<int> deck, {required bool top}) async {
    if (v._outOfTime) return false;
    final key = '${v.signature()}#${_deckKey(deck)}';
    final memo = _turnMemo[key];
    if (memo != null) {
      v.prunedByMemo++;
      return memo;
    }
    final last = battle.waveCount >= v._waves;
    final hands = _hands(deck);
    if (top) handsTotal = hands.length;
    bool all = true;

    if (last) {
      final uncovered = <int>{for (int i = 0; i < hands.length; i++) i};
      final slots = v.availableSlots();
      v._usedBound = true;
      // 先拿最弱的几手牌单独试：过不去就能马上判定整队不行（不需要知道能过的比例时就此停下）
      for (int hi = 0; hi < min(3, hands.length); hi++) {
        bool covered = false;
        await v.chooseSkills(slots, 0, slots.length, [], <String>{}, (skills, sig) async {
          final hit = await _tryAttacks(hands[hi].$1, deck, skills, sig, last: true, recurse: false);
          if (hit != null) {
            covered = true;
            uncovered.remove(hi);
            if (top) {
              handsPassed++;
              passWeight += hands[hi].$2;
              _record(skills, hit, hands[hi].$2);
            }
          }
          return covered;
        });
        if (v._timedOut) return false;
        if (!covered) {
          if (top) failHand ??= [for (final id in hands[hi].$1) _byId[id]!.name];
          if (!top || !v.coverage) {
            _turnMemo[key] = false;
            return false;
          }
        }
      }
      // 其余的手牌：先列出技能后的各种状态，再看每种手牌能不能在其中某个状态下打过（同一出卡顺序只模拟一次）
      await v.chooseSkills(slots, 0, slots.length, [], <String>{}, (skills, sig) async {
        for (final hi in uncovered.toList()) {
          final hit = await _tryAttacks(hands[hi].$1, deck, skills, sig, last: true, recurse: false);
          if (hit != null) {
            uncovered.remove(hi);
            if (top) {
              handsPassed++;
              passWeight += hands[hi].$2;
              _record(skills, hit, hands[hi].$2);
            }
          }
          if (v._outOfTime) return true;
        }
        return uncovered.isEmpty;
      });
      if (v._timedOut) return false;
      all = uncovered.isEmpty;
      if (!all && top) failHand ??= [for (final id in hands[uncovered.first].$1) _byId[id]!.name];
    } else {
      for (final (hand, weight) in hands) {
        final ok = await _solveHand(hand, deck, top: top);
        if (v._timedOut) return false;
        if (ok) {
          if (top) {
            handsPassed++;
            passWeight += weight;
          }
        } else {
          all = false;
          if (top) failHand ??= [for (final id in hand) _byId[id]!.name];
          if (!top || !v.coverage) break;
        }
      }
    }
    if (!v._timedOut) _turnMemo[key] = all;
    return all;
  }

  /// 不是最后一面：看到手牌后选技能（上界检查，再从少到多），再选出卡。
  Future<bool> _solveHand(List<int> hand, List<int> deck, {required bool top}) async {
    final slots = v.availableSlots();
    final seen = <String>{};
    v._usedBound = true;
    final bound = await v.chooseSkills(
      slots,
      0,
      slots.length,
      [],
      seen,
      (s, sig) async => await _tryAttacks(hand, deck, s, sig, last: false, recurse: false) != null,
    );
    if (!bound) {
      if (!v._timedOut) v.prunedByBound++;
      return false;
    }
    seen.clear();
    for (int k = 0; k <= slots.length; k++) {
      final ok = await v.chooseSkills(slots, 0, k, [], seen, (s, sig) async {
        final hit = await _tryAttacks(hand, deck, s, sig, last: false, recurse: true);
        if (hit != null && top) _record(s, hit, 0);
        return hit != null;
      });
      if (ok) return true;
      if (v._outOfTime) return false;
    }
    return false;
  }

  /// 在技能已经开好的状态下，用这手牌出三张卡（宝具 + 指令卡）。能清面（recurse 时还要后面全过）就返回所用的出卡描述。
  Future<Map<String, dynamic>?> _tryAttacks(
    List<int> hand,
    List<int> deck,
    List<_Move> skills,
    String postSig, {
    required bool last,
    required bool recurse,
  }) async {
    final ready = v.readyNps();
    // 手牌里能用的卡，按种类
    final avail = <String, int>{};
    for (final id in hand) {
      final c = _byId[id]!;
      final svt = battle.onFieldAllyServants[c.svt];
      if (svt == null || !svt.canAttack()) continue;
      avail[c.cls] = (avail[c.cls] ?? 0) + 1;
    }
    final nCards = min(3, ready.length + avail.values.fold<int>(0, (a, b) => a + b));
    if (nCards == 0) return null;

    // 生成出卡顺序：宝具多的先试
    final seqs = <List<_Pick>>[];
    final seqKeys = <String>{};
    for (int s = min(3, ready.length); s >= 0; s--) {
      final faces = nCards - s;
      if (faces < 0) continue;
      for (final npSet in _subsets(ready, s)) {
        for (final faceSet in _multisets(avail, faces)) {
          final items = [for (final i in npSet) _Pick.np(i), for (final c in faceSet) _Pick.card(c)];
          for (final p in TeamVerifier.permutations(items)) {
            final k = p.map((e) => e.key).join(' ');
            if (seqKeys.add(k)) seqs.add(p);
          }
        }
      }
    }

    final stars = battle.criticalStars;
    for (final seq in seqs) {
      final hasFace = seq.any((p) => p.cls != null);
      final singleTarget =
          hasFace ||
          seq.any(
            (p) =>
                p.np != null &&
                battle.onFieldAllyServants[p.np!]!.getCurrentNP()!.functions.any(
                  (f) => f.funcTargetType == FuncTargetType.enemy && f.funcType.name.startsWith('damageNp'),
                ),
          );
      final targets = singleTarget ? v.aliveEnemies() : [battle.enemyTargetIndex];
      for (final target in targets) {
        if (v._outOfTime) return null;
        final seqKey = seq.map((e) => e.key).join(' ');
        final cacheKey = '$postSig|$seqKey|$target';
        if (last && _lastCache.containsKey(cacheKey)) {
          if (_lastCache[cacheKey]!) return _describe(seq, target, hand);
          continue;
        }
        final wave = battle.waveCount;
        final saved3 = v.save();
        battle.enemyTargetIndex = target;
        // 同种卡用手牌里不同的那几张
        final used = <String, int>{};
        final actions = <CombatAction>[];
        for (final p in seq) {
          if (p.np != null) {
            final svt = battle.onFieldAllyServants[p.np!]!;
            actions.add(CombatAction(svt, svt.getNPCard()!));
          } else {
            final ids = [
              for (final id in hand)
                if (_byId[id]!.cls == p.cls) id,
            ];
            final c = _byId[ids[used[p.cls!] ?? 0]]!;
            used[p.cls!] = (used[p.cls!] ?? 0) + 1;
            final svt = battle.onFieldAllyServants[c.svt]!;
            final card = svt.getCards()[c.index];
            card.critical = stars >= 50; // v7：模拟星数达到 50 才按暴击算
            actions.add(CombatAction(svt, card));
          }
        }
        await battle.playerTurn(actions);
        final cleared = v.afterAttack(wave);
        if (last) _lastCache[cacheKey] = cleared;
        bool ok = false;
        if (cleared) {
          if (!recurse || battle.isBattleWin) {
            ok = true;
          } else {
            // 发出的 5 张都移走；Laplace 在一轮发完后会重新洗牌（cardDealt 回到 5）
            final next = battle.cardDealt == 5
                ? _fullDeck
                : [
                    for (final id in deck)
                      if (!hand.contains(id)) id,
                  ];
            ok = await _solveTurn(next, top: false);
          }
        }
        v.restore(saved3);
        if (ok) return _describe(seq, target, hand);
      }
    }
    return null;
  }

  Map<String, dynamic> _describe(List<_Pick> seq, int target, List<int> hand) => {
    'cards': [
      for (final p in seq)
        if (p.np != null) {'np': p.np} else {'card': _byId[hand.firstWhere((id) => _byId[id]!.cls == p.cls)]!.name},
    ],
    'enemyTarget': target,
  };

  /// 首回合的打法：相同的技能和出卡合并，记下覆盖了多少手牌
  void _record(List<_Move> skills, Map<String, dynamic> hit, double weight) {
    final skillJson = [for (final m in skills) m.toJson()];
    final key = '$skillJson|${hit['cards']}|${hit['enemyTarget']}';
    final s = _strategies.putIfAbsent(key, () => {'skills': skillJson, ...hit, 'hands': 0, 'weight': 0.0});
    s['hands'] = (s['hands'] as int) + 1;
    s['weight'] = double.parse(((s['weight'] as double) + weight).toStringAsFixed(4));
  }

  static Iterable<List<int>> _subsets(List<int> xs, int k) sync* {
    if (k == 0) {
      yield [];
      return;
    }
    for (int i = 0; i <= xs.length - k; i++) {
      for (final rest in _subsets(xs.sublist(i + 1), k - 1)) {
        yield [xs[i], ...rest];
      }
    }
  }

  /// 从各种卡（种类 → 张数）里取 k 张的所有组合（同种不分）
  static List<List<String>> _multisets(Map<String, int> avail, int k) {
    final keys = avail.keys.toList();
    final out = <List<String>>[];
    void rec(int i, int left, List<String> cur) {
      if (left == 0) {
        out.add(List.of(cur));
        return;
      }
      if (i >= keys.length) return;
      for (int n = min(left, avail[keys[i]]!); n >= 0; n--) {
        cur.addAll(List.filled(n, keys[i]));
        rec(i + 1, left - n, cur);
        cur.length -= n;
      }
    }

    rec(0, k, []);
    return out;
  }
}
