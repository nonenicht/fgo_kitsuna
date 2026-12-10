// 可选参数为含 quest/team/mysticCode/options 的本地请求文件。永远不使用文件中的提示打法。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const exe=process.env.KITSUNA_ENGINE;
const args=['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'];
const child=spawn(exe??process.env.DART??'dart',exe?args:['run','bin/kitsuna_engine.dart',...args],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const team=[2800100,2801100,2800900].map(svtId=>({
  svtId,lv:120,limitCount:4,tdLv:5,skillLvs:[10,10,10],appendLvs:[0,10,0,0,0],atkFou:2000,
  ce:{id:9400340,lv:100,limitBreak:true},classBoard:'full',
}));
const input=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')):
  {quest:{id:94139009,phase:1},team,mysticCode:{id:1,level:10},options:{hands:true,
    extraBuffs:Object.fromEntries(team.map(s=>[s.svtId,{atk:1000,power:1000}]))}};
const ask=async req=>{
  const {quest,team,mysticCode,options}=input;
  child.stdin.write(JSON.stringify({quest,team,mysticCode,options,...req})+'\n');
  const r=await read();assert.equal(r.ok,true,r.error);return r;
};
try {
  assert.equal((await read()).suggestWaves,1);
  const hint=await ask({mode:'suggestWaves',waveActors:[0,1,2],budgetSeconds:4});
  assert.equal(hint.status,'hint',JSON.stringify(hint));
  assert.equal(hint.replayVerified,false);
  assert.equal(hint.plan.length,3);
  assert.equal(hint.examples.length,1+hint.alternatives.length);
  assert.ok(hint.examples[0].length===3&&hint.examples[0].every(cards=>cards.length===3));
  console.log('逐面建议',hint.ms,'ms',JSON.stringify(hint.plan));
  input.options.simpleRules=true;input.options.coverage=100;
  let cursor,pass,total=0;
  for(let i=0;i<60;i++){
    const r=await ask({mode:'certifyHands',hintPlan:hint.plan,cursor,budgetSeconds:3});
    total+=r.ms;
    if(r.status==='pass'){pass=r;break}
    assert.equal(r.status,'pending',JSON.stringify(r).slice(0,400));cursor=r.cursor;
  }
  assert.equal(pass?.strategy.model,'simple-1');assert.equal(pass.replayVerified,true);
  assert.deepEqual(pass.coverageFraction,['1','1']);
  console.log('三面跨片审核通过',total,pass.handIndependent);
  const replay=strategy=>ask({mode:'replayHands',strategy});
  assert.equal((await replay(pass.strategy)).status,'pass');
  const bad=structuredClone(pass.strategy);
  const last=Object.values(bad.program).filter(x=>x.cards).at(-1);
  last.cards[1]={svt:0,card:1};
  assert.notEqual((await replay(bad)).status,'pass');
  last.cards[1]={svt:0};
  assert.notEqual((await replay(bad)).status,'pass');
  const q=await ask({mode:'proveHands',budgetSeconds:0.01});
  assert.equal(q.status,'pending',JSON.stringify(q).slice(0,200));
  const q2=await ask({mode:'proveHands',budgetSeconds:0.02,cursor:q.cursor});
  assert.notEqual(q2.status,'exhausted');assert.notEqual(q2.status,'unknown',q2.error);
  console.log('拒绝物理卡和不可保证的指定从者，精确搜索断点可继续');
}finally{child.stdin.end();child.kill()}
