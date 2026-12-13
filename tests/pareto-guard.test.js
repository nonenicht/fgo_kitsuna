import { test } from 'vitest';
import assert from 'node:assert/strict';
import {breaksRecast,nextRepair} from '../src/solver/manualPriority.js';
const code={id:970,level:10,effects:[{slot:1,key:'shortenSkill|ptOne',value:2}]};
const np={id:980,level:10,effects:[{slot:0,key:'gainNp|ptOne',value:2000}]};
const cast={svt:1,skill:2,target:2},cut={mc:1,target:1};
const plan=t=>({fixedTurns:t.map(skills=>({skills})),waves:t.map(()=>({np:[1]}))});
const req=(p)=>({plan:p,mysticCode:code});
const f={fixedWeakHand:true,ok:false,kind:'np',failAt:0,actor:1,sims:0,reason:'距满槽还差 16 个百分点'};
const proposal=(t,o=[code,np])=>nextRepair({job:{req:req(plan(t)),result:{}},route:{turns:t.map(()=>({}))},failure:f,outfits:o,codeProfiles:[code,np]});
test('换装会影响两次同一技能之间的减 CD 时仅推迟补 NP 建议，不删除',()=>{
  for(const t of [[[cast],[cut,cast],[]],[[cast,cut],[],[cast]]]){
    assert.ok(breaksRecast(plan(t),code));const r=proposal(t);assert.ok(r.defer);assert.equal(r.kind,'np-code');
    assert.equal(r.req.mysticCode.id,np.id);assert.equal(r.job.result.mysticCode.id,np.id);
    assert.ok(r.req.plan.fixedTurns[0].skills.some(x=>x.mc===0&&x.target===1));
    assert.ok(!r.req.plan.fixedTurns.some(x=>x.skills.some(a=>a.mc===1)));
  }
});
test('其他角色或技能、错误时序、不是减 CD，不推迟',()=>{
  for(const t of [[[cast],[cut],[{...cast,skill:1}]],[[cut],[cast],[cast]],[[cast],[{...cut,target:0}],[cast]],[[cast],[cast],[cut]]]){
    assert.ok(!breaksRecast(plan(t),code));assert.equal(proposal(t).defer,false);
  }
  assert.ok(!breaksRecast(plan([[cast],[cut],[cast]]),np));
});
test('未选的御主礼装不能进建议',()=>{
 assert.equal(proposal([[cast],[],[]],[code]),undefined);
});
