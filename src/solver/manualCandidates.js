import {changedNpPlans} from './npChanges.js';
import {reordered} from './refineCodes.js';
import {proposals} from './repairs.mjs';
import {breaksRecast} from './manualPriority.js';

// 这里只提名修补方案。任何推断（包括颜色、蓄力量和技能先后）均不作剪枝或通过依据。
const charge=e=>e.key.startsWith('gainNp|');
const signature=(mc,p)=>JSON.stringify([mc?.id,mc?.level,p.waves,p.fixedTurns.map(t=>[t.skills,t.pattern])]);
const sameAction=(a,b)=>a.svt===b.svt&&a.skill===b.skill;
const actor=i=>Number.isInteger(i)&&i>=0&&i<3;

// 估算本次出手能用的加成。多色技能只记匹配的那一项；颜色不明时只按较低权重排。
function benefit(e,color,face,crit,needStars){
  const value=e.value??0;
  if(/gainStar\|/.test(e.key))return face&&needStars?value*12:0;
  if(/upCriticaldamage/.test(e.key))return face&&crit?value:0;
  if(/upNpdamage/.test(e.key))return value;
  if(/upCommand/.test(e.key)){
    const types=e.key.match(/"id":400[123]/g);
    if(types&&(!color||!types.includes('"id":400'+color)))return color?0:value/3;
    return value;
  }
  return !charge(e)&&(e.offense||/upAtk|upDamage/.test(e.key))?value:0;
}

// 只把尚未使用且在后面有安排的技能提前。避免把同一技能的第二次使用挪到第一次之前。
function* earlier(p,w,who){
  for(let i=w+1;i<p.fixedTurns.length;i++)for(const a of p.fixedTurns[i].skills){
    if(a.mc!=null||a.target!==who&&a.svt!==who)continue;
    if(p.fixedTurns.slice(0,i).some(t=>t.skills.some(b=>sameAction(a,b))))continue;
    const turns=p.fixedTurns.map(t=>({...t,skills:t.skills.slice()}));
    turns[i].skills.splice(turns[i].skills.indexOf(a),1);
    turns[w].skills.push(a);
    yield {...p,fixedTurns:turns};
  }
}

export function manualCandidates({job,route,failure:f,outfits=[],codeProfiles=[],data,limit=8}){
  const base=job?.req?.plan, original=job?.req?.mysticCode;
  if(!base?.fixedTurns?.length||base.fixedTurns.length!==base.waves?.length||limit<=0||
     !outfits.length||f?.ok||f?.forced||f?.cancelled||f?.timeout||f?.budget||f?.prefixOnly)return [];
  if(f&&(!Number.isInteger(f.failAt)||f.failAt<0))return [];
  const w=f?.failAt??route?.waves?.findIndex(row=>row.level!=='np');
  const at=w>=0?w:base.waves.length-1;
  if(!base.waves[at])return [];
  const np=base.waves[at].np;
  const who=actor(f?.actor)?f.actor:(np[0]??0);
  const cd=f?.kind==='state'&&/剩余 CD [1-9]/.test(f.reason??'');
  const missing=f?.kind==='np'?Math.round(Number(f.reason?.match(/距满槽还差\s*([\d.]+) 个百分点/)?.[1]??0)*100):0;
  if(f&&f.kind!=='damage'&&!cd&&f.kind!=='np')return [];
  const originalProfile=codeProfiles.find(c=>c.id===original?.id);
  const risk=breaksRecast(base,originalProfile);
  const clean={...base,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
  const ranked=new Map();
  const initial=signature(original,base);
  function add(mc,p,kind,score){
    const key=signature(mc,p);
    if(key===initial||score<=(ranked.get(key)?.score??-Infinity))return;
    const req={...job.req,mysticCode:mc,plan:p};
    const actual={...job,req,result:{...job.result,mysticCode:mc,fixedPlan:p},same:false,sig:JSON.stringify(req)};
    ranked.set(key,{job:actual,req,kind,score});
  }
  for(const mc of outfits){
    const same=mc?.id===original?.id;
    const profile=codeProfiles.find(c=>c.id===mc?.id);
    if(!same&&!profile)continue;
    // 当前御主技能已经交过时，也提名把该技能挪到缺口面。其他技能仍沿用，不重复交同一技能。
    const shift=new Set((profile?.effects??[]).filter(e=>cd?e.key.startsWith('shortenSkill|'):
      missing?charge(e):benefit(e,null,true,true,true)>0).map(e=>e.slot));
    const plan=same?{...base,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>
      !shift.has(a.mc)||a.mc==null)}))}:clean;
    const turns=reordered(plan.fixedTurns);
    const order={...plan,fixedTurns:turns};
    const recast=risk&&!same;
    if(cd){
      // 缺冷却的技能不一定非要重开。保留给另一人减 CD 的御主技能，先尝试省下这次重开。
      if(same){
        const skip=proposals({plan:base,failure:f,code:profile,route}).find(p=>p.kind==='cd-skip');
        if(skip)add(mc,skip.plan,skip.kind,515);
      }
      // 保留原礼装的调序，并处理撤掉原礼装后需要队友改顺序的情况。
      const list=proposals({plan,failure:f,code:profile,route:same&&signature(original,plan)===initial?route:null});
      for(const p of list)if(p.kind.startsWith('cd-'))add(mc,p.plan,p.kind,
        (same?200:0)+(p.kind.includes('skip')?100:300));
      if(same)add(mc,{...base,fixedTurns:reordered(base.fixedTurns)},'cd-reorder',480);
      continue;
    }
    if(same){
      for(const p of earlier(base,at,who))add(mc,p,'advance-skill',missing>0?370:230);
      if(np.length===1||f?.kind==='np')for(const p of changedNpPlans(base)){
        if(p.waves[at]===base.waves[at])continue;
        const a=p.waves[at].np;
        if(f?.kind==='np'?a.includes(who):!a.includes(who)||a.length!==2)continue;
        add(mc,p,'change-output',110);
      }
    }
    const used=new Set(plan.fixedTurns.flatMap(t=>t.skills.map(a=>a.mc)));
    const avail=(profile?.effects??[]).filter(e=>actor(e.slot)&&!used.has(e.slot));
    const supply=avail.filter(charge).reduce((n,e)=>n+e.value,0);
    // 充能不够时仍保留原始搜索与技能挪动。优先选一件能补足缺口的礼装。
    if(f?.kind==='np'&&!(missing>0&&supply>=missing))continue;
    const row=route?.waves?.[at]??{};
    const face=row.level!=='np', crit=!!row.crit;
    const targets=[...new Set([who,...np])];
    for(const t of targets){
      const color=data?.servants?.find?.(s=>s.id===job.req.team?.[t]?.svtId)?.np;
      const effects=avail.map(e=>[e,benefit(e,color,face,crit,!crit)]);
      const slots=[...new Set(effects.filter(([,v])=>v>0).map(([e])=>e.slot))];
      const strength=effects.reduce((v,[,d])=>v+d,0);
      if(!slots.length&&!missing)continue;
      const q=structuredClone(recast?order:plan);
      const acts=q.fixedTurns[at].skills;
      const paid=new Set();
      let need=missing;
      for(const e of avail.filter(charge)){
        if(!need||paid.has(e.slot))continue;
        acts.push({mc:e.slot,target:who});
        paid.add(e.slot);
        need=Math.max(0,need-e.value);
      }
      // 充能有缺口时先只补充能，独立的增伤技能可留给后面的实际伤害缺口。
      if(missing)add(mc,structuredClone(q),'charge-only',580+Math.min(300,strength/2)-(recast?80:0));
      for(const slot of slots)if(!paid.has(slot))acts.push({mc:slot,target:t});
      const score=(missing?520:190)+Math.min(330,strength/2)+(same?50:0)-(recast?80:0);
      add(mc,q,missing?'charge-damage':'boost',score+(missing?70:0));
      if(!missing&&np.length===1){
        for(const p of changedNpPlans(q)){
          if(p.waves[at]!==q.waves[at]&&p.waves[at].np.length===2&&p.waves[at].np.includes(who))
            add(mc,p,'boost-double',score-280);
        }
      }
    }
  }
  return [...ranked.values()].sort((a,b)=>b.score-a.score).slice(0,limit);
}
