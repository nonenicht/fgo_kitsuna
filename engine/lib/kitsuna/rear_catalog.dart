import 'dart:convert';
import 'dart:io';

import 'package:chaldea/app/api/atlas.dart';

import 'package:crypto/crypto.dart';
import 'package:chaldea/models/models.dart';

// 直接目标只作为排查线索。嵌套技能、事件被动、队伍条件、敌方脚本等
// 尚没有封闭的依赖证明，不能从没有命中推断可以合并后排。
Future<Map<String, dynamic>> _readFields(QuestPhase quest) async {
  final scripts = <NiceAiCollection>[];
  final ids = <int>{};
  final releases = <Map<String, dynamic>>[];
  final offline = Platform.environment['KITSUNA_OFFLINE'] == '1';
  Future<dynamic> get(String path) => AtlasApi.cacheManager.getJson(
    '${AtlasApi.atlasApiHost}/nice/JP/$path',
    cacheOnly: offline,
  );
  for (final id in {
    for (final stage in quest.stages)
      for (final a in stage.fieldAis) a.id,
  }) {
    final raw = await get('ai/field/$id');
    if (raw == null) throw StateError('缺少 JP 场地 AI $id');
    final a = NiceAiCollection.fromJson(raw);
    scripts.add(a);
    for (final x in [...a.mainAis, ...a.relatedAis]) {
      if (x.cond == NiceAiCond.commonReleaseId && x.vals.length == 1)
        ids.add(x.vals.single);
      for (final f in x.aiAct.skill?.functions ?? <NiceFunction>[]) {
        for (final v in [...f.allDataVals, ...?f.followerVals]) {
          final id = v.CommonReleaseId ?? 0;
          if (id > 0) ids.add(id);
        }
      }
    }
  }
  for (final id in ids) {
    final conditions = await get('common-release/$id');
    if (conditions is! List || conditions.isEmpty)
      throw StateError('缺少 JP 场地条件 $id');
    releases.add({'id': id, 'conditions': conditions});
  }
  return {
    'fieldDigest': sha256
        .convert(utf8.encode(jsonEncode([scripts, releases])))
        .toString(),
    'fieldReleases': releases,
  };
}

// 跟开战、换面的 BattleData 一致，开场按 deckIndex 放置，空位保留。
// enemyEntryOrder 是后续增援顺序。脚本、增援和 HP 变化仍由实际战斗核验。
List<Map<String, dynamic>> initialEnemies(Stage stage) {
  final foes = stage.enemies.where((e) => e.deck == DeckType.enemy && !e.infoScript.isAddition &&
      e.deckId > 0 && e.deckId <= stage.enemyFieldPosCountReal).toList()
    ..sort((a, b) => a.deckId.compareTo(b.deckId));
  return [
    for (final e in foes)
      {
        'field': e.deckId - 1,
        'name': e.name.isEmpty || e.name == 'NONE' ? e.svt.name : e.name,
        'hp': e.hp, 'id': e.svt.id, 'classId': e.svt.classId, 'face': e.svt.icon,
      },
  ];
}

Future<Map<String, dynamic>> rearCatalog(
  QuestPhase quest, {
  Map? fieldReleases,
}) async {
  if (fieldReleases != null)
    await validateFieldProgress(quest, {
      for (final e in fieldReleases.entries)
        int.parse('${e.key}'): e.value as bool,
    });
  return {
    ...await fieldCatalog(quest),
    'enemyHash': quest.enemyHash,
    'enemyHashes': {
      if (quest.enemyHash != null) quest.enemyHash!,
      ...quest.enemyHashes,
    }.toList(),
    'questDigest': sha256
        .convert(utf8.encode(jsonEncode(quest.toJson())))
        .toString(),
    'frontOnly':true,
    'allRear':false,
    'questReadsRear':false,
    for(final k in ['servants','ces','frontReaders','frontCeReaders','directServants','directCes','examples']) k:[],
    'reasons':['固定前三格参加战斗。后排从者和所有后排礼装仅参与编队与羁绊计算。'],
    'questMechanics': {
      'waves': quest.stages.length,
      'initialEnemies': [for (final stage in quest.stages) initialEnemies(stage)],
      'simpleAi': quest.isLaplaceNeedAi,
      'fieldAi': quest.stages.any((s) => s.fieldAis.isNotEmpty),
      'fieldAiIds': [
        for (final s in quest.stages) [for (final ai in s.fieldAis) ai.id],
      ],
      'eventPointBuffs': quest.war?.eventReal?.pointBuffs.isNotEmpty ?? false,
    },
  };
}

// 检查是否存在一组一致的任务进度和商店购买记录。
// 单任务只需枚举出现过的阶段门槛、尚未开始和已通关三类值。
// 同一 condGroup 内所有条件同时成立，不同组有一组成立即可。
void _consistent(List<Map<String, dynamic>> releases, Map<int, bool> supplied) {
  const cleared = 0x7fffffff;
  final values = <String, Set<int>>{};
  final constraints = <int, Map<int, List<Map>>>{};
  String variable(Map c) =>
      "${c['condType'] == 'purchaseShop' ? 's' : 'q'}${c['condId']}";
  for (final row in releases) {
    final int id = row['id'];
    if (!supplied.containsKey(id)) continue;
    final groups = constraints[id] = {};
    for (final Map c in row['conditions']) {
      final type = c['condType'];
      if (!{
        'questClear',
        'questNotClear',
        'questClearPhase',
        'purchaseShop',
      }.contains(type))
        throw UnsupportedError('未支持场地条件 $type');
      (groups[c['condGroup'] ?? 0] ??= []).add(c);
      final domain = values[variable(c)] ??= {-1, cleared};
      if (type == 'purchaseShop') domain.add(c['condNum']);
      if (type == 'questClearPhase') {
        final phases = db.gameData.quests[c['condId']]?.phases;
        if (phases == null ||
            phases.isEmpty ||
            phases.any((p) => p > (c['condNum'] as int)))
          domain.add(c['condNum']);
      }
    }
  }
  final state = <String, int>{};
  bool? atom(Map c) {
    final n = state[variable(c)];
    if (n == null) return null;
    return switch (c['condType']) {
      'questClear' => n == cleared,
      'questNotClear' => n != cleared,
      _ => n >= (c['condNum'] as int),
    };
  }

  bool possible() {
    for (final e in constraints.entries) {
      bool definite = false, maybe = false;
      for (final group in e.value.values) {
        final seen = group.map(atom).toSet();
        if (!seen.contains(false)) {
          maybe = true;
          if (!seen.contains(null)) definite = true;
        }
      }
      if (supplied[e.key]! ? !maybe : definite) return false;
    }
    return true;
  }

  final keys = values.keys.toList();
  bool solve(int i) {
    if (!possible()) return false;
    if (i == keys.length) return true;
    final key = keys[i];
    for (final n in values[key]!) {
      state[key] = n;
      if (solve(i + 1)) return true;
    }
    state.remove(key);
    return false;
  }

  if (!solve(0)) throw FormatException('场地条件相互矛盾，请核对同一任务的已完成、未完成和阶段进度');
}

final _fields = Expando<Map<String, dynamic>>();
final _accepted = Expando<Set<String>>();
Future<Map<String, dynamic>> fieldCatalog(QuestPhase q) async =>
    _fields[q] ??= await _readFields(q);
Future<String> validateFieldProgress(
  QuestPhase q,
  Map<int, bool> supplied,
) async {
  final data = await fieldCatalog(q);
  final key = supplied.toString();
  final accepted = _accepted[q] ??= {};
  if (!accepted.contains(key)) {
    _consistent(data['fieldReleases'], supplied);
    accepted.add(key);
  }
  return data['fieldDigest'];
}
