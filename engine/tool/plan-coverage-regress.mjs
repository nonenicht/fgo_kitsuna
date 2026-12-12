// 只用重建的游戏输入，无账号。与其他回归共用 KITSUNA_ENGINE、KITSUNA_DATA、KITSUNA_CACHE。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fixedPlan,verified,hintPlanOf} from '../../src/solver/verifiedBond.js';
import {weakHandProgram} from '../../src/solver/practicalEntries.js';
import {makeCheck} from '../../src/solver/practicalRefine.js';
const {request,turns}=JSON.parse(readFileSync(new URL('../test/card-waves.json',import.meta.url)));
const p=spawn(process.env.KITSUNA_ENGINE,['--serve',process.env.KITSUNA_DATA,process.env.KITSUNA_CACHE],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
async function read(){return JSON.parse((await lines.next()).value)}
async function ask(q){p.stdin.write(JSON.stringify(q)+'\n');const r=await read();assert.ok(r.ok,r.error);return r}
try{
 await read();
 const slots=[0,1,2],plan={waves:turns.map(t=>({np:t.attack.cards.filter(c=>c.np).map(c=>c.svt)})),fixedTurns:turns.map(t=>({skills:t.skills,target:t.attack.target}))};
 const run=async()=> (await ask({...request,mode:'planCheck',plan})).plan;
 const end=plan.fixedTurns[2];
 end.pattern=[-1,0,0];
 assert.equal(verified(await run()),false,'同人连打不能保证切换目标');
 end.pattern=[0,-1,0];end.target=0;
 const proof=await run();assert.ok(verified(proof),proof.reason);
 assert.equal(proof.waves[2].level,'any');
 assert.equal(weakHandProgram(hintPlanOf(proof,slots,slots)).program['3:0'+'s'.repeat(end.skills.length)].cards[1].np,0);
 const fixed=fixedPlan(proof,slots,slots,42);
 const check=makeCheck({entry:{verification:{request,fixedPlan:fixed}},ask});
 assert.ok(await check(request.team));
 const saved=end.skills;end.skills=saved.filter(x=>x.mc==null);
 assert.equal(verified(await run()),false);
 const first=plan.fixedTurns[0].skills;first.push(...first.splice(1,1));
 assert.ok(verified(await run()));
 request.team[0].appendLvs[4]=0;
 assert.equal(verified(await run()),false);
 end.skills=saved;assert.ok(verified(await run()));
 console.log('通过：同人反例、中置宝具、固定重验、技能顺序、追加五和御主减冷却');
}finally{p.stdin.end()}
