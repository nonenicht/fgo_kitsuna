import { describe, expect, it } from 'vitest';
import { shareBondBounds } from '../src/solver/bondSymmetry.js';
import { evaluateLayout } from '../src/core/bond.js';

describe('冠位羁绊同构', () => {
  const inp = {
    grandQuest: true, grandId: 1, forced: [1], mode: 'team', base: 1000,
    ownAuto: [10], supAuto: [], ceCost: {10: 1}, supEff: {},
    ceEff: {10: {kind:'pct', v:200, to:'pt', cond:[[7]]}},
    servants: Object.fromEntries([1,2,3,4,5,6].map(id => [id, {
      id, cost: id === 6 ? 5 : 4, b15: id === 5 ? 1 : 0, forms: [{t:[7]}, {t:id === 4 ? [] : [7]}],
    }])),
  };
  it('前后排同时置换，保留固定成员、位置和每格得分', async () => {
    const cells = [{kind:'own',id:1,ces:[10,null]}, {kind:'own',id:2,ces:[]},
      {kind:'support',ces:[]}, {kind:'own',id:3,ces:[]},null,null];
    const score = evaluateLayout(inp,{cells}).total;
    let calls=0;
    const solve=shareBondBounds(inp,async()=>{calls++;return {score,layout:cells};});
    await solve([1,2],true);
    const other=await solve([3,1],true);
    expect(calls).toBe(1);
    expect(other.layout.map(c=>c?.id)).toEqual([3,1,undefined,2,undefined,undefined]);
    expect(other.score).toBe(score);
    expect(cells[1].id).toBe(2);
  });
  it('形态命中、绊状态、Cost、冠位身份或助战位置不同，不能共享不可行结论', async () => {
    let calls=0;
    const solve=shareBondBounds(inp,async()=>{calls++;return null;});
    for(const id of [1,2,3,4,5,6]) await solve([id],true);
    await solve([2],false);
    expect(calls).toBe(6);
  });
});

// “己方从者由程序选、礼装指定”的格子（SPEC 第 10 节 2026-12-07）：只有这种格子时也能共享。
// 站这一格的人留在原格，其余前排按这套前排的顺序放；指定礼装的条件也算进分类。
describe('程序选从者格子的同构', () => {
  const sv = (id, t) => ({ id, cost: 4, b15: 0, forms: [{ t }] });
  const inp = {
    grandQuest: false, grandId: null, forced: [], mode: 'team', base: 1000,
    ownAuto: [10], supAuto: [], ceCost: { 10: 1, 20: 2 }, supEff: {},
    // 礼装 20 锁在第 2 格，不在自动候选里；它的条件 8 只有 2、3、5 号命中，4 号没命中
    ceEff: { 10: { kind: 'pct', v: 200, to: 'pt', cond: [[7]] }, 20: { kind: 'pct', v: 100, to: 'pt', cond: [[8]] } },
    servants: { 2: sv(2, [7, 8]), 3: sv(3, [7, 8]), 4: sv(4, [7]), 5: sv(5, [7, 8]) },
    cells: [null, { kind: 'ownAny', ces: [20, null] }, null, null, null, null],
  };
  const layout = [{ kind: 'own', id: 2, ces: [10, null] }, { kind: 'own', id: 3, ces: [20, null] },
    { kind: 'support', ces: [] }, { kind: 'own', id: 5, ces: [null, null] }, null, null];
  it('同类互换后站这一格的人不动，复算通过', async () => {
    const score = evaluateLayout(inp, { cells: layout }).total;
    let calls = 0;
    const solve = shareBondBounds(inp, async () => { calls++; return { score, layout }; });
    await solve([2, 3], true);
    const other = await solve([5, 2], true);
    expect(calls).toBe(1);
    expect(other.layout.map((c) => c?.id)).toEqual([5, 2, undefined, 3, undefined, undefined]);
    expect(other.layout[1].ces[0]).toBe(20);
    expect(evaluateLayout(inp, { cells: other.layout }).problems).toEqual([]);
    expect(other.score).toBe(score);
  });
  it('只差指定礼装的条件，不能共享', async () => {
    let calls = 0;
    const solve = shareBondBounds(inp, async () => { calls++; return null; });
    await solve([2, 3], true);
    await solve([4, 3], true);
    expect(calls).toBe(2);
  });
  it('还有别的锁时不共享', async () => {
    let calls = 0;
    const locked = { ...inp, cells: [{ kind: 'own', id: 2, ces: ['auto', null] }, ...inp.cells.slice(1)] };
    const solve = shareBondBounds(locked, async () => { calls++; return null; });
    await solve([2, 3], true);
    await solve([5, 3], true);
    expect(calls).toBe(2);
  });
});
