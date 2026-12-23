import {afterEach,describe,expect,it,vi} from 'vitest';
import {bondRace} from '../src/solver/verifiedBond.js';
import {EventEmitter} from 'node:events';
import {fixedReplays} from '../scripts/interactive-engines.mjs';
import {interactiveSlot} from '../scripts/interactive-slot.mjs';
import {manualAhead} from '../scripts/manual-ahead.mjs';

describe('指定打法固定前排礼装',()=>{
  const ids=[1,2,3],quest={id:91,phase:1};
  const build=svtId=>({svtId,limitCount:4,tdLv:1,lv:90});
  const pct={kind:'pct',v:100,to:'pt'};
  const data={quests:[{id:91,bond:1000}],servants:[1,2,3,4,5].map(id=>({id,cost:2,r:5,traits:[],forms:[{t:[],appearances:[{lc:4}]}]})),
    ces:[11,12,13,14,15].map(id=>({id,r:5,cost:1,bond:{base:pct,mlb:pct}}))};
  const account={bond:{},grands:[],classBoards:{},servants:Object.fromEntries(data.servants.map(({id})=>[id,build(id)])),
    ces:Object.fromEntries(data.ces.map(({id})=>[id,{count:1,lv:100,limitCount:4,copies:[{lv:100,limitCount:4}]}]))};
  const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:2,np:true}]}}],waves:[{level:'np',cards:[]}]};
  const race=(ac=account)=>bondRace({data,account:ac,quest,settings:{cells:Array(6).fill(null)},options:{},scope:'back',build,atk:()=>0});
  const args=ces=>[ids,route,null,ids.map(build),ids.map((id,i)=>({id,support:false,ce:ces[i]==null?ces[i]:{id:ces[i],lv:100,limitBreak:true}})),
    null,ids.map(()=>({own:4,support:null}))];
  for(const ces of [[11,12,13],[null,12,13],[null,null,null]]){
    it('直接求最优后排，保留真实分数且不覆盖自由配装上界 '+JSON.stringify(ces),()=>{
      const reg=race().layoutJobs(...args(ces)),b=race();
      const direct=b.layoutJobs(...args(ces),{fixedFirst:true});
      expect(direct.jobs).toHaveLength(1);
      expect(b.stats.bounds).toBe(0);
      expect(direct.upper).toBe(Infinity);
      const view=x=>x.jobs.map(({req,result:{score,layout,placement,ceLocked,scoreDetails}})=>({req,score,layout,placement,ceLocked,scoreDetails}));
      expect(view(direct)).toEqual(view(reg));
      expect(b.layoutJobs(...args(ces)).upper).toBe(reg.upper);
      expect(b.stats.bounds).toBeGreaterThan(0);
    });
  }
  for(const [label,ces] of [['部分自动',[11,12,undefined]],['同名多份',[11,12,13]],['超出库存',[11,11,13]],['未持有',[11,12,99]]]){
    it(label+' 时退回完整流程',()=>{
      const ac=structuredClone(account);
      if(label==='同名多份'){
        ac.ces[11].count=2;
        ac.ces[11].copies.push({lv:100,limitCount:4});
      }
      const b=race(ac),direct=b.layoutJobs(...args(ces),{fixedFirst:true});
      expect(direct).toEqual(race(ac).layoutJobs(...args(ces)));
      expect(b.stats.bounds).toBeGreaterThan(0);
    });
  }
});

const request={mode:'planCheck',quest:{id:3,phase:1},mysticCode:{id:4,level:10},team:[{svtId:12,ce:{id:1200,lv:50},battleForm:3}],plan:{
  maxSims:60,fixedTurns:[{target:1,skills:[{svt:0,skill:2,target:1}],pattern:[0,-1,0]}]}};
const win=()=>({ok:true,plan:{ok:true,fixedWeakHand:true,proof:'cards-v2',level:'any',
  turns:[{target:1}],waves:[{level:'any'}]}});
const loss=(extra={})=>({ok:true,plan:{ok:false,fixedWeakHand:true,failAt:0,reason:'未清场',...extra}});
describe('只复用完全相同的固定打法',()=>{
  it('并发合并，修改返回值、目标、形态、等级、预算与选卡都不能借用其他配置',async()=>{
    const f=fixedReplays(),ask=vi.fn(win);
    const [a,b]=await Promise.all([f.request(request,ask),f.request(structuredClone(request),ask)]);
    a.plan.turns[0].target=2;
    expect(b.plan.turns[0].target).toBe(1);
    expect(await f.request(request,ask)).toEqual(win());
    expect(ask).toHaveBeenCalledTimes(1);
    const edits=[r=>r.quest.enemyHash='x',r=>r.team[0].battleForm++,r=>r.team[0].ce.lv++,
      r=>r.mysticCode.id++,r=>r.plan.maxSims++,r=>r.plan.fixedTurns[0].skills[0].target++,
      r=>r.plan.fixedTurns[0].pattern=[-1,0,0],r=>r.plan.fixedTurns[0].lockedColors=[2,1]];
    for(const edit of edits){const q=structuredClone(request);edit(q);await f.request(q,ask);}
    expect(ask).toHaveBeenCalledTimes(edits.length+1);
  });
  it('预算耗尽、中止、不完整前缀、强制及异常都允许重试',async()=>{
    for(const no of [{ok:false},loss({budget:true}),loss({prefixOnly:true}),loss({forced:true}),
      loss({cancelled:true}),{...loss(),cancelled:true},{ok:true,plan:{ok:true}}]){
      const f=fixedReplays(),ask=vi.fn().mockResolvedValueOnce(no).mockResolvedValueOnce(win());
      await f.request(request,ask);
      expect(await f.request(request,ask)).toEqual(win());
    }
    const f=fixedReplays();
    await expect(f.request(request,()=>Promise.reject(Error('故障')))).rejects.toThrow('故障');
    expect(await f.request(request,win)).toEqual(win());
    const ask=vi.fn(win);
    for(let i=0;i<2;i++)await f.request({...request,mode:'planSearch'},ask);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('并发时不共享未完成或异常的结论',async()=>{
    for(const failed of [loss({budget:true}),loss({prefixOnly:true}),loss({candidate:true}),loss({timeout:true}),
      {...loss(),cancelled:true},{...loss(),error:'中止'},new Error('工作进程断开')]){
      const f=fixedReplays(),ask=vi.fn(win).mockImplementationOnce(()=>{if(failed instanceof Error)throw failed;return failed});
      const [,other]=await Promise.allSettled([f.request(request,ask),f.request(request,ask)]);
      expect(other).toEqual({status:'fulfilled',value:win()});
      expect(ask).toHaveBeenCalledTimes(2);
    }
  });
  it('容量按条数和字节限制，淘汰后重新实打',async()=>{
    for(const o of [{limit:1},{bytes:1}]){
      const f=fixedReplays(o),ask=vi.fn(()=>loss());
      await f.request(request,ask);await f.request(request,ask);
      await f.request({...request,quest:{id:9}},ask);await f.request(request,ask);
      expect(ask).toHaveBeenCalledTimes(o.limit?3:4);
    }
  });
});
const fake=()=>Object.assign(new EventEmitter(),{connected:true,disconnect(){this.connected=false}});
describe('本机保留的最近一台引擎',()=>{
  afterEach(()=>vi.useRealTimers());
  it('切换数据、低内存、断开或闲置时退出，接走后不再受旧计时器影响',()=>{
    vi.useFakeTimers();
    let mem=3;
    const idle=interactiveSlot({free:()=>mem*2**30,ttl:2000}),a=fake();
    idle.park(a,'v1');expect(idle.take('v2')).toBeUndefined();
    expect(a.connected).toBe(false);
    const b=fake();idle.park(b,'v2');
    expect(idle.take('v2')).toBe(b);vi.advanceTimersByTime(3500);
    expect(b.connected).toBe(true);expect(b.listenerCount('error')).toBe(0);
    idle.park(b,'v2');vi.advanceTimersByTime(1500);idle.touch('v2');vi.advanceTimersByTime(600);
    expect(b.connected).toBe(true);vi.advanceTimersByTime(2000);expect(b.connected).toBe(false);
    const c=fake();idle.park(c,'v2');c.emit('exit',1);expect(idle.ready).toBe(false);
    const d=fake();idle.park(d,'v2');mem=1;vi.advanceTimersByTime(2000);
    expect(d.connected).toBe(false);expect(idle.park(fake(),'v2')).toBe(false);
  });
});
describe('备选深搜后台预取',()=>{
  const q=i=>({mode:'planSearch',plan:{waves:[{np:[i]}],proposalOnly:true}});
  const wait=()=>new Promise(r=>setImmediate(r));
  it('提前碰到需要证明的候选、未完成和取消的试算都不能否决原路径',async()=>{
    for(const response of [{...win(),scanComplete:false},win(),{ok:true,cancelled:true,scanComplete:true}]){
      const fallback=vi.fn(async req=>({ok:true,via:req}));
      const ahead=manualAhead({settings:{},options:{},cpus:8,free:()=>9*2**30,
        create:()=>({start:async()=>[],request:async()=>response,cancel(){}})});
      try{
        ahead.offer([q(0)]);await wait();
        expect(await ahead.take(q(0),fallback)).toEqual({ok:true,via:q(0)});
        expect(fallback).toHaveBeenCalledExactlyOnceWith(q(0));
      }finally{ahead.close()}
    }
  });
  it('后台已算出的结果在释放助手后失效，前台仍能完成相同分工',async()=>{
    const missing=vi.fn(async()=>({ok:true,front:true}));
    let reply;
    const ahead=manualAhead({settings:{},options:{},cpus:8,free:()=>9*2**30,
      create:()=>({start:async()=>[],request:()=>new Promise(r=>{reply=r}),cancel(){}})});
    ahead.offer([q(1)]);await wait();
    const running=ahead.take(q(1),missing);
    ahead.close();reply({ok:true,scanComplete:true});
    expect(await running).toEqual({ok:true,front:true});
    expect(missing).toHaveBeenCalledExactlyOnceWith(q(1));
  });
  it('只预取独立试案，失败交回原请求，取消释放引擎',async()=>{
    const controller=new AbortController(),cancel=vi.fn();
    const asked=vi.fn(async r=>r.plan.waves[0].np[0]===0?{...win(),scanComplete:true}:{ok:false}),fallback=vi.fn(win);
    const a=manualAhead({settings:{},options:{},cpus:8,free:()=>9*2**30,signal:controller.signal,
      create:()=>({start:async()=>[],request:asked,cancel})});
    try{
      a.offer([request,q(0),q(1)]);await wait();
      expect(asked.mock.calls.map(x=>x[0])).toEqual([q(0),q(1)].map(v=>({...v,plan:{...v.plan,scanUntilProof:true}})));
      expect(await a.take(q(0),fallback)).toMatchObject(win());expect(fallback).not.toHaveBeenCalled();
      expect(await a.take(q(1),fallback)).toEqual(win());expect(fallback).toHaveBeenCalledWith(q(1));
      await a.take(request,fallback);expect(fallback).toHaveBeenCalledWith(request);
      controller.abort();expect(cancel).toHaveBeenCalledTimes(2);
    }finally{a.close()}
  });
  it('单助手深搜还在途时，空闲主引擎只做下一项的独立试伤，按请求顺序交付',async()=>{
    let reply;
    const helper=vi.fn(()=>new Promise(r=>{reply=r}));
    const run=vi.fn(async req=>({ok:true,scanComplete:true,next:req.plan.waves[0].np[0]}));
    const ahead=manualAhead({settings:{practicalEngines:2},options:{},cpus:8,free:()=>9*2**30,
      create:()=>({start:async()=>[],request:helper,cancel(){}})});
    try{
      ahead.offer([q(0),request,q(1),q(2)]);await wait();
      const done=[];
      const first=ahead.take(q(0),run).then(x=>done.push(x.next));
      await wait();
      expect(done).toEqual([]);
      expect(run.mock.calls.map(([r])=>r)).toEqual([q(1),q(2)].map(r=>({...r,plan:{...r.plan,scanUntilProof:true}})));
      reply({ok:true,scanComplete:true,next:0});
      await first;
      done.push((await ahead.take(q(2),run)).next);
      done.push((await ahead.take(q(1),run)).next);
      expect(done).toEqual([0,2,1]);expect(helper).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(2);
    }finally{ahead.close()}
  });
  it('主引擎提前试伤未做正式证明时必须按原分工重试，前一项就绪后不继续派发',async()=>{
    let finish,next;
    const helper=vi.fn(()=>new Promise(r=>{finish=r}));
    const normal=vi.fn(async req=>req.plan.scanUntilProof?new Promise(r=>{next=r}):{ok:true,confirmed:req});
    const ahead=manualAhead({settings:{practicalEngines:2},options:{},cpus:8,free:()=>9*2**30,
      create:()=>({start:async()=>[],request:helper,cancel(){}})});
    try{
      ahead.offer([q(0),q(1)]);await wait();
      const first=ahead.take(q(0),normal);await wait();
      finish({ok:true,scanComplete:true,first:true});
      expect(await first).toMatchObject({first:true});
      expect(normal).toHaveBeenCalledTimes(1);
      next({ok:true,scanComplete:false});
      expect(await ahead.take(q(1),normal)).toEqual({ok:true,confirmed:q(1)});
      expect(normal).toHaveBeenCalledTimes(2);expect(normal).toHaveBeenLastCalledWith(q(1));
    }finally{ahead.close()}
  });
  it('用户指定单引擎或没有空闲内存时不预取',async()=>{
    for(const [engines,free] of [[1,9],['auto',1]]){
      const create=vi.fn(),a=manualAhead({settings:{practicalEngines:engines},options:{},cpus:8,free:()=>free*2**30,create});
      try{a.offer([q(1)]);expect(await a.take(q(1),win)).toEqual(win());expect(create).not.toHaveBeenCalled()}finally{a.close()}
    }
  });
});
