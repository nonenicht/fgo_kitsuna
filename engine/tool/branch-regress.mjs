// 分支技能（按选自己 / 选别人执行不同子技能）：验证器要给它选目标，试伤要分开记录（SPEC 第 10 节 2026-12-08）。
// 用例：GUNMA 用户口述的打法 1，阿兹拉伊尔 2 技能给领主（选别人：给领主 NP 30%，自己冷却 -2），三回合只放宝具。
// 第三面只有一个敌人，站在 1 号位，攻击目标要写明。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const exe=process.env.KITSUNA_ENGINE;
const args=['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'];
const child=spawn(exe??process.env.DART??'dart',exe?args:['run','bin/kitsuna_engine.dart',...args],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const base=JSON.parse(readFileSync('test/branch/gunma_azrael_branch.json','utf8')).request;
let id=0;
const ask=async req=>{child.stdin.write(JSON.stringify({...base,id:++id,...req})+'\n');return read();};
// 0 领主，1 阿兹拉伊尔，2 奥伯龙
const hintPlan=[
  {wave:1,skills:[{svt:0,skill:0},{svt:0,skill:1},{svt:1,skill:0},{svt:1,skill:1,target:0},{svt:2,skill:0},{svt:2,skill:1,target:0}],nps:[0]},
  {wave:2,skills:[{svt:1,skill:2},{svt:0,skill:2},{mc:2,target:2},{svt:2,skill:1,target:0}],nps:[0,1]},
  {wave:3,skills:[{svt:1,skill:1,target:0},{svt:1,skill:0},{svt:1,skill:2},{svt:2,skill:0},{svt:2,skill:2,target:1}],nps:[0,1],enemyTarget:1},
];
try{
  await read();
  // 试伤：2 技能按分支分开记录，“选别人”的单体效果不算给自己
  if(!process.env.SKIP_PROBE){
  const probe=await ask({mode:'probe',team:[base.team[1]]});
  assert.equal(probe.ok,true,probe.error);
  const s2=probe.profile.effects.filter(e=>e.skill===2);
  assert.deepEqual([...new Set(s2.map(e=>e.branch))].sort(),['other','self']);
  assert.ok(s2.some(e=>e.branch==='other'&&e.type==='gainNp'&&e.v===3000&&e.target==='ptOne'));
  assert.ok(s2.some(e=>e.branch==='self'&&e.type==='gainStar'&&e.v===50));
  assert.equal(probe.profile.self,80);
  assert.equal(probe.profile.target,30);
  // 与实际游戏画像对接，防止导出分支正确但排程用错目标。
  const {settleBranches}=await import('../../src/solver/margins.js');
  const {model,start,cast}=await import('../../src/solver/temporal.js');
  const ctx=model([{},settleBranches(probe.profile),{}]);
  const j=ctx.skills.findIndex(k=>k.owner===1&&k.skill===1);
  for(const target of [0,1,2]){
    const s=start(ctx);s.np=[0,0,0];
    const a=cast(ctx,s,j,target,0);
    assert.deepEqual(a.np,target===0?[30,0,0]:target===2?[0,0,30]:[0,0,0]);
    assert.equal(a.stars,target===1?50:0);
    // 毅力不参与伤害粗估，在完整动作上检查。攻击增益还要进入时序状态。
    const action=ctx.skills[j].actions.find(x=>x.target===target);
    const buffs=action.effects.filter(e=>['guts','upAtk'].includes(e.type));
    assert.deepEqual(buffs.map(e=>e.type).sort(),target===1?[]:['guts','upAtk']);
    assert.ok(buffs.every(e=>e.target==='ptOne'));
    assert.deepEqual(a.active.filter(b=>b.e.type==='upAtk').map(b=>b.target),target===1?[]:[target]);
  }
  }
  // 固定打法在 100% 覆盖下通过：验证器要能把 2 技能给领主
  const pass=await ask({mode:'certifyHands',hintPlan,budgetSeconds:Number(process.env.BUDGET??300)});
  const brief=JSON.stringify({status:pass.status,nodes:pass.nodes,totalNodes:pass.totalNodes,ms:pass.ms,npState:pass.npState,error:pass.error,reason:pass.reason,failed:pass.failedExample});
  assert.equal(pass.status,'pass',brief);
  console.log('分支技能回归通过');
}finally{child.stdin.end();child.kill();}
