// 隔离战斗规则的测试，借用剑冠单敌人场景，刻意不校验出击职阶。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const child=spawn(process.env.KITSUNA_ENGINE??'D:/dev/kitsuna-engine.exe',
  ['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'],
  {stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const base=JSON.parse(readFileSync('test/cases/grand_saber_medusa.json','utf8')).request;
const fox={svtId:604200,lv:90,skillLvs:[10,10,10]};
const team=[base.team[0],fox,{...fox,support:true}];
const options={hands:true,extraBuffs:{105600:{atk:500,power:500}}};
const ask=async request=>{
  child.stdin.write(JSON.stringify({...base,team,mysticCode:{id:40,level:10},options,...request})+'\n');
  return await read();
};
try{
  const ready=await read();
  assert.equal(ready.repeatSkills,1);
  assert.equal(ready.pointBuffs,1);
  const move={svt:0,skill:1};
  const skills=[move,{svt:1,skill:0,target:0},{svt:2,skill:0,target:0},{mc:2,target:0},move];
  const hintPlan=[{wave:1,skills,nps:[0],enemyTarget:1}];
  const r=await ask({mode:'certifyHands',hintPlan});
  assert.equal(r.status,'pass',JSON.stringify({error:r.error,reason:r.reason,status:r.status}));
  const cd=r.trace[0].skills.map(x=>x.after.allies[0].cd[1]);
  console.log('美杜莎二技能连续冷却',cd);
  assert.equal(cd[3],0);
  assert.ok(cd[0]>0&&cd[4]>0);
  const audit=await ask({mode:'replayHands',strategy:r.strategy});
  assert.equal(audit.replayVerified,true,audit.error);
  const bad=structuredClone(r.strategy);
  bad.branches[0].skills.splice(1,3);
  assert.notEqual((await ask({mode:'replayHands',strategy:bad})).status,'pass');
  assert.equal((await ask({mode:'boundNp',options:{hands:true}})).status,'unknown');
  assert.equal((await ask({mode:'boundNp',options:{hands:true,pointBuffs:{1:99999999}}})).ok,false);
}finally{child.stdin.end();child.kill();}

