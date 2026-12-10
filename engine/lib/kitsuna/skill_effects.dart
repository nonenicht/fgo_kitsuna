// 技能实际会执行哪些效果。
// This file is part of the Kitsuna headless engine (AGPL-3.0).
//
// 有三种技能，效果不能只看 skill.functions：
// 1. 分支技能（script.condBranchSkillInfo）：按“选的是不是自己”或特性决定执行哪个子技能，效果在子技能里，
//    技能本身的 functions 可能是空的（例：阿兹拉伊尔 2 技能、帕森莉普 3 技能）。
// 2. 玩家选项（script.SelectAddInfo）：效果都写在技能里，带 ActSelectIndex 的效果只在选中对应按钮时执行。
// 3. 追加技能（script.additionalSkillId）：开完技能后按等级再开一个技能。
// 拉普拉斯开技能时按这三条执行（app/battle/models/skill.dart、functions/function_executor.dart）。
// 搜索选目标、给技能分类、试伤读效果都用这里，和拉普拉斯同一套规则。
import 'package:chaldea/models/models.dart';

class SkillVariant {
  /// '' 普通技能；'self' / 'other' 选自己 / 选别人；'trait:…' 按特性；'option:N' 第 N 个按钮（从 0 开始）
  final String key;
  final List<NiceFunction> functions;
  const SkillVariant(this.key, this.functions);
}

T? _at<T>(List<T>? xs, int i) => xs == null || i < 0 || i >= xs.length ? null : xs[i];

/// 列出这个技能所有可能执行的效果组合（每种分支或选项一组）。没有分支和选项时只有一组。
List<SkillVariant> skillVariants(BaseSkill skill, int level) {
  final script = skill.script;
  final extra = <NiceFunction>[];
  final add = _at(script?.additionalSkillId, level - 1);
  if (add != null && add != 0) extra.addAll(db.gameData.baseSkills[add]?.functions ?? const []);

  final branches = [
    for (final b in script?.condBranchSkillInfo ?? const <CondBranchSkillInfo>[])
      if (b.skillId > 0) b,
  ];
  if (branches.isNotEmpty) {
    final out = <SkillVariant>[];
    for (final b in branches) {
      final sub = db.gameData.baseSkills[b.skillId];
      final key = switch (b.condType) {
        BattleBranchSkillCondBranchType.isSelfTarget => (_at(b.condValue, 0) ?? 0) != 0 ? 'self' : 'other',
        BattleBranchSkillCondBranchType.individuality => 'trait:${b.condValue.join(',')}',
        BattleBranchSkillCondBranchType.none => 'branch:${b.skillId}',
      };
      out.add(SkillVariant(key, [...?sub?.functions, ...extra]));
    }
    // “选自己 / 选别人”两个分支总有一个成立；其他分支都不成立时执行技能本身的效果。
    final covered = branches.any((b) => b.condType == BattleBranchSkillCondBranchType.none) ||
        {for (final b in branches) if (b.condType == BattleBranchSkillCondBranchType.isSelfTarget) (_at(b.condValue, 0) ?? 0) != 0}.length == 2;
    if (!covered) out.add(SkillVariant('fallback', [...skill.functions, ...extra]));
    return out;
  }

  final options = _at(script?.SelectAddInfo, level - 1)?.btn.length ?? 0;
  if (options > 0) {
    int? index(NiceFunction f) => f.svals.isEmpty ? null : _at(f.svals, (level - 1).clamp(0, f.svals.length - 1))?.ActSelectIndex;
    return [
      for (int i = 0; i < options; i++)
        SkillVariant('option:$i', [
          for (final f in skill.functions)
            if (index(f) == null || index(f) == i) f,
          ...extra,
        ]),
    ];
  }
  return [SkillVariant('', [...skill.functions, ...extra])];
}

/// 所有分支、选项的效果合在一起：用来判断“这个技能可能会做什么”（选目标、分类、排除）。
List<NiceFunction> anySkillFunctions(BaseSkill skill, int level) => [
      for (final v in skillVariants(skill, level)) ...v.functions,
    ];

/// 效果按“选的是不是自己”分支：选目标时自己和队友都要试。
bool branchesOnSelfTarget(BaseSkill skill) =>
    skill.script?.condBranchSkillInfo?.any((b) => b.condType == BattleBranchSkillCondBranchType.isSelfTarget) == true;

/// 开技能时要不要选一个己方目标：任何分支或选项里有单体效果，或者按选谁分支。
bool needsAllyTarget(BaseSkill skill, int level) =>
    branchesOnSelfTarget(skill) ||
    anySkillFunctions(skill, level).any((f) => f.funcTargetType.needNormalOneTarget);

/// 一次实际操作会执行的效果：按目标取“选自己 / 选别人”分支，按按钮取选项。
/// 定不下来的（按特性分支、没指定按钮）把所有可能合在一起，只用于判断和排序。
List<NiceFunction> moveFunctions(BaseSkill skill, int level, {int? owner, int? target, int? choice}) {
  final vs = skillVariants(skill, level);
  if (vs.length == 1) return vs.first.functions;
  if (owner != null && target != null && branchesOnSelfTarget(skill)) {
    final key = target == owner ? 'self' : 'other';
    for (final v in vs) if (v.key == key) return v.functions;
  }
  if (choice != null) for (final v in vs) if (v.key == 'option:$choice') return v.functions;
  return [for (final v in vs) ...v.functions];
}
