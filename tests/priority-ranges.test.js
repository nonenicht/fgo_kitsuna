import {it,expect} from 'vitest';
import {priorityInstance} from './gen.js';
import {bruteForce} from './brute.js';
import {rankBondScores} from '../src/core/optimizer.js';
import {evaluateLayout} from '../src/core/bond.js';
import {prioritySet,buildRankingPolicy} from '../src/solver/rankNominees.js';
it('仅普通三面战斗榜启用，其他模式保持原程序',()=>{
 for(const [o,st] of [[{s:{mode:'target'}},{}],[{bondSettings:{mode:'target'}},{}],[{waves:1},{}],[{onActivity:()=>{}},{}],[{}, {q:{kind:'grand'}}],[{restr:{npcSupport:true}},{}]])expect(buildRankingPolicy(o,st)).toBeNull();
});
it('在前排范围内提名，与独立穷举对照最高分并复核实际六格',()=>{
 let count=0,front=0,rear=0;
 for(let seed=1;seed<=Number(process.env.TIP_SEEDS||300);seed++){
   const input=priorityInstance(seed);
   if(input.grandQuest||input.cells.some(x=>x?.kind==='npc'))continue;
   const b=bruteForce(input),r=rankBondScores(input,{timeLimitMs:30000});
   expect(r.scores[0]??-Infinity,'seed '+seed).toBe(b.best);
   if(!Number.isFinite(b.best))continue;
   count++;
   for(const a of r.examples){
     const lay=evaluateLayout(input,a.layout);
     expect(lay.problems,'seed '+seed).toEqual([]);
     expect(lay.value,'seed '+seed).toBe(a.score);
     if(a.layout.cells.slice(0,3).some(c=>c?.kind==='support'))front++;else rear++;
   }
 }
 expect(count).toBeGreaterThan(0);expect(front).toBeGreaterThan(0);expect(rear).toBeGreaterThan(0);
 console.log('可行样本',count,'助战前排名单',front,'助战后排名单',rear);
},180000);
it('扩展共同成员时不加入重复成员，不突破预算，无可用线索仍按原方法生成',()=>{
 const early=new Map([['11/22/33',100],['33/44/55',95]]);
 const keys=prioritySet({cards:early,top:100},[11,22,33,44,55,66],7);
 expect(keys.length).toBe(7);expect(keys[0]).toEqual([11,22,33]);expect(keys[1]).toEqual([33,44,55]);
 expect(keys.every(x=>new Set(x).size===3)).toBe(true);
 expect(new Set(keys.map(x=>x.toSorted().join('/'))).size).toBe(7);
 expect(prioritySet(null,[11,22,33],3)).toBe(null);
});
