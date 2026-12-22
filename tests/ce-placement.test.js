import {describe,it,expect,vi} from 'vitest';
import {assignFront,moveEntry,moveEquipment,signature} from '../src/solver/cePlacement.js';
import {bestSchedule,improvePlacement} from '../src/solver/refinePlacement.js';
import {refinementEntry} from '../src/planner/refineStages.js';
import {PlacementEditor} from '../src/ui/ce-swap.jsx';
import {mergeRechecks} from '../src/ui/practical-options.jsx';
import {refineModel} from '../src/solver/practicalRefine.js';
const slots=[0,0,1000,1000,2000,2000].map((atk,i)=>({kind:i===1?'support':'own',id:i+1,
  ce:i===3?null:{id:11+i,lv:100,limitBreak:true},free:i!==1,atk:i===3?0:atk}));
function make(){
  const team=slots.slice(0,3).map((s,i)=>({svtId:s.id,ce:s.ce,lv:1,atkFou:i===2?3000:2000,appendLvs:[10,10,10,10,10]}));
  const layout=slots.map(s=>({kind:s.kind,id:s.id,ces:[s.ce?.id??null],ceBuilds:[s.ce]}));
  return {key:'1/2/3|0|base',bond:123,placement:slots,layout,battleTeam:team,ceLocked:[true,true,true],
    currentTeam:team.map(x=>({...x,atkFou:2000})),verification:{fixedPlan:{waves:[{np:[2]}],fixedTurns:[{skills:[],cards:[{svt:2,np:true}]}]},request:{team,options:{},quest:{id:1}}}};
}
const walk=x=>Array.isArray(x)?x.flatMap(walk):typeof x==='object'&&x?[x,...walk(x.props?.children)]:[];
describe('固定六格概念礼装',()=>{
  it('空位可交换，其他格和人物不动，拒绝借用锁格、复制和无效索引',()=>{
    const e=make(),out=moveEntry(e,[3,1,2,0,4,5]);
    expect(out.battleTeam[0].ce).toBeUndefined();
    expect(out.layout[3].ceBuilds[0]).toEqual(e.placement[0].ce);
    expect(out.verification.request.team).toBe(out.battleTeam);
    expect(out.currentTeam[0].ce).toBeUndefined();
    expect(e.layout[0].ces).toEqual([11]);
    for(const order of [[1,0,2,3,4,5],[0,1,2,3,4,4],[6,1,2,3,4,5],[1,2]])expect(()=>moveEquipment(slots,order)).toThrow();
    expect(()=>moveEquipment(slots.map((s,i)=>i? s:{...s,free:false}),[3,1,2,0,4,5])).toThrow();
  });
  it('每次选择交换两个来源格，可连续交换，不能移动助战',()=>{
    let change=null;
    const select=()=>walk(PlacementEditor({slots,change,onChange:x=>change=x,data:{}})).filter(x=>x.type==='select');
    expect(select()).toHaveLength(5);
    select()[0].props.onChange({currentTarget:{value:'4'}});
    select()[1].props.onChange({currentTarget:{value:'0'}});
    expect(change).toEqual({key:signature(slots),order:[4,1,0,3,2,5]});
    expect(select().map(x=>x.props.value)).toEqual([4,0,3,2,5]);
  });
  it('所有锁位组合与暴力分配对拍，优先取最高白值，再比较练度缺口',()=>{
    for(let mask=0;mask<64;mask++){
      const p=slots.map((s,i)=>({...s,kind:'own',free:!!(mask&1<<i)}));
      const cost=(i,j)=>Math.max(0,[400,2000,1100][i]-p[j].atk);
      const a=assignFront(p,cost,true);
      let best=Infinity;
      function visit(i,used,loss){
        if(i===3){best=Math.min(best,loss);return}
        if(!p[i].free)return visit(i+1,used,loss);
        for(let j=0;j<6;j++)if(p[j].free&&!(used&1<<j))visit(i+1,used|1<<j,loss+cost(i,j)-10000*p[j].atk);
      }
      visit(0,0,0);
      expect(a.cost-10000*a.atk).toBe(best);
    }
  });
  it('多段取共同练度，特殊效果位置保持不动',()=>{
    const p=slots.map((s,i)=>i===4?{...s,effect:s.ce.id}:s);
    const a=bestSchedule([slots,p],[0,0,1000]);
    expect(a.need).toEqual([0,0,0]);
    expect(a.orders[1][4]).toBe(4);
    expect(a.orders[1][2]).toBe(5);
    expect(bestSchedule([slots,undefined],[0,0,1000]).need).toEqual([0,0,1000]);
  });
  it('换位后省 1000 芙芙，只有整队复核通过才可用，手动指定时不覆盖',async()=>{
    const entry=make(),curves={1:[10000],3:[12000]},model=refineModel({entry,curves});
    const actual=model.map(m=>m.own?{lv:1,fou:m.fouMax,app:m.appMax}:null);
    const ask=vi.fn(async()=>({ok:true,plan:{ok:true,proof:'cards-v2',level:'np',fixedWeakHand:true,
      turns:[{skills:[],attack:{cards:[{svt:2,np:true}]}}],waves:[{level:'np'}]}}));
    const opt={entry,model,curves,rows:[{actual,ok:true}],ask,signal:new AbortController().signal};
    const got=await improvePlacement(opt);
    expect(got.value.actual[2].fou).toBe(2000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].team.map(x=>x.ce.id).sort()).toEqual([12,15,16]);
    expect(await improvePlacement({...opt,entry:{...entry,manualPlacement:true}})).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await improvePlacement({...opt,ask:async()=>({ok:true,plan:{ok:false,fixedWeakHand:true,kind:'damage'}})})).toBeNull();
    expect(actual[2].fou).toBe(3000);
  });
  it('活动同前排同打法合并核验，后排不同的格不跨段借用',()=>{
    const entry=make();
    const steps=[slots,moveEquipment(slots,[0,1,2,4,3,5])].map(placement=>({type:'run',n:1,o:{
      placement,layout:{cells:entry.layout},cert:entry.verification}}));
    const item=refinementEntry({entry,steps,status:'verified',covered:2,runs:2});
    expect(item.activityStages).toHaveLength(1);
    expect(item.activityStages[0].placement.map(s=>s.free)).toEqual([true,false,true,false,false,true]);
    expect(slots[4].free).toBe(true);
  });
  it('全程降配换位后每段都要能打，不能拿首段的证书覆盖另一段',async()=>{
    const entry=make(),curves={1:[10000],3:[12000]},model=refineModel({entry,curves});
    entry.activityRuns=2;
    entry.activityStages=[1,2].map(n=>({...entry,ranges:[[n,n]],verification:{...entry.verification,
      request:{...entry.verification.request,mysticCode:{id:n,level:10}}}}));
    const actual=model.map(m=>m.own?{lv:1,fou:m.fouMax,app:m.appMax}:null);
    let pass=false;
    const ask=vi.fn(async q=>({ok:true,plan:!pass&&q.mysticCode.id===2?{ok:false,fixedWeakHand:true,kind:'damage'}:{
      ok:true,proof:'cards-v2',level:'np',fixedWeakHand:true,turns:[{skills:[],attack:{cards:[{svt:2,np:true}]}}],waves:[{level:'np'}]}}));
    const opt={entry,model,curves,rows:[{actual,ok:true}],ask,signal:new AbortController().signal};
    expect(await improvePlacement(opt)).toBeNull();
    pass=true;
    const got=await improvePlacement(opt);
    expect(got.value.stagePlans.map(s=>s.mysticCode.id)).toEqual([1,2]);
    expect(got.value.actual[2].fou).toBe(2000);
    expect(ask).toHaveBeenCalledTimes(4);
  });
  it('相同三人同分换位覆盖对应行，不挤掉其他编成',()=>{
    const a=make(),b=moveEntry(a,[4,1,2,3,0,5]);
    const out=mergeRechecks({board:[a]},[{key:'r#placement-1',entry:b}]);
    expect(out.board).toEqual([b]);
    expect(out.extra).toEqual([]);
  });
});
