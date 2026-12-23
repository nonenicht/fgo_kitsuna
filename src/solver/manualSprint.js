import {manualCandidates} from './manualCandidates.js';
import {changedNpPlans} from './npChanges.js';
import {alternateAsk} from './manualPriority.js';
import {combinedRepairs,preserveLater} from './manualEffects.js';

// 只在当前这次核验的最高分实际编成里做少量优先尝试。独立缓存，不更新原搜索的失败集合。
export async function sprint({jobs,route,diagnosis,outfits,codeProfiles,data,atk,ask,forecast,expired,progress,proof,asFixed,maxSims,teamEffects,warn=()=>{}}) {
  const first=jobs[0];
  if(!first||expired())return;
  let passed=null,count=0;
  const original=first.req.plan;
  const used=new Set(),hints=[];
  const share=alternateAsk(ask);
  const approved=mc=>outfits.some(m=>m?.id===mc?.id&&m?.level===mc?.level);
  const locate=job=>jobs.findIndex(j=>j.req.team===job.req.team);
  const send=async(job,plan,action,failure,extra=false)=>{
    if(expired()||passed||!approved(job.req.mysticCode))return;
    const req={...job.req,mode:'planCheck',plan},sig=JSON.stringify(req);
    if(used.has(sig))return;
    if(!extra)used.add(sig);
    progress({action,layout:locate(job)+1,code:req.mysticCode?.id??null,failAt:failure?.failAt,kind:failure?.kind,trial:++count});
    const q=await (plan.fixedTurns&&!extra?share(req):ask(req));
    if(!expired()&&q?.ok&&!q.cancelled&&!q.error&&!q.budget&&!q.plan?.forced&&!q.plan?.cancelled&&!q.plan?.prefixOnly)return q.plan;
  };
  const fixed=async(job,plan,kind,f,extra=false)=>{
    const v=await send(job,{...plan,maxSims},kind,f,extra);
    if(v?.fixedWeakHand&&!v.budget&&!v.error&&!v.timeout&&!v.candidate&&proof(v)&&v.waves.length===original.waves.length&&v.waves.every(w=>w.level==='np'||w.level==='any'))
      passed={job,plan:v};
    return v;
  };
  const useful=r=>r?.ok===false&&!r.budget&&!r.cancelled&&!r.forced&&!r.prefixOnly&&Number.isInteger(r.failAt)&&original.waves[r.failAt];
  // 原版历史备选可能只有 done，没有原缺口。末面换手后才出错，不能说原打法也缺同一种资源。
  if(!useful(diagnosis))diagnosis=await fixed(first,original,'diagnose');
  if(passed||expired())return passed;
  const fail=useful(diagnosis)?diagnosis:null;
  // 额外请求不向原路径写入去重或失败缓存。只让明确影响后续攻击的宝具提前试卡位。
  let combinations=[],meta;
  if(fail?.kind==='damage'&&teamEffects){
    try{
      combinations=combinedRepairs({job:first,failure:fail,teamEffects:t=>(meta=teamEffects(t)),outfits,codeProfiles,data});
    }catch(e){warn('无法读取技能提示，继续原核验。'+e.message)}
  }
  async function combine(limit){
    const next=combinations.slice(0,limit);
    for(let i=0;i<next.length;i++){
      if(passed||expired())break;
      const c=next[i];
      try{
        const v=await fixed(c.job,c.plan,c.kind,fail,true);
        // 打到了后面才失败，可能提前用掉了后面的星或降防。在同一额度里换一次保守前移。
        if(i===0&&!preempt&&!passed&&!expired()&&useful(v)&&v.failAt>fail.failAt&&approved(first.req.mysticCode)){
          const alt=preserveLater(first,fail,meta);
          if(alt&&JSON.stringify([first.req.mysticCode,alt])!==JSON.stringify([c.job.req.mysticCode,c.plan]))
            next[1]={job:first,plan:alt,kind:'reserve-effects'};
        }
      }
      catch(e){if(!expired())warn('额外增伤尝试未完成，继续原核验。'+e.message);break}
    }
  }
  const preempt=combinations[0]?.kind==='cards-before';
  if(preempt)await combine(3);
  if(passed||expired())return passed;
  const w=fail?.failAt??original.waves.length-1;
  const proposals=(job,f,list,n,r)=>manualCandidates({job,route:r,failure:f,outfits:list,codeProfiles,data,limit:n});
  const ready=proposals(first,fail,outfits,14,route);
  const scheduled=new Set();
  function nominate(job,plan,f,kind){
    const key=JSON.stringify([job.req.mysticCode,plan.waves,plan.fixedTurns.map(t=>t.skills)]);
    if(scheduled.has(key))return;
    scheduled.add(key);
    hints.push({job,plan,f,kind});
  }
  nominate(first,original,fail,'original');
  // 首先尝试不同衣服或修复机制，不让一种礼装的所有双宝具变体占满首轮。
  const groups=new Set(),rest=[],head=[];
  for(const c of ready){
    const k=[c.req.mysticCode?.id,c.kind.split('-')[0]].join('/');
    if(groups.has(k))rest.push(c);else{head.push(c);groups.add(k)}
  }
  const list=[...head,...rest];
  // 同分编成的攻击力分配仅用于排序。每次都重新用真实礼装，保留原队伍顺序和助战身份。
  const power=(j,i)=>{const ce=j.req.team[i]?.ce;return ce?atk(ce.id,ce.lv)??0:0};
  let stronger;
  if(fail?.kind==='damage'){
    const priority=original.waves[w].np;
    const strength=j=>priority.reduce((s,i)=>s+power(j,i),0);
    stronger=jobs.filter(j=>j.result.score===first.result.score&&j.req.team.every((t,i)=>
      t.svtId===first.req.team[i].svtId&&!!t.support===!!first.req.team[i].support)&&strength(j)>strength(first))
      .sort((a,b)=>strength(b)-strength(a))[0];
  }
  // 仅延伸有新信息的建议。遇到新的技能冷却阻塞，或双宝具中一人无法出手时，可连续修补。
  let followed=0;
  async function follow(c,v,depth=0){
    if(!useful(v)||expired()||passed||depth>=4||followed>=9)return;
    const p=c.req.plan;
    const moves=[];
    const np=p.waves[v.failAt].np;
    if(v.kind==='np'&&np.length>1&&np.includes(v.actor)){
      const solo=[...changedNpPlans(p)].find(q=>q.waves[v.failAt]!==p.waves[v.failAt]&&
        q.waves[v.failAt].np.length===1&&np.includes(q.waves[v.failAt].np[0])&&!q.waves[v.failAt].np.includes(v.actor));
      if(solo)moves.push({req:{...c.req,plan:solo},kind:'solo'});
    }
    if(v.kind==='state'){
      const match=/第 (\d+) 位 技能 (\d+) 不可用，剩余 CD [1-9]/.exec(v.reason??'');
      if(match){
        const fixedTurns=structuredClone(p.fixedTurns),acts=fixedTurns[v.failAt].skills;
        const k=acts.findIndex(a=>a.svt===Number(match[1])-1&&a.skill===Number(match[2])-1);
        if(k>=0){
          acts.splice(k,1);
          moves.push({req:{...c.req,plan:{...p,fixedTurns}},kind:'cd-skip'});
        }
      }
    }
    const current={...c.job,req:c.req};
    moves.push(...proposals(current,v,[c.req.mysticCode],3));
    let tried=0;
    for(const m of moves){
      if(expired()||passed||followed>=9||tried>=2)break;
      const reply=await fixed(current,m.req.plan,m.kind,v);
      if(!reply)continue;
      tried++;followed++;
      if(useful(reply)&&reply.failAt>=v.failAt){
        nominate(current,m.req.plan,reply,m.kind);
        if(reply.failAt>v.failAt||reply.kind!==v.kind||reply.reason!==v.reason)
          await follow({...m,job:current},reply,depth+1);
      }
    }
  }
  const pilot=list.slice(0,6);
  // 缺充能时先在原装把当面的一发交给没被安排下轮出手的人。释放出的资源留给后面。
  const swaps=()=>{
    const np=original.waves[w].np;
    const usedLater=new Set(original.waves.slice(w+1).flatMap(t=>t.np));
    const plans=[...changedNpPlans(original)].filter(p=>p.waves[w]!==original.waves[w]&&
      p.waves[w].np.length===1&&!np.includes(p.waves[w].np[0]));
    if(np.length===2&&fail?.kind==='np')plans.unshift(...[...changedNpPlans(original)].filter(p=>
      p.waves[w]!==original.waves[w]&&p.waves[w].np.length===1&&np.includes(p.waves[w].np[0])&&!p.waves[w].np.includes(fail.actor)));
    return plans.sort((a,b)=>Number(usedLater.has(a.waves[w].np[0]))-Number(usedLater.has(b.waves[w].np[0])));
  };
  const openings=swaps().slice(0,2).map(plan=>({job:first,plan,f:fail,kind:'change-output'}));
  for(const c of pilot){
    if(passed||expired())return passed;
    const v=await fixed(c.job,c.req.plan,c.kind,fail);
    if(useful(v)){
      nominate(c.job,c.req.plan,v,c.kind);
      if(v.failAt>w||v.failAt===w&&(v.kind!==fail?.kind||v.kind==='state'))await follow(c,v);
    }
    if(stronger&&c.kind==='boost'&&!passed&&!expired()){
      const job={...stronger,req:{...stronger.req,mysticCode:c.req.mysticCode},
        result:{...stronger.result,mysticCode:c.req.mysticCode}};
      await fixed(job,c.req.plan,'layout',fail);
      stronger=null;
    }
  }
  if(passed||expired())return passed;
  // 缺口面优先换出手者，保留原计划中的增益时机。其余面和原始顺序仍在后面的完整队列。
  if(!preempt)await combine(2);
  if(passed||expired())return passed;
  const choices=[...changedNpPlans(original)].filter(t=>t.waves[w]!==original.waves[w]);
  const relevant=choices.filter(t=>fail?.kind==='np'?!t.waves[w].np.includes(fail.actor):
    t.waves[w].np.length===2&&original.waves[w].np.some(x=>t.waves[w].np.includes(x)));
  for(const p of relevant.slice(0,3))nominate(first,p,fail,'change-output');
  // 不固定技能。引擎先补足 NP，再按原计划使用仍可用的技能。短试仅能提名，必须换回真实编成做完整证明。
  function scoutPlan({plan,f},guided){
    const {critAll,critFocus,waves}=plan;
    const invest=plan.fixedTurns.map(t=>t.skills.map(m=>({...m,target:m.target??0})));
    return {waves,critAll,critFocus,proposalOnly:true,maxSims:guided?80:40,
      ...(guided?{invest}:{hints:true,mcSpend:f?.failAt??w})};
  }
  function* following(list,index,guided){
    for(let i=index+1;i<list.length;i++){
      const h=list[i];
      if(!approved(h.job.req.mysticCode)||!h.plan.waves.every(t=>t.np.length))continue;
      const req={...h.job.req,mode:'planCheck',plan:scoutPlan(h,guided)};
      if(!used.has(JSON.stringify(req)))yield req;
    }
  }
  async function scout({job,plan,f},guided){
    if(!plan.waves.every(t=>t.np.length))return;
    const {critFocus,waves}=plan;
    const r=await send(job,scoutPlan({plan,f},guided),guided?'guided':'replan',f);
    if(r?.ok&&r.candidate&&!r.budget&&r.turns?.length===waves.length&&r.waves?.length===waves.length){
      const exact=asFixed(r);
      await fixed(job,{...exact,critFocus,repairMulti:true},'prove',f);
    }
    return r;
  }
  const sort=(a,b)=>(b.f?.failAt??-1)-(a.f?.failAt??-1);
  const usedCode=new Set(),chosen=[];
  for(const h of [...hints].sort(sort)){
    const k=h.job.req.mysticCode?.id;
    if(usedCode.has(k))continue;
    usedCode.add(k);chosen.push(h);
  }
  const service=[...openings,...chosen.slice(0,3)];
  const retargeted=new Set();
  for(const [i,h] of service.entries()){
    if(passed||expired())return passed;
    if(service.length>=3)forecast?.(following(service,i,true));
    const next=await scout(h,true);
    // 换装后充能够用的面可能变了。双宝具中一人缺 NP 时优先试剩下的一人，不复用短试的结论。
    if(next?.kind==='np'&&retargeted.size<3){
      const at=next.failAt,p=h.plan,np=p.waves[at]?.np;
      if(np?.length===2&&np.includes(next.actor)){
        const alt=[...changedNpPlans(p)].find(q=>q.waves[at].np.length===1&&q.waves[at].np[0]===np.find(x=>x!==next.actor));
        if(alt){
          retargeted.add(h);
          await scout({...h,plan:alt,f:next},true);
        }
      }
    }
  }
  // 首轮没有明显缺口时也让其余已勾选礼装获得一次小额度重排机会。
  for(const m of outfits){
    if(!m||usedCode.has(m.id))continue;
    chosen.push({job:{...first,req:{...first.req,mysticCode:m},result:{...first.result,mysticCode:m}},plan:original,f:fail});
  }
  // 每件御主礼装轻量试一次原分工，不把其他衣服的出手安排绑定到这次试探。
  const picks=chosen.slice(0,7).map(h=>({...h,plan:original}));
  for(const [i,h] of picks.entries()){
    if(passed||expired())return passed;
    if(picks.length>=3)forecast?.(following(picks,i,false));
    await scout(h,false);
  }
  return passed;
}
