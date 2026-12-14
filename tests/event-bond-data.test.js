import { describe, expect, it } from 'vitest';
import { buildEventBondFromParts } from '../scripts/event-bond.mjs';
import { eventChoicesFor } from '../src/core/input.js';
import { normalizeBattleOptions } from '../src/solver/battleOptions.js';

const bond = (funcId, funcTargetType, extra = {}) =>
  ({ funcId, funcType: 'servantFriendshipUp', funcTargetType, ...extra });
const effect = (funcId, rate, extra = {}) =>
  ({ funcId, svals: [{ EventId: 21, RateCount: rate, ...extra }] });
const skill = (id, ...functions) => ({ id, functions });
const passive = (id, ...conditions) => ({
  id,
  extraPassive: (conditions.length ? conditions : [{}]).map(c => ({ eventId: 21, num: 16, ...c })),
});
const svt = (id, ...extraPassive) => ({ id, collectionNo: id, extraPassive });
function build(servants, baseSkills, extra = {}) {
  return buildEventBondFromParts({
    servants, baseSkills,
    baseFunctions: [
      bond(1, 'self'), bond(2, 'ptFull'), { funcId: 3, funcType: 'addStateShort' },
      bond(4, 'self', { functvals: [{ id: 31 }] }),
      bond(5, 'self', { funcquestTvals: [{ id: 7 }] }),
    ],
    ...extra,
  });
}

describe('从 Chaldea 分表提取活动羁绊', () => {
  it('跨活动、重复、无效名额不转交战斗引擎，允许空位并保留名额顺序', () => {
    const data = { wars: { 41: { ev: 9321 } }, eventBond: { 9321: { 2: { shop: 300, shopSlots: [2,3] } } } };
    const eventBondChoices = eventChoicesFor(data, { w: 41 }, { eventBondChoices: { 777: [1], 9321: [2,2,2] } });
    expect(normalizeBattleOptions({eventBondChoices}).eventBondChoices).toEqual({9321:[0,2,0]});
    expect(normalizeBattleOptions({eventBondChoices, manualEvent:true}).eventBondChoices).toEqual({9321:[0,2,0]});
    expect(() => normalizeBattleOptions({eventBondChoices:{9321:[2,2]}})).toThrow(/重复/);
  });
  it('新活动的常驻倍率与限定倍率同属只取最大值组时，逐再临取最大值', () => {
    const unit = { ...svt(987654, passive(1), passive(2, { num: 17 })), traitAdd: [{ eventId: 21, limitCount: 3, trait: [{ id: 31 }] }] };
    const out = build([unit], [skill(1, effect(1, 170, { OnlyMaxFuncGroupId: 52 })),
      skill(2, effect(4, 430, { OnlyMaxFuncGroupId: 52 }))]);
    expect(out[21][unit.id]).toMatchObject({ self: 170, additional: [{ self: 260, limits: [3] }],
      maxGroups: { 52: { '*': 170, 3: 430 } } });
  });
  it('按活动、从者和作用对象取倍率，排除常驻被动、礼装、其他活动、变身副本和仅限主线的技能', () => {
    const out = build([
      svt(11, passive(1)), { ...svt(12, passive(2)), type: 'heroine' },
      svt(13, passive(3)), svt(14, passive(4)), svt(15, passive(1, { eventId: 22 })),
      { ...svt(16, passive(1)), collectionNo: 0 }, svt(17, passive(5, { eventId: 23 })),
    ], [
      skill(1, effect(3, 900), effect(1, 200)), skill(2, effect(2, 50, { ApplySupportSvt: 0 })),
      skill(3, effect(1, 250, { EventId: 0 })), skill(4, effect(3, 500)),
      skill(5, effect(1, 1000, { EventId: 23 })), skill(6, effect(1, 800)),
    ], { events: [{ id: 21, warIds: [7] }, { id: 23 }] });
    expect(out).toEqual({ 21: { 11: { self: 200 }, 12: { party: 50 } } });
  });

  it('同一技能位只取已满足的最高优先级，延长期重复记录和只取最高值的组不叠加', () => {
    const first = passive(1, { priority: 3, condQuestId: 10 }, { priority: 1 });
    const second = passive(2, { priority: 2 }, { priority: 2 });
    const third = passive(3, { num: 15 });
    const out = build([
      svt(11, first, second, third), svt(12, third, second, first),
      svt(13, first), svt(14, passive(1, { releaseConditions: [{ condType: 'questNotClear' }] })),
    ], [
      skill(1, effect(1, 500)), skill(2, effect(1, 200, { OnlyMaxFuncGroupId: 3 })),
      skill(3, effect(1, 300, { OnlyMaxFuncGroupId: 3 })),
    ]);
    expect(out[21]).toEqual({
      11: expect.objectContaining({ self: 300, maxGroups: { 3: expect.objectContaining({ '*': 300 }) } }),
      12: expect.objectContaining({ self: 300, maxGroups: { 3: expect.objectContaining({ '*': 300 }) } }),
      13: { self: 500 }, 14: { unconfirmed: true },
    });
  });

  it('分开保留无条件加成与可兑换加成，同一技能的两种兑换途径只算一次', () => {
    const releaseConditions = [35, 32].map(condId => ({ condType: 'shopFlagOn', condId }));
    const out = build([
      svt(11, passive(1, { num: 15 }), passive(2, { releaseConditions }, { releaseConditions, priority: 1 })),
      svt(12, passive(2, { releaseConditions: releaseConditions.slice(0, 1) })),
    ], [skill(1, effect(1, 500)), skill(2, effect(1, 300))], {
      events: [{ id: 21, warIds: [7], shop: [{ id: 32, slot: 2 }, { id: 35, slot: 4 }] }],
    });
    expect(out[21]).toEqual({
      11: { self: 500, shop: 300, shopSlots: [2, 4] }, 12: { shop: 300, shopSlots: [4] },
    });
  });

  it('任选赠礼从兑换表读取当期对象，排除后来实装的从者和另行指定的被动', () => {
    const out = build([svt(11), svt(12), svt(13)], [skill(1, effect(1, 500)), skill(2, effect(1, 500))], {
      events: [{ id: 21, warIds: [7], shop: [
        { releaseConditions: [{ condType: 'svtGet', condValues: [11] }, { condType: 'questClear', condValues: [13] }] },
      ] }],
      constData: { svtAllowedExtraPassives: [
        { eventId: 21, groupId: 9, skillId: 1, fromPassive: false, svtIds: [0] },
        { eventId: 21, groupId: 9, skillId: 2, fromPassive: false, svtIds: [11, 12] },
        { eventId: 21, groupId: 9, skillId: 2, fromPassive: true, svtIds: [13] },
      ] },
    });
    expect(out[21]).toEqual({ 11: { shop: 500, shopSlots: [1, 2] }, 12: { shop: 500, shopSlots: [2] } });
  });

  it('逐形态判断活动特性和原有特性，排除其他活动和未解锁的追加特性', () => {
    const trait = [{ id: 31 }];
    const out = build([
      { ...svt(11, passive(1)), traitAdd: [
        { trait, eventId: 21, limitCount: 0 }, { trait, eventId: 22, limitCount: 2 },
        { trait, condType: 'questClear', limitCount: 3 },
      ] },
      { ...svt(12, passive(1)), ascensionAdd: { individuality: { ascension: { 3: trait, 4: trait } } } },
    ], [skill(1, effect(4, 200, { Individuality: 31 }))]);
    expect(out[21]).toEqual({ 11: { self: 200, limits: [0] }, 12: { self: 200, limits: [3, 4] } });
  });

  it('倍率为零、特性无法匹配、关卡特性待确认时不填加成', () => {
    const out = build([svt(11, passive(1)), svt(12, passive(2)), svt(13, passive(3))], [
      { ...skill(1, effect(1, 0)), unmodifiedDetail: '絆を20%増やす' },
      skill(2, effect(4, 200)), skill(3, effect(5, 500)),
    ]);
    expect(out[21]).toEqual({ 11: { unconfirmed: true }, 12: { unconfirmed: true }, 13: { unconfirmed: true } });
  });
});
