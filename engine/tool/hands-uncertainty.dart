// 人为注入局部模拟失败，检查未知动作不能否定整队，也不能计入已通过覆盖率。
import 'dart:convert';
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/battle/models/battle.dart' show BattleData;
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/kitsuna/verifier.dart';
import 'package:chaldea/models/models.dart';

Future<void> main() async {
  ApiCacheManager.cacheDir =
      Platform.environment['KITSUNA_CACHE'] ?? 'D:/dev/engine-cache';
  db.gameData = GameDataLoader.instance.loadFromDir(
    Platform.environment['KITSUNA_DATA'] ?? 'D:/dev/chaldea-data/dist',
  );
  final req = Map<String, dynamic>.from(
    jsonDecode(
      File('test/cases/grand_saber_medusa.json').readAsStringSync(),
    )['request'],
  );
  req['mode'] = 'proveHands';
  req['options'] = {
    'hands': true,
    'extraBuffs': {
      '105600': {'atk': 1000, 'power': 1000, 'card': 1000},
    },
  };
  final quest = await loadQuestPhase(req['quest']['id'], 1);
  Future<BattleData> start() async {
    final b = await startBattle(
      quest,
      req['team'],
      req['mysticCode'],
      options: req['options'],
    );
    // 固定为一手有解的牌，避免单测枚举其他手牌。
    b.restrictedDeck = [0, 1, 2, 3, 4];
    return b;
  }

  Future<Map> run(bool Function(int) fail) async {
    int count = 0;
    Future<BattleData> fresh() async {
      if (fail(++count)) throw UnsupportedError('synthetic failure $count');
      return start();
    }

    final initial = TeamVerifier(
      await start(),
      freshBattle: fresh,
      budget: const Duration(seconds: 60),
    );
    return handleHands(initial, req);
  }

  // 第二次开局（启发式）失败，第三次（完整树中的优先尝试）也失败，其他操作仍可行。
  final pass = await run((n) => n == 2 || n == 3);
  if (pass['status'] != 'pass' || pass['replayVerified'] != true)
    throw StateError('$pass');
  // 根可访问，但所有操作都无法模拟，绝不能判负。
  final unknown = await run((n) => n >= 2);
  if (unknown['status'] != 'unknown' || (unknown['unresolvedActions'] ?? 0) < 1)
    throw StateError('$unknown');
  // 同一实际战斗分别走分片复查和不依赖游标的完整重算。
  for (final coverage in [100, 95]) {
    (req['options'] as Map)['coverage']=coverage;
    req['exactRecovery']=true;
    req['uninterrupted']=false;
    req['maxNodes']=1;
    req.remove('cursor');
    var r=await run((_)=>false);
    if(r['status']!='pending')throw StateError('未进入分片');
    for(int i=0;i<100 && r['status']=='pending';i++){
      req['cursor']=r['cursor'];req['maxNodes']=100;
      r=await run((_)=>false);
    }
    if(r['status']!='pass'||r['replayVerified']!=true)throw StateError('复查失败 ${r['reason']} ${r['error']}');
    req.remove('cursor');req['uninterrupted']=true;req['maxNodes']=1;
    final direct=await run((_)=>false);
    if(direct['status']!='pass'||direct['replayVerified']!=true||direct['coveragePercent']!=r['coveragePercent'])throw StateError('完整重算不一致');
    final fault=await run((n)=>n>=2);
    if(fault['status']!='unknown')throw StateError('模拟异常被误判');
    print('$coverage% 复查、独立重放与异常保留通过');
  }
  print('局部异常与未决覆盖率回归通过');
  exit(0);
}
