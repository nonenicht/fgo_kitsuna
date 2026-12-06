// Kitsuna 引擎检查程序：载入 Chaldea 的游戏数据，跑几场 Chaldea 自带测试里的战斗，
// 核对伤害、NP、暴击星和原版测试的期望值一致，并测量耗时。
// 用法：dart run bin/probe.dart <chaldea-data 的 dist 目录> [缓存目录] [重复次数]
import 'dart:io';

import 'package:chaldea/app/api/cache.dart';
import 'package:chaldea/app/battle/models/battle.dart';
import 'package:chaldea/app/tools/gamedata_loader.dart';
import 'package:chaldea/models/models.dart';

int failures = 0;

void check(String name, Object actual, Object expected) {
  final ok = actual is double && expected is double ? (actual - expected).abs() < 0.001 : actual == expected;
  if (!ok) failures++;
  print('  ${ok ? '通过' : '不一致'}  $name：实际 $actual，期望 $expected');
}

List<PlayerSvtData> altria({int atkFou = 0}) => [
  PlayerSvtData.id(100100)
    ..setSkillStrengthenLvs([1, 2, 1])
    ..tdLv = 1
    ..setNpStrengthenLv(2)
    ..lv = 90
    ..atkFou = atkFou
    ..hpFou = 0,
];

PlayerSvtData koyanLight() => PlayerSvtData.id(604200)
  ..setSkillStrengthenLvs([1, 1, 1])
  ..tdLv = 1
  ..setNpStrengthenLv(1)
  ..lv = 90
  ..atkFou = 0
  ..hpFou = 0;

Future<void> main(List<String> args) async {
  final dataDir = args.isNotEmpty ? args[0] : r'D:\dev\chaldea-data\dist';
  ApiCacheManager.cacheDir = args.length > 1 ? args[1] : r'D:\dev\engine-cache';
  final repeat = args.length > 2 ? int.parse(args[2]) : 200;

  var sw = Stopwatch()..start();
  db.gameData = GameDataLoader.instance.loadFromDir(dataDir);
  print('载入游戏数据：${sw.elapsedMilliseconds} ms，从者 ${db.gameData.servantsById.length}，'
      '礼装 ${db.gameData.craftEssencesById.length}，自带关卡阶段 ${db.gameData.questPhases.length}');
  final quest = db.gameData.questPhases[9300040603]!;

  print('测试 1：阿尔托莉雅 宝具1 OC1 打天属性 Caster（Chaldea 原测试 “NP 1 OC 1 no fou as base”）');
  {
    final battle = BattleData();
    await battle.init(quest, altria(), null);
    final a = battle.targetedPlayer!;
    a.np = 10000;
    final before = battle.onFieldEnemies[1]!.hp;
    await battle.playerTurn([CombatAction(a, a.getNPCard()!)]);
    check('伤害', before - battle.onFieldEnemies[1]!.hp, 12542);
  }

  print('测试 2：阿尔托莉雅 B A B + EX（原测试 “B A B EX”）');
  {
    final battle = BattleData();
    await battle.init(quest, altria(), null);
    final a = battle.targetedPlayer!;
    battle.enemyTargetIndex = 1;
    final caster = battle.onFieldEnemies[1]!;
    final before = caster.hp;
    await battle.playerTurn([
      CombatAction(a, a.getCards()[4]),
      CombatAction(a, a.getCards()[1]),
      CombatAction(a, a.getCards()[3]),
    ]);
    check('伤害', before - caster.hp, 4180 + 3553 + 5435 + 6271);
    check('NP', a.np, 1390);
    check('暴击星', battle.criticalStars, 5.20);
  }

  print('测试 3：阿尔托莉雅 + 两个光之高扬斯卡娅（原测试 “with 1000 Fou & double Koyanskaya of Light”）');
  {
    final battle = BattleData();
    await battle.init(quest, [...altria(atkFou: 1000), koyanLight(), koyanLight()], null);
    await battle.activateSvtSkill(0, 0);
    await battle.activateSvtSkill(0, 1);
    await battle.activateSvtSkill(1, 0);
    await battle.activateSvtSkill(1, 2);
    await battle.activateSvtSkill(2, 0);
    await battle.activateSvtSkill(2, 2);
    final a = battle.targetedPlayer!;
    final caster = battle.onFieldEnemies[1]!;
    final before = caster.hp;
    await battle.playerTurn([CombatAction(a, a.getNPCard()!)]);
    check('伤害', before - caster.hp, 52388);
  }

  print('测试 4：杨贵妃 宝具5 + 万华镜（原测试 “NP 5 OC 1 as base”）');
  {
    final battle = BattleData();
    await battle.init(quest, [
      PlayerSvtData.id(2500400)
        ..setSkillStrengthenLvs([2, 1, 1])
        ..tdLv = 5
        ..setNpStrengthenLv(1)
        ..lv = 90
        ..atkFou = 1000
        ..hpFou = 1000
        ..equip1 = SvtEquipData(ce: db.gameData.craftEssencesById[9400340], lv: 100, limitBreak: true),
    ], null);
    final y = battle.targetedPlayer!;
    battle.enemyTargetIndex = 1;
    final caster = battle.targetedEnemy!;
    final before = caster.hp;
    await battle.playerTurn([CombatAction(y, y.getNPCard()!)]);
    check('伤害', before - caster.hp, 52575);
    check('NP', y.np, 914);
    check('暴击星', battle.criticalStars, 3.20);
  }

  // 测速：同一场战斗（三人、开 6 个技能、放宝具）反复跑
  print('测速：测试 3 的整场流程重复 $repeat 次');
  sw = Stopwatch()..start();
  var initMs = 0, skillMs = 0, turnMs = 0;
  for (var i = 0; i < repeat; i++) {
    final t = Stopwatch()..start();
    final battle = BattleData();
    await battle.init(quest, [...altria(atkFou: 1000), koyanLight(), koyanLight()], null);
    initMs += t.elapsedMicroseconds;
    t.reset();
    for (final (s, k) in [(0, 0), (0, 1), (1, 0), (1, 2), (2, 0), (2, 2)]) {
      await battle.activateSvtSkill(s, k);
    }
    skillMs += t.elapsedMicroseconds;
    t.reset();
    final a = battle.targetedPlayer!;
    await battle.playerTurn([CombatAction(a, a.getNPCard()!)]);
    turnMs += t.elapsedMicroseconds;
  }
  final total = sw.elapsedMicroseconds;
  String ms(int us) => (us / repeat / 1000).toStringAsFixed(3);
  print('  每场平均 ${ms(total)} ms：开局 ${ms(initMs)} ms，6 个技能 ${ms(skillMs)} ms，宝具回合 ${ms(turnMs)} ms');

  print(failures == 0 ? '全部和 Chaldea 原测试一致' : '有 $failures 项不一致');
  exit(failures == 0 ? 0 : 1);
}
