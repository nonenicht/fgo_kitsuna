import { expect, it } from 'vitest';
import { optimize, rankBondScores } from '../src/core/optimizer.js';
import { evaluateLayout } from '../src/core/bond.js';
import { randomInstance } from './gen.js';

// 五张己方活动礼装各占 12 Cost，助战不扣费。账号有一位仍可获得羁绊的绊 15。
function fixture() {
  const rows = [[16, 500], [16, 200, 2], [12, 200], [12, 200], [0, 0], [3, 0], [12, 200]];
  const servants = Object.fromEntries(rows.map(([cost, eventSelf, b15=0], i) =>
    [i+1, {id:i+1, cost, eventSelf, b15, forms:[{t:[]}]}]));
  const ces = [101,102,103,104,105];
  return {
    base:1318, costLimit:117, mode:'team', topN:10, servants, pool:rows.map((_,i)=>i+1),
    ceCost:Object.fromEntries(ces.map(id=>[id,12])), ceEff:{}, supEff:{}, ownAuto:[], supAuto:[],
    cells:[...ces.map(id=>({kind:'ownAny',ces:[id,null]})),null],
    supportPick:{kind:'support',ces:[106,null]}, supportSlots:1,
  };
}
const row = r => r.layout.cells.findIndex(c=>c?.kind==='support') < 3 ? 'front' : 'back';

it('前后排各占一个纯羁绊名次，同排的等价四星和同效果礼装仍合并',()=>{
  const a = fixture();
  const rows = optimize({...a,topN:1000}).results;
  expect(rows.slice(0,4).map(r=>[row(r),r.score,r.cost])).toEqual([
    ['front',10912,116], ['back',10908,116], ['back',10644,107], ['front',10638,107],
  ]);
  for (const r of rows.slice(0,2)) {
    expect(r.layout.cells.filter(c=>c?.kind==='own').map(c=>c.id).sort()).toEqual([1,2,3,4,5]);
    expect(r.alts.some(x=>x?.svtAlts?.includes(7))).toBe(true);
    expect(evaluateLayout(a,r.layout)).toMatchObject({cost:116,total:r.score,problems:[]});
  }
  for (const topN of [1,2,3,10,1000]) {
    const expected=rows.slice(0,topN).map(r=>r.score);
    expect(optimize({...a,topN}).results.map(r=>r.score)).toEqual(expected);
    const {scores,examples}=rankBondScores({...a,topN,showExamples:topN});
    expect(scores).toEqual(expected);
    expect(examples.map(row)).toEqual(rows.slice(0,topN).map(row));
  }
});

it('同分也保留两种助战站位，前后排内的格号变动不占用名次',()=>{
  const a=fixture();
  a.base=1000;
  a.pool=[1,2,3,4,5];
  for(const sv of Object.values(a.servants)){sv.b15=0;sv.eventSelf=0}
  const both=optimize(a).results;
  expect(both.map(r=>r.score)).toEqual([5600,5600]);
  expect(new Set(both.map(row))).toEqual(new Set(['front','back']));
  for(const supportRow of ['front','back']){
    const part=optimize({...a,supportRow}).results;
    expect(part.map(row)).toEqual([supportRow]);
  }
});

it('两排一起算等于按排独立排名后合并，保留目标模式、锁位和关卡限制',()=>{
  let checked=0;
  for (let i=1;i<=250;i++){
    const a=randomInstance(i);
    if(a.supportRow||a.cells.some(c=>c?.kind==='support'))continue;
    const scores=input=>optimize(input).results.map(r=>r.score);
    const front=scores({...a,supportRow:'front'}),back=scores({...a,supportRow:'back'});
    const expected=[...front,...back].sort((x,y)=>y-x).slice(0,a.topN);
    expect(scores(a),'seed '+i).toEqual(expected);
    expect(rankBondScores(a).scores,'rank '+i).toEqual(expected);
    if(front.length&&back.length)checked++;
  }
  expect(checked).toBeGreaterThan(10);
});
