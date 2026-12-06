// Kitsuna 引擎测速：分别量 状态快照（复制整场战斗）、开一个技能、一次宝具回合 的耗时。
// 用法：dart run bin/profile.dart [dist 目录] [缓存目录]
import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/models/models.dart';

PlayerSvtData svt(int id, {int atkFou = 1000}) => PlayerSvtData.id(id)
  ..lv = 90
  ..tdLv = 1
  ..atkFou = atkFou;

Future<void> main(List<String> args) async {
  ApiCacheManager.cacheDir = args.length > 1 ? args[1] : r'D:\dev\engine-cache';
  db.gameData = GameDataLoader.instance.loadFromDir(args.isNotEmpty ? args[0] : r'D:\dev\chaldea-data\dist');
  final quest = db.gameData.questPhases[9300040603]!;
  const n = 300;

  Future<BattleData> fresh() async {
    final b = BattleData();
    await b.init(quest, [svt(100100), svt(604200), svt(604200)], null);
    return b;
  }

  // 1. 开局
  var sw = Stopwatch()..start();
  for (var i = 0; i < n; i++) {
    await fresh();
  }
  print('开局：${(sw.elapsedMicroseconds / n / 1000).toStringAsFixed(3)} ms');

  // 2. 快照 + 还原
  final b = await fresh();
  sw = Stopwatch()..start();
  for (var i = 0; i < n; i++) {
    b.pushSnapshot();
    b.popSnapshot();
  }
  print('快照+还原（开局后）：${(sw.elapsedMicroseconds / n / 1000).toStringAsFixed(3)} ms，记录条数 ${b.recorder.records.length}');

  // 3. 开一个技能（每次从快照还原）
  sw = Stopwatch()..start();
  for (var i = 0; i < n; i++) {
    b.pushSnapshot();
    await b.activateSvtSkill(1, 0);
    b.popSnapshot();
  }
  print('开一个技能（含快照还原）：${(sw.elapsedMicroseconds / n / 1000).toStringAsFixed(3)} ms');

  // 4. 宝具回合
  final b2 = await fresh();
  b2.targetedPlayer!.np = 10000;
  sw = Stopwatch()..start();
  for (var i = 0; i < n; i++) {
    b2.pushSnapshot();
    final a = b2.onFieldAllyServants[0]!;
    await b2.playerTurn([CombatAction(a, a.getNPCard()!)]);
    b2.popSnapshot();
  }
  print('宝具回合（含快照还原）：${(sw.elapsedMicroseconds / n / 1000).toStringAsFixed(3)} ms，记录条数 ${b2.recorder.records.length}');
}
