// 在 engine 目录中运行，使用已有的剑冠数据。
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
const ask=async request=>{
  child.stdin.write(JSON.stringify({...base,options:{hands:true},...request})+'\n');
  return await read();
};
try {
  const ready=await read();
  assert.equal(ready.rearTeam,1);
  assert.equal(ready.traceHands,1);
  const catalog=await ask({mode:'rearCatalog',team:undefined});
  assert.equal(catalog.ok,true,catalog.error);
  assert.match(catalog.questDigest,/^[a-f0-9]{64}$/);
  // 固定前排战斗。后排只影响 Cost 和羁绊，不再把后排被动叠到前排。
  assert.equal(catalog.frontOnly,true);
  assert.equal(catalog.allRear,false);
  assert.equal(catalog.questReadsRear,false);
  assert.deepEqual(catalog.directCes,[]);
  assert.deepEqual(catalog.directServants,[]);
  const hint=await ask({mode:'verify',quick:true});
  const result=await ask({mode:'certifyHands',hintPlan:hint.plan});
  assert.equal(result.status,'pass',result.error??result.reason);
  const strategy=result.strategy;
  const standby={svtId:100100,lv:90,limitCount:4,skillLvs:[10,10,10]};
  const team=[...base.team.slice(0,3),standby,null,null];
  const normal=await ask({mode:'replayHands',team,strategy});
  assert.equal(normal.status,'pass',normal.error);
  assert.equal(normal.replayVerified,true);
  assert.deepEqual(normal.trace,result.trace);
  team[3]={...standby,ce:{id:9401310,lv:1,limitBreak:true}};
  const withCe=await ask({mode:'replayHands',team,strategy});
  assert.equal(withCe.status,'pass',withCe.error);
  const hp=r=>r.trace[0].start.allies.map(x=>x.hp);
  console.log('后排理想の王聖 HP',hp(normal),hp(withCe));
  assert.deepEqual(hp(withCe),hp(normal));
  assert.deepEqual(withCe.trace,normal.trace);
  const path=await ask({mode:'traceHands',team,strategy,branchIndices:[1]});
  assert.equal(path.pathVerified,true,path.error);
  assert.equal(path.replayVerified,false);
  const turn=path.trace[0];
  assert.equal(turn.branchIndex,1);
  assert.ok(turn.cleared&&turn.attacks.some(x=>x.targets.some(t=>t.damage>0)));
  console.log('剑冠',turn.attacks.map(x=>[x.attacker,x.damage,x.attackNp,x.star]));
  assert.equal((await ask({mode:'traceHands',team,strategy,branchIndices:[99999]})).status,'unknown');
  const ignored=await ask({mode:'replayHands',strategy,team:team.map((x,i)=>i===3?{...x,commandCodes:[999999999]}:x)});
  assert.equal(ignored.status,'pass');
  assert.deepEqual(ignored.trace,normal.trace);
  const invalid=await ask({mode:'replayHands',strategy,team:team.map((x,i)=>i===0?{...x,commandCodes:[999999999]}:x)});
  assert.equal(invalid.ok,false);
  assert.match(invalid.error,/未知纹章/);
} finally { child.stdin.end();child.kill(); }

