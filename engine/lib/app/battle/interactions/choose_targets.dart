// Kitsuna 修改：无界面版本。原版是 Flutter 对话框，这里去掉界面，只保留同名的 show()。
// 原版在没有界面（battleData.mounted 为 false）时本来就不弹窗，这里保持同样的行为。
import 'dart:async';

import 'package:chaldea/models/models.dart';
import '../models/battle.dart';

class ChooseTargetsDialog {
  static Future<List<BattleServantData>?> show(
    BattleData battleData, {
    required FuncTargetType targetType,
    required List<BattleServantData> targets,
    int maxCount = 1,
    int minCount = 1,
    bool autoConfirmOneTarget = false,
  }) async {
    assert(maxCount >= minCount && minCount >= 0);
    return null;
  }
}
