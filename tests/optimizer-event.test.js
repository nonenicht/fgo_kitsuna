import { expect, it } from 'vitest';
import { evaluateLayout } from '../src/core/bond.js';
import { optimize } from '../src/core/optimizer.js';
import { bruteForce } from './brute.js';

function instance(options, overrides = {}) {
  const servants = {};
  options.forEach((s, i) => {
    const id = i + 1;
    servants[id] = { id, cost: 4, b15: 0, forms: [{ t: [] }], ...s };
  });
  return {
    base: 1000, costLimit: 40, topN: 1, mode: 'team', servants,
    cells: Array(6).fill(null), pool: Object.keys(servants).map(Number), forced: [],
    ceEff: {}, supEff: {}, ceCost: {}, ownAuto: [], supAuto: [], ...overrides,
  };
}

function compare(inp) {
  const res = optimize(inp);
  expect(res.results[0].score).toBe(bruteForce(inp).best);
  for (const r of res.results) {
    const ev = evaluateLayout(inp, r.layout);
    expect(ev.problems).toEqual([]);
    expect(ev.value).toBe(r.score);
  }
  return res;
}

it('活动、形态、梦火及礼装百分比一起取整。后排封顶者仍提供全队加成，助战不提供', () => {
  const inp = instance([
    { eventSelf: 100, eventParty: 25, forms: [{ t: [] }, { t: [], eventSelf: 500 }] },
    { eventSelf: 300, eventParty: 75, b15: 2 },
    { eventSelf: 900, eventParty: 200, b15: 1 },
    { eventParty: 900, b15: 2 },
  ], {
    base: 2636, forced: [2], pool: [],
    cells: [
      { kind: 'support', id: 4, ces: [null] },
      { kind: 'own', id: 1, form: 1, ces: [101, null] }, null, null,
      { kind: 'ownAny', ces: [102, null] },
      { kind: 'own', id: 3, ces: [null, null] },
    ],
    ceCost: { 101: 12, 102: 5 },
    ceEff: { 101: { kind: 'pct', v: 100, to: 'pt' }, 102: { kind: 'flat', v: 50, to: 'self' } },
  });
  const best = compare(inp).results[0];
  // 前排 3268 × 2.5，后排 2741 × 2.2 向下取整再加 50。
  expect(best.score).toBe(8170 + 6080);
  expect(evaluateLayout(inp, best.layout).rows.map(r => r.bond)).toEqual([8170, 6080, 0]);
});

it('个人与全队加成同分时保留不同方案，仅列出活动加成也相同的替换者', () => {
  const inp = instance([
    { eventSelf: 500 }, { eventParty: 500 },
    { cost: 5, forms: [{ t: [] }, { t: [], eventSelf: 500 }] },
    { eventSelf: 250, eventParty: 250 },
  ], { maxOwn: 1, supportRow: 'back', topN: 3 });
  const { results } = compare(inp);
  expect(results.map(r => r.score)).toEqual([1800, 1800, 1800]);
  expect(results.map(r => r.layout.cells[0].id).sort()).toEqual([1, 2, 4]);
  for (const r of results) {
    const personal = r.layout.cells[0].id === 1;
    expect(r.alts[0].svtAlts).toEqual(personal ? [3] : []);
    if (personal) expect(r.alts[0].altForms[3]).toBe(1);
  }
});

it('同一形态在礼装和活动之间取舍，等价替换按实际形态匹配，包括并列最优', () => {
  const a = { t: [7] }, b = { t: [], eventSelf: 500 };
  for (const v of [200, 500, 600]) {
    const inp = instance([{ forms: [a, b] }, { forms: [b, a] }], {
      maxOwn: 1, supportRow: 'back',
      cells: [{ kind: 'ownAny', ces: [101, null] }, null, null, null, null, null],
      ceCost: { 101: 12 }, ceEff: { 101: { kind: 'pct', v, to: 'pt', cond: [[7]] } },
    });
    const r = compare(inp).results[0];
    expect(r.score).toBe(v === 600 ? 1920 : 1800);
    expect(r.layout.cells[0]).toMatchObject({ id: 1, form: v < 500 ? 1 : 0 });
    expect(r.alts[0].altForms[2]).toBe(v < 500 ? 0 : 1);
  }
});

it('五骑便宜候选无法覆盖活动加成时，保留更贵的个人加成或封顶全队加成候选', () => {
  for (const b15 of [0, 1]) {
    const special = b15 ? { b15, eventParty: 500 } : { forms: [{ t: [], eventSelf: 500 }] };
    const inp = instance([{}, ...Array(5).fill({ cost: 1, b15 }), special], {
      maxOwn: 2, forced: [1], pool: [2, 3, 4, 5, 6, 7], supportRow: 'back',
    });
    const best = compare(inp).results[0];
    expect(best.layout.cells.some(c => c?.id === 7)).toBe(true);
    expect(best.score).toBe(b15 ? 2100 : 3000);
  }
});

it('混合活动倍率、多个全队提供者和受限费用下，两种目标剪枝后均与穷举一致', () => {
  for (const mode of ['team', 'target']) {
    const inp = instance([
      { eventSelf: 100, eventParty: 25 },
      { cost: 6, eventSelf: 200, eventParty: 100, forms: [{ t: [7] }, { t: [], eventSelf: 100 }] },
      { cost: 6, eventSelf: 200, eventParty: 100, forms: [{ t: [7] }, { t: [], eventSelf: 100 }] },
      { cost: 3, b15: 1, eventParty: 250 }, { cost: 8, b15: 2, eventSelf: 500 },
    ], {
      base: 1318, mode, targetId: mode === 'target' ? 1 : null, costLimit: 25, maxOwn: 3,
      forced: [1], pool: [2, 3, 4, 5], ownAuto: [101, 102], ceCost: { 101: 9, 102: 5 },
      ceEff: { 101: { kind: 'pct', v: 200, to: 'pt', cond: [[7]] }, 102: { kind: 'pct', v: 50, to: 'pt' } },
    });
    expect(compare(inp).stats.prunedCe).toBeGreaterThan(0);
  }
});
