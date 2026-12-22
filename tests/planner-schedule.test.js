import {describe,it,expect} from 'vitest';
import {arrangePlan} from '../src/planner/schedule.js';

const party={to:'pt',kind:'pct',v:100,cond:[[7]]};
const self={to:'self',kind:'flat',v:50};
const data={ces:[{id:1},{id:2},{id:3},{id:4,bond:{base:party,mlb:party}},
  {id:5,bond:{base:self,mlb:self}},{id:6},{id:7}]};
function run(cards,n=1,gain=1){
  const cells=cards.map((x,i)=>{
    const id=Math.abs(x)||null;
    return {kind:i===3?'support':'own',id:101+i,form:0,ces:[id,null],
      ceBuilds:[id?{id,lv:i+10,limitCount:x<0?4:0,limitBreak:x<0}:null,null]};
  });
  return {type:'run',n,o:{questId:10,gain:{1:gain},layout:{cells},bond:123,cost:44,uses:{}}};
}
const ids=s=>s.o.layout.cells.map(c=>c.ces[0]);
const order=r=>r.steps.map(s=>s.type==='run'?s.o.gain[1]:s.type);
const buy={type:'buy',id:2,cost:{1:10},qty:1};
const reward={type:'reward',id:2,pointId:1,at:10,qty:1};

describe('周回编成的换装整理',()=>{
  it('保留相同礼装及满破档，移动时整张副本一起移动，原方案和输入均不变',()=>{
    const original={runs:9,ap:360,bond:1107,minimal:true,maxBond:true,inventory:{1:{normal:2}},
      steps:[run([-1,1,4,3,2,6],5),run([1,7,-1,3,4,2],4)]};
    const locks=[{kind:'own',id:101,ces:['auto',null]}];
    const before=structuredClone({original,locks,data});
    const r=arrangePlan(original,{},data,locks);
    expect({original,locks,data}).toEqual(before);
    expect({...r,steps:[]}).toEqual({...original,steps:[]});
    expect(ids(r.steps[1])).toEqual([1,1,4,3,2,7]);
    expect(r.steps[1].o.layout.cells.map(c=>c.ceBuilds[0].lv)).toEqual([12,10,14,13,15,11]);
    expect(r.steps.map(s=>s.sameLoadout)).toEqual([false,false]);
    expect(r.steps[1].o.layout.cells.map(c=>c.id)).toEqual([101,102,103,104,105,106]);
  });

  it('助战、指定的空礼装位、佩戴者自身加成和未知礼装不参与调换',()=>{
    const a=run([1,2,5,4,0,99]), b=run([5,4,99,2,0,1]);
    const fixed=[null,null,null,null,{kind:'own',ces:[null,null]}];
    const r=arrangePlan({steps:[a,b]}, {},data,fixed);
    expect(ids(r.steps[1])).toEqual(ids(b));
    const c=run([1,2,3,4,0,0]),d=run([2,1,3,4,0,0]);
    const locked=arrangePlan({steps:[c,d]}, {},data,[{kind:'ownAny',ces:[2,null]}]);
    expect(ids(locked.steps[1])).toEqual(ids(d));
  });

  it('跨购买、奖励、合并和互换能识别无需换装，但不可跨节点重排',()=>{
    const a=run([1,2,3,4],10),b=run([3,1,2,4],3);
    const trade={type:'trade',from:1,to:2,n:1,pay:10,get:1};
    const steps=[a,buy,b,reward,{type:'merge',id:2,qty:1},a,trade,b];
    const r=arrangePlan({steps},{balances:{1:20}},data);
    expect(r.steps.map(s=>s.type==='run'?s.n:s.type)).toEqual([10,'buy',3,'reward','merge',10,'trade',3]);
    expect(r.steps.filter(s=>s.type==='run').map(s=>s.sameLoadout)).toEqual([false,true,true,true]);
    expect(r.steps.filter(s=>s.type==='run').map(ids)).toEqual([ids(a),ids(a),ids(a),ids(a)]);
  });

  it('同段可以把相同编成排在一起，次数和各自收益不变',()=>{
    const a=run([1,2,3,4],2,1),b=run([1,2,6,4],4,2),c=run([2,3,1,4],3,1);
    const steps=[a,b,c];
    const r=arrangePlan({steps},{},data);
    expect(r.steps.filter(s=>s.sameLoadout)).toHaveLength(1);
    expect(r.steps.map(s=>[s.n,s.o.gain[1]]).sort()).toEqual([[2,1],[3,1],[4,2]]);
  });

  it.each([buy,reward])('不得因换装提前触发优先事件 $type',action=>{
    const steps=[run([1,2,3,4],1,3),{type:'trade',from:1,to:2,n:1,pay:2,get:1},
      run([1,2,6,4],2,1),run([1,2,3,4],1,10),action];
    const r=arrangePlan({steps},{balances:{1:0},actions:[action]},data);
    expect(order(r)).toEqual([3,'trade',1,10,action.type]);
  });

  it('同名礼装满破状态变化、从者或形态有变化都要提示',()=>{
    const steps=[run([1,2,3,4]),buy,run([-1,2,3,4]),buy,run([-1,2,3,4]),buy,run([-1,2,3,4])];
    steps[4].o.layout.cells[0].id=301;
    steps[6].o.layout.cells[0].id=301;
    steps[6].o.layout.cells[1].form=1;
    const r=arrangePlan({steps},{},data);
    expect(r.steps.filter(s=>s.type==='run').map(s=>s.sameLoadout)).toEqual([false,false,false,false]);
  });
});
