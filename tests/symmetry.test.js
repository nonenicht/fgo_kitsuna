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
