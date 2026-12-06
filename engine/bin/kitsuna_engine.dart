// Kitsuna 引擎命令行：从文件（或标准输入）读一个 JSON 请求，执行后把结果 JSON 写到标准输出。
// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.
//
// 请求：{ "dataDir": "chaldea-data/dist 目录", "cacheDir": "缓存目录",
//         "quest": { "id": 94149007, "phase": 1 }, "team": [...], "mysticCode": {...}, "options": {...},
//         "turns": [...] }    字段含义见 lib/kitsuna/api.dart
// 结果：{ "ok": true, "loadMs": …, "turns": [ 每回合结果 ], "final": 最后状态 } 或 { "ok": false, "error": "…" }
import 'dart:convert';
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/kitsuna/verifier.dart';
import 'package:chaldea/models/models.dart';

Future<void> main(List<String> args) async {
  if (args.isNotEmpty && args[0] == '--serve') return serve(args.sublist(1));
  final text = args.isNotEmpty ? File(args[0]).readAsStringSync() : await stdin.transform(utf8.decoder).join();
  final req = jsonDecode(text) as Map<String, dynamic>;
  Map<String, dynamic> out;
  try {
    final sw = Stopwatch()..start();
    ApiCacheManager.cacheDir = req['cacheDir'];
    detailState = req['detail'] == true;
    db.gameData = GameDataLoader.instance.loadFromDir(req['dataDir']);
    final loadMs = sw.elapsedMilliseconds;
    final q = req['quest'] as Map;
    final quest = await loadQuestPhase(q['id'], q['phase'] ?? 1);
    sw.reset();
    if (req['mode'] == 'verifyBatch') {
      // 同一个关卡验证多套队伍，数据只载入一次：{ "cases": [ { "label", "team", "mysticCode", "options" } ] }
      final budget = Duration(seconds: (req['budgetSeconds'] ?? 120) as int);
      final results = <Map<String, dynamic>>[];
      for (final c in (req['cases'] as List).cast<Map>()) {
        try {
          final b = await startBattle(quest, c['team'] as List, c['mysticCode'], options: c['options'] ?? req['options']);
          final warnings = inputWarnings(b);
          final r = await TeamVerifier(b, budget: budget, coverage: req['coverage'] ?? false, screen: req['screen'] ?? false).run();
          results.add({'label': c['label'], if (warnings.isNotEmpty) 'warnings': warnings, ...r});
        } catch (e) {
          results.add({'label': c['label'], 'status': 'error', 'error': e.toString()});
        }
        // 进度写到请求里指定的文件（方便后台运行时查看）。注意：后台运行时要把标准输入接到空设备（< /dev/null），否则进程会无声退出
        final progress = req['progressFile'] as String?;
        if (progress != null) {
          File(progress).writeAsStringSync(
            '${c['label']}: ${results.last['status']} (${results.last['ms']} ms)\n',
            mode: FileMode.append,
          );
        }
      }
      stdout.writeln(const JsonEncoder.withIndent(' ').convert({
        'ok': true,
        'loadMs': loadMs,
        'quest': {'id': quest.id, 'phase': quest.phase, 'name': quest.name, 'waves': quest.stages.length},
        'results': results,
      }));
      await stdout.flush();
      exit(0);
    }
    final battle = await startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']);
    if (req['mode'] == 'verify') {
      // 单队验证：自己找打法（见 lib/kitsuna/verifier.dart）
      final budget = Duration(seconds: (req['budgetSeconds'] ?? 120) as int);
      final warnings = inputWarnings(battle);
      final result = await TeamVerifier(battle, budget: budget, coverage: req['coverage'] ?? false, screen: req['screen'] ?? false).run();
      stdout.writeln(const JsonEncoder.withIndent(' ').convert({
        'ok': true,
        'loadMs': loadMs,
        'quest': {'id': quest.id, 'phase': quest.phase, 'name': quest.name, 'waves': quest.stages.length},
        if (warnings.isNotEmpty) 'warnings': warnings,
        ...result,
      }));
      await stdout.flush(); // 输出到管道时，不先 flush 就 exit 会丢输出
      exit(0);
    }
    final turns = <Map<String, dynamic>>[];
    for (final t in (req['turns'] as List? ?? const [])) {
      turns.add(await playTurn(battle, t as Map));
      if (battle.isBattleWin) break;
    }
    out = {
      'ok': true,
      'loadMs': loadMs,
      'battleMs': sw.elapsedMilliseconds,
      'quest': {'id': quest.id, 'phase': quest.phase, 'name': quest.name, 'waves': quest.stages.length},
      'turns': turns,
      'battleWin': battle.isBattleWin,
      'final': stateJson(battle),
    };
  } catch (e) {
    out = {'ok': false, 'error': e.toString()};
  }
  stdout.writeln(const JsonEncoder.withIndent(' ').convert(out));
  await stdout.flush(); // 输出到管道时，不先 flush 就 exit 会丢输出
  exit(out['ok'] == true ? 0 : 1);
}

/// 常驻模式（联合搜索用）：kitsuna-engine --serve <dataDir> <cacheDir>
/// 载入数据后输出一行 {"ready":true,"loadMs":…}，然后每从标准输入读到一行 JSON 请求，就输出一行 JSON 结果：
///   请求 { "id", "mode": "verify" | "probe", "quest": {id, phase}, "team", "mysticCode", "options",
///          "budgetSeconds", "screen", "coverage" }
///   结果 { "id", "ok": true, ...验证结果 } 或 { "id", "ok": false, "error" }
/// probe：把队伍里每骑的技能全开、NP 设满，各放一次宝具，返回造成的伤害合计（只用来给候选排序，不判断能不能过）。
Future<void> serve(List<String> args) async {
  final sw = Stopwatch()..start();
  ApiCacheManager.cacheDir = args.length > 1 ? args[1] : null;
  db.gameData = GameDataLoader.instance.loadFromDir(args[0]);
  stdout.writeln(jsonEncode({'ready': true, 'loadMs': sw.elapsedMilliseconds}));
  final quests = <String, QuestPhase>{};
  await for (final line in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    if (line.trim().isEmpty) continue;
    Map<String, dynamic> out;
    Object? id;
    try {
      final req = jsonDecode(line) as Map<String, dynamic>;
      id = req['id'];
      final q = req['quest'] as Map;
      final key = '${q['id']}/${q['phase'] ?? 1}';
      final quest = quests[key] ??= await loadQuestPhase(q['id'], q['phase'] ?? 1);
      final battle = await startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']);
      if (req['mode'] == 'probe') {
        out = {'id': id, 'ok': true, ...await probeDamage(battle)};
      } else {
        final budget = Duration(milliseconds: (((req['budgetSeconds'] ?? 60) as num) * 1000).round());
        final warnings = inputWarnings(battle);
        final r = await TeamVerifier(battle, budget: budget, coverage: req['coverage'] ?? false, screen: req['screen'] ?? false).run();
        out = {'id': id, 'ok': true, if (warnings.isNotEmpty) 'warnings': warnings, ...r};
      }
    } catch (e) {
      out = {'id': id, 'ok': false, 'error': e.toString()};
    }
    stdout.writeln(jsonEncode(out));
  }
  await stdout.flush();
  exit(0);
}
