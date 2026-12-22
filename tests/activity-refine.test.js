import {describe,expect,it,vi} from 'vitest';
import {refinementEntry,rangesOf} from '../src/planner/refineStages.js';
import {activityCheck,activityHints,compareActivity,validateStages} from '../src/solver/activityRefine.js';
import {refineModel,teamOf} from '../src/solver/practicalRefine.js';
import {linkedTable} from '../src/solver/refineTable.js';

const app=[10,10,10,10,10];
const codes=[1,2].map(id=>({id,level:10,name:'测试'+id,effects:[]}));
const outfit=(id)=>({id,lv:20,limitBreak:false});
function run(team,n,ce){
  const request={quest:{id:23,phase:1,enemyHash:'v1'},mysticCode:codes[0],options:{critAll:42},
    team:team.map((m,i)=>({...structuredClone(m),ce:outfit(ce+i)}))};
  const fixedPlan={critAll:42,critFocus:25,waves:[{np:[0]}],
    fixedTurns:[{target:0,skillTarget:0,skills:[],pattern:[-1,0,0],lockedColors:[3,1]}]};
  return {type:'run',n,o:{cert:{request,fixedPlan}}};
}
function source(){
  const team=[0,1,2].map(i=>({svtId:100+i,lv:120,atkFou:1000,battleForm:2,tdLv:3,
    ce:outfit(800+i),skillLvs:[10,10,10],appendLvs:app,support:i===1}));
  const currentTeam=team.map((m,i)=>({...m,lv:i===0?100:m.lv}));
  return {status:'verified',covered:12,runs:12,
    entry:{battleTeam:team,currentTeam,layout:[{kind:'own'},{kind:'support'},{kind:'own'}],ceLocked:[false,false,false]},
    steps:[run(team,5,101),{type:'buy'},run(team,6,202),run(team,1,101)]};
}
function fixture(){
  const entry=refinementEntry(source());
  const curve=Array.from({length:120},(_,k)=>50*(k+1));
  const model=refineModel({entry,curves:{100:curve,101:curve,102:curve}});
  return {entry,model,codes,width:1};
}
const state=lv=>[{lv,fou:1000,app},null,{lv:120,fou:1000,app}];
const front=(ctx,lv)=>teamOf(ctx,state(lv));
function success(colors=[3,1]){
  return {ok:true,plan:{ok:true,proof:'cards-v2',level:'pick',fixedWeakHand:true,
    turns:[{skills:[],lockedColors:colors,attack:{target:0,cards:[{np:true,svt:0},{svt:0,card:1},{svt:0,card:2}]}}],
    waves:[{level:'pick',pattern:[-1,0,0],lockedIncome:true,choices:[colors.map(c=>'0/'+c)]}]}};
}
const fail={ok:true,plan:{ok:false,fixedWeakHand:true,failAt:0,kind:'damage',reason:'伤害不足'}};
const selected=hint=>hint[0].choices[0].map(x=>x.color);

describe('周回榜全程降配',()=>{
  it('比较时对粗档共同起点继续细化，结果必须覆盖后半段',async()=>{
    const ctx=fixture();
    const compare=async({entry,codes:[mc]})=>({rows:[{
      attack:1000,extra:0,mysticCode:mc,actual:state(120),plan:entry.verification.fixedPlan
    }]});
    const ask=vi.fn(async({team:[m]})=>m.lv>=(m.ce.id===101?105:117)?success():fail);
    const result=await compareActivity({...ctx,codes:codes.slice(0,1),compare,ask});
    expect(result.errors).toEqual([]);
    expect(result.rows[0].actual[0].lv).toBe(117);
    for(const id of [101,202])expect(ask.mock.calls.some(([{team:[m]}])=>m.ce.id===id&&m.lv===117)).toBe(true);
  });
  it('只合并战斗输入相同的区间，锁住阶段礼装和助战，保留账号练度',()=>{
    const row=source(),saved=structuredClone(row);
    const entry=refinementEntry(row),stages=validateStages(entry);
    expect(stages.map(rangesOf)).toEqual(['1–5、12','6–11']);
    expect(entry.ceLocked).toEqual([true,true,true]);
    expect(entry.battleTeam[0].ce.id).toBe(101);
    expect(entry.currentTeam[0]).toMatchObject({lv:100,ce:outfit(101)});
    expect(row).toEqual(saved);
    const {model}=fixture();
    expect(model[1].own).toBe(false);
    expect(model[0]).toMatchObject({ceFixed:true,ceLocked:true,sMin:6000,sMax:7000});
    row.steps[3].o.cert.request.mysticCode=codes[1];
    expect(refinementEntry(row).activityStages).toHaveLength(3);
  });
  it('不完整、未核验、阶段缺记录的计划不能启动降配',()=>{
    for(const change of [r=>r.status='pending',r=>r.covered--,r=>r.steps.pop(),
      r=>r.steps[2].n=0,r=>delete r.steps[3].o.cert,r=>delete r.entry.currentTeam]){
      const row=source();change(row);
      expect(refinementEntry(row)).toBeNull();
    }
  });
  it('拒绝局数遗漏或重叠、形态变化、助战变化或敌阵变化，不向引擎发请求',()=>{
    const ask=vi.fn();
    for(const change of [(e,s)=>s.ranges[0][0]++,(e,s)=>s.ranges[0][0]--,
      e=>e.activityRuns++,(e,s)=>s.verification.request.team[0].battleForm++,
      (e,s)=>s.verification.request.team[1].support=false,(e,s)=>s.verification.request.team[1].tdLv++,
      (e,s)=>s.verification.request.quest.enemyHash='v2',e=>e.ceLocked[0]=false]){
      const {entry}=fixture();change(entry,entry.activityStages[1]);
      expect(()=>activityCheck({entry,ask})).toThrow();
    }
    expect(ask).not.toHaveBeenCalled();
  });
  it('同一份练度逐段验、同一请求并发只试一次，失败定位局数。联动表跟随阶段卡色',async()=>{
    const ctx=fixture(),calls=[];
    const ask=vi.fn(async({team,plan})=>{
      const lv=team[0].lv,ce=team[0].ce.id;
      calls.push([lv,ce]);
      expect(team[1]).toMatchObject({support:true,lv:120,ce:outfit(ce+1)});
      expect(team[2].ce).toEqual(outfit(ce+2));
      if(ce===101)return success();
      if(lv<110||plan.fixedTurns[0].lockedColors?.[0]===3)return fail;
      return success([2,2]);
    });
    const check=activityCheck({entry:ctx.entry,ask});
    const low=await check.detail(front(ctx,100));
    expect(low.ok).toBe(false);expect(low.reason).toContain('6–11');
    const [ok,r]=await Promise.all([check(front(ctx,110)),check.detail(front(ctx,110))]);
    expect(ok).toBe(true);
    expect(activityHints(r).map(selected)).toEqual([[3,1],[2,2]]);
    expect(calls.filter(([lv])=>lv===110)).toEqual([[110,202],[110,202],[110,101]]);
    await check.detail(front(ctx,110));
    expect(ask).toHaveBeenCalledTimes(6);
    const table=await linkedTable({...ctx,check,hintOf:activityHints},state(110));
    expect(table.rows.map(row=>row.actual[0].lv)).toEqual([110,115,120]);
    for(const row of table.rows)expect(table.hints[row.hint].map(selected)).toEqual([[3,1],[2,2]]);
  });
  it('遇到预算上限后，相同练度可以重试，不能视作永久失败',async()=>{
    const ctx=fixture();
    const ask=vi.fn().mockResolvedValueOnce(fail)
      .mockResolvedValueOnce({ok:true,plan:{...fail.plan,budget:true}}).mockResolvedValue(success());
    const check=activityCheck({entry:ctx.entry,ask}),team=front(ctx,110);
    expect(await check(team)).toBe(false);
    expect(await check(team)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(4);
  });
  it('实际短试对每件御主礼装执行两种独立阶段，账号档通过后仍保留每段打法',async()=>{
    const ctx=fixture(),ask=vi.fn(async()=>success());
    const result=await compareActivity({...ctx,ask});
    expect(result.errors).toEqual([]);
    expect(result.rows.map(r=>[r.mysticCode.id,r.stagePlans.length,r.attack])).toEqual([[1,2,0],[2,2,0]]);
    expect(new Set(ask.mock.calls.map(([req])=>req.mysticCode.id+'/'+req.team[0].ce.id)))
      .toEqual(new Set(['1/101','1/202','2/101','2/202']));
  });
  it.each([false,true])('按同一练度重新验证固定礼装和分段混用，禁止拼接不兼容的局部结果（回收受损 %s）',async lost=>{
    const ctx=fixture(),threshold={1:{101:100,202:116},2:{101:115,202:105}};
    const compare=vi.fn(async({entry,model,codes:[mc]})=>{
      const id=entry.battleTeam[0].ce.id;
      expect(model[0].ce.id).toBe(id);
      const lv=threshold[mc.id][id];
      return {rows:[{attack:(lv-100)*50,extra:0,mysticCode:mc,actual:state(lv),plan:entry.verification.fixedPlan}]};
    });
    const ask=vi.fn(async({mysticCode:{id},team})=>{
      const {ce,lv}=team[0];
      if(lost&&id===1&&ce.id===101&&lv>100)return fail;
      return lv>=threshold[id][ce.id]?success():fail;
    });
    const result=await compareActivity({...ctx,compare,ask});
    expect(compare).toHaveBeenCalledTimes(4);
    expect(result.errors).toEqual([]);
    expect(result.rows.map(r=>[r.mysticCode.id,r.actual[0].lv])).toEqual(lost?[[2,115]]:[[1,116],[2,115],[0,105]]);
    for(const row of result.rows){
      expect(row.stagePlans).toHaveLength(2);
      expect(row.hint).toHaveLength(2);
      for(const [k,{mysticCode}] of row.stagePlans.entries()){
        expect(ask.mock.calls.some(([req])=>req.mysticCode.id===mysticCode.id&&
          req.team[0].ce.id===[101,202][k]&&req.team[0].lv===row.actual[0].lv)).toBe(true);
      }
      if(row.mixed)expect(row.stagePlans.map(s=>s.mysticCode.id)).toEqual([1,2]);
    }
  });
});
