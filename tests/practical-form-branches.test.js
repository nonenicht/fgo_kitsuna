import { describe, expect, it, vi } from 'vitest';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bondRace, bondUpper, fixedPlan, hintPlanOf, referenceBond, SUPPORT_BASE } from '../src/solver/verifiedBond.js';
import { backupRow, practicalEntry } from '../src/solver/practicalEntries.js';
import { rearAlternatives } from '../src/solver/rearSwaps.js';
import { frontCeFloors } from '../src/solver/ceFloors.js';

const own=[1,2,3,4,5,6],ids=[1,2,3],quest={id:10,phase:1};
const build=svtId=>({svtId,lv:90,limitCount:4,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0]});
const account={servants:Object.fromEntries(own.map(id=>[id,build(id)])),ces:{},bond:{},grands:[],classBoards:{},mysticCodes:{}};
const group=(...values)=>({t:[],appearances:values.map(lc=>({lc}))});
const data={
  servants:[...own,7].map(id=>({id,cost:2,r:5,traits:[],
    forms:id===1||id===7?[group(0,1,2),group(3,4),{t:[],appearances:[{costume:900}]}]:[group(0,1,2,3,4)]})),
  ces:[],wars:{8:{ev:42}},quests:[{id:10,w:8,bond:1000}],
  eventBond:{42:{1:{self:500,party:0,limits:[0,1,2]}}}
};
const cfg={data,account,quest,options:{},build};
const route={ok:true,level:'np',candidate:true,turns:[{skills:[],attack:{target:0,cards:[{np:true,svt:0}]}}],waves:[{level:'np',cards:[]}]};
const pass=async()=>({ok:true,plan:{...route,proof:'cards-v2',fixedWeakHand:true}});
const fail=async()=>({ok:true,plan:{ok:false,kind:'damage',fixedWeakHand:true}});
const stillRunning=()=>false;
const shapes=(look,order=ids)=>order.map(id=>({own:id===1?look:4,support:null}));
const high=shapes(2),low=shapes(4);
const variants=[Array(6).fill(null)];

describe('按战斗外观分开核验，同一三人只占一个名次',()=>{
  it('参考、真实编成、上界共用具体外观，不串用其他分支的基准证明',async()=>{
    const race=bondRace(cfg);
    const upper=bondUpper(cfg);
    const lo=upper.upper(ids,low),hi=upper.upper(ids,high);
    expect(hi).toBeGreaterThan(lo);
    expect(referenceBond({...cfg,ids,variants,formChoices:[low,high]}).score).toBe(hi);
    const ask=vi.fn(pass);
    const certified={...route,proof:'cards-v2'};
    expect(await race.accept(ids,certified,null,ask,stillRunning,ids.map(build),low)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(race.won(ids,low)).toBe(true);
    expect(race.won(ids,high)).toBe(false);
    expect(race.beaten(ids,high)).toBe(false);
    expect(race.completedRoute(ids,high)).toBeUndefined();
    const order=[2,1,3],choice=shapes(2,order);
    expect(await race.accept(order,certified,null,ask,stillRunning,order.map(build),choice)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].team[1].battleForm).toBe(2);
    expect(race.count()).toBe(1);
    expect(race.report().best).toMatchObject({ids:order,score:hi});
    expect(race.report().best.layout[1]).toMatchObject({id:1,form:0,battleForm:2});
    expect(race.beaten(ids,low)).toBe(true);
    expect(race.beaten(ids,shapes(1))).toBe(true);
    race.raiseFloor(lo);
    expect(race.completedRoute(ids,low)).toBeUndefined();
    expect(race.completedRoute(order,choice)).toBeTruthy();
  });
  it('上界未完成时不误剪，较低分支和较高分支的断点独立',async()=>{
    const upper=bondUpper(cfg),floor=upper.upper(ids,low);
    const upperAsync=vi.fn(async(g,line,p,choice)=>upper.screen(g,line,p,choice));
    const race=bondRace({...cfg,upperAsync,floor});
    await race.ensure(ids,low);
    expect(race.beaten(ids,low)).toBe(true);
    expect(race.known(ids,high)).toBe(false);
    expect(race.beaten(ids,high)).toBe(false);
    await race.ensure(ids,high);
    expect(upperAsync.mock.calls.map(c=>c[3])).toEqual([low,high]);
    expect(race.beaten(ids,high)).toBe(false);
  });
  it('备选保留影响战斗的确切再临，同一羁绊组的其他再临仍需独立复核',async()=>{
    const race=bondRace(cfg),ask=vi.fn(fail);
    for(const f of [1,2])expect(await race.accept(ids,route,null,ask,stillRunning,ids.map(build),shapes(f))).toBe(false);
    expect(ask.mock.calls.map(([q])=>q.team[0].battleForm)).toEqual([1,2]);
    expect(race.manualPending(ids,high)).toBe(true);
    expect(race.manualPending(ids,low)).toBe(false);
    const entry=backupRow(race.report().backup.find(x=>x.formChoice[0].own===2));
    expect(entry.route.formChoice).toEqual(high);
    const result=await race.recheck(ids,entry.route,null,pass,stillRunning,ids.map(build));
    expect(result.win.team[0].battleForm).toBe(2);
    expect(race.report().backup).toHaveLength(0);
  });
  it('锁格、锁外观和允许灵衣约束所有分支；形态按角色映射而非未换位的序号',()=>{
    const cells=[null,{kind:'own',id:1,form:0},null,null,null,null];
    const race=bondRace({...cfg,settings:{cells,battleForms:{o1:2}}});
    expect(race.upperNow(ids,shapes(1))).toBe(-Infinity);
    expect(race.upperNow(ids,low)).toBe(-Infinity);
    expect(race.bestFront(ids,null,high).layout[1]).toMatchObject({id:1,battleForm:2,form:0});
    expect(race.layoutJobs(ids,route,null,ids.map(build),null,null,high).jobs[0].req.team[1].battleForm).toBe(2);
    expect(bondUpper(cfg).upper(ids,shapes(900))).toBe(-Infinity);
    expect(bondRace({...cfg,settings:{costumes:[900]}}).bestFront(ids,null,shapes(900)).layout[0])
      .toMatchObject({id:1,form:2,battleForm:900});
    expect(bondUpper({...cfg,settings:{actualAppearance:true}}).upper(ids,high)).toBe(-Infinity);
  });
  it('按单独编号读取助战上限，默认不超过其实际再临，分支不能偷换成己方',()=>{
    const guest=SUPPORT_BASE+7,team=[2,3,guest],supports={[guest]:{...build(7),support:true,ce:'auto',limitCount:2}};
    const race=bondRace({...cfg,supports});
    const front=look=>[{own:4,support:null},{own:4,support:null},{own:null,support:look}];
    const jobs=choice=>race.layoutJobs(team,route,null,[build(2),build(3),build(7)],null,null,choice).jobs;
    expect(jobs()[0].req.team[2]).toMatchObject({support:true,svtId:7,battleForm:2});
    expect(jobs(front(1))[0].req.team[2].battleForm).toBe(1);
    expect(jobs(front(4))).toHaveLength(0);
    expect(jobs(shapes(2))).toHaveLength(0);
    const branch=[{own:null,support:1},...high.slice(1)];
    const ownAndGuest=bondRace({...cfg,supports:{1:{...build(1),support:true,ce:'auto',battleForm:4}}});
    expect(ownAndGuest.bestFront(ids,null,branch)).toBeNull();
    expect(ownAndGuest.bestFront(ids,1,branch).layout[0]).toMatchObject({kind:'support',battleForm:1});
  });
  it('指定羁绊形态后还原原下标，后排与礼装分配可复算，战斗仍用同一形态',async()=>{
    const settings={forms:{1:1},battleForms:{o1:3},cells:Array(6).fill(null)};
    const race=bondRace({...cfg,settings});
    expect(await race.accept(ids,route,null,pass,stillRunning,ids.map(build),shapes(3))).toBe(true);
    const entry=practicalEntry({...cfg,win:race.report().best});
    expect(entry.layout[0]).toMatchObject({id:1,form:1,battleForm:3});
    expect(entry.battleTeam[0].battleForm).toBe(3);
    expect(rearAlternatives({...cfg,entry,settings}).bond).toBe(entry.bond);
    const engine={request:vi.fn(pass)};
    const out=await frontCeFloors({...cfg,entry,settings,engine,atk:()=>0});
    expect(out.best.bond).toBe(entry.bond);
    expect(out.best.layout[0]).toMatchObject({id:1,form:1,battleForm:3});
    expect(engine.request.mock.calls.every(([q])=>q.team[0].battleForm===3)).toBe(true);
  });
  it('后台线程收到具体分支，返回值和主线程一致',async()=>{
    const dataFile=join(tmpdir(),'kitsuna-forms-'+randomUUID()+'.json');
    await writeFile(dataFile,JSON.stringify(data),{flag:'wx'});
    let worker;
    try{
      worker=new Worker(new URL('../src/solver/practicalBondWorker.js',import.meta.url),{
        workerData:{dataFile,account,quest,frontForms:{1:{battleForm:4,limitCount:4}}}});
      await once(worker,'message');
      for(const formChoice of [low,high]){
        worker.postMessage({id:1,ids,formChoice});
        const [reply]=await once(worker,'message');
        expect(reply.upper).toBe(bondUpper(cfg).upper(ids,formChoice));
      }
    }finally{await worker?.terminate();await unlink(dataFile)}
  });
  it('宝具实际颜色和版本、分支选项经换位仍可用于重放和显示，旧格式不加字段',()=>{
    const normal=hintPlanOf(route,ids,ids)[0];
    expect(normal.chain).toEqual([{np:0}]);
    const t={skills:[{svt:0,skill:1,target:2,choice:0}],proofSkills:[{svt:0,skill:1,tdChoice:2,skillId:912}],
      attack:{target:0,cards:[{np:true,svt:0,color:2,td:5001}]}};
    const r={...route,turns:[t]},order=[3,1,2];
    const hint=hintPlanOf(r,ids,order)[0],fixed=fixedPlan(r,ids,order,42).fixedTurns[0];
    expect(hint.chain).toEqual([{np:1,color:2,td:5001}]);
    expect(hint.skills).toEqual([{svt:1,skill:1,choice:0,tdChoice:2,skillId:912}]);
    expect(fixed.cards).toEqual([{np:true,svt:1,color:2,td:5001}]);
    expect(fixed.skills).toEqual([{svt:1,skill:1,target:0,choice:0,tdChoice:2,skillId:912}]);
  });
});
