import { test } from 'vitest';
import assert from 'node:assert/strict';
import {proposals} from '../src/solver/repairs.mjs';

function example(){
  const a={svt:0,skill:1,target:0},b={svt:1,skill:0,target:0};
  return {critAll:42,critFocus:25,maxSims:6000,
    waves:[{np:[0]},{np:[1]},{np:[0]}],
    fixedTurns:[[b,a],[{svt:2,skill:0,target:2}],[{...a}]].map((skills,w)=>({
      anyOnly:true,level:'any',skills,pattern:[0,w===1?-2:-1,0],target:0,skillTarget:1,
      cards:[{svt:0,card:0},{np:true,svt:w===1?1:0},{svt:0,card:1}]}))};
}
const cd={ok:false,failAt:2,kind:'state',reason:'第 3 面 第 1 位 技能 2 不可用，剩余 CD 1'};
const np={ok:false,failAt:1,kind:'np',actor:1,reason:'第 2 面开完技能后，前排 2 距满槽还差 5 个百分点'};
const damage={ok:false,failAt:0,kind:'damage',reason:'第 1 面：伤害差 1200'};
const code={effects:[
  {key:'gainNp|ptOne||[]',offense:true,slot:0},
  {key:'addState|ptOne|upAtk:[]:[]|[]',offense:true,slot:1},
  {key:'addState|ptOne|upNpdamage:[]:[]|[]',offense:true,slot:1},
  {key:'gainStar|ptAll||[]',slot:2}
]};

test('换装后无 cuts，保留用过的从者技，先调整次序再调整出手者',()=>{
  const plan=example(),out=proposals({plan,failure:cd,route:{turns:[{cuts:[]},{},{}]}});
  assert.deepEqual(out.map(x=>x.kind),['cd-order','cd-order-np','cd-skip']);
  assert.deepEqual(out[0].plan.fixedTurns[0].skills.slice().reverse(),plan.fixedTurns[0].skills);
  assert.deepEqual(out[1].plan.waves[2].np,[1,0]);
  assert.deepEqual(out[1].plan.fixedTurns[2].pattern,[-2,-1,0]);
  assert.equal(out[2].plan.fixedTurns[2].skills.length,0);
});
test('有 cuts 则按技能索引移动，包括御主技能，不能重复使用',()=>{
  const plan=example(), mc={mc:2,target:0};
  plan.fixedTurns[0].skills[0]=mc;
  const out=proposals({plan,failure:cd,code:{effects:[{key:'shortenSkill|ptOne||[]',slot:2}]},route:{turns:[{cuts:[0]}]}});
  assert.equal(out[0].kind,'cd-order');
  assert.deepEqual(out[0].plan.fixedTurns[0].skills.at(-1),mc);
  assert.ok(out.every(x=>x.kind!=='cd-code'));
});
test('没用过的冷却技能插在重开之前，不凭空改变 CD',()=>{
  const plan=example();
  plan.fixedTurns[0].skills.reverse();
  const out=proposals({plan,failure:cd,code:{effects:[{key:'shortenSkill|ptOne||[]',slot:2}]}});
  assert.equal(out[0].kind,'cd-code');
  assert.deepEqual(out[0].plan.fixedTurns[2].skills,[{mc:2,target:0},...plan.fixedTurns[2].skills]);
});
test('缺 NP 先给缺口人充能，再换掉出手者，不能给封印用充能',()=>{
  const plan=example(),out=proposals({plan,failure:np,code});
  assert.equal(out[0].kind,'np-code');
  assert.deepEqual(out[0].plan.fixedTurns[1].skills.at(-1),{mc:0,target:1});
  assert.deepEqual(out.slice(1).map(x=>x.plan.waves[1].np),[[0],[2]]);
  assert.ok(proposals({plan,failure:{...np,reason:'前排 2 的宝具被封印'},code}).every(x=>x.kind==='np-swap'));
});
test('增伤、星数和首面宝具变更，去掉同一魔术礼装技能的重复效果',()=>{
  const plan=example(),out=proposals({plan,failure:damage,code});
  assert.deepEqual(out[0].plan.fixedTurns[0].skills.slice(2),[{mc:1,target:0},{mc:2,target:0}]);
  assert.deepEqual(out[1].plan.waves[0].np,[1,0]);
  assert.deepEqual(out[2].plan.waves[0].np,[0,1]);
  const stars=proposals({plan,failure:{...damage,reason:'暴击星不足'},code});
  assert.equal(stars[0].kind,'stars-code');
  assert.deepEqual(stars[0].plan.fixedTurns[0].skills.slice(2),[{mc:2,target:0}]);
});
test('原计划、礼装和路线均不可变，输出相互独立，不改变 ANY 和预算',()=>{
  for(const failure of [cd,np,damage])for(const anyOnly of [true,false])for(const outfit of [undefined,code]){
    const plan=example();
    if(!anyOnly)for(const t of plan.fixedTurns)delete t.anyOnly;
    const args={plan,failure,code:outfit,route:{turns:[{cuts:[0]}]}},save=structuredClone(args);
    const out=proposals(args);
    assert.ok(out.length>0&&out.length<=3);
    assert.equal(new Set([plan,...out.map(x=>x.plan)].map(p=>JSON.stringify(p))).size,out.length+1);
    for(const {plan:p} of out){
      assert.deepEqual(p.fixedTurns.map(t=>t.anyOnly),plan.fixedTurns.map(t=>t.anyOnly));
      for(const k of ['critAll','critFocus','maxSims'])assert.equal(p[k],plan[k]);
      p.fixedTurns[0].skills[0].target=19;
      p.waves[0].np.push(19);
      assert.ok(out.every(x=>x.plan===p||x.plan.waves[0].np.length<=2));
      p.waves[0].np.pop();
    }
    assert.deepEqual(args,save);
  }
});
test('完成、预算耗尽、取消、无信息、缺少计划或无法定位技能时不建议',()=>{
  for(const failure of [undefined,{...damage,ok:true},{...damage,budget:true},{...cd,cancelled:true},
    {...damage,failAt:3},{...cd,reason:'第 3 面 第 2 位 技能 3 不可用，剩余 CD 2'}, {failAt:1,kind:'unknown'}])
    assert.deepEqual(proposals({plan:example(),failure}),[]);
  assert.deepEqual(proposals({failure:damage}),[]);
});
