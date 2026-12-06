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

Future<Map<String, dynamic>> rearCatalog(
  QuestPhase quest, {
  Map? fieldReleases,
}) async {
  if (fieldReleases != null)
    await validateFieldProgress(quest, {
      for (final e in fieldReleases.entries)
        int.parse('${e.key}'): e.value as bool,
    });
  final sv = db.gameData.servantsById, ce = db.gameData.craftEssencesById;
  final examples = <Map<String, dynamic>>[];
  bool scan(String kind, int id, String name, List<NiceSkill> skills) {
    bool found = false;
    for (final sk in skills) {
      for (final f in sk.functions) {
        if (!{'ptFull', 'ptOtherFull'}.contains(f.funcTargetType.name))
          continue;
        found = true;
        examples.add({
          'kind': kind,
          'id': id,
          'name': name,
          'skillId': sk.id,
          'skill': sk.name,
          'target': f.funcTargetType.name,
          'function': f.funcType.name,
        });
      }
    }
    return found;
  }

  final directServants = [
    for (final s in sv.values)
      if (scan('servant', s.id, s.name, s.classPassive)) s.id,
  ];
  final directCes = [
    for (final c in ce.values)
      if (scan('ce', c.id, c.name, c.skills)) c.id,
  ];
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
    'allRear': true,
    'questReadsRear': true,
    'servants': sv.keys.toList(),
    'ces': ce.keys.toList(),
    'frontReaders': sv.keys.toList(),
    'frontCeReaders': ce.keys.toList(),
    'directServants': directServants,
    'directCes': directCes,
    'examples': examples,
    'reasons': [
      '可能读取后排的集合按保守上界返回。直接全队目标仅是扫描线索，仍受场上、装备及活动条件限制。',
      '尚无法排除嵌套技能、条件计数、技能盘和关卡脚本的后排依赖，请提供实际六槽并区分后排缓存。',
    ],
    'questMechanics': {
      'waves': quest.stages.length,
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
