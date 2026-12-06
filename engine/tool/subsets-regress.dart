// dart tool/subsets-regress.dart
import '../lib/kitsuna/damage_subsets.dart';

void check(bool ok) {
  if (!ok) throw StateError('subset regression failed');
}

void main() {
  // 单发单体 200 可以分别击败任一 100 HP 敌人，但不可能同时击败两人。
  final enemies = List.generate(
    2,
    (_) => WaveDamageBound(100, 0, [], [200, 0, 0], [0, 0, 0]),
  );
  List<WaveDamageBound> run(bool area) => damageConstraints(
    enemies,
    normalAll: [],
    npAll: [area, false, false],
    extraAll: [false, false, false],
  );
  final single = run(false);
  check(single.length == 3);
  check(single.take(2).every((e) => e.upper([]) >= e.hp));
  check(single.last.upper([]) == 100 && single.last.hp == 200);
  check(run(true).last.upper([]) == 200);

  // 第三人发全体宝具时，允许其击中全部目标。单人三连可追加一击。
  final three = List.generate(
    3,
    (_) => WaveDamageBound(100, 0, [30, 30, 30, 0, 0], [0, 0, 25], [25, 0, 0]),
  );
  final sets = damageConstraints(
    three,
    normalAll: List.filled(5, false),
    npAll: [false, false, true],
    extraAll: [true, false, false],
  );
  check(sets.length == 7);
  check(sets.last.upper([0, 1, 2, 3, 4]) == 165);
  print('subset regression passed');
}
