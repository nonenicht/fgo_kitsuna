// 本次出击的活动技能。只修改 PlayerSvtData，避免不同队伍或重放之间互相影响。
import 'package:chaldea/app/battle/models/user.dart';
import 'package:chaldea/models/models.dart';

void prepareEventPassives(PlayerSvtData player, Event? event, Map? choices) {
  if (event == null) return;
  final id = player.svt!.id;
  final slots = choices?['${event.id}'] as List? ?? const [];
  final slot = player.supportType.isSupport ? 0 : slots.indexOf(id) + 1;
  if (slot > 0 && slots.lastIndexOf(id) != slot - 1) {
    throw FormatException('同一从者不能重复领取活动赠礼');
  }
  final selected = <int, ({NiceSkill skill, int priority})>{};
  final gifts = <int>{};
  // Laplace 默认每个活动只选一个技能。同一活动的特攻和羁绊可能分属不同技能位。
  // 被动中没有本活动的记录时，保留原有的常驻技能和主线处理。
  player.extraPassives.removeWhere((skill) {
    final passives = skill.extraPassive.where(
      (p) => p.getValidEventIds().contains(event.id),
    );
    if (passives.isEmpty) return false;
    if (player.disabledExtraSkills.contains(skill.id)) return true;
    for (final passive in passives) {
      if (passive.condFriendshipRank > player.bondLv) continue;
      final conditions = passive.releaseConditions;
      if (conditions.isNotEmpty) {
        // 一部分赠礼既是隐藏被动，又能通过指定商店解锁。未兑换时一律不启用。
        if (slot > 0 &&
            conditions.every((c) => c.condType == CondType.shopFlagOn) &&
            CommonRelease.check(
                  conditions,
                  (c) => event.shop.any(
                    (item) => item.id == c.condId && item.slot == slot,
                  ),
                ) ==
                true) {
          gifts.add(skill.id);
        }
        continue;
      }
      if (!skill.shouldActiveSvtEventSkill(
        eventId: event.id,
        svtId: id,
        includeZero: false,
        bondCheck: player.bondLv,
      ))
        continue;
      final prev = selected[passive.num];
      if (prev == null || passive.priority > prev.priority) {
        selected[passive.num] = (skill: skill, priority: passive.priority);
      }
    }
    return true;
  });
  if (slot > 0) {
    // 另一些赠礼由常量表给出可选技能。槽位顺序与网页数据生成脚本一致。
    final options = db.gameData.constData.svtAllowedExtraPassives
        .where((option) => option.eventId == event.id && !option.fromPassive)
        .toList();
    if (slot <= options.length) {
      final option = options[slot - 1];
      if (option.svtIds.contains(id) ||
          (option.svtIds.contains(0) &&
              event.shop.any(
                (item) => item.releaseConditions.any(
                  (c) =>
                      c.condType == CondType.svtGet &&
                      c.condValues.contains(id),
                ),
              ))) {
        gifts.add(option.skillId);
      }
    }
    if (gifts.length != 1 ||
        !db.gameData.baseSkills.containsKey(gifts.single)) {
      throw FormatException('活动赠礼与从者不匹配，活动 ${event.id}，从者 $id，赠礼位 $slot');
    }
  }
  final active = {for (final s in selected.values) s.skill.id: s.skill};
  // 首个常规被动沿用 Laplace 的自动通路，其余技能单独激活。同一技能只触发一次。
  if (active.isNotEmpty) {
    player.extraPassives.add(active.values.first);
    player.allowedExtraSkills.addAll(active.keys.skip(1));
  }
  player.allowedExtraSkills.addAll(
    gifts.where((skillId) => !active.containsKey(skillId)),
  );
}
