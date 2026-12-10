// 后排（只拿羁绊、不参与作战）的范围和前排候选分开（用户 2026-12-11）
import { describe, it, expect } from 'vitest';
import { rearRange, rearPool, withRearRange } from '../src/solver/practicalSettings.js';
import { searchSettings } from '../src/solver/search.js';
import { DEFAULT_SETTINGS, buildInput, questCategory } from '../src/core/input.js';
import { applyAccount } from '../src/account/toplogin.js';

// 合成数据：六位从者都能上；账号里只有 1、2、3
const ids = [1, 2, 3, 4, 5, 6];
const pt = (v) => ({ kind: 'pct', v, to: 'pt', cond: [[7]] });
const data = {
  servants: ids.map((id) => ({ id, cost: 2, r: 5, traits: [7], forms: [{ t: [7], appearances: [{ lc: 0 }] }] })),
  ces: [{ id: 41, cost: 1, bond: { base: [pt(100)], mlb: [pt(100)] } }],
  quests: [{ id: 91, bond: 1000 }],
};
const account = {
  kind: 'kitsuna-account', region: 'JP', bond: {}, classBoards: {}, grands: [], mysticCodes: {},
  servants: Object.fromEntries([1, 2, 3].map((svtId) => [svtId, { svtId, limitCount: 4, lv: 90, tdLv: 1, skillLvs: [10, 10, 10],
    appendLvs: [0, 0, 0, 0, 0], atkFou: 1000, hpFou: 1000, cardStrengthens: [0, 0, 0, 0, 0] }])),
  ces: { 41: { count: 1, lv: 100, limitCount: 4, copies: [{ lv: 100, limitCount: 4 }] } },
};
const quest = data.quests[0];
const base = applyAccount(structuredClone(DEFAULT_SETTINGS), account, data).settings;
const owned = (id) => !!account.servants[id];
const with_ = (rear, extra = {}) => withRearRange({ ...base, ...extra }, { s: { rearRange: rear }, data, quest, restr: null, questCategory });

describe('后排范围', () => {
  it('没设过：账号已有角色，不加不减，就是账号全部（不限制）', () => {
    expect(rearRange({})).toEqual({ base: 'own', ids: [], add: [], remove: [] });
    const p = rearPool({ s: {}, data, quest, owned });
    expect(p.ids).toEqual([1, 2, 3]);
    expect(p.whole).toBe(true);
    expect(with_(undefined).candidates).toEqual({});
  });
  it('账号已有角色再加、再去掉；全角色；只用我选的', () => {
    expect(rearPool({ s: { rearRange: { base: 'own', add: [5], remove: [2] } }, data, quest, owned }).ids.sort()).toEqual([1, 3, 5]);
    const all = rearPool({ s: { rearRange: { base: 'all', remove: [6] } }, data, quest, owned });
    expect(all.ids).toEqual([1, 2, 3, 4, 5]);
    expect(all.unowned).toEqual([4, 5]);
    expect(rearPool({ s: { rearRange: { base: 'custom', ids: [2, 4] } }, data, quest, owned }).ids).toEqual([2, 4]);
  });
  it('羁绊计算的设置：候选只放后排范围，前排之前的候选被换掉；账号没有的当作有', () => {
    const s = with_({ base: 'all' }, { candidates: { [questCategory(quest)]: [1] } });
    expect(s.candidates[questCategory(quest)]).toEqual(ids);
    expect(s.rearOwned).toEqual([4, 5, 6]);
    expect(s.ownedSvt[4]).toBe(true);
    // 只算羁绊（buildInput）六格都从后排范围挑
    const pool = buildInput(data, { ...s, questId: 91, cells: [null, null, null, null, null, null] }, null).inp.pool;
    expect([...pool].sort()).toEqual(ids);
  });
  it('新实战计算的羁绊（searchSettings 会按账号重设持有）仍保留后排范围里账号没有的；礼装照旧只用账号的', () => {
    const settings = { ...with_({ base: 'own', add: [6] }), questId: 91, mode: 'team', cells: [null, null, null, null, null, null] };
    const { s } = searchSettings({ account, settings, data, questId: 91, phase: 1 });
    expect(s.ownedSvt[6]).toBe(true);
    expect(s.ownedSvt[4]).toBe(false);
    const pool = buildInput(data, s, null).inp.pool;
    expect([...pool].sort()).toEqual([1, 2, 3, 6]);
    // 不传 rearOwned 时照旧：账号没有的不能进后排
    const { s: plain } = searchSettings({ account, settings: { ...settings, rearOwned: undefined, ownedSvt: { 6: true } }, data, questId: 91, phase: 1 });
    expect(plain.ownedSvt[6]).toBe(false);
  });
});

// 审查发现的两处（2026-12-11）：后排有账号没有的从者时读外观报错；助战前排的上限表候选里没有前排的人，上限偏低
import { appearances } from '../src/solver/appearances.js';
import { bondUpper, SUPPORT_BASE } from '../src/solver/verifiedBond.js';
import { optimize } from '../src/core/optimizer.js';

describe('后排有账号没有的从者', () => {
  it('读外观不报错，账号没有的按再临 4', () => {
    const d = { ...data, servants: data.servants.map((x) => ({ ...x, forms: [{ t: [7], appearances: [0, 1, 2, 3, 4].map((lc) => ({ lc })) }] })) };
    const own = (id) => ({ kind: 'own', id, form: 0, ces: [null, null] });
    const gen = appearances(d, account, { actualAppearance: true }, { profile: () => ({}) });
    const first = gen([own(1), own(2), { kind: 'support', ces: [null] }, own(5), own(6), null], 4).next().value;
    expect(first[3]).toBe(4);
  });
});
describe('助战前排的上限表', () => {
  it('前排的人不在后排范围里时，表值仍不低于真正的最好编成（上限必须是真的上限）', () => {
    const s0 = { ...with_({ base: 'custom', ids: [3, 4, 5] }), questId: 91, mode: 'team', cells: [null, null, null, null, null, null] };
    const quest = { id: 91, phase: 1 }, sup = SUPPORT_BASE + 6, supports = { [sup]: {} };
    const wide = bondUpper({ data, account, quest, settings: s0, supports, front: [1, 2] }).single(1);
    // 真正的编成之一：1、2 在前排，助战在前排，后排从 3、4、5 里挑
    const { s } = searchSettings({ account, settings: s0, data, questId: 91, phase: 1 });
    const cells = [{ kind: 'own', id: 1, ces: ['auto', null] }, { kind: 'own', id: 2, ces: ['auto', null] }, { kind: 'support', ces: ['auto', null] }, null, null, null];
    const b = buildInput(data, { ...s, cells }, null);
    expect(b.error).toBeUndefined();
    const real = optimize(b.inp).results[0].score;
    expect(wide).toBeGreaterThanOrEqual(real);
    // 不给前排的人（以前的做法）表值会低于真正的编成，说明这个测试测得到
    const narrow = bondUpper({ data, account, quest, settings: s0, supports }).single(1);
    expect(narrow).toBeLessThan(real);
  });
});
describe('助战前排的上限表和绊 15', () => {
  it('不允许程序加入绊15从者、前排候选里又有绊 15 的从者时，上限仍不低于真正的最好编成', () => {
    for (const max of [15, 20]) {
      const acc = { ...account, bond: { 2: { rank: 15, max } } };
      const base15 = applyAccount(structuredClone(DEFAULT_SETTINGS), acc, data).settings;
      const s0 = { ...withRearRange({ ...base15, allowB15: false }, { s: {}, data, quest, restr: null, questCategory }), questId: 91, mode: 'team', cells: [null, null, null, null, null, null] };
      const q = { id: 91, phase: 1 }, sup = SUPPORT_BASE + 6, supports = { [sup]: {} };
      const bu = bondUpper({ data, account: acc, quest: q, settings: s0, supports, front: [1, 2] });
      bu.setTable({ 1: bu.single(1), 2: bu.single(2) });
      const upper = bu.upper([1, 2, sup]);
      const { s } = searchSettings({ account: acc, settings: s0, data, questId: 91, phase: 1 });
      const cells = [{ kind: 'own', id: 1, ces: ['auto', null] }, { kind: 'own', id: 2, ces: ['auto', null] }, { kind: 'support', ces: ['auto', null] }, null, null, null];
      const real = optimize(buildInput(data, { ...s, cells }, null).inp).results[0].score;
      expect(upper).toBeGreaterThanOrEqual(real);
    }
  });
});
