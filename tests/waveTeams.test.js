import {describe,it,expect} from 'vitest';
import {balancedRatio,wavePlan,waveTeams} from '../src/solver/waveTeams.js';

describe('多面分工只影响顺序',()=>{
  it('同一份定向增伤只能分配一次，优先补最弱面',()=>{
    expect(balancedRatio([1,1],1)).toBe(1.5);
    expect(balancedRatio([1,3],1)).toBe(2);
    expect(balancedRatio([3,1],3)).toBeCloseTo(3.75);
    expect(balancedRatio([0,2],100)).toBe(0);
  });
  const actor=(ratios,initial)=>({ratios,initial,self:0,party:0,target:0,flexible:0,buff:0,npParty:0,npBuff:0});
  it('宝具给队友的充能只能用于后面，不能回到第一面',()=>{
    const a=actor([1,0],100),b=actor([0,1],80),c=actor([0,0],0);
    const before=wavePlan([a,b,c],2);
    a.npParty=20;
    const after=wavePlan([a,b,c],2);
    expect(after.order).toEqual([0,1]);
    expect(after.score).toBeGreaterThan(before.score);
    b.initial=100;a.initial=80;b.npParty=20;
    expect(wavePlan([a,b,c],2).score).toBeLessThan(after.score);
  });
  it('跨面保留尾面单体、零伤辅助、同名助战和位置锁',()=>{
    const waves=[[100,100],[500]];
    const own=new Map([[1,{initial:80,damage:[[110,110],[30]]}],
      [2,{initial:80,damage:[[1000,0],[600]]}],[3,{party:20}],[4,{initial:100,damage:[[500,500],[900]]}]]);
    const support=new Map([[3,{party:20}]]);
    const rows=waveTeams({waves,own,support,back:[4],fixed:[1]});
    expect(rows[0].actors).toEqual([1,2]);
    expect(rows.every(x=>x.P.includes(1)&&!x.P.includes(4))).toBe(true);
    expect(rows.some(x=>x.sup===3&&x.P.includes(3))).toBe(true);
    expect(waveTeams({waves:[waves[0]],own,support})).toEqual([]);
  });
});

