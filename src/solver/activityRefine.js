// 全程降配只在点击后运行。每次尝试一份全程通用的练度，逐份套用阶段礼装。
// 每套前排只读自己的核验结果。某段额外的 ATK 或更好的回收不能挪给另一段。
import {makeCheck,teamOf,discreteState,needS} from './practicalRefine.js';
import {verified,hintPlanOf} from './proofPlan.js';
import {refinedPlan} from './refineCards.js';
import {rowCost,compareCodes} from './refineCodes.js';
import {shortCompare} from './refineShort.js';
import {sOf} from './refineAtk.js';
import {preferred} from './refinePreference.js';

const slots=[0,1,2];
const asKey=x=>JSON.stringify(x);
const asHint=p=>hintPlanOf(p,slots,slots);
export const activityHints=p=>p.stageProofs.map(asHint);
const label=stage=>'第 '+stage.ranges.map(([a,b])=>a===b?a:a+'–'+b).join('、')+' 局';
function sameMember(m,n){
  return m && n && ['svtId','support','battleForm','limitCount','tdLv','lv','atkFou','appendLvs','skillLvs',
    'hpFou','commandCodes','cardStrengthens'].every(k=>asKey(m[k])===asKey(n[k]));
}
export function validateStages(entry){
  const rows=entry.activityStages, root=entry.verification.request.quest;
  if(!Array.isArray(rows)||!rows.length||!Number.isSafeInteger(entry.activityRuns)||entry.activityRuns<=0||
    !slots.every(i=>entry.ceLocked?.[i]===true))throw Error('缺少完整的周回阶段或礼装锁定');
  let covered=0;
  for(const r of rows){
    const v=r.verification,q=v.request.quest;
    if(!r.ranges?.length||!v.fixedPlan?.fixedTurns?.length||!q||q.id!==root.id||q.phase!==root.phase||
      (q.enemyHash??null)!==(root.enemyHash??null)||
      !slots.every(i=>sameMember(v.request.team[i],entry.battleTeam[i])&&
        entry.currentTeam[i]?.svtId===entry.battleTeam[i]?.svtId))
      throw Error('周回阶段的关卡、从者或形态不一致，请刷新活动榜');
  }
  for(const [a,b] of rows.flatMap(r=>r.ranges).sort((x,y)=>x[0]-y[0])){
    if(a!==covered+1||!Number.isSafeInteger(b)||b<a)throw Error('周回局数有遗漏或重叠');
    covered=b;
  }
  if(covered!==entry.activityRuns)throw Error('周回局数不完整');
  return rows;
}
export function stageTeam(stage,team){
  return stage.verification.request.team.slice(0,3).map((m,i)=>({...m,
    lv:team[i].lv,atkFou:team[i].atkFou,appendLvs:team[i].appendLvs}));
}
// 只在一次操作期间复用同一完整请求，含关卡版本、形态、礼装、技能、卡序和练度。
function cachedRequests(ask,signal,onCheck){
  const memo=new Map();let count=0;
  return async req=>{
    signal?.throwIfAborted();
    const key=asKey(req);
    if(memo.has(key))return memo.get(key);
    const pending=Promise.resolve().then(()=>ask(req));
    if(memo.size>=512)memo.delete(memo.keys().next().value);
    memo.set(key,pending);
    try{
      const q=await pending;
      if(!q?.ok||q.plan?.budget)memo.delete(key);
      onCheck?.(++count);
      return q;
    }catch(e){memo.delete(key);throw e}
  };
}
export function activityCheck({entry,ask,signal,onCheck}){
  const stages=validateStages(entry);
  const request=cachedRequests(ask,signal,onCheck);
  const tests=stages.map(s=>makeCheck({entry:s,ask:request}));
  let hardest=0;
  const detail=async team=>{
    const order=Array.from(tests.keys()), proofs=[];
    order.unshift(...order.splice(hardest,1));
    for(const i of order){
      signal?.throwIfAborted();
      const result=await tests[i].detail(stageTeam(stages[i],team));
      if(!verified(result)||result.budget){
        hardest=i;
        return {...result,ok:false,reason:label(stages[i])+' · '+(result.reason||'本阶段未完成核验')};
      }
      proofs[i]=result;
    }
    return {...proofs[0],stageProofs:proofs};
  };
  const check=async team=>verified(await detail(team));
  check.detail=detail;
  for(const k of ['ms','sims'])Object.defineProperty(check,k,{get:()=>tests.reduce((n,t)=>n+(t[k]||0),0)});
  return check;
}

function sharedStates(model,seeds,preference){
  const choices=new Map();
  function insert(actual){
    if(!actual)return;
    const state=actual.map((x,i)=>x&&({s:sOf(model[i],x),app:x.app}));
    const value={actual,...rowCost(model,state,actual)};
    choices.set(asKey(value.cost),value);
  }
  for(const seed of seeds)insert(seed.actual);
  // 各段需求取高只作提名。高档也可能打掉回收机会，必须用同一配置再逐段验。
  const high=model.map((m,i)=>m.own?{
    s:Math.max(...seeds.map(r=>sOf(m,r.actual[i]))),
    app:m.appMin.map((_,k)=>Math.max(...seeds.map(r=>r.actual[i].app[k]))) }:null);
  insert(discreteState(model,high));
  for(const portion of [0,.25,.5,.75,1]){
    insert(discreteState(model,model.map((m,i)=>m.own?{s:Math.round(m.sMin+(m.sMax-m.sMin)*portion),app:high[i].app}:null)));
  }
  return [...choices.values()].sort((a,b)=>preference==='appendFirst'?
    a.extra-b.extra||a.attack-b.attack:a.attack-b.attack||a.extra-b.extra);
}

// 每件御主礼装独立比较；另外试各段各用最省的组合。只有同一套实际练度全程通过才输出。
export async function compareActivity({entry,model,ask,codes,signal,progress=()=>{},width=1,preference='atkFirst',deep=false,
  compare=deep?compareCodes:shortCompare}){
  const stages=validateStages(entry),rows=[],errors=[];
  let checks=0,done=0;
  const request=cachedRequests(ask,signal,n=>{checks=n});
  const outfits=codes.map(({id,name,level})=>({id,name,level,status:'待比较'}));
  function frame(stage,found=false){
    progress({rows:[...rows],errors:[...errors],outfits:outfits.map(x=>({...x})),checks,stage,found,done});
  }
  const byStage=stages.map(()=>[]);
  async function together(seeds,info){
    if(seeds.some(r=>!r))return false;
    const mixed=new Set(seeds.map(x=>x.mysticCode.id)).size>1;
    const updated=stages.map((stage,i)=>({...stage,verification:{fixedPlan:seeds[i].plan,
      request:{...stage.verification.request,mysticCode:seeds[i].mysticCode}}}));
    const next={...entry,activityStages:updated,verification:updated[0].verification};
    const check=activityCheck({entry:next,ask:request,signal});
    for(let point of sharedStates(model,seeds,preference)){
      let p=await check.detail(teamOf({entry,model},point.actual));
      if(!verified(p)){info.reason=p.reason;continue}
      // 短试的四分档只是起点。按同一套记录继续降低全程要求，不重搜关卡。
      const best=preferred(rows,preference);
      if(point.attack>0&&(!best||best.attack>0||preference==='appendFirst'&&point.extra<best.extra)){
        const ctx={entry:next,model,check,width};
        const state=point.actual.map((x,i)=>x&&({s:sOf(model[i],x),app:x.app}));
        try{
          frame(info.name+' · 细化全程所需 ATK');
          for(const [i,m] of model.entries())if(m.own&&state[i].s>m.sMin){
            const s=await needS(ctx,state,i);
            if(s==null||s>=state[i].s)continue;
            const trial=state.map((x,j)=>i===j?{...x,s}:x);
            const actual=discreteState(model,trial),cost=rowCost(model,trial,actual);
            if(cost.attack>=point.attack)continue;
            const q=await check.detail(teamOf(ctx,actual));
            if(verified(q)){
              state[i].s=sOf(m,actual[i]);point={actual,...cost};p=q;
            }
          }
        }catch(e){
          if(signal?.aborted)throw e;
          errors.push({name:info.name,reason:'保留已通过的配置，细化时遇到错误。'+e.message});
        }
      }
      const plans=p.stageProofs.map((proof,i)=>refinedPlan(proof,updated[i].verification.fixedPlan));
      const row={...point,model,mode:preference,hint:activityHints(p),plan:plans[0],
        stagePlans:plans.map((plan,i)=>({plan,mysticCode:seeds[i].mysticCode})),
        mysticCode:mixed?{id:0,name:'分段更换御主礼装'}:seeds[0].mysticCode,mixed};
      rows.push(row);
      info.atkFirst=info.appendFirst={attack:point.attack,extra:point.extra};
      delete info.reason;info.status='全程已验证';frame(info.name,true);return true;
    }
    return false;
  }
  for(const [i,code] of codes.entries()){
    const info=outfits[i],seeds=[];
    try{
      for(const [k,s] of stages.entries()){
        signal?.throwIfAborted();
        const v=s.verification;
        const item={...entry,activityStages:undefined,verification:v,battleTeam:v.request.team};
        const perStage=model.map((m,j)=>m.own?{...m,ce:item.battleTeam[j].ce??null}:m);
        const tag=code.name+' · '+label(s);
        info.status='分段试算中';frame(tag);
        const result=await compare({entry:item,model:perStage,ask:request,signal,width,preference,codes:[code],
          progress:x=>frame(tag+' · '+x.stage)});
        const seed=preferred(result.rows,preference);
        if(!seed){
          const why=label(s)+' · '+(result.errors?.[0]?.reason||result.outfits?.[0]?.reason||'本次未找到');
          info.reason??=why;
          if(result.errors?.length)errors.push({name:code.name,reason:why});
        }else byStage[k].push(seed);
        seeds.push(seed);
      }
      if(!await together(seeds,info))info.status='未确认全程';
    }catch(e){
      if(signal?.aborted)throw e;
      info.status='检查遇到错误';info.reason=e.message;errors.push({name:info.name,reason:e.message});
    }
    done++;frame(info.name);
  }
  const mix=byStage.map(list=>preferred(list,preference));
  if(mix.every(Boolean)&&new Set(mix.map(x=>x.mysticCode.id)).size>1){
    const info={id:0,name:'分段更换御主礼装',status:'检查中'};
    outfits.push(info);
    try{if(!await together(mix,info))info.status='未确认全程';}
    catch(e){
      if(signal?.aborted)throw e;
      info.status='检查遇到错误';info.reason=e.message;errors.push({name:info.name,reason:e.message});
    }
  }
  return {rows,errors,outfits,checks,done,short:!deep};
}
