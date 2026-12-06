import 'package:chaldea/kitsuna/verifier.dart';

void main() {
  void check(int stars, List<int> boosts, List<int> wanted) {
    final got = concentratedCards(boosts.asMap(), stars, 42, 25);
    if (got.length != wanted.length || !got.containsAll(wanted))
      throw StateError('$stars $boosts -> $got');
  }

  check(42, [0, 0, 0, 0, 0], [0, 1, 2, 3, 4]);
  check(24, [500, 0, 0, 0, 0], []);
  check(25, [500, 0, 0, 0, 0], [0]);
  check(25, [500, 500, 0, 0, 0], [0, 1]);
  check(25, [500, 500, 500, 0, 0], []);
  check(25, [800, 500, 500, 0, 0], [0]);
  check(30, [800, 500, 500, 0, 0], [0, 1, 2]);
  check(41, [500, 500, 500, 500, 500], []);
  check(25, [500, 600, 500, 600, 500], [1, 3]);
  check(25, [0, 0, -500, -500, -500], []);
}
