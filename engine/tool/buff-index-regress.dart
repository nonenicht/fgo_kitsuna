// 全表对拍，无需联网或战斗账号。运行 dart run tool/buff-index-regress.dart <数据目录>。
import 'dart:io';

import 'package:chaldea/app/battle/models/buff.dart';
import 'package:chaldea/app/battle/utils/buff_utils.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/buff_index.dart';
import 'package:chaldea/models/models.dart';

void same(List<BuffData> a, List<BuffData> b, String what) {
  if (a.length != b.length ||
      a.asMap().entries.any((e) => !identical(e.value, b[e.key]))) {
    throw StateError('顺序不一致 $what');
  }
}

void main(List<String> args) {
  db.gameData = GameDataLoader.instance.loadFromDir(
    args.firstOrNull ?? Platform.environment['KITSUNA_DATA']!,
  );
  final effects = BattleBuff(),
      all = BuffType.values,
      index = BuffTypeIndex.current;
  var order = 0;
  for (final type in all) {
    for (final list in [
      effects.originalPassiveList,
      effects.originalActiveList,
      effects.commandCodeList,
    ]) {
      list.add(
        BuffData(
          buff: Buff(id: order, name: '', detail: '', type: type),
          vals: DataVals({'Value': order + 1}),
          addOrder: ++order,
        ),
      );
    }
  }
  for (final type in all) {
    bool plus(BuffAction a) => ConstData.checkPlusType(a, type);
    bool minus(BuffAction a) =>
        ConstData.buffActions[a]?.minusTypes.contains(type) ?? false;
    final trait =
        plus(BuffAction.individualityAdd) || plus(BuffAction.individualitySub);
    final rank = plus(BuffAction.skillRankChange);
    final hp = [
      BuffAction.baseHpRate,
      BuffAction.baseHpValue,
      BuffAction.maxhpValue,
      BuffAction.maxhpRate,
    ].any((a) => plus(a) || minus(a));
    if (index.state[type.index] !=
        (trait ? BuffTypeIndex.trait : 0) +
            (rank ? BuffTypeIndex.rank : 0) +
            (hp ? BuffTypeIndex.health : 0)) {
      throw StateError('状态分类错误 $type');
    }
  }
  for (var pass = 0; pass < 3; pass++) {
    for (final b in effects.getAllBuffs()) {
      b.setState(BuffState.noAct, (b.addOrder + pass) % 3 == 0);
      b.setState(BuffState.noField, (b.addOrder + pass) % 7 == 0);
    }
    for (final a in BuffAction.values) {
      final info = ConstData.buffActions[a];
      bool ok(BuffType t) =>
          info != null &&
          (info.plusTypes.contains(t) || info.minusTypes.contains(t));
      for (final type in all) {
        if (((index.types(a)?[type.index] ?? 0) != 0) != ok(type))
          throw StateError('类型不符 $a $type');
      }
      for (final first in [false, true]) {
        final before = first
            ? effects.validBuffsActiveFirst
            : effects.validBuffs;
        final expected = before.where((b) => ok(b.buff.type)).toList();
        same(expected, effects.validFor(a, activeFirst: first), '$a $first');
        same(expected, collectBuffsPerAction(before, a), 'collect $a');
        if (a == BuffAction.overwriteBattleclass &&
            first &&
            expected.lastOrNull?.param != effects.lastBattleClass)
          throw StateError('职阶覆盖顺序不符');
      }
    }
  }
  print('通过 ${BuffAction.values.length} 项动作 × ${all.length} 种状态，3 轮开关与两种次序。');
}
