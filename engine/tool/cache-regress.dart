// 网络缓存回归（不连外网）：本机起一个临时 HTTP 服务，检查 ApiCacheManager
//   1. 没有缓存时第一次取能返回（2026-12-07 弓冠 Ⅶ：whenComplete 回调返回自己，自己等自己，永远不结束）
//   2. 紧接着取第二个网址也能返回
//   3. 同时取同一个网址只下载一次，两边都拿到结果；之后从内存读
//   4. 服务器不回应时按超时返回 null，不会卡住
// 用法（在 engine 目录）：dart run tool/cache-regress.dart
import 'dart:async';
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';

Future<void> main() async {
  final hits = <String, int>{};
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((req) async {
    hits[req.uri.path] = (hits[req.uri.path] ?? 0) + 1;
    if (req.uri.path == '/hang') return; // 永远不回应，测超时
    await Future.delayed(const Duration(milliseconds: 50));
    req.response.headers.contentType = ContentType.json;
    req.response.write('{"path":"${req.uri.path}"}');
    await req.response.close();
  });
  final base = 'http://127.0.0.1:${server.port}';
  final dir = await Directory.systemTemp.createTemp('kitsuna-cache-');
  ApiCacheManager.cacheDir = dir.path;
  ApiCacheManager.timeout = const Duration(seconds: 2);
  final m = ApiCacheManager('regress');
  var failed = 0;
  Future<void> check(String label, Future<Object?> Function() run, bool Function(Object? r) ok) async {
    final sw = Stopwatch()..start();
    // 先转成 Future<Object?>，超时时才能返回“卡住”这个字符串
    final r = await run().then<Object?>((v) => v).timeout(const Duration(seconds: 15), onTimeout: () => '卡住');
    final good = r != '卡住' && ok(r);
    if (!good) failed++;
    print('${good ? '通过' : '失败'} $label（${sw.elapsedMilliseconds}ms）${good ? '' : '：$r'}');
  }

  await check('没有缓存时第一次取', () => m.getJson('$base/ai/field/1'), (r) => r is Map && r['path'] == '/ai/field/1');
  await check('紧接着取第二个网址', () => m.getJson('$base/ai/field/2'), (r) => r is Map && r['path'] == '/ai/field/2');
  await check('同时取同一个网址', () => Future.wait([m.getJson('$base/same'), m.getJson('$base/same')]),
      (r) => r is List && r.every((x) => x is Map && x['path'] == '/same') && hits['/same'] == 1);
  await check('再取同一个网址从缓存读', () => m.getJson('$base/same'), (r) => r is Map && hits['/same'] == 1);
  await check('服务器不回应时按超时返回 null', () => m.get('$base/hang'), (r) => r == null);

  await server.close(force: true);
  await dir.delete(recursive: true);
  if (failed > 0) {
    print('网络缓存回归失败 $failed 项');
    exit(1);
  }
  print('网络缓存回归通过');
  exit(0);
}
