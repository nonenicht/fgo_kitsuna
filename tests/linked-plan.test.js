import loadHighs from 'highs';
import {beforeAll,describe,expect,it} from 'vitest';
import {runLinkedTask,linkedTask} from '../src/planner/linked-run.js';
import {priorityTask,runPriority,frontRetry} from '../src/planner/priority.js';
import {refinementEntry} from '../src/planner/refineStages.js';
import {setupLinkedPlan,linkedProposals,linkedRemix,validateLinked,ordinaryEquivalent} from '../src/planner/linked-plan.js';
import {buildOptions} from '../src/planner/bond.js';
import {solvePlan} from '../src/planner/plan.js';

let solver;
beforeAll(async()=>{solver=await loadHighs()});
const own=(id,ce='auto')=>({kind:'own',id,ces:[ce,null]});
const sup=(id,ce='auto')=>({kind:'support',id,ces:[ce,null]});
const w={team:[{svtId:1,battleForm:3},{svtId:2},{svtId:3}]};
const borrowed={team:[{svtId:1,battleForm:3},{svtId:6,support:true},{svtId:3}]};
const copy=(normal,mlb)=>({normal,mlb});
const bond=(id,v)=>({id,cost:2,bond:{base:{to:'pt',kind:'pct',v:v/2},mlb:{to:'pt',kind:'pct',v}}});
function fixture(withPoints=false){
  const quest={id:10,lv:'90++',bond:1200,w:1};
  const q={id:10,phase:1,runs:100,ap:40,items:[{id:8,amount:10,stacks:2}]};
  const event={id:7,quests:[q],currencies:[{id:8}],points:[],
    ces:[{id:11,normal:{add:{8:1}},mlb:{add:{8:2}}}],
    shop:[{id:1,cost:{8:70},limit:1}]};
  const data={quests:[quest],wars:{1:{ev:7}},ces:[{id:11,cost:4},{id:12,cost:5},bond(13,100),bond(14,200)],
    servants:Array.from({length:8},(_,i)=>({id:i+1,cost:4,traits:[i+1],
      forms:[{t:[i+1],appearances:[{lc:4}]}]}))};
  data.servants[0].forms.push({t:[2],appearances:[{lc:3}],cost:7});
  const p={inventory:{11:copy(0,1)},supports:[{id:11,mlb:true}]};
  if(withPoints){
    event.points.push({id:9,target:140});
    q.items.push({id:9,amount:10,stacks:1});
    event.ces.push({id:12,normal:{pct:{9:.3}},mlb:{pct:{9:.6}}});
    event.shop.push({id:2,ceId:12,cost:{8:25},limit:1});
    event.rewards=[{ceId:12,pointId:9,qty:1,at:70}];
    p.inventory[12]=copy(3,0);
  }
  return {data,event,p,q,solver,settings:{costLimit:110}};
}

function draft(team=w.team){
  return {team,options:{},mysticCode:{id:10},requestQuest:{id:10,phase:1},hint:[{wave:1,skills:[],nps:[0]}],
    fixedPlan:{waves:[{np:[0]}],fixedTurns:[{pattern:[-1,0,0],skills:[]}]}};
}
const yes={ok:true,plan:{ok:true,level:'np',proof:'cards-v2',fixedWeakHand:true,
  turns:[{skills:[],attack:{cards:[{np:true,svt:0}]}}],waves:[{level:'np'}]}};
const no={ok:true,plan:{ok:false,kind:'np',reason:'NP不足'}};
describe('活动优先与普通搜索复用',()=>{
  it('一张普通掉落礼装有时减少局数、有时没有。空位、库存、助战和目标一起判定',()=>{
    const a=fixture();
    a.p.supports=[];
    a.p.inventory[11]=copy(1,0);
    const fast=setupLinkedPlan(a);
    expect(fast.N).toBe(6);
    expect(ordinaryEquivalent(fast,a.settings)).toBe(false);
    a.event.shop[0].cost[8]=9;
    const same=setupLinkedPlan(a);
    expect(same.N).toBe(1);
    expect(ordinaryEquivalent(same,a.settings)).toBe(true);
    for(const delta of [{costLimit:99},{plannerOwnCEs:[]},{plannerSupportCEs:[]},{cells:[own(3)]},
        {allowBondSupport:false},{rearRange:{base:'list'}}])
      expect(ordinaryEquivalent({...same,p:{...same.p,...delta}},a.settings)).toBe(false);
    a.event.shop[0].cost[8]=70;
    a.p.inventory={};
    const none=setupLinkedPlan(a);
    expect(none.N).toBe(7);
    expect(ordinaryEquivalent(none,a.settings)).toBe(true);
    a.p.supports=[{id:11,mlb:true}];
    expect(ordinaryEquivalent(setupLinkedPlan(a),a.settings)).toBe(false);
  });
  it('同一份战斗证明只在前排配置完全相同时复用，空库存无需再次开引擎',async()=>{
    const a=fixture();
    a.p.inventory={};a.p.supports=[];
    const ctx=setupLinkedPlan(a);
    const original=await runLinkedTask(ctx,linkedTask(ctx,draft()),async()=>yes);
    expect(original.status).toBe('verified');
    const run=original.steps.find(s=>s.o).o;
    const win={...draft(run.cert.request.team),bond:run.bond,coverageModel:'cards-v2',coverage:100};
    const match=await runLinkedTask(ctx,linkedTask(ctx,win),async()=>{throw Error('重复核验')});
    expect(match).toMatchObject({checks:0,covered:7,bond:run.bond*7,status:'verified'});
    expect(match.steps.find(s=>s.o).o.cert.method).toBe('exact');
    const changed=structuredClone(win);
    changed.coverage=90;
    const failed=await runLinkedTask(ctx,linkedTask(ctx,changed),async()=>no);
    expect(failed.status).toBe('pending');
    expect(failed.checks).toBeGreaterThan(0);
  });
  it('部分通过时把稀缺掉落礼装移到后排，再算羁绊，不用试另一种助战',async()=>{
    const a=fixture();
    a.p.supports=[];
    a.p.inventory[11]=copy(1,0);
    a.event.shop[0].cost[8]=62;
    // ATK 高的礼装羁绊低。最后一局直接拼单局羁绊会把打手的礼装挤掉。
    a.data.ces.push(bond(15,65),bond(16,45),bond(17,30),bond(18,20));
    const ctx=setupLinkedPlan(a);
    ctx.account={servants:Object.fromEntries(a.data.servants.map(m=>[m.id,{}])),classBoards:{},grands:[]};
    ctx.ceProfiles=Object.fromEntries(a.data.ces.map(c=>[c.id,{atk:Array(100).fill(c.id*100)}]));
    const g=priorityTask(ctx,[draft(borrowed.team),draft()]);
    let tried=0;
    const r=await runPriority(ctx,g,async req=>{
      tried++;
      return req.team[0].ce?.id===17?yes:no;
    });
    expect(r).toMatchObject({runs:6,covered:6,status:'verified',checks:2,bond:65442});
    expect(tried).toBe(2);
    expect(g.choices[1].task).toBeUndefined();
    const steps=r.steps.filter(s=>s.o);
    expect(steps.map(s=>s.n)).toEqual([5,1]);
    for(const {o} of steps){
      expect(o.cert.request.team.map(m=>m.ce?.id)).toEqual([17,16,15]);
      expect(o.layout.cells.slice(0,3).map(c=>c.ces[0])).toEqual([17,16,15]);
    }
    expect(steps[1].o.layout.cells.slice(3).some(c=>c?.ces[0]===11)).toBe(true);
    expect(validateLinked(ctx,r.steps).bond).toBe(r.bond);
    expect(refinementEntry(r).activityRuns).toBe(6);
  });
  it('只把可在原有局数全程覆盖且更适合输出的下一套前排提前，不增加试跑或放宽目标',()=>{
    const a=fixture();
    a.p.supports=[];
    a.p.inventory[11]=copy(1,0);
    a.event.shop[0].cost[8]=62;
    a.data.ces.push(bond(15,65),bond(16,45),bond(17,30));
    const ctx=setupLinkedPlan(a),task=linkedTask(ctx,draft());
    const base={key:'base',score:2},high={key:'high',score:4};
    // 模拟原排程能用同一前排，但核验没过。更强前排只适配有掉落礼装的阶段。
    const hasDrop=o=>o.layout.cells.some(c=>c?.ces[0]===11);
    task.memo={cache:new Map(),rejected:new Set(['base']),score:x=>x.score,
      list:o=>hasDrop(o)?[base,high]:[base,{key:'a',score:1},{key:'b',score:0}]};
    const r=frontRetry(ctx,task,0);
    expect(r.runs).toBe(ctx.N);
    expect(r.steps.filter(s=>s.o).every(s=>hasDrop(s.o))).toBe(true);
    expect(validateLinked(ctx,r.steps).bond).toBe(r.bond);
    expect(frontRetry(ctx,task,r.bond)).toBeUndefined();
    expect(frontRetry({...ctx,plan:{...ctx.plan,actions:[{}]}},task,0)).toBeUndefined();
    high.score=2;
    expect(frontRetry(ctx,task,0)).toBeUndefined();
  });
  it('先试活动排程靠前的身份，没过再换另一排。真实配置通过才可入榜和降配',async()=>{
    const a=fixture();
    const ctx=setupLinkedPlan(a);ctx.account={servants:{},classBoards:{},grands:[]};
    const other=draft(w.team.map((m,i)=>i===1?{...m,support:true}:m));
    const g=priorityTask(ctx,[draft(),other]);
    const first=g.choices[0].front;
    const seen=new Set();
    const r=await runPriority(ctx,g,async x=>{
      const f=x.team.some(m=>m.support);seen.add(f);
      return f===first?no:yes;
    });
    expect(seen.size).toBe(2);
    expect(r).toMatchObject({status:'verified',minimum:true,covered:ctx.N});
    expect(r.entry.verification.coveragePercent).toBeNull();
    expect(r.entry.supFront).toBe(!first);
    expect(refinementEntry(r).activityRuns).toBe(ctx.N);
    expect(r.steps.filter(s=>s.o).every(s=>!!s.o.cert)).toBe(true);
    expect(()=>priorityTask(ctx,[{...draft(),requestQuest:{id:10,phase:2}}])).toThrow(/阶段/);
  });
  it('所有助战都未通过时进待核验。更换打法后仍能继续，手动结果不能被旧失败覆盖',async()=>{
    const ctx=setupLinkedPlan(fixture());ctx.account={servants:{},classBoards:{},grands:[]};
    const g=priorityTask(ctx,[draft(),draft(borrowed.team)]);
    const failed=await runPriority(ctx,g,async()=>no);
    expect(failed.status).toBe('pending');
    expect(refinementEntry(failed)).toBeNull();
    const recovered=await runPriority(ctx,g,async()=>yes,{manual:true});
    expect(recovered.status).toBe('verified');
    const again=await runPriority(ctx,g,async()=>no);
    expect(again.bond).toBe(recovered.bond);
  });
});

describe('战斗榜联动的活动规划',()=>{
  it('只锁助战活动礼装，前排借人与后排助战都能达到下界，逐段保留实际练度',()=>{
    const a=fixture();
    a.p.inventory={};a.p.supports=[];
    a.settings.supportLock={kind:'support',ces:[11,null],ceStats:[{lv:19,limitCount:0}],row:''};
    a.p.supportLock={kind:'support',id:6,ces:['auto',null],row:''};
    const ctx=setupLinkedPlan(a);
    expect(ctx.N).toBe(6);
    expect(ordinaryEquivalent(ctx,a.settings)).toBe(false);
    for(const party of [w,borrowed]){
      const {list}=linkedProposals(ctx,party);
      expect(list.length).toBeGreaterThan(0);
      const result=list[0];
      expect(result.runs).toBe(6);
      for(const step of result.steps.filter(x=>x.o)){
        const cells=step.o.layout.cells;
        const who=cells.findIndex(c=>c?.kind==='support');
        expect(who<3).toBe(party===borrowed);
        expect(cells[who]).toMatchObject({id:6});
        expect(cells[who].ces[0]).toBe(11);
        expect(cells[who].ceBuilds[0]).toMatchObject({lv:19,limitBreak:false,limitCount:0,locked:true});
        expect(step.o.uses[11]).toBeUndefined();
      }
      const wrong=structuredClone(result.steps);
      wrong.find(x=>x.o).o.layout.cells.find(c=>c?.kind==='support').ceBuilds[0].lv=20;
      expect(()=>validateLinked(ctx,wrong)).toThrow(/助战礼装练度/);
    }
    expect(()=>linkedProposals(ctx,{team:borrowed.team.map(m=>m.support?{...m,svtId:7}:m)})).toThrow(/冲突/);
  });
  it('三名己方已锁，助战替换第二人时，原从者和礼装一起退后，全程核验及手动换位沿用锁定',async()=>{
    const a=fixture();
    a.p.inventory[11]=copy(1,0);
    a.settings.cells=[own(1),{...own(2,11),ceStats:[{lv:17,limitCount:0},null]},own(3),own(7),own(8),null];
    a.settings.supportLock={...sup(6,11),ceStats:[{lv:20,limitCount:4},null],row:''};
    const ctx=setupLinkedPlan(a);
    const source=structuredClone(ctx.cells);
    const task=linkedTask(ctx,draft(borrowed.team));
    expect(task.list.length,task.notes.join('，')).toBeGreaterThan(0);
    const r=await runLinkedTask(ctx,task,async()=>yes);
    expect(r.status).toBe('verified');
    for(const {o} of r.steps.filter(x=>x.o)){
      expect(o.layout.cells.map(c=>c.id)).toEqual([1,6,3,7,8,2]);
      expect(o.layout.cells[1].ceBuilds[0]).toMatchObject({id:11,lv:20,limitBreak:true});
      expect(o.layout.cells[5].ceBuilds[0]).toMatchObject({id:11,lv:17,limitBreak:false});
      expect(o.placement[5].free).toBe(false);
      expect(o.uses[11].normal).toBe(1);
    }
    expect(ctx.cells).toEqual(source);
    const tampered=structuredClone(r.steps);
    tampered.find(t=>t.o).o.layout.cells[5].id=4;
    expect(()=>validateLinked(ctx,tampered)).toThrow(/冲突/);
    const ownOnly=linkedProposals(ctx,w);
    expect(ownOnly.list.length).toBeGreaterThan(0);
    expect(ownOnly.list[0].steps.find(t=>t.o).o.layout.cells.map(c=>c.id)).toEqual([1,2,3,7,8,6]);
  });
  it('单排、固定具体位置、只锁礼装可组合，位置或突破冲突时不启用错误排程',()=>{
    const a=fixture();
    a.settings.supportLock={kind:'support',ces:[11],row:'front',ceStats:[{lv:19,limitCount:0}]};
    a.p.supportLock={kind:'support',ces:['auto'],row:'back'};
    expect(()=>setupLinkedPlan(a)).toThrow(/位置冲突/);
    a.p.supportLock={kind:'support',ces:[11],row:'',ceStats:[{lv:1,limitCount:4}]};
    expect(()=>setupLinkedPlan(a)).toThrow(/冲突/);
    a.p.supportLock=null;
    a.p.cells=[null,sup(6),null,null,null,null];
    const ctx=setupLinkedPlan(a);
    expect(ctx.cells[1]).toMatchObject({id:6,ces:[11,null]});
    expect(()=>linkedProposals(ctx,w)).toThrow(/冲突|不符/);
    expect(linkedProposals(ctx,borrowed).list.length).toBeGreaterThan(0);
  });
  it('从活动页指定的助战礼装可带到两排，不能被全自动助战候选替代',()=>{
    const a=fixture();
    a.p.supportLock={kind:'support',ces:[11,null],row:'',ceStats:[{lv:1,limitCount:4}]};
    a.p.inventory={};a.p.allowBondSupport=false;a.p.supports=[];
    const ctx=setupLinkedPlan(a);
    expect(ctx.N).toBe(5);
    for(const party of [w,borrowed]){
      const {list}=linkedProposals(ctx,party);
      expect(list[0].runs).toBe(5);
      expect(list[0].steps.find(x=>x.o).o.layout.cells.find(c=>c?.kind==='support').ces[0]).toBe(11);
    }
  });
  it('单独算出最低局数，实际队伍仍逐段重算。无点数时允许用掉落更高的布局',()=>{
    const args=fixture();
    const ctx=setupLinkedPlan(args);
    expect(ctx.N).toBe(4);
    const {list,pool}=linkedProposals(ctx,w);
    expect(list.length).toBeGreaterThan(0);
    expect(list.map(x=>x.bond)).toEqual(list.map(x=>x.bond).sort((a,b)=>b-a));
    for(const r of list){
      expect(r).toMatchObject({runs:4,ap:160,minimal:true,maxBond:false});
      expect(validateLinked(ctx,r.steps).bond).toBe(r.bond);
      expect(r.balance[8]).toBeGreaterThanOrEqual(70);
      for(const {o} of r.steps.filter(s=>s.o)){
        expect(o.layout.cells[0].form).toBe(1);
        expect(o.layout.cells.slice(0,3).map(c=>c.id)).toEqual([1,2,3]);
        expect(o.layout.cells.findIndex(c=>c?.kind==='support')).toBeGreaterThanOrEqual(3);
      }
    }
    expect(linkedRemix(ctx,[])).toBeNull();
    expect(linkedRemix(ctx,pool)?.runs).toBe(ctx.N);
    expect(linkedRemix(ctx,pool.filter(x=>!x.add[8]))).toBeNull();
    const bad=structuredClone(list[0]);
    bad.steps[0].n++;
    expect(()=>validateLinked(ctx,bad.steps)).toThrow(/局数/);
    expect(args.settings.cells).toBeUndefined();
  });
  it('优先兑换、奖励与满破都按发生时机验算，与独立规划的最低次数相同',()=>{
    const args=fixture(true),ctx=setupLinkedPlan(args);
    const {list}=linkedProposals(ctx,borrowed);
    const reference=solvePlan(solver,ctx.plan,[{quest:ctx.q,options:buildOptions({
      ...args,quest:ctx.quest,inventory:ctx.plan.maxInventory,supports:ctx.p.supports,
      settings:{...ctx.settings,cells:[{...own(1),form:1},sup(6),own(3),null,null,null]}
    })}],{simplify:0});
    expect(reference.minimal).toBe(true);
    expect(ctx.N).toBe(reference.runs);
    expect(list.length).toBeGreaterThan(0);
    for(const r of list){
      expect(r.runs).toBe(ctx.N);
      expect(r.bond).toBeLessThanOrEqual(reference.bond);
      expect(r.steps.filter(s=>!s.o).map(s=>s.type)).toEqual(['buy','reward','merge']);
      expect(r.inventory[12]).toEqual(copy(0,1));
      expect(r.balance[9]).toBeGreaterThanOrEqual(140);
      const bad=structuredClone(r);
      bad.steps.find(s=>s.o).o.uses[12]=copy(0,1);
      expect(()=>validateLinked(ctx,bad.steps)).toThrow(/库存/);
    }
  });
  it('战斗和活动两边锁定同时生效，助战前排、后排形态、候选和满破不能互换',()=>{
    const a=fixture();
    a.settings.cells=[own(1),null,null,null,own(4,13),null];
    a.p.cells=[null,sup(6,11),{kind:'ownAny',ces:[11,null]},null,own(4),null];
    a.p.cells[1].ceStats=[{limitCount:0,lv:1}];
    a.p.rearRange={base:'custom',ids:[5,8]};
    a.p.supports=[];
    a.p.plannerOwnCEs=[];
    a.p.plannerSupportCEs=[];
    const ctx=setupLinkedPlan(a),{list}=linkedProposals(ctx,borrowed);
    expect(ctx.N).toBe(5);
    expect(list.length).toBeGreaterThan(0);
    for(const r of list)for(const {o} of r.steps.filter(s=>s.o)){
      const cells=o.layout.cells;
      expect(cells[1]).toMatchObject({kind:'support',id:6,ces:[11]});
      expect(cells[1].ceBuilds[0].limitBreak).toBe(false);
      expect(cells[2].ces[0]).toBe(11);
      expect(cells[4]).toMatchObject({id:4,ces:[13,null]});
      expect(cells.map(c=>c.id).sort()).toEqual([1,3,4,5,6,8]);
      expect(cells.filter(c=>c.ces[0]!=null)).toHaveLength(3);
    }
    expect(()=>linkedProposals(ctx,w)).toThrow(/冲突/);
    expect(()=>linkedProposals(ctx,{team:[{svtId:1,battleForm:5},...borrowed.team.slice(1)]})).toThrow(/形态/);
    a.p.cells[4]=own(7);
    expect(()=>setupLinkedPlan(a)).toThrow(/冲突/);
  });
  it('空候选名单、明确助战不带礼装，和账号库存缺省均影响最低次数',()=>{
    const args=fixture();
    args.p.plannerOwnCEs=[];
    args.p.cells=[null,null,null,sup(null,null),null,null];
    const ctx=setupLinkedPlan(args);
    expect(ctx.N).toBe(7);
    expect(linkedProposals(ctx,w).list[0].runs).toBe(7);
    const auto=fixture();
    delete auto.p.inventory;
    auto.account={ces:{11:{copies:[{limitCount:4},{limitCount:4}]}}};
    expect(setupLinkedPlan(auto).p.inventory[11]).toEqual(copy(0,2));
  });
  it('保留战斗外观和助战锁定礼装等级，拒绝外观、格子和助战站位不符的记录',()=>{
    const args=fixture();
    args.data.servants[0].forms[1].appearances.push({costume:10005,lc:2});
    args.settings.cells=[null,{...sup(6,13),ceStats:[{limitCount:2,lv:33}]}];
    args.settings.battleForms={o1:10005};
    args.p.cells=[null,sup(6)];
    const ctx=setupLinkedPlan(args);
    const costume={team:[{svtId:1,battleForm:10005},...borrowed.team.slice(1)]};
    const {list}=linkedProposals(ctx,costume);
    expect(list.length).toBeGreaterThan(0);
    for(const {o} of list[0].steps.filter(s=>s.o)){
      expect(o.layout.cells[0]).toMatchObject({battleForm:10005,form:1});
      expect(o.layout.cells[1].ceBuilds[0]).toMatchObject({lv:33,limitCount:2,limitBreak:false});
    }
    expect(()=>linkedProposals(ctx,borrowed)).toThrow(/形态/);
    expect(()=>linkedProposals(ctx,{...costume,layout:[{...own(1),form:0}]})).toThrow(/形态/);
    args.p.cells=[null,null,null,sup(7)];
    expect(()=>setupLinkedPlan(args)).toThrow(/助战/);
  });
  it('完成后零局，缺少样本和求解未证实时均不冒充最少',()=>{
    const a=fixture();
    a.p.balances={8:70};
    const ctx=setupLinkedPlan(a);
    expect(ctx.N).toBe(0);
    expect(linkedProposals(ctx,w).list).toHaveLength(0);
    a.q.runs=0;
    expect(()=>setupLinkedPlan(a)).toThrow(/样本/);
    a.q.runs=100;
    a.event.servantEffects=[{id:1,add:{8:1}}];
    expect(setupLinkedPlan(a).N).toBe(0);
    const timeout=fixture();
    timeout.solver={solve:(...params)=>({...solver.solve(...params),Status:'Time limit reached'})};
    expect(()=>setupLinkedPlan(timeout)).toThrow(/尚未证实/);
  });
  it('从者改变掉落时，锁定己方与指定助战的实际加成计入下界和逐段核对',()=>{
    const a=fixture();
    a.event.servantEffects=[{id:1,add:{8:1}},{id:6,add:{8:2}}];
    a.p.cells=[own(1),sup(6),own(3)];
    const ctx=setupLinkedPlan(a);
    expect(ctx.N).toBe(3);
    const best=linkedProposals(ctx,borrowed).list[0];
    expect(validateLinked(ctx,best.steps).runs).toBe(3);
    const altered=structuredClone(best.steps);
    altered.find(x=>x.o).o.add[8]++;
    expect(()=>validateLinked(ctx,altered)).toThrow(/加成/);
  });
});
