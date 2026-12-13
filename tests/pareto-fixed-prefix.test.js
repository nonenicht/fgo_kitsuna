import { test } from 'vitest';
import assert from 'node:assert/strict';
import {fixedPrefix} from '../src/solver/fixed-prefix.mjs';
const request=()=>({mode:'planCheck',quest:{id:10},team:[{id:1},{id:2},{id:3,support:true}],
 mysticCode:{id:7},options:{critAll:42},plan:{waves:[0,1,2].map(i=>({np:[i]})),
 fixedTurns:[0,1,2].map(i=>({skills:[{svt:i,skill:1,target:i}],target:1,pattern:[-1-i,0,0]})),maxSims:6000}});
function failure(i=1){
 return {ok:true,plan:{fixedWeakHand:true,ok:false,failAt:i,kind:'damage',sims:9,
 waves:Array.from({length:i+1},(_,wave)=>({wave,skills:[]})),
 reason:'第 '+(i+1)+' 面未证明全部手牌可清场（目标、伤害或跨面状态）'}};
}
test('只改变失败面之后的宝具出手者、顺序或技能时复用失败前缀',async()=>{
 const c=fixedPrefix(),q=request();
 await c.ask(q,()=>failure());q.plan.fixedTurns[2].skills=[];q.plan.waves[2].np=[2,0];
 const r=await c.ask(q,()=>assert.fail());
 assert.equal(r.prefixOnly,true);assert.equal(r.plan.ok,false);assert.equal(r.plan.proof,undefined);
});
test('队伍、御主礼装、选项和失败面及之前的输入变化时重新核验',async()=>{
 const c=fixedPrefix();
 await c.ask(request(),()=>failure());
 for(const f of [q=>q.quest.id++,q=>q.team[0].ce=6,q=>q.team[2].support=false,q=>q.mysticCode.id++,q=>q.options.critAll--,
 q=>q.plan.fixedTurns[1].pattern.reverse(),q=>q.plan.fixedTurns[1].skills[0].target=0,q=>q.plan.waves[0].np=[0,1],q=>q.plan.waves[1].np=[2],
 q=>q.plan.maxSims++,q=>q.plan.fixedTurns[0].target=0,q=>q.mode='planSearch',q=>q.plan.force=true]){
   const q=request();f(q);
   assert.deepEqual(await c.ask(q,()=>({ok:true})),{ok:true});
 }
});
test('末面失败、超时和不完整结果均不复用',async()=>{
 for(const f of [r=>r.ok=false,r=>r.plan.ok=true,r=>r.plan.budget=true,r=>r.plan.forced=true,r=>r.plan.sims=6000,r=>r.plan.cancelled=true,
 r=>r.plan.reason='未找到',r=>r.plan.kind='unknown',r=>r.plan.waves.pop(),r=>r.plan=failure(2).plan]){
   const r=failure(),c=fixedPrefix();f(r);await c.ask(request(),()=>r);
   assert.deepEqual(await c.ask(request(),()=>({ok:true})),{ok:true});
 }
});
