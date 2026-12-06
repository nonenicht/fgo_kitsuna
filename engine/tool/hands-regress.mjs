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
  const hint = await ask({mode:'verify',quick:true});
  assert.equal(hint.status,'pass',hint.error);
  assert.equal(hint.handIndependent,false);
  const req = {mode:'certifyHands',hintPlan:hint.plan};
  let r = await ask({...req,maxNodes:1});
  assert.equal(r.status,'pending',r.error || r.reason);
  assert.equal((await ask({...req,cursor:r.cursor,options:{...options,random:1100}})).status,'unknown');
  assert.equal((await ask({...req,cursor:r.cursor,options:{...options,probability:80}})).status,'unknown');
  assert.equal((await ask({...req,cursor:{...r.cursor,totalNodes:99}})).status,'unknown');
  let audited = false;
  for(let i=0;r.status==='pending' && i<50;i++){
    const prev = r;
    audited ||= !!prev.cursor.frame.final;
    r = await ask({...req,cursor:prev.cursor,maxNodes:3});
    assert.ok(r.totalNodes > prev.totalNodes || r.status==='pass', r.error);
  }
  assert.ok(audited);
  assert.equal(r.status,'pass',r.error || r.reason);
  assert.equal(r.replayVerified,true);
  assert.deepEqual(r.coverageFraction,['1','1']);
  const s = r.strategy;
  assert.equal((await ask({mode:'replayHands',strategy:s,options:{...options,probability:100}})).status,'pass');
  assert.equal((await ask({mode:'replayHands',strategy:s,options:{...options,probability:101}})).ok,false);
  assert.equal(s.branches.reduce((n,h)=>n+h.ways,0),3003);
  assert.equal((await replay(s)).status,'pass');
  for(const mutate of [
    b=>b.hand[0]++,
    b=>b.ways++,
    b=>b.cards[1]=b.cards[0],
    b=>b.enemyTarget=99,
    b=>b.cards.pop(),
    b=>b.skills.push(...b.skills),
  ]){
    const broken = structuredClone(s);
    mutate(broken.branches[0]);
    assert.equal((await replay(broken)).status,'unknown');
  }
  const partial = structuredClone(s);
  delete partial.universal;
  let count=3003;
  while(count-partial.branches[0].ways >= 0.95*3003) count-=partial.branches.shift().ways;
  partial.coveragePercent = 100*count/3003;
  assert.equal((await replay(partial)).status,'unknown');
  assert.equal((await replay(partial,95)).status,'pass');
  count-=partial.branches.shift().ways;
  partial.coveragePercent = 100*count/3003;
  assert.equal((await replay(partial,95)).status,'unknown');
  const a=await ask({mode:'proveHands',maxNodes:1});
  assert.equal(a.status,'pending',a.error);
  const b=await ask({mode:'proveHands',maxNodes:1,cursor:a.cursor});
  assert.ok(b.totalNodes>a.totalNodes,b.error);
  assert.equal((await ask({mode:'proveHands',options:{...options,random:899}})).ok,false);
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
  // 魔术协会制服重洗后再次观测，再决定强制出牌。禁止在看到新牌前选后续动作。
  const shuffled=structuredClone(tree);
  shuffled.nodes.shuffle={wave:1,totalWays:3003,resetDeck:true,coveragePercent:100,branches:tree.branches};
  shuffled.branches=tree.branches.map(({hand,ways})=>({hand,ways,skills:[{mc:2}],redrawId:'shuffle'}));
  const replayDraw=strategy=>ask({...settings,mode:'replayHands',strategy});
  const redrawn=await replayDraw(shuffled);
  assert.equal(redrawn.status,'pass',redrawn.error);
  const missing=structuredClone(shuffled);
  missing.nodes.shuffle.branches.pop();
  assert.equal((await replayDraw(missing)).status,'unknown');


  // 两次观测牌的覆盖率必须按路径相乘。每层都超过 95% 不足以证明整场达标。
  function trim(node,goal) {
    let kept=3003;
    while(kept-node.branches[0].ways>=goal*3003) kept-=node.branches.shift().ways;
    node.coveragePercent=100*kept/3003;
    return kept/3003;
  }
  for(const [goal,status] of [[0.98,'pass'],[0.96,'unknown']]){
    const strategy=structuredClone(shuffled);
    strategy.coveragePercent=100*trim(strategy,goal)*trim(strategy.nodes.shuffle,goal);
    const result=await ask({...settings,mode:'replayHands',strategy,options:{...settings.options,coverage:95}});
    assert.equal(result.status,status,result.error);
    if(status==='pass') assert.ok(Math.abs(result.coveragePercent-strategy.coveragePercent)<1e-9);
  }
  console.log('手牌验证、覆盖率和断点恢复通过，共 '+id+' 个请求');
} finally {
  child.stdin.end();
  child.kill();
}

