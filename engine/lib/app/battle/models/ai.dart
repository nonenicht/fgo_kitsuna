import 'package:chaldea/app/api/atlas.dart';
import 'package:chaldea/models/gamedata/individuality.dart';
import 'package:chaldea/models/models.dart';
import 'package:chaldea/utils/utils.dart';

import 'battle.dart';

/// - currently only check mainAis
/// - Should allow [NiceAiActType.skillIdCheckbuff] too

const int _grandDualAssassinWarId = 8405;
const int _grandDualAssassinFreeBaseSvtAiId = 94150530;

mixin _AiManagerBase {
  bool hasOnlyOneSkill(List<NiceAi> ais) {
    return ais
            .where(
              (ai) =>
                  ai.aiAct.type == NiceAiActType.skillId &&
                  ai.aiAct.skill != null,
            )
            .length ==
        1;
  }
}

class FieldAiManager with _AiManagerBase {
  final List<FieldAi> aiIds;
  FieldAiManager([this.aiIds = const []]);

  List<NiceAiCollection> fieldAis = [];
  // 通过 Atlas 一起提供的 relatedAis 核对后续脚本。不能把未知的跳转当作结束。
  List<NiceAi> _child(NiceAiCollection a, int id) =>
      a.relatedAis.where((x) => x.id == id).toList();
  bool _ends(NiceAiCollection a, int id) {
    if (id == 0) return true;
    final next = _child(a, id);
    return next.isNotEmpty &&
        next.every(
          (x) =>
              x.aiAct.type == NiceAiActType.none &&
              (x.avals.firstOrNull ?? 0) == 0,
        );
  }

  bool _terminalOnly(BattleData b, NiceAiCollection a) {
    if (b.curStage?.enemies.length != 1 ||
        b.niceQuest!.stages.any((s) => s.wave > b.waveCount))
      return false;
    final seen = <int>{};
    bool safe(List<NiceAi> rows) {
      for (final x in rows) {
        if (x.timing != AiTiming.dead.value) return false;
        final kind = x.aiAct.type;
        if (kind == NiceAiActType.skillId) {
          final skill = x.aiAct.skill;
          if (skill == null) return false;
          for (final f in skill.functions) {
            if (f.funcType.name == 'displayBuffstring') continue;
            if (f.funcType.name != 'addState' ||
                f.buffs.isEmpty ||
                f.buffs.any((v) => v.type.name != 'addIndividuality'))
              return false;
          }
        } else if (kind != NiceAiActType.none &&
            kind != NiceAiActType.changeThinking)
          return false;
        final next = x.avals.firstOrNull ?? 0;
        if (next > 0 && seen.add(next) && !safe(_child(a, next))) return false;
      }
      return rows.isNotEmpty;
    }

    return !b.curStage!.enemies.single.deck.isInShiftDeck && safe(a.mainAis);
  }

  NiceAi? _select(BattleData b, NiceAiCollection a) {
    if (a.mainAis.isEmpty) throw UnsupportedError('缺少规则');
    if (_terminalOnly(b, a)) return null;
    final last = !b.niceQuest!.stages.any((s) => s.wave > b.waveCount);
    NiceAi? selected;
    for (final x in NiceAiCollection.sortedAis(a.mainAis)) {
      if (last &&
          [
            AiTiming.turnEnemyStart.value,
            AiTiming.turnEnemyEnd.value,
          ].contains(x.timing))
        continue;
      if (x.cond == NiceAiCond.turn &&
          !x.condNegative &&
          x.vals.length == 1 &&
          x.vals.first > b.waveCount)
        continue;
      if (selected != null && selected.timing != x.timing)
        throw UnsupportedError('多个场地触发时点');
      if (selected != null && x.priority < selected.priority) continue;
      if (x.cond == NiceAiCond.commonReleaseId && x.vals.length == 1) {
        final ok = b.options.fieldReleases[x.vals.single];
        if (ok == null) throw UnsupportedError('缺少历史解锁条件 ${x.vals.single}');
        if (ok == x.condNegative) continue;
      } else if (x.condNegative || x.cond != NiceAiCond.none) {
        throw UnsupportedError('需要动态条件 ${x.cond.name}');
      }
      if (x.probability != 100) throw UnsupportedError('场地脚本包含概率选择');
      if (selected != null &&
          (selected.aiAct.id != x.aiAct.id ||
              selected.avals.firstOrNull != x.avals.firstOrNull))
        throw UnsupportedError('同优先级多种脚本');
      selected = x;
    }
    final x = selected;
    if (x == null) return null;
    if (!_ends(a, x.avals.firstOrNull ?? 0))
      throw UnsupportedError('未展开后续场地脚本 ${x.avals.first}');
    if (x.aiAct.type == NiceAiActType.none) return null;
    if (x.aiAct.type != NiceAiActType.skillId ||
        x.aiAct.skill == null ||
        x.aiAct.target != NiceAiActTarget.random ||
        x.aiAct.targetIndividuality.isNotEmpty)
      throw UnsupportedError('场地动作或目标未支持');
    if (![
      AiTiming.waveStart.value,
      AiTiming.beforeWaveStartAnimation.value,
      AiTiming.turnStart.value,
    ].contains(x.timing))
      throw UnsupportedError('未建模触发时点 ${x.timing}');
    return x;
  }

  Future<void> fetchAiData(BattleData battleData) async {
    fieldAis = [];
    for (final aiId in aiIds) {
      final ai = await battleData.fetchResource(
        'Field AI',
        aiId.id,
        () => AtlasApi.ai(AiType.field, aiId.id),
      );
      try {
        if (ai == null) throw UnsupportedError('缺少规则');
        final row = _select(battleData, ai);
        if (row != null) fieldAis.add(NiceAiCollection(mainAis: [row]));
      } on UnsupportedError catch (e) {
        battleData.unsupportedBattleFunction ??=
            '场地 AI ${aiId.id} ${e.message}';
      }
    }
  }

  Future<void> simpleAiAct(BattleData battleData, AiTiming timing) async {
    for (final a in fieldAis) {
      final ai = a.mainAis.single;
      if (ai.timing != timing.value) continue;
      final info = BattleSkillInfoData(
        ai.aiAct.skill!,
        type: SkillInfoType.fieldAi,
        skillLv: ai.aiAct.skillLv ?? 1,
      );
      battleData.applyingFieldAi = true;
      try {
        await info.activate(battleData, defaultToPlayer: true);
      } finally {
        battleData.applyingFieldAi = false;
      }
      battleData.recorder.skill(
        prefix: 'FieldAI: ',
        battleData: battleData,
        activator: null,
        skill: info,
        fromPlayer: true,
        uploadEligible: battleData.niceQuest?.isLaplaceNeedAi == true,
      );
    }
  }

  Future<void> actWaveStart(BattleData battleData) async {
    await simpleAiAct(battleData, AiTiming.waveStart);
  }

  Future<void> actWaveStartAnimation(BattleData battleData) async {
    await simpleAiAct(battleData, AiTiming.beforeWaveStartAnimation);
  }

  Future<void> actTurnStart(BattleData battleData) async {
    if (battleData.turnCount > 0) {
      // since no real AI logic yet
      return;
    }
    await simpleAiAct(battleData, AiTiming.turnStart);
  }
}

class SvtAiManager with _AiManagerBase {
  final EnemyAi? enemyAi;
  Set<int> usedAiReactionTurnStart = {};
  SvtAiManager(this.enemyAi);
  NiceAiCollection? aiCollection;

  Future<void> fetchAiData(BattleData battleData) async {
    final aiId = enemyAi?.aiId ?? 0;
    if (aiId == 0) return;
    aiCollection = await battleData.fetchResource(
      'Servant AI',
      aiId,
      () => AtlasApi.ai(AiType.svt, aiId),
    );
  }

  Future<void> reactionWaveStart(
    BattleData battleData,
    BattleServantData actor,
  ) async {
    if (aiCollection == null || battleData.niceQuest == null) return;
    final mainAis = NiceAiCollection.sortedAis(aiCollection!.mainAis);
    final isFinalChapterRaid =
        battleData.niceQuest!.isAnyRaid && battleData.niceQuest!.warId == 407;
    if (!hasOnlyOneSkill(mainAis) && !isFinalChapterRaid) return;
    for (final ai in mainAis) {
      if (ai.actNum == NiceAiActNum.reactionWavestart &&
          (ai.cond == NiceAiCond.none || isFinalChapterRaid) &&
          ai.aiAct.type == NiceAiActType.skillId &&
          ai.aiAct.target == NiceAiActTarget.random &&
          ai.aiAct.targetIndividuality.isEmpty) {
        final skill = ai.aiAct.skill;
        if (skill == null) continue;
        final skillInfo = BattleSkillInfoData(
          skill,
          type: SkillInfoType.svtAi,
          skillLv: ai.aiAct.skillLv ?? 1,
        );
        await skillInfo.activate(
          battleData,
          activator: actor,
          defaultToPlayer: false,
        );
        battleData.recorder.skill(
          prefix: 'SvtAI: ',
          battleData: battleData,
          activator: actor,
          skill: skillInfo,
          fromPlayer: actor.isPlayer,
          uploadEligible: battleData.niceQuest?.isLaplaceNeedAi == true,
        );
        break;
      }
    }
  }

  // after shift servant only
  Future<void> afterTurnPlayerEnd(
    BattleData battleData,
    BattleServantData actor,
  ) async {
    if (aiCollection == null) return;
    final mainAis = NiceAiCollection.sortedAis(aiCollection!.mainAis);
    if (!hasOnlyOneSkill(mainAis)) return;
    for (final ai in mainAis) {
      if (ai.actNum == NiceAiActNum.afterTurnPlayerEnd &&
          ai.cond == NiceAiCond.none &&
          ai.aiAct.type == NiceAiActType.skillId &&
          ai.aiAct.target == NiceAiActTarget.random &&
          ai.aiAct.targetIndividuality.isEmpty) {
        final skill = ai.aiAct.skill;
        if (skill == null) continue;
        final skillInfo = BattleSkillInfoData(
          skill,
          type: SkillInfoType.svtAi,
          skillLv: ai.aiAct.skillLv ?? 1,
        );
        await skillInfo.activate(
          battleData,
          activator: actor,
          defaultToPlayer: false,
        );
        battleData.recorder.skill(
          prefix: 'SvtAI: ',
          battleData: battleData,
          activator: actor,
          skill: skillInfo,
          fromPlayer: actor.isPlayer,
          uploadEligible: battleData.niceQuest?.isLaplaceNeedAi == true,
        );
        break;
      }
    }
  }

  // after firstEntry only, activate once per svt
  Future<void> reactionTurnStart(
    BattleData battleData,
    BattleServantData actor,
  ) async {
    if (aiCollection == null) return;
    final mainAis = NiceAiCollection.sortedAis(aiCollection!.mainAis);
    if (!hasOnlyOneSkill(mainAis)) return;
    for (final ai in mainAis) {
      if (usedAiReactionTurnStart.contains(ai.id)) continue;
      if (ai.actNum == NiceAiActNum.reactionTurnstart &&
          ai.cond == NiceAiCond.none &&
          ai.aiAct.type == NiceAiActType.skillId &&
          ai.aiAct.target == NiceAiActTarget.random &&
          ai.aiAct.targetIndividuality.isEmpty) {
        final skill = ai.aiAct.skill;
        if (skill == null) continue;
        final skillInfo = BattleSkillInfoData(
          skill,
          type: SkillInfoType.svtAi,
          skillLv: ai.aiAct.skillLv ?? 1,
        );
        await skillInfo.activate(
          battleData,
          activator: actor,
          defaultToPlayer: false,
        );
        usedAiReactionTurnStart.add(ai.id);
        battleData.recorder.skill(
          prefix: 'SvtAI: ',
          battleData: battleData,
          activator: actor,
          skill: skillInfo,
          fromPlayer: actor.isPlayer,
          uploadEligible: battleData.niceQuest?.isLaplaceNeedAi == true,
        );
        break;
      }
    }
  }

  /// For now this is exclusively for Grand Duel Assassin's AI
  Future<void> reactionPlayerActionStart(
    BattleData battleData,
    BattleServantData actor,
  ) async {
    final warId = battleData.niceQuest?.warId ?? 0;
    if (aiCollection == null ||
        warId != _grandDualAssassinWarId ||
        enemyAi?.aiId != _grandDualAssassinFreeBaseSvtAiId) {
      return;
    }

    final mainAis = NiceAiCollection.sortedAis(aiCollection!.mainAis);
    // grande dual assassin hardcoded logic for func target
    final targetIndex = (battleData.turnCount - 1) % 3;
    final target = battleData.onFieldAllyServants.getOrNull(targetIndex);

    for (final ai in mainAis) {
      if (ai.actNum == NiceAiActNum.reactionPlayeractionstart &&
          await AiCondEvaluator.evaluate(ai, battleData, actor, target)) {
        if (ai.aiAct.type != NiceAiActType.skillId) {
          // other aiActType treated as no-op
          return;
        }

        final skill = ai.aiAct.skill;
        if (skill == null) return;
        final skillInfo = BattleSkillInfoData(
          skill,
          type: SkillInfoType.svtAi,
          skillLv: ai.aiAct.skillLv ?? 1,
        );
        await skillInfo.activate(
          battleData,
          activator: actor,
          defaultToPlayer: false,
          preferredEnemy: target,
        );
        battleData.recorder.skill(
          prefix: 'SvtAI: ',
          battleData: battleData,
          activator: actor,
          skill: skillInfo,
          fromPlayer: actor.isPlayer,
          uploadEligible: battleData.niceQuest?.isLaplaceNeedAi == true,
        );
        break;
      }
    }
  }
}

class AiCondEvaluator {
  AiCondEvaluator._();

  static Future<bool> evaluate(
    NiceAi ai,
    BattleData battleData,
    BattleServantData actor,
    BattleServantData? targetOverride,
  ) async {
    bool result = false;
    switch (ai.cond) {
      case NiceAiCond.none:
        result = true;
      case NiceAiCond.turn:
        result = battleData.turnCount == ai.vals.firstOrNull;
      case NiceAiCond.commonReleaseId:
        result = await isAllowedCommonRelease(battleData, ai.vals);
      case NiceAiCond.checkSelfIndividuality:
        result = Individuality.checkSignedIndividualities2(
          self: actor.getTraits(),
          signedTarget: ai.vals,
          matchedFunc: Individuality.isMatchArray,
          mismatchFunc: Individuality.isMatchArray,
        );
      case NiceAiCond.checkSelfBuffIndividuality:
        result = Individuality.checkSignedIndividualities2(
          self: actor.getBuffTraits(),
          signedTarget: ai.vals,
          matchedFunc: Individuality.isMatchArray,
          mismatchFunc: Individuality.isMatchArray,
        );
      case NiceAiCond.existIndividualityOpponentFront:
        // we don't have proper AI logic yet so allowing overrides for now
        final target =
            targetOverride ?? battleData.onFieldAllyServants.getOrNull(0);
        result = Individuality.checkSignedIndividualities2(
          self: target?.getTraits(),
          signedTarget: ai.vals,
          matchedFunc: Individuality.isMatchArray,
          mismatchFunc: Individuality.isMatchArray,
        );
      case NiceAiCond.existIndividualityOpponentCenter:
        final target =
            targetOverride ?? battleData.onFieldAllyServants.getOrNull(1);
        result = Individuality.checkSignedIndividualities2(
          self: target?.getTraits(),
          signedTarget: ai.vals,
          matchedFunc: Individuality.isMatchArray,
          mismatchFunc: Individuality.isMatchArray,
        );
      case NiceAiCond.existIndividualityOpponentBack:
        final target =
            targetOverride ?? battleData.onFieldAllyServants.getOrNull(2);
        result = Individuality.checkSignedIndividualities2(
          self: target?.getTraits(),
          signedTarget: ai.vals,
          matchedFunc: Individuality.isMatchArray,
          mismatchFunc: Individuality.isMatchArray,
        );
      default:
        result = false;
    }

    if (ai.condNegative) {
      result = !result;
    }
    return result;
  }

  static Future<bool> isAllowedCommonRelease(
    BattleData battleData,
    List<int> aiVals,
  ) async {
    if (aiVals.isEmpty) return true;
    final commonReleaseId = aiVals.first;
    assert(
      aiVals.where((e) => e > 10).length == 1,
      'Ai contains multiple ids for common release cond: $aiVals',
    );
    final releases = await battleData.fetchResource(
      'Common Release',
      commonReleaseId,
      () => AtlasApi.commonRelease(commonReleaseId),
    );
    if (releases == null) return true;
    if (CommonRelease.check(releases, _checkOneRelease) == false) {
      return false;
    }
    return true;
  }

  static bool? _checkOneRelease(CommonRelease release) {
    if (const <CondType>{
      .questClearPhase,
      .questClear,
    }.contains(release.condType)) {
      return true;
    }
    return null;
  }
}
