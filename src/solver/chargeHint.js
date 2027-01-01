// 有限宽度的逐回合资源规划，只生成额外建议。未知效果、舍入、回收和目标限制都不用于否决。
// 同一技能先进入冷却，再结算减冷却。已转好的技能可以再次使用。
import {codeEffects} from './margins.js';
const target=t=>t==='self'?'self':/^ptOne/.test(t)?'one':/^ptAll|^ptFull/.test(t)?'all':/^ptOther/.test(t)?'others':null;
export function chargeHint(roster,waves,code){
  // 带条件的群充不可直接加到两位队友上。此类队伍由条件时序生成建议。
  if(roster.some(p=>p?.conditionalNp))return null;
  const skills=[];
  for(let owner=0;owner<=3;owner++){
    const p=roster[owner],fx=owner===3?(code?codeEffects(code):[]):p.effects??[];
    const groups=new Map();
    for(const e of fx){
      if(e.np||e.delay||!target(e.target)||!['gainNp','shortenSkill','regainNp'].includes(e.type)||!Number.isInteger(e.skill)||e.skill<1||e.skill>3)continue;
      if(!groups.has(e.skill))groups.set(e.skill,[]);
      groups.get(e.skill).push({...e,to:target(e.target)});
    }
    for(const [slot,effects] of groups){
      const j=slot-1,t=p?.timing?.[j];
      skills.push({owner,j,effects,cd:t?.cd??99,ready:t?.ready??0,reload:(p?.reload??[]).reduce((v,r)=>v+(r.slots?.[j]?r.value||0:0),0)});
    }
  }
  if(!skills.some(s=>s.effects.some(e=>e.type==='shortenSkill')))return null;
  let states=[{np:roster.map(p=>p.initial||0),cd:skills.map(s=>s.ready),used:0,regen:[],path:waves.map(()=>[]),miss:0}];
  for(let w=0;w<waves.length;w++){
    const who=waves[w].np;
    const future=waves.slice(w+1).flatMap(x=>x.np);
    const deficit=s=>who.reduce((n,i)=>n+Math.max(0,100-s.np[i]),0);
    const value=s=>s.miss*10+deficit(s)*4+future.reduce((n,i)=>n+Math.max(0,100-s.np[i])*.16,0)+
      s.cd.reduce((n,v,i)=>n+(v>waves.length-1-w&&future.includes(skills[i].owner)?2:0),0)+s.path[w].length*.1;
    const keep=xs=>{
      const seen=new Set();
      return xs.sort((a,b)=>value(a)-value(b)).filter(x=>{
        const k=JSON.stringify([x.np,x.cd,x.used,x.regen,x.miss]);
        if(seen.has(k))return false;seen.add(k);return true;
      }).slice(0,18);
    };
    let layer=states,pool=states;
    for(let depth=0;depth<7&&layer.length;depth++){
      const next=[];
      for(const s of layer)skills.forEach((a,j)=>{
        if(s.cd[j]>0)return;
        for(const t of a.effects.some(e=>e.to==='one')?[0,1,2]:[a.owner===3?who[0]??0:a.owner]){
          // 在这个轻量资源模型中，纯减冷却对已就绪技能没有作用。
          // 目标没有任何可被提前的技能时，保留“不使用”的原状态。
          if(a.owner===3 && a.effects.every(e=>e.type==='shortenSkill') &&
            !skills.some((z,k)=>z.owner!==3 && s.cd[k]>0 && a.effects.some(e=>
              e.to==='all'||e.to==='others'||e.to==='one'&&z.owner===t)))continue;
          const b={np:s.np.slice(),cd:s.cd.slice(),used:s.used|(1<<j),regen:s.regen.slice(),path:s.path.slice(),miss:s.miss};
          b.cd[j]=Math.max(0,a.cd-((s.used&(1<<j))?0:a.reload));
          b.path[w]=[...s.path[w],a.owner===3?{mc:a.j,target:t}:{svt:a.owner,skill:a.j,target:t}];
          for(const e of a.effects)for(let i=0;i<3;i++){
            if(e.to==='one'?i!==t:e.to==='self'?i!==a.owner:e.to==='others'?i===a.owner:false)continue;
            if(e.type==='gainNp')b.np[i]=Math.min(300,b.np[i]+e.v/100);
            if(e.type==='regainNp')b.regen.push([i,e.v/100,w+(e.turn??1)]);
            if(e.type==='shortenSkill')skills.forEach((z,k)=>{if(z.owner===i)b.cd[k]=Math.max(0,b.cd[k]-e.v)});
          }
          next.push(b);
        }
      });
      layer=keep(next);pool=keep([...pool,...layer]);
    }
    states=pool.map(s=>{
      const np=s.np.slice(),miss=s.miss+deficit(s);
      for(const i of who)np[i]=roster[i].refund?.[w]??0;
      for(const [i,v,end] of s.regen)if(w<end)np[i]+=v;
      return {...s,miss,np,cd:s.cd.map(x=>Math.max(0,x-1))};
    });
  }
  const winner=states.sort((a,b)=>a.miss-b.miss)[0];
  if(!winner?.path.some(x=>x.length))return null;
  // 同一条施技时间线，保留队友的减 CD，只去掉这一发御主减 CD。
  // 只有后续记录的施技因此来不及，才向引擎申请减 CD 优先权；无须再调用战斗引擎。
  for(const turn of winner.path)for(const move of turn){
    if(move.mc==null)continue;
    const master=skills.find(s=>s.owner===3 && s.j===move.mc);
    if(!master?.effects.some(e=>e.type==='shortenSkill'))continue;
    const cd=skills.map(s=>s.ready), fired=new Set();
    for(const actions of winner.path){
      for(const action of actions){
        const k=skills.findIndex(s=>s.owner===(action.svt??3)&&s.j===(action.skill??action.mc));
        const s=skills[k];
        if(cd[k]>0){move.cutNeeded=true;break;}
        cd[k]=Math.max(0,s.cd-(fired.has(k)?0:s.reload));
        fired.add(k);
        if(action===move)continue;
        for(const e of s.effects.filter(e=>e.type==='shortenSkill'))skills.forEach((other,j)=>{
          if(other.owner===3)return;
          if(e.to==='one'?other.owner===action.target:e.to==='self'?other.owner===s.owner:e.to==='others'?other.owner!==s.owner:true)
            cd[j]=Math.max(0,cd[j]-e.v);
        });
      }
      if(move.cutNeeded)break;
      cd.forEach((v,j)=>cd[j]=Math.max(0,v-1));
    }
  }
  return winner.path;
}
