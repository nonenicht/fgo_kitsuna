// 有限宽度的逐回合资源规划，只生成额外建议。未知效果、舍入、回收和目标限制都不用于否决。
// 同一技能先进入冷却，再结算减冷却。已转好的技能可以再次使用。
import {codeEffects} from './margins.js';
const target=t=>t==='self'?'self':/^ptOne/.test(t)?'one':/^ptAll|^ptFull/.test(t)?'all':/^ptOther/.test(t)?'others':null;
export function chargeHint(roster,waves,code){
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
  return winner?.path.some(x=>x.length)?winner.path:null;
}
