import { expect,it } from 'vitest';
import { timeRequests, workerClock } from '../src/solver/requestTiming.js';

it('只累计发给战斗进程的区间，排队、断点复用和结果落盘不计入',async()=>{
  let t=0;
  const pool={[workerClock]:true,async request(q){
    expect(JSON.stringify(q)).not.toContain('workerClock');
    if(q.cached){t+=20;return {ok:true};}
    t+=40;
    const finish=({...q})[workerClock]();
    t+=15;
    const r={ok:true,status:'impossible',proofModel:'hands-bound-v1'};
    finish(r);t+=30;return r;
  }};
  const meter=timeRequests(pool,()=>t);
  await meter.engine.request({mode:'probe',cached:true});
  await meter.engine.request({mode:'boundNp',options:{hands:true}});
  expect(meter.snapshot()).toMatchObject({basis:'worker',totalMs:15,byOutcome:{probe:{count:0},bound:{count:1,ms:15}}});
  expect(t).toBe(105);
});

it('并行分片分别累计，完成后将同游标的历史时间归入通过，旧快照不变',async()=>{
  let t=0;
  const jobs=[];
  const meter=timeRequests({request:()=>new Promise(resolve=>jobs.push(resolve))},()=>t);
  const q={mode:'proveHands',options:{coverage:95}};
  const a=meter.engine.request(q),b=meter.engine.request(q);
  t=10;
  const first=meter.snapshot();
  expect(first.byOutcome.active).toEqual({count:2,ms:20});
  const base={ok:true,proofModel:'hands-v1'};
  const cursor={i:1};
  jobs[0]({...base,status:'pending',cursor});await a;
  const next=meter.engine.request({...q,cursor});
  t=30;
  jobs[1]({...base,status:'exhausted'});await b;
  jobs[2]({...base,status:'pass',replayVerified:true,strategy:{},coveragePercent:95});await next;
  expect(first.byOutcome.active.ms).toBe(20);
  expect(meter.snapshot()).toMatchObject({totalMs:60,byOutcome:{active:{count:0},pending:{count:0,ms:0},
    pass:{count:2,ms:30},exhausted:{count:1,ms:30}}});
});

it('快搜失败、候选提示、模型不符和覆盖率不够均不能计作证明，异常照常抛出',async()=>{
  let t=0;
  const meter=timeRequests({request:async q=>{t+=2;if(q.fail)throw Error('断开');return q.reply;}},()=>t);
  const run=(mode,reply)=>meter.engine.request({mode,reply:{ok:true,...reply},options:{hands:true,coverage:100}});
  await run('verify',{status:'notFound'});
  await run('verify',{status:'pass',replayVerified:true,plan:[{wave:1,skills:[],nps:[0]}],waves:1});
  await run('boundNp',{status:'impossible',proofModel:'np-bound-v1'});
  await run('certifyHands',{status:'exhausted',proofModel:'hands-v1'});
  await run('proveHands',{status:'pass',proofModel:'hands-v1',strategy:{},replayVerified:true,coveragePercent:95});
  await expect(meter.engine.request({fail:true})).rejects.toThrow('断开');
  expect(meter.snapshot()).toMatchObject({basis:'request',totalMs:12,byOutcome:{
    pass:{count:0},bound:{count:0},exhausted:{count:0},miss:{count:1},hint:{count:1},unknown:{count:3},error:{count:1}
  }});
});
