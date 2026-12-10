// 只给候选排序。实际命中来自同一次失败，不把不同发牌的快照拼成证书。
import {add,blank,codeEffects,damage,groups} from './margins.js';
const applies=(e,owner,target,i)=>e.target==='self'?owner===i:e.target==='ptOneOther'?target!==i:
 /^ptOne/.test(e.target)?target===i:/^ptOther|^ptAnother/.test(e.target)?owner!==i:true;
const active=(e,age)=>age>=0&&(age===0||(!e.target?.startsWith('enemy')&&
 !['gainNp','gainStar','shortenSkill'].includes(e.type)&&(e.turn<0||age<(e.turn||1))));
function effects(m,slot){
 return codeEffects({effects:(m?.effects??[]).filter(e=>e.slot===slot)});
}
function affect(z,h,e,sign){
 if(!h.np&&['upNpdamage','downDefenceNpdamage','npScale'].includes(e.type))return;
 const x={...e,v:sign*(e.v||0)};
 if(e.type==='upCriticaldamage'&&h.critical)z.p+=x.v;
 else add(z,x,h.color);
}
// 从实测每击的乘区中移除旧礼装，按目标、卡色和持续回合加回候选。
// 普通卡和宝具分开，不能拿宝威放大补刀。
export function hitDelta(row,oldCode,casts){
 const diff=[];
 for(const h of row?.hits??[]){
   const z=blank();
   for(const c of row.masters??[])for(const e of effects(oldCode,c.mc))
     if(active(e,row.wave-c.wave)&&applies(e,null,c.target,h.actor))affect(z,h,e,-1);
   for(const c of casts)for(const e of c.effects)
     if(active(e,row.wave-c.wave)&&applies(e,c.owner,c.target,h.actor))affect(z,h,e,1);
   const d=damage(h.damage,h,z)-h.damage;
   diff[h.enemy]=(diff[h.enemy]||0)+d;
 }
 return diff;
}
export function replacedStars(row,oldCode){
 let n=0;
 for(const c of row?.masters??[])if(c.wave===row.wave)
   for(const e of effects(oldCode,c.mc))if(e.type==='gainStar')n+=e.v;
 return n;
}
export function replacedCharge(row,oldCode,i){
 let n=0;
 for(const c of row?.masters??[])for(const e of effects(oldCode,c.mc))
   if(c.wave===row.wave&&e.type==='gainNp'&&applies(e,null,c.target,i))n+=e.v/100;
 return n;
}
const cover=(gap,n)=>gap>0?Math.min(1,Math.max(0,n/gap))+Number(n>=gap):0;
// 预测门槛只用于估值。减冷却必须落在首次施放后；实测快照优先。
// 同一次单体减冷却可以解锁同一人的多个技能，不能同时给三人。
export function recastValue(team,order,w,cut,row,gap,oldCode){
 let best={value:0,recipient:order[w]};
 for(const [owner,p] of team.entries()){
   let value=0;
   for(const es of groups(p.effects??[])){
     const j=es[0].skill-1,info=p.timing?.[j],first=info?.ready??0;
     const measured=row?.cooldowns?.[owner]?.[j];
     if(measured==null&&(!info?.cd||first>=w))continue;
     const reload=(p.reload??[]).reduce((n,b)=>n+(b.left&&b.slots?.[j]!==0?b.value:0),0);
     let other=0;
     if(measured==null)for(const [k,q] of team.entries())for(const e of q.effects??[]){
       if(e.type!=='shortenSkill'||e.only>0&&e.only!==j+1||!applies(e,k,owner,owner))continue;
       if(e.np?!order.slice(first,w).includes(k):k===owner&&e.skill===j+1||(q.timing?.[e.skill-1]?.ready??0)>w)continue;
       other+=e.v||0;
     }
     // 仅在仍有剩余 CD 时撤去同面旧礼装的减 CD。已归零时无法反推溢出量。
     let removed=0;
     if(measured>0)for(const c of row.masters??[])if(c.wave===row.wave)
       for(const e of effects(oldCode,c.mc))if(e.type==='shortenSkill'&&applies(e,null,c.target,owner))removed+=e.v;
     const left=measured==null?info.cd+first-w-reload-other:measured+removed;
     if(!(left>0&&left<=cut))continue;
     let gain=0;
     for(const e of es){
       if(e.np||!applies(e,owner,order[w],order[w])&&!['gainStar','shortenSkill','forceTarget','forceSelf'].includes(e.type))continue;
       if(e.type==='gainNp')gain+=cover(gap,e.v/100)+(gap?0:.06*Math.min(1,e.v/10000));
       else if(e.type==='gainStar')gain+=cover((row?.critAll??42)-(row?.stars??0),e.v);
       else if(e.type.startsWith('force'))gain+=1;
       else if(e.type==='shortenSkill')gain+=.2*e.v;
       else{
         const z=blank();add(z,e,team[order[w]]?.matchup?.[w]?.[0]?.color);
         gain+=(z.a+z.c+z.p+z.n+z.crit+z.refund+z.g)/1000;
       }
     }
     if(row?.hits?.length){
       const delta=hitDelta({...row,masters:[]},null,[{effects:es.filter(e=>!e.np),wave:w+1,owner,target:order[w]}]);
       gain+=delta.reduce((n,d,i)=>n+cover(row.remainingHp?.[i],d),0);
     }
     value+=Math.max(0,gain);
   }
   if(value>best.value)best={value,recipient:owner};
 }
 return best;
}
export function measuredFit(row,oldCode,casts){
 if(!row?.hits?.length)return 0;
 const d=hitDelta(row,oldCode,casts);
 return (row.remainingHp??[]).reduce((n,left,i)=>{
   const gain=d[i]||0;
   if(left>0)return n+(gain<0?Math.max(-1,gain/left):cover(left,gain));
   const dealt=row.hits.filter(h=>h.enemy===i).reduce((a,h)=>a+h.damage,0);
   return n+Math.min(0,gain/Math.max(1,dealt));
 },0);
}

