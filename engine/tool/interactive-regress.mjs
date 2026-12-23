// 同一份无账号游戏输入，交替执行冷回放与交互回放。不改动原始用例。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
const {request,turns}=JSON.parse(readFileSync(new URL('../test/card-waves.json',import.meta.url)));
const {KITSUNA_ENGINE:exe,KITSUNA_DATA:data,KITSUNA_CACHE:cache}=process.env;
const p=spawn(exe,['--serve',data,cache],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
async function read(){return JSON.parse((await lines.next()).value)}
async function ask(r){
  p.stdin.write(JSON.stringify(r)+'\n');
  const result=await read();
  assert.ok(result.ok,result.error);
  return result;
}
function outcome({plan:x}){
  return [x.ok,x.kind,x.actor,x.budget,x.failAt,x.reason,x.turns,x.level,x.candidate,x.proof,
    x.fixedWeakHand,x.waves?.map(({sims,...r})=>r)];
}
const waves=turns.map(t=>({np:t.attack.cards.filter(c=>c.np).map(c=>c.svt)}));
const fixedTurns=turns.map(t=>({skills:t.skills,target:t.attack.target,pattern:t.attack.cards.map(c=>c.np?-c.svt-1:0),anyOnly:true}));
const deep={proposalOnly:true,extended:true,maxSims:180,maxInvest:3,bounds:false};
const req=(plan,mode='planSearch')=>({...request,mode,plan});
let serial=0;
async function both(input){
  // 对照和交互使用不同的完整输入键，确保对照不会替交互请求预填前缀。
  const a=await ask({...input,control:++serial}),b=await ask({...input,plan:{...input.plan,interactiveProof:true}});
  assert.deepEqual(outcome(b),outcome(a));
  return b;
}
try{
  await read();
  const base=req({waves,fixedTurns,manualDetails:true,maxSims:6000},'planCheck');
  const end=fixedTurns.at(-1);
  end.pattern=[-1,0,0];
  assert.equal((await both(base)).plan.ok,false);
  end.pattern=[0,-1,0];end.target=0;
  assert.equal((await both(base)).plan.ok,true);
  // 保留第一面，交换后两面出手人，改变暴击阈值，压低试算上限，再恢复。
  for(const [last,maxSims,critAll] of [[[0],180,42],[[0,1],180,42],[[1],12,42],[[0],180,49],[[0],180,42]]){
    const plan={...deep,maxSims,critAll,waves:[...waves.slice(0,2),{np:last}]};
    const clean=await both(req(plan));
    const ahead=await ask(req({...plan,scanUntilProof:true}));
    if(ahead.scanComplete===true)assert.deepEqual(outcome(ahead),outcome(clean));
    else assert.equal(ahead.scanComplete,false);
  }
  // 多套礼装轮转后，重新使用首套。保留或淘汰首面试伤均不得改变最终判定。
  for (const id of [40,110,120,170,190,330,410,40]) {
    const p=req({...deep,waves,maxSims:42,critAll:42});
    p.mysticCode={id,level:10};
    await both(p);
  }
  // 前两面不使用礼装，第三面有御主技能。多次换装并回到原装，
  // 未施技的公共部分和施技后的结果都必须与各自的独立重放一致。
  const swap=structuredClone(base);delete swap.plan.manualDetails;
  for(const [id,level] of [[40,10],[110,10],[190,10],[40,1],[40,10]]){
    swap.mysticCode={id,level};
    await both(swap);
  }
  const changed=structuredClone(base);changed.team[0].appendLvs[4]=0;
  await both(changed);
  assert.equal((await both(base)).plan.ok,true);
  console.log('通过：交互回放、同人连打、中置宝具、预取、变更出手者与试算上限、恢复原配置');
}finally{p.stdin.end()}
