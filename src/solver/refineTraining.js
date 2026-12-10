import { setImmediate as yieldLoop } from 'node:timers/promises';
import { createTraining, dominates, trainingChanges, trainingCost } from './training.js';
import { TIERS } from './tiers.js';
import { replayRequest } from './substitutes.js';
import { meetsCoverage } from './battleOptions.js';

const ix=t=>TIERS.indexOf(t);
// A complete independent replay can outlast a slice. Return the last verified
// frontier on stop. The owning worker closes its private engine pool on exit.
async function interruptible(promise,signal,deadline){
  let timer,release;
  const stop=new Promise(resolve=>{
    release=()=>resolve(null);
    signal?.addEventListener('abort',release,{once:true});
    if(signal?.aborted) release();
    const schedule=()=>{
      const left=deadline-Date.now();
      if(left<=0) release();
      else timer=setTimeout(schedule,Math.min(left,2147483647));
    };
    if(Number.isFinite(deadline)) schedule();
  });
  try{return await Promise.race([promise,stop]);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',release);}
}
const valid=(r,coverage)=>r?.ok===true && r.proofModel==='hands-v1' && r.status==='pass' &&
  r.replayVerified===true && r.strategy && meetsCoverage(r,coverage);
const signature=team=>JSON.stringify(team);
function* reduce(base,team){
  // Try removing whole investments first. Failures are never used as bounds.
  for(const [p,s] of team.entries()){
    if(!s||s.support) continue;
    const original=base[p];
    if(signature(s)===signature(original)) continue;
    let out=structuredClone(team);
    out[p]=original;
    yield out;
    for(const k of ['cardStrengthens','lv','atkFou','hpFou','appendLvs','skillLvs','ce','equip3','commandCodes']){
      if(signature(s[k])===signature(original[k])) continue;
      out=structuredClone(team);
      out[p][k]=original[k];
      yield out;
      if(Array.isArray(s[k])) for(let i=0;i<s[k].length;i++){
        const a=original[k]?.[i]??(k==='commandCodes'?null:0);
        if(a===s[k][i]) continue;
        out=structuredClone(team);
        out[p][k][i]=a;
        yield out;
      }
    }
  }
}

// Exact for the given deployment, MC, battle rules and training domains.
// Pending battle trees take turns with new builds. A Pareto cut uses only
// a verified cheaper witness, never a failed stronger or weaker build.
// check(team)：新实战计算的结果用（SPEC 第 10 节 2026-12-10），换掉下面按手牌证明的那一步。
//   返回 { ok: true, verification } 过；{ ok: false } 过不了（不再往下降这一项）；{ unknown: true, reason } 引擎没给结论。
export async function minimizeTraining({trainer,base,seed,request,engine,ceiling='custom',
  hintPlan,seedStrategy,signal,budgetMs=Infinity,onProgress=()=>{},check=null}){
  const start=Date.now(), deadline=start+budgetMs;
  const stop=()=>signal?.aborted || Date.now()>=deadline;
  const rows=[],failedOpen=[],pending=[],priority=[],seen=new Set();
  const dominated=c=>rows.some(r=>dominates(r.cost,c));
  const stages=TIERS.slice(0,ix(ceiling)+1);
  if(!stages.length) throw Error('请选择有效的培养上限');
  const streams=stages.map((t,i)=>({tier:t,it:trainer.variants(base,t,stages[i-1],dominated,true)}));
  const stats={started:0,slices:0,excluded:0,unknown:0,verified:0};
  let reason='',turn=0,last=0;
  function offer(team){
    const tier=trainer.identify(base,team);
    if(tier && ix(tier)<=ix(ceiling)) priority.push({team,tier});
    return !!tier;
  }
  if(seed&&!offer(seed)) throw Error('原结果不在当前培养、纹章或锁定范围内，请核对后重算');
  offer(base);
  const snapshot=()=>{
    // Presentation only. Do not drop incomparable allocations by this order.
    const burden=r=>r.team.reduce((n,s,p)=>{
      if(!s||s.support) return n;
      const b=base[p];
      if((s.cardStrengthens??[]).some((v,i)=>v>(b.cardStrengthens?.[i]??0))) return 4;
      if(s.lv>b.lv) return Math.max(n,s.lv>100?3:s.lv>90?1:0);
      return n;
    },0);
    const ordered=[...rows].sort((a,b)=>ix(a.tier)-ix(b.tier)||burden(a)-burden(b)||
      Object.keys(a.cost).length-Object.keys(b.cost).length);
    const open=[...streams,...pending,...priority,...failedOpen].filter(x=>!x.cost||!dominated(x.cost));
    const first=ordered[0]?.tier??null;
    return {rows:ordered,stats:{...stats},elapsedMs:Date.now()-start,reason,
      lowestTier:first,lowestTierProven:!!first && open.every(x=>ix(x.tier)>=ix(first)),
      withinTierProven:!!first && open.every(x=>ix(x.tier)>ix(first)),
      complete:open.length===0,pending:pending.length,openUnknown:failedOpen.filter(x=>!dominated(x.cost)).length,
      stopped:signal?.aborted?'cancelled':Date.now()>=deadline?'budget':null};
  };
  const emit=()=>{last=Date.now();onProgress(snapshot());};
  function next(){
    // Each cursor can contain a sizeable replay tree. Limit new admissions
    // when many trees remain open, continuing to serve all pending work FIFO.
    if(pending.length && (turn%2===0 || pending.length>=Math.max(8,Math.ceil(Math.log2(turn+1))))) return pending.shift();
    if(priority.length && (!streams.length || turn%4!==3)) return priority.shift();
    if(streams.length){
      const s=streams.shift(),n=s.it.next();
      if(n.done) return null;
      streams.push(s);
      return n.value;
    }
    return priority.shift()??pending.shift();
  }
  while(!stop() && (pending.length||streams.length||priority.length)){
    if(Date.now()-last>=1500) emit();
    if(++turn%32===0) await yieldLoop();
    const j=next();
    if(!j) continue;
    const cost=j.cost??trainingCost(base,j.team);
    if(dominated(cost)) continue;
    if(!j.cost){
      const id=signature(j.team);
      if(seen.has(id)) continue;
      seen.add(id);
      stats.started++;
      j.cost=cost;
      j.mode=seedStrategy && (signature(seed)===id || !Object.keys(cost).length)?'replayHands':hintPlan?.length?'certifyHands':'proveHands';
    }
    if(check){
      stats.slices++;
      const r=await interruptible(check(j.team),signal,deadline);
      if(!r && stop()){pending.push(j);break;}
      if(r?.ok){
        stats.verified++;
        for(let i=rows.length-1;i>=0;i--) if(dominates(cost,rows[i].cost)) rows.splice(i,1);
        rows.push({team:j.team,tier:j.tier,cost,changes:trainingChanges(base,j.team),verification:r.verification});
        if(!Object.keys(cost).length){
          pending.length=priority.length=streams.length=0;
        }else for(const candidate of reduce(base,j.team)) offer(candidate);
        emit();
      }else if(r?.unknown){
        stats.unknown++;
        reason=String(r.reason??'引擎未作结论');
        failedOpen.push({tier:j.tier,cost});
      }else stats.excluded++;
      continue;
    }
    const mode=j.mode;
    stats.slices++;
    const r=await interruptible(engine.request({...request,team:j.team,mode,
      ...(mode==='replayHands'?{strategy:seedStrategy}:{}),
      ...(mode==='certifyHands'?{hintPlan}:{}),
      ...(j.cursor?{cursor:j.cursor}:{}),
      budgetSeconds:Math.max(.001,Math.min(2,(deadline-Date.now())/1000))}),signal,deadline);
    if(!r && stop()){pending.push(j);break;}
    if(valid(r,request.options.coverage)){
      stats.verified++;
      for(let i=rows.length-1;i>=0;i--) if(dominates(cost,rows[i].cost)) rows.splice(i,1);
      rows.push({team:j.team,tier:j.tier,cost,changes:trainingChanges(base,j.team),
        verification:{kind:'byHand',replayVerified:true,trace:r.trace,strategy:r.strategy,coveragePercent:r.coveragePercent,
          coverageFraction:r.coverageFraction,plan:r.plan??[]}});
      if(!Object.keys(cost).length){
        pending.length=priority.length=streams.length=0;
      }else for(const candidate of reduce(base,j.team)) offer(candidate);
      emit();
    }else if(r?.ok && r.proofModel==='hands-v1' && r.status==='pending' && r.cursor){
      j.cursor=r.cursor;
      pending.push(j);
    }else if(mode!=='proveHands'){
      // Neither a failed hint nor a failed fixed replay proves infeasibility.
      j.mode=mode==='replayHands'&&hintPlan?.length?'certifyHands':'proveHands';delete j.cursor;pending.push(j);
    }else if(r?.ok && r.proofModel==='hands-v1' && r.status==='exhausted'){
      stats.excluded++;
    }else{
      stats.unknown++;
      reason=String(r?.reason??r?.error??'引擎未作结论');
      failedOpen.push({tier:j.tier,cost});
    }
  }
  return snapshot();
}

export async function refineTraining({entry,quest,training,minutes,locks,account,data,engine,signal,onProgress,ceiling}){
  if(!entry?.currentTeam||!entry?.battleTeam) throw Error('请重新搜索以保存完整培养配置');
  if(minutes!=null && (!Number.isFinite(minutes)||minutes<=0)) throw Error('请设置正数分钟或留空');
  const request=replayRequest({entry,quest,locks,account,data,baseOnly:true});
  if(!request.options?.hands) throw Error('精细降配需要手牌模型');
  const trainer=createTraining({account,data,options:{...training,expanded:true}});
  return minimizeTraining({trainer,base:entry.currentTeam,seed:request.team,request,engine,signal,onProgress,
    // 只在本次计算的上限内找最省（SPEC 第 10 节 2026-12-07）
    ceiling:ceiling??TIERS.at(-1),hintPlan:entry.verification.plan,seedStrategy:entry.verification.strategy,
    budgetMs:minutes==null?Infinity:minutes*60000});
}
