// 在 engine 目录运行 node tool/hands-regress.mjs，复用已缓存的关卡。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const exe = process.env.KITSUNA_ENGINE;
const args = ['--serve', process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist', process.env.KITSUNA_CACHE ?? 'D:/dev/engine-cache'];
const child = spawn(exe ?? process.env.DART ?? 'dart', exe ? args : ['run','bin/kitsuna_engine.dart',...args],
  {stdio:['pipe','pipe','inherit']});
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
  const forced=await ask({...settings,mode:'proveHands',budgetSeconds:20});
  assert.equal(forced.status,'pass',forced.error || JSON.stringify(forced.cursor?.frame ?? forced.status).slice(0,500));
  const tree=forced.strategy;
  const draw=tree.nodes[tree.branches[0].redrawId];
  assert.equal(draw.forced,true);
  assert.equal(draw.totalWays,1);
  assert.deepEqual([...draw.branches[0].hand].sort((a,b)=>a-b),[5,6,7,8,9]);
  // 现行约定忽略随机洗牌的重发效果。确定强制五张仍需分段并重放。
  const replayDraw=strategy=>ask({...settings,mode:'replayHands',strategy});
const same=tree.branches.find(b=>b.hand.slice().sort((a,b)=>a-b).join()==="5,6,7,8,9");assert.ok(same);assert.deepEqual(tree.nodes[same.redrawId].branches[0].hand.slice().sort((a,b)=>a-b),[5,6,7,8,9]);assert.equal((await replayDraw(tree)).status,"pass");console.log("PASS same five before and after",same.hand,draw.totalWays);

const moves=[...tree.branches[0].skills,...draw.branches[0].skills];
const program={};let key='1:0';for(const skill of moves){program[key]={skill};key+='s'}
program[key]={cards:[{np:1},{svt:1},{svt:1}],enemy:draw.branches[0].enemyTarget??0,lane:0};
const run=(p,c=100)=>ask({...settings,options:{...settings.options,simpleRules:true,coverage:c},mode:'replayHands',strategy:{model:'simple-1',program:p}});
const a=await run(program);
console.log('强制五张',a.status,a.reason,a.error);assert.equal(a.status,'pass');
const b=structuredClone(program);b[key].cards[1]={svt:0};assert.notEqual((await run(b)).status,'pass');
const c=structuredClone(program);c[key+'y']=c[key];c[key]={test:[{svt:1,n:5}]};
assert.equal((await run(c)).status,'pass');
c[key+'yy']=c[key+'y'];c[key+'y']={test:[{svt:1,n:5}]};assert.notEqual((await run(c)).status,'pass');
// 只有起手恰为指定从者五张时放弃，概率 1/3003。
const d={'1:0':{test:[{svt:1,n:5}]}};
for(const [k,v] of Object.entries(program))d['1:0n'+k.slice(3)]=v;
assert.notEqual((await run(d)).status,'pass');
const e=await run(d,95);assert.equal(e.status,'pass',JSON.stringify(e));assert.deepEqual(e.coverageFraction,['3002','3003']);
// 两支单独都不足 100%，按当前起手分流后联合达到 100%。
const other={'1:0':d['1:0']};
for(const [k,v] of Object.entries(program))other['1:0y'+k.slice(3)]=v;
assert.notEqual((await run(other)).status,'pass');
const merged={...d,...other};
assert.equal((await run(merged)).status,'pass');
const hintPlan=[{wave:1,skills:moves,nps:[1],enemyTarget:program[key].enemy}];
const strict=p=>ask({...settings,options:{...settings.options,simpleRules:true,simpleOnly:true,coverage:100},mode:'certifyHands',hintPlan,jointProgram:p,budgetSeconds:5,uninterrupted:true});
assert.notEqual((await strict(program)).status,'pass');
assert.notEqual((await strict(merged)).status,'pass');
const free=structuredClone(program);free[key].cards=[{np:1},{},{}];
const verified=await strict(free);assert.equal(verified.status,'pass',JSON.stringify(verified).slice(0,300));assert.equal(verified.replayVerified,true);
let cursor,answer;
for(let i=0;i<60;i++){
 answer=await ask({...settings,options:{...settings.options,simpleRules:true,coverage:100},mode:'certifyHands',hintPlan,jointProgram:merged,budgetSeconds:.15,cursor});
 if(answer.status!=='pending')break;
 cursor=answer.cursor;
}
assert.equal(answer.status,'pass',answer.error??answer.reason??JSON.stringify({status:answer.status,retry:answer.cursor?.retry}));
assert.equal(answer.replayVerified,true);
console.log('强制出卡、禁止嵌套、95% 与 100% 分流、互补分支合并续审通过');
}finally{child.stdin.end();child.kill()}
