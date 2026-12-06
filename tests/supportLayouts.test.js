import { describe, expect, it } from 'vitest';
import { prepareSupport, supportLayouts } from '../src/solver/supportLayouts.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';
import { optimize } from '../src/core/optimizer.js';
import { evaluateLayout } from '../src/core/bond.js';

describe('助战礼装分组', () => {
  const supports = [1, 2, 3].map(id => ({ id }));
  const base = { supportSlots: 2, supAuto: [20, 21] };
  const profile = id => ({ ceMlb: [id !== 2, true] });
  const locked = ces => ({ cells: [{ kind: 'support', ces }] });

  it('按突破状态分组，候选取笛卡尔积，身份锁先于分组', () => {
    const config = { profile, ceOptions: [[30, 31], [40, 41]] };
    const result = supportLayouts(config, supports, {}, base, { supports: [supports[0], supports[2]] });
    expect(result.map(v => v.ces)).toEqual([[30, 40], [30, 41], [31, 40], [31, 41]]);
    result.forEach((v, id) => expect(v).toMatchObject({ id, ids: [1, 3], mlb: [true, true] }));
  });

  it('未满破的自动位展开可用礼装和空位，满破自动位交给原优化器', () => {
    const result = supportLayouts({ profile }, supports, {}, base);
    expect(result[0]).toEqual({ id: 0, ids: [1, 3], ces: ['auto', 'auto'], mlb: [true, true] });
    expect(result.slice(1).map(v => v.ces)).toEqual([[20, 'auto'], [21, 'auto'], [null, 'auto']]);
    expect(result.slice(1).every(v => v.ids.length === 1 && v.ids[0] === 2)).toBe(true);
  });

  it('指定礼装与候选取交集，显式空位不能被自动填上，冲突报错', () => {
    const config = { profile, ceOptions: [null, [40, 41]] };
    expect(supportLayouts(config, supports, locked([null, 41]), base).map(v => v.ces)).toEqual([[null, 41], [null, 41]]);
    for (const c of [[20, 42], [20, null]]) expect(() => supportLayouts(config, supports, locked(c), base)).toThrow();
    expect(() => supportLayouts(config, supports, {}, { ...base, supportSlots: 1 })).toThrow();
    expect(() => supportLayouts(config, supports, {}, base, { supports: [] })).toThrow();
  });
});

describe('未满破助战礼装独立求值', () => {
  const boost = v => ({ kind: 'pct', v, to: 'pt' });
  const data = {
    quests: [{ id: 1, kind: 'grand', grand: { key: '100', label: 'Saber' }, bond: 1000 }],
    servants: [{ id: 10, cost: 3, forms: [{ t: [] }] }],
    ces: [{ id: 20, cost: 5, bond: { base: boost(50), mlb: boost(100), supportMul: 2 } }, { id: 30, cost: 7 }],
  };
  const settings = (ces, supportMlb) => ({
    ...DEFAULT_SETTINGS, questId: 1, grands: { 100: 10 }, supportMlb,
    cells: [{ id: 10, ces: [20, null] }, { kind: 'support', ces }, null, null, null, null],
  });

  it('同 ID 己方满破、助战未满破和助战满破各自生效，输出与复核能往返', () => {
    const s = settings([20, 20], [false, true]);
    const before = structuredClone({ data, s });
    const p = prepareSupport(data, s);
    const { inp } = buildInput(p.data, p.settings);
    const virtual = inp.cells[1].ces[0];
    expect(virtual).not.toBe(20);
    expect(inp.cells[1].ces[1]).toBe(20);
    expect(inp.supAuto).not.toContain(virtual);
    expect(inp.ownAuto).not.toContain(virtual);
    const best = optimize(inp).results[0];
    expect(best.score).toBe(1736); // 1240 × (1 + 0.10 + 0.10 + 0.20)
    const real = p.restore(best.layout.cells);
    expect(real[0].ces).toEqual([20, null]);
    expect(real[1].ces).toEqual([20, 20]);
    expect(p.encode(real)).toEqual(best.layout.cells);
    expect(evaluateLayout(inp, { cells: p.encode(real) }).total).toBe(best.score);
    expect({ data, s }).toEqual(before);
  });

  it('两个未满破槽位可同时固定同名礼装，独立于自动池，非羁绊礼装保持零加成', () => {
    for (const id of [20, 30]) {
      const s = { ...settings([id, id], [false, false]), supportMode: 'list', friendCEs: [] };
      const p = prepareSupport(data, s);
      const { inp } = buildInput(p.data, p.settings);
      expect(new Set(inp.cells[1].ces).size).toBe(2);
      expect(inp.supAuto).toEqual([]);
      const best = optimize(inp).results[0];
      expect(best.score).toBe(id === 20 ? 1612 : 1364);
      expect(p.restore(best.layout.cells)[1].ces).toEqual([id, id]);
    }
  });

  it('未满破位允许显式留空，拒绝自动或未知 ID', () => {
    expect(prepareSupport(data, settings([null], [false])).data).toBe(data);
    for (const ces of [[], ['auto'], [999]]) expect(() => prepareSupport(data, settings(ces, [false]))).toThrow();
  });
});
