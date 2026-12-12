import {expect,it} from 'vitest';
import {possibleCutTargets} from '../src/solver/cutScreen.js';
import {manualRoute} from '../src/solver/manualBattle.js';
import {fixedPlan} from '../src/solver/verifiedBond.js';
const kit=(cd,cutList=[])=>({complete:true,skills:[0,1,2].map(()=>({cd,ready:0,reload:0})),cutList});
it('保留连锁减冷却及开场尚未转好的技能，合并无法重开的目标',()=>{
  expect(possibleCutTargets([kit(5),kit(4),kit(9)],2)).toEqual([false,true,false]);
  const one={skill:1,to:'one',v:1};
  expect(possibleCutTargets([kit(5),kit(9,[one]),kit(10)],2)).toEqual([true,false,false]);
  expect(possibleCutTargets([kit(99),kit(4,[one]),kit(8)],2)).toEqual([true,true,true]);
  const delayed=kit(10);delayed.skills[0].ready=4;
  expect(possibleCutTargets([kit(9),delayed,kit(9)],2)).toEqual([false,true,false]);
  expect(possibleCutTargets([kit(15),{...kit(8),complete:false},kit(9)],2)).toEqual([true,true,true]);
});
it('保留手填的宝具位置、技能顺序和两次选敌，拒绝同人重复宝具',()=>{
  const step={target:0,skillTarget:1,pattern:[0,-2,0],skills:[{svt:2,skill:1,target:0},{mc:2,target:2}]};
  const route=manualRoute([step]);
  const plan=fixedPlan(route,[1,2,3],[1,2,3],42);
  expect(plan.fixedTurns[0]).toMatchObject(step);
  expect(plan.waves[0].np).toEqual([1]);
  expect(()=>manualRoute([{...step,pattern:[-1,0,-1]}])).toThrow();
});
