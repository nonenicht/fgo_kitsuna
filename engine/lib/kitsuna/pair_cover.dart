/// 每张实体卡是一个顶点。只有同一后续状态下至少一个出牌方向已通过，才连边。
/// 实战保留通过的方向。判断覆盖时只需查有没有五张牌两两不相连。
class PairCover {
  final List<int> _edges;
  final int _cards;

  PairCover(List<int> cards)
      : _cards = cards.fold(0, (int m, i) => m | (1 << i)),
        _edges = List.filled(cards.fold(0, (int n, i) => n > i ? n : i + 1), 0);

  bool link(Iterable<int> a, Iterable<int> b) {
    var changed = false;
    for (final i in a) {
      for (final j in b) {
        if (i == j || (_edges[i] & (1 << j)) != 0) continue;
        _edges[i] |= 1 << j;
        _edges[j] |= 1 << i;
        changed = true;
      }
    }
    return changed;
  }

  int? uncovered() => _find(_cards, 0, 5);

  int? _find(int rest, int hand, int need) {
    if (need == 1) return rest == 0 ? null : hand | (rest & -rest);
    while (rest != 0) {
      var check = rest;
      for (var n = 1; n < need; n++) {
        check &= check - 1;
        if (check == 0) return null;
      }
      final bit = rest & -rest;
      rest ^= bit;
      final next = rest & ~_edges[bit.bitLength - 1];
      final hit = _find(next, hand | bit, need - 1);
      if (hit != null) return hit;
    }
    return null;
  }
}
