import {assignFront,moveEntry,placeStages,identityOrder} from './cePlacement.js';
import {refineModel,makeCheck,teamOf} from './practicalRefine.js';
import {activityCheck,activityHints} from './activityRefine.js';
import {allocate,sOf} from './refineAtk.js';
import {rowCost} from './refineCodes.js';
import {verified,hintPlanOf} from './proofPlan.js';
import {refinedPlan} from './refineCards.js';
import {applyTraining} from './refineRoster.js';

const sum=a=>a.reduce((s,n)=>s+n,0);
const changed=a=>a.some((v,i)=>i!==v);
const max=(a,b)=>a.map((v,i)=>Math.max(v,b[i]));
// 在已验证的练度上预测换装能省的攻击力。账号下限处可能有余量，但必须实际重放。
// 特效和活动礼装交给独立的实装核验。这里不把效果当成白值。
function variants(p,need,weights){
  const fixed={order:identityOrder(),need};
  if(!p?.length||p.some(s=>s.free&&!Number.isFinite(s.atk)))return [fixed];
  const available=p.map(s=>({...s,free:s.free&&!s.effect&&!s.eventCe}));
  const cost=(i,j)=>need[i]===0?0:Math.max(0,need[i]+p[i].atk-p[j].atk);
  const choices=[fixed],used=new Set(['012']);
  for(const w of weights){
    const a=assignFront(available,(i,j)=>cost(i,j)*w[i],true);
    const k=a?.order.slice(0,3).join('');
    if(!a||used.has(k))continue;
    used.add(k);
    choices.push({order:a.order,need:need.map((n,i)=>cost(i,a.order[i]))});
  }
  return choices;
}
function dominates(a,b){return a.need.every((v,i)=>v<=b.need[i])&&a.moves<=b.moves}
export function bestSchedule(placements,need){
  let front=[{orders:[],need:[0,0,0],moves:0}];
  const weights=[[1,1,1],[4,1,1],[1,4,1],[1,1,4]];
  for(const slots of placements){
    const next=[];
    for(const v of variants(slots,need,weights))for(const f of front){
      const row={orders:[...f.orders,v.order],need:max(f.need,v.need),moves:f.moves+Number(changed(v.order))};
      if(next.some(x=>dominates(x,row)))continue;
      for(let j=next.length-1;j>=0;j--)if(dominates(row,next[j]))next.splice(j,1);
      next.push(row);
    }
    front=next.sort((a,b)=>sum(a.need)-sum(b.need)||a.moves-b.moves).slice(0,48);
  }
  return front[0];
}

// 每次降配最多额外重放一份整队候选。不把换位乘进搜索分支、滑杆表或礼装比较。
export async function improvePlacement({entry,model,rows,curves,ceCurves,ask,signal,onCheck}){
  if(entry.manualPlacement)return null;
  const stages=entry.activityStages;
  const placements=stages?stages.map(s=>s.placement):[entry.placement];
  if(!placements.every(p=>p?.length===6))return null;
  let best;
  for(const row of rows){
    if(!row?.actual||row.ok===false)continue;
    const need=model.map((m,i)=>m.own?sOf(m,row.actual[i])-m.sMin:0);
    if(sum(need)<=0)continue;
    const schedule=bestSchedule(placements,need);
    if(!schedule.moves||sum(schedule.need)>=sum(need))continue;
    const {orders}=schedule;
    let next=stages?placeStages(entry,orders):applyTraining(moveEntry(entry,orders[0]),row);
    if(row.stagePlans){
      const list=next.activityStages.map((s,i)=>({...s,verification:{fixedPlan:row.stagePlans[i].plan,
        request:{...s.verification.request,mysticCode:row.stagePlans[i].mysticCode}}}));
      next={...next,activityStages:list,verification:list[0].verification};
    }else if(row.plan)next={...next,verification:{fixedPlan:row.plan,request:{...next.verification.request,mysticCode:row.mysticCode}}};
    const nm=stages?model:refineModel({entry:next,curves,ceCurves});
    const actual=nm.map((m,i)=>{
      if(!m.own)return null;
      const x=row.actual[i];
      // 原来的可升级礼装按实际验证等级计入。新礼装按可达的账号档位换算。
      let target=m.sMin+schedule.need[i];
      if(!stages&&need[i]>0){
        const old=sOf(model[i],x)+(model[i].ceFixed?entry.placement[i].atk??0:0);
        target=old-(m.ceFixed?next.placement[i].atk??0:0);
      }
      return {...allocate(m,target),app:x.app};
    });
    const costs=rowCost(nm,actual,actual);
    if(costs.attack>=sum(need)||best&&best.costs.attack<=costs.attack)continue;
    best={row,next,model:nm,actual,costs,orders};
  }
  if(!best)return null;
  const {next,actual,model:assigned,costs,row,orders}=best;
  signal?.throwIfAborted();
  const check=(stages?activityCheck:makeCheck)({entry:next,ask,signal,onCheck});
  const proof=await check.detail(teamOf({entry:next,model:assigned},actual));
  if(!verified(proof)||proof.budget)return null;
  const hint=stages?activityHints(proof):hintPlanOf(proof,[0,1,2],[0,1,2]);
  const plan=refinedPlan(proof,next.verification.fixedPlan);
  const stagePlans=stages?.map((s,i)=>({plan:refinedPlan(proof.stageProofs[i],next.activityStages[i].verification.fixedPlan),
    mysticCode:next.activityStages[i].verification.request.mysticCode}));
  return {row,value:{...row,...costs,model:assigned,actual,hint,orders,plan,stagePlans,linked:undefined,ok:true}};
}
