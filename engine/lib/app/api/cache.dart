// Kitsuna 修改：无界面版本的网络缓存。
// 原版基于 dio + hive，带界面提示和失败重试队列；这里用 Dart 自带的 HttpClient，
// 按网址把结果存成磁盘文件。接口（cacheManager.getModel 等）和原版一致，atlas.dart 不用改。
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

/// 只用缓存、不联网。
const kExpireCacheOnly = Duration(days: -999);

/// 原版的限速器。无界面引擎串行取数据，不需要限速，保留同名接口。
class RateLimiter {
  Future<T> limited<T>(Future<T> Function() task) => task();
}

class ApiCachedInfo {
  final String url;
  ApiCachedInfo(this.url);
}

class ApiCacheManager {
  ApiCacheManager([this.name]);
  final String? name;

  /// 缓存目录；为空时只放在内存里。
  static String? cacheDir;

  /// 每个请求的超时。
  static Duration timeout = const Duration(seconds: 30);

  final RateLimiter rateLimiter = RateLimiter();
  final Map<String, List<int>> _memory = {};
  final Map<String, Future<List<int>?>> _pending = {};
  HttpClient? _client;

  String _key(String url) => sha1.convert(utf8.encode(url)).toString();

  File? _file(String key) => cacheDir == null ? null : File('$cacheDir${Platform.pathSeparator}$key');

  Future<void> clearCache() async {
    _memory.clear();
    final dir = cacheDir == null ? null : Directory(cacheDir!);
    if (dir != null && await dir.exists()) await dir.delete(recursive: true);
  }

  void removeWhere(bool Function(ApiCachedInfo info) test) {}

  Future<List<int>?> get(String url, {Duration? expireAfter, bool cacheOnly = false}) {
    final key = _key(url);
    if (expireAfter != Duration.zero) {
      final mem = _memory[key];
      if (mem != null) return Future.value(mem);
      final f = _file(key);
      if (f != null && f.existsSync()) {
        final bytes = f.readAsBytesSync();
        _memory[key] = bytes;
        return Future.value(bytes);
      }
    }
    if (cacheOnly || expireAfter == kExpireCacheOnly) return Future.value(null);
    // whenComplete 的回调如果返回 Future，会等这个 Future 完成。不能写成 `() => _pending.remove(key)`：
    // 移除的正是 whenComplete 返回的这个 Future 自己，会自己等自己，永远不结束
    // （2026-12-07 弓冠 Ⅶ：没有缓存时第一份场地 AI 下载完就卡住，第二份永远不请求）。
    return _pending[key] ??= _download(url, key).whenComplete(() {
      _pending.remove(key);
    });
  }

  Future<List<int>?> _download(String url, String key) async {
    _client ??= HttpClient()..userAgent = 'fgo-kitsuna-engine';
    try {
      final req = await _client!.getUrl(Uri.parse(url)).timeout(timeout);
      final res = await req.close().timeout(timeout);
      final builder = BytesBuilder(copy: false);
      await for (final chunk in res.timeout(timeout)) {
        builder.add(chunk);
      }
      final bytes = builder.takeBytes();
      if (res.statusCode != 200) return null;
      _memory[key] = bytes;
      final f = _file(key);
      if (f != null) {
        f.parent.createSync(recursive: true);
        f.writeAsBytesSync(bytes);
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  Future<String?> getText(String url, {Duration? expireAfter, bool cacheOnly = false}) async {
    final bytes = await get(url, expireAfter: expireAfter, cacheOnly: cacheOnly);
    return bytes == null ? null : utf8.decode(bytes);
  }

  Future<dynamic> getJson(String url, {Duration? expireAfter, bool cacheOnly = false}) async {
    final text = await getText(url, expireAfter: expireAfter, cacheOnly: cacheOnly);
    return text == null ? null : jsonDecode(text);
  }

  Future<T?> getModelRaw<T>(
    String url,
    T Function(String data) fromText, {
    Duration? expireAfter,
    bool cacheOnly = false,
  }) async {
    final text = await getText(url, expireAfter: expireAfter, cacheOnly: cacheOnly);
    if (text == null) return null;
    return fromText(text);
  }

  Future<T?> getModel<T>(
    String url,
    T Function(dynamic data) fromJson, {
    Duration? expireAfter,
    bool cacheOnly = false,
    Map<String, dynamic>? queryParameters,
    Object? options,
  }) async {
    if (queryParameters != null && queryParameters.isNotEmpty) {
      url = Uri.parse(url).replace(queryParameters: queryParameters.map((k, v) => MapEntry(k, '$v'))).toString();
    }
    final json = await getJson(url, expireAfter: expireAfter, cacheOnly: cacheOnly);
    if (json == null) return null;
    return fromJson(json);
  }
}

final cacheManager = ApiCacheManager();
