// 调试：开技能 → 撤销（popSnapshot）后，技能冷却和“能不能用”是否恢复。
// 用法：dart run bin/snap_check.dart 请求.json
import 'dart:convert';
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/models/models.dart';

Future<void> main(List<String> args) async {
  final req = jsonDecode(File(args[0]).readAsStringSync()) as Map<String, dynamic>;
  ApiCacheManager.cacheDir = req['cacheDir'];
  db.gameData = GameDataLoader.instance.loadFromDir(req['dataDir']);
  final q = req['quest'] as Map;
  final quest = await loadQuestPhase(q['id'], q['phase'] ?? 1);
  final battle = await startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']);
  void show(String label) {
    final svt = battle.onFieldAllyServants[0]!;
    final info = svt.skillInfoList[0];
    stdout.writeln(
      '$label: chargeTurn=${info.chargeTurn} canUseIgnoreCD=${battle.canUseSvtSkillIgnoreCoolDown(0, 0)} '
      'canAttack=${svt.canAttack()} np=${svt.np} snapshots=${battle.snapshots.length} '
      'sameInfoObject=${identical(info, battle.onFieldAllyServants[0]!.skillInfoList[0])}',
    );
  }

  show('开局');
  battle.pushSnapshot();
  await battle.activateSvtSkill(0, 0);
  show('开技能后');
  battle.popSnapshot();
  show('撤销后');
  battle.pushSnapshot();
  await battle.activateSvtSkill(0, 0);
  show('再开一次后');
  battle.popSnapshot();
  show('再撤销后');
  await stdout.flush();
  exit(0);
}
