// This file is part of the Kitsuna headless engine (AGPL-3.0).
import 'dart:math';

// 对一名敌人放宽成所有攻击均命中它。只要有一名敌人即使这样也打不倒，这手就无法清面。
class WaveDamageBound {
  final int hp, dot;
  final List<int> normal, np, extra;
  WaveDamageBound(this.hp, this.dot, this.normal, this.np, this.extra);

  int upper(List<int> cards) {
    int a = 0, b = 0, c = 0;
    final own = [
      for (final n in np) <int>[if (n > 0) n],
    ];
    void offer(int n) {
      if (n > a) {
        c = b;
        b = a;
        a = n;
      } else if (n > b) {
        c = b;
        b = n;
      } else if (n > c) {
        c = n;
      }
    }

    for (final n in np) offer(n);
    for (final j in cards) {
      final n = normal[j];
      offer(n);
      own[j ~/ 5].add(n);
    }
    int best = a + b + c;
    for (int i = 0; i < 3; i++)
      if (own[i].length >= 3) {
        final a = own[i]..sort((a, b) => b.compareTo(a));
        best = max(best, a[0] + a[1] + a[2] + extra[i]);
      }
    return best + dot;
  }
}

// 对每个非空敌人子集 S，分别要求分配给 S 的总伤害至少为 sum(HP)。
// 单体卡最多取 S 中一个目标，全体卡允许全部命中。每个目标上的过量
// 伤害不可能转移给另一个敌人。不同子集可各自选择最有利的出牌方案，
// 因而这些必要条件即使全部满足也不能证明可行。
List<WaveDamageBound> damageConstraints(
  List<WaveDamageBound> enemies, {
  required List<bool> normalAll,
  required List<bool> npAll,
  required List<bool> extraAll,
}) {
  // 超大敌阵保留原来的单敌条件，避免生成指数数量的子集。
  if (enemies.length < 2 || enemies.length > 6) return enemies;
  final out = [...enemies];
  for (int mask = 1; mask < (1 << enemies.length); mask++) {
    if ((mask & (mask - 1)) == 0) continue;
    final group = [
      for (int i = 0; i < enemies.length; i++)
        if (mask & (1 << i) != 0) enemies[i],
    ];
    List<int> aggregate(
      List<bool> area,
      List<int> Function(WaveDamageBound) pick,
    ) {
      return List.generate(area.length, (i) {
        int value = 0;
        for (final e in group) {
          final hit = min(e.hp, pick(e)[i]);
          value = area[i] ? value + hit : max(value, hit);
        }
        return value;
      });
    }

    out.add(
      WaveDamageBound(
        group.fold<int>(0, (v, e) => v + e.hp),
        group.fold<int>(0, (v, e) => v + e.dot),
        aggregate(normalAll, (e) => e.normal),
        aggregate(npAll, (e) => e.np),
        aggregate(extraAll, (e) => e.extra),
      ),
    );
  }
  return out;
}
