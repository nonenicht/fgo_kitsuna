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
  assert.equal((await ask({...req,cursor:r.cursor,hardHand:[0,1,2,3,4]})).status,'unknown');
  assert.equal((await ask({...req,cursor:r.cursor,finishCards:true})).status,'unknown');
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
  // 打法审核（auditPolicy，SPEC 第 10 节 2026-12-07）：只给界面显示打法用，不参与证明。
  // 原策略 100% 零失败；改坏的分支逐个报出并按 0 计，不中断；同一份改坏的策略用严格重放仍然整体报错。
  const auditOk = await ask({mode:'auditPolicy',strategy:s});
  assert.equal(auditOk.status,'audit',auditOk.error);
  assert.deepEqual(auditOk.coverageFraction,['1','1']);
  assert.equal(auditOk.failureCount,0);
  assert.equal(auditOk.replayVerified,false);
  const marked = structuredClone(s);
  marked.branches.forEach((b,i)=>b.tag='t'+i);
  let lost = 0;
  for(const b of marked.branches.slice(0,2)){
    // 不放宝具，只出三张普通卡：清不了场
    b.cards = b.hand.slice(0,3).map(id=>({svt:Math.floor(id/5),card:id%5}));
    lost += b.ways;
  }
  const auditBad = await ask({mode:'auditPolicy',strategy:marked});
  assert.equal(auditBad.status,'audit',auditBad.error);
  assert.equal(auditBad.failureCount,2);
  assert.deepEqual(auditBad.failures.map(f=>f.tag).sort(),['t0','t1']);
  assert.ok(Math.abs(auditBad.coveragePercent-100*(3003-lost)/3003)<1e-9);
  // 每一手牌都有自己的检查结果：通关的手牌报出这手牌里效果相同（同样通关）的全部出法，其中一定有它自己的出法
  const infos = Object.entries(auditBad.branchInfo);
  assert.equal(infos.length,marked.branches.length);
  for(const [tag,x] of infos){
    if(['t0','t1'].includes(tag)){ assert.equal(x.cleared,false); assert.equal(x.ok,undefined); continue; }
    const b = marked.branches[+tag.slice(1)];
    const own = b.cards.filter(c=>c.np==null).map(c=>c.svt*5+c.card);
    assert.ok(x.cleared && x.win && x.k===own.length && x.n>=x.ok.length && x.ok.length>=1,tag);
    assert.ok(x.ok.every(t=>t.length===own.length && t.every(id=>b.hand.includes(id))),tag);
  }
  assert.equal((await replay(marked)).status,'unknown');
  // 打完状态不同的出法试算（equivSeconds）只能往 ok 里加出法：失败清单、覆盖率和每手牌原有的 ok 都不变
  const auditEquiv = await ask({mode:'auditPolicy',strategy:marked,equivSeconds:5});
  assert.equal(auditEquiv.status,'audit',auditEquiv.error);
  assert.equal(auditEquiv.failureCount,2);
  assert.deepEqual(auditEquiv.failures.map(f=>f.tag).sort(),['t0','t1']);
  assert.deepEqual(auditEquiv.coverageFraction,auditBad.coverageFraction);
  assert.ok(auditEquiv.equivalence && typeof auditEquiv.equivalence.states==='number');
  for(const [tag,x] of Object.entries(auditBad.branchInfo)){
    const y = auditEquiv.branchInfo[tag];
    for(const t of x.ok??[]) assert.ok(y.ok.some(u=>u.join()===t.join()),tag);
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
  // 现行约定忽略随机洗牌的重发效果。确定强制五张仍需分段并重放。
  const replayDraw=strategy=>ask({...settings,mode:'replayHands',strategy});
  const mixed={...settings,mode:'certifyHands',budgetSeconds:25,
    hintPlan:[{wave:1,skills:[...tree.branches[0].skills,...draw.branches[0].skills],nps:[1]}]};
  for(const finishCards of [true,false]){
    const result=await ask({...mixed,finishCards});
    assert.equal(result.status,'pass',result.error||result.reason||result.status);
    assert.equal((await replayDraw(result.strategy)).status,'pass');
  }
  // 随机洗牌不能伪造第二次观测。相同技能不改变手牌时仍可继续执行。
  const shuffled=structuredClone(tree);
  shuffled.nodes.shuffle={wave:1,totalWays:3003,resetDeck:true,coveragePercent:100,branches:tree.branches};
  shuffled.branches=tree.branches.map(({hand,ways})=>({hand,ways,skills:[{mc:2}],redrawId:'shuffle'}));
  assert.equal((await replayDraw(shuffled)).status,'unknown');
  const missing=structuredClone(tree);
  missing.nodes[missing.branches[0].redrawId].branches=[];
  assert.equal((await replayDraw(missing)).status,'unknown');
  // 直接对整场分支的权重做边界检查。
  for(const [goal,status] of [[0.96,'pass'],[0.94,'unknown']]){
    const strategy=structuredClone(s);delete strategy.universal;
    let kept=3003;
    while(kept-strategy.branches[0].ways>=goal*3003)kept-=strategy.branches.shift().ways;
    strategy.coveragePercent=100*kept/3003;
    const result=await replay(strategy,95);
    assert.equal(result.status,status,result.error);
    if(status==='pass')assert.ok(Math.abs(result.coveragePercent-strategy.coveragePercent)<1e-9);
  }
  console.log('手牌验证、覆盖率和断点恢复通过，共 '+id+' 个请求');
} finally {
  child.stdin.end();
  child.kill();
}

