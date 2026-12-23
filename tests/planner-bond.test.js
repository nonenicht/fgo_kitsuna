import { describe, it, expect } from 'vitest';
import loadHighs from 'highs';
import { buildOptions } from '../src/planner/bond.js';
import { preparePlan, solvePlan } from '../src/planner/plan.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';
import { evaluateLayout } from '../src/core/bond.js';
import { optimize } from '../src/core/optimizer.js';

const own = (id,ce='auto',mlb) => ({kind:'own',id,ces:[ce,null],
  ...(mlb===undefined?{}:{ceStats:[{lv:1,limitCount:mlb?4:0}]})});
const sup = (ce='auto',mlb) => ({...own(null,ce,mlb),kind:'support'});
const ce = (id,cost,v,cond=null) => ({id,cost,...(v && {bond:{
  base:{v:v/2,kind:'pct',to:'pt',cond},mlb:{v,kind:'pct',to:'pt',cond}}})});
function sample(){
  const quest={id:1,w:1,lv:'90++',bond:1318};
  const data={quests:[quest],wars:{1:{ev:7}},
    servants:Array.from({length:7},(_,i)=>({id:i+1,cost:2+i,traits:[i+1],forms:[{t:[i+1],appearances:[{lc:0}]}]})),
    ces:[ce(11,2),ce(12,4),ce(13,5,100),ce(14,8,200,[[7]]),ce(15,1,50)]};
  const event={id:7,quests:[quest],ces:[
    {id:11,normal:{add:{8:1}},mlb:{add:{8:2}}},
    {id:12,normal:{pct:{9:0.3}},mlb:{pct:{9:0.6}}}
  ]};
  const cells=[own(1),own(2),own(3),sup(13),own(4),own(5)];
  const inventory={11:{normal:2,mlb:1},12:{normal:1,mlb:1}};
  return {quest,data,event,settings:{cells},inventory};
}

describe('活动周回 · 羁绊和库存',()=>{
  it('只锁借用礼装不占库存也不占某一格，与两排分开计算后取最高一致',()=>{
    const a=sample();
    a.settings.cells=[own(1),own(2),null,null,null,null];
    a.inventory={};a.supports=[{id:12,mlb:true}];
    a.event.servantEffects=[{id:6,add:{8:3}}];
    for(const id of [null,6]){
      const scores=[];
      for(const row of ['front','back','']){
        a.settings.supportLock={...sup(11,false),row,id};
        const rows=buildOptions(a);
        expect(rows.length).toBeGreaterThan(0);
        for(const o of rows){
          const at=o.layout.cells.findIndex(c=>c?.kind==='support');
          if(row)expect(at<3).toBe(row==='front');
          const c=o.layout.cells[at];
          expect(c.ces[0]).toBe(11);
          if(id)expect(c.id).toBe(id);
          expect(c.ceBuilds[0].limitBreak).toBe(false);
          expect(o.uses[11]).toBeUndefined();
          expect(o.add[8]).toBeGreaterThanOrEqual(id?4:1);
        }
        scores.push(Math.max(...rows.map(o=>o.bond)));
      }
      expect(scores[2]).toBe(Math.max(scores[0],scores[1]));
    }
  });
  it('同名副本按满破分别计数，借同名礼装不占库存',()=>{
    const s=sample();
    s.settings.cells=[own(1,11,true),own(2,11,false),own(3,11,false),sup(11,false),own(4,12),own(5,13)];
    const rows=buildOptions(s);
    expect(rows).toHaveLength(2);
    for(const o of rows){
      expect(o.add).toEqual({8:5});
      expect(o.uses[11]).toEqual({mlb:1,normal:2});
      expect(o.layout.cells.map(c=>c.ces[0])).toEqual([11,11,11,11,12,13]);
      expect(o.layout.cells.map(c=>c.ceBuilds[0].limitBreak).slice(0,4)).toEqual([true,false,false,false]);
      expect(o.cost).toBe(35);
    }
    expect(rows.map(o=>o.pct[9]).sort()).toEqual([0.3,0.6]);
    s.inventory[11].normal=1;
    expect(()=>buildOptions(s)).toThrow(/超过可用库存/);
  });
  it('选择助战礼装时保持站位并允许借未满破和满破副本',()=>{
    const s=sample();
    s.inventory={};s.settings.cells[3]=sup();
    const result=buildOptions({...s,supports:[{id:12,mlb:false},{id:12,mlb:true}]});
    expect(result.map(x=>x.pct[9]??0).sort()).toEqual([0,0.3,0.6]);
    expect(result.every(x=>x.layout.cells[3].kind==='support'&&!Object.keys(x.uses).length)).toBe(true);
    expect(result[0].bond).toBeGreaterThan(result[1].bond);
    expect(()=>buildOptions({...s,restr:{supportRow:'front'}})).toThrow(/助战在前排/);
    const npc=buildOptions({...s,supports:[{id:12,mlb:true}],restr:{npcSupport:1}});
    expect(npc[0].layout.cells[3].ces[0]).toBeNull();
    expect(npc[0].pct).toEqual({});
  });
  it('锁礼装不锁从者、简化相同掉落时保留未来库存差异和可用性',()=>{
    const s=sample();
    s.settings.cells[0]={kind:'ownAny',ces:[11,null]};
    const rows=buildOptions({...s,variableIds:[12]});
    expect(rows.every(x=>x.layout.cells[0].kind==='own'&&x.layout.cells[0].ces[0]===11)).toBe(true);
    expect(rows.some(x=>x.pct[9]===0.6)).toBe(true);
    expect(rows.some(x=>x.pct[9]===0.3)).toBe(true);
    expect(rows.some(x=>!x.pct[9])).toBe(true);
    s.settings.costLimit=1;
    expect(()=>buildOptions(s)).toThrow(/Cost/);
  });
  it('不携带活动礼装时和只算羁绊一致',()=>{
    const s=sample();
    s.settings={...DEFAULT_SETTINGS,questId:1,topN:1,costLimit:31};
    const expected=optimize(buildInput(s.data,s.settings).inp).results[0];
    const rows=buildOptions({...s,inventory:{}});
    expect(rows).toHaveLength(1);
    expect(rows[0].bond).toBe(expected.score);
    expect(rows[0].cost).toBeLessThanOrEqual(31);
  });
  it('锁定的助战及其形态掉落按实际条件，未指定助战不虚构加成',()=>{
    const s=sample();
    s.settings.cells[3].id=6;
    s.event.servantEffects=[{id:6,limits:[0],pct:{9:0.2}},{id:6,noSupport:true,add:{8:2}}];
    expect(buildOptions({...s,inventory:{}})[0].pct).toEqual({9:0.2});
    expect(buildOptions({...s,inventory:{}})[0].add).toEqual({});
    delete s.settings.cells[3].id;
    expect(buildOptions({...s,inventory:{}})[0].pct).toEqual({});
  });
  it('按账号内实际羁绊礼装副本数填空',()=>{
    const s=sample();
    s.account={ces:{13:{count:2,copies:[{limitCount:0},{limitCount:4}]}}};
    const r=buildOptions({...s,inventory:{}})[0];
    expect(r.layout.cells.filter(x=>x.kind==='own'&&x.ces[0]===13)).toHaveLength(2);
    expect(r.layout.cells.filter(x=>x.kind==='own'&&x.ces[0]===13).map(x=>x.ceBuilds[0].limitBreak).sort()).toEqual([false,true]);
  });
});

describe('活动周回 · 独立礼装候选',()=>{
  const mine=r=>r.layout.cells.filter(c=>c?.kind==='own');
  const borrowed=r=>r.layout.cells.find(c=>c?.kind==='support').ces[0];
  it('未设置和显式 null 都沿用原有羁绊名单和活动库存',()=>{
    const s=sample();
    s.settings.cells[3]=sup();
    Object.assign(s.settings,{ownedCE:{13:false},supportMode:'list',friendCEs:[15]});
    const old=buildOptions(s);
    expect(old.every(r=>borrowed(r)===15 && !mine(r).some(c=>c.ces[0]===13))).toBe(true);
    expect(old.some(r=>r.uses[11]&&r.uses[12])).toBe(true);
    Object.assign(s.settings,{plannerOwnCEs:null,plannerSupportCEs:null});
    expect(buildOptions(s)).toEqual(old);
  });

  it.each([false,true])('两侧空名单都可不戴，不回退到全选，含从者掉落 = %s',mixed=>{
    const s=sample();
    s.settings.cells=[own(1),own(2),own(3),null,null,null];
    Object.assign(s.settings,{plannerOwnCEs:[],plannerSupportCEs:[]});
    if(mixed)s.event.servantEffects=[{id:7,add:{8:1}}];
    const rows=buildOptions(s);
    for(const row of rows){
      expect(row.uses).toEqual({});
      expect(mine(row).every(c=>c.ces[0]==null)).toBe(true);
      expect(borrowed(row)).toBeNull();
    }
    if(mixed)expect(rows.some(r=>r.add[8]===1)).toBe(true);
  });

  it('己方按原始编号筛选全部副本，可启用被全局禁用的实物，不能凭空增加库存',()=>{
    const s=sample();
    s.settings.cells[5]=own(7);
    s.account={ces:{
      13:{count:2,copies:[{limitCount:0},{limitCount:4}]},
      14:{count:2,copies:[{limitCount:4},{limitCount:4}]},
    }};
    s.settings.ownedCE={13:false,15:true};
    // 14 的第二张虚拟副本也必须排除。15 虽被勾选，但账号没有。
    s.settings.plannerOwnCEs=[11,13,15];
    const before=structuredClone(s);
    const rows=buildOptions(s);
    expect(s).toEqual(before);
    for(const row of rows){
      expect(mine(row).every(c=>[null,11,13].includes(c.ces[0]))).toBe(true);
      expect(row.uses[12]).toBeUndefined();
      expect(mine(row).filter(c=>c.ces[0]===13).map(c=>c.ceBuilds[0].limitBreak).sort()).toEqual([false,true]);
    }
    expect(rows.some(r=>r.uses[11]?.normal===2 && r.uses[11]?.mlb===1)).toBe(true);
  });

  it('锁定格优先于两侧空名单，活动礼装仍扣原库存，额外副本不会漏入自动格',()=>{
    const s=sample();
    s.settings.cells=[own(1,11,false),own(2,12,true),own(3),sup(11,true),{kind:'ownAny',ces:[13,null]},own(5)];
    s.account={ces:{13:{count:2,copies:[{limitCount:4},{limitCount:4}]}}};
    Object.assign(s.settings,{plannerOwnCEs:[],plannerSupportCEs:[]});
    const rows=buildOptions({...s,variableIds:[12],allowBondSupport:false});
    expect(rows).toHaveLength(1);
    expect(rows[0].layout.cells.map(c=>c.ces[0])).toEqual([11,12,null,11,13,null]);
    expect(rows[0].uses).toEqual({11:{normal:1,mlb:0},12:{normal:0,mlb:1}});
    expect(rows[0].add).toEqual({8:3});
    expect(rows[0].pct).toEqual({9:0.6});
    s.inventory[11].normal=0;
    expect(()=>buildOptions(s)).toThrow(/超过可用库存/);
  });

  it('助战羁绊名单覆盖全局指定，自选活动助战独立于己方和羁绊开关',()=>{
    const s=sample();
    s.settings.cells[3]=sup();
    Object.assign(s.settings,{supportMode:'list',friendCEs:[13],plannerOwnCEs:[13],plannerSupportCEs:[15]});
    s.supports=[{id:12,mlb:false}];
    const rows=buildOptions(s);
    expect(rows.map(borrowed).sort()).toEqual([12,15]);
    expect(rows.every(r=>mine(r).some(c=>c.ces[0]===13)&&!Object.keys(r.uses).length)).toBe(true);
    const borrowedEvent=buildOptions({...s,allowBondSupport:false});
    expect(borrowedEvent.map(borrowed)).toEqual([12]);
    expect(borrowedEvent[0].pct).toEqual({9:0.3});
    expect(buildOptions({...s,allowBondSupport:false,supports:[]}).map(borrowed)).toEqual([null]);
  });
  it('排除点数礼装只约束自动佩戴，仍按进度优先购买，重新勾选后可使用后续库存',async()=>{
    const s=sample();
    Object.assign(s.event,{currencies:[{id:8}],points:[{id:9,target:230}],
      shop:[{id:90,limit:1,unit:1,ceId:12,cost:{8:10}}]});
    const quest={...s.quest,runs:100,ap:40,items:[{id:8,amount:10,stacks:1},{id:9,amount:100,stacks:1}]};
    const highs=await loadHighs();
    const solve=ids=>{
      s.settings.plannerOwnCEs=ids;
      const plan=preparePlan(s.event,{inventory:{}});
      const options=buildOptions({...s,inventory:plan.maxInventory,variableIds:[12]});
      return solvePlan(highs,plan,[{quest,options}],{limit:3,simplify:0});
    };
    const excluded=solve([]);
    expect(excluded.steps.map(s=>s.type)).toEqual(['run','buy','run']);
    expect(excluded.steps[0].n).toBe(1);
    expect(excluded.runs).toBe(3);
    expect(excluded.inventory[12].normal).toBe(1);
    const enabled=solve([12]);
    expect(enabled.runs).toBe(2);
    expect(enabled.steps.at(-1).o.uses[12].normal).toBe(1);
  });
});

describe('活动周回 · 后排候选范围',()=>{
  const mine = row => row.layout.cells.filter(c=>c?.kind==='own').map(c=>c.id).sort((a,b)=>a-b);
  const profile = { servants:{1:{},2:{},3:{},4:{},6:{},7:{}} };
  it.each([false,true])('锁三人不锁礼装时仅从自选名单补位，按从者计算掉落 = %s',mixed=>{
    const s=sample();
    s.account=profile;
    s.settings.cells=[own(1),own(2),own(3),null,null,null];
    s.settings.rearRange={base:'custom',ids:[4,5]};
    // 7 号拥有高羁绊和高掉落，但不在名单内。5 号是主动选入的未持有从者。
    s.data.eventBond={7:{7:{party:500}}};
    if(mixed)s.event.servantEffects=[{id:7,add:{8:10}},{id:5,add:{8:2}}];
    const rows=buildOptions(s);
    for(const row of rows){
      const cells=row.layout.cells;
      expect(cells.slice(0,3).map(c=>c.id)).toEqual([1,2,3]);
      expect(cells.slice(3).filter(c=>c?.kind==='support')).toHaveLength(1);
      expect(mine(row).every(id=>[1,2,3,4,5].includes(id))).toBe(true);
      const bonus=mixed&&mine(row).includes(5)?2:0;
      expect(row.add[8]??0).toBe(bonus+(row.uses[11]?.normal??0)+2*(row.uses[11]?.mlb??0));
    }
    const best=rows.reduce((a,b)=>a.bond>=b.bond?a:b);
    expect(mine(best)).toEqual([1,2,3,4,5]);
    expect(rows.some(r=>r.uses[11]?.mlb&&r.uses[12]?.mlb)).toBe(true);
    expect(best.layout.cells.some(c=>c?.kind==='own'&&c.ces[0]===13)).toBe(true);
    expect(profile.servants[5]).toBeUndefined();
  });
  it('账号名单可增删，不替换已指定的前排助战和点名后排',()=>{
    const s=sample();
    s.account=profile;
    s.settings.cells=[own(1),{...sup(),id:7},own(2),own(6),null,null];
    s.settings.rearRange={base:'own',add:[5],remove:[1,2,3,6,7]};
    s.event.servantEffects=[{id:5,add:{8:1}},{id:7,pct:{9:0.2}}];
    const rows=buildOptions({...s,inventory:{},supports:[{id:11,mlb:true}]});
    for(const row of rows){
      expect(row.layout.cells.slice(0,4).map(c=>c.id)).toEqual([1,7,2,6]);
      expect(row.layout.cells[1].kind).toBe('support');
      expect(row.pct[9]).toBe(0.2);
      expect(mine(row)).not.toContain(3);
    }
    const borrowed=rows.find(r=>r.add[8]===3);
    expect(borrowed).toBeDefined();
    expect(mine(borrowed)).toEqual([1,2,4,5,6]);
  });
  it('仅锁后排礼装也按候选选人，切换全员和账号范围不改变持有状态',()=>{
    const s=sample();
    s.account=profile;
    s.inventory={11:{normal:1}};
    s.settings.cells=[own(1),own(2),own(3),sup(),{kind:'ownAny',ces:[11,null]},null];
    const run=()=>buildOptions(s)[0];
    expect(mine(run())).not.toContain(5);
    s.settings.rearRange={base:'all',remove:[6,7]};
    const expanded=run();
    expect(mine(expanded)).toEqual([1,2,3,4,5]);
    expect(expanded.layout.cells[4].ces[0]).toBe(11);
    s.settings.rearRange={base:'own',remove:[6,7]};
    expect(mine(run())).toEqual([1,2,3,4]);
  });
  it('空的自选名单不回退到全员，保留点名从者和助战，不给空位装备礼装',()=>{
    const s=sample();
    s.settings.rearRange={base:'custom',ids:[]};
    s.settings.cells=[own(1),own(2),own(3),null,null,null];
    for(const row of buildOptions(s)){
      expect(mine(row)).toEqual([1,2,3]);
      expect(row.layout.cells.filter(c=>c?.kind==='support')).toHaveLength(1);
      const copies=Object.values(row.uses).reduce((n,c)=>n+c.normal+c.mlb,0);
      expect(copies).toBeLessThanOrEqual(3);
    }
    s.settings.cells=Array(6).fill(null);
    expect(()=>buildOptions(s)).toThrow(/没有能编入/);
  });
});

it('同时选人和礼装时逐档与独立穷举核对，不漏掉活动加成从者、前排、Cost 或再临形态',()=>{
  const s=sample();
  s.event.servantEffects=[{id:7,add:{8:1}},{id:6,add:{8:1}},{id:2,limits:[1],pct:{9:0.3}}];
  s.data.servants[1].forms.push({t:[7],appearances:[{lc:1}]});
  s.data.eventBond={7:{2:{self:200},6:{party:50}}};
  s.inventory={11:{normal:1}};
  s.settings={...DEFAULT_SETTINGS,questId:1,topN:1,costLimit:33,cells:[own(1),own(2),null,sup(13),null,null],bond15:{7:1,5:2}};
  const {inp}=buildInput(s.data,s.settings);
  inp.ceCost[11]=2;
  const best=new Map(),slots=[0,1,2,4,5],layout={cells:s.settings.cells.map(c=>c?.kind==='support'?c:null)};
  function check(i,ids,ces,bonus,form){
    if(i===slots.length){
      const val=evaluateLayout(inp,layout);
      if(val.problems.length)return;
      const key=[bonus,form,ces.has(11)].join('/');
      best.set(key,Math.max(best.get(key)??0,val.total));
      return;
    }
    const idx=slots[i];
    if(i>=2){layout.cells[idx]=null;check(i+1,ids,ces,bonus,form);}
    for (const id of i<2?[i+1]:[3,4,5,6,7]){
      if(ids.has(id))continue;
      ids.add(id);
      for(const x of [11,13,14,15,null]){
        if(ces.has(x))continue;
        if(x)ces.add(x);
        for(const f of id===2?[0,1]:[0]){
          layout.cells[idx]={...own(id,x),form:f};
          check(i+1,ids,ces,bonus+(id>=6?1:0)+(x===11?1:0),form||f);
        }
        if(x)ces.delete(x);
      }
      ids.delete(id);
    }
  }
  check(0,new Set(),new Set(),0,0);
  const got=new Map(buildOptions(s).map(x=>[[x.add[8]??0,x.pct[9]?1:0,!!x.uses[11]].join('/'),x.bond]));
  expect(got).toEqual(best);
});
