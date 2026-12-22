// 运行中应用参考打法。羁绊走生产计算器，延迟返回的战斗请求由替身控制。
import fs from 'node:fs';
import {describe,it,expect,vi} from 'vitest';
import {bondRace} from '../src/solver/verifiedBond.js';
import {runPractical,referenceFloor,practicalSetup,watchMemory,startEngines} from '../src/solver/practicalRun.js';
import {race} from '../src/solver/practicalRace.js';

vi.mock('../src/solver/questTeams.js',async original=>({
  ...await original(),
  teamStream:({reading})=>({groups:reading.groups,compare:()=>0}),
  planScript:()=>({waves:[[0],[1],[2]],spend:0,mcSpend:0}),
}));
vi.mock('../src/solver/chargeHint.js',()=>({chargeHint:()=>null}));

const ids=[1,2,3],people=[1,2,3,4,5];
const svt=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],atkFou:1000,hpFou:1000,
  cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
const makeAccount=ids=>({kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},ces:{},
  servants:Object.fromEntries(ids.map(id=>[id,svt(id)]))});
const account={...makeAccount(people),ces:{41:{count:3,lv:60,limitCount:4,copies:ids.map(()=>({lv:60,limitCount:4}))}}};
const pt=v=>({kind:'pct',v,to:'pt',cond:[[7]]});
const data={
  servants:people.map(id=>({id,cost:2,r:5,traits:[7],forms:[{t:[7],appearances:[{lc:0}]}]})),
  ces:[{id:41,cost:1,r:5,bond:{base:pt(50),mlb:pt(100)}}],quests:[{id:91,bond:1000}]
};
const quest={id:91,phase:1},make=opts=>bondRace({account,data,quest,options:{},build:()=>null,...opts});
const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:0,np:true}]}}],waves:[{level:'np',cards:[]}]};
const check=ok=>({ok:true,plan:{...route,ok,fixedWeakHand:true}});
const accept=(b,ask,group=ids)=>b.accept(group,route,null,ask,()=>false,
  group.map(id=>({...svt(id),ce:{id:41,lv:100,limitBreak:true}})));

describe('在同一轮提高参考羁绊',()=>{
  it('旧榜、同分备选、完成标记一起刷新，不用参考代替战斗验证',async()=>{
    const b=make(),other=[2,3,4];
    await accept(b,async()=>check(true));
    await accept(b,async()=>check(false),other);
    const {board,backup}=b.report();
    expect(board).toHaveLength(1);
    expect(backup).toHaveLength(1);
    const score=board[0].score;
    expect(backup[0].score).toBe(score);
    b.raiseFloor(score-1);
    expect(b.count()).toBe(1);
    expect(b.beaten(other)).toBe(false);
    b.raiseFloor(score);
    expect(b.report()).toMatchObject({board:[],backup:[],best:null,wins:[]});
    expect(b.count()).toBe(0);
    expect(b.won(ids)).toBe(false);
    expect(b.completedRoute(ids)).toBeUndefined();
    expect(b.manualPending(other)).toBe(false);
    expect(()=>b.raiseFloor(score-1)).toThrow('降低');
    expect(()=>b.raiseFloor(Infinity)).toThrow();
    expect(b.beaten(other)).toBe(true);
    expect(b.beaten(ids)).toBe(true);
  });
  it.each([true,false])('实际编成核验中参考线抬高，旧返回（通过 %s）不入两榜，也不继续派发',async pass=>{
    const onWin=vi.fn(),onBackup=vi.fn(),b=make({onWin,onBackup});
    const score=b.upperNow(ids);
    const ask=vi.fn(async()=>{b.raiseFloor(score);return check(pass)});
    expect(await accept(b,ask)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(onWin).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
    expect(b.completedRoute(ids)).toBeUndefined();
    expect(b.report()).toMatchObject({board:[],backup:[]});
  });
  it('新线比手动榜首低时不放宽，等于手动榜首时严格超分，半算的上界不能据此剪枝',async()=>{
    const upperAsync=vi.fn(async(_ids,line,prev)=>prev?line-1:{best:line,next:1});
    const b=make({manualBest:()=>9800,upperAsync});
    b.raiseFloor(9500);
    await b.ensure(ids);
    expect(upperAsync.mock.calls[0][1]).toBe(9800);
    expect(b.known(ids)).toBe(true);
    b.raiseFloor(9800);
    expect(b.known(ids)).toBe(false);
    expect(b.beaten(ids)).toBe(false);
    await b.ensure(ids);
    expect(upperAsync.mock.calls[1].slice(1)).toEqual([9801,{best:9800,next:1}]);
    expect(b.beaten(ids)).toBe(true);
  });
  it('应用后马上按新线预取在途和排队组的上界，不重新启动战斗',async()=>{
    const hooks={},upperAsync=vi.fn(async()=>1000);
    const bond=make({upperAsync});
    const ask=vi.fn(async()=>{
      bond.raiseFloor(1000);
      hooks.referenceUpdated();
      await new Promise(resolve=>setTimeout(resolve,10));
      expect(upperAsync).toHaveBeenCalledTimes(2);
      return check(true);
    });
    const reading={groups:[ids,[2,3,4]].map(ids=>[{ok:true,ids,plan:0}])};
    const out=await race({reading,roster:[],codes:[],rules:{},engines:[{ask}],quest,options:{},build:svt,bond,seconds:5,
      onReady:()=>{},warn:()=>{},hooks});
    expect(out.groupCount).toBe(2);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(upperAsync.mock.calls.map(c=>c[1])).toEqual([1001,1001]);
    expect(bond.stats.skipped).toBe(2);
    expect(out.stats.found).toBe(0);
  });
});

const dataDir=process.env.KITSUNA_DATA||'D:/dev/chaldea-data/dist';
it.skipIf(!fs.existsSync(dataDir+'/version.json')||!fs.existsSync('public/data/data.json'))('真实数据试伤期间申请：直接算出同一最高分，保留旧线，停止后旧函数失效',async()=>{
  const data=JSON.parse(fs.readFileSync('public/data/data.json','utf8'));
  const id=94161108,people=[605300,106500,100100],guest=2800100;
  const cells=Array(6).fill(null);
  const s={questCandidates:{[id]:{mode:'custom',ids:people}},borrowRosters:{ordinary:{base:'custom',ids:[guest],row:'front'}},cells};
  const o={data,account:makeAccount(people),s,quest:{id,phase:1},dataDir,waves:3,bondSettings:s};
  const ref={enabled:true,cells:[{kind:'own',id:people[0]},{kind:'own',id:people[1]},{kind:'support',id:guest}].map(c=>({...c,ces:['auto',null]}))};
  const expected=referenceFloor({...o,s:{...s,reference:ref}},practicalSetup(o));
  const controller=new AbortController(),boards=[];
  let apply,saved;
  const ask=vi.fn(async req=>{
    expect(req.mode).toBe('probe');
    if(!saved){
      saved=apply;
      expect(apply(ref)).toEqual(expected);
      expect(boards[0]).toMatchObject({board:[],backup:[],reference:expected});
      expect(()=>apply({...ref,cells:[]})).toThrow();
      expect(boards).toHaveLength(1);
      controller.abort();
      expect(()=>apply(ref)).toThrow('停止');
    }
    return {ok:false};
  });
  const out=await runPractical({...o,engines:[{ask}],signal:controller.signal,bindReference:fn=>{apply=fn},onBoard:b=>boards.push(b)});
  expect(out.report.reference).toEqual(expected);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(apply).toBe(null);
  expect(()=>saved(ref)).toThrow('停止');
},15000);

function pauseControl(){
  let start=null,total=0,waiting,release;
  return {
    get paused(){return start!=null},
    begin(){start=performance.now();waiting=new Promise(r=>{release=r})},
    resume(){total+=performance.now()-start;start=null;release()},
    wait(){return waiting},
    elapsedMs(){return total+(start==null?0:performance.now()-start)}
  };
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const simulate=(pause,ask,extra)=>race({
  pause,reading:{groups:[[{ok:true,ids,plan:0}]]},roster:[],codes:[],rules:{},engines:[{ask}],quest,options:{},build:svt,
  bond:make(),seconds:5,onReady:()=>{},warn:()=>{},...extra
});
describe('暂停后沿用原进度',()=>{
  it('在途试打和实际复核自然完成后等待，继续不重发，暂停不计入时限',async()=>{
    const pause=pauseControl();
    const ask=vi.fn(async()=>{
      if(ask.mock.calls.length<3)pause.begin();
      return check(true);
    });
    const bond={
      stats:{skipped:0},hasLine:()=>false,won:()=>false,beaten:()=>false,
      async accept(ids,r,mc,request){
        await request({mode:'verify1'});
        await request({mode:'verify2'});
        return true;
      }
    };
    let done=false;
    const result=simulate(pause,ask,{bond,seconds:.25}).finally(()=>{done=true});
    await delay(320);
    expect(done).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    pause.resume();
    await delay(30);
    expect(done).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
    pause.resume();
    const out=await result;
    expect(ask.mock.calls.map(([r])=>r.mode)).toEqual(['planSearch','verify1','verify2']);
    expect(out.stats.found).toBe(1);
    expect(out.slow[0][0]).toBeLessThan(.25);
  });
  it('暂停时收到参考线，恢复后先预取上界，已判追不上的不再复核',async()=>{
    const pause=pauseControl(),hooks={},upperAsync=vi.fn(async()=>1000),bond=make({upperAsync});
    const ask=vi.fn(async()=>{
      if(ask.mock.calls.length===1){
        pause.begin();
        await pause.wait();
        await delay(20); // 在途结果稍晚于后台预取完成。上界没算完之前仍允许继续核验。
      }
      return check(true);
    });
    const result=simulate(pause,ask,{bond,hooks});
    await delay(10);
    bond.raiseFloor(1000);
    hooks.referenceUpdated();
    await delay(10);
    expect(upperAsync).not.toHaveBeenCalled();
    pause.resume();
    const out=await result;
    expect(upperAsync).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(out.stats.found).toBe(0);
  });
  it('生产和消费都暂停时可直接终止，未列完的不标完成',async()=>{
    const pause=pauseControl(),controller=new AbortController(),ask=vi.fn(),onReady=vi.fn();
    pause.begin();
    const result=simulate(pause,ask,{signal:controller.signal,onReady});
    await delay(20);
    expect(ask).not.toHaveBeenCalled();
    controller.abort();
    pause.resume();
    const out=await result;
    expect(ask).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
    expect(out.stats.stoppedBy).toBe('user');
  });
  it('启停期间不加开引擎，内存监控恢复后可继续扩容',async()=>{
    const pause=pauseControl(),free=()=>100*2**30,pool={workers:[],start:vi.fn(async n=>{
      for(let i=0;i<n;i++)pool.workers.push({});
      return [{}];
    })};
    pause.begin();
    const {engines,grow}=await startEngines(pool,{want:3,bondThreads:1,free,cpus:8,pause});
    expect(engines).toHaveLength(1);
    const watch=watchMemory({engines,free,settleMs:0,max:3,grow,pause});
    try{
      watch.tick();
      expect(pool.start).toHaveBeenCalledTimes(1);
      pause.resume();
      watch.tick();
      await watch.busy();
      expect(engines).toHaveLength(2);
    }finally{watch.stop()}
  });
  it.skipIf(!fs.existsSync(dataDir+'/version.json')||!fs.existsSync('public/data/data.json'))('试伤中途暂停不发第二档，也不用重发第一档',async()=>{
    const data=JSON.parse(fs.readFileSync('public/data/data.json','utf8'));
    const pause=pauseControl(),controller=new AbortController(),id=94161108,people=[605300,106500,100100];
    const ask=vi.fn(async()=>{
      if(ask.mock.calls.length===1){pause.begin();return {ok:true}}
      controller.abort();
      return {ok:false,cancelled:true};
    });
    const result=runPractical({data,account:makeAccount(people),s:{questCandidates:{[id]:{mode:'custom',ids:people}}},
      quest:{id,phase:1},engines:[{ask}],signal:controller.signal,pause,dataDir,seconds:5,waves:3,bondSettings:{}});
    await delay(30);
    expect(ask).toHaveBeenCalledTimes(1);
    pause.resume();
    const out=await result;
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls.map(([q])=>q.mode)).toEqual(['probe','probe']);
    expect(out.stats.stoppedBy).toBe('user');
  },15000);
});
