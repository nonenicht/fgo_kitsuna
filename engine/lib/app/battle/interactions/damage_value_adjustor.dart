// Kitsuna 修改：无界面版本。原版是 Flutter 对话框，这里去掉界面，只保留同名的 show()。
// 原版在没有界面（battleData.mounted 为 false）时本来就不弹窗，这里保持同样的行为。
// 计算部分和原版完全相同。
import '../../../models/gamedata/func.dart';
import '../models/battle.dart';

class DamageValueAdjustor {
  static Future<int> show(
    BattleData battleData,
    BattleServantData? activator,
    BattleServantData target,
    FuncType funcType,
    int minDamage,
    int maxDamage,
  ) async {
    int damage = minDamage;

    if (battleData.options.tailoredExecution) {
      if (battleData.delegate?.damageRandom != null) {
        return await battleData.delegate!.damageRandom!.call(damage);
      }
    }

    return damage;
  }
}
