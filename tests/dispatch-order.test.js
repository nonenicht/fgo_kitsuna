// 不启动外部引擎。调度用确定的批次和返回顺序，分段核验用真实的编成去重。
import {describe,it,expect,vi} from 'vitest';
import {dispatchOrder,race} from '../src/solver/practicalRace.js';
import {bondRace} from '../src/solver/verifiedBond.js';

vi.mock('../src/solver/questTeams.js',async original=>({
  ...await original(),
  teamStream:({reading})=>({groups:reading.groups,compare:()=>0}),
  planScript:()=>({waves:[{np:[0]}],spend:0,mcSpend:0}),
}));
vi.mock('../src/solver/chargeHint.js',()=>({chargeHint:()=>null}));
vi.mock('../src/solver/lockRoutes.js',()=>({lockRoutes:()=>[]}));

// rank 越小越优先。生产队列从数组尾部取组。
const group=(rank,tier=1)=>({ids:[rank,100,101],entries:[{rank,tier}]});
function scheduler(fresh,scores={}){
  const stats={returnedLeaders:0,upperPromotions:0};
  const bond={cachedUpper:([id])=>scores[id]??null};
  return {...dispatchOrder(fresh,(a,b)=>a.rank-b.rank,bond,stats),stats};
}
const takeRanks=(queue,n)=>Array.from({length:n},()=>queue.take().ids[0]);

describe('新组派发顺序',()=>{
  it('被超过的同档队首获得一次机会，其余组仍各派发一次',()=>{
    const prev=group(6),fresh=[prev];
    const q=scheduler(fresh);
    fresh.push(...[5,4,3,2,1].map(i=>group(i)));
    q.remember(prev);
    expect(takeRanks(q,6)).toEqual([1,2,3,6,4,5]);
    expect(q.stats).toEqual({returnedLeaders:1,upperPromotions:0});
    expect(q.take()).toBeUndefined();
  });

  it('旧队首自然回到第一位，不计为提拔，也不阻止同档完整上界调序',()=>{
    const prev=group(4),fresh=[group(5),prev];
    const q=scheduler(fresh,{4:100,5:110});
    fresh.push(group(3),group(2),group(1));
    q.remember(prev);
    expect(takeRanks(q,5)).toEqual([1,2,3,5,4]);
    expect(q.stats).toEqual({returnedLeaders:0,upperPromotions:1});
  });

  it('没有同档旧队首可选时仍比较上界，且不跨档',()=>{
    const prev=group(6,2),fresh=[prev];
    const q=scheduler(fresh,{4:100,5:110,6:500});
    fresh.push(group(5),group(4),group(3),group(2),group(1));
    q.remember(prev);
    expect(takeRanks(q,6)).toEqual([1,2,3,5,4,6]);
    expect(q.stats).toEqual({returnedLeaders:0,upperPromotions:1});
  });

  it('不挤掉预置组或未知上界的队首，分数相同保持原顺序',()=>{
    const fresh=[group(4),group(3),group(2),{...group(1),seed:{score:1}}];
    const q=scheduler(fresh,{1:10,3:100,4:100});
    expect(takeRanks(q,4)).toEqual([1,2,3,4]);
    expect(q.stats).toEqual({returnedLeaders:0,upperPromotions:0});
  });
});

const ids=[1,2,3],quest={id:91,phase:1};
const candidate={candidate:true,ok:true,level:'np',
  turns:[{skills:[],attack:{target:0,cards:[{svt:0,np:true}]}}],waves:[{level:'np',cards:[]}]};
const proof={...candidate,proof:'cards-v2',fixedWeakHand:true};
const svt=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],
  atkFou:1000,hpFou:1000,cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
const build=id=>({...svt(id),ce:{id:41,lv:100,limitBreak:true}});
const run=opts=>race({reading:{groups:[[{ok:true,ids,plan:0}]]},roster:[],pairs:{},codes:[],rules:{},
  quest,options:{},build,seconds:5,onReady:()=>{},warn:vi.fn(),...opts});

function makeBond(opts={}){
  const people=[1,2,3,4,5];
  const account={kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},
    servants:Object.fromEntries(people.map(id=>[id,svt(id)])),
    ces:{41:{count:3,lv:60,limitCount:4,copies:[40,50,60].map(lv=>({lv,limitCount:4}))}}};
  const pt=v=>({kind:'pct',v,to:'pt',cond:[[7]]});
  const data={servants:people.map(id=>({id,cost:2,r:5,traits:[7],forms:[{t:[7],appearances:[{lc:0}]}]})),
    ces:[{id:41,cost:1,r:5,bond:{base:pt(50),mlb:pt(100)}}],quests:[{id:quest.id,bond:1000}]};
  return bondRace({account,data,quest,options:{},build,...opts});
}

describe('分段实际编成核验',()=>{
  it('后台的部分结果可放行，但不作为派发排序上界',async()=>{
    const upperAsync=vi.fn(async(_ids,line,prev)=>prev?line+1:{best:line,next:1});
    const b=makeBond({upperAsync,floor:100});
    await b.ensure(ids);
    expect(b.known(ids)).toBe(true);
    expect(b.cachedUpper(ids)).toBeNull();
    b.raiseFloor(101);
    await b.ensure(ids);
    expect(b.cachedUpper(ids)).toBe(103);
    expect(upperAsync).toHaveBeenCalledTimes(2);
  });

  it('低分已通过、高分还在排队时停止，只上报一次已过结果并收拢待核验任务',async()=>{
    const controller=new AbortController(),onRoute=vi.fn(),close=vi.fn(),resume=vi.fn();
    let accepted=false,queued=false;
    const bond={stats:{skipped:0},background:0,won:()=>accepted,hasLine:()=>false,beaten:()=>false,
      completedRoute:()=>accepted?proof:null,
      accept:async(_ids,_route,_mc,_ask,_expired,_team,_shape,defer,onVerified)=>{
        accepted=true;
        onVerified(proof,true);
        queued=defer({resume,close});
        controller.abort();
        return true;
      }};
    const ask=vi.fn(async()=>({ok:true,plan:candidate}));
    const out=await run({bond,onRoute,engines:[{ask}],signal:controller.signal});
    expect(queued).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
    expect(out.stats).toMatchObject({found:1,tried:1,cut:0,none:0,unconfirmed:0,stoppedBy:'user'});
    expect(out.teams).toHaveLength(1);
    expect(out.teams[0].run).toMatchObject({ok:true,turns:proof.turns});
    expect(out.slow).toEqual([[expect.any(Number),ids,1,true]]);
    expect(onRoute).toHaveBeenCalledTimes(1);
    expect(onRoute).toHaveBeenCalledWith(expect.objectContaining({ids,turns:proof.turns,coverageModel:'cards-v2'}));
  });

  it.each([true,false])('首台引擎退役后续核不漏不重，最后一份通过 %s',async pass=>{
    const bond=makeBond(),onRoute=vi.fn(),warn=vi.fn(),requests=[];
    const {jobs}=bond.layoutJobs(ids,candidate,null,ids.map(build));
    expect(jobs.length).toBeGreaterThan(3);
    const first={ask:vi.fn(async req=>{
      if(req.mode==='planSearch')return {ok:true,plan:candidate};
      requests.push(req);
      first.retired=true;
      return {ok:true,plan:{...proof,ok:false}};
    })};
    const second={ask:vi.fn(async req=>{
      requests.push(req);
      return {ok:true,plan:{...proof,ok:pass&&requests.length===jobs.length}};
    })};
    const out=await run({bond,onRoute,warn,engines:[first,second]});
    expect(warn).not.toHaveBeenCalled();
    expect(first.ask.mock.calls.map(([req])=>req.mode)).toEqual(['planSearch','planCheck']);
    expect(second.ask).toHaveBeenCalledTimes(jobs.length-1);
    expect(requests).toEqual(jobs.map(j=>j.req));
    expect(out.stats.layoutSlices).toBeGreaterThanOrEqual(2);
    expect(out.stats.found).toBe(Number(pass));
    expect(onRoute).toHaveBeenCalledTimes(Number(pass));
    const {board,backup}=bond.report();
    expect(board).toHaveLength(Number(pass));
    if(pass)expect(backup).toHaveLength(0);
    else expect(backup).toEqual([expect.objectContaining({kind:'layoutsFailed',jobs:jobs.length,left:0})]);
  });
});
