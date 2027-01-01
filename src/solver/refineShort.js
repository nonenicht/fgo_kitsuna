import {quickProof,rowCost} from './refineCodes.js';
import {discreteState,teamOf} from './practicalRefine.js';
import {hintPlanOf,verified} from './verifiedBond.js';
import {checkWithColors,refinedPlan,variableIncome} from './refineCards.js';
import {sOf} from './refineAtk.js';
import {accountRoutes} from './accountRoutes.js';
import {npCost,rosterModel} from './refineRoster.js';
import {preferred} from './refinePreference.js';

const slots=[0,1,2];
const unique=xs=>[...new Set(xs)];

function gapOf(proof) {
  const cd=/第\s*(\d+)\s*位\s*技能\s*(\d+)\s*不可用.*?CD\s*(\d+)/.exec(proof?.reason??'');
  if(cd)return {kind:'cd',actor:Number(cd[1])-1,skill:Number(cd[2])-1};
  if(proof?.kind==='np'||/放不了宝具/.test(proof?.reason))return {kind:'np',actor:proof.actor};
  if(/星数|暴击星不足/.test(proof?.reason))return {kind:'stars'};
  if(proof?.kind==='damage'||/清场|伤害/.test(proof?.reason))return {kind:'damage'};
  return {};
}
function useful(effect,kind) {
  if(kind==='cd')return /shortenSkill/i.test(effect.key);
  if(kind==='np')return /gainNp(?!Turn)|gainNpTurn/i.test(effect.key);
  if(kind==='stars')return /gainStar|starConcentr|upConcentr/i.test(effect.key);
  return kind==='damage' && ((effect.offense && !/^gainNp/.test(effect.key)) || /gainStar|upCritical/i.test(effect.key));
}

// 先试账号原练度，按实际缺口加练。没有可调的分工时直接进原来的逐件短试。
export async function shortCompare({entry,model,codes,ask,meta,curves,ceCurves,width=1,preference='atkFirst',signal,progress=()=>{}}) {
  const {fixedPlan:base,request}=entry.verification;
  const floor=model.map(m=>m.own?{lv:m.lvMin,fou:m.fouMin,ceLv:m.ceLvMin,app:[...m.appMin]}:null);
  const ceiling=discreteState(model,model.map(m=>m.own?{s:m.sMax,app:[...m.appMax]}:null));
  const rows=[],errors=[],outfits=codes.map(({id,name,level})=>({id,name,level,status:'待比较'}));
  let next=0,done=0,checks=0;
  const frame=(stage,found=false)=>progress({stage,found,checks,done,rows:[...rows],outfits:outfits.map(x=>({...x}))});
  const complete=new Set();
  const own=rosterModel(model);
  const lowerNp=!!meta?.length&&npCost(model)>0;
  // 需要降宝时，先用已经通过的原打法衡量缺口。后面每件仍独立核验。
  if(lowerNp)codes=[...codes].sort((a,b)=>Number(b.id===request.mysticCode?.id)-Number(a.id===request.mysticCode?.id));
  const atFloor=()=>rows.some(r=>!r.attack&&!r.extra&&!r.npExtra);
  await accountRoutes({entry,model,meta,codes,curves,ceCurves,width,signal,ask:req=>{
    checks++;return ask(req);
  },onRow:row=>{
    const info=outfits.find(x=>x.id===row.mysticCode.id);
    const cost=rowCost(row.model,row.starts.atkFirst,row.actual);
    rows.push({...row,...cost,npExtra:npCost(row.model)});
    info.atkFirst=info.appendFirst={attack:cost.attack,extra:cost.extra};
    info.status='已验证 · 账号 ATK、宝具和追加';
    complete.add(info.id);done++;
    frame(info.name,true);
  }});
  async function examine(code,info) {
    const mysticCode={id:code.id,name:code.name,level:code.level};
    let furthest=-1;
    const tried=new Map();
    async function fixed(team,plan) {
      signal?.throwIfAborted();
      const key=JSON.stringify([team,plan]);
      if(tried.has(key))return tried.get(key);
      checks++;
      const q=await ask({...request,mode:'planCheck',mysticCode,team,plan});
      if(!q.ok)throw Error(q.error??q.reason??'战斗引擎失败');
      if(!q.plan?.budget)tried.set(key,q.plan);
      return q.plan;
    }
    const replay=(team,plan)=>checkWithColors(plan,p=>fixed(team,p),base);
    function note(q) {
      if(q?.reason && q.failAt>=furthest){furthest=q.failAt;info.reason=q.reason;}
      return q;
    }
    const seed=await quickProof(base,code,code.id===request.mysticCode?.id,
      async p=>replay(entry.battleTeam.slice(0,3),p));
    // 上限失败也要试账号原练度，避免多打伤害反而影响后续回收。
    const income=variableIncome(entry);
    const plan=seed?{...refinedPlan(seed,base),flexTarget:true}
      :{...base,flexTarget:true,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
    const low=teamOf({entry,model},floor);
    function save(proof,actual,used=model,baseline=false) {
      const state=actual.map((x,i)=>x&&({s:sOf(used[i],x),app:x.app}));
      const cost=rowCost(used,state,actual);
      rows.push({model:used,actual,...cost,npExtra:npCost(used),mode:'atkFirst',starts:{atkFirst:state,appendFirst:state},mysticCode,
        plan:refinedPlan(proof,base),hint:hintPlanOf(proof,slots,slots)});
      info.atkFirst=info.appendFirst={attack:cost.attack,extra:cost.extra,npExtra:npCost(used)};
      info.status=baseline?'基准可过 · 未细降':cost.attack===0?'已验证 · 账号 ATK':'已验证 · 需提高 ATK';
      frame(code.name,true);
    }
    // 还有机会并列的礼装照试。已有零增量的结果时，其他礼装的额外培养
    // 不能改善推荐；保留其经过重放的上限，深入比较仍可单独降低。
    if(lowerNp){
      const actual=await replay(teamOf({entry,model:own},floor),plan);
      if(verified(actual)&&!actual.budget){save(actual,floor,own);return;}
    }
    const fail=note(await replay(low,plan));
    async function repair(p,q) {
      if(verified(q)){save(q,floor);return true;}
      const gap=gapOf(q),i=gap.actor,m=model[i];
      if(!m?.own || !['cd','np'].includes(gap.kind))return false;
      const j=gap.kind==='cd'?4:1;
      const levels=gap.kind==='cd'?[1,6,10]:base.gaugeSlots?.includes(i)?
        unique([m.appMax[j],...Array.from({length:m.appMax[j]},(_,n)=>n+1)]):unique([1,m.appMax[j]]);
      for(const level of levels.filter(n=>n>m.appMin[j]&&n<=m.appMax[j])){
        const actual=structuredClone(floor);actual[i].app[j]=level;
        const proof=note(await replay(teamOf({entry,model},actual),p));
        if(verified(proof)){save(proof,actual);return true;}
      }
      return false;
    }
    if(verified(fail)){save(fail,floor);return;}
    const pending=[[plan,fail]];
    // 满配提前击杀导致少回 NP 时，低档仍须能够使用原来的御主技能。
    const keepOriginal=!seed&&income&&code.id===request.mysticCode?.id;
    if(keepOriginal){
      const original=note(await replay(low,base));
      if(verified(original)){save(original,floor);return;}
      pending.push([base,original]);
    }
    const w=fail?.failAt,gap=gapOf(fail),turn=plan.fixedTurns[w];
    if(turn){
      const used=new Set(plan.fixedTurns.flatMap(t=>t.skills.map(a=>a.mc)));
      const effects=unique(code.effects.filter(e=>!used.has(e.slot)&&useful(e,gap.kind)).map(e=>e.slot));
      const targets=gap.kind==='cd'?[gap.actor]:unique([...plan.waves[w].np,...slots]);
      for(const target of targets){
        if(!effects.length)break;
        const p=structuredClone(plan),acts=p.fixedTurns[w].skills;
        const at=gap.kind==='cd'?acts.findIndex(s=>s.svt===target&&s.skill===gap.skill):-1;
        acts.splice(at<0?acts.length:at,0,...effects.map(mc=>({mc,target})));
        const q=note(await replay(low,p));
        if(verified(q)){save(q,floor);return;}
        pending.push([p,q]);
      }
    }
    if(meta?.length&&seed&&atFloor()&&!income&&preference==='atkFirst'){
      const top=teamOf({entry,model},ceiling);
      const proof=await replay(top,plan);
      if(verified(proof)&&!proof.budget){save(proof,ceiling,model,true);return;}
    }
    if(preference==='appendFirst'){
      const actual=ceiling.map((x,k)=>x&&({...x,app:floor[k].app}));
      for(const [candidate,q] of pending){
        if(gapOf(q).kind==='cd')continue;
        const proof=note(await replay(teamOf({entry,model},actual),candidate));
        if(verified(proof)){save(proof,actual);return;}
      }
    }
    for(const [candidate,q] of pending)if(await repair(candidate,q))return;
    if(preference==='atkFirst'){
      // 首轮的可达 ATK 网格。先只提高缺口面的输出者，再考虑三人一起提高。
      // 每个可显示的点都要用实际等级、芙芙和礼装重放。
      const raised=floor.map((x,i)=>x&&({...x,app:[...model[i].appMax]}));
      const lowRaised=teamOf({entry,model},raised);
      const floorSeed=await quickProof(base,code,code.id===request.mysticCode?.id,p=>replay(lowRaised,p));
      if(floorSeed){save(floorSeed,raised);return;}
      const candidates=[...pending].sort((a,b)=>(b[1]?.failAt??0)-(a[1]?.failAt??0));
      let best=null;
      const seen=new Set();
      const shortlist=candidates.filter(([p])=>p!==base).slice(0,3);
      if(keepOriginal)shortlist.push(pending[1]);
      for(const [p,q] of shortlist){
        const attackers=p.waves[q?.failAt]?.np??[];
        for(const portion of income?[0,0.25,0.5,0.75,1]:[0,0.25,0.5,1]){
          for(const group of portion===0||!attackers.length?[slots]:[attackers,slots]){
            const state=model.map((m,i)=>m.own?{s:m.sMin+Math.ceil((m.sMax-m.sMin)*(group.includes(i)?portion:0)),app:[...m.appMax]}:null);
            const actual=discreteState(model,state);
            const key=JSON.stringify([p,actual]);
            if(seen.has(key))continue;
            seen.add(key);
            const cost=rowCost(model,state,actual).attack;
            if(best&&best.cost<=cost)continue;
            const proof=note(await replay(teamOf({entry,model},actual),p));
            if(verified(proof)){
              best={cost,proof,actual};
              if(cost===0){save(proof,actual);return;}
            }
          }
        }
      }
      if(best){save(best.proof,best.actual);return;}
    }
    if(seed){
      const highProof=await replay(teamOf({entry,model},ceiling),plan);
      if(verified(highProof)){save(highProof,ceiling);return;}
    }
    info.status='短试未找到';
  }
  async function worker(){
    while(next<codes.length){
      signal?.throwIfAborted();
      const code=codes[next++],info=outfits.find(x=>x.id===code.id);
      if(complete.has(code.id))continue;
      info.status='短试中';frame(code.name);
      try{await examine(code,info);}
      catch(error){if(signal?.aborted)throw error;info.status='检查遇到错误';info.reason=error.message;errors.push({id:code.id,name:code.name,reason:error.message});}
      done++;frame(code.name);
    }
  }
  await Promise.all(Array.from({length:Math.min(codes.length,Math.max(1,width))},worker));
  // 改动过技能、追加或 ATK 后，之前的低宝失败已不能说明问题。只为当前
  // 推荐补一次低宝重放，失败时不改已验证过的结果，也不遍历每档宝具。
  const best=lowerNp&&preferred(rows,preference);
  if(best?.npExtra>0&&(best.attack||best.extra)){
    const mc=best.mysticCode;
    try{
      const team=teamOf({entry,model:own},best.actual);
      const proof=await checkWithColors(best.plan,async plan=>{
        signal?.throwIfAborted();
        checks++;
        const q=await ask({...request,mode:'planCheck',mysticCode:mc,team,plan});
        if(!q.ok)throw Error(q.error??q.reason??'战斗引擎失败');
        return q.plan;
      },base);
      if(verified(proof)&&!proof.budget){
        Object.assign(best,{model:own,npExtra:0,plan:refinedPlan(proof,base),hint:hintPlanOf(proof,slots,slots)});
        const info=outfits.find(c=>c.id===mc.id);
        info.atkFirst=info.appendFirst={...info.atkFirst,npExtra:0};
        frame(mc.name,true);
      }
    }catch(e){if(signal?.aborted)throw e;errors.push({id:mc.id,name:mc.name,reason:e.message});}
  }
  return {rows,outfits,errors,done,checks,short:true};
}
