// dart run tool/event-passives-regress.dart <Chaldea 数据目录>
// 使用本地活动和从者数据。只检查开场被动，不需要联网或关卡缓存。
import 'dart:io';

import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/models/models.dart';

Future<BattleServantData> enter(
  int event,
  int id, {
  int form = 4,
  List<int> gifts = const [],
  bool support = false,
  bool manual = false,
  bool field = true,
}) async {
  final war = db.gameData.wars.values.firstWhere(
    (w) => w.eventReal?.id == event,
  );
  final battle = await startBattle(
    // 由引擎照常核对活动场地特性。只给有意测试的场地添加对应编号。
    QuestPhase(
      warId: war.id,
      individuality: field
          ? [
              const {
                80313: 94000116,
                80414: 94000140,
                80514: 94000170,
                80604: 94000183,
                80442: 94000145,
                80485: 94000158,
                80559: 94000176,
                80612: 94000187,
                80639: 94000195,
              }[event]!,
            ]
          : [],
    ),
    [
      {'svtId': id, 'battleForm': form, 'support': support},
    ],
    null,
    options: {
      'eventBondChoices': {'$event': gifts},
      'manualEvent': manual,
    },
  );
  return battle.nonnullPlayers.first;
}

void expectBuff(BattleServantData actor, int buff, int value) {
  final actual = actor.battleBuff.validBuffs
      .where((b) => b.buff.id == buff)
      .fold<int>(0, (n, b) => n + b.param);
  if (actual != value) {
    throw StateError(
      '活动 ${actor.eventId}，从者 ${actor.svtId}，再临 ${actor.limitCount}，增益 $buff 应为 $value，实际 $actual',
    );
  }
}

Future<void> main(List<String> args) async {
  db.gameData = GameDataLoader.instance.loadFromDir(
    args.firstOrNull ?? Platform.environment['KITSUNA_DATA']!,
  );
  expectBuff(await enter(80313, 100100), 3324, 0);
  expectBuff(await enter(80313, 100100, gifts: [100100]), 3324, 500);
  expectBuff(
    await enter(80313, 100100, gifts: [100100], field: false),
    3324,
    0,
  );
  expectBuff(
    await enter(80313, 100100, gifts: [100100], support: true),
    3324,
    0,
  );
  expectBuff(
    await enter(80313, 100100, gifts: [100100], manual: true),
    3324,
    0,
  );
  final stacked = await enter(80313, 901100, gifts: [901100]);
  expectBuff(stacked, 3323, 1000);
  expectBuff(stacked, 3324, 500);
  expectBuff(await enter(80313, 901100), 3324, 0);
  expectBuff(await enter(80313, 100700, gifts: [0, 100700]), 3324, 500);
  for (final gifts in [
    [102600],
    [0, 102600],
  ]) {
    expectBuff(await enter(80313, 102600, gifts: gifts), 3324, 500);
  }
  for (final (id, gifts) in [
    (100100, [0, 100100]),
    (102600, [102600, 102600]),
  ]) {
    try {
      await enter(80313, id, gifts: gifts);
      throw StateError('应拒绝错误或重复的赠礼名额');
    } on FormatException {
      // 已拒绝。
    }
  }
  final charged = await enter(80414, 100600, gifts: [100600]);
  expectBuff(charged, 5239, 500);
  final manual = await enter(80414, 100600, gifts: [100600], manual: true);
  expectBuff(manual, 5239, 0);
  if (charged.np < 10000 ||
      manual.np != charged.np ||
      (await enter(80414, 100600)).np >= 10000) {
    throw StateError('兑换的初始 NP 未正确生效');
  }
  expectBuff(
    await enter(80514, 100100, gifts: [100100], manual: true),
    5796,
    500,
  );
  for (var i = 0; i < 3; i++) {
    final actor = await enter(
      80514,
      100100,
      gifts: [...List.filled(i, 0), 100100],
    );
    for (var j = 0; j < 3; j++) expectBuff(actor, 5796 + j, i == j ? 500 : 0);
  }
  for (final id in [601200, 601300, 600700, 203100]) {
    expectBuff(await enter(80604, id), 6048, 300);
  }
  for (final (event, id, buff, limits) in [
    (80442, 104900, 5416, [0]),
    (80485, 505300, 5643, [3, 4]),
    (80559, 4000100, 5934, [0, 1, 2]),
    (80612, 603700, 6079, [0]),
    (80612, 1101100, 6079, [0]),
    (80612, 3300100, 6079, [0, 1, 2]),
  ]) {
    for (int lc = 0; lc <= 4; lc++) {
      expectBuff(
        await enter(event, id, form: lc),
        buff,
        limits.contains(lc) ? 300 : 0,
      );
    }
  }
  expectBuff(await enter(80559, 4000100, form: 4000130), 5934, 0);
  expectBuff(await enter(80639, 705500), 6135, 1000);
  stdout.writeln('活动被动检查通过');
}
