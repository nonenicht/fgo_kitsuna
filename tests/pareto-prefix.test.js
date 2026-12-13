import { test } from 'vitest';
import assert from 'node:assert/strict';
import {prefixCache} from '../src/solver/prefix.mjs';
import {alternateAsk} from '../src/solver/manualPriority.js';
const moves=[{svt:1,skill:0,target:2},{mc:1,target:1},{svt:0,skill:2,target:0}];
function req(){
  return structuredClone({mode:'planCheck',quest:{id:1,phase:1},team:[{id:4},{id:2},{id:8}],
    mysticCode:{id:1,level:10},options:{critFocus:25},plan:{maxSims:5000,repairMulti:true,
      waves:[{np:[0]},{np:[1]},{np:[2]}],
      fixedTurns:[{skills:moves,target:2,skillTarget:1,pattern:[-1,0,0]},{skills:[],target:1},{skills:[],target:0}]}});
}
const fail=(kind='np',mods={})=>({ok:true,plan:{fixedWeakHand:true,failAt:0,kind:kind==='np'?'np':'state',ok:false,sims:0,
  waves:[{wave:0,skills:moves.slice(0,kind==='np'?3:kind==='mc'?1:2)}],
  ...(kind==='np'?{actor:0,reason:'第 1 面开完技能后，前排 1（X） 当前 NP 88.90%，距满槽还差 11.10 个百分点。'}:
    {reason:kind==='mc'?'第 1 面 御主 技能 2 不可用，剩余 CD 1':'第 1 面 第 1 位 技能 3 不可用，剩余 CD 5'}),
  ...mods}});
const never=()=>assert.fail('命中失败前缀后不应重新请求引擎');
const other=()=>({ok:true,plan:{ok:false,kind:'damage'}});
test('后续分工改变但首面仍有同一名从者缺 NP 时只返回失败提示',async()=>{
  const p=prefixCache(),q=req();
  await p.ask(q,()=>fail());
  const alt=req();alt.plan.waves[1].np=[1,2];alt.plan.fixedTurns[2].skills=[moves[0]];
  const first=await p.ask(alt,never);
  assert(first.prefixOnly&&first.plan.prefixOnly&&first.plan.ok===false&&!first.plan.proof);
  assert.equal(first.plan.actor,0);
  first.plan.actor=1;
  alt.plan.waves[0].np=[2,0];alt.plan.fixedTurns[0].pattern=[-3,-1,0];
  assert.equal((await p.ask(alt,never)).plan.actor,0);
  for(const allocation of [[1],[],[0,0]]){
    alt.plan.waves[0].np=allocation;assert.deepEqual(await p.ask(alt,other),other());
  }
  assert.equal(p.stats.np,2);
});
test('冷却失败必须匹配准确技能，发生在宝具出手之前',async()=>{
  for(const k of ['mc','svt']){
    const p=prefixCache(),q=req();await p.ask(q,()=>fail(k));
    q.plan.waves[0].np=[];
    const r=await p.ask(q,never);
    assert.equal(r.plan.kind,'state');assert.equal(r.plan.reason,fail(k).plan.reason);
    assert.equal(p.stats.cd,1);
  }
});
test('首面或其他输入发生变化时交给引擎重新核验',async()=>{
  const p=prefixCache();await p.ask(req(),()=>fail());
  for(const change of [
    q=>q.team[0].id++,q=>q.quest.phase++,q=>q.mysticCode.level--,q=>q.mysticCode.id++,q=>q.options.critFocus++,
    q=>q.mode='planSearch',q=>q.plan.force=true,q=>q.plan.traits=true,q=>q.plan.maxSims++,
    q=>q.plan.fixedTurns[0].target--,q=>q.plan.fixedTurns[0].skillTarget++,q=>q.plan.fixedTurns[0].skills.reverse(),
    q=>q.plan.fixedTurns[0].skills[0].target--,q=>q.plan.fixedTurns[0].skills[1].mc++,q=>q.plan.fixedTurns.pop(),
    q=>q.plan.fixedTurns[0].skills.pop(),q=>q.plan.fixedTurns[0].skills[2].skill--]){
    const q=req();change(q);assert.deepEqual(await p.ask(q,other),other());
  }
  assert.equal(p.stats.hits,0);
});
test('不复用超额、阶段不明、非冷却状态、伤害、强制和推断结果',async()=>{
  const bad=[{...fail(),ok:false},{...fail(),timeout:true},fail('np',{kind:'damage'}),fail('np',{actor:1}),
    fail('np',{failAt:1}),fail('np',{sims:1}),fail('np',{fixedWeakHand:false}),
    fail('np',{waves:[{wave:0,skills:[]}] }),fail('np',{waves:[]}),
    fail('np',{reason:'第 1 面开完技能后，前排 1（X） 的宝具被封印。'}),
    fail('np',{reason:'第 1 面开完技能后，前排 1（X） 当前 NP 100%，距满槽还差 0 个百分点。'}),
    fail('svt',{reason:'第 1 面 第 1 位 技能 3 不可用，剩余 CD 0'}),
    fail('svt',{reason:'第 1 面 第 2 位 技能 3 不可用，剩余 CD 5'}),
    ...['unknown','aborted','budget','timeout','cancelled','unsupported','forced','candidate','prefixOnly','error'].map(k=>fail('np',{[k]:true}))];
  for(const response of bad){
    const p=prefixCache();await p.ask(req(),()=>response);
    assert.deepEqual(await p.ask(req(),other),other());assert.equal(p.stats.stored,0);
  }
});
test('修改请求或原回复不会产生伪命中',async()=>{
  const p=prefixCache();await p.ask(req(),q=>{q.plan.fixedTurns[0].target=0;return fail()});
  assert.equal(p.stats.stored,0);
  await assert.rejects(p.ask(req(),()=>Promise.reject(Error('cancelled'))),/cancelled/);
  assert.equal(p.stats.stored,0);
  const x=fail();
  await p.ask(req(),()=>x);x.plan.actor=1;
  assert.equal((await p.ask(req(),never)).plan.actor,0);
  assert.deepEqual(await prefixCache().ask(req(),other),other());
});

test('同轮换手可复用首面充能失败，但新一轮核验必须重新请求',async()=>{
  let calls=0;
  const execute=async()=>{calls++;return fail()};
  const check=alternateAsk(execute);
  await check(req());
  const alt=req();
  alt.plan.waves[0].np=[2,0];
  alt.plan.fixedTurns[0].pattern=[-3,-1,0];
  const r=await check(alt);
  assert.equal(r.plan.prefixOnly,true);
  assert.equal(calls,1);
  await alternateAsk(execute)(alt);
  assert.equal(calls,2);
});
