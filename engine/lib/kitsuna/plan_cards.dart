part of 'plan_check.dart';

// 负数编码宝具，非负数编码真实牌位。实际执行和证明共用出牌顺序。
List<CombatAction> _actions(BattleData b, List<int> chain, List<int> crit) => [
  for (final i in chain)
    if (i < 0)
      CombatAction(
        b.onFieldAllyServants[-i - 1]!,
        b.onFieldAllyServants[-i - 1]!.getNPCard()!,
      )
    else
      CombatAction(
        b.onFieldAllyServants[i ~/ 5]!,
        b.onFieldAllyServants[i ~/ 5]!.getCards()[i % 5]
          ..critical = crit.contains(i),
      ),
];
Future<void> _strictTurn(BattleData b, List<CombatAction> actions,
    {bool lockedIncome = false, int gaugeMask = 0}) {
  if (lockedIncome) return _lockedTurn(b, actions);
  return runZoned(
    () => b.playerTurn(actions),
    zoneValues: {#kitsunaZeroFaceIncome: true, if(gaugeMask!=0) #kitsunaExactGauge: gaugeMask},
  );
}

// 五张牌已确定时，按真正打出的顺序（含 EX）回收。Laplace 的每一击记的是
// 千分星率，逐击舍去随机部分，不把多击小数相加当成必得星。
Future<void> _lockedTurn(BattleData b, List<CombatAction> actions) async {
  final start = b.recorder.records.length;
  await b.playerTurn(actions);
  if (b.isBattleWin) return;
  int randomPart = 0;
  for (final a in b.recorder.records.skip(start).whereType<BattleAttackRecord>()) {
    if (!a.attacker.isPlayer) continue;
    for (final t in a.targets) {
      for (final rate in t.result.stars) {
        randomPart += rate % 1000;
      }
    }
  }
  b.criticalStars = max(0, (b.criticalStars * 1000).round() - randomPart) / 1000;
}

bool _safeClear(BattleData b, int w) =>
    b.clearedBeforeEnemyTurn &&
    !b.allyDeparted &&
    !b.unobservedDecision &&
    b.unsupportedBattleFunction == null &&
    (b.isBattleWin || b.waveCount == w + 2);

// 最差的一手可能是同一人的五张，而且没有打全体的普通卡：这时一个宝具后还剩两只，“宝卡卡”一定过不了
// （同一人连着出的两张卡打死目标后不换目标，只能打一只）。强制出卡时手牌是定的，不算。
bool _oneServantHand(BattleData b, PlanDeck deck) {
  if (deck.forced != null) return false;
  final per = <int, int>{};
  for (final i in deck.groups.expand((x) => x)) {
    final card = b.onFieldAllyServants[i ~/ 5]?.getCards()[i % 5];
    if (card == null || card.cardDetail.attackType == CommandCardAttackType.all) return false;
    per[i ~/ 5] = (per[i ~/ 5] ?? 0) + 1;
  }
  return per.values.any((n) => n >= 5);
}

// 搜索没有任何获胜出法的五张牌。只做位运算，不逐手调用战斗引擎。
bool _covers(List<int> deck, Set<int> wins) {
  bool bad(int at, int mask, int count) {
    if (count == 5) return true;
    for (int j = at; j <= deck.length - 5 + count; j++) {
      final m = mask | (1 << deck[j]);
      bool ok = true;
      for (int sub = m; sub != 0; sub = (sub - 1) & m)
        if (wins.contains(sub)) {
          ok = false;
          break;
        }
      if (ok && bad(j + 1, m, count + 1)) return true;
    }
    return false;
  }

  return !bad(0, 0, 0);
}

Iterable<List<int>> _orders(List<int> xs) sync* {
  if (xs.isEmpty) {
    yield [];
    return;
  }
  for (final x in xs)
    for (final tail in _orders([...xs]..remove(x))) yield [x, ...tail];
}

Iterable<List<int>> _patterns(List<int> np) sync* {
  if (np.isEmpty) {
    yield [0, 0, 0];
    return;
  }
  for (final order in _orders(np.map((n) => -n - 1).toList())) {
    for (final mask in switch (np.length) {
      1 => [1, 2, 4],
      2 => [3, 5, 6],
      _ => [7],
    }) {
      int k = 0;
      yield [
        for (int j = 0; j < 3; j++) (mask & (1 << j)) == 0 ? 0 : order[k++],
      ];
    }
  }
}

// 单宝具加两张自然牌使用独立的五张手牌覆盖判断。其他旧模板沿用短列表上限。
const _pickLimit = 6;

class _Outcome {
  final List<int> chain, crit, floor;
  final String state;
  final bool npOnly;
  _Outcome(this.chain, this.crit, this.floor, this.state, this.npOnly);
}

Future<_Hit> _checkCards(
  BattleData b,
  int w,
  List<int> np,
  Map plan,
  Future<T> Function<T>(Future<T> Function()) trial,
  void Function() count,
  bool Function() exhausted, {
  int gaugeMask = 0,
  void Function()? onCompletePairMiss,
}) async {
  final fixed = plan['fixedTurns']?[w] as Map?;
  final old = fixed?['cards'] as List?;
  final locked =
      (fixed?['pattern'] as List?) ??
      (old == null
          ? null
          : [
              for (final c in old) c['np'] == true ? -1 - (c['svt'] as int) : 0,
              for (int i = old.length; i < 3; i++) 0,
            ]);
  final deck = PlanDeck(b, plan);
  final forced = deck.forced;
  final colors = fixed?['lockedColors'] as List?;
  final explicit = colors != null && colors.isNotEmpty;
  final lockedIncome = forced != null && np.length < 3;
  final groups = deck.groups;
  final ids = groups.expand((x) => x).toList();
  final stars = b.criticalStars.floor();
  final all = stars >= (plan['critAll'] ?? 42);
  final critical = all
      ? ids.toSet()
      : forced != null
      ? deck.critical(forced)
      : deck.guaranteed();
  final types = {
    for (final i in ids)
      i: b.onFieldAllyServants[i ~/ 5]!.getCards()[i % 5].cardType,
  };
  final info = <String, dynamic>{'stars': stars, 'crit': all};
  final details = plan['manualDetails'] == true;
  final anyOnly = fixed?['anyOnly'] == true;
  // 强制出卡和详细诊断保留原先的遍历顺序。
  final ordinary = forced == null && !details;
  bool uncertainState() => b.unsupportedBattleFunction != null ||
      b.unobservedDecision || b.allyDeparted;
  var unsafePair = np.length == 2 && uncertainState();
  String label(int g) =>
      '${groups[g].first ~/ 5}/${types[groups[g].first]}';
  // 和下方挑卡分组使用同一标记。只共用不变的实体卡身份。
  Map<String, Set<int>> labels() {
    final out = <String, Set<int>>{};
    for (int k = 0; k < groups.length; k++) {
      (out[label(k)] ??= <int>{}).addAll(groups[k]);
    }
    return out;
  }
  late final byLabel = labels();
  final simplePairsImpossible = ordinary && fixed != null && np.isEmpty &&
      plan['interactiveProof'] == true && _pickLimit <= 6 &&
      ids.length == 15 && byLabel.length == 9 &&
      byLabel.values.any((cards) => cards.length > 1);
  final naturalPair = forced == null && !anyOnly && np.length == 1 &&
      ids.length >= 5 && !explicit;
  final onlyUniversal = anyOnly || simplePairsImpossible;
  final failedPairs = <int,({int hp, String left})>{};
  void explainHand(int? mask) {
    if (!details || !naturalPair) return;
    if (mask == null) {
      info['failureDetail'] = '有可清场的出法，但尚未找到每手都能按从者和颜色选择、且后续状态一致的方案。';
      return;
    }
    final cards = <String>[];
    for (final i in ids) {
      if ((mask & (1 << i)) == 0) continue;
      final color = switch(types[i]) { 1 => '蓝', 2 => '红', 3 => '绿', _ => '普通' };
      cards.add('前排 ${i ~/ 5 + 1} 的${color}卡');
    }
    final examples = failedPairs.entries.where((e) => (mask & e.key) == e.key)
        .map((e) => e.value).toList()..sort((a,b) => a.hp.compareTo(b.hp));
    info['failureDetail'] = '有一手五张牌没有能保证通过的选法（${cards.join('、')}）。'
        + (examples.isEmpty ? '' : '这手牌中已试出的最小剩余总血量对应的结果为${examples.first.left}。');
    info['uncoveredHand'] = [for (final i in ids) if ((mask & (1 << i)) != 0) i];
  }
  String survivors() => [
    for (final e in b.nonnullEnemies)
      if (e.hp > 0) '敌 ${e.fieldIndex + 1} 号（${e.lBattleName}）剩 ${e.hp} HP',
  ].join('、');
  int hp = 0;
  _Hit miss() => _Hit(null, [], false, hp, 0, info);
  if (explicit && (!lockedIncome || colors.length != 3 - np.length)) {
    info['failureDetail'] = '指定的锁卡顺序需要确定的五张手牌，且张数须与普通卡位一致。';
    return miss();
  }
  if (np.isEmpty && !deck.faces) {
    if(details) info['failureDetail']='本面未满足纯普通卡路线的验证条件。';
    return miss();
  }
  final suffix = <String, _Outcome>{};
  final sometimes = stars >= (plan['critFocus'] ?? 25) && !all && forced == null
      ? deck.possible().difference(critical)
      : <int>{};
  List<int>? previewLeft;
  Future<_Outcome?> concrete(int target, List<int> chain, List<int> crit,
      {bool inspectSolo = false}) =>
      trial(() async {
        b.enemyTargetIndex = target;

        final acts = _actions(b, chain, crit);
        if (acts.any((a) => !a.isValid(b))) return null;
        final alias = chain.first < 0 ? deck.npKey(target, chain, crit) : null;
        final prior = suffix[alias];
        if (prior != null)
          return _Outcome(chain, crit, prior.floor, prior.state, true);
        if(exhausted())return null;
        count();
        await _strictTurn(b, acts, gaugeMask:gaugeMask, lockedIncome: lockedIncome);
        if (inspectSolo) {
          if(details && b.waveCount==w+1 && !b.clearedBeforeEnemyTurn) info['afterNp']=survivors();
          previewLeft = _safeClear(b,w) ? const [] : [for (final e in b.nonnullEnemies) e.fieldIndex];
        }
        if (np.length == 2 && uncertainState()) unsafePair = true;
        if (!_safeClear(b, w)) {
          if (details && naturalPair && chain.length == 3 && b.waveCount == w + 1 && !b.clearedBeforeEnemyTurn) {
            final key = chain.where((i) => i >= 0).fold<int>(0, (m,i) => m | (1 << i));
            final left = b.nonnullEnemies.fold<int>(0, (s,e) => s + max(0, e.hp));
            if (left > 0 && (failedPairs[key] == null || left < failedPairs[key]!.hp)) {
              failedPairs[key] = (hp:left, left:survivors());
            }
          }
          if (!naturalPair && details && chain.length == 3 && b.waveCount == w + 1 &&
              !b.clearedBeforeEnemyTurn && info['failureDetail'] == null) {
            final left = survivors();
            if (left.isNotEmpty) {
              final cards = chain.map((i) => i < 0 ? '前排 ${-i} 宝具'
                  : '前排 ${i ~/ 5 + 1} 的${switch(types[i]) {1 => '蓝', 2 => '红', 3 => '绿', _ => '普通'}}卡${crit.contains(i) ? '（暴击）' : ''}').join(' → ');
              info['failureDetail']='一次未清场的出牌为 $cards。该回合结束时，$left。';
            }
          }
          if (chain.every((i) => i < 0)) {
            info['left'] = [
              for (final e in b.nonnullEnemies)
                {'name': e.lBattleName, 'hp': e.hp},
            ];
            hp = b.nonnullEnemies.fold<int>(0, (n, e) => n + e.hp);
          }
          return null;
        }
        final floor = [0, 0, 0, (b.criticalStars * 1000).round()];
        if (!b.isBattleWin) {
          for (final a in b.nonnullPlayers) floor[a.fieldIndex] = a.np;
        }
        final r = _Outcome(
          chain,
          crit,
          floor,
          b.isBattleWin ? '' : deck.continuation(gaugeMask),
          !b.reachedNormalCard,
        );
        if (alias != null && r.npOnly) suffix[alias] = r;
        return r;
      });
  Future<_Outcome?> test(int target, List<int> chain) async {
    final crit = chain.where(critical.contains).toList(),
        maybe = chain.where(sometimes.contains).toList();
    final base = await concrete(target, chain, crit);
    if (base == null) return null;
    final floor = [...base.floor];
    bool pure = base.npOnly;
    for (int mask = 1; mask < 1 << maybe.length; mask++) {
      final r = await concrete(target, chain, [
        ...crit,
        for (int k = 0; k < maybe.length; k++)
          if (mask & (1 << k) != 0) maybe[k],
      ]);
      if (r == null || r.state != base.state) return null;
      pure = pure && r.npOnly;
      for (int k = 0; k < 4; k++) floor[k] = min(floor[k], r.floor[k]);
    }
    return _Outcome(chain, crit, floor, base.state, pure);
  }

  _Hit pass(
    String level,
    int target,
    List<_Outcome> results,
    List<int> shape, [
    List<List<String>>? choices,
  ]) {
    final first = results.first;
    info.remove('failureDetail');
    info.remove('uncoveredHand');
    return _Hit(
      level,
      [
        for (final i in first.chain)
          if (i >= 0) _Card(i ~/ 5, i % 5, types[i]!, 0),
      ],
      all,
      hp,
      0,
      {
        ...info,
        'target': target,
        'pattern': shape,
        'chain': first.chain,
        'criticalIds': first.crit,
        'floor': [
          for (int j = 0; j < 4; j++)
            results.map((r) => r.floor[j]).reduce(min),
        ],
        if (choices != null) 'choices': choices,
        if (lockedIncome) 'lockedIncome': true,
        if (lockedIncome && level == 'pick')
          'lockedColors': [for (final i in first.chain) if (i >= 0) types[i]!],
      },
    );
  }

  final shapes = _patterns(np);
  final pinned = locked?.cast<int>();
  if(pinned!=null && !shapes.any((s)=>s.join(',')==pinned.join(',')))return miss();
  // 一个宝具、两张卡（用户 2026-12-11）：先按原来的选敌只放宝具打一次。正好剩两只、最差的一手又可能是同一人的五张时，
  // “宝卡卡”一定过不了（同一人连打不换目标，只能打一只），直接跳过。修补（repairMulti）时只试“卡宝卡”：
  //   宝具本来打的那只还活着（伤害不够）→ 选它，第一张补血、宝具收掉、最后一张换目标；
  //   死了（三只里剩两只小怪）→ 选剩下的小怪，第一张打死它，宝具自动换到下一只。
  // 剩 0、1、3 只以上都不修补：剩一只时“卡宝卡”的两张站第 1、3 位，比第 2、3 位弱；剩三只以上最后一张也收不完。
  // 两个宝具的面照旧：多怪时试各种先后和位置。
  final single = np.length == 1;
  final aimed = fixed != null ? fixed['target'] as int : b.enemyTargetIndex;
  bool npFirst(List<int> s) => s[0] < 0;
  bool middle(List<int> s) => s[0] == 0 && s[1] < 0 && s[2] == 0;
  List<int>? two;
  _Outcome? soloHit;
  if (single && pinned != null && (plan['repairMulti'] == true || npFirst(pinned)) && _oneServantHand(b, deck)) {
    // 交互核验中，开头这次只放宝具与稍后检查宝具清场的行动完全一致。
    // 仅在此面、该目标和该出牌位置复用。同一人连打及卡宝卡仍分别检查。
    if (plan['interactiveProof']==true && npFirst(pinned)) {
      soloHit = await concrete(aimed, [-np.single-1], const [], inspectSolo:true);
      if (previewLeft?.length==2) {
        two=previewLeft;
        info.remove('left');
        hp=0;
      }
    } else {
      final left = await trial(() async {
        b.enemyTargetIndex = aimed;
        final acts = _actions(b, [-np.single - 1], []);
        if (acts.any((a) => !a.isValid(b)) || exhausted()) return null;
        count();
        await _strictTurn(b, acts, gaugeMask:gaugeMask);
        if(details && b.waveCount==w+1 && !b.clearedBeforeEnemyTurn) {
          final left=survivors();
          if(left.isNotEmpty)info['afterNp']=left;
        }
        return _safeClear(b, w) ? <int>[] : [for (final e in b.nonnullEnemies) e.fieldIndex];
      });
      if (left != null && left.length == 2) two = left;
    }
  }
  final repairTwo = plan['repairMulti'] == true && two != null;
  final repairOld = !explicit && plan['repairMulti'] == true && !single && b.nonnullEnemies.length > 1;
  final allowed = pinned==null ? shapes : <List<int>>[
    if (!(two != null && npFirst(pinned))) pinned,
    if (repairTwo) ...shapes.where((s) => middle(s) && s.join(',') != pinned.join(',')),
    if (repairOld) ...shapes.where((s) => s.join(',') != pinned.join(',')),
  ];
  if (allowed.isEmpty) {
    if(details && two!=null && info['afterNp']!=null) {
      info['failureDetail']='只放宝具后，${info['afterNp']}。可能发到同一从者的五张牌，连续两张单体普通卡无法分别击倒两个目标。';
    }
    return miss();
  }
  final keptPinned = pinned != null && allowed.first == pinned;
  final targets = <int>{
    // 剩两只小怪时，“卡宝卡”选原来那只（宝具已打死的大怪）没用，只选小怪；原打法保留时它的选敌照试
    if (!repairTwo || two.contains(aimed) || keptPinned) aimed,
    if (repairTwo && !two.contains(aimed)) ...two,
    if (fixed == null || plan['flexTarget'] == true || repairOld)
      for (final e in b.nonnullEnemies) e.fieldIndex,
  };
  for (final shape in allowed) {
    if(exhausted())return miss();
    for (final target in targets) {
      if (!lockedIncome && shape.first < 0 && !shape.skipWhile((i) => i < 0).any((i) => i < 0)) {
        final bare = previewLeft != null && target == aimed && single
            ? soloHit : await test(target, shape.where((i) => i < 0).toList());
        if (bare != null && np.length == 3)
          return pass('np', target, [bare], shape);
        if (bare!=null && shape.length==3 && np.isNotEmpty && np.length<3) {
          final signatures=<String,List<int>>{};
          bool safe=true;
          void collect(List<int> chain, Set<int> taken) {
            if(!safe)return;
            if(chain.length==3) {
              final actions=_actions(b,chain,[]);
              if(actions.any((a)=>!a.isValid(b))){safe=false;return;}
              final key=deck.npKey(target,chain,[]);
              if(key==null){safe=false;return;}
              signatures.putIfAbsent(key,()=>chain);
              return;
            }
            final slot=shape[chain.length];
            if(slot<0){collect([...chain,slot],taken);return;}
            for(final group in groups){
              final id=group.where((i)=>!taken.contains(i)).firstOrNull;
              if(id!=null)collect([...chain,id],{...taken,id});
            }
          }
          collect([], {});
          final outcomes=<_Outcome>[];
          if(safe)for(final chain in signatures.values) {
            final r=await test(target,chain);
            if(r==null || !r.npOnly || outcomes.isNotEmpty && outcomes.first.state!=r.state){
              safe=false;break;
            }
            outcomes.add(r);
          }
          if(safe && outcomes.isNotEmpty && !exhausted())return pass('np',target,outcomes,shape);
        }
      }
      if (np.length == 3) continue;
      if(exhausted())return miss();
      // 每类保留实体数量。先试同人连打，整手没有可用出法即可放弃此排列。
      final records = <({List<int> picks, _Outcome? hit})>[];
      // 失败记录只用于当前出牌位置和选敌。
      Set<int>? badCards;
      if (details && naturalPair) failedPairs.clear();
      bool rejected = false;
      int? owner;
      final testedCross=<int>{};
      Future<void> fill(List<int> chain, List<int> picks) async {
        if(exhausted() || rejected)return;
        if (chain.length == 3) {
          if (owner == null &&
              picks.map((i) => groups[i].first ~/ 5).toSet().length == 1)
            return;
          if (testedCross.isNotEmpty && picks.length == 2 &&
              testedCross.contains(picks.first * groups.length + picks.last)) return;
          final hit = await test(target, chain);
          records.add((picks: picks, hit: hit));
          if (exhausted()) return;
          if (onlyUniversal) {
            // 允许回收下限不同，跨面状态必须相同。
            rejected = hit == null ||
                (ordinary && hit.state != records.first.hit?.state);
          } else if (ordinary && np.length == 2 && picks.length == 1 &&
              hit == null && !unsafePair) {
            // 只有一个普通卡位。同人同色中有一张失败就不能承诺该标记。
            // 已经排除五张不同的牌时，就存在一手无牌可选。
            final bad = badCards ??= <int>{};
            bad.addAll(byLabel[label(picks.single)]!);
            rejected = bad.length >= 5;
          }
          return;
        }
        final slot = shape[chain.length];
        if (slot < 0) {
          await fill([...chain, slot], picks);
          return;
        }
        for (int k = 0; k < groups.length; k++) {
          if (owner != null && groups[k].first ~/ 5 != owner) continue;
          if (explicit && types[groups[k].first] != colors[picks.length]) continue;
          final n = picks.where((i) => i == k).length;
          if (n < groups[k].length)
            await fill([...chain, groups[k][n]], [...picks, k]);
          if (rejected) return;
        }
      }

      bool impossible = false;
      for (final k in ids.map((i) => i ~/ 5).toSet()) {
        owner = k;
        final start = records.length;
        await fill([], []);
        if (exhausted()) return miss();
        final hand = ids.where((i) => i ~/ 5 == k);
        if (rejected || ((!naturalPair || hand.length >= 5) && records.skip(start).every((x) => x.hit == null))) {
          if (!rejected && details && naturalPair) {
            explainHand(hand.take(5).fold<int>(0, (mask,i) => mask | (1 << i)));
          }
          impossible = true;
          break;
        }
      }
      if (impossible) continue;
      owner = null;
      // 已经有一种顺序不通过时，不能承诺“任意卡”，但仍能主动挑两张。
      // 各人的五张牌已经分别核过。只补当前仍未覆盖的一手所缺的跨人组合。
      // 任何一步未能证明时，沿用完整检查。相同实体组合不重复试打。
      if (naturalPair && records.any((r)=>r.hit == null)) {
        final cross = <String,List<int>>{};
        for (int k=0;k<groups.length;k++) {
          (cross[label(k)]??=[]).add(k);
        }
        final states = records.where((r)=>r.hit!=null).map((r)=>r.hit!.state).toSet();
        for(final state in states) {
          final cover=PairCover(ids);
          final rules=<List<String>>[], accepted=<_Outcome>[];
          final seen=<String>{};
          void allow(String first,String second,List<_Outcome?> hits) {
            seen.add('$first,$second');
            if (hits.isEmpty || hits.any((h)=>h?.state!=state)) return;
            if (!cover.link(byLabel[first]!,byLabel[second]!)) return;
            rules.add([first,second]);
            accepted.addAll(hits.cast<_Outcome>());
          }
          final checked=<String,List<_Outcome?>>{};
          for(final r in records) {
            (checked[r.picks.map(label).join(',')]??=[]).add(r.hit);
          }
          for(final entry in checked.entries) {
            final pair=entry.key.split(',');
            allow(pair.first,pair.last,entry.value);
          }
          while(!exhausted()) {
            final mask=cover.uncovered();
            if(mask==null && accepted.isNotEmpty) {
              final result=pass('pick',target,accepted,shape);
              result.info['pickRule']={'pairs':rules};
              return result;
            }
            if(mask==null)break;
            final hand=byLabel.keys.where((key)=>
                byLabel[key]!.any((i)=>(mask & (1<<i))!=0)).toList();
            bool added=false;
            tryPair: for(final first in hand) {
              for(final second in hand) {
                if(first[0]==second[0] || seen.contains('$first,$second'))continue;
                final hits=<_Outcome?>[];
                for(final i in cross[first]!) {
                  for(final j in cross[second]!) {
                    if(exhausted())return miss();
                    final picks=[i,j];
                    var at=0;
                    final chain=[for(final n in shape) n<0?n:groups[picks[at++]].first];
                    final hit=await test(target,chain);
                    testedCross.add(i*groups.length+j);
                    records.add((picks:picks,hit:hit));
                    hits.add(hit);
                  }
                }
                allow(first,second,hits);
                added=true;
                break tryPair;
              }
            }
            if(!added)break;
          }
        }
      }
      await fill([], []);
      if(exhausted())return miss();
      if (rejected || records.isEmpty) continue;
      final good = records.where((x) => x.hit != null).toList();
      if (good.isEmpty) continue;
      if (lockedIncome && (explicit || !anyOnly)) {
        // 固定手牌可以主动选颜色和顺序。同一颜色仍须覆盖每种刻印、强化差异。
        final byColor = <String, List<_Outcome?>>{};
        for (final r in records) {
          (byColor[r.picks.map(label).join(',')] ??= []).add(r.hit);
        }
        final wins = <_Hit>[];
        final states = <String,Set<String>>{};
        for (final entry in byColor.entries) {
          final first = entry.value.first;
          if (first == null || entry.value.any((x) => x?.state != first.state)) continue;
          final hit = pass('pick', target, entry.value.cast<_Outcome>(), shape,
              [entry.key.split(',')]);
          // 同一后续状态且三个 NP、星数完全相同，保留一种即可。
          if ((states[first.state] ??= {}).add(hit.info['floor'].toString())) {
            wins.add(hit);
          }
        }
        if (wins.isEmpty) continue;
        final waves = plan['waves'] as List;
        if (w + 1 >= waves.length || explicit) return wins.first;
        final need = ((waves[w + 1] as Map)['np'] as List?) ?? const [];
        int score(_Hit hit) {
          final floor = hit.info['floor'] as List<int>;
          int missing = 0;
          for (final f in need.cast<int>()) {
            missing += max(0, ConstData.constants.fullTdPoint - floor[f]);
          }
          // 先补下一面出手所需的 NP，再补暴击星。排序不删路，后续失败时可回退。
          return min(floor[3], ((plan['critAll'] ?? 42) * 1000).round() as int)
              - missing * 1000000;
        }
        wins.sort((a,b) => score(b).compareTo(score(a)));
        return wins.first.withAlternatives(wins.skip(1).toList());
      }
      if (good.length == records.length &&
          good.every((x) => x.hit!.state == good.first.hit!.state)) {
        return pass('any', target, good.map((x) => x.hit!).toList(), shape);
      }
      if (onlyUniversal) continue;
      // 对每个方向检查“这一格选对，另一格随意”。同人同色只要有一张实体、
      // 一种搭配或一种可能暴击结果不合格，整个标记都不能承诺。五张手牌中
      // 必有可选牌，当且仅当被排除的实体不足五张。沿用已有试打，不逐手重放。
      if (naturalPair) {
        for (final state in good.map((x) => x.hit!.state).toSet()) {
          for (int slot = 0; slot < 2; slot++) {
            final except = <String>{
              for (final r in records)
                if (r.hit?.state != state) label(r.picks[slot]),
            };
            if (except.expand((key) => byLabel[key]!).length >= 5) continue;
            final accepted = <_Outcome>[
              for (final r in records)
                if (!except.contains(label(r.picks[slot]))) r.hit!,
            ];
            if (accepted.isEmpty) continue;
            // 末面可以额外提示两张都在排除列表里、但特定顺序仍能过的搭配。
            final also = <List<String>>[];
            if (w + 1 == (plan['waves'] as List).length) {
              final alternatives = <String, List<_Outcome?>>{};
              for (final r in records) {
                final pair = r.picks.map(label).toList();
                if (pair.every(except.contains)) {
                  (alternatives[pair.join(',')] ??= []).add(r.hit);
                }
              }
              for (final e in alternatives.entries) {
                if (e.value.any((h) => h?.state != state)) continue;
                also.add(e.key.split(','));
                accepted.addAll(e.value.cast<_Outcome>());
                if (also.length >= 2) break;
              }
            }
            final hit = pass('pick', target, accepted, shape);
            hit.info['pickRule'] = {
              'at': slot == 0 ? shape.indexOf(0) : shape.lastIndexOf(0),
              'except': except.toList(),
              if (also.isNotEmpty) 'also': also,
            };
            return hit;
          }
        }
        // 单格任选规则只是一种简写。写不下时，检查可操作的有序组合。
        // 同人同色的不同刻印、伤害强化和可能暴击必须全能打过，才承诺该组合。
        final pairs = <String, List<_Outcome?>>{};
        for (final r in records) {
          (pairs[r.picks.map(label).join(',')] ??= []).add(r.hit);
        }
        for (final state in good.map((x) => x.hit!.state).toSet()) {
          final cover = PairCover(ids);
          final rules = <List<String>>[];
          final accepted = <_Outcome>[];
          for (final entry in pairs.entries) {
            if (entry.value.any((x) => x?.state != state)) continue;
            final pair = entry.key.split(',');
            final a = byLabel[pair.first]!, z = byLabel[pair.last]!;
            // 反向已经覆盖时保留先核实的方向，避免展示相同的两种走法。
            if (!cover.link(a,z)) continue;
            rules.add(pair);
            accepted.addAll(entry.value.cast<_Outcome>());
          }
          if (accepted.isEmpty || cover.uncovered() != null) continue;
          final hit = pass('pick',target,accepted,shape);
          hit.info['pickRule'] = {'pairs':rules};
          return hit;
        }
        if (details) {
          // 只有连全部成功实体配对的并集都覆盖不了，才报告具体的一手反例。
          final cover = PairCover(ids);
          for (final r in good) {
            cover.link(groups[r.picks.first], groups[r.picks.last]);
          }
          explainHand(cover.uncovered());
        }
        continue;
      }
      // 只接受用户能按站位和颜色识别的出法。同色不同刻印必须全部通过。
      final buckets = <String, List<int>>{};
      for (int i = 0; i < records.length; i++) {
        (buckets[records[i].picks.map(label).join(',')] ??= []).add(i);
      }
      for (final state in good.map((x) => x.hit!.state).toSet()) {
        final masks = <int>{},
            accepted = <_Outcome>[],
            choices = <List<String>>[];
        for (final e in buckets.entries) {
          if (!e.value.every((i) => records[i].hit?.state == state)) continue;
          for (final i in e.value) {
            final r = records[i];
            accepted.add(r.hit!);
            void add(int j, int mask) {
              if (j == r.picks.length) {
                masks.add(mask);
                return;
              }
              for (final id in groups[r.picks[j]])
                if ((mask & (1 << id)) == 0) add(j + 1, mask | (1 << id));
            }

            add(0, 0);
          }
          choices.add(e.key.split(','));
          if (_covers(ids, masks)) {
            if (choices.length <= _pickLimit)
              return pass('pick', target, accepted, shape, choices);
            break;
          }
        }
      }
    }
  }
  if (onCompletePairMiss != null && np.length == 2 && np.toSet().length == 2 &&
      repairOld && ordinary && !unsafePair && !uncertainState() && !exhausted() &&
      allowed.length == 6 && targets.isNotEmpty) {
    onCompletePairMiss();
  }
  return miss();
}
