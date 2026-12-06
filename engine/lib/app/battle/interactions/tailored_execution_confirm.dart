// Kitsuna 修改：无界面版本。原版是 Flutter 对话框，这里去掉界面，只保留同名的 show()。
// 原版在没有界面（battleData.mounted 为 false）时本来就不弹窗，这里保持同样的行为。
import 'package:chaldea/kitsuna/headless.dart';

class TailoredExecutionConfirm {
  static Future<bool> show({required BuildContext context, required String description, required String details}) async {
    throw const HeadlessDecisionRequired('tailoredExecutionConfirm');
  }
}
