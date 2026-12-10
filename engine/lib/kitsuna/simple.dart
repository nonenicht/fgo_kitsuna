part of 'verifier.dart';

// 每面只有甲、乙两种入口。指令为技能、一次可见手牌判断或三卡模板。
// 每个节点只绑定一次。所有进入相同节点的历史都执行同一条指令。
class _More implements Exception {}

class _BadRule implements Exception {}

class _Limit implements Exception {}

class _Clock {
  final Duration budget;
  final Stopwatch time = Stopwatch()..start();
  int calls = 0, checks = 0;
  _Clock(this.budget);
  void tick() {
    if (++checks > 1 && time.elapsed > budget) throw _Limit();
  }
}

int _colour(TeamVerifier v, int i) =>
    v.battle.onFieldAllyServants[i ~/ 5]!.getCards()[i % 5].cardType;
bool _fits(_J p, TeamVerifier v, int i) =>
    (p['lockedSlot']==null || p['lockedSlot']==i%5) &&
    (p['svt'] == null || p['svt'] == i ~/ 5) &&
    (p['color'] == null || p['color'] == _colour(v, i));
List<_J> _patterns(TeamVerifier v, int i) => [
  {},
  {'color': _colour(v, i)},
  {'svt': i ~/ 5},
  {'svt': i ~/ 5, 'color': _colour(v, i)},
];
bool _test(_J t, TeamVerifier v, List<int> h) {
  final n = h.where((i) => _fits(t, v, i)).length;
  return t['eq'] == true ? n == t['n'] : n >= t['n'];
}

Iterable<_J> _tests() sync* {
  for (final p in <_J>[
    for (int s = -1; s < 3; s++)
      for (int c = 0; c <= 3; c++)
        if (s >= 0 || c > 0) {if (s >= 0) 'svt': s, if (c > 0) 'color': c},
  ]) {
    for (int n = 1; n <= 5; n++) {
      yield {...p, 'n': n};
      if (n < 5) yield {...p, 'n': n, 'eq': true};
    }
  }
}

final _perms = <int, List<List<int>>>{};
List<List<int>> _orders(int n, int mask) =>
    _perms.putIfAbsent(n * 8 + mask, () => _makeOrders(n, mask));
List<List<int>> _makeOrders(int n, int mask) {
  final a = List.generate(n, (i) => i);
  final out = [a];
  for (int i = 0; i < n; i++)
    if (mask & (1 << i) != 0) {
      for (int j = i + 1; j < n; j++)
        if (mask & (1 << j) != 0) {
          for (final t in [...out]) {
            final z = [...t];
            z[i] = t[j];
            z[j] = t[i];
            if (!out.any((x) => x.join() == z.join())) out.add(z);
          }
        }
    }
  return out;
}

bool _matches(_J rule, _J a, TeamVerifier v) {
  if (rule['enemy'] != a['enemyTarget']) return false;
  final cards = _maps(a['cards']), pat = _maps(rule['cards']);
  if (pat.length != 3) return false;
  for (final perm in _orders(3, rule['swap'] ?? 0)) {
    bool ok = true;
    for (int i = 0; i < 3; i++) {
      final p = pat[perm[i]], c = cards[i];
      if (p['np'] != c['np'] ||
          c['np'] == null && !_fits(p, v, c['svt'] * 5 + c['card'])) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

Iterable<_J> _templates(TeamVerifier v, _J a, bool last) sync* {
  final cards = _maps(a['cards']);
  final opts = [
    for (final c in cards)
      c['np'] != null
          ? <_J>[
              {'np': c['np']},
            ]
          : _patterns(v, c['svt'] * 5 + c['card']),
  ];
  final normal = [
    for (int i = 0; i < 3; i++)
      if (cards[i]['np'] == null) i,
  ].fold<int>(0, (m, i) => m | (1 << i));
  for (final x in opts[0])
    for (final y in opts[1])
      for (final z in opts[2]) {
        final ps = [x, y, z];
        for (final m in [0, 3, 5, 6, 7]) {
          if ((m & normal) != m) continue;
          if (m != 0 &&
              _orders(3, m).every((p) => _same([for (final i in p) ps[i]], ps)))
            continue;
          for (int lane = 0; lane <= (last ? 0 : 1); lane++)
            yield {
              'cards': ps,
              'enemy': a['enemyTarget'],
              'lane': lane,
              if (m != 0) 'swap': m,
            };
        }
      }
}

// 输入来自本机存档或重放时同样检查语法，禁止物理卡、优先级和隐藏分支。
void _validateRules(Map program, int waves) {
  final seen = <String>{};
  void pattern(_J p, bool test) {
    if (p.keys.any(
          (k) => ![
            'svt',
            'color',
            if (!test) 'lockedSlot',
            if (test) ...['n', 'eq'],
          ].contains(k),
        ) ||
        p.containsKey('lockedSlot') && (p['lockedSlot'] is! int || ![0,1,2,3,4].contains(p['lockedSlot']) || p['svt']==null || p['color']==null) ||
        p.containsKey('svt') && ![0, 1, 2].contains(p['svt']) ||
        p.containsKey('color') && ![1, 2, 3].contains(p['color']) ||
        test &&
            (![1, 2, 3, 4, 5].contains(p['n']) ||
                p['eq'] != null && p['eq'] is! bool ||
                p['svt'] == null && p['color'] == null))
      throw _BadRule();
  }

  void walk(String k, int w, bool tested) {
    if (!program.containsKey(k) || !seen.add(k)) return;
    final a = _obj(program[k]);
    if (a['test'] != null) {
      final ts = _maps(a['test']);
      if (tested || ts.isEmpty || ts.length > 2 || a.length != 1)
        throw _BadRule();
      for (final t in ts) pattern(t, true);
      walk(k + 'y', w, true);
      walk(k + 'n', w, true);
    } else if (a['cards'] != null) {
      final ps = _maps(a['cards']);
      if (ps.length != 3 ||
          ![0, 1].contains(a['lane']) ||
          a['enemy'] is! int ||
          ![0, 3, 5, 6, 7].contains(a['swap'] ?? 0) ||
          a.keys.any((k) => !['cards', 'lane', 'enemy', 'swap'].contains(k)))
        throw _BadRule();
      for (int i = 0; i < 3; i++) {
        final p = ps[i];
        if (p['np'] != null) {
          if (p.length != 1 ||
              ![0, 1, 2].contains(p['np']) ||
              ((a['swap'] ?? 0) & (1 << i)) != 0)
            throw _BadRule();
        } else {
          pattern(p, false);
        }
      }
      if (w < waves) walk('${w + 1}:${a['lane']}', w + 1, false);
    } else if (a['skill'] is Map && a.length == 1) {
      walk(k + 's', w, tested);
    } else if (a['miss'] != true || a.length != 1)
      throw _BadRule();
  }

  walk('1:0', 1, false);
  if (seen.length != program.length) throw _BadRule();
}

class _Choices {
  final String key;
  final Map<String, _J> options = {};
  final bool tested;
  _Choices(this.key, this.tested);
  void add(_J a) {
    options.putIfAbsent(jsonEncode(a), () => a);
  }
}

// 同一操作历史共享结算；只在 Laplace 确认普通卡未执行时合并同卡链的未用尾牌。
class _Simple {
  final _HandGame g;
  final _Clock clock;
  final bool full, exact, reading;
  final List<_WavePlan>? hint;
  final Map program;
  final Map<String, _J> aliases;
  final Map<String, bool> outcomes;
  final Map<String, _Prob> memo = {};
  final Map<String, List<_J>> actions = {};
  // 同一固定程序中，只复用对全部发牌都成功的证明。强制出卡与自然牌库分开。
  final Set<String> universalWins = {};
  final Set<String> expanded = {};
  (String, TeamVerifier, List<int>, _J)? counter;
  _Choices? missing;
  bool uncertain = false;
  String? reason;
  _Simple(
    this.g,
    this.clock,
    this.program,
    this.aliases,
    this.outcomes, {
    this.full = false,
    this.exact = false,
    this.reading = false,
    this.hint,
  });
  bool get all => g.rules.coverage == 100;
  void problem(Object e) {
    uncertain = true;
    reason ??= e.toString();
  }

  // 只在固定程序的真实牌库检查中使用。每个深度只保留当前历史，
  // 完成一手或一种填法后保存精确部分和 / 最坏概率。
  Map? progress;
  Map? frame(String slot, String identity) {
    final p = progress;
    if (p == null) return null;
    if (p[slot]?['id'] != identity) p[slot] = <String, dynamic>{'id': identity};
    return p[slot] as Map;
  }

  Future<_Prob> run() => draw([], g.start(g.initial), '1:0', false, []);
  Future<_Prob> draw(
    List<_J> path,
    _Draw deck,
    String key,
    bool tested,
    List<_J> used,
  ) async {
    final canShare = reading && all;
    final id = canShare
        ? jsonEncode([path, key, deck.forced, if (deck.forced) deck.deck])
        : '';
    if (canShare && !full && universalWins.contains(id)) return _Prob.one;
    final cache = jsonEncode([path, deck.deck, deck.forced, key]);
    if (memo.containsKey(cache)) return memo[cache]!;
    if (reading) {
      final batch = await terminal(path, deck, key);
      if (batch != null) {
        if (canShare && full && batch.reaches(100)) universalWins.add(id);
        return memo[cache] = batch;
      }
    }
    final total = _choose(deck.deck.length, 5);
    final saved = frame('draw:$key', cache);
    var p = _Prob.read(saved?['p']);
    int done = saved?['ways'] ?? 0;
    final hands = g.deals(deck);
    if(saved!=null)saved['count']=hands.length;
    for (int i = saved?['i'] ?? 0; i < hands.length; i++) {
      final h = hands[i];
      clock.tick();
      _Prob q;
      try {
        q = await step(path, deck, h.hand, key, tested, used);
      } on _More {
        rethrow;
      } on _Limit {
        rethrow;
      } on _BlockedMove {
        q = _Prob.zero;
      } on _Departed {
        q = _Prob.zero;
      } on _IllegalChoice {
        q = _Prob.zero;
      } catch (e) {
        problem(e);
        q = _Prob.zero;
      }
      if (all && !q.reaches(100)) return _Prob.zero;
      p = p + q.weight(h.ways, total);
      done += h.ways;
      if (saved != null) {
        saved['i'] = i + 1;
        saved['ways'] = done;
        saved['p'] = p.json;
      }
      if (!all &&
          key == '1:0' &&
          !(p + _Prob.one.weight(total - done, total)).reaches(
            g.rules.coverage,
          ))
        return _Prob.zero;
    }
    if (canShare && full && p.reaches(100)) universalWins.add(id);
    return memo[cache] = p;
  }

  List<_J> legal(TeamVerifier v, List<int> h, String prefix) {
    final k = prefix + '/' + h.join(',');
    return actions[k] ??= g.attacks(v, h);
  }

  // 独立搜索固定技能和宝具前缀，普通卡只能补位，不能实际出手。
  // 这个子问题的排除结论永远不用于排除一般策略。
  bool simpleOnly = false;
  bool useFloor = false;
  bool pureOnly = false;
  Map<String, _Choices>? optionsCache;
  List<List<_WavePlan>>? library;
  void offer(
    TeamVerifier v,
    List<int> h,
    String key,
    bool tested,
    List<_J> used,
    String prefix,
  ) {
    missing ??= _Choices(key, tested || pureOnly || simpleOnly);
    final m = missing!;
    if (m.key != key || !expanded.add(jsonEncode([key, prefix, h]))) return;
    final w = v.battle.waveCount;
    if (pureOnly) {
      final ready = v.readyNps(actualDeparture: true);
      for (int mask = 1; mask < (1 << ready.length); mask++) {
        final chosen = [
          for (int j = 0; j < ready.length; j++)
            if ((mask & (1 << j)) != 0) ready[j],
        ];
        for (final order in TeamVerifier.permutations(chosen))
          for (final target in v.aliveEnemies()) {
            m.add({
              'enemy': target,
              'lane': 0,
              'cards': [
                for (final i in order) {'np': i},
                for (int j = order.length; j < 3; j++) <String, dynamic>{},
              ],
            });
          }
      }
      for (final x in g.moves(v, used, allowRepeat: true)) {
        if (x.choice == -1) {
          problem('技能选择未展开');
          continue;
        }
        m.add({'skill': x.toJson()});
      }
      return;
    }
    if (simpleOnly) {
      // 不绑定任何普通卡。所有合法宝具位置、技能和再次释放仍可枚举。
      final seen = <String>{};
      for (final a in legal(v, h, prefix)) {
        final row = {
          'enemy': a['enemyTarget'],
          'lane': 0,
          'cards': [
            for (final c in _maps(a['cards']))
              if (c['np'] != null) {'np': c['np']} else <String, dynamic>{},
          ],
        };
        if (seen.add(jsonEncode(row))) m.add(row);
      }
      for (final x in g.moves(v, used, allowRepeat: true)) {
        if (x.choice == -1) {
          problem('技能选择未展开');
          continue;
        }
        m.add({'skill': x.toJson()});
      }
      return;
    }
    if (library != null) {
      // 同一面可从任意样例接续。只使用与当前技能前缀相符的下一步，
      // 不继承样例的战斗结果。判断和后续入口仍是全局共享的决策变量。
      final ends = <_WavePlan>[];
      for (final script in library!) {
        final plan = script[w - 1];
        if (used.length > plan.skills.length ||
            !_same(
              used,
              plan.skills.take(used.length).map((x) => x.toJson()).toList(),
            ))
          continue;
        if (used.length < plan.skills.length) {
          m.add({'skill': plan.skills[used.length].toJson()});
        } else {
          ends.add(plan);
        }
      }
      // 先试无条件简单出卡，再试可见条件。保留不同宝具分工和跨面入口。
      for (final plan in ends) {
        if (plan.nps.length > 3 ||
            !plan.nps.every(v.readyNps(actualDeparture: true).contains))
          continue;
        for (final lane in [0, if (w < g.initial._waves) 1]) {
          m.add({
            'cards': [
              for (final n in plan.nps) {'np': n},
              for (int i = plan.nps.length; i < 3; i++) <String, dynamic>{},
            ],
            'enemy': plan.enemyTarget ?? 0,
            'lane': lane,
          });
        }
      }
      if (!tested)
        for (final t in _preds.where((t) => t['n'] == 1 && t['eq'] != true))
          m.add({
            'test': [t],
          });
      for (final plan in ends) {
        for (final a in g.attacks(
          v,
          h,
          hint: plan.nps,
          interleave: true,
          enemy: plan.enemyTarget,
        )) {
          for (final t in _templates(v, a, w == g.initial._waves)) m.add(t);
        }
      }
      return;
    }
    if (hint != null) {
      final plan = hint![w - 1];
      if (used.length < plan.skills.length) {
        m.add({'skill': plan.skills[used.length].toJson()});
        return;
      }
      for (final a in g.attacks(
        v,
        h,
        hint: plan.nps,
        interleave: true,
        enemy: plan.enemyTarget,
      )) {
        for (final t in _templates(v, a, true)) m.add(t);
      }
    } else {
      for (final a in legal(v, h, prefix)) {
        for (final t in _templates(v, a, w == g.initial._waves)) m.add(t);
      }
      for (final x in g.moves(v, used, allowRepeat: true)) {
        if (x.choice == -1) {
          problem('无法枚举技能选项');
          continue;
        }
        m.add({'skill': x.toJson()});
      }
    }
  }

  // 固定程序的连续技能不观察手牌。第一次强制换手之前只重放一次。
  final resets = <String, (List<_J>, _Draw, String)?>{};
  Future<_Prob> step(
    List<_J> path,
    _Draw deck,
    List<int> h,
    String key,
    bool tested,
    List<_J> used,
  ) async {
    final v = (await g.state(path))!, prefix = jsonEncode(path);
    final raw = program[key];
    if (raw == null) {
      if (reading) return _Prob.zero;
      final ck = all ? jsonEncode([key, tested, used, prefix, h]) : '';
      if (all && optionsCache?[ck] != null) {
        missing = optionsCache![ck];
      } else {
        offer(v, h, key, tested, used, prefix);
        if (all && !uncertain && optionsCache != null) {
          if (optionsCache!.length >= 8)
            optionsCache!.remove(optionsCache!.keys.first);
          optionsCache![ck] = missing!;
        }
      }
      if (all) throw _More();
      // 部分策略的乐观上界。95% 要沿所有尚可能成功的历史收集该节点的动作。
      return _Prob.one;
    }
    final a = _obj(raw);
    if (a['miss'] == true) return _Prob.zero;
    if (a['test'] != null) {
      final yes = _maps(a['test']).every((t) => _test(t, v, h));
      return step(path, deck, h, key + (yes ? 'y' : 'n'), true, used);
    }
    if (a['skill'] != null) {
      if (reading && used.isEmpty && program[key + 's']?['skill'] != null) {
        final id = jsonEncode([prefix, key]);
        // 已经确认换手时，后续只取决于相同的战斗历史和规则入口。
        final savedReset = frame('reset:$key', id);
        if (savedReset?['p'] != null) return _Prob.read(savedReset!['p']);
        if (!resets.containsKey(id)) {
          final fresh = (await g.prefixState(path, [], [])).$1;
          final moves = <_J>[];
          var k = key;
          if (resets.length >= 128) resets.clear();
          while (program[k]?['skill'] != null) {
            final action = _obj(program[k]['skill']);
            if (!_same(g.parse(action).toJson(), action)) throw _BadRule();
            moves.add(action);
            k += 's';
            final replacement = await g.skillStep(fresh, action);
            if (replacement != null) {
              resets[id] = (moves, replacement, k);
              break;
            }
          }
          resets.putIfAbsent(id, () => null);
        }
        final hit = resets[id];
        if (hit != null) {
          final value = await draw(
            [...path, ...hit.$1],
            hit.$2,
            hit.$3,
            tested,
            hit.$1,
          );
          if (savedReset != null && !uncertain) savedReset['p'] = value.json;
          return value;
        }
      }
      final j = _obj(a['skill']);
      if (!_same(g.parse(j).toJson(), j)) throw _BadRule();
      final next = [...path, j], after = (await g.state(next))!;
      final reset = g.redraw(v, after, j);
      if (reset != null)
        return draw(next, reset, key + 's', tested, [...used, j]);
      return step(next, deck, h, key + 's', tested, [...used, j]);
    }
    final choices = _fills(g, v, h, a);
    bool any = false;
    final saved = progress == null
        ? null
        : frame('play:$key', jsonEncode([path, deck.deck, deck.forced, h]));
    var worst = saved?['p'] == null ? _Prob.one : _Prob.read(saved!['p']);
    int ordinal = 0;
    void advance() {
      if (saved != null) {
        saved['i'] = ordinal;
        saved['p'] = worst.json;
      }
    }

    for (final action in choices) {
      any = true;
      if (++ordinal <= (saved?['i'] ?? 0)) continue;
      final suffix = g.suffixKey(v, action);
      final alias = suffix == null ? null : prefix + '/' + suffix;
      final rep = aliases[alias] ?? action;
      final next = [...path, rep], id = jsonEncode(next);
      if (!outcomes.containsKey(id)) {
        clock.tick();
        clock.calls++;
        final depth = v.save();
        try {
          final ok = await g.attack(v, rep, discardHistory: false);
          if (!ok || pureOnly && v.battle.reachedNormalCard) {
            failed.add(id);
            outcomes[id] = false;
            counter ??= (key, v, h, action);
            return _Prob.zero;
          }
          if (alias != null && !v.battle.reachedNormalCard)
            aliases[alias] = rep;
          outcomes[id] = v.battle.isBattleWin;
        } finally {
          v.restore(depth);
        }
      }
      if (outcomes[id] == true) {
        advance();
        continue;
      }
      // 失败与成功进入下一面必须分开存储。
      if (failed.contains(id)) return _Prob.zero;
      final after = await g.state(next);
      if (after == null) {
        failed.add(id);
        return _Prob.zero;
      }
      final q = await draw(
        next,
        g.next(after, deck, h, universal: full),
        "${after.battle.waveCount}:${a['lane']}",
        false,
        [],
      );
      if (worst.better(q)) worst = q;
      if (worst.n == BigInt.zero) return worst;
      advance();
    }
    return any ? worst : _Prob.zero;
  }

  Set<String> failed = {};
}

// 手牌掩码索引：只列模板允许的普通卡排列，暴击仍按当手决定。
Iterable<_J> _fills(_HandGame g, TeamVerifier v, List<int> h, _J a) sync* {
  final target = a['enemy'];
  if (!v.aliveEnemies().contains(target) ||
      g.changedColor(v) && g.forced(v) == null)
    return;
  final ps = _maps(a['cards']),
      ready = g.npReady[v] ??= v.readyNps(actualDeparture: true);
  final np = ps.where((p) => p['np'] != null).map((p) => p['np']).toList();
  if (np.isEmpty && !g.allowsFaces(v) || ps.any((p)=>p['lockedSlot']!=null) && g.forced(v)==null) return;
  if (np.toSet().length != np.length || !np.every(ready.contains)) return;
  final crit = g.crit(v, h), seen = <int>{};
  for (final perm in _orders(3, a['swap'] ?? 0)) {
    final masks = [
      for (final i in perm)
        ps[i]['np'] != null
            ? 1 << (15 + (ps[i]['np'] as int))
            : h.fold<int>(0, (m, c) => _fits(ps[i], v, c) ? m | (1 << c) : m),
    ];
    Iterable<_J> rec(int j, int used, int code, List<_J> cards) sync* {
      if (j == 3) {
        if (seen.add(code)) yield {'enemyTarget': target, 'cards': cards};
        return;
      }
      for (int bits = masks[j] & ~used; bits != 0; bits &= bits - 1) {
        final b = bits & -bits, i = b.bitLength - 1;
        yield* rec(j + 1, used | b, code * 32 + i, [
          ...cards,
          if (i >= 15) {'np': i - 15} else g.face(v, i, crit),
        ]);
      }
    }

    yield* rec(0, 0, 0, []);
  }
}

// 宝具清场证书。枚举尾牌的卡链类别，不展开连续发牌历史。
// 同一类只有确实没有执行普通卡时才可复用。失败只让位给常规检查。
Future<bool> _npAll(
  _Simple s,
  List<_J> path,
  String key,
  Map done, [
  TeamVerifier? parent,
]) async {
  final memo = _proofHash([path, key]);
  if (done[memo] == true) return true;
  final g = s.g;
  final v = parent ?? (await g.prefixState([], [], [])).$1;
  while (s.program[key]?['skill'] != null) {
    final j = _obj(s.program[key]['skill']);
    if (!_same(g.parse(j).toJson(), j)) return false;
    await g.skillStep(v, j, keep: true);
    path = [...path, j];
    key += 's';
  }
  if (s.program[key]?['cards'] == null) return false;
  final a = _obj(s.program[key]), ps = _maps(a['cards']);
  final n = ps.takeWhile((c) => c['np'] != null).length;
  if (n == 0 ||
      ps.skip(n).any((p) => p.isNotEmpty) ||
      g.changedColor(v) && g.forced(v) == null)
    return false;
  final deck = g.start(v).deck, seen = <String>{};
  // 同一个可撤销战斗对象会跨面变化，每次重新建立卡链分类缓存。
  final local = _HandGame(g.initial, g.rules, null);
  // 所有补位均允许，枚举可能出现的物理尾牌。暴击只作用于未执行的普通卡。
  if (!v.aliveEnemies().contains(a['enemy'])) return false;
  final np = ps.take(n).map((p) => p['np'] as int).toSet();
  if (np.length != n || !np.every(v.readyNps(actualDeparture: true).contains))
    return false;
  final tuples = n == 3
      ? [<int>[]]
      : n == 2
      ? [
          for (final i in deck) [i],
        ]
      : [
          for (final i in deck)
            for (final j in deck)
              if (i != j) [i, j],
        ];
  for (final t in tuples) {
    final action = <String, dynamic>{
      'enemyTarget': a['enemy'],
      'cards': [...ps.take(n), for (final i in t) g.face(v, i, {})],
    };
    final k = n == 3 ? 'three' : local.suffixKey(v, action);
    if (k == null) return false;
    if (!seen.add(k)) continue;
    final edge = _proofHash([memo, k]);
    if (done[edge] == true) continue;
    s.clock.tick();
    s.clock.calls++;
    final depth = v.save();
    try {
      if (!await g.attack(v, action, discardHistory: false) ||
          v.battle.reachedNormalCard)
        return false;
      if (!v.battle.isBattleWin &&
          !await _npAll(
            s,
            [...path, action],
            '${v.battle.waveCount}:${a['lane']}',
            done,
            v,
          ))
        return false;
      done[edge] = true;
    } finally {
      v.restore(depth);
    }
  }
  done[memo] = true;
  return true;
}

_J _seed(List<_WavePlan> plan, [List? original]) {
  final p = <String, dynamic>{};
  for (final w in plan) {
    String k = '${w.wave}:0';
    for (final j in w.skills) {
      p[k] = {'skill': j.toJson()};
      k += 's';
    }
    final pattern = original?[w.wave - 1]?['cardPattern'];
    final explicit =
        pattern is List &&
        pattern.length == 3 &&
        pattern.every((x) => x is int && x >= -1) &&
        _same(pattern.where((x) => x >= 0).toList(), w.nps);
    p[k] = {
      'cards': original?[w.wave-1]?['fixedCards'] ?? (explicit
          ? [
              for (final i in pattern)
                if (i < 0) <String, dynamic>{} else {'np': i},
            ]
          : [
              for (final n in w.nps) {'np': n},
              for (int i = w.nps.length; i < 3; i++) <String, dynamic>{},
            ]),
      'enemy': w.enemyTarget ?? 0,
      'lane': 0,
    };
  }
  return p;
}

_J _reference(List<_J> plan) {
  final p = <String, dynamic>{};
  for (int i = 0; i < plan.length; i++) {
    final w = plan[i];
    String k = '${i + 1}:0';
    for (final j in _maps(w['skills'])) {
      p[k] = {'skill': j};
      k += 's';
    }
    p[k] = {
      'cards': [
        for (final c in _maps(w['cards']))
          {
            for (final e in c.entries)
              if (['svt', 'color', 'np'].contains(e.key) && e.value != null)
                e.key: e.value,
          },
      ],
      'enemy': w['enemyTarget'] ?? 0,
      'lane': 0,
    };
  }
  return p;
}

List<_J> _preds = _tests().toList();
int _count(_Choices m, bool all) =>
    m.options.length +
    (all ? 0 : 1) +
    (m.tested ? 0 : _preds.length + _preds.length * (_preds.length - 1) ~/ 2);
_J _option(_Choices m, int i, bool all) {
  if (i < m.options.length) return m.options.values.elementAt(i);
  i -= m.options.length;
  if (!all) {
    if (i == 0) return {'miss': true};
    i--;
  }
  if (i < _preds.length)
    return {
      'test': [_preds[i]],
    };
  i -= _preds.length;
  for (int j = 0; j < _preds.length; j++) {
    final n = _preds.length - j - 1;
    if (i < n)
      return {
        'test': [_preds[j], _preds[j + 1 + i]],
      };
    i -= n;
  }
  throw StateError('规则编号无效');
}

Future<_J> _bounded(TeamVerifier initial, _J req, _HandRules rules) async {
  final mode = req['mode'],
      replay = mode == 'replayHands',
      reference = req['referencePlan'] != null;
  final exact = mode == 'proveHands' && !reference;
  final simpleOnly = !replay && req['options']?['simpleOnly'] == true;
  final pureSearch = exact && req['pureOnly'] == true;
  final hint = mode == 'certifyHands' ? _WavePlan.parse(req['hintPlan']) : null;
  final input = _proofHash([
    'simple-9',
    pureSearch,
    mode,
    (initial.battle.niceQuest as QuestPhase).enemyHash,
    req['quest'],
    req['team'],
    req['mysticCode'],
    req['options'],
    req['hintPlan'],
    req['referencePlan'],
    if (mode == 'certifyHands') ...[req['jointProgram'], req['teamPlans']],
    initial.battle.fieldDigest,
  ]);
  final cursor = req['cursor'],
      f = cursor == null ? <String, dynamic>{} : _obj(cursor['frame']);
  if (cursor != null && cursor['check'] != _proofHash([input, f]))
    throw FormatException('简明打法断点不匹配');
  final prior = (f['nodes'] ?? 0) as int;
  final sw = Stopwatch()..start();
  final multiplier = req['fastCertificateOnly'] == true ? 1 : 1 << ((f['retry'] ?? 0) as int).clamp(0, 25);
  final clock = _Clock(
    replay || req['uninterrupted'] == true || exact && (f['retry'] ?? 0) >= 26
        ? const Duration(days: 36500)
        : Duration(
                microseconds: max(
                  req['fastCertificateOnly'] != true && (f['fixedSlices'] ?? 0) >= 3 ? 1000000 : 1000,
                  initial.budget.inMicroseconds,
                ),
              ) *
              multiplier,
  );
  _J result(String status, [_J extra = const {}]) => {
    'proofModel': 'hands-v1',
    'simpleModel': 1,
    if((f['wide']?['cardReview']??f['lastReview'])!=null)'cardReview':f['wide']?['cardReview']??f['lastReview'],
    if (f['example'] != null) 'failedExample': f['example'],
    if (f['screened'] == true) 'screened': true,
    if (f['universal'] == true && extra['zeroCardIncome']!=true) 'allActionsVerified': true,
    if (f['universal'] == true && f['wide']?['floors'] != null)
      'resourceFloors': f['wide']['floors'],
    if (pureSearch) 'pureOnly': true,
    if (f['npState'] != null) 'npState': f['npState'],
    'status': status,
    'nodes': clock.calls,
    'totalNodes': prior + clock.calls,
    'waves': initial._waves,
    'ms': sw.elapsedMilliseconds,
    'replayVerified': false,
    ...extra,
  };
  _J pending() {
    f['nodes'] = prior + clock.calls;
    return result('pending', {
      'cursor': {
        'frame': f,
        'totalNodes': f['nodes'],
        'check': _proofHash([input, f]),
      },
    });
  }

  if (mode == 'certifyHands' && (hint == null || hint.length != initial._waves))
    return result('unknown', {'reason': '建议面数不匹配'});
  final library = hint != null && req['teamPlans'] != null
      ? [for (final a in req['teamPlans'] as List) _WavePlan.parse(a)!]
      : null;
  if (library != null && cursor == null) f['seedDone'] = true;
  final previousProgress = jsonEncode([f['progress'], f['wide']]);
  final previousEdges = (f['npDone'] as Map?)?.length ?? 0;
  final stack = f.putIfAbsent('stack', () => []) as List;
  final program = _obj(
    f.putIfAbsent(
      'program',
      () => replay
          ? _obj(req['strategy']['program'])
          : reference
          ? _reference(_maps(req['referencePlan']))
          : library != null
          ? <String, dynamic>{}
          : hint != null
          ? (req['jointProgram'] == null
                ? _seed(hint, req['hintPlan'])
                : _obj(req['jointProgram']))
          : <String, dynamic>{},
    ),
  );
  final aliases = <String, _J>{}, outcomes = <String, bool>{};
  final optionsCache = <String, _Choices>{};
  final rejected = <String>{};
  final g = _HandGame(initial, rules, null)..check(initial);
  bool advanced = false;
  void back() {
    if (stack.isEmpty) {
      f['end'] = true;
      return;
    }
    final top = stack.removeLast() as Map;
    program.remove(top['key']);
    f['next'] = top['i'] + 1;
  }

  try {
    while (f['end'] != true) {
      if (advanced &&
          clock.time.elapsed >= initial.budget &&
          !replay &&
          req['uninterrupted'] != true)
        return pending();
      advanced = false;
      final audit = f['final'] == true || replay;
      final fixed = audit || reference || hint != null && f['seedDone'] != true;
      if (audit || fixed) _validateRules(program, initial._waves);
      if (simpleOnly &&
          fixed &&
          program.values.any(
            (a) =>
                a['test'] != null ||
                a['miss'] == true ||
                a['cards'] != null &&
                    _maps(a['cards'])
                        .any((c) => c.isNotEmpty && c['np'] == null && c['lockedSlot']==null),
          )) {
        return result('unknown', {'reason': '主搜索只接受固定操作、任意补位或强制五张后的固定卡'});
      }
      if (audit && replay && req['strategy']['model'] != 'simple-1')
        throw _BadRule();
      if (f['final'] == true && f['shrink'] == true && !replay) {
        final options = _weaker(program).toList();
        int i = f['relax'] ?? 0;
        if (i < options.length) {
          final q = options[i];
          try {
            final v = _Simple(
              _HandGame(initial, rules, null),
              _Clock(const Duration(milliseconds: 400)),
              q,
              {},
              {},
              reading: true,
            );
            _validateRules(q, initial._waves);
            final ok =
                await _npAll(v, [], '1:0', {}) ||
                (await v.run()).reaches(rules.coverage);
            if (ok) {
              program.clear();
              program.addAll(q);
              i = -1;
            }
          } on _Limit {
            // 简化超时保留原规则，直接继续独立认证。
          } catch (_) {}
          f['relax'] = i + 1;
          f['retry'] = 0;
          advanced = true;
          continue;
        }
        f.remove('shrink');
      }
      final game = audit ? _HandGame(initial, rules, null) : g;
      game.check(initial);
      final s = _Simple(
        game,
        clock,
        program,
        audit ? {} : aliases,
        audit ? {} : outcomes,
        reading: fixed,
        exact: exact,
        hint: hint,
      );
      if (!audit) s.failed = rejected;
      s.library = library;
      s.simpleOnly = simpleOnly;
      s.useFloor=rules.coverage==100 && !reference && !pureSearch &&
          req['options']?['strictCardWaves']!=true &&
          (replay ? (req['strategy']?['zeroCardIncome']==true) : simpleOnly);
      s.pureOnly = pureSearch;
      s.optionsCache = optionsCache;
      var p = _Prob.zero;
      if (fixed && !replay)
        s.progress = f.putIfAbsent('progress', () => <String, dynamic>{});
      bool pure = false;
      try {
        if (fixed) {
          if (f['npMiss'] != true) {
            try {
              pure = !program.values.any((a)=>a['cards']!=null && _maps(a['cards']).every((c)=>c['np']==null)) && await _npAll(
                s,
                [],
                '1:0',
                f.putIfAbsent('npDone', () => <String, dynamic>{}),
              );
            } on _Limit {
              rethrow;
            } catch (_) {
              pure = false;
            }
            if (hint != null &&
                !audit &&
                f['seedDone'] != true &&
                f['repairs'] == null) {
              f['npState'] = pure ? 'certifying' : 'needsReview';
            }
            if (!pure) {
              f['npMiss'] = true;
              f.remove('npDone');
              if (req['npProbe'] == true && !audit) {
                f['retry'] = 0;
                return pending();
              }
            }
          }
        }
        bool failedSample = false, universal = false;
        if (!pure && fixed && rules.coverage == 100 && !pureSearch) {
          // 只有固定技能和任意补位允许用单条真实失败轨迹否决。
          // 条件分支、换牌和指定卡继续走完整规则，避免把另一个分支的失败套过来。
          final challengeable=program.values.every((a)=>a['test']==null&&a['miss']!=true&&
            (a['swap']==null||a['swap']==0)&&(a['cards']==null||
              _maps(a['cards']).every((c)=>c.isEmpty||c['np']!=null)));
          if (!audit && challengeable && f['sampled'] != true) {
            f['sampled'] = true;
            final seeds = [
              ...((req['examplesToChallenge'] as List?) ?? []).take(3),
              [],
            ];
            for (final seed in seeds) {
              final trace = [];
              try {
                if (await _challenge(s, seed as List, trace) == false) {
                  failedSample = true;
                  f['screened'] = true;
                  f['example'] = trace;
                  break;
                }
              } catch (_) {}
            }
          }
          if (!failedSample && f['wideMiss'] != true) {
            try {
              final root = (await game.prefixState([], [], [])).$1;
              universal = await _allActions(
                s,
                root,
                '1:0',
                [],
                f.putIfAbsent('wide', () => <String, dynamic>{}),
              );
            } on _Limit {
              rethrow;
            } catch (_) {
              universal = false;
            }
            if (!universal) {
              f['wideMiss'] = true;
              final seed=f['wide']?.remove('challenge');
              if(!audit && challengeable && seed is List){
                final trace=[];
                try{
                  if(await _challenge(s,seed,trace)==false){
                    failedSample=true;f['screened']=true;f['example']=trace;
                  }
                } catch (_) {} // 无法实证时仍保持未决
              }
            }
          }
        }
        if (failedSample) {
          p = _Prob.zero;
        } else if (pure || universal) {
          if (universal && audit) f['universal'] = true;
          p = _Prob.one;
        } else if (fixed && rules.coverage == 100) {
          // 自动模式只接受充分证明。保存一致的断点，手动模式可按原输入继续。
          if (req['fastCertificateOnly'] == true && !pureSearch && (f['wide']?['reduced']==true || !program.values.any((a)=>a['cards']!=null && _maps(a['cards']).every((c)=>c['np']==null)))) {
            f['retry'] = 0;
            return {...pending(), 'manualDepth': true,
              'reason': '简化证明不足，可手动继续真实牌库复核'};
          }
          // 全牌库是充分条件。失败必须按不放回牌库重查。
          final broad =
              _Simple(
                  game,
                  clock,
                  program,
                  s.aliases,
                  s.outcomes,
                  reading: true,
                  full: true,
                )
                ..pureOnly = pureSearch
                ..failed = s.failed;
          // 大牌库只试一次。耗尽分片后直接验证真实发牌，避免反复重跑充分条件。
          if (f['skipBroad'] != true) {
            try {
              p = await broad.run();
            } on _Limit {
              f['skipBroad'] = true;
              rethrow;
            } catch (_) {
              p = _Prob.zero;
            }
            s.universalWins.addAll(broad.universalWins);
          }
          if (!p.reaches(100)) {
            f['skipBroad'] = true;
            p = await s.run();
          }
        } else {
          p = await s.run();
        }
      } on _More {
      } on _BlockedMove {
        p = _Prob.zero;
      } on _Departed {
        p = _Prob.zero;
      } on _IllegalChoice {
        p = _Prob.zero;
      }
      final reduced=p.reaches(rules.coverage)&&f['wide']?['reduced']==true&&f['wideMiss']!=true;
      final reducedWaves=f['wide']?['reducedWaves'];
      if(f['wide']?['cardReview']!=null)f['lastReview']=f['wide']['cardReview'];
      f.remove('wide');
      f.remove('wideMiss');
      f.remove('sampled');
      f.remove('progress');
      f.remove('skipBroad');
      if (s.uncertain) f['error'] = s.reason;
      // 快验只限制提名开销，完整证明仍枚举相同规则。超时不会排除整个编队。
      if (hint != null && !audit && f['seedDone'] == true) {
        f['tries'] = (f['tries'] ?? 0) + 1;
        // 限制每片时间，不能因尝试次数丢弃仍可继续的建议。
      }
      if (!fixed && s.missing != null && (s.all || p.reaches(rules.coverage))) {
        final m = s.missing!, i = (f.remove('next') ?? 0) as int;
        if (i < _count(m, s.all)) {
          program[m.key] = _option(m, i, s.all);
          stack.add({'key': m.key, 'i': i});
        } else {
          back();
        }
      } else if (p.reaches(rules.coverage)) {
        if (!audit) {
          f.remove('npDone');
          f.remove('npMiss');
          f.remove('wide');
          f.remove('wideMiss');
          f['final'] = true;
          f['shrink'] = !reference && !pureSearch && !simpleOnly;
        } else {
          final strategy = {'model': 'simple-1', 'program': program,if(reduced)'zeroCardIncome':true};
          return result('pass', {
            'kind': 'byHand',
            'strategy': strategy,
            if(reduced)'zeroCardIncome':true,
            if(reduced)'modelWaves':reducedWaves,
            'coverageFraction': p.json,
            'coveragePercent': p.percent,
            'handIndependent': pure,
            if (pureSearch) 'pureVerified': true,
            'replayVerified': true,
            if (reference) 'referenceMatched': true,
            'note': reduced?'零回收、零额外掉星模型内覆盖，未逐条重放不同资源的后续':pure ? '宝具清场，已独立检查所有补位卡链' : '简明打法已独立复核',
          });
        }
      } else if (simpleOnly && fixed && !audit && !reference) {
        return result('unknown', {
          'candidateFailed': !s.uncertain,
          'reason': s.uncertain
              ? (s.reason ?? '尚未确认')
              : '当前技能与出牌顺序未达到要求，同队仍可换打法',
        });
      } else if (audit ||
          reference ||
          (hint != null && req['jointProgram'] != null)) {
        return result('unknown', {'reason': s.reason ?? '简明规则未达到覆盖要求'});
      } else if (fixed) {
        f.remove('npMiss');
        f.remove('npDone');
        f.remove('sampled');f.remove('wideMiss');f.remove('wide');f.remove('example');f.remove('screened');
        final repairs = f.putIfAbsent(
          'repairs',
          () => s.counter == null ? [] : _repairs(program, s.counter!),
        ) as List;
        program.clear();
        if (repairs.isNotEmpty) {
          program.addAll(_seed(hint!, req['hintPlan']));
          program.addAll(_obj(repairs.removeAt(0)));
        } else {
          f['seedDone'] = true;
        }
      } else {
        back();
      }
      f['retry'] = 0;
      advanced = true;
    }
  } on _Limit {
    if (f['progress'] != null) f['fixedSlices'] = (f['fixedSlices'] ?? 0) + 1;
    f['retry'] =
        jsonEncode([f['progress'], f['wide']]) != previousProgress ||
            ((f['npDone'] as Map?)?.length ?? 0) > previousEdges
        ? 0
        : (f['retry'] ?? 0) + 1;
    return pending();
  }
  if (exact && f['error'] == null)
    return result('exhausted', {
      'reason': pureSearch ? '固定技能、宝具在前、任意尾牌且不执行普通卡的子问题已排完' : '允许的简明打法已全部排除',
    });
  return result('unknown', {'reason': f['error'] ?? '本建议未找到满足限制的打法'});
}

// 末面固定规则：每一个具体动作对应一组可选择它的手牌。
// 成功要求至少有一种合法选择，并且规则允许的每个选择都成功。
extension _Batch on _Simple {
  Future<_Prob?> terminal(List<_J> path, _Draw deck, String key) async {
    var end = key;
    while (program[end]?['skill'] != null) end += 's';
    if (program[end]?['cards'] == null) return null;
    final base = (await g.state(path))!;
    if (base.battle.waveCount != g.initial._waves) return null;
    final v = end == key ? base : (await g.prefixState(path, [], [])).$1;
    while (program[key]?['skill'] != null) {
      final j = _obj(program[key]['skill']);
      if (!_same(g.parse(j).toJson(), j)) throw _BadRule();
      path = [...path, j];
      deck = (await g.skillStep(v, j)) ?? deck;
      key += 's';
    }
    if (program[key]?['cards'] == null) return null;
    final rule = _obj(program[key]),
        hands = g.deals(deck),
        prefix = jsonEncode(path);
    final saved = progress == null
        ? null
        : frame('end:$key', jsonEncode([path, deck.deck, deck.forced]));
    final remembered = saved?.putIfAbsent('results', () => <String, dynamic>{});
    final byAction = <String, BigInt>{};
    var covered = BigInt.zero, bad = BigInt.zero;
    final known = <String, bool>{};
    if (saved != null) {
      covered = BigInt.parse(saved['covered'] ?? '0');
      bad = BigInt.parse(saved['bad'] ?? '0');
    }
    if(saved!=null)saved['count']=hands.length;
    for (int i = saved?['i'] ?? 0; i < hands.length; i++) {
      clock.tick();
      final bit = BigInt.one << i, h = hands[i].hand;
      bool any = false;
      for (final a in _fills(g, v, h, rule)) {
        any = true;
        final suffix = g.suffixKey(v, a),
            alias = suffix == null ? null : prefix + '/' + suffix;
        final rep = aliases[alias] ?? a, id = jsonEncode(rep);
        byAction[id] = (byAction[id] ?? BigInt.zero) | bit;
        if (!known.containsKey(id)) {
          final k = jsonEncode([...path, rep]);
          if (remembered?[id] != null) outcomes[k] = remembered[id];
          if (!outcomes.containsKey(k)) {
            clock.tick();
            clock.calls++;
            final depth = v.save();
            try {
              final win =
                  await g.attack(v, rep, discardHistory: false) &&
                  v.battle.isBattleWin &&
                  (!pureOnly || !v.battle.reachedNormalCard);
              outcomes[k] = win;
              if (alias != null && !v.battle.reachedNormalCard && win)
                aliases[alias] = rep;
            } finally {
              v.restore(depth);
            }
          }
          known[id] = outcomes[k]!;
          if (remembered != null) remembered[id] = known[id];
        }
        if (!known[id]!) {
          bad |= byAction[id]!;
          if (all) {
            counter ??= (key, v, h, a);
            return _Prob.zero;
          }
          break;
        }
      }
      if (any)
        covered |= bit;
      else if (all)
        return _Prob.zero;
      if (saved != null) {
        saved['i'] = i + 1;
        saved['covered'] = covered.toString();
        saved['bad'] = bad.toString();
      }
    }
    final safe = covered & ~bad;
    if (all)
      return safe == (BigInt.one << hands.length) - BigInt.one
          ? _Prob.one
          : _Prob.zero;
    int n = 0;
    for (int i = 0; i < hands.length; i++)
      if ((safe & (BigInt.one << i)) != BigInt.zero) n += hands[i].ways;
    return _Prob(BigInt.from(n), BigInt.from(_choose(deck.deck.length, 5)));
  }
}

// 反例只用于提名。若通配允许了失败动作，先尝试收紧一个位置或按一个可见条件分流。
List<_J> _repairs(Map program, (String, TeamVerifier, List<int>, _J) witness) {
  final (key, v, h, bad) = witness;
  final old = _obj(program[key]), cards = _maps(old['cards']);
  final proposals = <_J>[];
  for (int j = 0; j < 3; j++) {
    if (cards[j].isNotEmpty) continue;
    for (final t in _preds.where(
      (t) => t['n'] == 1 && t['eq'] != true && _test(t, v, h),
    )) {
      final p = {...t}..remove('n');
      final ps = [...cards];
      ps[j] = p;
      final tight = <String, dynamic>{...old, 'cards': ps};
      if (_matches(tight, bad, v)) continue;
      proposals.add({key: tight});
      proposals.add({
        key: {
          'test': [t],
        },
        key + 'y': tight,
        key + 'n': old,
      });
    }
  }
  return proposals;
}

// 删除不必要的条件和卡色、归属限制，每一次放宽都要重新证明。
// 放宽候选只减少约束，不改变外层可行域。
Iterable<_J> _weaker(Map p) sync* {
  for (final k in p.keys.cast<String>().toList()) {
    final a = _obj(p[k]);
    if (a['cards'] != null) {
      final ps = _maps(a['cards']);
      for (int i = 0; i < 3; i++)
        for (final f in ['svt', 'color']) {
          if (!ps[i].containsKey(f)) continue;
          final q = [...ps];
          q[i] = {...q[i]}..remove(f);
          yield {
            ...p,
            k: {...a, 'cards': q},
          };
        }
      final normal = [
        for (int i = 0; i < 3; i++)
          if (ps[i]['np'] == null) i,
      ].fold<int>(0, (m, i) => m | (1 << i));
      if (normal != (a['swap'] ?? 0) &&
          _orders(
            3,
            normal,
          ).any((perm) => !_same(ps, [for (final i in perm) ps[i]]))) {
        yield {
          ...p,
          k: {...a, 'swap': normal},
        };
      }
    } else if (a['test'] != null) {
      for (final arm in ['y', 'n']) {
        final q = <String, dynamic>{};
        for (final j in p.keys.cast<String>()) {
          if (!j.startsWith(k))
            q[j] = p[j];
          else if (j.startsWith(k + arm))
            q[k + j.substring(k.length + 1)] = p[j];
        }
        // 删除失去入口的后续路线。
        final used = <String>{};
        void visit(String x) {
          if (!q.containsKey(x) || !used.add(x)) return;
          final a = _obj(q[x]);
          if (a['skill'] != null) {
            visit(x + 's');
          } else if (a['test'] != null) {
            visit(x + 'y');
            visit(x + 'n');
          } else if (a['cards'] != null) {
            visit('${int.parse(x.split(':').first) + 1}:${a['lane']}');
          }
        }

        visit('1:0');
        q.removeWhere((x, _) => !used.contains(x));
        yield q;
      }
      if ((a['test'] as List).length == 2)
        for (final t in a['test'])
          yield {
            ...p,
            k: {
              'test': [t],
            },
          };
    }
  }
}

// 一条真实发牌历史就是固定规则的必要测试。历史只用于选择困难输入，
// 不继承旧伤害、技能可用性、暴击或牌库。即使全部通过也不能颁发证书。
Future<bool?> _challenge(_Simple s, List seed, List trace) async {
  final g = s.g, v = (await g.prefixState([], [], [])).$1;
  var deck = g.start(v), key = '1:0';
  final masters=<_J>[];
  for (int w = 0; w < g.initial._waves; w++) {
    final old = w < seed.length ? seed[w] : null;
    List<int> deal() {
      final a = g.deals(deck);
      // 反例仅作提示。必须从当前剩余牌库或强制手牌中重新选取合法发牌。
      final wanted=old?['hand'];
      if(wanted==null&&old==null)return a.first.hand;
      final ids=<int>{for(final c in _maps(old?['action']?['cards']??[]))
        if(c['svt']!=null)c['svt']*5+c['card']};
      var best=a.first.hand;
      for(final x in a){
        if(wanted!=null&&_same(x.hand,wanted))return x.hand;
        if(ids.isNotEmpty&&ids.every(x.hand.contains)){
          best=x.hand;
          if(wanted==null)break;
        }
      }
      return best;
    }

    var hand = deal();
    while (s.program[key]?['skill'] != null) {
      final j = _obj(s.program[key]['skill']);
      if (!_same(g.parse(j).toJson(), j)) return null;
      if(j['mc']!=null)masters.add({...j,'wave':w+1});
      final reset = await g.skillStep(v, j);
      if (reset != null) {
        deck = reset;
        hand = deal();
      }
      key += 's';
    }
    if (s.program[key]?['cards'] == null) return null;
    final rule = _obj(s.program[key]),
        a = _fills(
          g,
          TeamVerifier(v.battle, freshBattle: v.freshBattle),
          hand,
          rule,
        ).toList();
    if (a.isEmpty) {
      final missing=_maps(rule['cards']).map((c)=>c['np']).whereType<int>()
        .where((i)=>v.battle.onFieldAllyServants[i]!.np<10000).firstOrNull;
      trace.add({'hand':hand,if(missing!=null)'shortfall':{
        ..._waveResources(g,v.battle,missing,masters),'wave':w+1,'reason':'np',
        'gap':10000-v.battle.onFieldAllyServants[missing]!.np}});
      return false;
    }
    double weight(_J x) => _maps(x['cards']).fold<double>(
      0,
      (n, c) =>
          n +
          (c['np'] != null
              ? 0
              : g.byHand._byId[c['svt'] * 5 + c['card']]!.weight),
    );
    a.sort((x, y) => weight(x).compareTo(weight(y)));
    final action = a.firstWhere(
      (x) => _same(x, old?['action']),
      orElse: () => a.first,
    );
    final lead=_maps(action['cards']).map((c)=>c['np']).whereType<int>().firstOrNull;
    final sample=<String,dynamic>{'hand':hand,'action':action};
    trace.add(sample);
    final before=_waveResources(g,v.battle,lead??-1,masters);
    s.clock.calls++;
    final depth = v.save();
    if (!await g.attack(v, action, discardHistory: false)) {
      if(v.battle.waveCount==w+1)sample['shortfall']={..._damageFeedback(before,v.battle),'wave':w+1,'reason':'attack',
        'remainingHp':[for(final e in v.battle.onFieldEnemies)max(0,e?.hp??0)]};
      v.restore(depth);
      s.counter = (key, v, hand, action);
      return false;
    }
    if (v.battle.isBattleWin) return true;
    deck = g.next(v, deck, hand);
    key = "${v.battle.waveCount}:${rule['lane']}";
  }
  return null;
}

// 仅在自然牌清面的技能全部执行后扫描，按效果识别例外，不依赖从者编号。
const _limitedCardEffects=<String>{
  'upAtk','upCommandatk','upCommandall','upCommandcode','upCriticaldamage',
  'upCriticalrate','upCriticalpoint','upDropnp','upDamage','addDamage',
  'upDamageIndividuality','upDamageIndividualityActiveonly','upSpecialattack',
  'pierceInvincible','pierceDefence','breakAvoidance','attackAfterFunction',
  'attackBeforeFunction','attackAfterFunctionMainOnly','attackBeforeFunctionMainOnly',
  'commandattackAfterFunction','commandattackBeforeFunction',
  'commandattackAfterFunctionMainOnly','commandattackBeforeFunctionMainOnly',
};

// 包括队友、礼装、场地实际赋予的状态。未命中不能单独当成等价证明。
List<String> _cardRisks(BattleData b){
  final reasons=<String>{};
  for(final unit in b.nonnullPlayers){
    for(final effect in unit.getAllBuffs(b)){
      // 本面已检查每种出牌。只在次数可能跨面被提前用掉时保留各个后继。
      if(effect.count<=0 || effect.dispTurn==1)continue;
      final kind=effect.buff.type.name;
      if(_limitedCardEffects.contains(kind)){
        reasons.add('次数效果 ${unit.svtId} $kind ${effect.buff.name}');
      }
    }
  }
  return reasons.toList()..sort();
}

// 对固定宝具和任意补位，检查每一种可执行动作。扩大自然牌库只用于充分证明。
// 逐层检查最差结果，任何一个扩大集上的失败都必须回到真实牌库。
// 断点保存每层完整前缀及已证明的连续区间，不用近似伤害或状态摘要签发证书。
Future<bool> _allActions(
  _Simple s,
  TeamVerifier state,
  String key,
  List<_J> path,
  Map stack,
) async {
  final g = s.g, b = state.battle, w = b.waveCount;
  final v = TeamVerifier(b, freshBattle: state.freshBattle);
  while (s.program[key]?['skill'] != null) {
    final j = _obj(s.program[key]['skill']);
    if (!_same(g.parse(j).toJson(), j)) return false;
    await g.skillStep(v, j, keep: true);
    path = [...path, j];
    key += 's';
  }
  if (s.program[key]?['cards'] == null) return false;
  final rule = _obj(s.program[key]), ps = _maps(rule['cards']);
  if (rule['swap'] != null && rule['swap'] != 0 ||
      ps.length != 3 ||
      ps.any((p) => p.isNotEmpty && p['np'] == null && p['lockedSlot']==null))
    return false;
  final ready = v.readyNps(actualDeparture: true),
      np = ps.where((p) => p['np'] != null).map((p) => p['np']).toList();
  if (np.toSet().length != np.length ||
      !np.every(ready.contains) ||
      !v.aliveEnemies().contains(rule['enemy']) ||
      g.changedColor(v) && g.forced(v) == null)
    return false;
  // 对实际可执行的固定前缀逐面求资源下界。保留精确 NP 及全部效果，
  // 避免把不同 OC 档、不同剩余回合的状态错误合并。
  final floors=stack.putIfAbsent('floors',()=> <String,dynamic>{}) as Map;
  final floor=floors.putIfAbsent('$w',()=> <String,dynamic>{}) as Map;
  for(final i in np){
    final n=b.onFieldAllyServants[i as int]!.np;
    final k='np$i';
    if(floor[k]==null || n<floor[k])floor[k]=n;
  }
  final deck = g.start(v), stars = b.criticalStars.floor();
  if(floor['stars']==null || stars<floor['stars'])floor['stars']=stars;
  final acts = <_J>[];
  final forced=g.forced(v);
  if(np.isEmpty && !g.allowsFaces(v))return false;
  bool collapse=false;
  if(np.isEmpty && forced==null){
    final timer=Stopwatch()..start();
    final risks=_cardRisks(b);
    collapse=s.useFloor && risks.isEmpty;
    final info=stack.putIfAbsent('cardReview',()=> <String,dynamic>{}) as Map;
    info['checks']=(info['checks']??0)+1;
    info['scanUs']=(info['scanUs']??0)+timer.elapsedMicroseconds;
    info['risks']={...((info['risks'] as List?)??[]),...risks}.toList();
  }
  if(forced!=null){
    acts.addAll(_fills(g,v,forced,rule));
  }else if(ps.any((p)=>p['lockedSlot']!=null)){
    return false;
  }else if (stars >= g.rules.all || stars < g.rules.focus || np.length == 3) {
    final crit = stars >= g.rules.all ? deck.deck.toSet() : <int>{};
    final ids = [...deck.deck]
      ..sort(
        (a, b) =>
            g.byHand._byId[a]!.weight.compareTo(g.byHand._byId[b]!.weight) != 0
            ? g.byHand._byId[a]!.weight.compareTo(g.byHand._byId[b]!.weight)
            : a.compareTo(b),
      );
    void fill(List<_J> cards, int mask) {
      if (cards.length == 3) {
        acts.add({'enemyTarget': rule['enemy'], 'cards': cards});
        return;
      }
      final p = ps[cards.length];
      if (p.isNotEmpty) {
        fill([...cards, p], mask);
        return;
      }
      final classes = <int>{};
      for (final i in ids)
        if ((mask & (1 << i)) == 0 && classes.add(g.classes[i]!))
          fill([...cards, g.face(v, i, crit)], mask | (1 << i));
    }

    fill([], 0);
  } else {
    // 先用完整五张决定有效集星。扩大牌库证明不沿用剩余牌，
    // 因此只要出牌实体、顺序、暴击标记相同，后续义务就完全相同。
    final seen=<int>{};
    for(final hand in g.deals(deck)){
      for(final a in _fills(g,v,hand.hand,rule)){
        int id=0;
        for(final c in _maps(a['cards'])){
          final int code=c['np']!=null?30+(c['np'] as int):
              2*((c['svt'] as int)*5+(c['card'] as int))+(c['critical']==true?1:0);
          id=id*33+code;
        }
        if(seen.add(id))acts.add(a);
      }
    }
  }
  if (acts.isEmpty) return false;
  final id = jsonEncode([path, key]), slot = '$w';
  if (stack[slot]?['id'] != id)
    stack[slot] = <String, dynamic>{
      'id': id,
      'i': 0,
      'safe': <String, dynamic>{},
    };
  final f = stack[slot], safe = f['safe'] as Map;
  f['count']=acts.length; // 任意卡充分检查的局部动作总数，不能当作整场覆盖率。
  for (int i = f['i']; i < acts.length; i++) {
    final a = acts[i], alias = g.suffixKey(v, a);
    if (!collapse && alias != null && safe[alias] == true) {
      f['i'] = i + 1;
      continue;
    }
    s.clock.tick();
    s.clock.calls++;
    final depth = v.save();
    final start=b.recorder.records.length;
    final types=collapse?[for(final c in _maps(a['cards']))_colour(v,c['svt']*5+c['card'])]:<int>[];
    final stats=stack['cardReview'] as Map?;
    final timer=stats==null?null:(Stopwatch()..start());
    try {
      final cleared=await g.attack(v,a,discardHistory:false);
      if(stats!=null){
        final k=np.isEmpty&&forced==null?'natural':'other';
        stats[k]=(stats[k]??0)+1;
        stats['${k}Us']=(stats['${k}Us']??0)+timer!.elapsedMicroseconds;
      }
      if (!cleared) {
        // 扩大牌库中的失败不能直接否决，保存动作供真实发牌重放。
        stack['challenge']=[for(final j in [...path,a])if(j['cards']!=null){'action':j}];
        return false;
      }
      if(collapse){
        // 全部有序三张仍逐一清面。只合并过面后的后缀，不能把试伤当作证书。
        final hits=b.recorder.records.skip(start).whereType<BattleAttackRecord>()
            .where((r)=>r.attacker.isPlayer).toList();
        final damage=hits.fold<int>(0,(n,r)=>n+r.damage);
        if(f['minDamage']==null || damage<f['minDamage']){
          f['minDamage']=damage;
          f['representative']=i;
        }
        final picks=_maps(a['cards']).map((x)=>x['svt']).toSet();
        for(final unit in b.nonnullPlayers){
          final k=unit.fieldIndex;
          // 不出该角色的牌时也没有该角色的蓝链奖励。用这些实际样本
          // 保留固定供能，避免在 NP 已封顶后再错误扣掉溢出的蓝链奖励。
          if(!picks.contains(k))f['fixed$k']=min(unit.np,(f['fixed$k']??unit.np) as int);
          f['low$k']=min(unit.np,(f['low$k']??unit.np) as int);
        }
        // Laplace 记录以千分之一星为单位。先转成整数，避免 42 星相减后向下取整为 41。
        final milli=(b.criticalStars*1000).round();
        final drops=hits.fold<int>(0,(n,r)=>n+r.star);
        if(!types.every((x)=>x==3)){
          final fixed=max(0,milli-drops)/1000;
          f['fixedStars']=min(fixed,(f['fixedStars']??fixed) as num);
        }
        f['lowStars']=min(milli/1000,(f['lowStars']??milli/1000) as num);
        f['i']=i+1;
        continue;
      }
      final noFace = !b.reachedNormalCard;
      if (!b.isBattleWin) {
        if (!await _allActions(s, v, "${b.waveCount}:${rule['lane']}", [
          ...path,
          a,
        ], stack))
          return false;
      }
      if (noFace && alias != null) safe[alias] = true;
      f['i'] = i + 1;
    } finally {
      v.restore(depth);
    }
  }
  if(collapse){
    if(f['representative']==null||f['fixedStars']==null||
        [0,1,2].any((i)=>f['fixed$i']==null))return false;
    final a=acts[f['representative'] as int],depth=v.save();
    try{
      // 断点可以落在子面。每次续算从相同的代表动作重建状态。
      s.clock.calls++;
      if(!await g.attack(v,a,discardHistory:false)||b.isBattleWin)return false;
      for(final unit in b.nonnullPlayers){
        final i=unit.fieldIndex;
        unit.np=min(f['low$i'] as int,f['fixed$i'] as int);
      }
      b.criticalStars=min((f['lowStars'] as num).toDouble(),(f['fixedStars'] as num).toDouble());
      stack['reduced']=true;
      final rows=stack.putIfAbsent('reducedWaves',()=> <String,dynamic>{}) as Map;
      rows['$w']={'actions':acts.length,'minDamage':f['minDamage'],
        'np':[for(final unit in b.nonnullPlayers)unit.np/100],'stars':b.criticalStars};
      if(!await _allActions(s,v,"${b.waveCount}:${rule['lane']}",[...path,a],stack))return false;
    }finally{v.restore(depth);}
  }
  stack.remove(slot);
  return true;
}
