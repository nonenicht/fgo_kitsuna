import {it,expect} from 'vitest';
import {AUDIT_MODEL,coverageLabel,safeSummary,verifyPlaybook} from '../src/solver/playbook-verify.js';
const good={auditModel:AUDIT_MODEL,looseCount:0,coveragePercent:100,coverageFraction:['1','1']};
it('拒绝旧审核、未核准的自由出卡，以及低于所选门槛的简表',()=>{
  expect(safeSummary(good)).toBe(true);
  expect(safeSummary({...good,auditModel:undefined})).toBe(false);
  expect(safeSummary({...good,looseCount:1})).toBe(false);
  const partial={...good,coveragePercent:95,coverageFraction:['19','20']};
  expect(safeSummary(partial,95)).toBe(true);
  expect(safeSummary(partial,100)).toBe(false);
  expect(safeSummary({...good,coverageFraction:null})).toBe(false);
});
it('浮点数已舍入成 100 时，按精确分数判断和显示',()=>{
  const f=['99999999999999999999','100000000000000000000'];
  expect(coverageLabel(f)).toBe('99.9%');
  expect(safeSummary({...good,coverageFraction:f})).toBe(false);
  expect(coverageLabel(['3','3'])).toBe('100%');
});
it('两面分别少回收 10 NP 都能过，叠加后失败，禁止把独立重放当成可组合证明',async()=>{
  const pass=(a,b)=>90+a+b>=100;
  expect([pass(10,10),pass(0,10),pass(10,0),pass(0,0)]).toEqual([true,true,true,false]);
  const strategy={wave:1,totalWays:1,cardTypes:Array(15).fill(1),branches:[
    {hand:[0,1,2,3,4],ways:1,skills:[],cards:[{np:0},{np:1},{np:2}]}]};
  let calls=0;
  const engine={request:async q=>{
    calls++;
    expect(q.equivSeconds).toBe(0);
    return {ok:true,status:'audit',...good,failures:[],failureCount:0,branchInfo:{},equivalence:{widenedBranches:calls===2?1:0}};
  }};
  await expect(verifyPlaybook({strategy,request:{equivSeconds:120},engine})).rejects.toThrow('后继状态不同');
  expect(calls).toBe(2);
});
