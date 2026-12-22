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
import 'package:chaldea/app/battle/models/battle.dart' show BattleData;
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/kitsuna/math_bound.dart';
import 'package:chaldea/kitsuna/plan_check.dart';
import 'package:chaldea/kitsuna/rear_catalog.dart';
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
    final quest = await loadQuestPhase(q['id'], q['phase'] ?? 1,enemyHash:q['enemyHash']);
    sw.reset();
    if(req['mode']=='rearCatalog'){stdout.writeln(jsonEncode({'ok':true,...await rearCatalog(quest,fieldReleases:req['options']?['fieldReleases'])}));return;}
    if (req['mode'] == 'verifyBatch') {
      // 同一个关卡验证多套队伍，数据只载入一次：{ "cases": [ { "label", "team", "mysticCode", "options" } ] }
      final budget = Duration(seconds: (req['budgetSeconds'] ?? 120) as int);
      final results = <Map<String, dynamic>>[];
      for (final c in (req['cases'] as List).cast<Map>()) {
        try {
          final b = await startBattle(
            quest,
            c['team'] as List,
            c['mysticCode'],
            options: c['options'] ?? req['options'],
          );
          final warnings = inputWarnings(b);
          final hands = (c['options'] ?? req['options'])?['hands'] == true;
          final r =
              await TeamVerifier(
                b,
                freshBattle: () =>
                    startBattle(quest, c['team'] as List, c['mysticCode'], options: c['options'] ?? req['options']),
                budget: budget,
                coverage: req['coverage'] ?? false,
                screen: hands || req['screen'] == true,
              ).run(
                hintPlan: c['hintPlan'],
                hintOnly: c['hintOnly'] ?? req['hintOnly'] ?? false,
                quick: c['quick'] ?? req['quick'] ?? false,
                fastTrial: c['fastTrial'] ?? req['fastTrial'] ?? false,
              );
          results.add({'label': c['label'], if (warnings.isNotEmpty) 'warnings': warnings, ..._labelHint(r,hands)});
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
      stdout.writeln(
        const JsonEncoder.withIndent(' ').convert({
          'ok': true,
          'loadMs': loadMs,
          'quest': {'id': quest.id, 'phase': quest.phase, 'name': quest.name, 'waves': quest.stages.length},
          'results': results,
        }),
      );
      await stdout.flush();
      exit(0);
    }
    final battle = await startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']);
    if (const {'suggestWaves','proveNp','boundNp','proveHands','certifyHands','replayHands','traceHands','auditPolicy'}.contains(req['mode'])) {
      final result = await _proof(req, quest, battle);
      stdout.writeln(jsonEncode({'ok': true, 'loadMs': loadMs, ...result}));
      await stdout.flush();
      exit(0);
    }
    if (req['mode'] == 'verify') {
      // 单队验证：自己找打法（见 lib/kitsuna/verifier.dart）
      final budget = Duration(seconds: (req['budgetSeconds'] ?? 120) as int);
      final warnings = inputWarnings(battle);
      final result = await TeamVerifier(
        battle,
        freshBattle: () => startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']),
        budget: budget,
        coverage: req['coverage'] ?? false,
        screen: req['options']?['hands'] == true || req['screen'] == true,
      ).run(hintPlan: req['hintPlan'], hintOnly: req['hintOnly'] ?? false, quick: req['quick'] ?? false, fastTrial: req['fastTrial'] ?? false);
      stdout.writeln(
        const JsonEncoder.withIndent(' ').convert({
          'ok': true,
          'loadMs': loadMs,
          'quest': {'id': quest.id, 'phase': quest.phase, 'name': quest.name, 'waves': quest.stages.length},
          if (warnings.isNotEmpty) 'warnings': warnings,
          ..._labelHint(result,req['options']?['hands']==true),
        }),
      );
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

Map<String, dynamic> _labelHint(Map<String, dynamic> r, bool hands) {
  if (hands && r['kind'] == 'npOnly') {
    r['handIndependent'] = false;
    r['note'] = '仅重放了宝具前缀。须通过完整三卡手牌验证后才计为可行。';
  }
  return r;
}

Future<Map<String, dynamic>> _proof(Map<String, dynamic> req, QuestPhase quest, BattleData battle) async {
  final warnings = inputWarnings(battle);
  final verifier = TeamVerifier(
    battle,
    freshBattle: () => startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']),
    budget: Duration(microseconds: (((req['budgetSeconds'] ?? 60) as num) * 1000000).round()),
  );
  final result = switch(req['mode']){
    'suggestWaves'=>await suggestWaves(verifier,req),
    'proveNp'=>await proveNp(verifier,req),
    'boundNp'=>await boundNp(battle,req),
    _=>await handleHands(verifier,req),
  };
  _labelHint(result,req['options']?['hands']==true);
  return {if (warnings.isNotEmpty) 'warnings': warnings,...result};
}

/// 常驻模式（联合搜索用）：kitsuna-engine --serve <dataDir> <cacheDir>
/// 载入数据后输出一行 {"ready":true,"replayProtocol":1,"fastTrial":true,"loadMs":…}，然后每从标准输入读到一行 JSON 请求，就输出一行 JSON 结果：
///   请求 { "id", "mode": "verify" | "probe" | "proveNp", "quest": {id, phase}, "team", "mysticCode", "options",
///          "budgetSeconds", "screen", "coverage", "hintPlan", "hintOnly", "quick", "fastTrial" }
/// proveNp 在固定输入下完整遍历受限宝具动作树。pending 时原样传回 cursor，另可指定每片 maxNodes。
/// 只有 exhausted 才表示本输入在 np-dfs-v1 范围内不可行，详见 lib/kitsuna/np_proof.dart。
/// fastTrial 只尝试少量一面战打法，跳过删技能，未命中不能排除队伍。
/// hintOnly 只重放原操作，失败时不会另找打法。
/// hintPlan 可传上次输出的宝具 plan。quick 跳过删技能，两者仍要求整场从头重放成功。
/// replayVerified 仅标记宝具重放通过，hintHit 表示本次采用了提示打法。
///   结果 { "id", "ok": true, ...验证结果 } 或 { "id", "ok": false, "error" }
/// probe：把队伍里每骑的技能全开、NP 设满，各放一次宝具，返回造成的伤害合计（只用来给候选排序，不判断能不能过）。
Future<void> serve(List<String> args) async {
  final sw = Stopwatch()..start();
  ApiCacheManager.cacheDir = args.length > 1 ? args[1] : null;
  db.gameData = GameDataLoader.instance.loadFromDir(args[0]);
  stdout.writeln(jsonEncode({'ready': true, 'replayProtocol': 1, 'fastTrial': true, 'proveNp': 1, 'proveHands': 1, 'boundNp': 1, 'manualEvent':1,'eventBondChoices':1, 'extraBuffs':1, 'suggestWaves':1,'rearTeam':1,'battleForms':1,'probability':1,'pointBuffs':1,'repeatSkills':1,'enemyVariants':1,'fieldAi':1,'fieldReleases':1,'traceHands':1,'simpleRules':1,'auditPolicy':1, 'loadMs': sw.elapsedMilliseconds}));
  final quests = <String, QuestPhase>{};
  await for (final line in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    if (line.trim().isEmpty) continue;
    Map<String, dynamic> out;
    Object? id;
    try {
      final req = jsonDecode(line) as Map<String, dynamic>;
      id = req['id'];
      detailState = req['detail'] == true;
      final q = req['quest'] as Map;
      final key = jsonEncode([q['id'],q['phase']??1,q['enemyHash']]);
      final quest = quests[key] ??= await loadQuestPhase(q['id'], q['phase'] ?? 1,enemyHash:q['enemyHash']);
      if(req['mode']=='rearCatalog'){stdout.writeln(jsonEncode({'id':id,'ok':true,...await rearCatalog(quest,fieldReleases:req['options']?['fieldReleases'])}));continue;}
      final battle = await startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']);
      if (const {'suggestWaves','proveNp','boundNp','proveHands','certifyHands','replayHands','traceHands','auditPolicy'}.contains(req['mode'])) {
        out = {'id': id, 'ok': true, ...await _proof(req, quest, battle)};
      } else if (req['mode'] == 'probe') {
        out = {'id': id, 'ok': true, ...await probeDamage(battle, facesOnly: req['facesOnly'] == true)};
      } else if (req['mode'] == 'probePair') {
        out = {'id': id, 'ok': true, ...await probePair(battle, npOnly: req['npOnly'] == true)};
      } else if (req['mode'] == 'planCheck') {
        // 照方案打一遍（简化验证，见 lib/kitsuna/plan_check.dart）
        out = {'id': id, 'ok': true, ...await planCheck(battle, {...req['plan'] as Map,'_actualInput':jsonEncode({...req}..remove('plan')..remove('id'))})};
      } else if (req['mode'] == 'planSearch') {
        // 在方案范围内找打法：逐个试“提前开”的技能（见 lib/kitsuna/plan_check.dart）
        // _actualInput：找到候选后在这套队伍上完整证明，同一前缀的证明可复用（见 planSearch 的 attempt）
        out = {'id': id, 'ok': true, ...await planSearch(battle, {...req['plan'] as Map,'_actualInput':jsonEncode({...req}..remove('plan')..remove('id'))})};
      } else if (req['mode'] == 'script') {
        // 按给定的操作一回合一回合打（和命令行的 turns 一样），用来独立重放
        final played = <Map<String, dynamic>>[];
        for (final t in req['turns'] as List) played.add(await playTurn(battle, t as Map));
        out = {'id': id, 'ok': true, 'turns': played, 'battleWin': battle.isBattleWin};
      } else {
        final budget = Duration(milliseconds: (((req['budgetSeconds'] ?? 60) as num) * 1000).round());
        final warnings = inputWarnings(battle);
        final r = await TeamVerifier(
          battle,
          freshBattle: () => startBattle(quest, req['team'] as List, req['mysticCode'], options: req['options']),
          budget: budget,
          coverage: req['coverage'] ?? false,
          screen: req['options']?['hands'] == true || req['screen'] == true,
        ).run(hintPlan: req['hintPlan'], hintOnly: req['hintOnly'] ?? false, quick: req['quick'] ?? false, fastTrial: req['fastTrial'] ?? false);
        out = {'id': id, 'ok': true, if (warnings.isNotEmpty) 'warnings': warnings, ..._labelHint(r,req['options']?['hands']==true)};
      }
    } catch (e) {
      out = {'id': id, 'ok': false, 'status': 'unknown', 'error': e.toString()};
    }
    stdout.writeln(jsonEncode(out));
  }
  await stdout.flush();
  exit(0);
}
