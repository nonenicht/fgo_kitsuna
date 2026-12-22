// 在 engine 下运行，依次传入引擎、数据目录、含 94161108 的缓存目录。使用真实 1/3/2 关卡。
// 测试增伤只用于隔离宝具形态和选择，搜索与重放都从同一套全新的战斗配置开始。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const [exe=process.env.KITSUNA_ENGINE,dataDir=process.env.KITSUNA_DATA,cacheDir=process.env.KITSUNA_CACHE]=process.argv.slice(2);
const child=spawn(exe,['--serve',dataDir,cacheDir],{stdio:['pipe','pipe','inherit'],env:{...process.env,KITSUNA_OFFLINE:'1'}});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
const actor=(svtId,battleForm=4)=>({svtId,battleForm,lv:100,limitCount:4,tdLv:5,skillLvs:[10,10,10],appendLvs:[10,10,10,10,10],atkFou:2000,ce:{id:9400340,lv:100,limitBreak:true}});
const quest={id:94161108,phase:1};
const ask=async req=>{child.stdin.write(JSON.stringify({quest,...req})+'\n');return read()};

async function probe(id, form=4) {
  const r=await ask({mode:'probe',team:[actor(id,form)]});
  assert.equal(r.ok,true,r.error);
  assert.equal(r.probeErrors,undefined);
  return r.profile;
}
const buffs=(ids,boost={np:1000,npSpecial:1000})=>Object.fromEntries(ids.map(id=>[id,boost]));
async function check(team,order,extraBuffs){
  const plan={waves:order.map(i=>({np:Array.isArray(i)?i:[i]})),proposalOnly:true,bounds:true,maxRuns:3,maxSims:1000,runSims:300};
  const q={team,options:{extraBuffs}};
  const r=await ask({...q,mode:'planSearch',plan});
  assert.ok(r.ok&&r.plan.ok,r.error??r.plan?.reason);
  const turns=r.plan.turns;
  const fixedTurns=turns.map(t=>({target:t.attack.target,skillTarget:t.skillTarget,skills:t.skills,pattern:t.attack.cards.map(c=>c.np?-1-c.svt:0)}));
  const fixed=()=>ask({...q,mode:'planCheck',plan:{waves:plan.waves,fixedTurns}});
  const again=await fixed();
  assert.ok(again.ok&&again.plan.ok,again.error??again.plan?.reason);
  const script=await ask({...q,mode:'script',turns});
  assert.ok(script.battleWin,script.error??JSON.stringify(script.turns?.map(t=>t.cleared)));
  return {turns,fixed};
}
const card=turn=>turn.attack.cards.find(c=>c.np);
try {
  assert.ok((await read()).ready);
  const rabbit=await probe(2301100);
  const aoe=rabbit.npForms.find(x=>x.td===2301198);
  assert.equal(aoe.change.choice,0);
  assert.equal(aoe.color,1);
  assert.equal(aoe.matchup[1][0].color,1);
  assert.ok(aoe.aoe&&aoe.damage[1].every(v=>v>0));
  assert.equal(rabbit.td,2301101);
  const changeColor=(await probe(200100)).npForms.find(x=>x.change.tdChoice===1);
  assert.equal(changeColor.matchup[1][0].color,1);
  assert.equal(changeColor.td,200197);
  assert.equal((await probe(204900)).npForms.find(x=>x.td===204998).aoe,false);
  assert.equal((await probe(4000100,0)).skillIds[2],2518650);
  assert.equal((await probe(4000100,4)).skillIds[2],2514650);
  assert.ok((await probe(3300200)).npForms.some(x=>x.change.phase===7&&x.td===3300298));
  const {turns,fixed}=await check([actor(2301100),actor(100100),actor(205000)],[1,0,2],buffs([2301100,100100,205000]));
  const skill=turns.flatMap(t=>t.skills).find(s=>s.skillId===2535550);
  assert.equal(skill.choice,0);
  assert.equal(card(turns[1]).td,2301198);
  assert.equal(card(turns[1]).color,1);
  skill.choice=999;
  assert.notEqual((await fixed()).plan?.ok,true);
  delete skill.choice;
  assert.notEqual((await fixed()).plan?.ok,true);
  for(const [id,before,after] of [[304800,304801,304802],[205000,205001,205002]]){
    const {turns}=await check([actor(id,1),actor(100100),{svtId:800100,lv:1,limitCount:0}],[0,0,1],buffs([id,100100],{atk:900,power:1000}));
    assert.equal(card(turns[0]).td,before);
    assert.equal(card(turns[1]).td,after);
  }
  const alt=await check([actor(505600),actor(100100),actor(204900)],[1,0,2],{...buffs([505600,505700,100100],{atk:900,power:1000}),204900:{atk:900,power:900}});
  assert.equal(card(alt.turns[1]).td,505701);
  assert.ok(alt.turns.flatMap(t=>t.skills).some(s=>s.skillId===2623450));
  assert.ok((await probe(2501400)).npForms.some(x=>x.change.np&&x.td===2501501&&x.aoe));
  const warm=await check([actor(2501400),actor(100100),actor(204900)],[[0,1],0,2],buffs([2501400,2501500,100100,204900]));
  assert.equal(card(warm.turns[0]).td,2501401);
  assert.equal(card(warm.turns[1]).td,2501501);
  assert.ok(warm.turns[1].skills.some(s=>s.skillId===2356650));
  console.log('np forms regression passed');
} finally {
  child.stdin.end();
}
