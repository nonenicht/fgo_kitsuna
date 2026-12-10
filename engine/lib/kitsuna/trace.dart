part of 'verifier.dart';

// 一条能实际连续抽出的路径。这里始终重新执行真实操作，不复用证明缓存。
// universal 节点对完整牌库提出策略，跟踪物理牌以免在示例里重复发牌。
_J _traceState(BattleData b) => {
  'stars': b.criticalStars,
  'masterCd': [for (final k in b.masterSkillInfo) k.chargeTurn],
  'allies': [
    for (final s in b.onFieldAllyServants)
      s == null
          ? null
          : {
              'id': s.svtId,
              'name': s.lBattleName,
              'battleForm': s.limitCount,
              'hp': s.hp,
              'np': s.np,
              'cd': [for (final k in s.skillInfoList) k.chargeTurn],
            },
  ],
  'enemies': [
    for (final s in b.onFieldEnemies)
      s == null ? null : {'id': s.svtId, 'name': s.lBattleName, 'hp': s.hp},
  ],
};
List<_J> _traceAttacks(BattleData b, int start) => [
  for (final r
      in b.recorder.records.skip(start).whereType<BattleAttackRecord>())
    {
      'attacker': r.attacker.lBattleName,
      'svt': r.attacker.fieldIndex,
      'np': r.card?.isTD ?? false,
      'cardType': r.card?.cardType,
      'critical': r.card?.critical ?? false,
      'damage': r.damage,
      'attackNp': r.attackNp,
      'star': r.star,
      'targets': [
        for (final t in r.targets)
          {
            'name': t.target.lBattleName,
            'slot': t.target.fieldIndex,
            'damage': t.result.totalDamage,
          },
      ],
    },
];

extension _TraceHands on _HandGame {
  Future<List<_J>> trace(_J strategy, List<int> indices) async {
    for (final k in metadata.keys) {
      if (!_same(metadata[k], strategy[k])) throw FormatException('牌库与策略不符');
    }
    final b = await initial.freshBattle();
    TeamVerifier view() => TeamVerifier(b, freshBattle: initial.freshBattle);
    check(view());
    final refs = strategy['nodes'] ?? {},
        universal = strategy['universal'] == true;
    var node = strategy, draw = start(view()), physical = draw;
    final out = <_J>[];
    while (true) {
      if (node['wave'] != b.waveCount ||
          node['totalWays'] != _choose(draw.deck.length, 5) ||
          (node['forced'] == true) != draw.forced ||
          (node['resetDeck'] == true) != draw.reset ||
          (node['universal'] == true) != universal)
        throw FormatException('发牌节点不符');
      final choices = _maps(node['branches']);
      final selected = out.length < indices.length ? indices[out.length] : null;
      int index = -1;
      List<int> actual = [];
      for (int i = 0; i < choices.length; i++) {
        if (selected != null && i != selected) continue;
        final left = [...physical.deck]..sort();
        final hand = List<int>.from(choices[i]['hand']);
        actual = [];
        for (final card in hand) {
          final j = left.indexWhere((x) => classes[x] == classes[card]);
          if (j < 0) break;
          actual.add(left.removeAt(j));
        }
        if (actual.length == 5) {
          index = i;
          break;
        }
      }
      if (index < 0) throw FormatException('所选手牌在当前剩余牌库中不可达或没有对应打法');
      final branch = choices[index];
      final h = deals(draw).firstWhere(
        (x) => _same(x.hand, branch['hand']) && x.ways == branch['ways'],
      );
      final skills = <_J>[];
      final row = <String, dynamic>{
        'wave': b.waveCount,
        'hand': h.hand,
        'actualHand': actual,
        'branchIndex': index,
        'skills': skills,
        'start': _traceState(b),
      };
      out.add(row);
      _Draw? reset;
      for (final j in _maps(branch['skills'])) {
        final m = parse(j);
        if (reset != null || !_same(j, m.toJson()))
          throw FormatException('非法技能');
        final before = _traceState(b), from = b.recorder.records.length;
        reset = await skillStep(view(), j);
        skills.add({
          'move': j,
          'before': before,
          'after': _traceState(b),
          'attacks': _traceAttacks(b, from),
        });
      }
      row['before'] = _traceState(b);
      row['redraw'] = reset != null;
      _J child(String key) => _obj(
        branch[key + 'Id'] == null ? branch[key] : refs[branch[key + 'Id']],
      );
      if (reset != null) {
        if ((universal && !reset.forced) ||
            branch['cards'] != null ||
            branch['next'] != null ||
            branch['nextId'] != null)
          throw FormatException('重发后需要重新决策');
        node = child('redraw');
        draw = physical = reset;
        row.addAll({
          'cards': [],
          'attacks': [],
          'after': _traceState(b),
          'cleared': false,
        });
        continue;
      }
      final v = view(), action = _attackOf(branch);
      validateAttack(v, branch, h, action);
      final map = {for (int i = 0; i < 5; i++) h.hand[i]: actual[i]};
      final actualCards = [
        for (final c in _maps(action['cards']))
          if (c['np'] != null)
            c
          else
            {
              ...c,
              'card': map[5 * (c['svt'] as int) + (c['card'] as int)]! % 5,
            },
      ];
      final from = b.recorder.records.length;
      if (!await attack(v, {...action, 'cards': actualCards}))
        throw StateError('路径没有当回合清面');
      row.addAll({
        ...action,
        'actualCards': actualCards,
        'attacks': _traceAttacks(b, from),
        'after': _traceState(b),
        'cleared': true,
      });
      if (b.isBattleWin) {
        if (out.length < indices.length ||
            branch['next'] != null ||
            branch['nextId'] != null)
          throw FormatException('胜利后仍有路径');
        return out;
      }
      node = child('next');
      physical = next(v, physical, actual);
      draw = next(v, draw, h.hand, universal: universal);
    }
  }
}
