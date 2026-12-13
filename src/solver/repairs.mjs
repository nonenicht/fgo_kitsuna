import { changedNpPlans } from './npChanges.js';
import { reordered } from './refineCodes.js';

// Only propose new requests. The caller must check each on the actual team.
const actor = n => Number.isInteger(n) && n >= 0 && n < 3;
const keyOf = p => JSON.stringify([p.waves,p.fixedTurns.map(t=>[t.skills,t.pattern])]);

function* vary(p,w) {
  for (const q of changedNpPlans(p)) {
    if (q.waves[w] !== p.waves[w]) yield q;
  }
}

function moveCuts(p,route,w,who,skill) {
  const fixedTurns=structuredClone(p.fixedTurns);
  let moved=false;
  for(let i=0;i<w;i++){
    const acts=fixedTurns[i].skills;
    const cuts=(route?.turns?.[i]?.cuts??[]).map(j=>acts[j]).filter(a=>a?.target===who);
    for(const cut of cuts){
      const j=acts.indexOf(cut),k=acts.findLastIndex(a=>a.svt===who && a.skill===skill);
      if(k>j){acts.splice(j,1);acts.splice(k,0,cut);moved=true;}
    }
  }
  return {...p,fixedTurns:moved?fixedTurns:reordered(p.fixedTurns)};
}

export function proposals({plan,failure,code,route}={}) {
  const w=failure?.failAt;
  if(failure?.ok || failure?.budget || failure?.cancelled || failure?.timeout || failure?.forced
      || !Number.isInteger(w) || !Array.isArray(plan?.waves) || !Array.isArray(plan?.fixedTurns) || !plan.fixedTurns[w]
      || plan.waves?.length!==plan.fixedTurns.length || plan.waves.some(t=>!Array.isArray(t?.np))
      || plan.fixedTurns.some(t=>!Array.isArray(t?.skills))) return [];
  const out=[],seen=new Set([keyOf(plan)]);
  function offer(p,kind) {
    if(!p || out.length===3)return;
    const key=keyOf(p);
    if(seen.has(key))return;
    seen.add(key);
    out.push({plan:structuredClone(p),kind});
  }
  const used=new Set(plan.fixedTurns.flatMap(t=>t.skills.map(a=>a.mc)));
  const unused=(code?.effects??[]).filter(e=>actor(e.slot)&&!used.has(e.slot));
  function aid(p,who,accept,before) {
    const slots=[...new Set(unused.filter(accept).map(e=>e.slot))];
    if(!slots.length)return null;
    const q=structuredClone(p),acts=q.fixedTurns[w].skills;
    const i=before?acts.findIndex(before):acts.length;
    if(i<0)return null;
    acts.splice(i,0,...slots.map(mc=>({mc,target:who})));
    return q;
  }
  const why=failure.reason??'', nps=plan.waves[w].np;
  const who=actor(failure.actor)?failure.actor:(nps[0]??0);
  const cd=/第\s*(\d+)\s*位\s*技能\s*(\d+)\s*不可用.*?CD\s*([1-9]\d*)/.exec(why);
  if(cd){
    const a=Number(cd[1])-1,s=Number(cd[2])-1;
    const blocked=x=>x.svt===a&&x.skill===s;
    const i=plan.fixedTurns[w].skills.findIndex(blocked);
    if(i<0||!actor(a))return [];
    const order=moveCuts(plan,route,w,a,s);
    const changed=keyOf(order)!==keyOf(plan);
    if(changed){
      offer(order,'cd-order');
      offer(vary(order,w).next().value,'cd-order-np');
    }
    offer(aid(plan,a,e=>/shortenSkill/i.test(e.key),blocked),'cd-code');
    const skip=structuredClone(order);
    skip.fixedTurns[w].skills.splice(skip.fixedTurns[w].skills.findIndex(blocked),1);
    offer(skip,'cd-skip');
    offer(vary(skip,w).next().value,'cd-skip-np');
  }else if(failure.kind==='np'||/放不了宝具|距满槽还差/.test(why)){
    if(!/被封印|不能行动/.test(why))offer(aid(plan,who,e=>/^gainNp\|/i.test(e.key)),'np-code');
    for(const p of vary(plan,w)){
      if(!p.waves[w].np.includes(who))offer(p,'np-swap');
      if(out.length===3)break;
    }
  }else if(failure.kind==='damage'||/清场|伤害|暴击星|星数/.test(why)){
    const star=e=>/gainStar|starConcentr|upConcentr|upStarweight/i.test(e.key);
    const damage=e=>star(e)||(e.offense&&!/^gainNp/.test(e.key))||/upCritical|upAtk|upCommand|upDamage|upNpdamage/i.test(e.key);
    if(/暴击星|星数/.test(why))offer(aid(plan,who,star),'stars-code');
    const boosted=aid(plan,who,damage);
    offer(boosted,'damage-code');
    for(const p of vary(boosted??plan,w)){
      offer(p,boosted?'damage-code-np':'damage-np');
      if(out.length===3)break;
    }
  }
  return out;
}
