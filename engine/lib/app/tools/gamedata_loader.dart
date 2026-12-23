// Kitsuna 修改：无界面版本的游戏数据载入。
// 原版负责下载、校验哈希、显示进度；这里只从磁盘上的 Chaldea 数据目录（chaldea-data 的 dist/）读取，
// 合并规则和原版相同（见原版 app/tools/gamedata_loader.dart 的 _downloadCheck 和 reload）。
import 'dart:convert';
import 'dart:io';

import 'package:chaldea/models/gamedata/gamedata.dart';

class GameDataLoader {
  GameDataLoader._();

  static GameDataLoader instance = GameDataLoader._();

  final _GameLoadingTempData _tmp = _GameLoadingTempData();
  _GameLoadingTempData get tmp => _tmp;

  /// 列表文件按哪个字段转成以 id 为键的字典（和原版相同）
  static const Map<String, String> _listToMapKeys = {
    'items': 'id',
    'bgms': 'id',
    'entities': 'id',
    'baseFunctions': 'funcId',
    'baseSkills': 'id',
    'baseTds': 'id',
    'events': 'id',
    'campaigns': 'id',
    'classBoards': 'id',
    'grandGraphs': 'id',
    'openingMovies': 'id',
    'enemyMasters': 'id',
    'exchangeTickets': 'id',
    'fixedDrops': 'id',
    'mysticCodes': 'id',
    'wars': 'id',
    'extraMasterMission': 'id',
    'masterMissions': 'id',
    'mstGacha': 'id',
    'gachas': 'id',
    'wiki.commandCodes': 'collectionNo',
    'wiki.craftEssences': 'collectionNo',
    'wiki.events': 'id',
    'wiki.servants': 'collectionNo',
    'wiki.summons': 'id',
    'wiki.wars': 'id',
  };

  /// 从 Chaldea 数据目录（含 version.json）载入全部游戏数据。
  GameData loadFromDir(String dir) {
    String path(String name) => '$dir${Platform.pathSeparator}$name';
    final versionJson = jsonDecode(File(path('version.json')).readAsStringSync()) as Map<String, dynamic>;
    final decoder = utf8.decoder.fuse(json.decoder);
    final files = (versionJson['files'] as Map).values.cast<Map>();
    final Map<String, dynamic> gameJson = {};
    for (final fv in files) {
      final String key0 = fv['key'];
      final String filename = fv['filename'];
      dynamic fileJson = decoder.convert(File(path(filename)).readAsBytesSync());
      dynamic Function(dynamic)? l2mFn;
      if (key0 == 'questPhases') {
        l2mFn = (e) => (e['id'] * 100 + e['phase']).toString();
      } else if (_listToMapKeys[key0] != null) {
        final k = _listToMapKeys[key0]!;
        l2mFn = (e) => e[k].toString();
      }
      if (l2mFn != null) {
        fileJson = Map.fromIterable(fileJson as List, key: l2mFn);
      }
      Map<dynamic, dynamic> target = gameJson;
      String key = key0;
      if (key.contains('.')) {
        final nodes = key.split('.');
        for (final node in nodes.sublist(0, nodes.length - 1)) {
          target = target.putIfAbsent(node, () => <String, dynamic>{}) as Map;
        }
        key = nodes.last;
      }
      final old = target[key];
      if (old == null) {
        target[key] = fileJson;
      } else if (old is Map) {
        old.addAll(fileJson as Map);
      } else if (old is List) {
        old.addAll(fileJson as List);
      } else {
        throw 'Unsupported type: ${old.runtimeType}';
      }
    }
    gameJson['gachas'] ??= gameJson['mstGacha'] ?? {};
    _patchMappings(gameJson);
    gameJson['version'] = versionJson;
    final Map? deprecatedEnums = gameJson['constData']?['deprecatedEnums'];
    if (deprecatedEnums != null && deprecatedEnums.isNotEmpty) {
      ConstGameData.deprecatedEnums = {
        for (final e in deprecatedEnums.entries)
          e.key as String: {for (final e2 in (e.value as Map).entries) e2.key as String: (e2.value as num).toInt()},
      };
    }

    _tmp._enabled = true;
    _tmp.gameJson = gameJson;
    try {
      final gamedata = GameData.fromJson(gameJson);
      // 和原版 _fixGameData 一致
      for (final eventId in const [71543, 71558]) {
        gamedata.events.remove(eventId);
        gamedata.campaigns.remove(eventId);
      }
      return gamedata;
    } finally {
      _tmp.reset();
    }
  }

  void _patchMappings(Map<String, dynamic> gamedata) {
    final Map? data = gamedata['mappingData'] ??= {}, patches = gamedata['mappingPatch'];
    if (data == null || patches == null) return;
    void applyPatch(Map old, Map patch) {
      for (final key in patch.keys) {
        final vOld = old[key], vNew = patch[key];
        if (vOld == null && vNew != null) {
          old[key] = vNew;
        } else if (vOld is Map && vNew is Map) {
          applyPatch(vOld, vNew);
        } else {
          old[key] = vNew;
        }
      }
    }

    applyPatch(data, patches);
  }
}

// 和原版相同：载入期间共享同一个对象（同一个技能、状态、函数只建一次）
class _GameLoadingTempData {
  bool _enabled = false;
  Map<String, dynamic>? gameJson;
  final Map<Type, Map> _instances = {};

  bool get enabled => _enabled;

  void reset() {
    _enabled = false;
    gameJson = null;
    _instances.clear();
  }

  V _get<K, V>(K key, V Function() ifAbsent) {
    if (_enabled) {
      return _instances.putIfAbsent(V, () => <K, V>{}).putIfAbsent(key, ifAbsent);
    } else {
      return ifAbsent();
    }
  }

  Item getItem(int id, Item Function() ifAbsent) => _get<int, Item>(id, ifAbsent);
  BgmEntity getBgm(int id, BgmEntity Function() ifAbsent) => _get<int, BgmEntity>(id, ifAbsent);
  BasicServant getBasicSvt(int id, BasicServant Function() ifAbsent) => _get<int, BasicServant>(id, ifAbsent);
  Buff getBuff(int id, Buff Function() ifAbsent) => _get<int, Buff>(id, ifAbsent);
  BaseFunction getFunc(int id, BaseFunction Function() ifAbsent) => _get<int, BaseFunction>(id, ifAbsent);
  BaseSkill getBaseSkill(int id, BaseSkill Function() ifAbsent) => _get<int, BaseSkill>(id, ifAbsent);
  BaseTd getBaseTd(int id, BaseTd Function() ifAbsent) => _get<int, BaseTd>(id, ifAbsent);
  SkillSvt getSkillSvt(String key, SkillSvt Function() ifAbsent) => _get<String, SkillSvt>(key, ifAbsent);
  TdSvt getTdSvt(String key, TdSvt Function() ifAbsent) => _get<String, TdSvt>(key, ifAbsent);
  EventMissionConditionDetail getMissionCondDetail(int id, EventMissionConditionDetail Function() ifAbsent) =>
      _get<int, EventMissionConditionDetail>(id, ifAbsent);
  List<Gift> getGifts(int id, List<Gift> Function() ifAbsent) => _get<int, List<Gift>>(id, ifAbsent);
}
