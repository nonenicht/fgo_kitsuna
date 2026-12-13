import {proposals} from './repairs.mjs';
import {fixedPrefix} from './fixed-prefix.mjs';
import {prefixCache} from './prefix.mjs';

// 只对固定技能的换宝具循环复用失败前缀。换装、重排、最终证明仍交给引擎。
export function alternateAsk(ask) {
  const exact=fixedPrefix(), blocked=prefixCache();
  return q=>exact.ask(q,r=>blocked.ask(r,ask));
}

// 仅推迟建议。原礼装在同一技能的两次使用之间给该角色减过 CD，
// 直接换走这件礼装会冒第二次开不出的风险。此处不据此判断必败。
export function breaksRecast(plan,profile) {
  const slots=new Set((profile?.effects??[]).filter(e=>/^shortenSkill\|/i.test(e.key)&&e.value>0).map(e=>e.slot));
  if(!slots.size)return false;
  const used=new Set(),shortened=new Set();
  for(const turn of plan.fixedTurns)for(const action of turn.skills){
    if(action.mc!=null){
      if(slots.has(action.mc))for(const k of used)if(k.startsWith(action.target+'/'))shortened.add(k);
    }else if(action.svt!=null&&action.skill!=null){
      const k=action.svt+'/'+action.skill;
      if(shortened.has(k))return true;
      used.add(k);
    }
  }
  return false;
}

// 只在明确的出手缺口上插一个建议，未命中仍走原有分工和深搜。
export function nextRepair({job,route,failure:f,outfits,codeProfiles,late=false}){
  if(!job||!f||f.ok!==false||!f.fixedWeakHand||f.budget||f.forced||f.prefixOnly||f.cancelled)return;
  const base=job.req.plan,mc=job.req.mysticCode;
  if(!base.waves[f.failAt])return;
  const cd=f.kind==='state'&&/剩余 CD [1-9]/.test(f.reason??'');
  const missing=Number(f.reason?.match(/距满槽还差\s*([\d.]+) 个百分点/)?.[1])*100;
  const charge=f.kind==='np'&&missing>0&&base.waves[f.failAt].np.includes(f.actor);
  if(!late&&!cd&&!(charge&&f.failAt===0&&f.sims===0&&base.waves.length>=3))return;
  if(late&&f.kind!=='damage'&&!(charge&&f.failAt>0))return;
  const candidates=[];
  const risk=charge&&!late&&breaksRecast(base,codeProfiles.find(x=>x.id===mc?.id));
  for(const outfit of outfits){
    const same=outfit?.id===mc?.id;
    const code=codeProfiles.find(x=>x.id===outfit?.id);
    if(!same&&!code)continue;
    const plan=same?base:{...base,fixedTurns:base.fixedTurns.map(t=>({...t,skills:t.skills.filter(a=>a.mc==null)}))};
    const active=same?route:{...route,turns:route.turns.map(t=>({...t,cuts:[]}))};
    const used=new Set(plan.fixedTurns.flatMap(t=>t.skills.filter(a=>a.mc!=null).map(a=>a.mc)));
    const supply=(code?.effects??[]).filter(e=>/^gainNp\|/.test(e.key)&&!used.has(e.slot)).reduce((n,e)=>n+e.value,0);
    if(charge&&supply<missing)continue;
    const list=proposals({plan,failure:f,code,route:active});
    const wanted=cd?(same?['cd-order-np','cd-order','cd-code']:['cd-code']):charge?['np-code']:['damage-code'];
    for(const [i,k] of wanted.entries()){
      const item=list.find(x=>x.kind===k);
      if(!item)continue;
      const req={...job.req,mysticCode:outfit,plan:item.plan};
      const actual=same?job:{...job,req,result:{...job.result,mysticCode:outfit},same:false};
      candidates.push({job:actual,req,kind:k,priority:(same?0:10)+i,defer:!!(risk&&!same)});
      break;
    }
  }
  candidates.sort((a,b)=>a.priority-b.priority);
  return candidates[0];
}
