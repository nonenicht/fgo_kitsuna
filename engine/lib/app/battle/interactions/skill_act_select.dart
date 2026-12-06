// Kitsuna 修改：无界面版本。原版是 Flutter 对话框，这里去掉界面，只保留同名的 show()。
// 原版在没有界面（battleData.mounted 为 false）时本来就不弹窗，这里保持同样的行为。
import 'dart:async';

import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/kitsuna/headless.dart';
import 'package:chaldea/models/models.dart';

class SkillActSelectDialog {
  // 原版只在有界面时调用；无界面时应当由 BattleDelegate.skillActSelect 提供选择
  static Future<int> show(BattleData battleData, BattleServantData? activator, BaseSkill skill, int skillLevel) async {
    throw const HeadlessDecisionRequired('skillActSelect');
  }
}
