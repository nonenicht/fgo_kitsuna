// 用独立穷举核对手牌覆盖和返回的反例。只在测试时逐手列举。
// 在 engine 目录运行 dart test/pair_cover.dart。
import 'dart:math';
import '../lib/kitsuna/pair_cover.dart';

void main() {
  final rng = Random(9471);
  var cases = 0;
  var winning = 0;
  for (var trial = 0; trial < 1200; trial++) {
    final cards = List.generate(15, (i) => i)..shuffle(rng);
    if (trial % 3 == 0) cards.removeRange(5 + rng.nextInt(10), 15);
    final cover = PairCover(cards);
    final wins = <(int, int)>{};
    final labels = <int, List<int>>{};
    for (final i in cards) {
      final cls = trial.isEven ? i : 3 * (i ~/ 5) + rng.nextInt(3);
      (labels[cls] ??= []).add(i);
    }
    final rate = trial % 11;
    for (final a in labels.values) {
      for (final b in labels.values) {
        if (rng.nextInt(10) >= rate) continue;
        cover.link(a, b);
        for (final i in a) {
          for (final j in b) {
            if (i != j) wins.add((i, j));
          }
        }
      }
    }
    bool playable(List<int> hand) => hand.any((i) => hand.any((j) => wins.contains((i, j))));
    bool bad(List<int> hand, int start) {
      if (hand.length == 5) return !playable(hand);
      for (var k = start; k < cards.length; k++) {
        if (bad([...hand, cards[k]], k + 1)) return true;
      }
      return false;
    }

    final mask = cover.uncovered();
    final misses = bad([], 0);
    if (misses != (mask != null)) throw StateError('coverage mismatch at $trial');
    if (mask != null) {
      final hand = cards.where((i) => mask & (1 << i) != 0).toList();
      if (hand.length != 5 || playable(hand)) throw StateError('wrong hand at $trial');
    } else {
      winning++;
    }
    cases++;
  }
  print('$cases cases, $winning covered, all matched');
}
