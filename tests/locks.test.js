import { describe, expect, it } from 'vitest';
import { bindCells, createLocks } from '../src/solver/locks.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { evaluateLayout } from '../src/core/bond.js';
import { bruteForce } from './brute.js';
import { inventory } from '../src/solver/inventory.js';

const pool = [11, 12, 13, 14, 15];
const supports = [11, 21, 31].map(id => ({ id }));
const locks = options => createLocks(options, { pool, supports });
const ids = cells => cells.map(c => c?.kind === 'support' ? 'S' : c?.id ?? null);

describe('六格锁与联合约束共用同一编成', () => {
  const boost = { kind: 'pct', v: 100, to: 'pt' };
  const data = {
    servants: pool.map(id => ({ id, cost: 3, forms: [{ t: [] }, { t: [1] }] })),
    ces: [{ id: 40, cost: 7 }, { id: 41, cost: 2, bond: { base: boost, mlb: boost } }],
    quests: [{ id: 1, kind: 'grand', grand: { key: '100', label: 'Saber' }, bond: 1000 }],
  };
  const ctx = { data, pool, supports, grandId: 11, supportSlots: 2, account: { ces: { 40: { count: 1 } } } };

  it('根节点保留指定礼装、空礼装、形态和助战身份，锁互相兼容时合并', () => {
    const cells = [{ kind: 'support', id: 21, ces: [null] }, { id: 11, form: 1, ces: [40, null] }];
    const l = bindCells(cells, { supportIds: [11, 21], ownSlots: { 4: 12 } }, ctx);
    expect(l.slotLocks).toBe(true);
    expect(l.requested.supportIds).toEqual([21]);
    const root = l.cells([], true);
    expect(ids(root)).toEqual(['S', 11, null, 12, null, null]);
    expect(root[0].ces).toEqual([null, 'auto']);
    expect(root[1]).toMatchObject({ id: 11, form: 1, ces: [40, null] });
    root[0].ces[0] = 40;
    expect(l.cells([11, 13], true)[0].ces[0]).toBeNull();
    expect(bindCells([], { supportIds: [21] }, ctx).slotLocks).toBe(false);
  });

  it('实际优化保留双方非羁绊礼装和显式空位，缺省助战位仍可自动选，分数与穷举一致', () => {
    for (const [first, second] of [[null, 41], [40, 41], [null, null]]) {
      const l = bindCells([{ kind: 'support', ces: second === null ? [first, null] : [first] },
        { id: 11, form: 1, ces: [40, null] }], {}, { ...ctx, forms: { 11: 1 } });
      const { inp } = buildInput(data, { ...DEFAULT_SETTINGS, questId: 1, grands: { 100: 11 }, forms: { 11: 1 },
        ownedCE: { 41: false }, cells: l.cells([11, 12], true), topN: 1 });
      const result = optimize(inp).results[0];
      expect(result.layout.cells[0].ces).toEqual([first, second]);
      expect(result.layout.cells[1]).toMatchObject({ form: 0, ces: [40, null] });
      expect(l.matches(result.layout.cells)).toBe(true);
      expect(result.score).toBe(bruteForce(inp).best);
      const scored = evaluateLayout(inp, result.layout);
      expect(scored.problems).toEqual([]);
      expect(scored.total).toBe(result.score);
      expect(scored.cost).toBe(22);
      result.layout.cells[0].ces[0] = 41;
      expect(l.matches(result.layout.cells)).toBe(false);
    }
  });

  it('拒绝不支持的槽位、未持有、重复、未知礼装和冲突锁', () => {
    for (const bad of [
      [{ id: 12, ces: [null, 40] }], [{ id: 11, ces: [41] }], [{ id: 11, ces: [40, 40] }],
      [{ kind: 'support', ces: [999] }], [{ id: 11, form: 2 }], [{ kind: 'npc' }],
    ]) expect(() => bindCells(bad, {}, ctx)).toThrow();
    expect(() => bindCells([{ id: 11 }], { ownSlots: { 1: 12 } }, ctx)).toThrow();
    expect(() => bindCells([{ kind: 'support', id: 11 }], { supportIds: [21] }, ctx)).toThrow();
    expect(() => bindCells([{ id: 11, form: 1 }], {}, { ...ctx, forms: { 11: 0 } })).toThrow();
    expect(() => bindCells([{ kind: 'support', ces: [null, 40] }], {}, { ...ctx, supportSlots: 1 })).toThrow();
  });
});

// 锁定礼装（SPEC 第 10 节 2026-12-11）：编队里填了突破和等级的锁定礼装由 inventory.js 换成锁定副本，
// 搜索把锁定副本当作账号里有一张（search.js），所以账号里没有的礼装也能锁，两格锁同一张也行。
describe('锁定副本和六格锁', () => {
  it('锁定副本照常绑定和核对；没换成锁定副本的未持有礼装照旧拒绝', () => {
    const boost = { kind: 'pct', v: 100, to: 'pt' };
    const data = {
      servants: pool.map(id => ({ id, cost: 3, forms: [{ t: [] }] })),
      ces: [{ id: 40, cost: 7 }, { id: 41, cost: 2, bond: { base: boost, mlb: boost } }],
      quests: [{ id: 1, bond: 1000 }],
    };
    const account = { ces: { 40: { count: 1 } } };
    const st = (limitCount, lv) => [{ limitCount, lv }, null];
    const cells = [{ kind: 'own', id: 11, ces: [41, null], ceStats: st(4, 100) }, { kind: 'ownAny', ces: [41, null], ceStats: st(0, 1) },
      null, { kind: 'own', id: 12, ces: [40, null], ceStats: st(4, 1) }];
    const inv = inventory(data, account, { cells });
    const [a, b, , d] = inv.settings.cells.map(c => c?.ces?.[0]);
    expect(new Set([a, b, d]).size).toBe(3);
    expect([a, b, d].every(v => inv.lockedIds.has(v))).toBe(true);
    const held = { ...account, ces: { ...account.ces, ...Object.fromEntries(inv.extra.map(c => [c.id, { count: 1 }])) } };
    const l = bindCells(inv.settings.cells, {}, { data: inv.data, pool, supports, account: held });
    expect(l.requested.cells[0].ces).toEqual([a, null]);
    expect(l.anyCells).toEqual({ 1: b });
    const root = l.cells([11, 13], true).map(c => (c && c.kind == null ? { ...c, kind: 'own' } : c));
    expect(ids(root)).toEqual([11, 13, 'S', 12, null, null]);
    expect(root[1].ces[0]).toBe(b);
    expect(l.matches(root)).toBe(true);
    root[1].ces[0] = 41;
    expect(l.matches(root)).toBe(false);
    expect(() => bindCells(cells, {}, { data, pool, supports, account })).toThrow(/未持有/);
  });
});

describe('联合搜索的助战与位置约束', () => {
  it('不限制时沿用原来的顺序和自动礼装', () => {
    const l = locks({});
    expect(l.active).toBe(false);
    expect(l.supports).toEqual(supports);
    expect(ids(l.cells([13, 11], true))).toEqual([13, 11, 'S', null, null, null]);
    expect(ids(l.cells([13, 11], false))).toEqual([13, 11, null, null, null, 'S']);
    expect(l.cells([], true)[2].ces).toEqual(['auto', 'auto']);
  });

  it('锁助战身份不锁行，允许借同名，允许多个候选', () => {
    const l = locks({ supportIds: [11, 31, 11] });
    expect(l.active).toBe(true);
    expect(l.supports.map(s => s.id)).toEqual([11, 31]);
    for (const row of [true, false]) expect(l.cells([11], row)).not.toBeNull();
  });

  it('锁同时作用于根上界、部分前排和完整前排，不允许重复或挤掉已锁角色', () => {
    const l = locks({ ownSlots: { 3: 11, 6: 12 }, supportSlot: 1 });
    expect(l.fixedFront).toEqual([11]);
    expect(l.fixedBack).toEqual([12]);
    expect(l.allows(false)).toBe(false);
    expect(ids(l.cells([], true))).toEqual(['S', null, 11, null, null, 12]);
    expect(ids(l.cells([14], true))).toEqual(['S', 14, 11, null, null, 12]);
    expect(ids(l.cells([11, 14], true))).toEqual(['S', 14, 11, null, null, 12]);
    for (const P of [[14, 15], [12], [15, 15], [99]]) expect(l.cells(P, true)).toBeNull();
    expect(l.cells([], false)).toBeNull();
  });

  it('默认助战位置被占时改用同排空位，并检查剩余前排人数', () => {
    const l = locks({ ownSlots: { 3: 11, 6: 12 } });
    expect(ids(l.cells([], true))).toEqual([null, 'S', 11, null, null, 12]);
    expect(ids(l.cells([], false))).toEqual([null, null, 11, null, 'S', 12]);
    const short = createLocks({ ownSlots: { 4: 13 } }, { pool: [11, 12, 13], supports });
    expect(short.allows(true)).toBe(true);
    expect(short.allows(false)).toBe(false);
    expect(locks({ supportRow: 'back' }).cells([], true)).toBeNull();
  });

  it('不静默放宽矛盾、无效或不可用的锁', () => {
    for (const bad of [
      { supportIds: [] }, { supportIds: [11, 12] }, { supportIds: ['11'] },
      { supportSlot: 7 }, { supportSlot: 1.5 }, { supportRow: 'any' },
      { supportRow: 'back', supportSlot: 2 }, { supportSlot: 4, ownSlots: { 4: 11 } },
      { ownSlots: { 1: 11, 2: 11 } }, { ownSlots: { 1: 21 } }, { ownSlots: { 0: 11 } },
      { supportRow: 'front', ownSlots: { 1: 11, 2: 12, 3: 13 } },
    ]) expect(() => locks(bad)).toThrow();
  });
});
