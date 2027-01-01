import {describe,it,expect} from 'vitest';
import {previewNps,defaultMove,targetDraft} from '../src/ui/manual-scene.js';
import {model,start,cast,endTurn,currentColor,availableNp,resourceKey} from '../src/solver/temporal.js';
import {openingNp} from '../src/solver/openingNp.js';
import {fixedPlan} from '../src/solver/proofPlan.js';
import {discreteState,refineModel,refineStart} from '../src/solver/practicalRefine.js';
import {gaugeSlots,variableIncome} from '../src/solver/refineCards.js';
import {conditionalRoutes} from '../src/solver/conditionalRoutes.js';

const cards=[{id:10},{id:11},{id:12}];
const rules={
  10:{np:{card:1,range:'全体'},special:{0:{targetNp:true,turn:3}}},
  11:{np:{card:2,range:'辅助'},special:{1:{tdSelect:true,turn:1,options:[{idx:2,card:3,range:'单体'},{idx:1,card:2,range:'全体'}]}}},
  12:{np:{card:1,range:'单体'},special:{0:{buttons:[{idx:2,card:1,range:'全体',turn:-1},{idx:1,card:1,range:'单体',turn:-1}]}}}
};
const copy={svt:0,skill:0,target:1},shift={svt:1,skill:1,target:1,tdChoice:2};
const show=(skills,w=0)=>previewNps([{skills}],w,cards,rules).nps;
describe('点选技能和目标',()=>{
  it('跟随施技当时的宝具，切面、上移、撤销后重新算，按钮编号不等于颜色',()=>{
    expect(show([copy,shift])[0]).toMatchObject({card:2,source:'辅助',range:'全体'});
    expect(show([shift,copy])[0]).toMatchObject({card:3,source:'单体',range:'全体'});
    expect(show([shift,copy],1).map(x=>x.card)).toEqual([3,2,1]);
    expect(show([shift,copy],3).map(x=>x.card)).toEqual([1,2,1]);
    expect(show([shift])[0].card).toBe(1);
    expect(show([{svt:2,skill:0,target:2,choice:0}],2)[2].range).toBe('全体');
    expect(defaultMove(0,0,rules[10].special[0],1)).toEqual({svt:0,skill:0,target:0});
    expect(defaultMove(1,1,rules[11].special[1],3).tdChoice).toBe(2);
  });
  it('主宝具按开场形态选，变身后再复制时按新形态，不能用备用宝具优先级覆盖主宝具',()=>{
    const s={noblePhantasms:[{id:5,num:99,priority:50},{id:3,priority:3},{id:4,priority:4},{id:1,num:1,priority:6}],
      svtChange:[{beforeTreasureDeviceIds:[1]}]};
    expect(openingNp(s).id).toBe(4);
    expect(openingNp(s,[{tds:[4]}]).id).toBe(3);
    const change={id:11,form:3};
    const merged={...rules,11:{np:{card:2,range:'全体'},views:{1:{np:{card:1,range:'单体'},special:{2:{transform:change}}}}}};
    const shift={svt:1,skill:2,target:1};
    const run=skills=>previewNps([{skills}],0,cards,merged,[4,1,4]);
    expect(run([]).nps[1]).toMatchObject({card:1,range:'单体'});
    expect(run([shift,copy]).nps[0]).toMatchObject({card:2,source:'全体'});
    expect(run([copy,shift]).nps[0]).toMatchObject({card:1,source:'单体'});
    expect(run([shift]).used[0].transform).toEqual(change);
    expect(run([shift]).mechanics[1]).toBeUndefined();
  });
  it('保留场地空位，异步返回不能改掉已指定的选敌',()=>{
    const fixed={target:3,skillTarget:0,explicitTargets:true},draft={steps:[{target:0,skillTarget:0},fixed]};
    const fields=Array(2).fill([{field:3},{field:5}]);
    const normalized=targetDraft(draft,fields);
    expect(normalized.steps).toEqual([{target:3,skillTarget:3},fixed]);
    expect(targetDraft(normalized,fields)).toBe(normalized);
    expect(draft.steps[0].target).toBe(0);
  });
});
const make=(initial)=>{
  const effects=[
    {skill:1,type:'tdTypeChange',turn:3,target:'self'},{skill:1,type:'gainNp',v:5000,target:'self'},
    {skill:2,type:'gainNp',v:3000,target:'ptOne'},
    {skill:3,type:'gainNp',v:3000,target:'ptOther'},
    {skill:3,type:'upNpdamage',target:'self',v:200,turn:3},
  ];
  const owner={color:1,initial,attackNp:true,turnDebit:10,conditionalNp:true,effects,
    timing:[{copiesNp:true,targeted:true,branches:['np:attack','np:support']},{},{zeroCost:20}]};
  const other={color:2,initial:20,attackNp:true,effects:[{type:'tdTypeChange',target:'self',skill:1,turn:1}],
    timing:[{tdColors:[2,3,null]}]};
  return {...model([owner,other,{color:1,initial:20,attackNp:false,effects:[]}],null),order:[0,1,0]};
};
describe('自动提名与精准降配的条件 NP',()=>{
  it.each([[19,20,0],[20,20,1],[20.5,20,1],[21,50,1],[100,50,1]])('起手 %d，实扣和余量分别判断',(v,allies,n)=>{
    const ctx=make(v),zero=cast(ctx,start(ctx),2,0,0);
    expect(availableNp(zero,0)).toBe(v<21?100:0);
    expect(zero.active.filter(x=>x.e.type==='upNpdamage')).toHaveLength(n);
    expect(zero.np.slice(1)).toEqual([allies,allies]);
    const after=cast(ctx,zero,0,1,0);
    expect(after.np[0]).toBe(v<21?0:50);
    expect(cast(ctx,after,1,1,0).np[1]).toBe(allies+30);
    const next=endTurn(ctx,after,0,[[0,40]]);
    expect(availableNp(next,0)).toBe(30);
    expect(availableNp(endTurn(ctx,zero,0,[]),0)).toBe(0);
  });
  it('只有真实的可选颜色进入时序，后续复制按目标当时的颜色，换色有时限',()=>{
    const ctx=make(20),s=start(ctx),owner=ctx.skills[0];
    expect(owner.actions.map(a=>[a.target,a.branch])).toEqual([[0,'np:attack'],[1,'np:attack'],[2,'np:support']]);
    expect(ctx.skills[3].actions.map(a=>a.tdChoice)).toEqual([1,2]);
    expect(cast(ctx,s,3,1,0,{tdChoice:3})).toBeNull();
    const green=cast(ctx,s,3,1,0,{tdChoice:2});
    const first=cast(ctx,green,0,1,0);
    const prior=cast(ctx,cast(ctx,s,0,1,0),3,1,0,{tdChoice:2});
    expect(currentColor(ctx,first,0)).toBe(3);
    expect(currentColor(ctx,prior,0)).toBe(2);
    expect(resourceKey(first)).not.toBe(resourceKey(prior));
    const next=endTurn(ctx,first,0,[]);
    expect(currentColor(ctx,next,1)).toBe(2);
    expect(currentColor(ctx,next,0)).toBe(3);
  });
  it('礼装初始 10 NP 时，追加二关闭或满级都失败，仍可命中中间档',async()=>{
    const t={svtId:10,lv:90,atkFou:1000,appendLvs:[0,10,0,0,10]};
    const entry={verification:{fixedPlan:{gaugeSlots:[0],fixedTurns:[]}},
      battleTeam:[t,{svtId:11},{svtId:12}],currentTeam:[{...t,appendLvs:[0,0,0,0,10]}],
      layout:[{kind:'own'},{},{}]};
    const model=refineModel({entry,curves:{10:Array.from({length:120},(_,i)=>i*50+100)}});
    const levels=[];
    const check=async team=>{
      const level=team[0].appendLvs[1];levels.push(level);
      const np=10+(level===0?0:level===10?20:9+level);
      const ctx=make(np),s=cast(ctx,start(ctx),2,0,0);
      return availableNp(s,0)>=100&&s.active.some(b=>b.e.type==='upNpdamage');
    };
    const result=await refineStart({entry,model,check,width:1});
    expect(levels).toEqual(expect.arrayContaining([10,0,1]));
    for(const state of Object.values(result.starts))expect(discreteState(model,state)[0].app[1]).toBe(1);
  });
  it('不扩展普通队，换位时重新映射条件槽和技能目标，活动各阶段保留',()=>{
    expect(conditionalRoutes([{}],[{},{},{}],Array(3),null,()=>{throw Error()})).toEqual([]);
    const plan=fixedPlan({gaugeSlots:[0],waves:[{level:'np'}],turns:[{skills:[copy,shift],attack:{target:3,cards:[{np:true,svt:0,color:3}]}}]},[10,11,12],[11,12,10],42);
    expect(plan.gaugeSlots).toEqual([2]);
    expect(plan.fixedTurns[0].skills).toEqual([{...copy,svt:2,target:0},{...shift,svt:0,target:0}]);
    const entry={activityStages:[{verification:{fixedPlan:plan}}]};
    expect(gaugeSlots(entry)).toEqual([2]);
    expect(variableIncome(entry)).toBe(true);
  });
});
