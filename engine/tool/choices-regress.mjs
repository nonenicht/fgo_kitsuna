// 合成高加成仅用于隔离技能按钮、宝具类型选择和重放合法性。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const exe=process.env.KITSUNA_ENGINE;
const args=['--serve',process.env.KITSUNA_DATA??'D:/dev/chaldea-data/dist',process.env.KITSUNA_CACHE??'D:/dev/engine-cache'];
const child=spawn(exe??process.env.DART??'dart',exe?args:['run','bin/kitsuna_engine.dart',...args],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const base=JSON.parse(readFileSync('test/cases/grand_saber_medusa.json','utf8')).request;
base.team[0].ce={id:9400340,lv:100,limitBreak:true};
for(const [i,svtId] of [[1,204900],[2,1100900]])base.team[i]={svtId,lv:90,limitCount:4,skillLvs:[10,10,10]};
base.options={hands:true,extraBuffs:{105600:{atk:1000,power:1000,card:1000}}};
const ask=async req=>{child.stdin.write(JSON.stringify({...base,...req})+'\n');return read();};
try{
  await read();
  const skills=[{svt:1,skill:2,choice:1},{svt:2,skill:1,tdChoice:1}];
  const hintPlan=[{wave:1,skills,nps:[0]}];
  const pass=await ask({mode:'certifyHands',hintPlan});
  assert.equal(pass.status,'pass',pass.error??pass.reason);
  assert.deepEqual(pass.strategy.branches[0].skills,skills);
  for(const [index,key] of [[0,'choice'],[1,'tdChoice']]){
    const strategy=structuredClone(pass.strategy);
    strategy.branches[0].skills[index][key]=999;
    const r=await ask({mode:'replayHands',strategy});
    assert.equal(r.status,'unknown');
  }
  console.log('技能按钮和宝具类型选择回归通过');
}finally{child.stdin.end();child.kill();}

