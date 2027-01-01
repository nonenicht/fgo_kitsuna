// 仅把本次载入的 buff 类型表做成索引。不能记住某个 buff 是否生效或其数值。
import 'dart:typed_data';

import 'package:chaldea/models/db.dart';
import 'package:chaldea/models/gamedata/gamedata.dart';

class BuffTypeIndex {
  final Map<BuffAction, BuffActionInfo> _table;
  final _types = List<Uint8List?>.filled(BuffAction.values.length, null);
  final state = Uint8List(BuffType.values.length);
  static const trait = 1, rank = 2, health = 4;
  static const npLimit = 8, zeroNp = 16, enemyEnd = 32;

  static BuffTypeIndex? _last;
  static BuffTypeIndex get current {
    final table = ConstData.buffActions;
    final last = _last;
    if (last != null && identical(last._table, table)) return last;
    return _last = BuffTypeIndex._(table);
  }

  BuffTypeIndex._(this._table) {
    for (final entry in _table.entries) {
      final action = entry.key, info = entry.value;
      if (info.plusTypes.isEmpty && info.minusTypes.isEmpty) continue;
      final row = _types[action.index] = Uint8List(BuffType.values.length);
      final healthAction = action == BuffAction.baseHpRate || action == BuffAction.baseHpValue ||
          action == BuffAction.maxhpValue || action == BuffAction.maxhpRate;
      for (final type in info.plusTypes) {
        row[type.index] = 1;
        if (action == BuffAction.limitMaxNp || action == BuffAction.limitMinNp) state[type.index] |= npLimit;
        if (action == BuffAction.bufftype252) state[type.index] |= zeroNp;
        if (action == BuffAction.functionEnemyTurnEnd) state[type.index] |= enemyEnd;
        if (action == BuffAction.individualityAdd || action == BuffAction.individualitySub) {
          state[type.index] |= trait;
        }
        if (action == BuffAction.skillRankChange) state[type.index] |= rank;
        if (healthAction) state[type.index] |= health;
      }
      for (final type in info.minusTypes) {
        row[type.index] = 1;
        if (action == BuffAction.limitMaxNp || action == BuffAction.limitMinNp) state[type.index] |= npLimit;
        if (action == BuffAction.bufftype252) state[type.index] |= zeroNp;
        if (action == BuffAction.functionEnemyTurnEnd) state[type.index] |= enemyEnd;
        if (healthAction) state[type.index] |= health;
      }
    }
  }

  Uint8List? types(BuffAction action) => _types[action.index];
}
