// This file is part of the Kitsuna headless engine (AGPL-3.0).
part of 'verifier.dart';

// 有限宽度的逐面试跑。直接模拟一条合法发牌历史，只给出技能和宝具前缀。
// 每面重新按可用的技能、目标、NP、星和持续增益排序。任何截断都没有排除力。
class _WaveRoute {
  final List<_J> path, plan;
  final _Draw draw;
  final String resources;
  final int score;
  _WaveRoute(this.path, this.plan, this.draw, this.resources, this.score);
}

class _WaveSearch {
  final TeamVerifier initial;
  final List<int> actors;
  final _HandGame game;
  final watch = Stopwatch()..start();
  int simulations = 0, deepest = 0, cleared = 0, errors = 0;
  String? warning;
  _WaveSearch(this.initial, this.actors, _HandRules rules)
    : game = _HandGame(initial, rules, null);
  int leadAt(int wave) => wave <= actors.length ? actors[wave - 1] : -1;
  void issue(Object e) {
    errors++;
    warning ??= e.toString();
  }

  int moveScore(TeamVerifier v, _Move m, int lead, int variant) {
    final skill = game.skill(v, m);
    final functions = skill.functions;
    if (functions.any((f) => f.funcType == FuncType.cardReset)) return -100000;
    final aimed = m.target ?? m.slot.svt;
    final charge = functions.any((f) => f.funcType.name.startsWith('gainNp'));
    final buff = functions
        .expand((f) => f.buffs)
        .any(
          (b) => RegExp(
            'attack|damage|command|np|special|resist|defence',
            caseSensitive: false,
          ).hasMatch(b.type.name),
        );
    final needs = v.battle.onFieldAllyServants[lead]!.np < 10000;
    final group = functions.any(
      (f) =>
          f.funcTargetType.name.toLowerCase().contains('party') ||
          f.funcTargetType.name.toLowerCase().startsWith('pt'),
    );
    int n = 0;
    if (group) n += variant == 0 ? 70 : 15;
    if (buff) n += 35;
    if (aimed == lead) n += 35;
    if (m.target != null && m.target != lead) n -= 100;
    if (charge && (group || aimed == lead)) n += needs ? 130 : -25;
    if (m.slot.svt == null) n -= 10;
    if (m.enemyTarget != null && m.enemyTarget != v.battle.enemyTargetIndex)
      n -= 10;
    return n;
  }

  String resources(BattleData b) => jsonEncode([
    b.criticalStars.floor(),
    for (final s in b.nonnullPlayers)
      [
        s.np,
        for (final k in s.skillInfoList) k.chargeTurn,
        for (final buff in s.battleBuff.getAllBuffs())
          [buff.buff.id, buff.logicTurn, buff.count, buff.param],
      ],
    for (final k in b.masterSkillInfo) k.chargeTurn,
  ]);
  int value(BattleData b, int wave, int cost) {
    int n = b.criticalStars.floor() * 4 - cost * 30;
    for (final s in b.nonnullPlayers) {
      final next = s.fieldIndex == leadAt(wave + 1);
      final damage = _dealsDamage(s.getCurrentNP());
      n +=
          min(s.np, 10000) ~/
          (next
              ? 4
              : damage
              ? 10
              : 30);
      for (final k in s.skillInfoList) if (k.chargeTurn == 0) n += 80;
      n += s.battleBuff.getAllBuffs().where((a) => a.logicTurn > 0).length * 6;
    }
    return n;
  }

  bool _party(NiceFunction f) => const {
    'ptAll',
    'ptOther',
    'ptFull',
    'ptAllincludingSubMember',
  }.contains(f.funcTargetType.name);
  bool _offensive(NiceFunction f) =>
      f.funcType.name.startsWith('gainNp') ||
      f.buffs.any(
        (b) => RegExp(
          'upAtk|damage|command|special|resist|defence|chagetd|shorten',
          caseSensitive: false,
        ).hasMatch(b.type.name),
      );

  // 候选主手顺序已知时，先走一条按持续回合分配技能的完整路线。
  // 对短效礼装增伤，分别尝试放在不同面。没能清面就回到逐面搜索。
  Future<_WaveRoute?> directed(
    int masterWave,
    int burstWave,
    int deadline,
  ) async {
    final (v, _) = await game.prefixState([], [], []);
    final b = v.battle, path = <_J>[], plan = <_J>[];
    var draw = game.start(v);
    for (int wave = 1; wave <= initial._waves; wave++) {
      deepest = max(deepest, wave);
      final lead = leadAt(wave);
      if (lead < 0 || lead >= 3) return null;
      final hand = game.deals(draw).first.hand;
      final used = <_J>[];
      while (true) {
        if (watch.elapsedMicroseconds >= deadline) return null;
        final choices = game.moves(v, used).where((m) {
          final fs = game.skill(v, m).functions;
          if (fs.any((f) => f.funcType == FuncType.cardReset)) return false;
          if (m.slot.svt == null)
            return wave == masterWave && fs.any(_offensive);
          final shortTarget = fs.any(
            (f) =>
                f.funcTargetType.needNormalOneTarget &&
                _offensive(f) &&
                f.svals.firstOrNull?.Turn == 1,
          );
          if (shortTarget) return wave == burstWave && m.target == lead;
          final giveCharge = fs.any(
            (f) =>
                f.funcTargetType.needNormalOneTarget &&
                f.funcType.name.startsWith('gainNp'),
          );
          if (giveCharge)
            return m.target == lead && b.onFieldAllyServants[lead]!.np < 10000;
          if (m.slot.svt == lead)
            return fs.any(_offensive) ||
                fs.any((f) => f.funcType.name.contains('shorten'));
          return fs.any(
            (f) =>
                _party(f) &&
                _offensive(f) &&
                (f.funcType.name.startsWith('gainNp') ||
                    (f.svals.firstOrNull?.Turn ?? 0) >=
                        initial._waves - wave + 1),
          );
        }).toList();
        if (choices.isEmpty) break;
        int priority(_Move m) {
          final caster = m.slot.svt;
          final preferred =
              caster != null && actors.skip(wave - 1).contains(caster)
              ? caster
              : lead;
          final group = game.skill(v, m).functions.any(_party);
          return (group ? 1000 : 0) +
              moveScore(v, m, lead, 0) +
              (m.target == preferred ? 300 : 0);
        }

        choices.sort((a, b) => priority(b).compareTo(priority(a)));
        final j = choices.first.toJson();
        if (await game.skillStep(v, j) != null) return null;
        used.add(j);
      }
      if (!v.readyNps(actualDeparture: true).contains(lead)) return null;
      final view = TeamVerifier(b, freshBattle: initial.freshBattle);
      final actions = game.attacks(view, hand, hint: [lead]);
      if (actions.isEmpty) return null;
      final target = v.aliveEnemies().reduce(
        (a, c) => b.onFieldEnemies[a]!.hp >= b.onFieldEnemies[c]!.hp ? a : c,
      );
      final at = actions.where((a) => a['enemyTarget'] == target);
      final action =
          at
              .where(
                (a) => game.suffixKey(view, a)?.startsWith('none/') == true,
              )
              .firstOrNull ??
          at.first;
      simulations++;
      if (!await game.attack(v, action)) return null;
      cleared = max(cleared, wave);
      if (b.reachedNormalCard) return null;
      plan.add({
        'wave': wave,
        'skills': used,
        'nps': [lead],
        'enemyTarget': target,
      });
      path.addAll([...used, action]);
      if (b.isBattleWin) return _WaveRoute(path, plan, draw, '', 0);
      draw = game.next(v, draw, hand);
    }
    return null;
  }

  Future<_WaveRoute?> run() async {
    game.check(initial);
    var routes = [_WaveRoute([], [], game.start(initial), '', 0)];
    final end = initial.budget.inMicroseconds;
    _WaveRoute? fallback;
    if (actors.length >= initial._waves) {
      // 短效定向增伤与礼装分开分配，优先覆盖不同面，再尝试叠加。
      final last = initial._waves;
      for (int k = last; k >= 1; k--)
        for (final burst in {
          max(1, k - 1),
          last,
          for (int i = 1; i <= last; i++) i,
        }) {
          if (watch.elapsedMicroseconds >= end ~/ 2) break;
          try {
            final found = await directed(
              k,
              burst,
              k == last && burst == max(1, last - 1) ? end : end ~/ 2,
            );
            if (found != null) return found;
          } catch (e) {
            issue(e);
          }
        }
    }
    for (int wave = 1; wave <= initial._waves; wave++) {
      if (routes.isEmpty || watch.elapsedMicroseconds >= end) break;
      deepest = wave;
      final next = <String, _WaveRoute>{};
      final deadline =
          watch.elapsedMicroseconds +
          max(0, end - watch.elapsedMicroseconds) ~/
              (initial._waves - wave + 1);
      bool stop() =>
          watch.elapsedMicroseconds >= end ||
          next.isNotEmpty && watch.elapsedMicroseconds >= deadline;
      final leads = [
        for (final s in initial.battle.nonnullPlayers)
          if (_dealsDamage(s.getCurrentNP())) s.fieldIndex,
      ];
      leads.sort(
        (a, b) => initial.battle.onFieldAllyServants[b]!.atk.compareTo(
          initial.battle.onFieldAllyServants[a]!.atk,
        ),
      );
      if (leads.remove(leadAt(wave))) leads.insert(0, leadAt(wave));
      final tried = <String>{};
      // 首轮优先按建议主手试每个已清面状态，再尝试其余主手和蓄力顺序。
      for (final variant in [0, 1])
        for (final lead in leads)
          for (final route in routes) {
            if (stop()) break;
            try {
              final (v, _) = await game.prefixState(route.path, [], []);
              final b = v.battle;
              final hand = game.deals(route.draw).first.hand;
              final used = <_J>[];
              bool clearedHere = false;
              int afterClear = 0;
              while (!stop()) {
                final ready = v.readyNps(actualDeparture: true);
                if (ready.contains(lead)) {
                  final orders = <List<int>>[
                    [lead],
                    for (final i in ready)
                      if (i != lead) [i, lead],
                    if (ready.length == 3)
                      [...ready.where((i) => i != lead), lead],
                  ];
                  for (final order in orders) {
                    if (stop()) break;
                    // 每次检查创建独立的只读视图，避免把本回合技能前的可用性缓存复用到技能后。
                    final view = TeamVerifier(
                      b,
                      freshBattle: initial.freshBattle,
                    );
                    final cards = game.attacks(view, hand, hint: order);
                    final targets = <int>{};
                    for (final action in cards) {
                      if (!targets.add(action['enemyTarget']) || stop())
                        continue;
                      final path = [...route.path, ...used, action];
                      if (!tried.add(jsonEncode(path))) continue;
                      final saved = v.save();
                      try {
                        simulations++;
                        if (!await game.attack(
                          v,
                          action,
                          discardHistory: false,
                        ))
                          continue;
                        cleared = max(cleared, wave);
                        clearedHere = !b.reachedNormalCard;
                        final plan = [
                          ...route.plan,
                          {
                            'wave': wave,
                            'skills': [...used],
                            'nps': order,
                            'enemyTarget': action['enemyTarget'],
                          },
                        ];
                        if (b.isBattleWin) {
                          final found = _WaveRoute(
                            path,
                            plan,
                            route.draw,
                            '',
                            0,
                          );
                          if (!b.reachedNormalCard && route.score >= 0)
                            return found;
                          fallback ??= found;
                          continue;
                        }
                        final key = resources(b);
                        final score =
                            value(b, wave, used.length) -
                            (b.reachedNormalCard || route.score < 0
                                ? 100000
                                : 0);
                        if (!next.containsKey(key) ||
                            next[key]!.score < score) {
                          next[key] = _WaveRoute(
                            path,
                            plan,
                            game.next(v, route.draw, hand),
                            key,
                            score,
                          );
                        }
                      } catch (e) {
                        issue(e);
                      } finally {
                        v.restore(saved);
                      }
                    }
                    if (clearedHere) break;
                  }
                }
                if (clearedHere && afterClear++ >= 1) break;
                final choices = game.moves(v, used);
                final scores = {
                  for (final m in choices) m: moveScore(v, m, lead, variant),
                };
                choices.removeWhere((m) => scores[m]! <= -100000);
                choices.sort((a, b) => scores[b]!.compareTo(scores[a]!));
                if (choices.isEmpty) break;
                final j = choices.first.toJson();
                if (await game.skillStep(v, j) != null) break;
                used.add(j);
              }
            } catch (e) {
              issue(e);
            }
          }
      routes =
          (next.values.toList()..sort((a, b) => b.score.compareTo(a.score)))
              .take(6)
              .toList();
    }
    return fallback;
  }
}

Future<_J> suggestWaves(TeamVerifier initial, _J req) async {
  final search = _WaveSearch(
    initial,
    (req['waveActors'] as List? ?? []).map((i) => i is int ? i : -1).toList(),
    _HandRules(req['options'] ?? {}),
  );
  final route = await search.run();
  return {
    'status': route == null ? 'notFound' : 'hint',
    'kind': 'waveHint',
    'replayVerified': false,
    'handIndependent': false,
    'waves': initial._waves,
    'simulations': search.simulations,
    'deepestWave': search.deepest,
    'clearedWaves': search.cleared,
    'ms': search.watch.elapsedMilliseconds,
    if (route != null) 'plan': route.plan,
    if (search.warning != null) 'warning': search.warning,
  };
}
