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

  const weak=team.map(x=>({...x,lv:1,atkFou:0,appendLvs:[],ce:null,classBoard:null}));
  const options={hands:true,coverage:100,simpleRules:true,simpleOnly:true};
  const q={team:weak,options,mode:'suggestWaves',waveActors:[0,1,2],scriptsOnly:true,schedules:[{steps:[]}],budgetSeconds:8};
  if(!process.argv[2]){
    const clear=await ask({...q,team,options:input.options,scriptsOnly:false,schedules:[],budgetSeconds:15});
    assert.equal(clear.status,'hint');
    assert.equal(clear.margins.length,clear.plan.length);
    for(const x of clear.margins){
      assert.ok(x.hp.some(h=>h>0)&&x.damage.some(d=>d>0));
      assert.ok(x.npBefore.length&&x.npBefore[0]>=100);
    }
  }
  const np=await ask(q);
  console.log('NP',JSON.stringify(np.obstacle));
  assert.equal(np.obstacle.reason,'np');assert.ok(np.obstacle.gap>0);
  assert.equal(np.obstacle.cooldowns.length,3);
  const charged=weak.map((x,i)=>({...x,ce:team[i].ce}));
  const dmg=await ask({...q,team:charged});
  console.log('HP',JSON.stringify(dmg.obstacle));
  const hintPlan=[0,1,2].map((i)=>({wave:i+1,skills:[],nps:[i],enemyTarget:[0,2,1][i]}));
  const check={mode:'certifyHands',team:charged,options,fastCertificateOnly:true,hintPlan,budgetSeconds:15};
  const a=await ask(check);
  console.log('S1',JSON.stringify(a).slice(0,1200));
  assert.ok(dmg.obstacle.remainingHp.some(h=>h>0));
  for(const sample of [dmg.obstacle,a.failedExample.at(-1).shortfall]){
    assert.ok(sample.hits.some(h=>h.np&&h.damage>0));
    assert.ok(sample.hits.every(h=>[h.actor,h.enemy,h.atk,h.card,h.power].every(Number.isFinite)));
  }
  if(!process.argv[2]){
    const boosted=await ask({...q,team:charged,schedules:[{steps:[{wave:1,owner:null,skill:1,target:0}]}]});
    const row=boosted.obstacle;
    assert.ok(row.masters.some(m=>m.mc===1&&m.target===0&&m.wave===1));
    assert.ok(row.hits.some(h=>h.actor===0&&h.atk>1000));
  }
  assert.equal(a.candidateFailed,true);
  assert.ok(a.failedExample.at(-1).shortfall.remainingHp.some(h=>h>0));
  {
    const b=await ask({...check,examplesToChallenge:[a.failedExample]});
    assert.equal(b.candidateFailed,true);assert.equal(b.screened,true);
    console.log('复用反例',b.nodes,b.ms);
    // 旧反例只提供试牌顺序。换配置后同样的手牌可以通过，仍须独立复核。
    const strong=await ask({...check,team,options:{...input.options,...options},examplesToChallenge:[a.failedExample],budgetSeconds:90});
    assert.equal(strong.status,'pass',JSON.stringify(strong).slice(0,1600));
    assert.equal(strong.replayVerified,true);
    assert.equal(strong.coveragePercent,100);
    console.log('换配置后同一反例不能排除通解',strong.ms);
  }
}finally{child.stdin.end();child.kill()}
