// 从者分层（SPEC 第 10 节 2026-12-10）
import { describe, it, expect } from 'vitest';
import { DEFAULT_TIER_RULES, ruleTier, tierOf, tierLists, placeManual, removeManual, normalizeConfig, normalizeRules, participants } from '../src/solver/servantTiers.js';

const sv = (id, r) => ({ id, r });
const OBERON = 2800100;
describe('从者分层', () => {
  it('默认三层：五星宝具 3 以上、纯辅助在第一层；五星宝具 1–2 第二层；其余第三层', () => {
    expect(ruleTier(sv(1, 5), 3, DEFAULT_TIER_RULES)).toBe(0);
    expect(ruleTier(sv(1, 5), 5, DEFAULT_TIER_RULES)).toBe(0);
    expect(ruleTier(sv(1, 5), 2, DEFAULT_TIER_RULES)).toBe(1);
    expect(ruleTier(sv(1, 4), 5, DEFAULT_TIER_RULES)).toBe(2);
    expect(ruleTier(sv(OBERON, 5), 1, DEFAULT_TIER_RULES)).toBe(0);
  });
  it('规则可以改：第一层改成五星宝具 4–5、加上四星宝具 5', () => {
    const rules = { tiers: [{ rarities: [5, 4], np: [4, 5] }, { rarities: [5], np: [1, 3] }], pure: [] };
    expect(ruleTier(sv(1, 5), 3, rules)).toBe(1);
    expect(ruleTier(sv(1, 4), 5, rules)).toBe(0);
    expect(ruleTier(sv(OBERON, 5), 1, rules)).toBe(1);
  });
  it('坏的规则用默认补齐，宝具范围上下颠倒会换过来', () => {
    expect(normalizeRules({ tiers: [{ rarities: [5], np: [5, 3] }] }).tiers[0].np).toEqual([3, 5]);
    expect(normalizeRules(null)).toEqual({ tiers: DEFAULT_TIER_RULES.tiers.map((t) => ({ rarities: [...t.rarities], np: [...t.np] })), pure: [...DEFAULT_TIER_RULES.pure] });
  });
  it('手动放的优先；账号里没有的只有手动加了才在某一层', () => {
    const manual = { 1: { tier: 2 }, 9: { tier: 0 } };
    expect(tierOf({ sv: sv(1, 5), owned: true, tdLv: 5, rules: DEFAULT_TIER_RULES, manual })).toBe(2);
    expect(tierOf({ sv: sv(9, 5), owned: false, tdLv: null, rules: DEFAULT_TIER_RULES, manual })).toBe(0);
    expect(tierOf({ sv: sv(8, 5), owned: false, tdLv: null, rules: DEFAULT_TIER_RULES, manual })).toBe(null);
  });
  it('移出：账号里有的回到规则分的层；账号里没有的不在任何一层，配置一并删掉', () => {
    let st = placeManual({ manual: {}, configs: {} }, 1, 2);
    st = placeManual(st, 9, 0, { lv: 100, tdLv: 2 });
    expect(st.configs[9]).toMatchObject({ lv: 100, tdLv: 2, skillLvs: [10, 10, 10] });
    st = removeManual(st, 1, true);
    st = removeManual(st, 9, false);
    expect(st).toEqual({ manual: {}, configs: {} });
  });
  it('配置补齐并限在合法范围里，技能可以写成“10/10/9”', () => {
    expect(normalizeConfig({ lv: 130, tdLv: 0, skillLvs: '10/10/9', cardStrengthens: [600] })).toMatchObject({
      lv: 120, tdLv: 1, skillLvs: [10, 10, 9], cardStrengthens: [500, 500, 500, 500, 500] });
  });
  it('参与计算：指定了候选从者就只用它们；没指定就是勾选的层', () => {
    const servants = [sv(1, 5), sv(2, 5), sv(3, 4), sv(9, 5)];
    const base = { servants, owned: (id) => id !== 9, tdLvOf: (id) => ({ 1: 5, 2: 1, 3: 5 })[id], rules: DEFAULT_TIER_RULES, manual: { 9: { tier: 0 } } };
    expect(participants({ ...base, use: [true, false, false], candidates: null })).toEqual([1, 9]);
    expect(participants({ ...base, use: [true, true, true], candidates: null })).toEqual([1, 9, 2, 3]);
    expect(participants({ ...base, use: [true, false, false], candidates: [3] })).toEqual([3]);
    const lists = tierLists(base);
    expect(lists[0].find((x) => x.id === 9)).toEqual({ id: 9, manual: true, owned: false });
  });
});
