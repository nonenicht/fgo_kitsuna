// 真实日服技能图。逐步核对归零、队友充能、选中宝具和每次扣费，不把战斗胜负当作唯一证据。
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/kitsuna/api.dart';
import 'package:chaldea/kitsuna/verifier.dart';
import 'package:chaldea/models/models.dart';

// 在 engine/ 下运行。可传入引擎数据目录，也可通过 KITSUNA_DATA 指定。
Future<void> main(List<String> args) async {
  detailState = true;
  ApiCacheManager.cacheDir =
      Platform.environment['KITSUNA_CACHE'] ?? '../.cache/engine-cache';
  db.gameData = GameDataLoader.instance.loadFromDir(
    args.firstOrNull ??
        Platform.environment['KITSUNA_DATA'] ??
        '../.cache/engine-data',
  );
  final quest = await loadQuestPhase(94165510, 1);
  Map<String, dynamic> unit(int id) => {
    'svtId': id,
    'lv': 90,
    'limitCount': 4,
    'tdLv': 1,
    'skillLvs': [10, 10, 10],
    'appendLvs': [0, 10, 0, 0, 10],
    'atkFou': 1000,
    'hpFou': 1000,
  };
  int passed = 0, failed = 0;
  void check(String name, Object? actual, Object? expected) {
    if ('$actual' == '$expected') {
      passed++;
      return;
    }
    failed++;
    stderr.writeln('$name 预期 $expected，得到 $actual');
  }

  Future<BattleData> init(int gauge) async {
    final b = await startBattle(
      quest,
      [unit(506200), unit(2800100), unit(504500)],
      null,
      options: {'random': 900, 'probability': 80, 'fullBoards': false},
    );
    b.onFieldAllyServants.first!.np = gauge * 100;
    return b;
  }

  List<int> meters(BattleData b) => [for (final a in b.nonnullPlayers) a.np];
  List<int> buffs(BattleData b, String type) => [
    for (final v in b.onFieldAllyServants.first!.battleBuff.validBuffs)
      if (v.buff.type.name == type) v.param,
  ];
  Future<void> skill(BattleData b, int slot, [int target = 0]) async {
    b.playerTargetIndex = target;
    await b.activateSvtSkill(0, slot - 1);
  }

  for (final n in [0, 9, 10, 19, 20, 21, 30, 50, 99, 100]) {
    final b = await init(n);
    final actor = b.onFieldAllyServants.first!;
    await skill(b, 3);
    check('$n 三技能分支', meters(b), n <= 20 ? [0, 2000, 2000] : [0, 5000, 5000]);
    check('$n 实扣宝威', buffs(b, 'upNpdamage'), n < 20 ? [] : [200]);
    check('$n 零槽许可', actor.canSelectNP(b), n <= 20);
    check('$n 禁充', buffs(b, 'limitMaxNp'), n <= 20 ? [0] : []);
    await skill(b, 1, 1);
    check('$n 红色', actor.getCurrentNP()?.svt.card, 2);
    check('$n 自充', actor.np, n <= 20 ? 0 : 5000);
    await skill(b, 2);
    check('$n 二技能', actor.np, n <= 20 ? 0 : 8000);
    check('$n 再次选宝具', actor.canSelectNP(b), n <= 20);
    check('$n 攻击力', buffs(b, 'upAtk'), [200, 300]);
    final a = await init(n);
    await playTurn(a, {
      'attack': {
        'cards': [
          {'svt': 1, 'card': 0},
        ],
      },
    });
    check(
      '$n 回合末扣费',
      a.nonnullPlayers.first.np,
      100 *
          (n >= 100
              ? n
              : n < 10
              ? 0
              : n - 10),
    );
    check('$n 回合末宝威', buffs(a, 'upNpdamage'), n >= 10 && n < 100 ? [100] : []);
  }
  for (final n in [0, 9, 10, 20, 25, 100]) {
    final b = await init(n);
    await playTurn(b, {
      'attack': {
        'cards': [
          {'svt': 0, 'card': 3},
        ],
      },
    });
    check(
      '$n 无回收红卡和回合末',
      b.nonnullPlayers.first.np,
      100 *
          (n >= 100
              ? n
              : n < 20
              ? 0
              : n - 20),
    );
    check(
      '$n 两次判断',
      buffs(b, 'upNpdamage'),
      n >= 100 ? [] : List.filled((n ~/ 10).clamp(0, 2), 100),
    );
  }
  for (final target in [0, 1, 2]) {
    final b = await init(20);
    await skill(b, 1, target);
    check(
      '选目标 $target',
      b.nonnullPlayers.first.getCurrentNP()?.svt.card,
      target == 1 ? 2 : 1,
    );
    check('攻击型 $target', buffs(b, 'upAtk'), target == 2 ? [] : [200]);
    check('辅助型 $target', buffs(b, 'upChagetd'), target == 2 ? [2] : []);
  }
  final a = await init(20);
  await skill(a, 3);
  await skill(a, 2, 1);
  check('不阻挡队友', meters(a), [0, 5000, 2000]);
  final hits = await playTurn(a, {
    'attack': {
      'cards': [
        {'svt': 0, 'np': true},
      ],
    },
  });
  check('零槽能结算', (hits['attacks'] as List).isNotEmpty, true);
  check('宝具解除禁充', buffs(a, 'limitMaxNp'), []);
  check('蓝宝具回收', a.nonnullPlayers.first.np > 0, true);
  // 触发条件按百分比整数判别，检查小数边界。
  for (final n in [1999, 2000, 2001, 2099, 2100]) {
    final b = await init(0);
    final actor = b.nonnullPlayers.first;
    actor.np = n;
    await skill(b, 3);
    check(
      '$n 小数判定',
      meters(b),
      n < 2100 ? [(n - 2000).clamp(0, 99), 2000, 2000] : [0, 5000, 5000],
    );
    check('$n 许可', actor.canSelectNP(b), n < 2100);
    check('$n 扣满', buffs(b, 'upNpdamage'), n < 2000 ? [] : [200]);
  }
  {
    final b = await init(20);
    final actor = b.nonnullPlayers.first;
    final hp = actor.hp;
    await skill(b, 3);
    await skill(b, 2);
    await b.activateSvtSkill(1, 0);
    check('其他角色也不能充进零槽', meters(b), [0, 4000, 4000]);
    check('扣血', actor.hp, hp - 3000);
    await playTurn(b, {
      'attack': {
        'cards': [
          {'svt': 1, 'card': 0},
        ],
      },
    });
    check('未出宝具时次回合失去许可', actor.canSelectNP(b), false);
    check('未出宝具时次回合解除禁充', buffs(b, 'limitMaxNp'), []);
    await skill(b, 1);
    check('次回合重新充能', actor.np, 5000);
    check('延迟回血', actor.hp, hp);
  }
  {
    final b = await init(30);
    await skill(b, 3);
    await skill(b, 1, 1);
    await skill(b, 2);
    await b.activateSvtSkill(1, 0);
    check('队充后再充到 100', b.nonnullPlayers.first.np, 10000);
    check('正常宝具可用', b.nonnullPlayers.first.canSelectNP(b), true);
  }
  for (final full in [true, false]) {
    final b = await init(20);
    await skill(b, 3);
    await skill(b, 1, 1);
    final enemies = b.onFieldEnemies.nonNulls.length;
    for (final e in b.onFieldEnemies) {
      if (e != null) e.npLineCount = full ? 1 : 0;
    }
    await playTurn(b, {
      'attack': {
        'cards': [
          {'svt': 0, 'np': true},
        ],
      },
    });
    check(
      '按实际减气数量回收 $full',
      b.nonnullPlayers.first.np,
      full ? (enemies - 1) * 1000 : 0,
    );
  }
  {
    final b = await init(20);
    for (final actor in b.nonnullPlayers.take(2)) {
      await BattleSkillInfoData(
        db.gameData.baseSkills[5138000]!,
        type: SkillInfoType.classBoardSkill,
      ).activate(b, activator: actor);
    }
    check('冠位盘开场充能转宝威', meters(b), [2000, 5000, 2000]);
    check('冠位盘宝威', buffs(b, 'upNpdamage'), [300]);
  }
  {
    final b = await startBattle(
      quest,
      [unit(506200), unit(1100900), unit(200100)],
      null,
      options: {'random': 900, 'probability': 80, 'fullBoards': false},
    );
    b.playerTargetIndex = 1;
    check('同伴先选绿', await activateSelectedSkill(b, 1, 1, tdChoice: 3), true);
    check('同伴转绿', b.nonnullPlayers.elementAt(1).getCurrentNP()?.svt.card, 3);
    check('复制同伴当前颜色', await activateSelectedSkill(b, 0, 0), true);
    check('学到的是绿宝具', b.nonnullPlayers.first.getCurrentNP()?.svt.card, 3);
    check(
      '不能选列表外的颜色',
      await activateSelectedSkill(b, 2, 2, tdChoice: 3),
      false,
    );
  }
  {
    final b = await init(20);
    b.playerTargetIndex = 1;
    check('学红时不能指定绿', await activateSelectedSkill(b, 0, 0, tdChoice: 3), false);
  }
  stdout.writeln('条件 NP 回归，通过 $passed，失败 $failed');
  if (failed > 0) exitCode = 1;
}
