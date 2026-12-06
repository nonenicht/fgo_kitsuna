// JP 战斗阶段只在本地确实缺失时联网。完整但解析失败的旧数据保留并明确报错。
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:chaldea/app/api/atlas.dart';
import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/models/models.dart';

Future<QuestPhase> loadBattlePhase(
  int id,
  int phase, {
  String? enemyHash,
}) async {
  final hash = enemyHash == null || enemyHash.isEmpty ? null : enemyHash;
  if (hash != null && !RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(hash))
    throw FormatException('敌方版本格式错误');
  final defaultUrl = AtlasApi.questPhaseUrl(id, phase, null, Region.jp);
  final url = AtlasApi.questPhaseUrl(id, phase, hash, Region.jp);
  final existing = AtlasApi.questPhaseCache(id, phase, hash);
  if (existing != null &&
      (hash == null || existing.enemyHash == hash) &&
      existing.stages.isNotEmpty &&
      existing.stages.every((s) => s.enemies.isNotEmpty))
    return existing;
  final folder = ApiCacheManager.cacheDir;
  final cached = folder == null
      ? null
      : File('$folder/${sha1.convert(utf8.encode(url))}');
  final shared = Platform.environment['KITSUNA_QUEST_CACHE'] ?? '.cache/quest';
  final missing = <String>[];
  QuestPhase? decode(List<int> bytes, String source) {
    dynamic raw;
    try {
      raw = jsonDecode(utf8.decode(bytes));
    } on FormatException {
      missing.add('$source JSON 残缺');
      return null;
    }
    if (raw is! Map<String, dynamic> ||
        raw['id'] != id ||
        raw['phase'] != phase ||
        (hash != null && raw['enemyHash'] != hash) ||
        raw['stages'] is! List ||
        (raw['stages'] as List).isEmpty ||
        !(raw['stages'] as List).every(
          (s) =>
              s is Map &&
              s['enemies'] is List &&
              (s['enemies'] as List).isNotEmpty,
        )) {
      missing.add('$source 阶段、敌方版本不符或缺少敌方数据');
      return null;
    }
    try {
      return QuestPhase.fromJson(raw);
    } catch (e) {
      throw FormatException('$source 有敌人数据但无法解析，保留原文件。$e');
    }
  }

  for (final file in [
    if (cached != null) cached,
    if (hash != null) File('$shared/${id}_${phase}_$hash.json'),
    if (hash != null && folder != null)
      File('$folder/${sha1.convert(utf8.encode(defaultUrl))}'),
    File('$shared/${id}_$phase.json'),
  ]) {
    if (!file.existsSync()) continue;
    final q = decode(await file.readAsBytes(), file.path);
    if (q != null) return AtlasApi.cachedQuestPhases[url] = q;
  }
  final client = HttpClient()..userAgent = 'fgo-kitsuna-engine';
  try {
    if (Platform.environment['KITSUNA_OFFLINE'] == '1')
      throw StateError('已设置 KITSUNA_OFFLINE=1');
    final timeout = ApiCacheManager.timeout;
    final request = await client.getUrl(Uri.parse(url)).timeout(timeout);
    final response = await request.close().timeout(timeout);
    if (response.statusCode != 200)
      throw HttpException('HTTP ${response.statusCode}');
    final bytes = <int>[];
    await for (final block in response.timeout(timeout)) {
      bytes.addAll(block);
    }
    final q = decode(bytes, url);
    if (q == null) throw FormatException('Atlas 未提供完整阶段');
    if (cached != null) {
      await cached.parent.create(recursive: true);
      final tag = '$pid.${DateTime.now().microsecondsSinceEpoch}';
      final temp = File('${cached.path}.$tag.part');
      await temp.writeAsBytes(bytes, flush: true);
      // 其他 worker 可能已完成同一次下载，绝不覆盖已有完整文件。
      if (cached.existsSync()) {
        final other = decode(await cached.readAsBytes(), cached.path);
        if (other != null) {
          await temp.delete();
          return AtlasApi.cachedQuestPhases[url] = other;
        }
        await cached.rename('${cached.path}.$tag.incomplete');
      }
      await temp.rename(cached.path);
    }
    return AtlasApi.cachedQuestPhases[url] = q;
  } catch (e) {
    throw StateError('JP $id/$phase 无法加载，保留为待验证。$url $e ${missing.join('，')}');
  } finally {
    client.close(force: true);
  }
}
