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
  let cursor,total=0,ms=0,sawReplay=false,pass;
  for(let i=0;i<250;i++){
    const r=await ask({mode:'certifyHands',hintPlan:hint.plan,cursor,budgetSeconds:4,...(i===0?{maxNodes:1}:{})});
    ms+=r.ms;
    if(r.status==='pass'){pass=r;break;}
    assert.equal(r.status,'pending',r.error??r.reason);
    assert.ok(r.totalNodes>total,'切片未前进');
    total=r.totalNodes;cursor=r.cursor;sawReplay||=!!cursor.frame.final;
  }
  assert.equal(pass?.replayVerified,true);
  assert.deepEqual(pass.coverageFraction,['1','1']);
  const audit=await ask({mode:'replayHands',strategy:pass.strategy});
  assert.equal(audit.status,'pass',audit.error);
  assert.equal(audit.trace.length,3);
  assert.deepEqual(audit.trace,pass.trace);
  assert.equal(new Set(audit.trace.flatMap(x=>x.actualHand)).size,15);
  const path=await ask({mode:'traceHands',strategy:pass.strategy,branchIndices:audit.trace.map(x=>x.branchIndex)});
  assert.equal(path.pathVerified,true,path.error);
  assert.equal(path.replayVerified,false);
  assert.deepEqual(path.trace,audit.trace);
  console.log('整场证明通过',ms,'ms',pass.totalNodes,'节点，跨片重放',sawReplay,'独立审计',audit.ms,'ms');
}finally{child.stdin.end();child.kill();}

