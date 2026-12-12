// 锁定礼装和礼装等级（SPEC 第 10 节 2026-12-11）：src/solver/ceStats.js 的规则，
// 以及 inventory.js 的锁定副本（按填的突破和等级，占用账号里一张同名礼装）、auditInventory.js 接受锁定副本。
import { describe, expect, it } from 'vitest';
import { ceLevelCap, ceStatsError, lockedCESlots, cellsCEProblems, lockedCeBuild, ceStatsText, migrateCopyIndex, ceUseLevel } from '../src/solver/ceStats.js';
import { ceLimits } from '../src/solver/trainingCatalog.js';
import { inventory } from '../src/solver/inventory.js';
import { auditInventoryLayout } from '../src/solver/auditInventory.js';
import { DEFAULT_SETTINGS, buildInput } from '../src/core/input.js';
import { evaluateLayout } from '../src/core/bond.js';

const realId = +Object.keys(ceLimits)[0];

describe('礼装等级上限和锁定礼装的填写', () => {
  it('等级上限：目录里有的按目录，没有的按星级，都没有按 100', () => {
    const data = { ces: [{ id: 1, r: 3 }, { id: 2 }] };
    expect(ceLevelCap(data, realId, 2)).toBe(ceLimits[realId][2]);
    expect(ceLevelCap(data, 1, 0)).toBe(20);
    expect(ceLevelCap(data, 1, 4)).toBe(60);
    expect(ceLevelCap(data, 2, 1)).toBe(100);
    expect(ceLevelCap(data, 1, undefined)).toBe(60);
  });
  it('没填、填错、超过上限都要报出来', () => {
    const data = { ces: [{ id: 1, r: 5 }] };
    expect(ceStatsError(data, 1, null)).toBe('请填突破次数');
    expect(ceStatsError(data, 1, { limitCount: 5, lv: 1 })).toBe('请填突破次数');
    expect(ceStatsError(data, 1, { limitCount: 2 })).toBe('请填等级');
    expect(ceStatsError(data, 1, { limitCount: 2, lv: 0 })).toBe('请填等级');
    expect(ceStatsError(data, 1, { limitCount: 2, lv: 61 })).toMatch(/Lv\.60/);
    expect(ceStatsError(data, 1, { limitCount: 2, lv: 60 })).toBeNull();
  });
  it('哪几格算锁定：己方第 1 张（冠位从者还有报酬位），程序选人第 1 张，助战按格数，NPC 助战不算', () => {
    const own = { kind: 'own', id: 9, ces: [1, 2] };
    expect(lockedCESlots(own)).toEqual([0]);
    expect(lockedCESlots(own, { grandQuest: true, grandId: 9 })).toEqual([0, 1]);
    expect(lockedCESlots({ kind: 'own', id: 9, ces: ['auto', null] })).toEqual([]);
    expect(lockedCESlots({ kind: 'ownAny', ces: [3, null] })).toEqual([0]);
    expect(lockedCESlots({ kind: 'support', ces: [1, 2] }, { supportSlots: 2 })).toEqual([0, 1]);
    expect(lockedCESlots({ kind: 'support', ces: [1, 2] }, { supportSlots: 2, npcSupport: true })).toEqual([]);
    const data = { ces: [{ id: 1, cn: '甲', r: 5 }] };
    expect(cellsCEProblems(data, [null, { kind: 'own', id: 9, ces: [1], ceStats: [{ limitCount: 0, lv: 30 }] }]))
      .toEqual(['第 2 格锁定的礼装 甲：等级高于这个突破次数的上限（最高 Lv.20）']);
    expect(cellsCEProblems(data, [{ kind: 'own', id: 9, ces: [1], ceStats: [{ limitCount: 0, lv: 20 }] }])).toEqual([]);
  });
  it('锁定礼装交给战斗和羁绊的样子、显示文字', () => {
    const cell = { kind: 'own', id: 9, ces: [1, null], ceStats: [{ limitCount: 3, lv: 80 }, null] };
    expect(lockedCeBuild(cell, 0)).toEqual({ id: 1, lv: 80, limitCount: 3, limitBreak: false });
    expect(lockedCeBuild(cell, 1)).toBeNull();
    expect(lockedCeBuild({ ...cell, ces: ['auto'] }, 0)).toBeNull();
    expect(lockedCeBuild({ ...cell, ceStats: undefined }, 0)).toBeNull();
    expect(ceStatsText({ limitCount: 4, lv: 100 })).toBe('满破 · Lv.100');
    expect(ceStatsText({ limitCount: 2, lv: 60 })).toBe('突破 2 · Lv.60');
    expect(ceStatsText(null)).toBe('');
  });
  it('旧设置的 copyIndex 换成那张副本的值；副本不在或没选过副本的留空', () => {
    const account = { ces: { 5: { copies: [{ lv: 20, limitCount: 0 }, { lv: 100, limitCount: 4 }] } } };
    const cells = [{ kind: 'own', id: 1, ces: [5], copyIndex: [1] }, { kind: 'own', id: 2, ces: [5], copyIndex: [7] },
      { kind: 'own', id: 3, ces: [5] }, null];
    const out = migrateCopyIndex(cells, account);
    expect(out[0]).toEqual({ kind: 'own', id: 1, ces: [5], ceStats: [{ limitCount: 4, lv: 100 }, null] });
    expect(out[1]).toEqual({ kind: 'own', id: 2, ces: [5] });
    expect(out[2]).toBe(cells[2]);
    expect(migrateCopyIndex(out, account)).toBe(out);
  });
  it('没锁定的礼装：勾了允许升级按这个突破的最高等级，账号页的锁和上限照旧生效；锁定的按填的', () => {
    const data = { ces: [{ id: 1, r: 5 }] };
    const b = { id: 1, lv: 30, limitCount: 2, limitBreak: false };
    expect(ceUseLevel(data, b)).toBe(30);
    expect(ceUseLevel(data, b, { raise: true })).toBe(60);
    expect(ceUseLevel(data, { ...b, limitCount: 4, limitBreak: true }, { raise: true })).toBe(100);
    expect(ceUseLevel(data, { ...b, locked: true }, { raise: true })).toBe(30);
    expect(ceUseLevel(data, b, { raise: true, training: { ceLocks: { 1: ['lv'] } } })).toBe(30);
    expect(ceUseLevel(data, b, { raise: true, training: { ceCaps: { 1: { lv: 50 } } } })).toBe(50);
    expect(ceUseLevel(data, b, { raise: true, training: { ceCaps: { 1: { lv: 10 } } } })).toBe(30);
    expect(ceUseLevel(data, null)).toBeNull();
  });
});

// 库存：三张礼装，7 有两张（满破 100 级、突破 2 的 60 级），8 有一张，9 账号里没有
const bond = (v) => ({ kind: 'pct', v, to: 'pt' });
const data = {
  servants: [1, 2, 3, 4].map((id) => ({ id, cost: 1, r: 5, forms: [{ t: [] }] })),
  ces: [{ id: 7, cost: 1, r: 5, bond: { base: bond(10), mlb: bond(30) } }, { id: 8, cost: 1, r: 5, bond: { base: bond(5), mlb: bond(20) } },
    { id: 9, cost: 1, r: 5, bond: { base: bond(40), mlb: bond(100) } }],
  quests: [{ id: 1, bond: 1000 }],
};
const account = { ces: { 7: { count: 2, copies: [{ lv: 100, limitCount: 4 }, { lv: 60, limitCount: 2 }] }, 8: { count: 1, lv: 50, limitCount: 4 } } };
const lock = (id, ce, limitCount, lv, kind = 'own') => ({ kind, ...(kind === 'own' && { id }), ces: [ce, null], ceStats: [{ limitCount, lv }, null] });

describe('锁定副本', () => {
  it('没持有的礼装按填的值建锁定副本：满不满破按填的，不交给优化器，编号在账号副本之后', () => {
    const inv = inventory(data, account, { cells: [lock(1, 9, 2, 60), null, null, { kind: 'ownAny', ces: [9, null], ceStats: [{ limitCount: 4, lv: 100 }] }] });
    const [a, , , b] = inv.settings.cells;
    expect([a.ces[0], b.ces[0]]).toEqual([800000001, 800000002]);
    expect([...inv.lockedIds]).toEqual([800000001, 800000002]);
    expect(inv.builds.get(800000001)).toEqual({ id: 9, lv: 60, limitCount: 2, limitBreak: false, locked: true });
    expect(inv.builds.get(800000002)).toEqual({ id: 9, lv: 100, limitCount: 4, limitBreak: true, locked: true });
    expect(inv.settings.ceMlb).toMatchObject({ 800000001: false, 800000002: true });
    expect(inv.settings.ownedCE).toMatchObject({ 800000001: false, 800000002: false });
    expect(inv.real(800000002)).toBe(9);
    expect(inv.data.ces.filter((c) => c.id >= 800000000).map((c) => c.id)).toEqual([800000000, 800000001, 800000002]);
    expect(inv.restore([{ kind: 'own', id: 1, ces: [800000001, null] }])[0])
      .toEqual({ kind: 'own', id: 1, ces: [9, null], ceBuilds: [inv.builds.get(800000001), null] });
    // 同样的设置每次编号都一样（羁绊后台线程各自重建库存）
    expect(inventory(data, account, { cells: [lock(1, 9, 2, 60)] }).settings.cells[0].ces[0]).toBe(800000001);
  });
  it('持有的礼装：锁定占用一张，突破相同的优先，等级也相同的更优先；没有空闲的就只按填的值', () => {
    // 突破 2 的锁占用 60 级那张（800000000），满破那张（7）别人还能用
    let inv = inventory(data, account, { cells: [lock(1, 7, 2, 60)] });
    expect(inv.settings.ownedCE[800000000]).toBe(false);
    expect(inv.settings.ownedCE[7]).not.toBe(false);
    // 突破 3：没有同突破的，占用突破高的那张
    inv = inventory(data, account, { cells: [lock(1, 7, 3, 80)] });
    expect(inv.settings.ownedCE[7]).toBe(false);
    expect(inv.settings.ownedCE[800000000]).not.toBe(false);
    // 两格都锁 7：两张都占用；第三格再锁 7 只按填的值，不报错
    inv = inventory(data, account, { cells: [lock(1, 7, 4, 100), lock(2, 7, 4, 100), lock(3, 7, 0, 1)] });
    expect([inv.settings.ownedCE[7], inv.settings.ownedCE[800000000]]).toEqual([false, false]);
    expect(inv.settings.cells.map((c) => c.ces[0])).toEqual([800000001, 800000002, 800000003]);
    // 等级相同的优先：两张突破相同时占用等级一样的那张
    const two = { ces: { 7: { count: 2, copies: [{ lv: 100, limitCount: 4 }, { lv: 80, limitCount: 4 }] } } };
    inv = inventory(data, two, { cells: [lock(1, 7, 4, 80)] });
    expect([inv.settings.ownedCE[7], inv.settings.ownedCE[800000000]]).toEqual([undefined, false]);
    inv = inventory(data, two, { cells: [lock(1, 7, 4, 90)] });
    expect([inv.settings.ownedCE[7], inv.settings.ownedCE[800000000]]).toEqual([false, true]);
  });
  it('助战格锁定的礼装不占用账号的', () => {
    const inv = inventory(data, account, { cells: [{ kind: 'support', ces: [8], ceStats: [{ limitCount: 4, lv: 100 }] }] });
    expect(inv.settings.ownedCE[8]).not.toBe(false);
    expect(inv.lockedIds.size).toBe(0);
    expect(inv.settings.cells[0].ces).toEqual([8]);
  });
  it('占用的副本不再自动分配，也不进参战礼装', () => {
    const settings = { ...DEFAULT_SETTINGS, questId: 1, mode: 'team', battleCEs: [8], cells: [lock(1, 8, 4, 100)] };
    const inv = inventory(data, account, settings);
    expect(inv.auto).toEqual([]);
    const { inp } = buildInput(inv.data, { ...inv.settings, cells: inv.settings.cells });
    expect(inp.ownAuto).not.toContain(8);
    expect(inp.ownAuto).not.toContain(800000001);
    expect(inp.ownAuto).toEqual(expect.arrayContaining([7, 800000000]));
  });
  it('羁绊按填的突破算：没满破用未满破的效果', () => {
    const settings = { ...DEFAULT_SETTINGS, questId: 1, mode: 'team' };
    const cells = (ce) => [{ kind: 'own', id: 1, ces: [ce, null] }, null, null, null, null, { kind: 'support', ces: [null] }];
    const score = (limitCount) => {
      const inv = inventory(data, { ces: {} }, { ...settings, cells: [lock(1, 9, limitCount, 1)] });
      const { inp } = buildInput(inv.data, inv.settings);
      const r = evaluateLayout(inp, { cells: cells(inv.settings.cells[0].ces[0]) });
      expect(r.problems).toEqual([]);
      return r.value;
    };
    // 对照：原礼装编号，按满破 / 未满破设置
    const raw = (mlb) => evaluateLayout(buildInput(data, { ...settings, ceMlb: { 9: mlb } }).inp, { cells: cells(9) }).value;
    expect(score(4)).toBe(raw(true));
    expect(score(3)).toBe(raw(false));
    expect(score(4)).toBeGreaterThan(score(3));
  });
  it('填错时报出是哪一格；没填突破和等级的锁定照旧按 copyIndex 或第一张空闲副本', () => {
    expect(() => inventory(data, account, { cells: [null, lock(2, 9, 0, 30)] })).toThrow(/第 2 格/);
    expect(() => inventory(data, account, { cells: [lock(1, 99, 4, 1)] })).toThrow(/未知礼装/);
    let inv = inventory(data, account, { cells: [{ kind: 'own', id: 1, ces: [7], copyIndex: [1] }, { kind: 'own', id: 2, ces: [7] }] });
    expect(inv.settings.cells.map((c) => inv.builds.get(c.ces[0]).lv)).toEqual([60, 100]);
    expect(() => inventory(data, account, { cells: [{ kind: 'own', id: 1, ces: [7], copyIndex: [1] }, { kind: 'own', id: 2, ces: [7], copyIndex: [1] }] })).toThrow();
    // 填了突破和等级时不看 copyIndex
    inv = inventory(data, account, { cells: [{ ...lock(1, 7, 4, 100), copyIndex: [1] }, { kind: 'own', id: 2, ces: [7] }] });
    expect(inv.settings.cells[0].ces[0]).toBe(800000001);
    expect(inv.settings.cells[1].ces[0]).toBe(800000000);
    expect(inv.settings.ownedCE[7]).toBe(false);
    // 没持有又没填：照旧留原编号
    expect(inventory(data, account, { cells: [{ kind: 'own', id: 1, ces: [9] }] }).settings.cells[0].ces[0]).toBe(9);
  });
  it('结果换回内部编号：锁定的格子用锁定副本，其余按练度找回，不抢锁定占用的那张', () => {
    const cells = [lock(1, 7, 4, 100), null, null, lock(4, 9, 1, 20)];
    const inv = inventory(data, account, { cells });
    const internal = [{ kind: 'own', id: 1, ces: [inv.settings.cells[0].ces[0], null] }, { kind: 'own', id: 2, ces: [800000000, null] },
      { kind: 'own', id: 3, ces: [8, null] }, { kind: 'own', id: 4, ces: [inv.settings.cells[3].ces[0], null] }, { kind: 'support', ces: [null] }, null];
    const layout = inv.restore(internal);
    expect(layout[0].ceBuilds[0]).toMatchObject({ id: 7, locked: true });
    const ces = (l) => l.map((c) => c?.ces ?? null);
    expect(ces(inv.internal(layout))).toEqual(ces(internal));
    // 锁定的值和账号的满破 100 级一样：旧的按练度找会拿到账号那张，现在用锁定副本
    expect(inv.internal(layout)[0].ces[0]).toBe(inv.settings.cells[0].ces[0]);
  });
});

describe('复核时接受锁定副本', () => {
  it('锁定的礼装不要求账号里有；没标锁定的照旧核对副本', () => {
    const inv = inventory(data, account, {});
    const locked = { id: 9, lv: 60, limitCount: 2, limitBreak: false, locked: true };
    const layout = [{ kind: 'own', id: 1, ces: [9, null], ceBuilds: [locked, null] },
      { kind: 'own', id: 2, ces: [7, null], ceBuilds: [{ id: 7, lv: 60, limitCount: 2, limitBreak: false }, null] }];
    expect(auditInventoryLayout(inv, layout).map((c) => c.ces[0])).toEqual([9, 800000000]);
    expect(() => auditInventoryLayout(inv, [{ ...layout[0], ceBuilds: [{ ...locked, locked: undefined }, null] }])).toThrow(/礼装副本/);
    expect(() => auditInventoryLayout(inv, [{ ...layout[0], ces: [7, null] }])).toThrow(/不符/);
    // 库存里有同样的锁定副本时用它的编号
    const withCells = inventory(data, account, { cells: [lock(1, 9, 2, 60)] });
    expect(auditInventoryLayout(withCells, layout).map((c) => c.ces[0])).toEqual([800000001, 800000000]);
  });
  it('旧规则不变：锁定的副本留给锁定的格子，其余不重复、不错破', () => {
    const copies = [{ lv: 20, limitCount: 0 }, { lv: 100, limitCount: 4 }, { lv: 20, limitCount: 0 }];
    const inv = inventory({ ces: [{ id: 7 }] }, { ces: { 7: { count: 3, copies } } }, {});
    const layout = inv.restore([...inv.builds.keys()].map((id) => ({ kind: 'own', ces: [id] })));
    expect(auditInventoryLayout(inv, layout, [null, null, { kind: 'own', ces: [7] }]).map((x) => x.ces[0])).toEqual([800000001, 800000000, 7]);
    expect(() => auditInventoryLayout(inv, [layout[1], layout[1]])).toThrow();
    layout[1].ceBuilds[0] = { ...layout[1].ceBuilds[0], limitBreak: false };
    expect(() => auditInventoryLayout(inv, layout)).toThrow();
  });
});
