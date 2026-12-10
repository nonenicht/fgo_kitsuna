// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.
part of 'verifier.dart';

/// np-dfs-v1 只证明固定输入下的以下有限问题。
/// 每回合清一面，按 Laplace 默认决策、指定伤害乱数和 1000 概率门槛。
/// 每面每个从者或御主技能槽最多使用一次。每步重新取合法槽，允许任意顺序、子集、
/// 普通单体己方目标及切换敌方目标。排除换人和验证器标出的主动退场效果。
/// 每面最后选择 1–3 张不同且可用的宝具，枚举顺序和起始敌方目标。
/// 不含普攻、补牌、特殊手动选择、替换编成或其他随机结果。仅认可整场独立重放。
///
/// 游标是下一节点在有序树中的路径。恢复时只重建此路径，不重复遍历已完成子树。
/// 检验和防止误用或损坏，不能认证外部提供的游标。只用同一引擎、数据和请求的可信输出。
/// 时间和节点限额在节点之间检查，单次操作、路径重建及最终重放可能使本片稍超时。
Future<Map<String, dynamic>> proveNp(
  TeamVerifier initial,
  Map<String, dynamic> request,
) async {
  const model = 'np-dfs-v1';
  final clock = Stopwatch()..start();
  int nodes = 0, total = 0;
  Map<String, dynamic> result(
    String status, [
    Map<String, dynamic> extra = const {},
  ]) => {
    'proofModel': model,
    'status': status,
    'nodes': nodes,
    'totalNodes': total,
    'waves': initial._waves,
    'ms': clock.elapsedMilliseconds,
    'hintHit': false,
    'replayVerified': false,
    ...extra,
  };
  try {
    final maxNodes = request['maxNodes'] as int?;
    if (maxNodes != null && maxNodes < 1)
      throw ArgumentError('maxNodes 必须为正整数');
    final b = initial.battle;
    if ((b.options.random < 900 || b.options.random > 1100) ||
        b.options.threshold < 1 ||
        b.options.threshold > 1000 ||
        initial._waves == 0 ||
        b.waveCount != 1 ||
        b.totalTurnCount != 1 ||
        b.nonnullPlayers.isEmpty ||
        b.nonnullBackupPlayers.isNotEmpty ||
        b.options.manualAllySkillTarget) {
      throw UnsupportedError('需要无后备参战者、指定乱数和固定概率门槛的第一回合开局');
    }
    final input = _proofHash([
      model,
      request['quest'],
      (b.niceQuest as QuestPhase).enemyHash,
      b.fieldDigest,
      request['team'],
      request['mysticCode'],
      request['options'],
    ]);
    List<int>? path = [];
    final cursor = request['cursor'];
    if (cursor != null) {
      path = List<int>.from(cursor['path'] as List);
      total = cursor['totalNodes'] as int;
      if (total < 0 ||
          path.any((i) => i < 0) ||
          cursor['check'] != _proofHash([input, path, total])) {
        throw const FormatException('游标损坏或与请求不匹配');
      }
    }
    // 首个子节点可以直接沿用刚执行完的前缀。回到兄弟分支时独立开局，
    // 不依赖可能漏字段的状态指纹、撤销栈、估伤或“多开技能更好”的假设。
    _ProofNode? parent;
    List<int>? sibling;
    while (path != null) {
      if ((nodes > 0 || initial.budget == Duration.zero) && !(request['exactRecovery'] == true && request['uninterrupted'] == true) &&
          (clock.elapsed >= initial.budget || (maxNodes != null && nodes >= maxNodes))) {
        return result('pending', {
          'cursor': {
            'path': path,
            'totalNodes': total,
            'check': _proofHash([input, path, total]),
          },
        });
      }
      final node =
          parent ??
          _ProofNode(
            nodes == 0
                ? initial
                : TeamVerifier(
                    await initial.freshBattle(),
                    freshBattle: initial.freshBattle,
                  ),
          );
      final start = parent == null ? 0 : path.length - 1;
      if (parent == null) sibling = null;
      parent = null;
      node.check();
      for (int depth = start; depth < path.length; depth++) {
        final choices = node.choices();
        final index = path[depth];
        if (index >= choices.length) throw StateError('恢复路径的动作已不可用');
        if (index + 1 < choices.length)
          sibling = [...path.take(depth), index + 1];
        await node.apply(choices[index]);
        node.check();
      }
      nodes++;
      total++;
      if (node.won) {
        final replay = _NpOnly(initial);
        final plan = await replay.verifyFresh(node.plan);
        if (plan == null)
          throw StateError('独立重放失败 ${replay.lastReplayFailure}');
        return result('pass', {
          'kind': 'npOnly',
          'handIndependent': true,
          'replayVerified': true,
          'plan': plan,
          'note': '固定编成、指定乱数、每面只用宝具清场，已独立重放',
        });
      }
      if (node.choices().isNotEmpty) {
        parent = node;
        path = [...path, 0];
      } else {
        path = sibling;
      }
    }
    return result('exhausted', {'note': '仅在固定编成和 np-dfs-v1 操作范围内穷尽，未找到通关打法'});
  } catch (e) {
    return result('unknown', {'error': e.toString()});
  }
}

String _proofHash(Object? value) {
  Object? ordered(Object? x) {
    // JSON round trips through JavaScript turn 100.0 into 100.
    if (x is double && x.abs() <= 9007199254740991 && x == x.truncateToDouble())
      return x.toInt();
    if (x is List) return x.map(ordered).toList();
    if (x is Map)
      return {
        for (final k in (x.keys.cast<String>().toList()..sort()))
          k: ordered(x[k]),
      };
    return x;
  }

  return sha256.convert(utf8.encode(jsonEncode(ordered(value)))).toString();
}

class _ProofNode {
  final TeamVerifier v;
  BattleData get b => v.battle;
  final plan = <_WavePlan>[];
  final moves = <_Move>[];
  bool ended = false, won = false;
  _ProofNode(this.v);

  void check() {
    if (b.unsupportedBattleFunction != null) {
      throw UnsupportedError('未结算战斗函数 ${b.unsupportedBattleFunction}');
    }
    final error = b.recorder.records
        .whereType<BattleErrorMessageRecord>()
        .firstOrNull;
    if (error != null) throw StateError(error.message);
    final log = b.battleLogger.logs
        .where((e) => e.type == BattleLogType.error)
        .firstOrNull;
    if (log != null) throw StateError(log.log);
  }

  List<({_Move? move, _WavePlan? attack})> choices() {
    if (ended) return [];
    if (b.isBattleFinished ||
        b.waveCount != plan.length + 1 ||
        b.totalTurnCount != b.waveCount) {
      throw StateError('无法继续逐面验证');
    }
    final enemies = v.aliveEnemies();
    if (enemies.isEmpty) throw StateError('本面没有合法敌方目标');
    final choices = <({_Move? move, _WavePlan? attack})>[];
    final ready = v.readyNps();
    for (int mask = (1 << ready.length) - 1; mask > 0; mask--) {
      final subset = [
        for (int i = 0; i < ready.length; i++)
          if ((mask & (1 << i)) != 0) ready[i],
      ];
      if (subset.length > 3) continue;
      for (final order in TeamVerifier.permutations(subset)) {
        for (final enemy in enemies) {
          choices.add((
            move: null,
            attack: _WavePlan(b.waveCount, List.of(moves), order, enemy),
          ));
        }
      }
    }
    for (final slot in v.availableSlots(allTargets: true)) {
      if (moves.any(
        (m) => m.slot.svt == slot.svt && m.slot.skill == slot.skill,
      ))
        continue;
      for (final target in slot.targets) {
        for (final enemy in enemies) {
          final select = enemies.length > 1 || enemy != b.enemyTargetIndex;
          choices.add((
            move: _Move(slot, target, select ? enemy : null),
            attack: null,
          ));
        }
      }
    }
    return choices;
  }

  Future<void> apply(({_Move? move, _WavePlan? attack}) choice) async {
    final depth = b.snapshots.length;
    final move = choice.move;
    if (move != null) {
      await v.apply(move);
      if (b.snapshots.length <= depth) throw StateError('技能取消或未执行');
      moves.add(move);
      return;
    }
    final w = choice.attack!;
    b.enemyTargetIndex = w.enemyTarget!;
    final actions = [
      for (final i in w.nps)
        CombatAction(
          b.onFieldAllyServants[i]!,
          b.onFieldAllyServants[i]!.getNPCard()!,
        ),
    ];
    if (!actions.every((a) => a.isValid(b))) throw StateError('宝具选择与可用状态不一致');
    await b.playerTurn(actions);
    if (b.snapshots.length <= depth) throw StateError('宝具回合取消或未执行');
    plan.add(w);
    moves.clear();
    if (!b.clearedBeforeEnemyTurn || b.allyDeparted) {
      ended = true;
      return;
    }
    won = b.isBattleWin && plan.length == v._waves;
    ended =
        b.isBattleFinished ||
        b.waveCount != w.wave + 1 ||
        plan.length >= v._waves;
  }
}
