import { describe, expect, it } from 'vitest';
import { createSupportConfig, supportCeLocks } from '../src/solver/supportConfig.js';
import { supportLayouts, prepareSupport, lockedSupportMlb } from '../src/solver/supportLayouts.js';
import { supportServant } from '../src/solver/tiers.js';

const supports = [{ id: 11, r: 5 }, { id: 12, r: 4 }];
const data = { ces: [{ id: 91 }, { id: 92 }, { id: 93 }] };
const config = (locks, grandQuest = true, supportSlots = grandQuest ? 2 : 1) =>
  createSupportConfig(locks, { grandQuest, supportSlots, supports, data });

describe('助战配置', () => {
  it('省略配置时沿用普通与冠位预设，包括估伤、礼装默认等级与宝具等级', () => {
    for (const grand of [false, true]) {
      const c = config({ supportIds: [11, 12] }, grand);
      expect(c.active).toBe(false);
      expect(c.requested).toEqual({});
      expect(c.ceOptions).toEqual(grand ? [null, null] : [null]);
      for (const sv of supports) for (const np50 of [false, true]) {
        const expected = supportServant(sv, { grand, bondCeNp50: np50 });
        expect(c.build(sv.id, null, np50)).toEqual(expected);
        expect(c.build(sv.id, { ces: [91, grand ? 92 : null] }, np50)).toEqual({
          ...expected, ce: { id: 91, limitBreak: true }, ...(grand && { equip3: { id: 92, limitBreak: true } }),
        });
      }
    }
  });

  it('单骑覆盖继承其余字段，保留零值、空盘和未满破，估伤也遵守固定羁绊礼装选项', () => {
    const locks = {
      supportDefaults: {
        lv: 102, tdLv: 2, skillLvs: [9, 8, 7], appendLvs: [1, 2, 0, 0, 0], atkFou: 0, hpFou: 1000,
        classBoard: [1, 5], grandStats: { byClass: { 1: { 1: 0, 5: 200 }, 2: { 3: 1 } } },
        ceLevels: [20, 40], ceMlb: [false, false], bondMode: 'np50',
      },
      supportOverrides: { 11: { lv: 110, classBoard: [], grandBoard: [], grandStats: { byClass: {} },
        ceLevels: [50], ceMlb: [true], bondMode: 'bond' }, 12: {} },
      supportCEs: [[91, 91, 93], null],
    };
    const c = config(locks);
    expect(c.active).toBe(true);
    expect(c.ceOptions).toEqual([[91, 93], null]);
    expect(c.profile(11).ceMlb).toEqual([true, false]);
    expect(c.build(11, null, true)).toMatchObject({ bondCe: true, classBoard: [], grandBoard: [], grandStats: { byClass: {} } });
    expect(c.build(11, null, true)).not.toHaveProperty('bondCeNp50');
    expect(c.build(12, null, false)).toMatchObject({ bondCeNp50: true, classBoard: [1, 5], grandBoard: 'full',
      grandStats: locks.supportDefaults.grandStats, skillLvs: [9, 8, 7], appendLvs: [1, 2, 0, 0, 0] });
    expect(c.build(12, null, false)).not.toHaveProperty('bondCe');
    const cell = { ces: [91, 92] };
    const sv = c.build(11, cell, false);
    expect(sv).toMatchObject({ lv: 110, tdLv: 2, atkFou: 0, hpFou: 1000,
      ce: { id: 91, lv: 50, limitBreak: true }, equip3: { id: 92, lv: 40, limitBreak: false } });
    expect(sv).not.toHaveProperty('ceLevels');
    expect(sv).not.toHaveProperty('bondMode');
    expect(c.build(12, cell, false).ce).toEqual({ id: 91, lv: 20, limitBreak: false });
    expect(config(JSON.parse(JSON.stringify(c.requested))).build(11, cell, false)).toEqual(sv);
    expect(() => c.build(11, { ces: [92] })).toThrow(/候选/);
  });

  it('未满破且未指定等级时不使用满级攻击力', () => {
    const c = config({ supportDefaults: { ceMlb: [false] } }, false);
    expect(c.build(11,{ces:[91]}).ce).toEqual({id:91,lv:1,limitBreak:false});
  });

  it('普通关卡允许独立设置技能盘与未满破礼装，不附加冠位属性', () => {
    const c = config({ supportDefaults: { classBoard: 'full', ceMlb: [false], ceLevels: [1] } }, false);
    expect(c.build(12, { ces: [93] }, true)).toEqual({
      ...supportServant(supports[1]), classBoard: 'full', ce: { id: 93, lv: 1, limitBreak: false },
    });
    expect(() => c.build(13, null)).toThrow(/候选/);
    expect(() => c.build(12, { ces: [null, 91] })).toThrow(/礼装格/);
  });

  it('拒绝越界、类型错误、未知字段与无效候选，避免默默回到默认配置', () => {
    for (const profile of [
      null, [], { npLv: 2 }, { lv: 121 }, { tdLv: 0 }, { atkFou: 3001 }, { hpFou: -1 },
      { skillLvs: [10, 10] }, { skillLvs: [0, 10, 10] }, { appendLvs: [1, 1, 1, 1, 11] },
      { classBoard: 'all' }, { grandBoard: [0] }, { grandStats: { byClass: {}, extra: true } },
      { grandStats: { byClass: { bad: {} } } }, { grandStats: { byClass: { 1: { 6: 1 } } } },
      { grandStats: { byClass: { 1: { 1: -1 } } } }, { bondMode: 'other' },
      { ceMlb: [0] }, { ceLevels: [101] }, { ceLevels: [1.1] },
    ]) expect(() => config({ supportDefaults: profile })).toThrow();
    for (const locks of [
      { supportDefault: {} }, { supportOverrides: { 13: {} } }, { supportOverrides: { 11: { typo: 1 } } },
      { supportCEs: [[999]] }, { supportCEs: [[]] }, { supportCEs: [[null]] }, { supportCEs: [91] },
    ]) expect(() => config(locks)).toThrow();
    for (const profile of [{ grandBoard: [] }, { grandStats: 'max' }, { bondMode: 'np50' }, { ceMlb: [true, true] }]) {
      expect(() => config({ supportDefaults: profile }, false)).toThrow();
    }
    expect(() => config({ supportCEs: [null, [91]] }, true, 1)).toThrow();
  });
});

// 编队助战格锁定的礼装（SPEC 第 10 节 2026-12-11）：按格子里填的突破和等级，谁来借都一样，盖过助战预设
describe('助战格锁定的礼装', () => {
  const cell = { kind: 'support', ces: [91, 92], ceStats: [{ limitCount: 2, lv: 60 }, null] };
  it('从编队取出填的值；没锁礼装、没填、礼装交给程序时没有', () => {
    expect(supportCeLocks([null, cell], 2)).toEqual({ supportCeStats: [{ id: 91, limitCount: 2, lv: 60 }, null] });
    expect(supportCeLocks([cell], 1)).toEqual({ supportCeStats: [{ id: 91, limitCount: 2, lv: 60 }] });
    expect(supportCeLocks([{ ...cell, ces: ['auto', 92] }], 2)).toEqual({});
    expect(supportCeLocks([{ ...cell, ceStats: undefined }], 2)).toEqual({});
    expect(supportCeLocks([{ kind: 'own', id: 1, ces: [91], ceStats: [{ limitCount: 4, lv: 100 }] }], 1)).toEqual({});
    expect(supportCeLocks(undefined)).toEqual({});
  });

  it('盖过单骑覆盖和默认的礼装等级、满破，第二格照旧；结果里记下，重建一样', () => {
    const locks = {
      supportDefaults: { ceLevels: [20, 40], ceMlb: [true, false] },
      supportOverrides: { 11: { ceLevels: [100], ceMlb: [true] } },
      ...supportCeLocks([cell], 2),
    };
    const c = config(locks);
    expect(c.active).toBe(true);
    expect(c.requested.supportCeStats).toEqual([{ id: 91, limitCount: 2, lv: 60 }, null]);
    for (const id of [11, 12]) {
      expect(c.profile(id).ceMlb).toEqual([false, false]);
      expect(c.profile(id).ceLevels).toEqual([60, 40]);
      expect(c.build(id, { ces: [91, 92] })).toMatchObject({ ce: { id: 91, lv: 60, limitBreak: false }, equip3: { id: 92, lv: 40, limitBreak: false } });
    }
    expect(config(JSON.parse(JSON.stringify(c.requested))).build(11, { ces: [91, 92] })).toEqual(c.build(11, { ces: [91, 92] }));
    // 锁定的格子换了别的礼装是错的
    expect(() => c.build(11, { ces: [93, 92] })).toThrow(/锁定/);
    // 满破的锁定
    const full = config({ supportDefaults: { ceMlb: [false] }, supportCeStats: [{ id: 93, limitCount: 4, lv: 80 }] }, false);
    expect(full.build(12, { ces: [93] }).ce).toEqual({ id: 93, lv: 80, limitBreak: true });
  });

  it('羁绊按填的突破：分组和未满破的临时编号都跟着改', () => {
    const c = config({ supportOverrides: { 11: { ceMlb: [true, true] }, 12: { ceMlb: [true, false] } }, ...supportCeLocks([cell], 2) });
    const layouts = supportLayouts(c, [11, 12], { cells: [cell] }, { supportSlots: 2, supAuto: [] }, null);
    expect(layouts.map((l) => [l.ids, l.mlb, l.ces])).toEqual([[[11], [false, true], [91, 92]], [[12], [false, false], [91, 92]]]);
    expect(lockedSupportMlb([null, cell], 2)).toEqual([false, true]);
    expect(lockedSupportMlb([null, cell])).toEqual([false]);
    expect(lockedSupportMlb([{ kind: 'support', ces: [91] }], 1)).toEqual([true]);
    const bondData = { ces: [{ id: 91, bond: { base: 'b', mlb: 'm' } }, { id: 92 }] };
    const p = prepareSupport(bondData, { cells: [cell], supportMlb: lockedSupportMlb([cell], 2) });
    const encoded = p.settings.cells[0].ces;
    expect(encoded[0]).toBeLessThan(0);
    expect(encoded[1]).toBe(92);
    expect(p.data.ces.find((x) => x.id === encoded[0]).bond).toEqual({ base: 'b', mlb: 'b' });
    expect(p.restore(p.settings.cells)[0].ces).toEqual([91, 92]);
  });

  it('拒绝无效的锁定值', () => {
    for (const supportCeStats of [
      [{ id: 999, limitCount: 4, lv: 1 }], [{ id: 91, limitCount: 5, lv: 1 }], [{ id: 91, limitCount: 4 }],
      [{ id: 91, limitCount: 4, lv: 101 }], [{ id: 91, limitCount: 4, lv: 1, extra: 1 }], [91], { 0: null },
      [null, { id: 91, limitCount: 4, lv: 1 }],
    ]) expect(() => config({ supportCeStats }, false)).toThrow();
    expect(() => config({ supportCEs: [[92]], supportCeStats: [{ id: 91, limitCount: 4, lv: 1 }] }, false)).toThrow(/候选/);
    expect(config({ supportCeStats: [null] }, false).requested).toEqual({});
  });
});
