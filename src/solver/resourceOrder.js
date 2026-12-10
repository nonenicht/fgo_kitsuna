import {estimate,faceEstimate} from './margins.js';
import {measuredFit,recastValue,replacedCharge,replacedStars} from './marginal.js';
import {blank,add,codeEffects,groups,projected,backward} from './margins.js';

// 只沿用出手者和前缀相符的实测缺口。不同尝试的快照仅用于排序。
export function observed(feedback,order,w){
  if(!feedback||typeof feedback!=='object')return;
  const row=(feedback.byWave??[feedback]).find(x=>x.wave===w+1);
  if(!row||row.actor!=null&&row.actor!==order[w])return;
  if(feedback.failedOrder?.slice(0,w+1).some((i,k)=>i!==order[k]))return;
  return row;
}
const close=(gap,gain)=>gap>0?Math.min(1,Math.max(0,gain)/gap)+Number(gain>=gap):0;
// 逆序分配御主技能。每个技能只选一次释放时点，同一技能的不同乘区同时生效。
// 逐一评估能否跨过敌人血量、充能缺口，再保留出星、回收、减冷却方向。
export function equipment(m,team,waves,order,failed=-1,cardWaves=failed?.cardWaves??[]){
  const needs=backward(team,waves,order,cardWaves);
  const state=waves.map(hp=>hp.map(blank)),at=[],values=[0,0,0,0,0,0];
  const initial=waves.map((hp,w)=>hp.map((h,j)=>estimate(team,w,order[w],j,undefined,order,cardWaves)));
  const casts=[];
  const measured=waves.map((_,w)=>observed(failed,order,w));
  const focus=typeof failed==='number'?failed:(failed?.wave??0)-1;
  const gaps=needs.map((r,w)=>{
    if(r.face)return 0;
    const x=measured[w];
    if(x?.reason==='np')return Math.max(0,(x.gap??10000)/100+replacedCharge(x,failed.oldCode,r.i));
    if(Number.isFinite(x?.np?.[r.i]))return Math.max(0,100-x.np[r.i]+replacedCharge(x,failed.oldCode,r.i));
    return r.np;
  });
  const stars=measured.map(x=>Math.max(0,(x?.stars??0)-replacedStars(x,failed?.oldCode)));
  const benefit=(es,start)=>{
    const measuredStart=measured[start],payments=[],starGain=es.reduce((n,e)=>n+(e.type==='gainStar'?e.v:0),0);
    const cut=es.reduce((n,e)=>n+(e.type==='shortenSkill'?e.v:0),0);
    let recipient=order[start],unlock=0;
    if(cut){
      const extra=recastValue(team,order,start,cut,measuredStart,gaps[start],failed?.oldCode);
      recipient=extra.recipient;unlock=extra.value;
    }
    // 实测补刀主力未必是宝具手。对单体增伤比较三个合法方向。
    if(!cut&&measuredStart?.hits?.length&&es.some(e=>e.target?.startsWith('ptOne'))){
      let high=-Infinity;
      for(const target of new Set([recipient,0,1,2])){
        const score=measuredFit(measuredStart,failed.oldCode,[...casts,{wave:start+1,target,effects:es}])+
          (target===order[start]?close(gaps[start],es.reduce((n,e)=>n+(e.type==='gainNp'?e.v/100:0),0)):0);
        if(score>high){high=score;recipient=target}
      }
    }
    const z=[0,0,0,0,0,0],updates=[];
    for(let w=start;w<waves.length;w++){
      const r=needs[w],i=r.i,p=team[i],weight=w===focus?3:1,x=measured[w];
      const active=es.filter(e=>w===start||(!e.target?.startsWith('enemy')&&w-start<e.turn&&
        (e.target==='ptAll'||order[start]===i)&&!['gainNp','gainStar','shortenSkill'].includes(e.type)));
      let np=0;
      for(const e of active)if(e.type==='gainNp'&&(!e.target?.startsWith('ptOne')||recipient===i))np+=e.v/100;
      if(np>0&&gaps[w]>0){z[1]+=weight*close(gaps[w],np);payments.push([w,np])}
      if(w===start&&unlock)z[5]+=weight*unlock;
      if(x?.hits?.length){
        const old=measuredFit(x,failed.oldCode,casts);
        const next=measuredFit(x,failed.oldCode,[...casts,{wave:start+1,target:recipient,effects:es}]);
        z[2]+=weight*(next-old);
      }
      if(w===start&&starGain&&(r.face||x?.remainingHp?.some(h=>h>0))){
        // 普通卡面可能还没有这一面的实测反馈（x 为空），门槛退回失败反馈或默认值。
        z[3]+=weight*close((x?.critAll??failed?.critAll??42)-stars[w],starGain);
        if(es.some(e=>/Starweight/.test(e.type))||team[i]?.effects?.some(e=>/Starweight/.test(e.type)))
          z[3]+=.35*weight*close((x?.critFocus??failed?.critFocus??25)-stars[w],starGain);
      }
      for(let j=0;j<waves[w].length;j++){
        const h=Math.max(1,waves[w][j]),color=p.matchup?.[w]?.[j]?.color;
        const old=state[w][j],v={...old};
        for(const e of active)add(v,e,color);
        const byColor=more=>faceEstimate(team,w,i,color=>{
          const z=blank();
          for(const cast of casts){
            const age=w+1-cast.wave;
            for(const e of cast.effects)if(age>=0&&(age===0||age<e.turn&&!e.target?.startsWith('enemy'))&&
              (!e.target?.startsWith('ptOne')||cast.target===i))add(z,e,color);
          }
          if(more)for(const e of active)if(!e.target?.startsWith('ptOne')||recipient===i)add(z,e,color);
          return z;
        });
        const a=r.face?byColor(false):estimate(team,w,i,j,old,order,cardWaves);
        const b=r.face?byColor(true):estimate(team,w,i,j,v,order,cardWaves);
        // 实测剩余 HP 是还需补的量。只计新增伤害，已经清掉的目标不再加分。
        const left=x?.remainingHp?.[j],gap=left==null?h-a:left-Math.max(0,a-initial[w][j]);
        if(!x?.hits?.length)z[0]+=weight*Math.min(Math.max(0,gap),Math.max(0,b-a))/h;
        if(!x?.hits?.length)z[2]+=weight*Number(gap>0&&b-a>=gap);
        if(gap>0)z[3]+=weight*((left==null?(v.star-old.star)/Math.max(1,failed?.critAll??42):0)+(v.crit-old.crit)/1000)/waves[w].length;
        if(r.repeat)z[4]+=(v.refund-old.refund+v.c-old.c)/1000;
        if(!measuredStart?.cooldowns&&w<waves.length-1)z[5]+=.05*(v.cd-old.cd)*(r.repeat?1:.4);
        updates.push([w,j,v]);
      }
    }
    return {z,updates,start,payments,starGain,cut,recipient,value:z.reduce((a,b)=>a+b,0)};
  };
  for(const es of groups(codeEffects(m))){
    let best;
    for(let w=waves.length-1;w>=0;w--){
      const x=benefit(es,w);if(!best||x.value>best.value)best=x;
    }
    if(!best)continue;
    casts.push({wave:best.start+1,target:best.recipient,effects:es});
    for(const [w,j,v] of best.updates)state[w][j]=v;
    for(let k=0;k<values.length;k++)values[k]+=best.z[k];
    for(const [w,n] of best.payments){
      gaps[w]=Math.max(0,gaps[w]-n);needs[w].np=Math.max(0,needs[w].np-n);
    }
    stars[best.start]+=best.starGain;
    at.push({wave:best.start+1,value:best.value,skill:es[0].skill,recipient:best.recipient});
  }
  return {m,values,at,needs,initial,gaps};
}
function dominates(a,b){
  return a.every((x,i)=>x>=b[i])&&a.some((x,i)=>x>b[i]);
}
export function orderCodes(codes,team,waves,order=[],failed=-1,fitMap=null,directions=null,cardWaves=failed?.cardWaves??[]){
  if(!waves?.length||!team.length||team.length>3)return codes;
  if(team.length<3)team=Array.from({length:3},(_,i)=>team[i]??{});
  const actors=waves.map((hp,w)=>order?.[w]??[0,1,2].sort((a,b)=>
    Math.max(...(team[b]?.damage?.[w]??[0]))-Math.max(...(team[a]?.damage?.[w]??[0])))[0]);
  const fits=codes.map(m=>equipment(m,team,waves,actors,failed,cardWaves)),left=new Set(fits),out=[];
  while(left.size){
    const front=[...left].filter(x=>![...left].some(y=>dominates(y.values,x.values)));
    if(!front.length)return codes;
    // 同一层交替选择过线、充能、伤害、星星、回收、冷却，保留所有后续层。
    while(front.length){
      const before=front.length;
      for(const k of [2,1,0,3,4,5]){
        if(!front.length)break;
        const high=Math.max(...front.map(x=>x.values[k]));
        if(!(high>0))continue;
        const i=front.findIndex(x=>x.values[k]===high),x=front.splice(i,1)[0];
        left.delete(x);out.push(x.m);
      }
      if(front.length===before){for(const x of front){left.delete(x);out.push(x.m)}break}
    }
  }
  // 有真实失败记录时，先尝试最能修补当面缺口的礼装。同分沿用多方向轮换。
  if(failed?.reason){
    const score=new Map(fits.map(f=>[f.m,f.at.reduce((n,a)=>n+a.value,0)]));
    out.sort((a,b)=>score.get(b)-score.get(a));
  }
  // 先覆盖不同资源方向，随后仍保留原有的全部合法候选。
  const total=f=>f.at.reduce((s,x)=>s+x.value,0);
  const max=Math.max(1,...fits.map(total));
  if(fitMap)for(const f of fits)fitMap.set(f.m?.id??null,Math.max(0,total(f))/max);
  const leaders=new Set();
  const best=fits.reduce((a,b)=>!a||total(b)>total(a)?b:a,null);
  if(best&&total(best)>0)leaders.add(best.m);
  for(const k of [5,1,2,0,3,4]){
    let top=null;
    for(const f of fits)if(f.values[k]>0&&(!top||f.values[k]>top.values[k]||
      f.values[k]===top.values[k]&&total(f)>total(top)))top=f;
    if(top)leaders.add(top.m);
  }
  if(directions){
    directions.clear();
    for(const m of leaders)directions.add(m?.id??null);
  }
  return [...new Set([...leaders,...out])];
}


// 与 Kitsuna 引擎初始化时的投影完全一致。旧引擎没有这项约定。
export function rearProofKey(req,enabled){
  return enabled?JSON.stringify({...req,team:req.team.slice(0,3)}):null;
}
