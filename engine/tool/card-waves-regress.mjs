// 在 engine 下运行。固定公开关卡和合成培养只用于回归。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

const exe = process.env.KITSUNA_ENGINE;
const args = ['--serve', process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist', process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache'];
// 仅复制公开关卡到临时目录。构造精确边界和短后缀，不写共享缓存。
const dir=mkdtempSync(join(tmpdir(),'kitsuna-card-'));
const source=()=>{for(const name of readdirSync(args[2])){
  const path=join(args[2],name),stat=statSync(path);
  if(!stat.isFile()||stat.size>30000000)continue;
  try{const x=JSON.parse(readFileSync(path));if(x.id===94090209&&x.phase===1&&x.stages?.length===3)return x}catch{}
}throw Error('需要本地关卡 94090209 phase 1')};
const original=source();
for(const [id,hp] of [[99000001,100000],[99000002,100001],[99000003,100000]]){
  const q=structuredClone(original);q.id=id;
  if(id===99000003)q.stages=[q.stages[1],q.stages[0],q.stages[2]];
  else q.stages=q.stages.slice(0,2);
  q.stages.forEach((s,i)=>{s.wave=i+1;for(const e of s.enemies)e.wave=i+1});
  q.stages[id===99000003?1:0].enemies[0].hp=hp;
  writeFileSync(join(dir,id+'_1.json'),JSON.stringify(q));
}
const child = spawn(exe ?? process.env.DART ?? 'dart', exe ? args : ['run','bin/kitsuna_engine.dart',...args],
  {stdio:['pipe','pipe','inherit'],env:{...process.env,KITSUNA_QUEST_CACHE:dir}});
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read = async () => JSON.parse((await lines.next()).value);
const base = JSON.parse(readFileSync('test/cases/grand_saber_medusa.json','utf8')).request;
const options = {hands:true, coverage:100};
let id = 0;
async function ask(request) {
  child.stdin.write(JSON.stringify({...base,options,...request,id:++id})+'\n');
  const result = await read();
  assert.equal(result.id,id);
  return result;
}
const replay = (strategy,coverage=100) => ask({mode:'replayHands',strategy,options:{...options,coverage}});
try {
  assert.equal((await read()).proveHands,1);
  // 合成强制五张的正例。人为提高伤害以隔离发牌逻辑，不用于账号实测。
  const team=structuredClone(base.team);
  team[1]={svtId:2300900,limitCount:4,lv:120,tdLv:5,skillLvs:[10,10,10],
    ce:{id:9400340,lv:100,limitBreak:true}};
  const settings={team,mysticCode:{id:30,level:10},options:{hands:true,
    extraBuffs:{2300900:{atk:1000,power:1000,card:1000},105600:{atk:1000,power:1000}}}};

  settings.options={...settings.options,coverage:100,simpleOnly:true,simpleRules:true};
  const query={...settings,mode:'suggestWaves',waveActors:[1],cardWaves:[1],budgetSeconds:6};

  const probe=await ask({...settings,mode:'probe'});
  assert.ok(probe.profile.faces[0].some(c=>c.critical&&c.damage>0));
  assert.ok(probe.profile.faces[0].some(c=>!c.critical&&c.damage>0));
  const forced=await ask(query);
  assert.equal(forced.status,'hint',JSON.stringify(forced).slice(0,300));
  const row=forced.plan[0];
  assert.deepEqual(row.nps,[]);
  assert.equal(new Set(row.fixedCards.map(c=>c.lockedSlot)).size,3);
  const cert=await ask({...settings,mode:'certifyHands',hintPlan:forced.plan,budgetSeconds:12});
  assert.equal(cert.status,'pass',JSON.stringify(cert).slice(0,300));
  assert.equal(cert.replayVerified,true);
  assert.deepEqual(cert.coverageFraction,['1','1']);
  const check=program=>ask({...settings,mode:'replayHands',strategy:{...cert.strategy,program},budgetSeconds:12});
  assert.equal((await check(cert.strategy.program)).status,'pass');
  const bad=structuredClone(cert.strategy.program);
  const attack=Object.values(bad).find(x=>x.cards);
  attack.cards[1]=attack.cards[0];
  assert.notEqual((await check(bad)).status,'pass');
  assert.notEqual((await check({'1:0':{cards:[{},{},{}],enemy:row.enemyTarget,lane:0}})).status,'pass');
  console.log('PASS forced-only final, exact slots, independent replay and invalid actions');
  const actors=[2800100,2801100,2800900].map(svtId=>({svtId,lv:120,limitCount:4,tdLv:5,skillLvs:[10,10,10],
    appendLvs:[0,10,0,0,0],atkFou:2000,ce:{id:9400340,lv:100,limitBreak:true},classBoard:'full'}));
  const q={team:actors,mysticCode:{id:1,level:10},options:{...settings.options,
    extraBuffs:Object.fromEntries(actors.map(s=>[s.svtId,{atk:1000,power:1000}]))}};
  const trial=(id,cardWaves)=>ask({...q,quest:{id,phase:1},mode:'suggestWaves',cardWaves,waveActors:[0,1,2],
    schedules:[{steps:[]}],scriptsOnly:true,budgetSeconds:6});
  for(const [id,w] of [[94081910,1],[94081910,2],[94139009,1],[94090209,3]]){
    const r=await trial(id,[w]);assert.equal(r.status,'notFound',JSON.stringify(r).slice(0,180));
  }
  const quest={id:94090209,phase:1};
  // 不锁卡的只出卡面必须任意三张都暴击（用户 2026-12-09）：出卡时星数要达到全体暴击门槛。
  // 这支队伍没人给星，默认 42 星门槛下必须找不到，原因是“普通卡面条件”。
  const noStars=await trial(quest.id,[1]);
  assert.equal(noStars.status,'notFound',JSON.stringify(noStars).slice(0,250));
  assert.equal(noStars.obstacle?.reason,'cardRequirement');
  // 以下把全体暴击门槛设为 0（出卡时 0 星即全部暴击），检查自然牌全暴击时的正例、证明和零回收合并。
  q.options={...q.options,critAll:0,critFocus:0};
  const natural=await trial(quest.id,[1]);
  assert.equal(natural.status,'hint',JSON.stringify(natural).slice(0,250));
  assert.deepEqual(natural.plan[0].nps,[]);
  assert.ok(!natural.plan[0].fixedCards);
  // 真实三面长例只测断点推进，不把 pending 当成覆盖证明。
  let slow;
  for(let i=0;i<2;i++){
    const prev=slow?.totalNodes??0;
    slow=await ask({...q,quest,mode:'certifyHands',hintPlan:natural.plan,budgetSeconds:1,cursor:slow?.cursor});
    assert.ok(['pending','pass'].includes(slow.status),JSON.stringify(slow).slice(0,200));
    if(slow.status==='pass')break;
    assert.ok(slow.totalNodes>prev&&!slow.replayVerified);
  }
  console.log('three-wave',slow.status,slow.totalNodes);
  const second=await trial(99000003,[2]);
  assert.equal(second.status,'hint',JSON.stringify(second).slice(0,250));
  assert.deepEqual(second.plan[1].nps,[]);
  const short=await trial(99000001,[1]);
  assert.equal(short.status,'hint',JSON.stringify(short).slice(0,250));
  assert.equal((await trial(99000002,[1])).status,'notFound');
  // 第二面选择三宝具，缩小后缀。第一面仍须验证所有任意三张。

  const hintPlan=short.plan.map((w,i)=>i?{...w,nps:[1,0,2],cardPattern:[1,0,2]}:w);
  // 同一角色，只有真正开了跨面次数技能才应分开验证后续。
  const special=structuredClone(q);
  special.team[0].svtId=103300;
  special.options.extraBuffs[103300]={atk:1000,power:1000};
  for(const active of [false,true]){
    const plan=structuredClone(hintPlan);
    plan[0].skills=active?[{svt:0,skill:0}]:[];
    const check=await ask({...special,quest:{id:99000001,phase:1},mode:'certifyHands',hintPlan:plan,budgetSeconds:3,fastCertificateOnly:true});
    console.log('limited',active,check.status,check.cardReview,check.reason);
    assert.ok(check.cardReview);
    assert.equal(check.cardReview.risks.some(x=>x.includes('103300')),active);
    assert.equal((check.cardReview.other??0)>0,active);
  }
  let r,ms=0;
  for(let i=0;i<80;i++){
    r=await ask({...q,quest:{id:99000001,phase:1},mode:'certifyHands',hintPlan,budgetSeconds:8,fastCertificateOnly:true,cursor:r?.cursor});
    ms+=r.ms;console.log('natural',r.status,r.totalNodes,ms,r.cardReview);
    if(r.status!=='pending')break;
  }
  assert.equal(r.status,'pass',JSON.stringify(r).slice(0,300));
  assert.equal(r.replayVerified,true);
  assert.deepEqual(r.coverageFraction,['1','1']);
  assert.equal(r.zeroCardIncome,true);
  assert.equal(r.strategy.zeroCardIncome,true);
  assert.ok(r.modelWaves['1'].actions>1);
  assert.equal(r.modelWaves['1'].stars,5);
  assert.equal(r.cardReview.other,1);
  assert.ok(!r.allActionsVerified);
  console.log('model',ms,r.totalNodes,r.modelWaves);
  const again=await ask({...q,quest:{id:99000001,phase:1},mode:'replayHands',strategy:r.strategy});
  assert.equal(again.status,'pass');
  assert.equal(again.zeroCardIncome,true);
  if(process.env.COMPARE_STRICT){
    let t,duration=0;
    do{
      t=await ask({...q,options:{...q.options,strictCardWaves:true},quest:{id:99000001,phase:1},mode:'certifyHands',hintPlan,budgetSeconds:16,cursor:t?.cursor});
      duration+=t.ms;
    }while(t.status==='pending'&&duration<240000);
    assert.equal(t.status,'pass');
    assert.ok(!t.zeroCardIncome);
    console.log('strict',duration,t.totalNodes,t.cardReview);
  }
  const high=await ask({...q,quest:{id:99000002,phase:1},mode:'replayHands',strategy:r.strategy,budgetSeconds:4});
  assert.notEqual(high.status,'pass');
  console.log('PASS natural full coverage, HP cap, multi-enemy and final restrictions');
}finally{child.stdin.end();child.kill();rmSync(dir,{recursive:true,force:true})
}

