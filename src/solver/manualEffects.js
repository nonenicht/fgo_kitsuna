// 这里的效果估算仅提名固定打法。技能先后、选敌、剩余 NP、冷却、实际掉血和所有任意卡仍交由引擎。
const key=a=>a.svt+'/'+a.skill;
const damage=/^(upAtk|upCommandall|upCommandatk|upNpdamage|upDamage|upCriticaldamage)$/;
const skillEffects=(meta,a)=>meta[a.svt]?.skills[a.skill]??[];
const stars=effects=>effects.reduce((n,e)=>n+(e.type==='gainStar'?Math.max(0,e.value):0),0);
const covers=(e,d)=>e.turn===-1||e.turn>=d+1;
const hits=(e,a,np)=>['ptAll','ptFull'].includes(e.range)||e.range==='self'&&np.includes(a.svt)||
  ['ptOne','ptAnother'].includes(e.range)&&np.includes(a.target)||
  ['ptOther','ptOtherFull'].includes(e.range)&&np.some(i=>i!==a.svt);

// 同一技能只挪首次且尚未使用的那一次。后面再次施放的位置不变，防止凭空复制技能。
function advance(turns,w,np,meta){
  const used=new Set(),moved=[];
  for(const [i,t] of turns.entries()){
    for(const a of t.skills){
      if(a.mc!=null||used.has(key(a)))continue;
      used.add(key(a));
      if(i<=w)continue;
      const effects=skillEffects(meta,a);
      const lasting=effects.some(e=>hits(e,a,np)&&damage.test(e.type)&&covers(e,i-w));
      const defense=effects.some(e=>/^enemy/.test(e.range)&&/^down(Defence|Command)/.test(e.type));
      const supply=stars(effects);
      if(!lasting&&!defense&&!supply)continue;
      moved.push({a,lasting,defense,supply});
    }
  }
  return moved;
}

const resource=e=>/^(gainNp|shortenSkill)\|/.test(e.key)&&e.value>0;
const profileOf=(profiles,mc)=>profiles.find(c=>c.id===mc?.id&&c.level===mc?.level)?.effects??[];

// 保留前面已经用上的充能和减冷却。例如原礼装一面已给某人充能，换装时将同类技能放回当时的位置。
// 替代效果可能带条件，缺少替代也可能有其他补法。因此只影响这轮的优先级，不删除深搜分支。
function carry(turns,w,source,target,same){
  const locked=new Set(),replace=new Map();
  let lost=0;
  for(const [i,turn] of turns.entries())for(const a of turn.skills){
    if(a.mc==null)continue;
    const need=source.filter(e=>e.slot===a.mc&&resource(e));
    if(same){
      if(i<w||need.length)locked.add(a.mc);
      continue;
    }
    if(!need.length)continue;
    const fits=slot=>need.every(e=>{
      const [fn,range]=e.key.split('|');
      return target.some(x=>x.slot===slot&&x.value>=e.value&&x.key.startsWith(fn+'|')&&
        (x.key.split('|')[1]===range||x.key.split('|')[1]==='ptAll'));
    });
    const gift=target.find(x=>resource(x)&&!locked.has(x.slot)&&fits(x.slot));
    if(gift){
      locked.add(gift.slot);
      replace.set(a,{mc:gift.slot,target:a.target});
    }else lost+=i<=w?2:1;
  }
  return {locked,replace,lost};
}

function rank(mc,profile,reserved,color,baseStars,threshold,face){
  const slots=new Set();
  let gain=0,power=0,crit=0;
  for(const e of profile){
    if(!(e.value>0)||reserved.locked.has(e.slot))continue;
    if(e.key.startsWith('gainStar|')&&face)gain+=e.value;
    else if(/upCriticaldamage/.test(e.key)&&face)crit+=e.value;
    else if(/upAtk|upCommand|upNpdamage|upDamage|downDefence/.test(e.key)){
      if(color&&/"id":400[1234]/.test(e.key)&&!e.key.includes('"id":400'+color))continue;
      power+=e.value;
    }else continue;
    slots.add(e.slot);
  }
  const crossed=face&&baseStars<threshold&&baseStars+gain>=threshold;
  return {mc,slots,gain,...reserved,score:power+(crossed?250:0)+(face&&baseStars+gain>=threshold?crit/2:0)};
}

export function combinedRepairs({job,failure:f,teamEffects,outfits,codeProfiles,data}){
  const {plan,team,mysticCode}=job.req,w=f?.failAt,np=plan.waves[w]?.np;
  if(!teamEffects||f?.kind!=='damage'||!np?.length||!Number.isInteger(w)||!plan.fixedTurns?.[w])return [];
  const meta=teamEffects(team);
  const cards=Array(3-np.length).fill(0);
  const before=np.some(i=>meta[i]?.blocks)&&(cards.length>0||np.some(i=>!meta[i]?.blocks));
  const order=before?[...np].sort((i,j)=>Number(!!meta[i]?.blocks)-Number(!!meta[j]?.blocks)):np;
  const prefix=order.map(i=>-1-i);
  const turns=plan.fixedTurns.map((t,i)=>({
    target:t.target,skillTarget:t.skillTarget,anyOnly:true,level:'any',skills:t.skills.slice(),
    pattern:t.pattern??[...plan.waves[i].np.map(x=>-1-x),...Array(3-plan.waves[i].np.length).fill(0)],
  }));
  const moved=advance(turns,w,np,meta);
  const t=turns[w],face=cards.length>0,threshold=plan.critAll??42;
  const baseStars=t.skills.reduce((s,a)=>s+stars(skillEffects(meta,a)),0);
  const buffs=moved.filter(m=>m.lasting||m.defense);
  const added=buffs.reduce((s,m)=>s+m.supply,0);
  const extra=moved.reduce((s,m)=>s+m.supply,0);
  // 不为单独一个无关供星动作调用引擎。如需跨过阈值，可与衣服合算。
  if(!before&&!buffs.length&&(!face||!extra||baseStars>=threshold))return [];
  const who=np.includes(f.actor)?f.actor:np[0];
  const color=data?.servants?.find(s=>s.id===team[who].svtId)?.np;
  const source=profileOf(codeProfiles,mysticCode);
  const ranked=outfits.map(mc=>{
    const profile=profileOf(codeProfiles,mc);
    const reserved=carry(turns,w,source,profile,mysticCode?.id===mc?.id);
    return rank(mc,profile,reserved,color,baseStars+extra,threshold,face);
  }).sort((a,b)=>a.lost-b.lost||b.score-a.score);
  // 已经花了御主资源时给不换装的组合留一个名额。
  const kept=ranked.findIndex(x=>x.mc?.id===mysticCode?.id&&x.locked.size);
  if(kept>1)ranked.splice(1,0,...ranked.splice(kept,1));
  const patterns=before?[[...cards,...prefix],...(cards.length===2?[[0,...prefix,0]]:[])]:[t.pattern];
  const out=[];
  for(const pattern of patterns)for(const {mc,slots,gain,replace} of ranked){
    const useStars=face&&baseStars+added+gain<threshold&&baseStars+extra+gain>=threshold;
    if(!before&&!useStars&&!buffs.length)continue;
    const chosen=new Set((useStars?moved:buffs).map(m=>m.a));
    const same=mc?.id===mysticCode?.id;
    // 同一礼装保留其他技能。换装后完全移除旧衣服，用新衣服的真实槽位。
    const trial=turns.map(turn=>({...turn,skills:turn.skills.flatMap(a=>{
      if(a.mc==null)return chosen.has(a)?[]:[a];
      if(same)return slots.has(a.mc)?[]:[a];
      return replace.has(a)?[replace.get(a)]:[];
    })}));
    const at=trial[w];
    at.pattern=pattern;
    at.skills.push(...chosen,...[...slots].map(mc=>({mc,target:who})));
    const waves=plan.waves.map((wave,i)=>i===w?{...wave,np:order}:wave);
    const p={...plan,waves,repairMulti:false,flexTarget:false,fixedTurns:trial,manualDetails:true};
    const actual={...job,req:{...job.req,mysticCode:mc,plan:p},result:{...job.result,mysticCode:mc},same:false};
    out.push({job:actual,plan:p,kind:before?'cards-before':'combine-effects'});
  }
  // 给第二种卡位留一次机会，避免第一种卡位占完预算。
  if(patterns.length>1&&out.length>ranked.length)out.splice(1,0,...out.splice(ranked.length,1));
  return out;
}

// 只有缺口已经移到后面才用。保留原来的出星、当面降防和御主技能，只前移跨回合的持续增益。
export function preserveLater(job,f,teamEffects){
  const plan=job.req.plan,w=f.failAt,np=plan.waves[w].np;
  const turns=plan.fixedTurns.map(t=>({target:t.target,skillTarget:t.skillTarget,anyOnly:true,level:'any',
    skills:t.skills.slice(),pattern:t.pattern}));
  const moved=advance(turns,w,np,teamEffects).filter(x=>x.lasting&&!x.defense&&!x.supply);
  if(!moved.length)return;
  const selected=new Set(moved.map(m=>m.a));
  for(const [i,t] of turns.entries()){
    t.pattern??=[...plan.waves[i].np.map(x=>-1-x),...Array(3-plan.waves[i].np.length).fill(0)];
    if(i>w)t.skills=t.skills.filter(a=>!selected.has(a));
  }
  turns[w].skills.push(...selected);
  return {...plan,repairMulti:false,flexTarget:false,fixedTurns:turns,manualDetails:true};
}
