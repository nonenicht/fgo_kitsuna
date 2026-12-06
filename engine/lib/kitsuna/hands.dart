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
      error = UnsupportedError('换人');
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

  static bool offersTd(BattleData b, _Move m) => info(b, m).skill!.functions
      .any((f) => f.buffs.any((x) => x.type == BuffType.tdTypeChange));
  static Iterable<_Move> expand(BattleData b, _Move m) sync* {
    final options = buttons(b, m);
    final choices = options == null || options.isEmpty
        ? <int?>[null]
        : [for (int i = 0; i < options.length; i++) i, null];
    final td = offersTd(b, m) ? <int?>[1, 2, 3, null] : <int?>[null];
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
    if (nodes > 0 &&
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

  List<int>? forced(TeamVerifier v) {
    final ids = v.battle.restrictedDeck;
    if (ids == null) return null;
    if (ids.length != 5 || ids.map((i) => i ~/ 5).toSet().length != 1) {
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
  Future<_Draw?> skillStep(TeamVerifier v, _J j) async {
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
    v.battle.snapshots.clear();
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

  bool forcesCards(TeamVerifier v, _Move m) => skill(v, m).functions.any(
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
    int? enemy,
  }) {
    if (changedColor(v) && forced(v) == null) return [];
    final critIds = crit(v, hand);
    final ready = npReady[v] ??= v.readyNps(actualDeparture: true);
    if (hint != null && !hint.every(ready.contains)) return [];
    final choices = [
      for (int i = 0; i < 3; i++)
        hint == null
            ? [for (final i in ready) -1 - i, ...hand]
            : (i < hint.length ? [-1 - hint[i]] : hand),
    ];
    final out = <_J>[];
    final seen = <String>{};
    for (final x in choices[0])
      for (final y in choices[1])
        for (final z in choices[2]) {
          final ids = [x, y, z];
          if (ids.toSet().length != 3) continue;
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
      if (draw != null || !_same(j, m.toJson())) throw FormatException('非法技能');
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
      if (r.p.reaches(100) && r.plan?['redraw'] != null) {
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
      // 不限制整个模型的重复次数。只有搜索到极长的同回合技能链时，
      // 为避免栈溢出停止延伸这个分支，并明确保留未知上界。仍检查出卡。
      if (!greedy && used.length >= 96 && available.isNotEmpty) {
        _saveBest(f, unresolved(UnsupportedError('同回合连续 96 次技能后仍有可用操作，未排除循环')));
        available.clear();
      }
      if (greedy)
        available.removeWhere(
          (m) => skill(
            v,
            m,
          ).functions.any((f) => f.funcType == FuncType.cardReset),
        );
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
      if (here.isEmpty && !greedy && available.isNotEmpty) {'warm': true},
      if (!greedy || available.isEmpty) ...attacksNow,
      for (final m in (greedy ? available.take(1) : available))
        if (!prefer.contains(m)) m.toJson(),
    ];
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
            (m) => !skill(
              before,
              m,
            ).functions.any((x) => x.funcType == FuncType.cardReset),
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
    Map memo,
  ) async {
    final startV = (await state(path))!;
    final wave = startV.battle.waveCount;
    final draw = start(startV);
    final w = hint[wave - 1];
    final skills = [for (final move in w.skills) move.toJson()];
    final prefix = [...path, ...skills];
    final (before, redraw) = await prefixState(path, skills, []);
    if (redraw != null) return null;
    final hands = deals(draw);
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
        hint: warm ? null : w.nps,
        enemy: w.enemyTarget,
      );
      // 先试无连锁的补牌，以便更多手牌共享同一棵后续决策树。
      if (!warm && !partial && initial._waves > 1) {
        final rank = {
          for (final x in candidates)
            x: (suffixKey(before, x)?.startsWith('none/') == true ? 0 : 1),
        };
        candidates.sort((a, b) => rank[a]!.compareTo(rank[b]!));
      }
      final ordered = [
        ...candidates.where((x) => prior.contains(jsonEncode(x))),
        ...candidates
            .where((x) => !prior.contains(jsonEncode(x)))
            .take(warm ? 3 : candidates.length),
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
          final after = await state(nextPath);
          if (alias != null && after != null && !after.battle.reachedNormalCard)
            aliases[alias] = representative;
          if (after == null) {
            memo[key] = false;
          } else if (after.battle.isBattleWin) {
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
    final skillCache = <String, (List<_J>, List<_J>, TeamVerifier, _Draw?)>{};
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
        final (before, reset) = await prefixState(path, skills, used);
        skillCache[skillKey] = (prefix, played, before, reset);
      }
      final (basePath, played, before, reset) = skillCache[skillKey]!;
      final prefix = [...basePath];
      _Prob sub;
      if (reset != null) {
        if (universal ||
            branch['cards'] != null ||
            branch['next'] != null ||
            branch['nextId'] != null)
          throw FormatException('重发牌后需重新决策');
        final id = branch['redrawId'];
        if (id != null && (branch['redraw'] != null || !refs.containsKey(id)))
          throw FormatException('重发子策略引用无效');
        final key = id == null
            ? null
            : _proofHash(['redraw', prefix, reset.deck, id]);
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
            location: '$location/$i',
          );
          if (key != null) checked[key] = sub.json;
        }
      } else {
        final action = _attackOf(branch);
        validateAttack(before, branch, h, action);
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
          final after = await state(prefix);
          if (after == null) throw StateError('重放未能当回合清面');
          if (alias != null && !after.battle.reachedNormalCard)
            checked[alias] = representative;
          if (after.battle.isBattleWin) {
            if (nested != null || id != null) throw FormatException('胜利后仍有子策略');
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
      }
      p = p + sub.weight(h.ways, total);
      if (checkBudget) checked[checkpoint] = {'i': i + 1, 'p': p.json};
    }
    checked.remove(checkpoint);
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
    final g = _HandGame(initial, rules, maxNodes);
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
    if (mode == 'traceHands')
      return result('pass', {
        'trace': await g.trace(
          _obj(req['strategy']),
          List<int>.from(req['branchIndices'] ?? []),
        ),
        'pathVerified': true,
      });
    final input = _proofHash([
      'hands-cursor-20',
      mode,
      req['quest'],
      (b.niceQuest as QuestPhase).enemyHash,
      b.fieldDigest,
      req['team'],
      req['mysticCode'],
      req['options'],
      req['hintPlan'],
    ]);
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
            hint.any((w) => w.nps.isEmpty || w.nps.length > 3))
          throw FormatException('宝具前缀不完整');
        final refs = frame.putIfAbsent('refs', () => {}) as Map;
        final tree = await g.certify(
          [],
          hint,
          _child(frame),
          refs,
          frame.putIfAbsent('memo', () => {}),
        );
        nodes = g.nodes;
        if (tree == null)
          return result('unknown', {'reason': '未找到达到覆盖要求的三卡补全'});
        strategy = {...g.metadata, ...tree, 'nodes': refs};
      } else {
        g.shared = frame.putIfAbsent('shared', () => {});
        g.uncertainty = frame.putIfAbsent('uncertainty', () => {});
        _J? warm;
        if (initial._waves == 1 && frame['triedWarm'] != true) {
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
              'unresolvedActions': g.uncertainty['count'],
            });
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
      'trace': await clean.trace(strategy, []),
      'replayVerified': true,
      'coveragePercent': p.percent,
      'coverageFraction': p.json,
      'strategy': strategy,
      'handIndependent': false,
    });
  } catch (e) {
    return result('unknown', {'error': e.toString()});
  }
}
