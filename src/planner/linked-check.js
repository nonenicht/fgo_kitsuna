// 活动联动只复用本轮、本条战斗记录的证书。队员、敌方版本、形态、技能和阈值都随这一条冻结。
import {assertOrder,moveEquipment,signature,identityOrder} from '../solver/cePlacement.js';
import {attackRoles,attackWeight,bestFrontOrder} from '../solver/frontCe.js';
import { linkedLocks } from './linked-locks.js';
import { ceLevelCap } from '../solver/ceStats.js';
import { verified, fixedPlan, hintPlanOf, isCandidate } from '../solver/proofPlan.js';
import { changedNpPlans } from '../solver/npChanges.js';
import { canReselect, refinedPlan, respectsCards, retainCardRules } from '../solver/refineCards.js';
import { cover, repairForms, optionsForGap } from './linked-cover.js';

const slots=[0,1,2], run=s=>s.type==='run';
const normalized=c=>c?.id?{id:c.id,lv:c.lv??100,limitBreak:c.limitBreak??true}:null;
const keyOf=ce=>JSON.stringify(ce.slice(0,3).map(normalized));
const usage=s=>JSON.stringify([s.o.layout.cells.map(c=>[c?.kind,c?.id,c?.form,c?.ceBuilds?.[0]&&normalized(c.ceBuilds[0])]),
  s.o.cert?.request?.mysticCode,s.o.cert?.fixedPlan]);
export function switches(steps){
  let n=0,last;
  for(const s of steps.filter(run)){const k=usage(s);if(last&&k!==last)n++;last=k}
  return n;
}
export function linkedWin(e,q){
  const v=e.verification,r=v?.request;
  if(v?.kind!=='practical'||!r||+q.id!==+r.quest?.id||+q.phase!==+r.quest?.phase)throw Error('战斗记录与当前活动关卡或阶段不一致');
  if(!r.team?.slice(0,3).every(x=>x?.svtId)||r.team.length<3||!v.fixedPlan?.fixedTurns?.length)throw Error('缺少前排实际配置或打法');
  return {team:r.team.slice(0,3),layout:e.layout,bond:e.bond,requestQuest:r.quest,options:r.options,
    mysticCode:r.mysticCode,fixedPlan:v.fixedPlan,coverageModel:v.coverageModel,coverage:v.coveragePercent,hint:v.plan,refineCodes:e.refineCodes};
}
// 仅在己方未锁定位置之间调换全队效果的礼装，不能移动助战、个人羁绊效果或锁空。
export function permutations(ctx,o,catalog,team=[],roles=null,verifiedFronts=null){
  const cells=o.layout.cells;
  if(cells.length!==6)throw Error('活动编成不是六格');
  ctx=linkedLocks(ctx,cells);
  const ce=cells.map((c,i)=>{
    const id=c?.ces?.[0];
    if(!id)return null;
    const b=c.ceBuilds?.[0]??{};
    const lock=ctx.cells?.[i]??(c.kind==='support'?ctx.settings?.supportLock:null);
    const stat=c.kind==='support'&&ctx.supportStats?ctx.supportStats:
      ctx.fixedStats?ctx.fixedStats[i]:lock?.ces?.[0]===id?lock.ceStats?.[0]:null;
    const original=team[i]?.ce?.id===id?team[i].ce:null;
    const limitBreak=b.limitBreak??(b.limitCount==null?original?.limitBreak??true:b.limitCount>=4);
    const cap=ceLevelCap(ctx.data,id,stat?.limitCount??b.limitCount??(limitBreak?4:0));
    const lv=Math.min(cap,stat?.lv??(b.locked&&b.lv?b.lv:ctx.items.has(id)?30:b.lv??original?.lv??cap));
    return {id,lv,limitBreak};
  });
  const free=ce.map((x,i)=>{
    const pinned=ctx.cells?.[i]?.ces?.[0],meta=catalog.get(x?.id);
    return cells[i]?.kind==='own'&&(pinned===undefined||pinned==='auto')&&
      (!x||meta&&(!meta.bond||meta.bond[x.limitBreak?'mlb':'base']?.to==='pt'));
  });
  const byKey=new Map();
  const attack=ce.map(c=>c?ctx.ceProfiles?.[c.id]?.atk?.[c.lv-1]:0);
  const direct=roles&&free.every((x,j)=>!x||Number.isFinite(attack[j]));
  const event=j=>ce[j]&&ctx.items.has(ce[j].id);
  // 活动礼装可有不同的战斗效果。先固定不同效果的位置，剩余羁绊礼装直接分给前排。
  function visit(front){
    const k=front.length;
    if(k===3){
      const missing=slots.filter(j=>!front.includes(j));
      const order=[...front,...[3,4,5].map(j=>front.includes(j)?missing.shift():j)];
      if(direct){
        const movable=order.map((j,i)=>free[i]&&!event(j));
        const sorted=bestFrontOrder(movable,order.map(j=>attack[j]),roles);
        const before=order.slice();
        for(let i=0;i<6;i++)order[i]=before[sorted[i]];
      }
      const equip=order.map(j=>ce[j]),key=keyOf(equip);
      if(!byKey.has(key))byKey.set(key,{ce:equip,order,key});
      return;
    }
    let filled=false;
    for(let j=0;j<6;j++)if(!front.includes(j)&&(k===j||free[j]&&free[k])){
      if(direct&&free[k]&&!event(j)){
        if(filled)continue;
        filled=true;
      }
      visit([...front,j]);
    }
  }
  visit([]);
  // 最高攻击力优先不应挤掉已经核过、原位就能过的前排。多认一种原位，不扩展排列。
  if(direct&&team.length===3){
    const key=keyOf(ce);
    if(!byKey.has(key)&&(verifiedFronts?.has(key)||key===keyOf(team.map(t=>t.ce))))
      byKey.set(key,{ce,order:identityOrder(),key});
  }
  return [...byKey.values()];
}
function reordered(o,v,cert,ctx){
  const orig=o.layout.cells;
  ctx=linkedLocks(ctx,orig);
  const cells=orig.map((c,i)=>{
    if(!c)return c;
    const src=orig[v.order[i]],eq=v.ce[i];
    return {...c,ces:[eq?.id??null,...(c.ces?.slice(1)??[])],
      ceBuilds:[eq?{...src?.ceBuilds?.[0],...eq}:null,...(c.ceBuilds?.slice(1)??[])]};
  });
  const placement=cells.map((c,i)=>{
    const pin=ctx.cells?.[i]?.ces?.[0],ce=v.ce[i],meta=ctx.equipMap.get(ce?.id);
    const free=c?.kind==='own'&&(pin===undefined||pin==='auto')&&(!ce||!!meta&&
      (!meta.bond||meta.bond[ce.limitBreak?'mlb':'base']?.to==='pt'));
    return {kind:c?.kind,id:c?.id,ce,free,atk:ce?ctx.ceProfiles?.[ce.id]?.atk?.[ce.lv-1]??null:0,
      effect:ctx.items.has(ce?.id)?ce.id:null};
  });
  return {...o,layout:{...o.layout,cells},placement,cert:cert??null};
}
function asCert(request,result,method,rules){
  if(!verified(result)||result.fixedWeakHand!==true||result.turns.length!==request.plan.waves.length)return null;
  return {request,result,method,hint:hintPlanOf(result,slots,slots),
    fixedPlan:refinedPlan(result,{...rules,critAll:request.options?.critAll??42,critFocus:request.options?.critFocus??25})};
}
function exact(w){
  if(w.coverageModel!=='cards-v2'||w.coverage!==100||!w.hint?.length||w.hint.length!==w.fixedPlan?.waves?.length)return null;
  return {request:{mode:'planCheck',quest:w.requestQuest,team:w.team,mysticCode:w.mysticCode,options:w.options,plan:w.fixedPlan},
    hint:w.hint,fixedPlan:w.fixedPlan,method:'exact'};
}
export function createCheck(ctx,w){
  const cache=new Map(),original=exact(w);
  if(original)cache.set(keyOf(w.team.map(s=>s.ce)),original);
  const catalog=ctx.equipMap??=new Map(ctx.data.ces.map(c=>[c.id,c]));
  const points=new Set(ctx.event.ces.filter(x=>Object.keys(x.mlb?.pct??{}).length).map(x=>x.id));
  const weights=[0,0,0];
  for(const t of w.fixedPlan.fixedTurns)for(const i of t.pattern??[])if(i<0)weights[-1-i]++;
  const roles=attackRoles(w.fixedPlan);
  const variants=new WeakMap();
  function list(o){
    if(!variants.has(o.layout))variants.set(o.layout,permutations(ctx,o,catalog,w.team,roles,cache));
    return variants.get(o.layout);
  }
  const score=x=>x.ce.slice(0,3).reduce((sum,c,j)=>{
    const meta=ctx.ceProfiles?.[c?.id],atk=meta?.atk?.[c?.lv-1];
    if(!Number.isFinite(atk))return sum+(1+4*weights[j])*(c?.id===w.team[j].ce?.id?9:points.has(c?.id)?6:catalog.get(c?.id)?.r??0);
    const r=roles[j],fx=meta[c.limitBreak?'mlb':'base']??{};
    const card=r.colors.reduce((v,n,k)=>v+n*(fx['card'+k]??0),0);
    // 仅在覆盖段数相同的候选中比较。OC 的收益随宝具而变，只用于平分偏好。
    const bonus=(r.np+r.face)*((fx.upAtk??0)+(fx.upDamage??0))+r.np*(fx.upNpdamage??0)+card;
    return sum+atk*attackWeight(r)+10*bonus+(r.np&&fx.upChagetd?0.5:0)+(c.id===w.team[j].ce?.id?0.01:0);
  },0);
  return {cache,list,score,known:o=>list(o).some(v=>cache.has(v.key)),rejected:new Set(),incomplete:new Set(),tried:new Map(),checks:0,reason:'',extra:0};
}

function* variations(w,memo,manual){
  const seen=new Set();
  for(const saved of memo.cache.values()){
    if(!['timing','change','changed','cards'].includes(saved.method))continue;
    const plan={...saved.fixedPlan,repairMulti:true};
    const id=JSON.stringify([saved.request.mysticCode,plan]);
    if(!seen.has(id)){seen.add(id);yield [plan,saved.request.mysticCode,'reuse']}
  }
  for(const [how,plan] of repairForms(w.fixedPlan,null))yield [plan,w.mysticCode,how];
  if(!manual)return;
  const outfits=[w.mysticCode,...(w.refineCodes??[]).filter(x=>x.id!==w.mysticCode?.id)];
  const choices=[w.fixedPlan,...changedNpPlans(w.fixedPlan)];
  for(const plan of choices)for(const outfit of outfits){
    if(retainCardRules(plan,w.fixedPlan).error)continue;
    if(outfit===w.mysticCode&&plan!==w.fixedPlan){
      const fixedTurns=plan.fixedTurns.map((t,i)=>{
        if(!canReselect(t)||t.lockedColors.length===3-plan.waves[i].np.length)return t;
        const turn={...t};delete turn.lockedColors;return turn;
      });
      yield [{...plan,fixedTurns},outfit,'change'];
    }
    yield [{critFocus:w.options?.critFocus??25,critAll:w.options?.critAll??42,extended:true,maxSims:2400,runSims:600,
      maxRuns:128,maxInvest:3,proposalOnly:true,waves:plan.waves},outfit,'search'];
  }
}
async function verifyFront(ctx,w,memo,v,request,manual){
  const team=w.team.map((s,i)=>({...s,ce:v.ce[i]??undefined}));
  const params={quest:w.requestQuest??{id:ctx.q.id,phase:ctx.q.phase},team,options:w.options};
  let missing=false;
  async function check(plan,mysticCode,method){
    const constrained=retainCardRules(plan,w.fixedPlan);
    if(constrained.error)return {r:constrained.error};
    plan=constrained.plan;
    const req={...params,mode:method==='search'?'planSearch':'planCheck',plan,mysticCode};
    const key=JSON.stringify([v.key,req.mode,mysticCode,plan]);
    if(memo.tried.has(key)){
      const r=memo.tried.get(key);
      missing ||= r?.kind==='np';
      return {r};
    }
    if(method==='timing')memo.extra++;
    const reply=await request(req);
    memo.checks++;
    if(!reply?.ok)throw Error(reply?.error||'活动核验引擎没有返回有效结果');
    const r=respectsCards(reply.plan,w.fixedPlan);
    if(r?.budget)memo.incomplete.add(v.key);
    if(method==='search'&&isCandidate(r)){
      const fixed={...fixedPlan(r,slots,slots,w.options?.critAll??42),critFocus:w.options?.critFocus??25,repairMulti:true,maxSims:6000};
      const out=await check(fixed,mysticCode,'changed');
      if(!out.r?.budget)memo.tried.set(key,null);
      return out;
    }
    const cert=asCert(req,r,method,w.fixedPlan);
    if(cert)return {cert};
    if(!r?.budget)memo.tried.set(key,{kind:r?.kind,wave:r?.wave,failAt:r?.failAt,reason:r?.reason});
    missing ||= r?.kind==='np';
    memo.reason=r?.reason|| (r?.budget?'本次试算达到引擎上限':'当前打法尚未通过完整核验');
    return {r};
  }
  for(const [plan,mc,how] of variations(w,memo,manual)){
    const {cert,r}=await check(plan,mc,how);
    if(cert)return cert;
    if(how==='flex'&&missing){
      for(const [kind,p] of repairForms(w.fixedPlan,{kind:'np'}).filter(x=>x[0]==='cards')){
        const a=await check(p,mc,kind);if(a.cert)return a.cert;
      }
    }
    if(r?.kind!=='damage'||!['flex','sameCards'].includes(how))continue;
    const gap=Number(/第\s*(\d+)\s*面/.exec(r.reason)?.[1]||r.wave||r.failAt+1);
    if(!(gap>=1&&gap<plan.fixedTurns.length))continue;
    for(const p of optionsForGap(plan,gap)){
      if(memo.extra>=(manual?20:4))break;
      const a=await check(p,mc,'timing');if(a.cert)return a.cert;
    }
  }
  return null;
}

// 对当前榜行按实际区间换位，只核验新的前排。全部成功后才替换原行。
export async function verifyMoves(ctx,w,base,memo,changes,request){
  if(!base?.steps?.length)throw Error('缺少可换位的活动编成');
  const steps=[];let n=0;
  for(const step of base.steps){
    if(!run(step)){steps.push(step);continue}
    const p=step.o.placement,change=changes[n++];
    if(!p||!change||signature(p)!==change.key||step.n!==change.runs)throw Error('活动阶段已变化，请刷新后再换位');
    const order=change.order??identityOrder();
    assertOrder(p,order);
    const ce=moveEquipment(p,order).map(s=>s.ce),key=keyOf(ce);
    const v={order,ce,key};
    let cert=memo.cache.get(key);
    if(!cert){
      memo.extra=0;
      cert=await verifyFront(ctx,w,memo,v,request,true);
      if(!cert)throw Error('第 '+n+' 段未通过 · '+(memo.reason||'请调整礼装或打法'));
      memo.cache.set(key,cert);
    }
    steps.push({...step,o:{...reordered(step.o,v,cert,ctx),manualPlacement:true}});
  }
  if(n!==changes.length)throw Error('活动区间数量不符');
  return {steps,covered:ctx.N,runs:ctx.N,checks:memo.checks,bond:base.bond};
}
// 成功一次就覆盖一个或多个尚未核验的阶段。只计没有进展的不同前排，绝不按累计秒数截断。
export async function verifySchedule(ctx,w,plan,memo,request,options={}){
  const {manual=false,onProgress=()=>{},failures=4}=options;
  const rows=plan.steps.filter(run),lists=rows.map(s=>memo.list(s.o));
  const {keys,all,choose}=cover(lists,memo.score);
  const assigned=new Map(),blocked=new Set(memo.rejected);
  let open=all,covered=0,failed=0;
  function accept(x,cert){
    for(let i=0;i<rows.length;i++){
      const bit=1n<<BigInt(i);if(!(x.mask&open&bit))continue;
      assigned.set(rows[i],{v:lists[i].find(z=>z.key===x.key),cert});
      covered+=rows[i].n;open&=~bit;
    }
  }
  const snapshot=()=>{
    let prev;
    const steps=plan.steps.map(s=>{
      if(!run(s))return s;
      const list=memo.list(s.o);
      const saved=assigned.get(s);
      const v=list.find(x=>x.key===prev&&memo.cache.has(x.key))??saved?.v??list[0];
      const cert=memo.cache.get(v.key);prev=v.key;
      return {...s,o:reordered(s.o,v,cert,ctx)};
    });
    return {steps,covered,runs:ctx.N,checks:memo.checks,bond:plan.bond,reason:memo.reason};
  };
  for(const x of keys.values())if(memo.cache.has(x.key))accept(x,memo.cache.get(x.key));
  while(open&&failed<failures){
    const pick=choose(open,blocked);
    if(!pick)break;
    onProgress(snapshot());
    const cert=await verifyFront(ctx,w,memo,pick.entry,request,manual);
    if(cert){
      memo.incomplete.delete(pick.key);memo.cache.set(pick.key,cert);accept(pick,cert);failed=0;
      onProgress(snapshot());
    }else{
      blocked.add(pick.key);memo.rejected.add(pick.key);failed++;
    }
  }
  return snapshot();
}
