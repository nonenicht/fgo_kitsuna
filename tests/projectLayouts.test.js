import { describe, expect, it } from 'vitest';
import { bindCells } from '../src/solver/locks.js';
import { projectLayouts } from '../src/solver/projectLayouts.js';
import { bondNow } from '../src/solver/bondPool.js';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';

const pool = [11,12,13,14,15];
const boost = { kind:'pct', v:100, to:'pt' };
const data = {
  servants: pool.map(id => ({ id, cost:3, forms:[{t:[]},{t:[1]}] })),
  ces: [{id:40,cost:2}, ...[41,42].map(id=>({id,cost:2,bond:{base:boost,mlb:boost}}))],
  quests:[{id:1,kind:'grand',grand:{key:'100',label:'Saber'},bond:1000},{id:2,bond:1000}],
};
const key = layout => JSON.stringify(layout.slice(0,3).map(c=>[c.kind,c.id,c.ces[0]??null,c.ces[1]??null]));
function setup({grand=true,front=true,fixed=[],options={},variant={ces:['auto','auto']},target=false}={}) {
  const s = {...DEFAULT_SETTINGS, questId:grand?1:2,grands:{100:11},grandSupport2:true,
    topN:1,mode:target?'target':'team',targetId:target?11:null,forms:{11:1}};
  const {inp}=buildInput(data,s);
  const account={ces:{40:{count:1},41:{count:1},42:{count:1}}};
  const locks=bindCells(fixed,options,{data,pool,supports:[{id:21}],account,grandId:inp.grandId,forms:s.forms,supportSlots:inp.supportSlots});
  const P=front?[11,12]:[11,12,13];
  const cells=locks.cells(P,front);
  cells.find(c=>c?.kind==='support').ces=variant.ces;
  const solve=cells=>bondNow(data,{...s,cells},null);
  const best=solve(cells);
  expect(best).toBeTruthy();
  return {f:{P,supFront:front,...best},locks,variant,inp,solve,cells,worth:()=>true};
}

// 独立列出每个礼装位的笛卡尔积，再对每种前排求最好的后排补全。
function direct({f,locks,inp,solve,cells}) {
  const found=new Map();
  const slots=[];
  for(let i=0;i<3;i++) {
    const c=cells[i],sup=c.kind==='support';
    for(let k=0;k<(sup?inp.supportSlots:c.id===inp.grandId?2:1);k++)
      if(c.ces[k]==='auto') slots.push([i,k,[null,...(sup?inp.supAuto:inp.ownAuto)]]);
  }
  function visit(n,c) {
    if(n<slots.length) {
      const [i,k,opts]=slots[n];
      for(const id of opts) {
        const copy=structuredClone(c);
        copy[i].ces[k]=id;
        visit(n+1,copy);
      }
      return;
    }
    const ids=c.flatMap(x=>x&&x.kind!=='support'?x.ces.filter(Number.isInteger):[]);
    if(new Set(ids).size!==ids.length)return;
    const r=solve(c);
    if(!r)return;
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(i!==j){
      const l=[r.layout[i],r.layout[j],r.layout[3-i-j],...r.layout.slice(3)];
      if(locks.matches(l))found.set(key(l),r.score);
    }
  }
  visit(0,cells);
  found.delete(key(f.layout));
  return found;
}

describe('前排战斗配置按羁绊上界展开',()=>{
  it.each([
    ['双方冠位与重复助战礼装',{}],
    ['助战后排只保留最优补全',{front:false}],
    ['普通本指定角色目标',{grand:false,target:true,variant:{ces:['auto']}}],
    ['锁位置、形态、非羁绊礼装、空位和后排礼装',{
      fixed:[{kind:'support',ces:[null,41]}, {id:11,form:1,ces:[40,'auto']}, null, {id:14,ces:[42]}],
      variant:{ces:[null,41]},
    }],
    ['助战候选只允许一张固定礼装',{variant:{ces:[42,'auto']},options:{ownSlots:{2:11}}}],
  ])('%s，与逐个固定后穷举的分数和前排一致',async (_,opts)=>{
    const o=setup(opts), want=direct(o),got=new Map();
    let last=Infinity,calls=0,pulses=0;
    for await(const r of projectLayouts({...o,solve:c=>{calls++;return o.solve(c);}})){
      if(r===null){pulses++;continue;}
      expect(r.score).toBeLessThanOrEqual(last);
      last=r.score;
      expect(o.locks.matches(r.layout)).toBe(true);
      expect(got.has(key(r.layout))).toBe(false);
      got.set(key(r.layout),r.score);
    }
    expect(got).toEqual(want);
    expect(pulses).toBe(calls);
  });
  it('先返回同分换位，动态门槛收紧后不再调用求解器',async()=>{
    const o=setup(),calls=[];
    let floor=-Infinity;
    const g=projectLayouts({...o,worth:x=>x>floor,solve:c=>calls.push(c)});
    expect((await g.next()).value.score).toBe(o.f.score);
    floor=o.f.score;
    expect((await g.next()).done).toBe(true);
    expect(calls).toHaveLength(0);
  });
  it('没有补全也逐次交还调度权，中止后不开始下一次求值',async()=>{
    const o=setup({options:{ownSlots:{1:11,2:12},supportSlot:3}});
    let calls=0,stop=false;
    const g=projectLayouts({...o,stop:()=>stop,solve:()=>{calls++;return null;}});
    expect(await g.next()).toEqual({done:false,value:null});
    stop=true;
    expect((await g.next()).done).toBe(true);
    expect(calls).toBe(1);
  });
});

