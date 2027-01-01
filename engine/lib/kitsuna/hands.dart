// This file is part of the Kitsuna headless engine (AGPL-3.0).
part of 'verifier.dart';

// 发牌节点按实体手牌的组合数加权。看到牌后才选一次操作，再进入下一发牌节点。
// 分数用有理数计算，95% 的边界不依赖浮点舍入。
typedef _J = Map<String, dynamic>;
_J _obj(Object? x) => (x as Map).cast<String, dynamic>();

class _Prob {
  final BigInt n, d;
  _Prob._(this.n, this.d);
  factory _Prob(BigInt n, BigInt d) {
    if (d <= BigInt.zero || n < BigInt.zero) throw FormatException('无效概率');
    final g = n.gcd(d);
    return _Prob._(n ~/ g, d ~/ g);
  }
  static final zero = _Prob._(BigInt.zero, BigInt.one),
      one = _Prob._(BigInt.one, BigInt.one);
  factory _Prob.read(Object? x) => x == null
      ? zero
      : _Prob(BigInt.parse((x as List)[0]), BigInt.parse(x[1]));
  List<String> get json => [n.toString(), d.toString()];
  _Prob operator +(_Prob o) => _Prob(n * o.d + d * o.n, d * o.d);
  _Prob weight(int a, int b) => _Prob(n * BigInt.from(a), d * BigInt.from(b));
  bool better(_Prob o) => n * o.d > d * o.n;
  bool reaches(int p) => n * BigInt.from(100) >= d * BigInt.from(p);
  double get percent => 100 * n.toDouble() / d.toDouble();
}

class _YieldHands implements Exception {}

class _BlockedMove implements Exception {}

class _Departed implements Exception {}

class _Deal {
  final List<int> hand;
  final int ways;
  _Deal(this.hand, this.ways);
}

class _Draw {
  final List<int> deck;
  final bool forced, reset;
  _Draw(this.deck, {this.forced = false, this.reset = false});
}

class _HandRules {
  final int all, focus, coverage;
  _HandRules(Map o)
    : all = o['critAll'] ?? 42,
      focus = o['critFocus'] ?? 25,
      coverage = o['coverage'] ?? 100 {
    if (focus < 0 || focus > all || all > 50 || ![95, 100].contains(coverage))
      throw FormatException('暴击阈值或覆盖率无效');
  }
}

// 只取实际五张牌之间有区分作用的净集星。临界名次并列时整组不算。
Set<int> concentratedCards(
  Map<int, int> boosts,
  int stars,
  int all,
  int focus,
) {
  if (stars >= all) return boosts.keys.toSet();
  if (stars < focus || boosts.isEmpty) return {};
  final floor = max(0, boosts.values.reduce(min));
  final groups = <int, Set<int>>{};
  for (final e in boosts.entries)
    if (e.value > floor) (groups[e.value] ??= {}).add(e.key);
  final out = <int>{};
  for (final k in groups.keys.toList()..sort((a, b) => b.compareTo(a))) {
    if (out.length + groups[k]!.length > stars ~/ 10) break;
    out.addAll(groups[k]!);
  }
  return out;
}

// 对直接可选的技能，完整枚举原版按钮，并在 Laplace 实际请求选择时检查
// 当时条件。未建模的间接选择、额外选择及随机分支只留下未决上界。
class _SplitDraw implements Exception {
  const _SplitDraw();
  @override
  String toString() => '技能触发换牌，需在新手牌节点继续';
}

class _IllegalChoice implements Exception {}

class _Decisions {
  final BattleData b;
  final _Move? move;
  Object? error;
  bool usedButton = false, usedTd = false;
  _Decisions(this.b, [this.move]) {
    final expected = move == null ? null : info(b, move!);
    final d = BattleDelegate();
    d.skillActSelect = (actor) async {
      final m = move;
      if (m == null || usedButton || !identical(b.buttonSource, expected)) {
        error = UnsupportedError('间接或重复技能选择');
        return null;
      }
      usedButton = true;
      final list = buttons(b, m);
      final i = m.choice;
      if (list == null) {
        error = UnsupportedError('间接技能选择');
      } else if (i == null ||
          i < 0 ||
          i >= list.length ||
          !list[i].conds.any(
            (c) => BattleSkillInfoData.checkSkillScriptCondition(
              b,
              actor,
              c.cond,
              c.value,
            ),
          )) {
        error ??= _IllegalChoice();
      } else
        return i;
      return null;
    };
    d.tdTypeChange = (actor, valid) async {
      final m = move;
      if (m == null || usedTd || !offersTd(b, m)) {
        error = UnsupportedError('间接或重复宝具类型选择');
        return null;
      }
      usedTd = true;
      if (valid.length == 1 && m.tdChoice == null && info(b, m).skillScript?.branchesOnTargetNp == true) {
        return valid.single;
      }
      if (!valid.contains(m.tdChoice)) {
        error ??= _IllegalChoice();
        return null;
      }
      return m.tdChoice;
    };
    d.ptRandom = (allies) async {
      if (allies.length == 1) return allies.single;
      if (allies.isNotEmpty) error = UnsupportedError('随机己方目标');
      return null;
    };
    d.actWeight = (_) async {
      error = UnsupportedError('随机技能效果');
      return null;
    };
    d.replaceMember = (_, __) async {
      error = _IllegalChoice(); // 固定前排禁止实际换人
      return null;
    };
    b.delegate = d;
  }
  static BattleSkillInfoData info(BattleData b, _Move m) => m.slot.svt == null
      ? b.masterSkillInfo[m.slot.skill]
      : b.onFieldAllyServants[m.slot.svt!]!.skillInfoList[m.slot.skill];
  static List<SkillSelectAddInfoBtn>? buttons(BattleData b, _Move m) {
    final k = info(b, m), options = k.skillScript?.SelectAddInfo;
    if (options == null || options.isEmpty) return null;
    return options[k.skillLv - 1].btn;
  }

  static bool offersTd(BattleData b, _Move m) {
    final k = info(b, m);
    return anySkillFunctions(k.skill!, k.skillLv).any((f) => f.buffs.any((x) => x.type == BuffType.tdTypeChange));
  }
  static Iterable<_Move> expand(BattleData b, _Move m) sync* {
    final options = buttons(b, m);
    final choices = options == null || options.isEmpty
        ? <int?>[null]
        : [for (int i = 0; i < options.length; i++) i, null];
    final td = offersTd(b, m) && info(b, m).skillScript?.branchesOnTargetNp != true ? <int?>[1, 2, 3, null] : <int?>[null];
    for (final i in choices)
      for (final t in td) yield _Move(m.slot, m.target, m.enemyTarget, i, t);
  }

  void check() {
    if (error != null) throw error!;
    if (!usedButton && move?.choice != null ||
        !usedTd && move?.tdChoice != null)
      throw _IllegalChoice();
  }
}

class _HandGame {
  final TeamVerifier initial;
  final _HandRules rules;
  final int? maxNodes;
  final Stopwatch time = Stopwatch()..start();
  int nodes = 0;
  bool checkBudget = false;
  bool exactRecovery = false, uninterrupted = false;
  // 审核打法（auditPolicy）：不为 null 时，打不过的发牌记在这里并按 0 计，不中断整场重放。
  // 只用于审核界面归纳出的简化打法，不参与任何证明。
  List<_J>? audit;
  // 审核：每个分支的普通卡有没有真的打出去、三张卡凑成哪种卡链（按分支 tag）。
  // 界面据此判断某一面补卡是否只要卡链类型一样就随便补（与 suffixKey 的等价条件一致）。
  final auditInfo = <String, _J>{};
  // 审核：从某个状态按某个出法打一回合的结果，只取决于“状态 + 出法”（出法里含暴击标记），和手里别的牌无关，
  // 所以按这两样记忆。每手牌仍然各自检查自己能凑的全部补法，只是不重复模拟。
  final simMemo = <String, _J>{};
  final beforeDigest = Expando<String>();
  // 审核：打完状态不同的出法，在时间预算内把后面的打法从那个状态重放一遍，
  // 后面通关的比例不低于原出法时，也算效果相同（SPEC 第 10 节 2026-12-07）。
  // dry = 正在做这种试算：不记失败、不再逐手检查补法，只算比例。equivDeadline 为 null 时不做。
  bool dry = false;
  DateTime? equivDeadline;
  final dryChecked = <String, dynamic>{};
  final altGroups = <String, Map<String, (List<List<int>>, _J)>>{};
  final equivMemo = <String, _Prob>{};
  static const maxAltPerBranch = 8;
  // Only the separate reference request constrains actions. Ordinary proof
  // requests never inherit this filter or any failure from the reference run.
  List<_J>? reference;
  bool matchesReference(_J wave, _J action, TeamVerifier v) {
    if (wave['enemyTarget'] != null && wave['enemyTarget'] != action['enemyTarget']) return false;
    final cards = _maps(action['cards']);
    final wanted = _maps(wave['cards']);
    for (var i = 0; i < 3; i++) {
      final c = cards[i], rule = wanted[i];
      if (rule['any'] == true) continue;
      if (rule['np'] != null) {
        if (rule['np'] != c['np']) return false;
        continue;
      }
      if (c['np'] != null || (rule['svt'] != null && rule['svt'] != c['svt'])) return false;
      if (rule['color'] != null && rule['color'] !=
          v.battle.onFieldAllyServants[c['svt']]!.getCards()[c['card']].cardType) return false;
    }
    return true;
  }

  _HandGame(this.initial, this.rules, this.maxNodes);
  late final byHand = _ByHand(initial);
  late final full = byHand._fullDeck;
  List<List<int>> partition(List<int> deck) {
    final map = <String, List<int>>{};
    for (final id in deck) {
      final card = initial.battle.onFieldAllyServants[id ~/ 5]!
          .getCards()[id % 5];
      final base =
          initial.battle.nonnullPlayers[id ~/ 5].niceSvt!.cards[id % 5];
      final key = card.commandCode == null
          ? '${id ~/ 5}/$base/${card.cardType}/${card.cardStrengthen}'
          : 'slot$id';
      (map[key] ??= []).add(id);
    }
    return map.values.toList();
  }

  late final groups = partition(full);
  late final ownerIds = initial.battle.onFieldAllyServants
      .map((s) => s?.svtId)
      .toList();
  late final classes = {
    for (final g in groups)
      for (final id in g) id: g.first,
  };
  late final metadata = <_J>[
    {
      'cardClasses': groups,
      'cardTypes': [
        for (final s in initial.battle.nonnullPlayers)
          for (final c in s.getCards()) c.cardType,
      ],
      'cardCodes': [
        for (final s in initial.battle.nonnullPlayers)
          for (final c in s.getCards()) c.commandCode?.id,
      ],
      'cardStrengthens': [
        for (final s in initial.battle.nonnullPlayers)
          for (final c in s.getCards()) c.cardStrengthen,
      ],
    },
  ].single;
  void tick() {
    if (!uninterrupted && nodes > 0 &&
        (time.elapsed >= initial.budget ||
            (maxNodes != null && nodes >= maxNodes!)))
      throw _YieldHands();
    nodes++;
  }

  void check(TeamVerifier v) {
    _ProofNode(v).check();
    final b = v.battle;
    if (b.onFieldAllyServants.length != ownerIds.length ||
        b.nonnullPlayers.length * 5 != full.length ||
        full.length != 15)
      throw UnsupportedError('手牌模式需要固定三名首发');
    for (int i = 0; i < ownerIds.length; i++) {
      final s = b.onFieldAllyServants[i];
      if (s?.startingPosition != i + 1 ||
          s?.svtId != ownerIds[i] ||
          s!.uniqueId != initial.battle.onFieldAllyServants[i]!.uniqueId ||
          s.getCards().length != 5)
        throw UnsupportedError('换人、退场或牌库改变');
    }
    if (b.unobservedDecision) throw UnsupportedError('开局或间接效果包含未建模的选择');
    if (b.allyDeparted) throw UnsupportedError('已发生退场');
    b.ignoreHandLock = true;
  }

  // Use the original stage, even if a skill has already removed an enemy.
  bool allowsFaces(TeamVerifier v) {
    final w=v.battle.waveCount;
    final enemies=v.battle.niceQuest!.stages.where((x)=>x.wave==w)
        .expand((x)=>x.enemies).where((x)=>x.deck==DeckType.enemy);
    // 锁卡（强制五张）：任何一面都可以，血量不限。
    // 不锁卡（任意三张）：不是末面、开场不超过 10 万，而且出卡时星数达到全体暴击门槛（默认 42），
    // 即任意三张都暴击。用户 2026-12-09：这种面必然是三张卡都暴击才能过，集星不算（集星的人不一定拿到星）。
    return enemies.length==1 && v.aliveEnemies().length==1 &&
        (forced(v)!=null || w<initial._waves && enemies.single.hp<=100000 &&
            v.battle.criticalStars.floor()>=rules.all);
  }

  List<int>? forced(TeamVerifier v) {
    final ids = v.battle.restrictedDeck;
    if (ids == null) return null;
    if (ids.length > 5) return null; // 排除一人仍不能指定唯一五张牌
    if (ids.length != 5 || ids.toSet().length!=5 || ids.map((i) => i ~/ 5).toSet().length != 1) {
      throw UnsupportedError('强制出卡未确定唯一五张牌');
    }
    return ids;
  }

  _Draw start(TeamVerifier v) {
    final f = forced(v);
    return _Draw(f ?? full, forced: f != null, reset: true);
  }

  _Draw next(
    TeamVerifier v,
    _Draw prev,
    List<int> hand, {
    bool universal = false,
  }) {
    final f = forced(v);
    if (f != null) return _Draw(f, forced: true, reset: true);
    final rest = prev.deck.where((x) => !hand.contains(x)).toList();
    return universal || prev.forced || rest.isEmpty || v.battle.cardDealt == 5
        ? _Draw(full, reset: true)
        : _Draw(rest);
  }

  final dealCache = <String, List<_Deal>>{};
  List<_Deal> deals(
    _Draw draw,
  ) => dealCache.putIfAbsent(draw.deck.join(','), () {
    final cls = partition(draw.deck), out = <_Deal>[];
    void rec(int i, List<int> hand, int ways) {
      if (hand.length == 5) {
        out.add(_Deal(hand, ways));
        return;
      }
      if (i == cls.length) return;
      final ids = cls[i];
      for (int k = 0; k <= min(5 - hand.length, ids.length); k++)
        rec(i + 1, [...hand, ...ids.take(k)], ways * _choose(ids.length, k));
    }

    rec(0, [], 1);
    double power(_Deal h) =>
        h.hand.fold(0.0, (v, id) => v + byHand._byId[id]!.weight);
    out.sort((a, b) {
      final cmp = power(a).compareTo(power(b));
      return cmp != 0 ? cmp : a.hand.join(',').compareTo(b.hand.join(','));
    });
    if (out.fold<int>(0, (n, h) => n + h.ways) != _choose(draw.deck.length, 5))
      throw StateError('发牌权重不完整');
    return out;
  });
  final starScores = Expando<Map<int, int>>();
  Set<int> crit(TeamVerifier v, List<int> hand) {
    final stars = v.battle.criticalStars.floor();
    if (stars >= rules.all) return hand.toSet();
    if (stars < rules.focus) return {};
    final scores = starScores[v] ??= gather(v, full);
    return concentratedCards(
      {for (final id in hand) id: scores[id]!},
      stars,
      rules.all,
      rules.focus,
    );
  }

  Map<int, int> gather(TeamVerifier v, List<int> hand) {
    final scores = <int, int>{};
    for (final id in hand) {
      final s = v.battle.onFieldAllyServants[id ~/ 5]!,
          c = s.getCards()[id % 5];
      int value = 0;
      for (final buff in s.getAllBuffs(v.battle)) {
        final t = buff.buff.type;
        if (t != BuffType.upStarweight && t != BuffType.downStarweight)
          continue;
        if (!buff.shouldActivateBuffNoProbabilityCheck(
          s.getTraits(addTraits: [...c.traits, ...s.getBuffTraits()]),
          battleData: v.battle,
        ))
          continue;
        final delta = buff.getValue(s, null, v.battle);
        value += t == BuffType.upStarweight ? delta : -delta;
      }
      scores[id] = value;
    }
    return scores;
  }

  // 只在已冻结的出卡前状态使用。
  final colorCache = Expando<bool>();
  bool changedColor(TeamVerifier v) =>
      colorCache[v] ??= v.battle.nonnullPlayers.any(
        (s) => s.hasBuffNoProbabilityCheck(BuffAction.changeCommandCardType),
      );
  BaseSkill skill(TeamVerifier v, _Move m) =>
      (m.slot.svt == null
              ? v.battle.masterSkillInfo[m.slot.skill]
              : v.battle.onFieldAllyServants[m.slot.svt!]!.skillInfoList[m
                    .slot
                    .skill])
          .skill!;
  List<_Move> moves(TeamVerifier v, List<_J> used, {bool allowRepeat = false}) {
    final result = <_Move>[];
    for (final s in v.availableSlots(allTargets: true, actualDeparture: true)) {
      if (!allowRepeat &&
          used.any(
            (m) => s.svt == null
                ? m['mc'] == s.skill
                : m['svt'] == s.svt && m['skill'] == s.skill,
          ))
        continue;
      for (final target in s.targets)
        for (final enemy in v.aliveEnemies()) {
          final move = _Move(
            s,
            target,
            v.aliveEnemies().length == 1 && v.battle.enemyTargetIndex == enemy
                ? null
                : enemy,
          );
          try {
            result.addAll(_Decisions.expand(v.battle, move));
          } catch (_) {
            // 只有此槽位的选择数据无法解析。保留未决动作并继续枚举其余槽。
            result.add(_Move(s, target, move.enemyTarget, -1));
          }
        }
    }
    // 仅改变顺序。先向攻击力高的角色使用单体技能。
    result.sort((a, b) {
      int score(_Move m) => m.target == null
          ? 100000
          : v.battle.onFieldAllyServants[m.target!]!.atk;
      final q = score(b).compareTo(score(a));
      return q != 0
          ? q
          : jsonEncode(a.toJson()).compareTo(jsonEncode(b.toJson()));
    });
    return result;
  }

  _Move parse(_J m) => _Move(
    _Slot(m['svt'], m['mc'] ?? m['skill'], const []),
    m['target'],
    m['enemyTarget'],
    m['choice'],
    m['tdChoice'],
  );
  Future<_Draw?> skillStep(TeamVerifier v, _J j,{bool keep=false}) async {
    final m = parse(j);
    if (m.choice == -1) throw UnsupportedError('无法读取技能按钮列表');
    if (!v.canUse(m, actualDeparture: true)) throw _BlockedMove();
    final old = forced(v);
    final revision = v.battle.deckRevision;
    final depth = v.battle.snapshots.length;
    final decisions = _Decisions(v.battle, m);
    await v.apply(m);
    // 只有模拟本身可靠，才允许把不可用按钮作为确定的非法动作剔除。
    _ProofNode(v).check();
    if (v.battle.snapshots.length <= depth) throw StateError('技能未执行');
    decisions.check();
    if (v.battle.allyDeparted) throw _Departed();
    if(!keep)v.battle.snapshots.clear();
    check(v);
    final f = forced(v);
    if (revision != v.battle.deckRevision || !_same(old, f)) return start(v);
    return null;
  }

  _J face(TeamVerifier v, int id, Set<int> critical) {
    final changed = changedColor(v);
    return {
      'svt': id ~/ 5,
      'card': id % 5,
      'critical': critical.contains(id),
      if (changed)
        'type': v.battle.onFieldAllyServants[id ~/ 5]!
            .getCards()[id % 5]
            .cardType,
    };
  }

  /// 这一步实际执行的效果（分支按目标、选项按按钮，见 skill_effects.dart）。
  List<NiceFunction> fx(TeamVerifier v, _Move m) {
    final k = _Decisions.info(v.battle, m);
    return moveFunctions(k.skill!, k.skillLv, owner: m.slot.svt, target: m.target, choice: m.choice);
  }

  bool forcesCards(TeamVerifier v, _Move m) => fx(v, m).any(
    (f) => f.buffs.any((b) => b.type == BuffType.donotSelectCommandcard),
  );
  late Map shared;
  late Map uncertainty;
  _Answer unresolved(Object error) {
    uncertainty['count'] = (uncertainty['count'] ?? 0) + 1;
    uncertainty['first'] ??= error.toString();
    return (p: _Prob.zero, possible: _Prob.one, plan: null);
  }

  // 只在全牌库证明中使用。确认选卡时不能触发任何函数，三张牌须合法，
  // 宝具顺序、目标、连锁一致，蓝链获得 NP 的参与者和顺序也相同。
  // 首次真实模拟若在普通卡之前已清面，后续普通卡的身份和暴击就不会进入结算。
  // 该模式每面覆盖整个牌库，不依赖 Laplace 仅记录已打出卡的 remainingCards。
  final confirmFree = Expando<bool>();
  final suffixKeys = Expando<Map<String, String?>>();
  String? suffixKey(TeamVerifier v, _J action) {
    final b = v.battle;
    if (!(confirmFree[v] ??= b.nonnullPlayers.every(
      (s) => collectBuffsPerAction(
        s.getAllBuffs(b),
        BuffAction.functionConfirmCommand,
      ).isEmpty,
    )))
      return null;
    final cards = _maps(action['cards']);
    final n = cards.takeWhile((c) => c['np'] != null).length;
    if (n == 0 || n == 3 || cards.skip(n).any((c) => c['np'] != null))
      return null;
    final cache = suffixKeys[v] ??= {};
    return cache.putIfAbsent(jsonEncode(action), () {
      final actions = <CombatAction>[];
      for (final c in cards) {
        final s = b.onFieldAllyServants[c['np'] ?? c['svt']]!;
        final card = c['np'] != null
            ? s.getNPCard()!
            : (s.getCards()[c['card']]..critical = c['critical']);
        actions.add(CombatAction(s, card));
      }
      // 普通卡可以选中但因行动不能而不执行。保留其判定涉及的角色和顺序，
      // 卡色封印另保留具体卡号，不合并不同的封印检查。
      final blocked = [
        for (final a in actions)
          if (!a.actor.canAttack())
            a.actor.fieldIndex
          else if (!a.isValid(b))
            [a.actor.fieldIndex, a.cardData.cardIndex],
      ];
      final chain = b.selectedChain(actions);
      final targets = chain.isArtsChain()
          ? actions.map((a) => a.actor.fieldIndex).toSet().join(',')
          : '';
      return '${chain.name}/${action['enemyTarget']}/${cards.take(n).map((c) => c['np']).join(',')}/${actions.take(n).map((a) => a.cardData.cardType).join(',')}/$targets/$blocked';
    });
  }

  final npReady = Expando<List<int>>();
  List<_J> attacks(
    TeamVerifier v,
    List<int> hand, {
    List<int>? hint,
    bool interleave=false,
    int? enemy,
  }) {
    final allowNatural=hint==null && allowsFaces(v);
    if (hint!=null && hint.isEmpty && !allowsFaces(v)) return [];
    if (changedColor(v) && forced(v) == null) return [];
    final critIds = crit(v, hand);
    final ready = npReady[v] ??= v.readyNps(actualDeparture: true);
    if (hint != null && !hint.every(ready.contains)) return [];
    final choices = [
      for (int i = 0; i < 3; i++)
        hint == null
            ? [for (final i in ready) -1 - i, ...hand]
            : interleave ? [for(final n in hint) -1-n,...hand]
                : (i < hint.length ? [-1 - hint[i]] : hand),
    ];
    final out = <_J>[];
    final seen = <String>{};
    for (final x in choices[0])
      for (final y in choices[1])
        for (final z in choices[2]) {
          final ids = [x, y, z];
          if(interleave&&hint!=null){
            final ns=[for(final k in ids)if(k<0)-1-k];
            if(ns.length!=hint.length||ns.asMap().entries.any((e)=>hint[e.key]!=e.value))continue;
          }
          if (ids.toSet().length != 3) continue;
          if(hint==null && ids.every((i)=>i>=0) && !allowNatural)continue;
          final key = ids.map((i) => i < 0 ? i : classes[i]).join(',');
          if (!seen.add(key)) continue;
          for (final target in v.aliveEnemies()) {
            if (enemy != null && enemy != target) continue;
            out.add({
              'enemyTarget': target,
              'cards': [
                for (final i in ids)
                  if (i < 0) {'np': -1 - i} else face(v, i, critIds),
              ],
            });
          }
        }
    double score(_J action) {
      final cards = (action['cards'] as List).cast<Map>();
      double value = 0;
      final owners = <int>{};
      for (final (k, c) in cards.indexed) {
        final int i = c['np'] ?? c['svt'];
        owners.add(i);
        if (c.containsKey('np')) {
          value += 100000;
          continue;
        }
        value +=
            (1 + k * .2) *
            byHand._byId[5 * i + (c['card'] as int)]!.weight *
            (c['critical'] == true ? 2 : 1);
      }
      return value + (owners.length == 1 ? 60000 : 0);
    }

    final weights = {for (final x in out) x: score(x)};
    out.sort((a, b) => weights[b]!.compareTo(weights[a]!));
    return out;
  }

  Future<bool> attack(
    TeamVerifier v,
    _J j, {
    bool discardHistory = true,
  }) async {
    final b = v.battle, w = b.waveCount;
    if (_maps(j['cards']).every((c)=>c['np']==null) && !allowsFaces(v)) return false;
    b.enemyTargetIndex = j['enemyTarget'];
    final actions = <CombatAction>[];
    for (final c in j['cards']) {
      final s = b.onFieldAllyServants[c['np'] ?? c['svt']]!;
      final card = c['np'] != null
          ? s.getNPCard()!
          : (s.getCards()[c['card']]..critical = c['critical']);
      actions.add(CombatAction(s, card));
    }
    // 原版 CombatActionSelector 对普通卡只检查在手，宝具须可选。
    // 真正出手时由 Laplace 按当时状态跳过睡眠等失效卡，并处理失效连锁。
    if (!actions.where((a) => a.cardData.isTD).every((a) => a.isValid(b)))
      throw StateError('宝具不可用');
    final depth = b.snapshots.length;
    final decisions = _Decisions(b);
    await b.playerTurn(actions);
    decisions.check();
    _ProofNode(v).check();
    if (b.snapshots.length <= depth) throw StateError('出卡未执行');
    if (discardHistory) b.snapshots.clear();
    if (!b.clearedBeforeEnemyTurn || b.allyDeparted) return false;
    check(v);
    if (b.isBattleWin) return w == initial._waves;
    if (b.waveCount != w + 1 || b.totalTurnCount != w + 1) return false;
    return true;
  }

  Future<(TeamVerifier, _Draw?)> prefixState(
    List<_J> path,
    List<_J> skills,
    List<_J> used,
  ) async {
    final v = TeamVerifier(
      await initial.freshBattle(),
      freshBattle: initial.freshBattle,
    );
    check(v);
    for (final action in path) {
      if (action.containsKey('cards')) {
        if (!await attack(v, action)) throw StateError('重建路径失败');
      } else {
        await skillStep(v, action);
      }
    }
    _Draw? draw;
    for (final j in skills) {
      final m = parse(j);
      if (draw != null) throw const _SplitDraw();
      if (!_same(j, m.toJson())) throw FormatException('技能参数不符合操作格式');
      final revision = v.battle.deckRevision;
      draw = await skillStep(v, j);
      if (revision != v.battle.deckRevision) draw = start(v);
    }
    return (v, draw);
  }

  // 真实模拟不读外部发牌状态。完全相同的动作前缀（含暴击、物理卡和目标）可共享结果。
  // 每个新前缀独立开局重建，避免使用不完整的状态签名或浅拷贝撤销。
  final stateCache = <String, TeamVerifier>{};
  final failed = <String>{};
  Future<TeamVerifier?> state(List<_J> path) async {
    final key = jsonEncode(path);
    if (failed.contains(key)) return null;
    if (stateCache.containsKey(key)) return stateCache[key];
    final v = TeamVerifier(
      await initial.freshBattle(),
      freshBattle: initial.freshBattle,
    );
    check(v);
    for (final action in path) {
      if (action.containsKey('cards')) {
        if (!await attack(v, action)) {
          failed.add(key);
          return null;
        }
      } else {
        await skillStep(v, action);
      }
    }
    if (stateCache.length >= 48) stateCache.remove(stateCache.keys.first);
    stateCache[key] = v;
    return v;
  }
}

// 游标只保留未完成的递归栈和已验证的最优分支。恢复时按相同动作从开局重建。
// 对于整场覆盖率，发牌取加权和，同一手牌的可选操作取最大值。
// 因此当前操作不能依赖下一面将发的牌。只有根节点可按目标覆盖率提前成功。
// p 是可重放策略的下界。possible 给未能模拟的动作满分，独立传播。
// 100% 模式只需判断全覆盖，已证无法全覆盖的非根节点可整体记为失败。
typedef _Answer = ({_Prob p, _Prob possible, _J? plan});
final _miss = (p: _Prob.zero, possible: _Prob.zero, plan: null);
_J _child(_J f) => _obj(f.putIfAbsent('child', () => <String, dynamic>{}));
_Answer _best(_J f) => (
  p: _Prob.read(f['best']),
  possible: _Prob.read(f['possible']),
  plan: f['plan'] == null ? null : _obj(f['plan']),
);
void _saveBest(_J f, _Answer r) {
  if (r.possible.better(_Prob.read(f['possible'])))
    f['possible'] = r.possible.json;
  if (r.p.better(_Prob.read(f['best']))) {
    f['best'] = r.p.json;
    f['plan'] = r.plan;
  }
}

bool _same(Object? a, Object? b) => _proofHash(a) == _proofHash(b);
List<_J> _maps(Object? raw) => (raw as List).map(_obj).toList();
_J _attackOf(_J branch) => {
  'enemyTarget': branch['enemyTarget'],
  'cards': branch['cards'],
};

extension _SearchHands on _HandGame {
  Future<_Answer> chance(
    List<_J> path,
    _Draw draw,
    List<_J> used,
    _J f, {
    bool root = false,
  }) async {
    final v = (await state(path))!, choices = deals(draw);
    final total = _choose(draw.deck.length, 5);
    final branches = f.putIfAbsent('branches', () => []) as List;
    var p = _Prob.read(f['p']);
    var possible = _Prob.read(f['possible']);
    int done = f['done'] ?? 0;
    while ((f['i'] ?? 0) < choices.length) {
      final int i = f['i'] ?? 0;
      final h = choices[i];
      _Answer r;
      try {
        r = await choose(path, draw, h.hand, used, [], _child(f));
      } on _YieldHands {
        rethrow;
      } catch (e) {
        r = unresolved(e);
      }
      f.remove('child');
      // 技能前缀不依赖旧手牌。重发后从同一牌库开始且保留相同战斗状态。
      // 若该决策已覆盖全部新发牌，任何原手牌均能执行，不需二次展开相同的树。
      if (!exactRecovery && r.p.reaches(100) && r.plan?['redraw'] != null) {
        final id = 'r${shared.length}';
        shared[id] = r.plan!['redraw'];
        return (
          p: _Prob.one,
          possible: _Prob.one,
          plan: {
            'wave': v.battle.waveCount,
            'totalWays': total,
            'coveragePercent': 100,
            if (draw.reset) 'resetDeck': true,
            if (draw.forced) 'forced': true,
            'branches': [
              for (final old in choices)
                {
                  'hand': old.hand,
                  'ways': old.ways,
                  'skills': r.plan!['skills'],
                  'redrawId': id,
                },
            ],
          },
        );
      }
      if (r.plan != null)
        branches.add({'hand': h.hand, 'ways': h.ways, ...r.plan!});
      p = p + r.p.weight(h.ways, total);
      possible = possible + r.possible.weight(h.ways, total);
      f['possible'] = possible.json;
      done += h.ways;
      f['done'] = done;
      f['p'] = p.json;
      f['i'] = i + 1;
      // 全覆盖时，某子树少一条路径就不能作为决策。95% 时只在根上用这个界。
      if ((root || rules.coverage == 100) &&
          !(possible + _Prob.one.weight(total - done, total)).reaches(
            rules.coverage,
          ))
        return _miss;
      if (root && p.reaches(rules.coverage)) break;
    }
    if (p.n == BigInt.zero) return (p: p, possible: possible, plan: null);
    return (
      p: p,
      possible: possible,
      plan: {
        'wave': v.battle.waveCount,
        'totalWays': total,
        'coveragePercent': p.percent,
        'branches': branches,
        if (draw.reset) 'resetDeck': true,
        if (draw.forced) 'forced': true,
      },
    );
  }

  Future<_Answer> choose(
    List<_J> path,
    _Draw draw,
    List<int> hand,
    List<_J> used,
    List<_J> here,
    _J f, {
    bool greedy = false,
  }) async {
    if (f['visited'] != true) {
      tick();
      f['visited'] = true;
    }
    final v = (await state(path))!;
    // 若一类动作无法列出，仍尝试另一类。任何缺失的完整搜索分支均保留上界。
    var available = <_Move>[];
    var prefer = <_Move>{};
    var attacksNow = <_J>[];
    try {
      available = moves(v, used, allowRepeat: !greedy);
      // 固定回合数不等于固定技能次数。只按实际冷却与技能合法性展开。
      if (!greedy && here.isEmpty)
        prefer = available.where((m) => forcesCards(v, m)).toSet();
    } catch (e) {
      if (!greedy) _saveBest(f, unresolved(e));
    }
    if (!greedy || available.isEmpty) {
      try {
        attacksNow = attacks(v, hand);
      } catch (e) {
        if (!greedy) _saveBest(f, unresolved(e));
      }
    }
    final actions = <_J>[
      for (final m in prefer) m.toJson(),
      if (!exactRecovery && here.isEmpty && !greedy && available.isNotEmpty) {'warm': true},
      if (!greedy || available.isEmpty) ...attacksNow,
      for (final m in (greedy ? available.take(1) : available))
        if (!prefer.contains(m)) m.toJson(),
    ];
    if (reference != null) {
      final wave = reference![v.battle.waveCount - 1];
      final skills = _maps(wave['skills']);
      actions.removeWhere((a) {
        if (a['warm'] == true) return true;
        if (used.length < skills.length) {
          if (a['cards'] != null) return true;
          final want = skills[used.length];
          return want.entries.any((e) => e.value != null && e.value !=
              (e.key == 'enemyTarget' ? a[e.key] ?? v.battle.enemyTargetIndex : a[e.key]));
        }
        return a['cards'] == null || !matchesReference(wave, a, v);
      });
    }
    // 确认恢复时动作顺序未变，避免按过期索引跳过分支。
    final signature = _proofHash(actions);
    if ((f['order'] ??= signature) != signature)
      return unresolved(StateError('重建后动作列表发生变化'));
    while ((f['i'] ?? 0) < actions.length) {
      final int i = f['i'] ?? 0;
      final j = actions[i];
      final child = _child(f);
      _Answer r = _miss;
      try {
        if (j['warm'] == true) {
          final warm = await choose(
            path,
            draw,
            hand,
            used,
            here,
            child,
            greedy: true,
          );
          // 启发式只是动作顺序提示。其未决路径稍后都会在完整树中再检查。
          r = (p: warm.p, possible: warm.p, plan: warm.plan);
        } else if (j.containsKey('cards')) {
          if (child.isEmpty) tick();
          final after = await state([...path, j]);
          if (after != null) {
            final branch = {'skills': here, ...j};
            if (after.battle.isBattleWin) {
              r = (p: _Prob.one, possible: _Prob.one, plan: branch);
            } else {
              child['entered'] = true;
              final tail = await chance(
                [...path, j],
                next(after, draw, hand),
                [],
                child,
              );
              r = (
                p: tail.p,
                possible: tail.possible,
                plan: tail.plan == null ? null : {...branch, 'next': tail.plan},
              );
            }
          }
        } else {
          if (child.isEmpty) {
            tick();
            child['skillStarted'] = true;
          }
          final after = (await state([...path, j]))!;
          final reset = redraw(v, after, j);
          if (reset != null) {
            final tail = await chance([...path, j], reset, [...used, j], child);
            r = (
              p: tail.p,
              possible: tail.possible,
              plan: tail.plan == null
                  ? null
                  : {
                      'skills': [...here, j],
                      'redraw': tail.plan,
                    },
            );
          } else {
            r = await choose(
              [...path, j],
              draw,
              hand,
              [...used, j],
              [...here, j],
              child,
              greedy: greedy,
            );
          }
        }
      } on _YieldHands {
        rethrow;
      } on _IllegalChoice {
        r = _miss;
      } on _Departed {
        r = _miss;
      } catch (e) {
        // 局部模拟失败只能说明这条操作尚未判定，不能据此排除整队。
        r = greedy || j['warm'] == true ? _miss : unresolved(e);
      }
      f.remove('child');
      f['i'] = i + 1;
      _saveBest(f, r);
      if (r.p.reaches(100)) break;
    }
    return _best(f);
  }

  _Draw? redraw(TeamVerifier before, TeamVerifier after, _J j) {
    final reset = before.battle.deckRevision != after.battle.deckRevision;
    return reset || !_same(forced(before), forced(after)) ? start(after) : null;
  }
}

// 快速证明只接受完整三张卡。对给定宝具前缀验证每个合法手牌都能补齐，
// 下一面重新放宽到整副牌。该超集上全通即可保证原来的不放回发牌也全通。
// 相同物理操作序列共享子策略；不根据仅有的伤害、NP 或状态摘要合并。
extension _CertifyHands on _HandGame {
  // 固定技能前缀只是一条建议。每次换牌都生成独立决策节点。
  // 同一技能前缀不读取手牌，所以换牌后的子树可供所有旧手牌共享。
  // 仅用在单面快速找解，未命中没有排除效力。最终仍从头独立重放。
  Future<_J?> finishOne(
    _WavePlan hint,
    _J frame,
    Map refs,
    Object? hardHand,
  ) async {
    final v = TeamVerifier(
      await initial.freshBattle(),
      freshBattle: initial.freshBattle,
    );
    check(v);
    var draw = start(v);
    final resets = <(_Draw, List<_J>)>[];
    var segment = <_J>[];
    for (final move in hint.skills) {
      final j = move.toJson();
      final next = await skillStep(v, j);
      segment.add(j);
      if (next != null) {
        resets.add((draw, segment));
        segment = [];
        draw = next;
      }
    }
    // 先试弱手牌。相同实际操作只模拟一次，不合并不同暴击、卡号或目标。
    final hands = [...deals(draw)];
    // 只调整顺序。上次失败的手牌必须确实属于本次牌库，权重取自本次发牌。
    if (hardHand is List) {
      final i = hands.indexWhere((h) => _same(h.hand, hardHand));
      if (i > 0) hands.insert(0, hands.removeAt(i));
    }
    final branches = frame.putIfAbsent('finishBranches', () => []) as List;
    final memo = frame.putIfAbsent('finishMemo', () => {}) as Map;
    final total = _choose(draw.deck.length, 5);
    int missed = frame['missed'] ?? 0;
    for (int i = frame['i'] ?? 0; i < hands.length; i++) {
      final h = hands[i];
      final all = attacks(v, h.hand);
      // 按宝具顺序、普通卡所在位置、攻击者和敌方目标交错，避免
      // 最先试的若干条都只是同一条链的不同普通卡。
      final groups = <String, List<_J>>{};
      for (final a in all) {
        final pattern = [
          for (final c in a['cards'])
            c['np'] != null ? -1 - (c['np'] as int) : c['svt'],
        ];
        (groups['${a['enemyTarget']}/$pattern'] ??= []).add(a);
      }
      final lead = all.where((a) {
        final cards = a['cards'] as List;
        return a['enemyTarget'] == (hint.enemyTarget ?? a['enemyTarget']) &&
            Iterable<int>.generate(hint.nps.length)
                .every((i) => cards[i]['np'] == hint.nps[i]);
      }).firstOrNull;
      final candidates = <_J>[
        if (lead != null) lead,
        for (final g in groups.values)
          if (g.first != lead) g.first,
        for (final g in groups.values) ...g.skip(1),
      ];
      final limit = min(candidates.length, draw.forced ? 48 : 12);
      bool hit = false;
      for (int j = frame['j'] ?? 0; j < limit; j++) {
        final a = candidates[j], key = jsonEncode(a);
        if (!memo.containsKey(key)) {
          tick();
          // 只在建议阶段从同一技能后状态分叉，避免每试三卡都重建十余个技能。
          // 完整证明不读此表，入榜仍由全新战斗逐手独立重放。
          final depth = v.save();
          try {
            memo[key] =
                await attack(v, a, discardHistory: false) &&
                v.battle.isBattleWin;
          } finally {
            v.restore(depth);
          }
        }
        if (memo[key] == true) {
          branches.add({
            'hand': h.hand,
            'ways': h.ways,
            'skills': segment,
            ...a,
          });
          hit = true;
          break;
        }
        frame['j'] = j + 1;
      }
      frame.remove('j');
      if (!hit) missed += h.ways;
      if (100 * (total - missed) < rules.coverage * total) {
        frame['hardHand'] = h.hand;
        return null;
      }
      frame['missed'] = missed;
      frame['i'] = i + 1;
    }
    _J node(_Draw d, List rows) => {
      'wave': 1,
      'totalWays': _choose(d.deck.length, 5),
      'coveragePercent': 100 * (total - missed) / total,
      'resetDeck': true,
      if (d.forced) 'forced': true,
      'branches': rows,
    };
    var tree = node(draw, branches);
    for (final (old, skills) in resets.reversed) {
      final id = 'reset${refs.length}';
      refs[id] = tree;
      tree = node(old, [
        for (final h in deals(old))
          {'hand': h.hand, 'ways': h.ways, 'skills': skills, 'redrawId': id},
      ]);
    }
    return tree;
  }

  // 一面战先用固定技能前缀试几种三卡组合。允许跳过少量手牌时，
  // 不会因为第一组难牌尚未穷尽而看不到已有的达标策略。失败仍回到完整搜索。
  Future<_J?> warmOne(_J f) async {
    if (moves(initial, []).any((m) => forcesCards(initial, m))) return null;
    final movesUsed = <_Move>[];
    final path = <_J>[];
    while (true) {
      final before = (await state(path))!;
      final move = moves(before, path)
          .where(
            (m) => !fx(before, m).any((x) => x.funcType == FuncType.cardReset),
          )
          .firstOrNull;
      if (move == null) break;
      final j = move.toJson();
      path.add(j);
      movesUsed.add(move);
      final after = (await state(path))!;
      if (redraw(before, after, j) != null) return null;
    }
    return certify(
      [],
      [_WavePlan(1, movesUsed, [], null)],
      _child(f),
      {},
      f.putIfAbsent('memo', () => {}),
    );
  }

  Future<_J?> certify(
    List<_J> path,
    List<_WavePlan> hint,
    _J frame,
    Map nodesOut,
    Map memo, [int skipSkills=0]
  ) async {
    final startV = (await state(path))!;
    final wave = startV.battle.waveCount;
    final draw = start(startV);
    final w = hint[wave - 1];
    final skills = <_J>[];
    final (before, _) = await prefixState(path, [], []);
    // 在强制发牌处切分操作。同一确定牌库可共享后续策略，独立重放仍逐手核对。
    for(final move in w.skills.skip(skipSkills)){
      final j=move.toJson();
      skills.add(j);
      final reset=await skillStep(before,j);
      if(reset==null)continue;
      if(!reset.forced || initial._waves==1)return null;
      final tail=await certify([...path,...skills],hint,_child(frame),nodesOut,memo,skipSkills+skills.length);
      if(tail==null || tail['universal']!=true)return null;
      final id=nodesOut.length.toString();
      nodesOut[id]=tail;
      return {'wave':wave,'universal':true,'resetDeck':true,if(draw.forced)'forced':true,
        'totalWays':_choose(draw.deck.length,5),'coveragePercent':100,
        'branches':[for(final h in deals(draw)){'hand':h.hand,'ways':h.ways,'skills':skills,'redrawId':id}]};
    }
    final prefix = [...path, ...skills];
    // 仅固定打法快验。先看主手卡少的手牌，固定次序使分片恢复一致。
    final hands = [...deals(draw)];
    if(initial._waves>1 && rules.coverage==100 && w.nps.isNotEmpty){
      final lead=w.nps.last;
      int count(List<int> h)=>h.where((id)=>id~/5==lead).length;
      hands.sort((a,b){
        final c=count(a.hand).compareTo(count(b.hand));
        if(c!=0)return c;
        for(int k=0;k<a.hand.length;k++){
          final d=a.hand[k].compareTo(b.hand[k]);if(d!=0)return d;
        }
        return 0;
      });
    }
    final branches = frame.putIfAbsent('branches', () => []) as List;
    final warm = w.nps.isEmpty;
    final partial = initial._waves == 1 && rules.coverage < 100;
    final total = _choose(draw.deck.length, 5);
    int missed = frame['missed'] ?? 0;
    final aliases =
        frame.putIfAbsent('aliases', () => <String, dynamic>{}) as Map;
    final prior = branches.map((x) => jsonEncode(_attackOf(_obj(x)))).toSet();
    for (int i = frame['i'] ?? 0; i < hands.length; i++) {
      final count = branches.length;
      final h = hands[i];
      final candidates = attacks(
        before,
        h.hand,
        hint: w.nps,
        interleave: !warm && initial._waves>1,
        enemy: w.enemyTarget,
      );
      // 先试无连锁的补牌，以便更多手牌共享同一棵后续决策树。
      if (!warm && !partial && initial._waves > 1) {
        final rank = {
          for (final x in candidates)
            x: (suffixKey(before, x)?.startsWith('none/') == true ? 0 :
              (_maps(x['cards']).first['np']!=null?1:2)),
        };
        candidates.sort((a, b) => rank[a]!.compareTo(rank[b]!));
      }
      final ordered = [
        ...candidates.where((x) => prior.contains(jsonEncode(x))),
        ...candidates
            .where((x) => !prior.contains(jsonEncode(x)))
            .take(candidates.length),
      ];
      for (int j = frame['j'] ?? 0; j < ordered.length; j++) {
        final action = ordered[j];
        final alias = warm || partial || initial._waves == 1
            ? null
            : suffixKey(before, action);
        final representative = alias == null || aliases[alias] == null
            ? action
            : _obj(aliases[alias]);
        final nextPath = [...prefix, representative];
        final key = _proofHash(nextPath);
        if (!memo.containsKey(key)) {
          if (frame['child'] == null) tick();
          // 只在快验复用本面技能后的快照。跨面递归仍按完整路径重建，
          // 最终通过必须经独立重放。快验失败不会关闭任何精确分支。
          final depth=before.save();
          bool advanced=false,won=false;
          try{
            advanced=await attack(before,representative,discardHistory:false);
            won=advanced&&before.battle.isBattleWin;
            if(alias!=null&&advanced&&!before.battle.reachedNormalCard)
              aliases[alias]=representative;
          }finally{before.restore(depth);}
          if (!advanced) {
            memo[key] = false;
          } else if (won) {
            memo[key] = true;
          } else {
            final sub = await certify(
              nextPath,
              hint,
              _child(frame),
              nodesOut,
              memo,
            );
            if (sub == null) {
              memo[key] = false;
            } else {
              // 相同操作表共享存储；独立重放仍检查每种不同战斗历史。
              final signature = 'table:${_proofHash(sub)}';
              final id = memo.putIfAbsent(
                signature,
                () => nodesOut.length.toString(),
              ) as String;
              nodesOut.putIfAbsent(id, () => sub);
              memo[key] = id;
            }
          }
        }
        frame.remove('child');
        frame['j'] = j + 1;
        final hit = memo[key];
        if (hit == false) continue;
        branches.add({
          'hand': h.hand,
          'ways': h.ways,
          'skills': skills,
          ...action,
          if (hit is String) 'nextId': hit,
        });
        prior.add(jsonEncode(action));
        frame.remove('j');
        break;
      }
      if (branches.length == count) {
        missed += h.ways;
        if (!partial || 100 * (total - missed) < rules.coverage * total)
          return null;
        frame['missed'] = missed;
      }
      frame.remove('j');
      frame['i'] = i + 1;
    }
    return {
      'wave': wave,
      if (missed == 0) 'universal': true,
      'resetDeck': true,
      if (draw.forced) 'forced': true,
      'totalWays': total,
      'coveragePercent': 100 * (total - missed) / total,
      'branches': branches,
    };
  }
}

extension _ReplayHands on _HandGame {
  // 审核模式的状态摘要：一回合打完后会影响后面的量。牌库不在内（发牌只取决于抽到过哪些牌，由本文件自己管）。
  // 只用来判断“两种补法打完状态是否相同”，不用于任何证明。
  // 审核用的战斗状态摘要：两种出法打完后摘要相同，就当成后面完全一样。
  // 字段以 Laplace 撤销用的存档为准（BattleData.pushSnapshot、BattleServantData.copy、BattleBuff.copy、
  // BuffData.copy、BattleSkillInfoData.copy），2026-12-07 逐项对照过。没收的只有：一场里不变的
  // （关卡、敌人编成、魔术礼装、选项、礼装、从者资料）、只是日志的（recorder、replayDataRecord）、
  // 每次出卡前重置的 reachedNormalCard、和 hands.dart 读不到的私有计数 _uniqueIndex（已收每个单位的 uniqueId）。
  // Laplace 改了存档的字段，这里要跟着改。
  static Object? _digest(BattleData b) {
    // 状态加上的先后：只记“排第几”，不记 Laplace 的原始序号。序号是全场递增的计数器，
    // 两种出法中间多加或少加过一个状态，后面的序号就整体错开，先后其实一样（2026-12-07 调试实测：112 对 121）。
    Map<BuffData, int> ranks(Iterable<BuffData> list) {
      final sorted = list.toList()..sort((a, c) => a.addOrder.compareTo(c.addOrder));
      return Map.identity()..addAll({for (final (i, x) in sorted.indexed) x: i});
    }
    List buffs(Iterable<BuffData> list, [Map<BuffData, int>? rank]) {
      rank ??= ranks(list);
      return [
        for (final x in list)
          [
            x.buff.id, x.buff.type.name, jsonEncode(x.vals.toJson()), x.count, x.logicTurn, x.param,
            x.additionalParam, x.isUsed, x.passive, x.ownerUniqueId, x.activatorUniqueId, x.intervalTurn,
            x.tdTypeChange?.id, x.shortenMaxCountEachSkill,
            rank[x], x.skillInfoType?.name, [for (final st in BuffState.values) x.checkState(st)],
          ],
      ];
    }
    List skills(Iterable<BattleSkillInfoData> list) => [
      for (final k in list) [k.skill?.id, k.chargeTurn, k.rankUp, k.skillLv],
    ];
    Object? unit(BattleServantData? s) => s == null
        ? null
        : [
            s.uniqueId, s.svtId, s.fieldIndex, s.deckIndex, s.hp, s.maxHp, s.np, s.npLineCount, s.atk, s.level,
            s.limitCount, s.usedNpThisTurn, s.accumulationDamage, s.shiftDeckIndex, s.changeIndex,
            s.getCurrentNP()?.id, s.reducedHp, s.shiftNpcIds, s.shiftLowLimit, s.changeNpcIds,
            skills(s.skillInfoList),
            [for (final row in s.commandCodeSkills) skills(row)],
            // 被动和主动状态合起来按先后排（Laplace 结算时就是把两者合起来按先后排的）
            buffs(s.battleBuff.originalPassiveList, ranks([...s.battleBuff.originalPassiveList, ...s.battleBuff.originalActiveList])),
            buffs(s.battleBuff.originalActiveList, ranks([...s.battleBuff.originalPassiveList, ...s.battleBuff.originalActiveList])),
            buffs(s.battleBuff.commandCodeList), buffs(s.battleBuff.auraBuffList),
            // 活动点数：原来写成 toString()，BattlePointData 没有 toString，数值其实没记进去（2026-12-07 改）
            [for (final e in s.curBattlePoints.entries) [e.key, e.value.value, e.value.maxValue]],
            s.triggeredSkillIds,
          ];
    return [
      b.waveCount, b.turnCount, b.totalTurnCount, b.criticalStars.toStringAsFixed(6), b.isBattleWin,
      b.enemyTargetIndex, b.playerTargetIndex, b.allyDeparted,
      [for (final s in b.onFieldAllyServants) unit(s)], [for (final s in b.backupAllyServants) unit(s)],
      [for (final s in b.onFieldEnemies) unit(s)], [for (final s in b.backupEnemies) unit(s)],
      skills(b.masterSkillInfo), buffs(b.fieldBuffs),
      b.enemyOnFieldCount, b.enemyValidAppear, b.isFirstSkillInTurn, b.isPlayerTurn, b.clearedBeforeEnemyTurn,
      b.fieldDigest, b.unsupportedBattleFunction, b.unobservedDecision, b.ignoreHandLock, b.restrictedDeck,
      // 牌库：Kitsuna 发牌用自己的牌库模型，从 Laplace 只读锁卡后的牌库（上一行）、重洗次数和已发张数，只记这三样。
      // Laplace 的 currentCards / remainingCards 会记下这回合选了哪几张普通卡（还没打出去也算），下一回合开始时还会抄进
      // currentCards；没有地方读它们，记了会让每种补法都被当成不同（2026-12-07 调试实测：三面本打法变回挑卡顺序，
      // 审核从 44 秒变成 419 秒），所以不记。
      b.deckRevision, b.cardDealt,
      [for (final e in b.deadAttackCommandDict.entries)
        [e.key, e.value.svtId, e.value.uniqueId, e.value.cardType, e.value.cardIndex, e.value.cardStrengthen,
          e.value.npGain, e.value.isTD, e.value.np, e.value.critical]],
    ];
  }

  String digestOf(TeamVerifier before) => beforeDigest[before] ??= _proofHash(_digest(before.battle));

  // 审核模式：在 before 上存档、打一回合、回档。返回是否清面、是否通关、普通卡有没有打出去、打完的状态摘要。
  Future<_J> simulate(TeamVerifier before, _J action) async {
    final key = '${digestOf(before)}|${jsonEncode(action)}';
    final hit = simMemo[key];
    if (hit != null) return hit;
    bool cleared = false, win = false, reached = true;
    String? after;
    final depth = before.save();
    try {
      cleared = await attack(before, action, discardHistory: false);
      win = before.battle.isBattleWin;
      reached = before.battle.reachedNormalCard;
      after = _proofHash(_digest(before.battle));
    } on _YieldHands {
      rethrow;
    } catch (_) {
      cleared = false;
    } finally {
      before.restore(depth);
    }
    return simMemo[key] = {'cleared': cleared, 'win': win, 'reached': reached, 'after': after};
  }

  // 审核模式：这一手牌按这个出法打一回合的情况，以及这手牌里哪些出法和它效果相同（SPEC 第 10 节 2026-12-07）。
  // 候选出法：宝具的位置不变，其余位置换成这手牌里任意的卡、任意顺序（等价的卡只试一种）。
  // “效果相同”：最后一面 = 同样通关；其他面 = 同样清面，并且打完的状态摘要逐项相同（所以后面的面完全一样，可以自由组合）。
  // 返回 { cleared, win, k: 普通卡的张数, n: 候选出法数, ok: [效果相同的出法（各位置的卡号）] }。
  Future<_J> auditBranch(TeamVerifier before, _J action, _Deal h, [String? tag]) async {
    final r = await simulate(before, action);
    final bool cleared = r['cleared'], win = r['win'] == true;
    final cards = _maps(action['cards']);
    final k = cards.where((c) => c['np'] == null).length;
    final info = <String, dynamic>{'cleared': cleared, 'win': win, 'k': k};
    if (!cleared || k == 0) return info;
    final critical = crit(before, h.hand);
    final seen = <String>{};
    final ok = <List<int>>[];
    // 清了面、但打完状态和原出法不同的出法，按打完的状态分组，留给 widen 用后面的打法试算
    final groups = <String, (List<List<int>>, _J)>{};
    int n = 0;
    Future<void> pick(List<int> picks) async {
      if (picks.length < k) {
        for (final id in h.hand) {
          if (!picks.contains(id)) await pick([...picks, id]);
        }
        return;
      }
      if (!seen.add(picks.map((id) => classes[id] ?? id).join(','))) return;
      n++;
      int next = 0;
      final alt = {
        'enemyTarget': action['enemyTarget'],
        'cards': [for (final c in cards) c['np'] != null ? c : face(before, picks[next++], critical)],
      };
      try {
        validateAttack(before, const {}, h, alt);
      } on FormatException {
        return;
      }
      final x = await simulate(before, alt);
      final same = x['cleared'] == true &&
          (win ? x['win'] == true : x['win'] != true && x['after'] != null && x['after'] == r['after']);
      if (same) {
        ok.add(picks);
      } else if (!win && x['cleared'] == true && x['after'] != null) {
        groups.putIfAbsent(x['after'] as String, () => (<List<int>>[], alt)).$1.add(picks);
      }
    }
    await pick([]);
    info['n'] = n;
    info['ok'] = ok;
    if (tag != null && groups.isNotEmpty && equivDeadline != null) altGroups[tag] = groups;
    return info;
  }

  // 审核：把打完状态不同的几组出法，用这条分支后面的打法从各自的状态重放（只算比例，不记失败）。
  // 后面通关的比例不低于原出法的（sub），这组出法也算效果相同，加进 ok。按状态记忆，不同手牌走到同一状态只算一次。
  // 超出时间预算或每条分支新试的状态数上限（8）的不试，记在 unchecked 里（保守：不算相同）。
  Future<void> widen(String tag, _Prob sub, Future<_Prob> Function(_J alt) downstream, String memoKey) async {
    final groups = altGroups.remove(tag);
    final info = auditInfo[tag];
    if (groups == null || info == null || info['ok'] is! List) return;
    final ordered = groups.entries.toList()..sort((a, b) => b.value.$1.length.compareTo(a.value.$1.length));
    int fresh = 0, widened = 0, unchecked = 0;
    for (final e in ordered) {
      final key = '${e.key}|$memoKey';
      var pAlt = equivMemo[key];
      if (pAlt == null) {
        if (fresh >= _HandGame.maxAltPerBranch || DateTime.now().isAfter(equivDeadline!)) {
          unchecked++;
          continue;
        }
        fresh++;
        pAlt = equivMemo[key] = await downstream(e.value.$2);
      }
      if (!sub.better(pAlt)) {
        (info['ok'] as List).addAll(e.value.$1);
        widened++;
      }
    }
    info['widened'] = widened;
    if (unchecked > 0) info['unchecked'] = unchecked;
  }

  // 审核模式：记下打不过的发牌（带分支上的 tag，界面据此知道是哪条规则的哪手牌）
  void _fail(_J branch, _Deal h, String location, int i, String reason) {
    if (dry) return; // 试算：失败只按 0 计入比例，不记进清单
    audit!.add({
      'location': '$location/$i',
      'hand': h.hand,
      'ways': h.ways,
      'reason': reason,
      if (branch['tag'] != null) 'tag': branch['tag'],
    });
  }

  void validateAttack(TeamVerifier before, _J branch, _Deal h, _J action) {
    if (branch['redraw'] != null ||
        branch['redrawId'] != null ||
        changedColor(before) && forced(before) == null)
      throw FormatException('非法手牌变化');

    final cards = _maps(action['cards']);
    if (cards.length != 3 ||
        !before.aliveEnemies().contains(action['enemyTarget']))
      throw FormatException('需要三张卡和合法目标');
    final left = h.hand.toSet(),
        ready = (npReady[before] ??= before.readyNps(
          actualDeparture: true,
        )).toSet(),
        critical = crit(before, h.hand);
    for (final c in cards) {
      if (c['np'] != null) {
        if (c.length != 1 || !ready.remove(c['np']))
          throw FormatException('宝具不合法');
      } else {
        final int id = 5 * (c['svt'] as int) + (c['card'] as int);
        if (!left.remove(id) || !_same(c, face(before, id, critical)))
          throw FormatException('指令卡或暴击不符');
      }
    }
  }

  Future<_Prob> replay(
    _J node,
    List<_J> path,
    _Draw draw,
    List<_J> used,
    Map refs,
    Map checked, {
    String location = 'root',
    bool universal = false,
  }) async {
    final v = (await state(path))!;
    final total = _choose(draw.deck.length, 5);
    if (node['wave'] != v.battle.waveCount ||
        node['totalWays'] != total ||
        (node['forced'] == true) != draw.forced ||
        (node['resetDeck'] == true) != draw.reset ||
        (node['universal'] == true) != universal)
      throw FormatException('发牌节点与战斗不一致');
    final remaining = {for (final h in deals(draw)) h.hand.join(','): h};
    // 搜索内部的复核可以分片。只从当前未完成分支重新构建战斗，
    // 外部 replayHands 不接收此游标，始终从零独立核对。
    final checkpoint = 'resume:$location';
    final saved = checked[checkpoint];
    final int first = saved?['i'] ?? 0;
    var p = _Prob.read(saved?['p']);
    final branches = _maps(node['branches']);
    for (final old in branches.take(first))
      remaining.remove((old['hand'] as List).join(','));
    final skillCache = <String, (List<_J>, List<_J>, TeamVerifier, _Draw?)?>{};
    for (int i = first; i < branches.length; i++) {
      final branch = branches[i];
      final h = remaining.remove((branch['hand'] as List).join(','));
      if (h == null ||
          !_same(h.hand, branch['hand']) ||
          h.ways != branch['ways'])
        throw FormatException('手牌或权重不符');
      final skillKey = jsonEncode(branch['skills']);
      if (!skillCache.containsKey(skillKey)) {
        final skills = _maps(branch['skills']);
        final prefix = [...path, ...skills], played = [...used, ...skills];
        if (audit != null) {
          try {
            final (before, reset) = await prefixState(path, skills, used);
            skillCache[skillKey] = (prefix, played, before, reset);
          } on _YieldHands {
            rethrow;
          } catch (_) {
            skillCache[skillKey] = null;
          }
        } else {
          final (before, reset) = await prefixState(path, skills, used);
          skillCache[skillKey] = (prefix, played, before, reset);
        }
      }
      if (audit != null && skillCache[skillKey] == null) {
        // 审核：技能不可用时整组手牌按失败记
        _fail(branch, h, location, i, 'skills');
        continue;
      }
      final (basePath, played, before, reset) = skillCache[skillKey]!;
      final prefix = [...basePath];
      _Prob sub;
      if (reset != null) {
        if (audit != null &&
            ((universal && !reset.forced) ||
                branch['cards'] != null ||
                branch['next'] != null ||
                branch['nextId'] != null ||
                (branch['redraw'] == null && branch['redrawId'] == null))) {
          // 审核：技能导致重新发牌，但打法没有为换牌后准备出法
          _fail(branch, h, location, i, 'redraw');
          continue;
        }
        if ((universal && !reset.forced) ||
            branch['cards'] != null ||
            branch['next'] != null ||
            branch['nextId'] != null)
          throw FormatException('重发牌后需重新决策');
        final id = branch['redrawId'];
        if (id != null && (branch['redraw'] != null || !refs.containsKey(id)))
          throw FormatException('重发子策略引用无效');
        final key = id == null
            ? null
            : _proofHash(['redraw', universal, prefix, reset.deck, id]);
        if (key != null && checked.containsKey(key)) {
          sub = _Prob.read(checked[key]);
        } else {
          sub = await replay(
            _obj(id == null ? branch['redraw'] : refs[id]),
            prefix,
            reset,
            played,
            refs,
            checked,
            universal: universal,
            location: '$location/$i',
          );
          if (key != null) checked[key] = sub.json;
        }
      } else {
        var action = _attackOf(branch);
        if (audit != null) {
          // 审核：普通卡的暴击和卡色按当时的星星和状态由引擎填写
          final critical = crit(before, h.hand);
          action = {
            'enemyTarget': action['enemyTarget'],
            'cards': [
              for (final c in _maps(action['cards']))
                c['np'] != null ? c : face(before, 5 * (c['svt'] as int) + (c['card'] as int), critical),
            ],
          };
          try {
            validateAttack(before, branch, h, action);
          } on FormatException {
            _fail(branch, h, location, i, 'illegal');
            continue;
          }
          // 每一手牌单独检查自己的补法（重放会共用等价出法的结果，这里不能跟着共用：每手牌能凑的补法不同）
          if (branch['tag'] != null && !dry)
            auditInfo[branch['tag'] as String] = await auditBranch(before, action, h, branch['tag'] as String);
        } else {
          validateAttack(before, branch, h, action);
        }
        // 独立重放重新检查等价条件，并独立观察是否真的未执行普通卡。
        final suffix = universal && initial._waves > 1
            ? suffixKey(before, action)
            : null;
        final alias = suffix == null
            ? null
            : 'unused:${_proofHash([prefix, suffix])}';
        final representative = alias == null || checked[alias] == null
            ? action
            : _obj(checked[alias]);
        prefix.add(representative);
        // 普通模式仍要求相同的动作历史、剩余牌库和子树。
        final id = branch['nextId'];
        final nested = branch['next'];
        if (id != null &&
            (!universal || nested != null || !refs.containsKey(id)))
          throw FormatException('子策略引用无效');
        final key = _proofHash([
          prefix,
          if (!universal) [draw.deck, h.hand],
          id,
          nested,
        ]);
        if (checked.containsKey(key)) {
          sub = _Prob.read(checked[key]);
        } else {
          if (checkBudget && !checked.containsKey('started:$key')) {
            tick();
            checked['started:$key'] = true;
          }
          TeamVerifier? after;
          if (audit != null) {
            try {
              after = await state(prefix);
            } on _YieldHands {
              rethrow;
            } catch (_) {
              after = null;
            }
          } else {
            after = await state(prefix);
          }
          if (after == null && audit != null) {
            _fail(branch, h, location, i, 'notCleared');
            continue;
          }
          if (after == null) throw StateError('重放未能当回合清面');
          if (alias != null && !after.battle.reachedNormalCard)
            checked[alias] = representative;
          if (after.battle.isBattleWin) {
            if (audit == null && (nested != null || id != null)) throw FormatException('胜利后仍有子策略');
            sub = _Prob.one;
          } else {
            final child = _obj(id == null ? nested : refs[id]);
            sub = await replay(
              child,
              prefix,
              next(after, draw, h.hand, universal: universal),
              [],
              refs,
              checked,
              location: '$location/$i',
              universal: universal,
            );
          }
          checked[key] = sub.json;
        }
        // 审核：打完状态不同的出法，用后面的打法从那个状态试算（不影响这条分支的结论 sub）
        final tag = branch['tag'];
        if (audit != null && !dry && tag is String && altGroups.containsKey(tag)) {
          final childKey = _proofHash([id, nested]);
          await widen(tag, sub, (alt) async {
            final altPath = [...basePath, alt];
            final saved = dry;
            dry = true;
            try {
              final after = await state(altPath);
              if (after == null) return _Prob.zero;
              if (after.battle.isBattleWin) return _Prob.one;
              if (id == null && nested == null) return _Prob.zero;
              return await replay(
                _obj(id == null ? nested : refs[id]),
                altPath,
                next(after, draw, h.hand, universal: universal),
                [],
                refs,
                dryChecked,
                location: '$location/$i~',
                universal: universal,
              );
            } on _YieldHands {
              rethrow;
            } catch (_) {
              return _Prob.zero;
            } finally {
              dry = saved;
            }
          }, universal ? childKey : _proofHash([childKey, draw.deck, h.hand]));
        }
      }
      p = p + sub.weight(h.ways, total);
      if (checkBudget) checked[checkpoint] = {'i': i + 1, 'p': p.json};
    }
    checked.remove(checkpoint);
    if (audit != null) return p;
    if (universal && !p.reaches(100)) throw FormatException('全牌库证明须覆盖全部发牌');
    if (node['coveragePercent'] is! num ||
        ((node['coveragePercent'] as num) - p.percent).abs() > 1e-9)
      throw FormatException('标注的覆盖率不符');
    return p;
  }
}

Future<_J> handleHands(TeamVerifier initial, _J req) async {
  final mode = req['mode'];
  final sw = Stopwatch()..start();
  int nodes = 0, total = 0;
  _J result(String status, [_J extra = const {}]) => {
    'proofModel': 'hands-v1',
    'status': status,
    'waves': initial._waves,
    'nodes': nodes,
    'totalNodes': total + nodes,
    'ms': sw.elapsedMilliseconds,
    'replayVerified': false,
    ...extra,
  };
  try {
    final rules = _HandRules(req['options'] ?? {});
    final int? maxNodes = req['maxNodes'];
    if (maxNodes != null && maxNodes < 1)
      throw FormatException('maxNodes 必须为正');
    final recovery = mode == 'proveHands' && req['exactRecovery'] == true;
    final g = _HandGame(initial, rules, maxNodes)
      ..exactRecovery = recovery
      ..uninterrupted = recovery && req['uninterrupted'] == true;
    g.check(initial);
    final b = initial.battle;
    if (b.options.random < 900 ||
        b.options.random > 1100 ||
        b.options.threshold < 1 ||
        b.options.threshold > 1000 ||
        b.waveCount != 1 ||
        b.totalTurnCount != 1 ||
        b.options.manualAllySkillTarget)
      throw UnsupportedError('需要标准开局和固定伤害参数');
    final team = req['team'] as List;
    if (team.length < 3 || team.length > 6 || team.take(3).contains(null))
      throw FormatException('需要三个非空首发，最多六槽');
    if ((req['options']?['simpleRules']==true||req['strategy']?['model']=='simple-1')&&
        ['proveHands','certifyHands','replayHands'].contains(mode))return await _bounded(initial,req,rules);
    if (mode == 'traceHands')
      return result('pass', {
        'trace': await g.trace(
          _obj(req['strategy']),
          List<int>.from(req['branchIndices'] ?? []),
        ),
        'pathVerified': true,
      });
    if (mode == 'auditPolicy') {
      // 审核界面归纳的打法：按策略树逐手从头模拟，暴击和卡色由引擎按当时状态判断。
      // 打不过、技能或宝具不可用的发牌记为失败并按 0 计，返回覆盖率和失败清单。结论不用于证明。
      final strategy = _obj(req['strategy']);
      for (final k in g.metadata.keys)
        if (!_same(strategy[k], g.metadata[k]))
          throw FormatException('牌库与策略不符');
      g.audit = [];
      final equivSeconds = req['equivSeconds'];
      if (equivSeconds is num && equivSeconds > 0)
        g.equivDeadline = DateTime.now().add(Duration(milliseconds: (equivSeconds * 1000).round()));
      final p = await g.replay(
        strategy,
        [],
        g.start(initial),
        [],
        strategy['nodes'] ?? {},
        <String, dynamic>{},
        universal: strategy['universal'] == true,
      );
      nodes = g.nodes;
      return result('audit', {
        'coveragePercent': p.percent,
        'coverageFraction': p.json,
        'failureCount': g.audit!.length,
        'failures': g.audit!.take(2000).toList(),
        'branchInfo': g.auditInfo,
        if (g.equivDeadline != null)
          'equivalence': {
            'widenedBranches': g.auditInfo.values.where((x) => (x['widened'] ?? 0) > 0).length,
            'uncheckedBranches': g.auditInfo.values.where((x) => (x['unchecked'] ?? 0) > 0).length,
            'states': g.equivMemo.length,
          },
      });
    }
    final input = _proofHash([
      'hands-cursor-24', recovery,
      if (req['referencePlan'] != null) req['referencePlan'],
      req['finishCards'] == true,
      req['hardHand'],
      mode,
      req['quest'],
      (b.niceQuest as QuestPhase).enemyHash,
      b.fieldDigest,
      req['team'],
      req['mysticCode'],
      req['options'],
      req['hintPlan'],
    ]);
    if (req['referencePlan'] != null) {
      if (mode != 'proveHands') throw FormatException('参考操作仅用于独立试算');
      final plan = _maps(req['referencePlan']);
      if (plan.length != initial._waves || plan.any((w) =>
          _maps(w['cards']).length != 3 || w['skills'] is! List)) {
        throw FormatException('参考打法面数或每面三张指令卡不完整');
      }
      g.reference = plan;
    }
    final cursor = req['cursor'];
    if (mode == 'replayHands' && cursor != null)
      throw FormatException('独立复核不接受搜索游标');
    final frame = cursor == null ? <String, dynamic>{} : _obj(cursor['frame']);
    if (cursor != null) {
      total = cursor['totalNodes'];
      if (cursor['check'] != _proofHash([input, frame, total]))
        throw FormatException('手牌游标损坏或输入已变');
    }
    _J strategy;
    bool fromWarm = frame['fromWarm'] == true;
    _J pending() => result('pending', {
      'cursor': {
        'frame': frame,
        'totalNodes': total + nodes,
        'check': _proofHash([input, frame, total + nodes]),
      },
    });
    try {
      if (frame['final'] != null) {
        strategy = _obj(frame['final']);
      } else if (mode == 'replayHands') {
        strategy = _obj(req['strategy']);
      } else if (mode == 'certifyHands') {
        final hint = _WavePlan.parse(req['hintPlan']);
        if (hint == null ||
            hint.length != initial._waves ||
            hint.any((w) => w.nps.length > 3))
          throw FormatException('宝具前缀不完整');
        final refs = frame.putIfAbsent('refs', () => {}) as Map;
        _J? tree;
        if (initial._waves != 1 ||
            (frame['alternate'] == null && req['finishCards'] != true)) {
          try {
            tree = await g.certify(
              [],
              hint,
              _child(frame),
              refs,
              frame.putIfAbsent('memo', () => {}),
            );
          } on _SplitDraw {
            if (initial._waves != 1) rethrow;
          }
        }
        if (tree == null && initial._waves == 1) {
          // 旧的整段技能不能跨换牌。按真实换牌位置分段，允许替换宝具和普通卡顺序。
          frame.remove('child');
          frame.remove('memo');
          final alternate = _obj(
            frame.putIfAbsent('alternate', () => <String, dynamic>{}),
          );
          tree = await g.finishOne(
            hint.single,
            alternate,
            refs,
            req['hardHand'],
          );
          if (tree == null)
            return result('unknown', {
              'unknownKind':'建议打法未达标', 'reason': '建议打法未达到覆盖要求',
              if (alternate['hardHand'] != null)
                'hardHand': alternate['hardHand'],
            });
        }
        nodes = g.nodes;
        if (tree == null)
          return result('unknown', {'unknownKind':'建议打法未达标','reason': '未找到达到覆盖要求的三卡补全'});
        strategy = {
          ...g.metadata,
          ...tree,
          'nodes': refs,
          if (frame['alternate'] != null || [tree,...refs.values].any((node)=>
            _maps(node['branches']).any((a){
              bool face=false;
              for(final c in _maps(a['cards'])){
                if(c['np']==null)face=true;else if(face)return true;
              }
              return false;
            }))) 'mixedHint': true,
        };
      } else {
        g.shared = frame.putIfAbsent('shared', () => {});
        g.uncertainty = frame.putIfAbsent('uncertainty', () => {});
        _J? warm;
        if (!recovery && g.reference == null && initial._waves == 1 && frame['triedWarm'] != true) {
          try {
            warm = await g.warmOne(
              _obj(frame.putIfAbsent('warm', () => <String, dynamic>{})),
            );
          } on _YieldHands {
            rethrow;
          } catch (_) {
            // 这一条启发式路径不可用，继续完整搜索。
          }
          frame.remove('warm');
          frame['triedWarm'] = true;
        }
        fromWarm = warm != null;
        final r = warm == null
            ? await g.chance([], g.start(initial), [], frame, root: true)
            : (
                p: _Prob.one,
                possible: _Prob.one,
                plan: warm,
              ); // 实际概率仍由独立重放逐手计算。
        nodes = g.nodes;
        if (!r.p.reaches(rules.coverage)) {
          if (r.possible.reaches(rules.coverage))
            return result('unknown', {
              'reason': g.uncertainty['first'] ?? '未决动作可能改变覆盖率结论',
              'unknownKind': '动作模拟未决', 'unresolvedActions': g.uncertainty['count'],
            });
          if (g.reference != null) return result('referenceMiss', {'reason':'指定操作未达到覆盖率，继续自由搜索'});
          return result('exhausted', {'reason': '即使未决动作全部成功也无法达到要求的整场发牌覆盖率'});
        }
        strategy = {
          ...g.metadata,
          ...r.plan!,
          if (g.shared.isNotEmpty) 'nodes': g.shared,
        };
      }
    } on _YieldHands {
      nodes = g.nodes;
      return pending();
    }
    final clean = _HandGame(initial, rules, maxNodes)
      ..uninterrupted = g.uninterrupted
      ..checkBudget = mode != 'replayHands';
    if (mode != 'replayHands' && frame['final'] == null) {
      frame.clear();
      frame['final'] = strategy;
      if (fromWarm) frame['fromWarm'] = true;
    }
    for (final k in clean.metadata.keys)
      if (!_same(strategy[k], clean.metadata[k]))
        throw FormatException('牌库与策略不符');
    late final _Prob p;
    try {
      p = await clean.replay(
        strategy,
        [],
        clean.start(initial),
        [],
        strategy['nodes'] ?? {},
        mode == 'replayHands'
            ? <String, dynamic>{}
            : frame.putIfAbsent('checked', () => <String, dynamic>{}),
        universal: strategy['universal'] == true,
      );
      if (!p.reaches(rules.coverage)) throw StateError('独立重放覆盖率不足');
      nodes += clean.nodes;
    } on _YieldHands {
      nodes += clean.nodes;
      return pending();
    } catch (_) {
      if (!fromWarm) rethrow;
      // 快速策略独立复核失败时丢弃它，下一片直接进入完整树。
      nodes += clean.nodes;
      frame.clear();
      frame['triedWarm'] = true;
      return pending();
    }
    return result('pass', {
      'kind': 'byHand',
      if (g.reference != null) 'referenceMatched': true,
      'trace': await clean.trace(strategy, []),
      'replayVerified': true,
      'coveragePercent': p.percent,
      'coverageFraction': p.json,
      'strategy': strategy,
      'handIndependent': false,
    });
  } catch (e) {
    return result('unknown', {'error': e.toString(), 'unknownKind':
      e is UnsupportedError ? '未实现的战斗机制' : e is FormatException ? '输入、游标或策略格式异常' : '模拟或重放异常'});
  }
}

// 实战规划与手牌证明共用同一套卡牌分组、强制手牌与集星判定。
class PlanDeck {
  final BattleData b;
  late final v=TeamVerifier(b,freshBattle:() async=>throw StateError('只读手牌'));
  late final g=_HandGame(v,_HandRules(options),null);
  final Map options;
  PlanDeck(this.b,this.options);
  List<int>? get forced=>g.forced(v);
  List<List<int>> get groups=>g.partition(forced??g.full);
  Set<int> critical(List<int> hand)=>g.crit(v,hand);
  bool get faces=>g.allowsFaces(v);
  // 自然发牌时只采用在所有含该卡的五张手牌里都有效的集星。
  Set<int> guaranteed(){
    final stars=b.criticalStars.floor();
    if(stars<g.rules.focus)return {};
    final scores=g.gather(v,g.full);
    return {for(final e in scores.entries)
      if(e.value>0&&scores.values.where((n)=>n>=e.value).length<=stars~/10)e.key};
  }
  Set<int> possible()=>g.gather(v,g.full).entries.where((e)=>e.value>0).map((e)=>e.key).toSet();
  String? npKey(int target,List<int> chain,List<int> crit)=>g.suffixKey(v,{
    'enemyTarget':target,'cards':[for(final i in chain)if(i<0){'np':-1-i}else{'svt':i~/5,'card':i%5,'critical':crit.contains(i)}]});
  String continuation([int gaugeMask=0]){
    final d=_ReplayHands._digest(b) as List;
    d[3]=0;
    // 后续有零槽分支时必须保留这一位的实际 NP，不能把两种触发结果合成一次成功。
    for(final u in (d[8] as List).whereType<List>()){
      if((gaugeMask & (1 << (u[2] as int)))==0)u[6]=0;
    }
    return jsonEncode(d);
  }
}
